export const DEFAULT_COLLAPSE_SHORTCUT = 'F7';
export const DEFAULT_EXPAND_SHORTCUT = '`';

export type ExpandShortcutGroup = 'symbol' | 'fn' | 'nav' | 'alnum';

export interface ExpandShortcutKeyDef {
  value: string;
  label: string;
  code: string;
  vk: number;
  group: ExpandShortcutGroup;
  aliases?: string[];
}

const FUNCTION_KEY_DEFS: ExpandShortcutKeyDef[] = [
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => ({
    value: `F${n}`,
    label: `F${n}`,
    code: `F${n}`,
    vk: 0x6f + n,
    group: 'fn' as const,
  })),
  { value: 'F11', label: 'F11', code: 'F11', vk: 0x7a, group: 'fn' },
];

const SYMBOL_KEY_DEFS: ExpandShortcutKeyDef[] = [
  { value: '`', label: '` (反引号 · 默认)', code: 'Backquote', vk: 0xc0, group: 'symbol', aliases: ['BACKQUOTE'] },
  { value: '-', label: '- (减号)', code: 'Minus', vk: 0xbd, group: 'symbol', aliases: ['MINUS'] },
  { value: '=', label: '= (等号)', code: 'Equal', vk: 0xbb, group: 'symbol', aliases: ['EQUAL'] },
  { value: '[', label: '[ (左方括号)', code: 'BracketLeft', vk: 0xdb, group: 'symbol', aliases: ['BRACKETLEFT'] },
  { value: ']', label: '] (右方括号)', code: 'BracketRight', vk: 0xdd, group: 'symbol', aliases: ['BRACKETRIGHT'] },
  { value: '\\', label: '\\ (反斜杠)', code: 'Backslash', vk: 0xdc, group: 'symbol', aliases: ['BACKSLASH'] },
  { value: ';', label: '; (分号)', code: 'Semicolon', vk: 0xba, group: 'symbol', aliases: ['SEMICOLON'] },
  { value: "'", label: "' (单引号)", code: 'Quote', vk: 0xde, group: 'symbol', aliases: ['QUOTE'] },
  { value: ',', label: ', (逗号)', code: 'Comma', vk: 0xbc, group: 'symbol', aliases: ['COMMA'] },
  { value: '.', label: '. (句号)', code: 'Period', vk: 0xbe, group: 'symbol', aliases: ['PERIOD'] },
  { value: '/', label: '/ (斜杠)', code: 'Slash', vk: 0xbf, group: 'symbol', aliases: ['SLASH'] },
];

const NAV_KEY_DEFS: ExpandShortcutKeyDef[] = [
  { value: 'Insert', label: 'Insert', code: 'Insert', vk: 0x2d, group: 'nav', aliases: ['INS'] },
  { value: 'Home', label: 'Home', code: 'Home', vk: 0x24, group: 'nav' },
  { value: 'End', label: 'End', code: 'End', vk: 0x23, group: 'nav' },
  { value: 'PageUp', label: 'PageUp', code: 'PageUp', vk: 0x21, group: 'nav', aliases: ['PGUP'] },
  { value: 'PageDown', label: 'PageDown', code: 'PageDown', vk: 0x22, group: 'nav', aliases: ['PGDN'] },
];

const ALNUM_KEY_DEFS: ExpandShortcutKeyDef[] = [
  ...Array.from({ length: 26 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    return { value: ch, label: ch, code: `Key${ch}`, vk: 0x41 + i, group: 'alnum' as const };
  }),
  ...Array.from({ length: 10 }, (_, i) => {
    const ch = String(i);
    return { value: ch, label: ch, code: `Digit${ch}`, vk: 0x30 + i, group: 'alnum' as const };
  }),
];

export const EXPAND_SHORTCUT_KEYS: readonly ExpandShortcutKeyDef[] = [
  ...SYMBOL_KEY_DEFS,
  ...FUNCTION_KEY_DEFS,
  ...NAV_KEY_DEFS,
  ...ALNUM_KEY_DEFS,
];

const EXPAND_KEY_BY_TOKEN = new Map<string, ExpandShortcutKeyDef>();
for (const def of EXPAND_SHORTCUT_KEYS) {
  EXPAND_KEY_BY_TOKEN.set(def.value.toUpperCase(), def);
  EXPAND_KEY_BY_TOKEN.set(def.code.toUpperCase(), def);
  if (def.aliases) {
    for (const alias of def.aliases) EXPAND_KEY_BY_TOKEN.set(alias.toUpperCase(), def);
  }
}

