import fs from 'node:fs';
import path from 'node:path';

export interface CleanupTarget {
  path: string;
  label: string;
  isDir: boolean;
  bytes: number;
}

export interface RecordCleanupPlan {
  recordFile: string;
  recordsDir: string;
  realRoot: string;
  targets: CleanupTarget[];
  preservedSharedPcaps: string[];
  totalBytes: number;
}

interface LiveDirEntry {
  dir: string;
  name: string;
  recordFile: string | null;
  sessionStamp: string | null;
  captureDir: string | null;
  videoFile: string | null;
}

const STAMP_RE = /^(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:_\d+)?)/;

function normKey(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function normName(name: string): string {
  return process.platform === 'win32' ? name.toLowerCase() : name;
}

/** 校验目标路径严格位于 rootDir 内部（不可等于 rootDir 本身，也不可越界逃逸）。 */
export function isStrictlyInside(targetPath: string, rootDir: string): boolean {
  const root = path.resolve(rootDir);
  const target = path.resolve(targetPath);
  const rel = path.relative(root, target);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return true;
}

/** records 本身可为目录链接，下面的每个目标（包括其父目录）都必须在原位置。 */
function checkPathUnder(root: string, realRoot: string) {
  return (target: string): boolean => {
    if (!isStrictlyInside(target, root)) return false;
    const expected = path.resolve(realRoot, path.relative(root, target));
    try {
      // 必须连同末级名称完全匹配。重定向到同一 records 下的收藏目录同样不安全。
      return normKey(fs.realpathSync.native(target)) === normKey(expected);
    } catch {
      return false;
    }
  };
}

function measureSize(p: string): number {
  try {
    const st = fs.lstatSync(p);
    if (!st.isDirectory()) return st.size;
    let sum = 0;
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      sum += measureSize(path.join(p, entry.name));
    }
    return sum;
  } catch {
    return 0;
  }
}

function readLiveEntries(liveRoot: string, realRoot: string, safePath: (file: string) => boolean): LiveDirEntry[] {
  if (!safePath(liveRoot)) return [];
  // 目录设为软链后，既有 session.json 可能仍然使用真实根目录的绝对路径。
  const logicalPath = (file: string) => isStrictlyInside(file, realRoot)
    ? path.resolve(path.dirname(liveRoot), path.relative(realRoot, file))
    : path.resolve(file);
  const entries: LiveDirEntry[] = [];
  let dirs: fs.Dirent[] = [];
  try {
    dirs = fs.readdirSync(liveRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const dir = path.resolve(path.join(liveRoot, d.name));
    let recordFile: string | null = null;
    let sessionStamp: string | null = null;
    let captureDir: string | null = null;
    let videoFile: string | null = null;
    const metaPath = path.join(dir, 'session.json');
    if (safePath(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
          recordFile?: unknown;
          sessionStamp?: unknown;
          captureDir?: unknown;
          video?: { file?: unknown } | null;
        };
        if (typeof meta.recordFile === 'string' && meta.recordFile.trim()) {
          recordFile = path.basename(meta.recordFile.trim());
        }
        if (typeof meta.sessionStamp === 'string' && meta.sessionStamp.trim()) {
          sessionStamp = path.basename(meta.sessionStamp.trim());
        }
        if (typeof meta.captureDir === 'string' && meta.captureDir.trim()) {
          const cand = logicalPath(meta.captureDir.trim());
          if (isStrictlyInside(cand, liveRoot)) captureDir = cand;
        }
        if (meta.video && typeof meta.video.file === 'string' && meta.video.file.trim()) {
          videoFile = logicalPath(meta.video.file.trim());
        }
      } catch {
        /* 损坏的 session.json 不阻塞清理 */
      }
    }
    if (!captureDir && sessionStamp) {
      const byStamp = path.resolve(path.join(liveRoot, sessionStamp));
      if (isStrictlyInside(byStamp, liveRoot)) captureDir = byStamp;
    }
    entries.push({ dir, name: d.name, recordFile, sessionStamp, captureDir, videoFile });
  }
  return entries;
}

/**
 * 收藏按文件名保存。即使录包临时缺失，也保留同名打点、录像、会话目录和共享抓包。
 * 既不能递归删掉收藏文件的父目录，也不能在共享目录里单独删掉录像或 session.json。
 */
