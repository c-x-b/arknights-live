import { useEffect, useState } from 'preact/hooks';
import {
  DEFAULT_EXPAND_SHORTCUT,
  EXPAND_SHORTCUT_KEYS,
  getShortcutConflictReason,
  normalizeCollapseShortcut,
  normalizeExpandShortcut,
  splitShortcutParts,
  type ExpandShortcutGroup,
} from '@engine/collapse-shortcut';

const MODIFIERS = ['', 'Ctrl', 'Alt', 'Shift', 'Ctrl+Alt', 'Ctrl+Shift', 'Alt+Shift', 'Ctrl+Alt+Shift'];
const GROUPS: Array<{ id: ExpandShortcutGroup; label: string }> = [
  { id: 'symbol', label: '符号键（推荐替代反引号）' },
  { id: 'fn', label: '功能键（F1–F7 / F11）' },
  { id: 'nav', label: '导航与编辑键' },
  { id: 'alnum', label: '字母与数字（需 Alt 或 Ctrl+Shift）' },
];

export function ExpandShortcut({ value, conflictWith, change }: {
  value?: string;
  conflictWith?: string;
  change: (value: string) => void;
}) {
  const [conflictMsg, setConflictMsg] = useState('');
  useEffect(() => {
    setConflictMsg('');
  }, [value, conflictWith]);
  const current = value ?? DEFAULT_EXPAND_SHORTCUT;
  const normConflictWith = conflictWith == null ? '' : normalizeCollapseShortcut(conflictWith) ?? '';
  const { modifier, key } = splitShortcutParts(current);
  const blockedReason = (mod: string, k: string) => {
    if (!k) return null;
    const raw = mod ? `${mod}+${k}` : k;
    return getShortcutConflictReason(raw, 'expand', conflictWith);
  };
  const commit = (mod: string, k: string) => {
    const raw = k && mod ? `${mod}+${k}` : k;
    const reason = getShortcutConflictReason(raw, 'expand', conflictWith);
    if (reason) {
      setConflictMsg(reason);
      return;
    }
    const next = normalizeExpandShortcut(raw);
    if (next !== null && next !== value) {
      setConflictMsg('');
      change(next);
    }
  };
  const activeConflict = getShortcutConflictReason(current, 'expand', conflictWith);
  const shownError = conflictMsg || activeConflict || '';
  return (
    <div class="shortcut-editor">
      <div class="shortcut-controls">
        <select class="st-select" aria-label="展开快捷键修饰键"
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
        <select class="st-select" aria-label="展开快捷键按键"
          value={key} disabled={value == null}
          onChange={(e) => commit(modifier, e.currentTarget.value)}>
          <option value="">禁用</option>
          {GROUPS.map((group) => (
            <optgroup key={group.id} label={group.label}>
              {EXPAND_SHORTCUT_KEYS.filter((item) => item.group === group.id).map((item) => {
                const reason = blockedReason(modifier, item.value);
                const isOtherConflict = Boolean(
                  normConflictWith &&
                  normalizeExpandShortcut(modifier ? `${modifier}+${item.value}` : item.value) === normConflictWith,
                );
                const isConflictTag = isOtherConflict || Boolean(reason && /(?:冲突|系统|保留)/.test(reason));
                return (
                  <option
                    key={item.value}
                    value={item.value}
                    disabled={reason !== null}
                    title={reason ?? undefined}
                  >
                    {item.label}{isConflictTag ? '（冲突）' : ''}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </select>
        <button type="button" class="btn-ghost" disabled={value == null || value === DEFAULT_EXPAND_SHORTCUT}
          onClick={() => {
            const reason = getShortcutConflictReason(DEFAULT_EXPAND_SHORTCUT, 'expand', conflictWith);
            if (reason) {
              setConflictMsg(reason);
              return;
            }
            setConflictMsg('');
            change(DEFAULT_EXPAND_SHORTCUT);
          }}>默认</button>
      </div>
      {shownError && <span role="alert" class="shortcut-error">{shownError}</span>}
    </div>
  );
}