const MOD_ORDER = ['Ctrl', 'Alt', 'Shift'] as const;

export interface ParsedShortcut {
  accelerator: string;
  key: string;
  code: string;
  vk: number;
  mods: number; // Win32 bitmask: MOD_ALT=1, MOD_CONTROL=2, MOD_SHIFT=4
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  group: ExpandShortcutGroup;
}

function parseModifierTokens(rawTokens: string[]): { mods: string[]; ctrl: boolean; alt: boolean; shift: boolean } | null {
  const seen = new Set<string>();
  for (const raw of rawTokens) {
    const norm = raw.trim().toUpperCase().replace(/^CONTROL$/, 'CTRL');
    if (norm === 'CTRL') {
      if (seen.has('Ctrl')) return null;
      seen.add('Ctrl');
    } else if (norm === 'ALT') {
      if (seen.has('Alt')) return null;
      seen.add('Alt');
    } else if (norm === 'SHIFT') {
      if (seen.has('Shift')) return null;
      seen.add('Shift');
    } else {
      return null;
    }
  }
  const mods = MOD_ORDER.filter((m) => seen.has(m));
  return { mods, ctrl: seen.has('Ctrl'), alt: seen.has('Alt'), shift: seen.has('Shift') };
}

/** 空串表示禁用。仅允许功能键，避免占用输入键、系统关闭键与已有悬浮窗快捷键。 */
export function normalizeCollapseShortcut(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value === '') return '';
  const tokens = value.split('+').map((token) => token.trim());
  const key = tokens.pop()!.toUpperCase();
  if (!/^F(?:[1-7]|11)$/.test(key)) return null;
  const parsedMods = parseModifierTokens(tokens);
  if (!parsedMods) return null;
  if (key === 'F4' && (parsedMods.ctrl || parsedMods.alt)) return null;
  return [...parsedMods.mods, key].join('+');
}

/** 解析并归一化「展开敌情 / Ban 位」快捷键。空串表示禁用，默认反引号 `` ` ``。 */
export function parseExpandShortcut(value: unknown): ParsedShortcut | null {
  if (typeof value !== 'string' || value === '') return null;
  const tokens = value.split('+').map((token) => token.trim());
  const keyToken = tokens.pop()!.toUpperCase();
  const def = EXPAND_KEY_BY_TOKEN.get(keyToken);
  if (!def) return null;
  const parsedMods = parseModifierTokens(tokens);
  if (!parsedMods) return null;
  if (def.value === 'F4' && (parsedMods.ctrl || parsedMods.alt)) return null;
  // 字母与数字禁止单独/仅 Shift/仅 Ctrl 绑定，避免吞掉打字或 Ctrl+C/V/A/S 等高频操作
  if (def.group === 'alnum' && !parsedMods.alt && !(parsedMods.ctrl && parsedMods.shift)) return null;
  const mods = (parsedMods.alt ? 1 : 0) | (parsedMods.ctrl ? 2 : 0) | (parsedMods.shift ? 4 : 0);
  const accelerator = [...parsedMods.mods, def.value].join('+');
  return {
    accelerator,
    key: def.value,
    code: def.code,
    vk: def.vk,
    mods,
    ctrl: parsedMods.ctrl,
    alt: parsedMods.alt,
    shift: parsedMods.shift,
    group: def.group,
  };
}

export function normalizeExpandShortcut(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value === '') return '';
  return parseExpandShortcut(value)?.accelerator ?? null;
}