function favoriteGuard(root: string, favoriteNames: readonly string[], entries: LiveDirEntry[]) {
  const names = new Set(favoriteNames.map(normName));
  const protectedPaths = new Set<string>();
  const stamps = new Set<string>();
  const liveRoot = path.join(root, 'live');
  const protect = (file: string) => {
    if (isStrictlyInside(file, root)) protectedPaths.add(normKey(file));
  };
  for (const name of names) {
    protect(path.join(root, name));
    protect(path.join(root, 'markers', name));
    const base = path.basename(name, path.extname(name));
    for (const ext of ['.mp4', '.avi']) {
      protect(path.join(root, base + ext));
      protect(path.join(root, 'videos', base + ext));
    }
    const stamp = STAMP_RE.exec(base)?.[1];
    if (stamp) {
      stamps.add(stamp);
      // review.findCompanionVideo 同时会查找不带同秒序号的旧目录。
      stamps.add(stamp.slice(0, 19));
    }
  }
  for (const stamp of stamps) protect(path.join(liveRoot, stamp));
  for (const entry of entries) {
    if (!stamps.has(entry.name) && !(entry.recordFile && names.has(normName(entry.recordFile)))) continue;
    protect(entry.dir);
    if (entry.captureDir) protect(entry.captureDir);
    if (entry.sessionStamp) protect(path.join(liveRoot, entry.sessionStamp));
    if (entry.videoFile) protect(entry.videoFile);
  }
  return (file: string) => {
    const key = normKey(file);
    for (const protectedKey of protectedPaths) {
      if (key === protectedKey || key.startsWith(protectedKey + path.sep) ||
          protectedKey.startsWith(key + path.sep)) return true;
    }
    return false;
  };
}

/**
 * 收集某条对局记录「完全删除」将涉及的全部文件与目录：
 * - `.jsonl` 对局记录文件与 `markers/` 同名打点文件
 * - 散落同名录像（`records/<base>.mp4|.avi`、`records/videos/<base>.mp4|.avi`）
 * - 对应的 `records/live/<stamp>/` 原始抓包与录像目录
 * - 连续多局监听共用同一 `battle.pcapng` 时，自动检测是否仍有其他存活 `.jsonl` 引用：
 *   仍有其他局共用时保留共享 `battle.pcapng`（仅删本局录像与元数据）；当删掉最后一局时一并清理残留抓包目录。
 */
export function collectRecordCleanupPlan(
  recordFile: string, recordsDir: string, favoriteNames: readonly string[],
): RecordCleanupPlan {
  const root = path.resolve(recordsDir);
  const realRoot = fs.realpathSync.native(root);
  const safePath = checkPathUnder(root, realRoot);
  const resolvedFile = path.resolve(recordFile);
  const liveRoot = path.resolve(path.join(root, 'live'));
  const fileName = path.basename(resolvedFile);
  const fileNameKey = normName(fileName);
  const base = path.basename(resolvedFile, path.extname(resolvedFile));
  const stampMatch = STAMP_RE.exec(base);
  const stamp = stampMatch ? stampMatch[1] : null;

  // 枚举其他仍存在的 .jsonl 记录，防止误删连续监听模式被其他对局共用的 battle.pcapng
  const otherRecordNames = new Set<string>();
  const otherStamps = new Set<string>();
  try {
    for (const f of fs.readdirSync(root)) {
      if (!f.endsWith('.jsonl')) continue;
      if (normKey(path.join(root, f)) === normKey(resolvedFile)) continue;
      otherRecordNames.add(normName(f));
      const m = STAMP_RE.exec(path.basename(f, '.jsonl'));
      if (m) otherStamps.add(m[1]);
    }
  } catch {
    /* ignore */
  }

  const liveEntries = readLiveEntries(liveRoot, realRoot, safePath);
  const isProtected = favoriteGuard(root, favoriteNames, liveEntries);
  if (!safePath(resolvedFile) || isProtected(resolvedFile)) {
    return { recordFile: resolvedFile, recordsDir: root, realRoot, targets: [], preservedSharedPcaps: [], totalBytes: 0 };
  }
  const matchEntryKeys = new Set<string>();
  const matchEntries: LiveDirEntry[] = [];
  for (const entry of liveEntries) {
    const byRecordFile = Boolean(entry.recordFile && normName(entry.recordFile) === fileNameKey);
    const belongsToOther = Boolean(entry.recordFile && otherRecordNames.has(normName(entry.recordFile)));
    const byStamp = Boolean(stamp && entry.name === stamp && !belongsToOther);
    if (byRecordFile || byStamp) {
      matchEntryKeys.add(normKey(entry.dir));
      matchEntries.push(entry);
    }
  }

  // 检查指定 captureDir 是否还被其他存活的 .jsonl 对局引用
  const isCaptureDirShared = (dirPath: string): boolean => {
    const dirKey = normKey(dirPath);
    const dirBase = path.basename(dirPath);
    // 若存在同时间戳的其他存活记录（即使其 session.json 缺失），视为仍在引用
    if (otherStamps.has(dirBase) && !matchEntryKeys.has(dirKey)) return true;
    for (const entry of liveEntries) {
      if (matchEntryKeys.has(normKey(entry.dir))) continue;
      const entryAlive = entry.recordFile
        ? otherRecordNames.has(normName(entry.recordFile))
        : otherStamps.has(entry.name);
      if (!entryAlive) continue;
      if (
        normKey(entry.dir) === dirKey ||
        (entry.captureDir && normKey(entry.captureDir) === dirKey) ||
        entry.sessionStamp === dirBase
      ) {
        return true;
      }
    }
    return false;
  };

  const targets: CleanupTarget[] = [];
  const seenTargets = new Set<string>();
  const preservedSharedPcaps: string[] = [];

  const addTarget = (p: string, label: string, isDir: boolean) => {
    const resolved = path.resolve(p);
    if (normKey(resolved) === normKey(liveRoot)) return;
    const k = normKey(resolved);
    if (seenTargets.has(k) || !safePath(resolved) || isProtected(resolved)) return;
    seenTargets.add(k);
    targets.push({
      path: resolved,
      label,
      isDir,
      bytes: measureSize(resolved),
    });
  };

  // 1) 主 .jsonl 文件
  addTarget(resolvedFile, fileName, false);

  // 2) 同名打点文件
  addTarget(path.join(root, 'markers', fileName), `markers/${fileName}`, false);

  // 3) 散落的同名录像文件
  for (const cand of [
    { p: path.join(path.dirname(resolvedFile), `${base}.mp4`), lbl: `${base}.mp4` },
    { p: path.join(path.dirname(resolvedFile), `${base}.avi`), lbl: `${base}.avi` },
    { p: path.join(root, 'videos', `${base}.mp4`), lbl: `videos/${base}.mp4` },
    { p: path.join(root, 'videos', `${base}.avi`), lbl: `videos/${base}.avi` },
  ]) {
    addTarget(cand.p, cand.lbl, false);
  }

  // 4) 本局 live 目录及关联共享 captureDir
  const separateCaptureDirs = new Map<string, string>();
  for (const entry of matchEntries) {
    if (entry.captureDir && normKey(entry.captureDir) !== normKey(entry.dir)) {
      separateCaptureDirs.set(normKey(entry.captureDir), entry.captureDir);
    }
    if (!isCaptureDirShared(entry.dir)) {
      addTarget(entry.dir, `live/${entry.name}/（抓包与录像目录）`, true);
    } else {
      // 该目录的 battle.pcapng 仍被连续监听的后续对局共用：只删本局专属录像与 session.json
      const ownFiles = [
        path.join(entry.dir, 'match.mp4'),
        path.join(entry.dir, 'match.avi'),
        path.join(entry.dir, 'session.json'),
      ];
      if (entry.videoFile && isStrictlyInside(entry.videoFile, entry.dir)) {
        ownFiles.push(entry.videoFile);
      }
      for (const f of ownFiles) {
        addTarget(f, `live/${entry.name}/${path.basename(f)}`, false);
      }
      const sharedPcap = path.join(entry.dir, 'battle.pcapng');
      if (safePath(sharedPcap)) {
        preservedSharedPcaps.push(`live/${entry.name}/battle.pcapng`);
      }
    }
  }

  // 若本局引用的共享抓包目录已无任何其他存活对局使用，一并清理
  for (const [, cDir] of separateCaptureDirs) {
    if (!safePath(cDir)) continue;
    if (!isCaptureDirShared(cDir)) {
      addTarget(cDir, `live/${path.basename(cDir)}/（关联原始抓包目录）`, true);
    } else {
      const sharedPcap = path.join(cDir, 'battle.pcapng');
      if (safePath(sharedPcap)) {
        preservedSharedPcaps.push(`live/${path.basename(cDir)}/battle.pcapng`);
      }
    }
  }

  const totalBytes = targets.reduce((sum, t) => sum + t.bytes, 0);
  return {
    recordFile: resolvedFile,
    recordsDir: root,
    realRoot,
    targets,
    preservedSharedPcaps: [...new Set(preservedSharedPcaps)],
    totalBytes,
  };
}

