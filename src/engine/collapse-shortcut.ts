/** 空串表示禁用。仅允许功能键，避免占用输入键、系统关闭键与已有悬浮窗快捷键。 */
export function normalizeCollapseShortcut(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value === '') return '';
  const tokens = value.toUpperCase().split('+').map(token => token.trim().replace(/^CONTROL$/, 'CTRL'));
  const key = tokens.pop()!;
  if (!/^F(?:[1-7]|11)$/.test(key)) return null;
  const modifiers = ['Ctrl', 'Alt', 'Shift'].filter(mod => tokens.includes(mod.toUpperCase()));
  if (modifiers.length !== tokens.length) return null;
  if (key === 'F4' && (modifiers.includes('Ctrl') || modifiers.includes('Alt'))) return null;
  return [...modifiers, key].join('+');
}