/** 返回与固定热键 / 系统键 / 另一自定义快捷键冲突时的中文提示；合法或禁用时返回 null。 */
export function getShortcutConflictReason(
  value: string,
  role: 'collapse' | 'expand',
  otherShortcut?: string,
): string | null {
  if (value === '') return null;
  const tokens = value.split('+').map((t) => t.trim());
  const rawKey = tokens.pop() ?? '';
  const upperKey = rawKey.toUpperCase();
  const parsedMods = parseModifierTokens(tokens);
  if (!parsedMods) return '包含不支持的修饰键或重复修饰键';
  if (upperKey === 'F8') return '与固定热键 F8（打点保存）冲突';
  if (upperKey === 'F9') return '与固定热键 F9（界面编辑）冲突';
  if (upperKey === 'F10') return '与固定热键 F10（全屏顶栏）冲突';
  if (upperKey === 'F12') return 'F12 为系统调试保留键，请更换其他按键';
  if (upperKey === 'ESC' || upperKey === 'ESCAPE') return '与固定热键 Esc（关闭浮层）冲突';
  if (upperKey === 'F4' && (parsedMods.ctrl || parsedMods.alt)) {
    return `${parsedMods.alt ? 'Alt+F4' : 'Ctrl+F4'} 为系统关闭快捷键`;
  }
  const normalized = role === 'collapse' ? normalizeCollapseShortcut(value) : normalizeExpandShortcut(value);
  if (normalized === null) {
    if (role === 'expand') {
      const def = EXPAND_KEY_BY_TOKEN.get(upperKey);
      if (def?.group === 'alnum') return '字母/数字键需搭配 Alt、Ctrl+Shift 或 Alt+Shift，避免误触打字或复制粘贴';
    }
    return role === 'collapse' ? '收起快捷键仅支持 F1–F7、F11 及其组合键' : '不支持的按键组合';
  }
  const normalizedOther =
    otherShortcut == null
      ? ''
      : role === 'collapse'
        ? normalizeExpandShortcut(otherShortcut) ?? ''
        : normalizeCollapseShortcut(otherShortcut) ?? '';
  if (normalized && normalizedOther && normalized === normalizedOther) {
    return role === 'collapse'
      ? `与「展开敌情 / Ban 位快捷键」（${normalizedOther}）冲突`
      : `与「收起 / 恢复全局快捷键」（${normalizedOther}）冲突`;
  }
  return null;
}

/** 联合归一化两个可自定义快捷键并阻止二者碰撞。 */
export function resolveOverlayShortcuts(
  rawCollapse: unknown,
  rawExpand: unknown,
  baseCollapse: string,
  baseExpand: string,
): { collapseShortcut: string; expandShortcut: string } {
  const hasRawCollapse = rawCollapse !== undefined;
  const hasRawExpand = rawExpand !== undefined;
  const candCollapse = normalizeCollapseShortcut(rawCollapse);
  const candExpand = normalizeExpandShortcut(rawExpand);
  let collapseShortcut = candCollapse ?? baseCollapse;
  let expandShortcut = candExpand ?? baseExpand;

  const collapseChanged = hasRawCollapse && candCollapse !== null && candCollapse !== baseCollapse;
  const expandChanged = hasRawExpand && candExpand !== null && candExpand !== baseExpand;
  if (collapseShortcut && expandShortcut && collapseShortcut === expandShortcut) {
    if ((hasRawExpand && !hasRawCollapse) || (expandChanged && !collapseChanged)) {
      expandShortcut = baseExpand !== collapseShortcut ? baseExpand : DEFAULT_EXPAND_SHORTCUT;
    } else if ((hasRawCollapse && !hasRawExpand) || (collapseChanged && !expandChanged)) {
      collapseShortcut = baseCollapse !== expandShortcut ? baseCollapse : DEFAULT_COLLAPSE_SHORTCUT;
    } else {
      // 同时写入且碰撞：保留收起键，展开键回退默认反引号（collapseShortcut 仅限功能键，绝不会与反引号碰撞）
      expandShortcut = DEFAULT_EXPAND_SHORTCUT;
    }
    if (collapseShortcut && expandShortcut && collapseShortcut === expandShortcut) {
      expandShortcut = collapseShortcut === DEFAULT_EXPAND_SHORTCUT ? '' : DEFAULT_EXPAND_SHORTCUT;
    }
  }
  return { collapseShortcut, expandShortcut };
}

/** 紧凑快捷键展示文案（用于窄悬浮按钮、胶囊和外侧窄栏，完整组合保留在 title）。 */
export function formatShortcutCompact(value: string): string {
  if (!value || value.length <= 10) return value;
  const parts = value.split('+');
  const key = parts.pop() ?? '';
  const shortKey =
    key === 'PageUp' ? 'PgUp'
      : key === 'PageDown' ? 'PgDn'
        : key === 'Insert' ? 'Ins'
          : key;
  const shortMods = parts.map((m) => (m === 'Ctrl' ? 'C' : m === 'Alt' ? 'A' : m === 'Shift' ? 'S' : m));
  return [...shortMods, shortKey].join('+');
}

