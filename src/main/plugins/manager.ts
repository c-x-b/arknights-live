/**
 * 插件注册中心与生命周期管理器（PluginManager）。
 *
 * 职责：
 * - 扫描 `%APPDATA%\arknights-live\plugins\<plugin-id>\`（零插件时零额外开销、不创建多余文件）；
 * - 严格隔离损坏/非法/越权插件，单个插件报错不影响其他插件或主程序启动；
 * - 持久化 `plugins/registry.json`（原子写入）；
 * - 当已启用的主题或语音包在重载后失效/缺失时自动安全回退默认，并给出可读提示；
 * - 通过 onChange 回调驱动 Studio / Overlay / SideRail 三窗实时热同步。
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { importPluginFromFolder, importPluginFromZip } from './importer';
import type { PluginAssetResolver, PluginAssetScope } from './protocol';
import { ALLOWED_AUDIO_MIME, ALLOWED_IMAGE_MIME, MAX_SCANNED_PLUGINS, isValidPluginId } from './security';
import {
  ActiveThemePayload,
  ActiveVoicePayload,
  DEFAULT_PLUGIN_AUDIO_SETTINGS,
  PluginActionResult,
  PluginAudioSettings,
  PluginImportResult,
  PluginRecord,
  PluginRegistryState,
  PluginRuntimeSnapshot,
} from './types';
import { ValidatedPluginEntry, validatePluginDirectory } from './validator';

export interface PluginManagerOptions {
  pluginsDir: string;
  currentAppVersion: string;
  onChange?: (snapshot: PluginRuntimeSnapshot) => void;
  onLog?: (level: 'info' | 'warn' | 'error', msg: string, meta?: Record<string, unknown>) => void;
}

const REGISTRY_FILE = 'registry.json';

function clampVolume(v: unknown, fallback = DEFAULT_PLUGIN_AUDIO_SETTINGS.volume): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
}

function defaultRegistryState(): PluginRegistryState {
  return {
    schemaVersion: 1,
    activeThemeId: null,
    activeVoiceId: null,
    audio: { ...DEFAULT_PLUGIN_AUDIO_SETTINGS },
    updatedAt: new Date(0).toISOString(),
  };
}

function normalizeRegistryState(raw: unknown): PluginRegistryState {
  const base = defaultRegistryState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;
  const activeThemeId = isValidPluginId(obj.activeThemeId) ? obj.activeThemeId : null;
  const activeVoiceId = isValidPluginId(obj.activeVoiceId) ? obj.activeVoiceId : null;
  const rawAudio = obj.audio && typeof obj.audio === 'object' && !Array.isArray(obj.audio)
    ? (obj.audio as Record<string, unknown>)
    : {};
  const audio: PluginAudioSettings = {
    muted: typeof rawAudio.muted === 'boolean' ? rawAudio.muted : base.audio.muted,
    volume: clampVolume(rawAudio.volume, base.audio.volume),
  };
  return {
    schemaVersion: 1,
    activeThemeId,
    activeVoiceId,
    audio,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : base.updatedAt,
  };
}

export class PluginManager implements PluginAssetResolver {
  private readonly pluginsDir: string;
  private readonly registryPath: string;
  private registry: PluginRegistryState = defaultRegistryState();
  private entries = new Map<string, ValidatedPluginEntry>();
  private records: PluginRecord[] = [];
  private activeTheme: ActiveThemePayload | null = null;
  private activeVoice: ActiveVoicePayload | null = null;
  private fallbackNotice: string | null = null;
  private revision = 0;
  private themeRevision = 0;
  private voiceRevision = 0;
  private lastThemeSig = '';
  private lastVoiceSig = '';
  private saveSeq = 0;
  private saveTimer: NodeJS.Timeout | null = null;
  private saveDirty = false;

  constructor(private readonly opts: PluginManagerOptions) {
    this.pluginsDir = path.resolve(opts.pluginsDir);
    this.registryPath = path.join(this.pluginsDir, REGISTRY_FILE);
    this.loadRegistry();
    this.reload({ silent: true });
  }

  getPluginsDir(): string {
    return this.pluginsDir;
  }

  ensurePluginsDir(): string {
    fs.mkdirSync(this.pluginsDir, { recursive: true });
    return this.pluginsDir;
  }

  hasActiveVoicePack(): boolean {
    return this.activeVoice !== null;
  }

  hasActiveTheme(): boolean {
    return this.activeTheme !== null;
  }

  getActiveTheme(): ActiveThemePayload | null {
    return this.activeTheme ? { ...this.activeTheme, warnings: [...this.activeTheme.warnings] } : null;
  }

  getActiveVoice(): ActiveVoicePayload | null {
    return this.activeVoice
      ? { ...this.activeVoice, triggers: this.activeVoice.triggers.map((t) => ({ ...t, clips: [...t.clips] })) }
      : null;
  }

  resolveActivePluginAssetScope(pluginId: string): PluginAssetScope | null {
    const entry = this.entries.get(pluginId);
    if (!entry || entry.record.status !== 'ready' || !entry.record.manifest) return null;
    if (entry.record.manifest.kind === 'theme' && this.registry.activeThemeId === pluginId) {
      return { pluginDir: entry.pluginDir, allowedMime: ALLOWED_IMAGE_MIME };
    }
    if (entry.record.manifest.kind === 'voice' && this.registry.activeVoiceId === pluginId) {
      return { pluginDir: entry.pluginDir, allowedMime: ALLOWED_AUDIO_MIME };
    }
    return null;
  }

  getSnapshot(): PluginRuntimeSnapshot {
    return {
      pluginsDir: this.pluginsDir,
      plugins: this.records.map((r) => ({
        ...r,
        errors: [...r.errors],
        warnings: [...r.warnings],
        manifest: r.manifest ? { ...r.manifest, permissions: [...r.manifest.permissions] } : null,
        stats: r.stats ? { ...r.stats } : undefined,
      })),
      activeThemeId: this.registry.activeThemeId,
      activeVoiceId: this.registry.activeVoiceId,
      activeTheme: this.getActiveTheme(),
      activeVoice: this.getActiveVoice(),
      audio: { ...this.registry.audio },
      fallbackNotice: this.fallbackNotice,
      revision: this.revision,
    };
  }

  private log(level: 'info' | 'warn' | 'error', msg: string, meta?: Record<string, unknown>): void {
    this.opts.onLog?.(level, msg, meta);
  }

  private loadRegistry(): void {
    try {
      if (!fs.existsSync(this.registryPath)) {
        this.registry = defaultRegistryState();
        return;
      }
      const stat = fs.lstatSync(this.registryPath);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 64 * 1024) {
        this.log('warn', 'invalid registry.json ignored', { path: this.registryPath });
        this.registry = defaultRegistryState();
        return;
      }
      const parsed = JSON.parse(fs.readFileSync(this.registryPath, 'utf8'));
      this.registry = normalizeRegistryState(parsed);
    } catch (err) {
      this.log('warn', 'failed to load registry.json, resetting defaults', {
        error: err instanceof Error ? err.message : String(err),
      });
      this.registry = defaultRegistryState();
    }
  }

  private saveRegistry(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.saveDirty = false;
    this.registry.updatedAt = new Date().toISOString();
    const suffix = `${process.pid}.${Date.now()}.${++this.saveSeq}.${crypto.randomBytes(4).toString('hex')}`;
    const tmpPath = `${this.registryPath}.${suffix}.tmp`;
    const content = JSON.stringify(this.registry, null, 2) + '\n';
    try {
      fs.mkdirSync(this.pluginsDir, { recursive: true });
      fs.writeFileSync(tmpPath, content, 'utf8');
      fs.renameSync(tmpPath, this.registryPath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
      } catch {
        /* ignore */
      }
      this.log('error', 'failed to save registry.json', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private scheduleRegistrySave(): void {
    this.saveDirty = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushRegistrySave();
    }, 250);
    this.saveTimer.unref?.();
  }

  flushRegistrySave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.saveDirty) return;
    this.saveRegistry();
  }

  private emitChange(): void {
    this.opts.onChange?.(this.getSnapshot());
  }

  reload(opts: { silent?: boolean } = {}): PluginRuntimeSnapshot {
    this.revision += 1;
    this.entries.clear();
    this.records = [];

    const fallbackMessages: string[] = [];
    let registryDirty = false;

    if (fs.existsSync(this.pluginsDir)) {
      let dirEntries: fs.Dirent[] = [];
      try {
        dirEntries = fs.readdirSync(this.pluginsDir, { withFileTypes: true });
      } catch (err) {
        this.log('error', 'failed to read plugins directory', {
          pluginsDir: this.pluginsDir,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      const folderNames = dirEntries
        .filter((d) => !d.name.startsWith('.') && d.name !== REGISTRY_FILE)
        .filter((d) => d.isDirectory() || d.isSymbolicLink())
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b));

      let selectedFolders = folderNames;
      if (folderNames.length > MAX_SCANNED_PLUGINS) {
        this.log('warn', 'plugin directory count exceeds scan cap', {
          total: folderNames.length,
          cap: MAX_SCANNED_PLUGINS,
        });
        // 确保当前已启用插件优先被纳入扫描，避免被排序截断误触发回退
        const pinned = new Set<string>(
          [this.registry.activeThemeId, this.registry.activeVoiceId].filter(
            (id): id is string => Boolean(id && folderNames.includes(id)),
          ),
        );
        selectedFolders = [
          ...pinned,
          ...folderNames.filter((n) => !pinned.has(n)).slice(0, Math.max(0, MAX_SCANNED_PLUGINS - pinned.size)),
        ].sort((a, b) => a.localeCompare(b));
      }

      for (const dirName of selectedFolders) {
        const pluginDir = path.join(this.pluginsDir, dirName);
        try {
          const validated = validatePluginDirectory(pluginDir, {
            requireDirNameMatchId: true,
            currentAppVersion: this.opts.currentAppVersion,
          });
          if (validated.record.status === 'ready') {
            this.entries.set(validated.record.id, validated);
          }
          this.records.push(validated.record);
        } catch (err) {
          this.records.push({
            id: dirName,
            dirName,
            status: 'error',
            enabled: false,
            manifest: null,
            errors: [`插件扫描异常已隔离: ${err instanceof Error ? err.message : String(err)}`],
            warnings: [],
          });
        }
      }
    }

    // 校验已激活主题包；仅当主题内容或启用对象真正变化时递增 themeRevision，避免无关重载打断样式
    this.activeTheme = null;
    let nextThemeSig = '';
    if (this.registry.activeThemeId) {
      const targetId = this.registry.activeThemeId;
      const hit = this.entries.get(targetId);
      if (hit && hit.record.status === 'ready' && hit.record.manifest?.kind === 'theme' && hit.themePayload) {
        nextThemeSig = `${hit.themePayload.pluginId}@${hit.themePayload.version}:${crypto.createHash('sha256').update(hit.themePayload.css).digest('hex').slice(0, 12)}`;
        if (nextThemeSig !== this.lastThemeSig) {
          this.themeRevision += 1;
          this.lastThemeSig = nextThemeSig;
        }
        this.activeTheme = { ...hit.themePayload, revision: this.themeRevision };
        hit.record.enabled = true;
      } else {
        const broken = this.records.find((r) => r.id === targetId || r.dirName === targetId);
        const reason = broken?.errors[0] || broken?.warnings[0] || '插件目录缺失或已被移除';
        fallbackMessages.push(`主题包 "${targetId}" 加载失败（${reason}），已自动回退默认主题`);
        this.registry.activeThemeId = null;
        registryDirty = true;
      }
    }
    if (!nextThemeSig && this.lastThemeSig !== '') {
      this.themeRevision += 1;
      this.lastThemeSig = '';
    }

    // 校验已激活语音包；独立维护 voiceRevision，防止切换主题时误打断正在播放的语音与冷却状态
    this.activeVoice = null;
    let nextVoiceSig = '';
    if (this.registry.activeVoiceId) {
      const targetId = this.registry.activeVoiceId;
      const hit = this.entries.get(targetId);
      if (hit && hit.record.status === 'ready' && hit.record.manifest?.kind === 'voice' && hit.voicePayload) {
        nextVoiceSig = `${hit.voicePayload.pluginId}@${hit.voicePayload.version}:${crypto.createHash('sha256').update(JSON.stringify(hit.voicePayload)).digest('hex').slice(0, 12)}`;
        if (nextVoiceSig !== this.lastVoiceSig) {
          this.voiceRevision += 1;
          this.lastVoiceSig = nextVoiceSig;
        }
        this.activeVoice = { ...hit.voicePayload, revision: this.voiceRevision };
        hit.record.enabled = true;
      } else {
        const broken = this.records.find((r) => r.id === targetId || r.dirName === targetId);
        const reason = broken?.errors[0] || broken?.warnings[0] || '插件目录缺失或已被移除';
        fallbackMessages.push(`语音包 "${targetId}" 加载失败（${reason}），已自动停用`);
        this.registry.activeVoiceId = null;
        registryDirty = true;
      }
    }
    if (!nextVoiceSig && this.lastVoiceSig !== '') {
      this.voiceRevision += 1;
      this.lastVoiceSig = '';
    }

    this.fallbackNotice = fallbackMessages.length > 0 ? fallbackMessages.join('；') : null;
    if (registryDirty) {
      this.saveRegistry();
    }
    if (this.fallbackNotice) {
      this.log('warn', 'plugin auto-fallback triggered', { notice: this.fallbackNotice });
    }
    if (!opts.silent) {
      this.emitChange();
    }
    return this.getSnapshot();
  }

  setActiveTheme(pluginId: string | null): PluginActionResult {
    if (pluginId === null || pluginId === '') {
      this.registry.activeThemeId = null;
      this.fallbackNotice = null;
      this.saveRegistry();
      return { ok: true, snapshot: this.reload() };
    }

    if (!isValidPluginId(pluginId)) {
      return { ok: false, error: `非法主题插件 ID: ${String(pluginId)}`, snapshot: this.getSnapshot() };
    }

    const hit = this.entries.get(pluginId);
    if (!hit || hit.record.status !== 'ready' || hit.record.manifest?.kind !== 'theme' || !hit.themePayload) {
      const broken = this.records.find((r) => r.id === pluginId || r.dirName === pluginId);
      const reason = broken?.errors[0] || broken?.warnings[0] || '未找到可用主题包';
      return {
        ok: false,
        error: `无法启用主题包 "${pluginId}": ${reason}`,
        snapshot: this.getSnapshot(),
      };
    }

    // 启用前实时复验磁盘文件，防止扫描后被篡改
    const rechecked = validatePluginDirectory(hit.pluginDir, {
      requireDirNameMatchId: true,
      currentAppVersion: this.opts.currentAppVersion,
    });
    if (rechecked.record.status !== 'ready' || !rechecked.themePayload) {
      const reason = rechecked.record.errors[0] || rechecked.record.warnings[0] || '主题包复验失败';
      const wasActive = this.registry.activeThemeId === pluginId;
      if (wasActive) {
        this.registry.activeThemeId = null;
        this.saveRegistry();
      }
      this.reload({ silent: true });
      this.fallbackNotice = wasActive
        ? `主题包 "${pluginId}" 校验失败（${reason}），已自动回退默认主题`
        : `主题包 "${pluginId}" 启用失败（${reason}），已保持当前主题不变`;
      this.emitChange();
      return { ok: false, error: this.fallbackNotice, snapshot: this.getSnapshot() };
    }

    this.registry.activeThemeId = pluginId;
    this.fallbackNotice = null;
    this.saveRegistry();
    return { ok: true, snapshot: this.reload() };
  }

  setActiveVoice(pluginId: string | null): PluginActionResult {
    if (pluginId === null || pluginId === '') {
      this.registry.activeVoiceId = null;
      this.fallbackNotice = null;
      this.saveRegistry();
      return { ok: true, snapshot: this.reload() };
    }

    if (!isValidPluginId(pluginId)) {
      return { ok: false, error: `非法语音插件 ID: ${String(pluginId)}`, snapshot: this.getSnapshot() };
    }

    const hit = this.entries.get(pluginId);
    if (!hit || hit.record.status !== 'ready' || hit.record.manifest?.kind !== 'voice' || !hit.voicePayload) {
      const broken = this.records.find((r) => r.id === pluginId || r.dirName === pluginId);
      const reason = broken?.errors[0] || broken?.warnings[0] || '未找到可用语音包';
      return {
        ok: false,
        error: `无法启用语音包 "${pluginId}": ${reason}`,
        snapshot: this.getSnapshot(),
      };
    }

    const rechecked = validatePluginDirectory(hit.pluginDir, {
      requireDirNameMatchId: true,
      currentAppVersion: this.opts.currentAppVersion,
    });
    if (rechecked.record.status !== 'ready' || !rechecked.voicePayload) {
      const reason = rechecked.record.errors[0] || rechecked.record.warnings[0] || '语音包复验失败';
      const wasActive = this.registry.activeVoiceId === pluginId;
      if (wasActive) {
        this.registry.activeVoiceId = null;
        this.saveRegistry();
      }
      this.reload({ silent: true });
      this.fallbackNotice = wasActive
        ? `语音包 "${pluginId}" 校验失败（${reason}），已自动停用`
        : `语音包 "${pluginId}" 启用失败（${reason}），已保持当前设置不变`;
      this.emitChange();
      return { ok: false, error: this.fallbackNotice, snapshot: this.getSnapshot() };
    }

    this.registry.activeVoiceId = pluginId;
    this.fallbackNotice = null;
    this.saveRegistry();
    return { ok: true, snapshot: this.reload() };
  }

  setAudioSettings(patch: Partial<PluginAudioSettings>, opts?: { deferSave?: boolean }): PluginRuntimeSnapshot {
    if (typeof patch.muted === 'boolean') {
      this.registry.audio.muted = patch.muted;
    }
    if (patch.volume !== undefined) {
      this.registry.audio.volume = clampVolume(patch.volume, this.registry.audio.volume);
    }
    if (opts?.deferSave) {
      this.scheduleRegistrySave();
    } else {
      this.saveRegistry();
    }
    this.revision += 1;
    const snap = this.getSnapshot();
    this.emitChange();
    return snap;
  }

  importFromFolder(folderPath: string, opts: { overwrite?: boolean } = {}): PluginImportResult {
    const res = importPluginFromFolder(folderPath, this.pluginsDir, {
      overwrite: opts.overwrite,
      currentAppVersion: this.opts.currentAppVersion,
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.error,
        ...(res.conflict ? { conflict: res.conflict } : {}),
        snapshot: this.getSnapshot(),
      };
    }
    const snapshot = this.reload();
    return {
      ok: true,
      pluginId: res.pluginId,
      name: res.name,
      snapshot,
    };
  }

  importFromZip(zipFilePath: string, opts: { overwrite?: boolean } = {}): PluginImportResult {
    const res = importPluginFromZip(zipFilePath, this.pluginsDir, {
      overwrite: opts.overwrite,
      currentAppVersion: this.opts.currentAppVersion,
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.error,
        ...(res.conflict ? { conflict: res.conflict } : {}),
        snapshot: this.getSnapshot(),
      };
    }
    const snapshot = this.reload();
    return {
      ok: true,
      pluginId: res.pluginId,
      name: res.name,
      snapshot,
    };
  }
}
