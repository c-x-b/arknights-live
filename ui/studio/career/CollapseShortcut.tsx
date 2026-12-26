import { normalizeCollapseShortcut } from '@engine/collapse-shortcut';

const MODIFIERS = ['', 'Ctrl', 'Alt', 'Shift', 'Ctrl+Alt', 'Ctrl+Shift', 'Alt+Shift', 'Ctrl+Alt+Shift'];
const KEYS = Array.from({ length: 12 }, (_, i) => `F${i + 1}`).filter((key) => normalizeCollapseShortcut(key));
const shortcut = (modifier: string, key: string) =>
  normalizeCollapseShortcut(key && modifier ? `${modifier}+${key}` : key);

export function CollapseShortcut({ value, change }: {
  value?: string;
  change: (value: string) => void;
}) {
  const parts = (value ?? 'F7').split('+');
  const key = parts.pop() ?? '';
  const modifier = parts.join('+');
  const commit = (mod: string, fn: string) => {
    const next = shortcut(mod, fn);
    if (next !== null && next !== value) change(next);
  };
  return (
    <>
      <select class="st-select" aria-label="收起快捷键修饰键"
        value={modifier} disabled={!value}
        onChange={(e) => commit(e.currentTarget.value, key)}>
        {MODIFIERS.map((mod) => (
          <option key={mod} value={mod} disabled={shortcut(mod, key) === null}>{mod || '无修饰键'}</option>
        ))}
      </select>
      <select class="st-select" aria-label="收起快捷键功能键"
        value={key} disabled={value == null}
        onChange={(e) => commit(modifier, e.currentTarget.value)}>
        <option value="">禁用</option>
        {KEYS.map((fn) => (
          <option key={fn} value={fn} disabled={shortcut(modifier, fn) === null}>{fn}</option>
        ))}
      </select>
      <button type="button" class="btn-ghost" disabled={value == null || value === 'F7'}
        onClick={() => change('F7')}>默认</button>
    </>
  );
}