/** 编码收起快捷键为 Win32 fg-active.flag 第二行绑定编号（0 = 禁用）。 */
export function encodeCollapseBinding(accelerator: string): number {
  const key = normalizeCollapseShortcut(accelerator);
  if (!key) return 0;
  const modifiers = (key.includes('Alt+') ? 1 : 0) | (key.includes('Ctrl+') ? 2 : 0) | (key.includes('Shift+') ? 4 : 0);
  return modifiers * 100 + Number(key.slice(key.lastIndexOf('F') + 1));
}

/** 编码展开快捷键为 Win32 fg-active.flag 第三行绑定编号：(mods << 8) | vk（0 = 禁用）。 */
export function encodeExpandBinding(accelerator: string): number {
  const parsed = parseExpandShortcut(accelerator);
  if (!parsed) return 0;
  return (parsed.mods << 8) | parsed.vk;
}

/**
 * 编码 fg-active.flag：
 * - 未传 expandAccelerator（兼容旧版 ak-cap）：
 *   - collapse=0 -> "1\n"（2 字节）
 *   - collapse>0 -> "1\nMMM\n"（6 字节，MMM 为三位十进制 Win32 MOD_* 掩码 + 两位 F 键序号）
 * - 传入 expandAccelerator（支持 expandHotkey 的新版 ak-cap）：
 *   - 固定 10 字节："1\n" + MMM + "\n" + XHH + "\n"（X 为 MOD_* 0..7，HH 为两位大写十六进制 VK，000 表示禁用）
 */
export function encodeForegroundFlag(
  collapseAccelerator = DEFAULT_COLLAPSE_SHORTCUT,
  expandAccelerator?: string,
): { flag: string; collapseBinding: number; expandBinding: number } {
  const collapseBinding = encodeCollapseBinding(collapseAccelerator);
  if (expandAccelerator === undefined) {
    const flag = collapseBinding ? `1\n${String(collapseBinding).padStart(3, '0')}\n` : '1\n';
    return { flag, collapseBinding, expandBinding: 0 };
  }
  let expandBinding = encodeExpandBinding(expandAccelerator);
  if (collapseBinding && expandBinding) {
    const collapseMods = Math.floor(collapseBinding / 100);
    const collapseVk = 0x70 + (collapseBinding % 100) - 1;
    const expandMods = expandBinding >> 8;
    const expandVk = expandBinding & 0xff;
    if (collapseMods === expandMods && collapseVk === expandVk) expandBinding = 0;
  }
  const cField = String(collapseBinding).padStart(3, '0');
  const eMods = expandBinding ? (expandBinding >> 8) : 0;
  const eVk = expandBinding ? (expandBinding & 0xff) : 0;
  const eField = `${eMods}${eVk.toString(16).toUpperCase().padStart(2, '0')}`;
  return { flag: `1\n${cField}\n${eField}\n`, collapseBinding, expandBinding };
}

/** 渲染端本地 KeyboardEvent 匹配辅助（严格匹配修饰键与物理 code / 字符 key）。 */
export function matchesShortcutEvent(
  e: { code?: string; key?: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean; repeat?: boolean },
  accelerator: string,
): boolean {
  if (!accelerator || e.repeat) return false;
  const parsed = parseExpandShortcut(accelerator);
  if (!parsed) return false;
  if (Boolean(e.ctrlKey) !== parsed.ctrl) return false;
  if (Boolean(e.altKey) !== parsed.alt) return false;
  if (Boolean(e.shiftKey) !== parsed.shift) return false;
  if (Boolean(e.metaKey)) return false;
  if (e.code) return e.code === parsed.code;
  if (typeof e.key === 'string') {
    return parsed.group === 'alnum' ? e.key.toUpperCase() === parsed.key : e.key === parsed.key;
  }
  return false;
}

export function splitShortcutParts(value: string): { modifier: string; key: string } {
  if (!value) return { modifier: '', key: '' };
  const parts = value.split('+');
  const key = parts.pop() ?? '';
  return { modifier: parts.join('+'), key };
}