/** 执行永久删除（绕过回收站直接释放磁盘空间），严格限制在 recordsDir 内部。 */
export function executeRecordFullDelete(
  plan: RecordCleanupPlan, favoriteNames: readonly string[],
): { deletedCount: number; freedBytes: number } {
  if (normKey(fs.realpathSync.native(plan.recordsDir)) !== normKey(plan.realRoot)) {
    throw new Error('记录目录已变更，请重新确认清理范围');
  }
  const safePath = checkPathUnder(plan.recordsDir, plan.realRoot);
  const liveRoot = path.resolve(path.join(plan.recordsDir, 'live'));
  // 确认框打开期间可能新收藏或更新会话元数据。重查引用，只缩减已确认范围。
  const liveEntries = favoriteNames.length ? readLiveEntries(liveRoot, plan.realRoot, safePath) : [];
  const isProtected = favoriteGuard(plan.recordsDir, favoriteNames, liveEntries);
  if (!safePath(plan.recordFile) || isProtected(plan.recordFile)) return { deletedCount: 0, freedBytes: 0 };
  let deletedCount = 0;
  let freedBytes = 0;
  for (const t of plan.targets) {
    if (normKey(t.path) === normKey(liveRoot) || isProtected(t.path) || !safePath(t.path)) continue;
    const current = fs.lstatSync(t.path, { throwIfNoEntry: false });
    if (!current || !(t.isDir ? current.isDirectory() : current.isFile())) continue;
    fs.rmSync(t.path, { recursive: t.isDir, force: true });
    deletedCount += 1;
    freedBytes += t.bytes;
  }
  return { deletedCount, freedBytes };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
