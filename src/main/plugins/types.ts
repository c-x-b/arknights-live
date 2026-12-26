/**
 * REQ-023 Phase A 插件化框架底座共享类型契约。
 *
 * 严格遵循声明式零代码资源包边界：
 * - Phase A 仅启用 `theme`（CSS Token 覆写）与 `voice`（事件音频总线）；
 * - 预留未来只读/计算扩展 `kind` 与 `permissions` 契约，识别但安全跳过，不崩溃不越权。
 */

export const PLUGIN_API_VERSION = 1;
export const PLUGIN_PROTOCOL_SCHEME = 'ak-plugin';

export type SupportedPluginKind = 'theme' | 'voice';
export type FuturePluginKind = 'overlay-widget' | 'sim-backend' | 'formation-proposer' | 'review-template';
export type PluginKind = SupportedPluginKind | FuturePluginKind;

export const SUPPORTED_PLUGIN_KINDS: readonly SupportedPluginKind[] = ['theme', 'voice'];
export const FUTURE_PLUGIN_KINDS: readonly FuturePluginKind[] = [
  'overlay-widget',
  'sim-backend',
  'formation-proposer',
  'review-template',
];

export type PhaseAPermission = 'ui:tokens' | 'audio:events';
export const PHASE_A_PERMISSIONS_BY_KIND: Readonly<Record<SupportedPluginKind, readonly PhaseAPermission[]>> = {
  theme: ['ui:tokens'],
  voice: ['audio:events'],
};

export const APP_EVENT_TYPES = [
  'match:start',
  'match:end',
  'round:prep_start',
  'round:prep_countdown',
  'round:battle_start',
  'round:battle_end',
  'sim:leak_warning',
  'bond:tier_up',
  'boss:incoming',
] as const;

export type AppEventType = (typeof APP_EVENT_TYPES)[number];

export interface AppEvent {
  type: AppEventType;
  timestamp: number;
  round?: number;
  leaks?: number;
  expectedLeaks?: number;
  win?: boolean;
  bondId?: string;
  bondName?: string;
  tier?: number;
  remainingSec?: number;
  bossName?: string;
  isPreview?: boolean;
}

export interface PluginCompat {
  appVersion?: string;
  gameVersions?: string[];
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  apiVersion: number;
  kind: PluginKind;
  author?: string;
  description?: string;
  compat?: PluginCompat;
  entry: string;
  permissions: string[];
}

export interface ActiveThemePayload {
  pluginId: string;
  name: string;
  version: string;
  css: string;
  tokenCount: number;
  warnings: string[];
  revision: number;
}

export interface VoiceTriggerWhen {
  win?: boolean;
  minLeaks?: number;
  minRound?: number;
  bondId?: string;
  minTier?: number;
}

export interface VoiceTriggerRule {
  event: AppEventType;
  clips: string[];
  mode: 'random' | 'sequential';
  priority: number;
  cooldownMs: number;
  volume: number;
  when?: VoiceTriggerWhen;
}

export interface ActiveVoicePayload {
  pluginId: string;
  name: string;
  version: string;
  volumeScale: number;
  defaultCooldownMs: number;
  triggers: VoiceTriggerRule[];
  sampleClipUrl: string | null;
  revision: number;
}

export interface PluginAudioSettings {
  muted: boolean;
  volume: number;
}

export const DEFAULT_PLUGIN_AUDIO_SETTINGS: PluginAudioSettings = {
  muted: false,
  volume: 0.8,
};

export interface PluginRegistryState {
  schemaVersion: 1;
  activeThemeId: string | null;
  activeVoiceId: string | null;
  audio: PluginAudioSettings;
  updatedAt: string;
}

export type PluginStatus = 'ready' | 'unsupported' | 'error';

export interface PluginRecord {
  id: string;
  dirName: string;
  status: PluginStatus;
  enabled: boolean;
  manifest: PluginManifest | null;
  errors: string[];
  warnings: string[];
  stats?: {
    tokenCount?: number;
    triggerCount?: number;
    clipCount?: number;
  };
}

export interface PluginRuntimeSnapshot {
  pluginsDir: string;
  plugins: PluginRecord[];
  activeThemeId: string | null;
  activeVoiceId: string | null;
  activeTheme: ActiveThemePayload | null;
  activeVoice: ActiveVoicePayload | null;
  audio: PluginAudioSettings;
  fallbackNotice: string | null;
  revision: number;
}

export interface PluginImportResult {
  ok: boolean;
  canceled?: boolean;
  conflict?: {
    pluginId: string;
    name: string;
    existingVersion?: string;
    incomingVersion?: string;
  };
  pluginId?: string;
  name?: string;
  error?: string;
  snapshot?: PluginRuntimeSnapshot;
}

export interface PluginActionResult {
  ok: boolean;
  error?: string;
  snapshot: PluginRuntimeSnapshot;
}
