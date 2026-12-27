import { useEffect, useState } from 'preact/hooks';
import {
  DEFAULT_COLLAPSE_SHORTCUT,
  getShortcutConflictReason,
  normalizeCollapseShortcut,
  splitShortcutParts,
} from '@engine/collapse-shortcut';

const MODIFIERS = ['', 'Ctrl', 'Alt', 'Shift', 'Ctrl+Alt', 'Ctrl+Shift', 'Alt+Shift', 'Ctrl+Alt+Shift'];
const KEYS = Array.from({ length: 12 }, (_, i) => `F${i + 1}`).filter((key) => normalizeCollapseShortcut(key));
const shortcut = (modifier: string, key: string) =>
  normalizeCollapseShortcut(key && modifier ? `${modifier}+${key}` : key);

export function CollapseShortcut({ value, conflictWith, change }: {
  value?: string;
  conflictWith?: string;
  change: (value: string) => void;
}) {
  const [conflictMsg, setConflictMsg] = useState('');
  useEffect(() => {
    setConflictMsg('');
  }, [value, conflictWith]);
  const current = value ?? DEFAULT_COLLAPSE_SHORTCUT;
  const { modifier, key } = splitShortcutParts(current);
  const blockedReason = (mod: string, fn: string) => {
    if (!fn) return null;
    const raw = mod ? `${mod}+${fn}` : fn;
    return getShortcutConflictReason(raw, 'collapse', conflictWith);
  };
  const commit = (mod: string, fn: string) => {
    const raw = fn && mod ? `${mod}+${fn}` : fn;
    const reason = getShortcutConflictReason(raw, 'collapse', conflictWith);
    if (reason) {
      setConflictMsg(reason);
      return;
    }
    const next = shortcut(mod, fn);
    if (next !== null && next !== value) {
      setConflictMsg('');
      change(next);
    }
  };
  const activeConflict = getShortcutConflictReason(current, 'collapse', conflictWith);
  const shownError = conflictMsg || activeConflict || '';
  return (
    <div class="shortcut-editor">
      <div class="shortcut-controls">
        <select class="st-select" aria-label="收起快捷键修饰键"
          value={modifier} disabled={value == null || !current}
          onChange={(e) => commit(e.currentTarget.value, key)}>
          {MODIFIERS.map((mod) => {
            const reason = blockedReason(mod, key);
            return (
              <option key={mod} value={mod} disabled={reason !== null} title={reason ?? undefined}>
                {mod || '无修饰键'}
              </option>
            );
          })}
        </select>
        <select class="st-select" aria-label="收起快捷键功能键"
          value={key} disabled={value == null}
          onChange={(e) => commit(modifier, e.currentTarget.value)}>
          <option value="">禁用</option>
          {KEYS.map((fn) => {
            const reason = blockedReason(modifier, fn);
            return (
              <option key={fn} value={fn} disabled={reason !== null} title={reason ?? undefined}>
                {fn}{reason ? '（冲突）' : ''}
              </option>
            );
          })}
        </select>
        <button type="button" class="btn-ghost" disabled={value == null || value === DEFAULT_COLLAPSE_SHORTCUT}
          onClick={() => {
            const reason = getShortcutConflictReason(DEFAULT_COLLAPSE_SHORTCUT, 'collapse', conflictWith);
            if (reason) {
              setConflictMsg(reason);
              return;
            }
            setConflictMsg('');
            change(DEFAULT_COLLAPSE_SHORTCUT);
          }}>默认</button>
      </div>
      {shownError && <span role="alert" class="shortcut-error">{shownError}</span>}
    </div>
  );
}
