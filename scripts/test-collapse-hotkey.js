const assert = require('node:assert/strict');
const {
  normalizeCollapseShortcut: normalize,
  normalizeExpandShortcut,
  getShortcutConflictReason,
  resolveOverlayShortcuts,
  formatShortcutCompact,
  matchesShortcutEvent,
} = require('../dist/engine/collapse-shortcut');
const { CollapseHotkey } = require('../dist/main/collapse-hotkey');
const { normalizeOverlayPreferences: prefs } = require('../dist/main/overlay-prefs');
for (const value of ['F8', 'Shift+F9', 'F10', 'F12', '`', 'Esc', 'F0', 'A', 'Alt+F4', 'Ctrl+Shift+F4',
  'Cmd+F1', 'Ctrl+Control+F2', '+F3', 'F1+F2', 7, [], null, ' ']) assert.equal(normalize(value), null);
assert.equal(normalize(' Shift + control + Alt+f11'), 'Ctrl+Alt+Shift+F11');
assert.equal(normalize(''), '');
assert.equal(prefs({}).collapseShortcut, 'F7');
assert.equal(prefs({}).expandShortcut, '`');
const custom = prefs({ collapseShortcut: 'alt+f2', collapsed: true });
assert.equal(prefs({ collapseShortcut: 'Ctrl+F8', collapsed: 0 }, custom).collapseShortcut, 'Alt+F2');
assert.equal(prefs({ collapseShortcut: '' }, custom).collapseShortcut, '');
assert.equal(prefs({ collapsed: 'false' }, custom).collapsed, true);

// REQ-039: 自定义原反引号展开快捷键归一化、冲突校验与向后兼容
assert.equal(normalizeExpandShortcut('`'), '`');
assert.equal(normalizeExpandShortcut('Backquote'), '`');
assert.equal(normalizeExpandShortcut('shift+control+['), 'Ctrl+Shift+[');
assert.equal(normalizeExpandShortcut('alt+e'), 'Alt+E');
assert.equal(normalizeExpandShortcut('control+shift+9'), 'Ctrl+Shift+9');
assert.equal(normalizeExpandShortcut('pgup'), 'PageUp');
assert.equal(normalizeExpandShortcut('PgDn'), 'PageDown');
assert.equal(normalizeExpandShortcut('ins'), 'Insert');
assert.equal(normalizeExpandShortcut('f6'), 'F6');
assert.equal(normalizeExpandShortcut(''), '');
for (const bad of ['A', 'Shift+A', 'Ctrl+C', 'Ctrl+1', 'F8', 'F9', 'F10', 'F12', 'Esc', 'Escape',
  'Alt+F4', 'Ctrl+F4', 'Cmd+E', 'Alt+Alt+E', 'Tab', 'Delete', 'Space', 42, null]) {
  assert.equal(normalizeExpandShortcut(bad), null, `应拒绝非法展开快捷键: ${String(bad)}`);
}
assert.match(getShortcutConflictReason('F8', 'expand', 'F7'), /F8/);
assert.match(getShortcutConflictReason('F9', 'expand', 'F7'), /F9/);
assert.match(getShortcutConflictReason('F10', 'expand', 'F7'), /F10/);
assert.match(getShortcutConflictReason('Esc', 'expand', 'F7'), /Esc/);
assert.match(getShortcutConflictReason('F12', 'expand', 'F7'), /F12/);
assert.match(getShortcutConflictReason('Alt+F4', 'expand', 'F7'), /Alt\+F4/);
assert.match(getShortcutConflictReason('E', 'expand', 'F7'), /字母\/数字/);
assert.match(getShortcutConflictReason('Ctrl+F7', 'expand', 'Ctrl+F7'), /收起/);
assert.match(getShortcutConflictReason('F6', 'collapse', 'F6'), /展开/);
assert.equal(getShortcutConflictReason('', 'expand', 'F7'), null);

// 联合冲突保护（向后兼容旧配置无 expandShortcut + OverlayController 整包 merge 语义互不覆盖）
const withExpand = prefs({ collapseShortcut: 'F6', expandShortcut: 'Alt+E' });
assert.equal(withExpand.collapseShortcut, 'F6');
assert.equal(withExpand.expandShortcut, 'Alt+E');
assert.equal(prefs({ expandShortcut: 'F6' }, withExpand).expandShortcut, 'Alt+E', '补丁碰撞时保留原展开键');
assert.deepEqual(
  prefs({ ...withExpand, expandShortcut: 'F6' }, withExpand),
  { ...withExpand },
  '整包 merge 改展开键碰撞时不得覆盖为默认反引号',
);
const withFnExpand = prefs({ collapseShortcut: 'F7', expandShortcut: 'F6' });
assert.equal(prefs({ collapseShortcut: 'F6' }, withFnExpand).collapseShortcut, 'F7', '补丁碰撞时保留原收起键');
assert.deepEqual(
  prefs({ ...withFnExpand, collapseShortcut: 'F6' }, withFnExpand),
  { ...withFnExpand },
  '整包 merge 改收起键碰撞时不得清空/改写原展开键',
);
assert.deepEqual(resolveOverlayShortcuts('F6', 'F6', 'F7', '`'), { collapseShortcut: 'F6', expandShortcut: '`' });
assert.deepEqual(resolveOverlayShortcuts('F6', 'BAD', 'F7', 'F6'), { collapseShortcut: 'F7', expandShortcut: 'F6' });
assert.deepEqual(resolveOverlayShortcuts('BAD', 'F6', 'F6', 'Alt+E'), { collapseShortcut: 'F6', expandShortcut: 'Alt+E' });
assert.equal(formatShortcutCompact('`'), '`');
assert.equal(formatShortcutCompact('Alt+E'), 'Alt+E');
assert.equal(formatShortcutCompact('Ctrl+Alt+Shift+PageDown'), 'C+A+S+PgDn');
assert.equal(formatShortcutCompact('Ctrl+Shift+Insert'), 'C+S+Ins');

// 本地 KeyboardEvent 匹配
assert.equal(matchesShortcutEvent({ code: 'Backquote', key: '`' }, '`'), true);
assert.equal(matchesShortcutEvent({ code: 'Backquote', key: '`', repeat: true }, '`'), false);
assert.equal(matchesShortcutEvent({ code: 'Backquote', key: '`', ctrlKey: true }, '`'), false);
assert.equal(matchesShortcutEvent({ code: 'KeyE', key: 'e', altKey: true }, 'Alt+E'), true);
assert.equal(matchesShortcutEvent({ code: 'KeyE', key: 'E', altKey: true, shiftKey: true }, 'Alt+E'), false);
assert.equal(matchesShortcutEvent({ key: 'e', altKey: true }, 'Alt+E'), true);
assert.equal(matchesShortcutEvent({ code: 'BracketLeft', key: '[', ctrlKey: true, shiftKey: true }, 'Ctrl+Shift+['), true);
assert.equal(matchesShortcutEvent({ code: 'Backquote', key: '`' }, ''), false);

let fires = 0;
const keys = new Map();
const managed = new CollapseHotkey((key, handler) => {
  assert.equal(keys.size, 0);
  if (key === 'F1') return false;
  keys.set(key, handler);
  return true;
}, key => assert.ok(keys.delete(key)), () => fires++);
assert.ok(managed.sync('F7'));
assert.ok(managed.sync('F7'));
const late = keys.get('F7');
late();
assert.ok(managed.sync('Alt+F2'));
late();
keys.get('Alt+F2')();
assert.equal(fires, 2);
assert.equal(managed.sync('F1'), false);
assert.equal(keys.size, 0);
assert.ok(managed.sync('F7'));
assert.ok(managed.sync(''));
keys.get('F7')?.();
assert.equal(fires, 2);
console.log('PASS collapse & expand shortcut validation, conflicts, preferences and handoff');

// 模拟已启动的提权桥。真实文件协议、能力协商、撤销旧绑定、失焦和停止均不依赖 Windows。
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { LiveCapture } = require('../dist/live/capture');
  const { LiveSession } = require('../dist/live/session');

  // fg-active.flag 纯编码测试（v0/v1 兼容旧版，v2 10 字节支持自定义展开键）
  assert.deepEqual(LiveCapture.encodeForegroundFlag(''), { flag: '1\n', collapseBinding: 0, expandBinding: 0 });
  assert.deepEqual(LiveCapture.encodeForegroundFlag('F7'), { flag: '1\n007\n', collapseBinding: 7, expandBinding: 0 });
  assert.equal(LiveCapture.encodeForegroundFlag('F7', '`').flag, '1\n007\n0C0\n');
  assert.equal(LiveCapture.encodeForegroundFlag('', 'Alt+E').flag, '1\n000\n145\n');
  assert.equal(LiveCapture.encodeForegroundFlag('Ctrl+F2', '').flag, '1\n202\n000\n');
  assert.equal(LiveCapture.encodeForegroundFlag('Shift+Alt+Ctrl+F11', 'Ctrl+Shift+[').flag, '1\n711\n6DB\n');
  assert.equal(LiveCapture.encodeForegroundFlag('Ctrl+F7', 'Ctrl+F7').flag, '1\n207\n000\n', '自冲突时抑制展开键');
  assert.equal(LiveCapture.encodeForegroundFlag('F7', 'F8').flag, '1\n007\n000\n', '非法键抑制展开键');

  const dir = fs.mkdtempSync(path.join(__dirname, '../dist/test-collapse-'));
  try {
    const capture = new LiveCapture({ dir });
    const session = new LiveSession('');
    session.capture = capture;
    session.captureHotkeysReady = true;
    const setCapability = (collapseHotkey, expandHotkey) => {
      fs.writeFileSync(capture.statusFile, JSON.stringify({ status: 'running', collapseHotkey, expandHotkey }));
      const st = capture.status();
      session.captureCollapseReady = st.collapseHotkey === true;
      session.captureExpandReady = st.expandHotkey === true;
    };
    const flag = () => fs.readFileSync(capture.fgFlagFile, 'utf8');
    setCapability(undefined, undefined);
    assert.equal(session.hasElevatedCollapse(), false);
    assert.equal(session.hasElevatedExpand(), false);
    session.setForegroundCapture(true);
    assert.equal(flag(), '1\n');
    setCapability(true, undefined);
    assert.equal(session.hasElevatedCollapse(), true);
    assert.equal(session.hasElevatedExpand(), false);
    session.setForegroundCapture(true);
    assert.equal(flag(), '1\n007\n');
    const events = [];
    session.on('hotkey', ev => events.push(ev.key));
    const enqueue = (binding, k = 'Collapse') =>
      fs.appendFileSync(capture.hotkeyFile, JSON.stringify({ k, binding, fg: '1', t: Date.now() }) + '\n');
    enqueue(7);
    session.setForegroundCapture(true, 'Shift+Alt+Ctrl+F11');
    assert.equal(flag(), '1\n711\n');
    enqueue(711);
    enqueue(0, 'F10');
    enqueue(0, '`');
    session.drainHotkeys();
    assert.deepEqual(events, ['Collapse', 'F10', '`']);

    // 开启 expandHotkey 能力位：切至 v2 10 字节协议并校验 stale expand binding 拦截
    setCapability(true, true);
    assert.equal(session.hasElevatedExpand(), true);
    session.setForegroundCapture(true, 'F7', 'Alt+E');
    assert.equal(flag(), '1\n007\n145\n');
    enqueue(0x00c0, '`'); // 旧默认反引号队列残留 -> 应丢弃
    enqueue((1 << 8) | 0x45, '`'); // 当前 Alt+E -> 应通过
    session.drainHotkeys();
    assert.deepEqual(events, ['Collapse', 'F10', '`', '`']);

    session.setForegroundCapture(true, 'F7', '');
    assert.equal(flag(), '1\n007\n000\n');
    enqueue((1 << 8) | 0x45, '`');
    session.drainHotkeys();
    assert.equal(events.length, 4, '禁用展开键后不应透传按键');

    for (const key of ['Ctrl+F4', 'F10', '']) {
      session.setForegroundCapture(true, key);
      assert.equal(flag(), '1\n000\n0C0\n');
      enqueue(711);
      session.drainHotkeys();
    }
    session.setForegroundCapture(true, 'Ctrl+F1', 'Insert');
    assert.equal(flag(), '1\n201\n02D\n');
    session.setForegroundCapture(false);
    assert.equal(fs.existsSync(capture.fgFlagFile), false);
    enqueue(201);
    enqueue(0x002d, '`');
    session.drainHotkeys();
    assert.deepEqual(events, ['Collapse', 'F10', '`', '`']);
    session.stopping = true;
    session.setForegroundCapture(true);
    assert.equal(fs.existsSync(capture.fgFlagFile), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log('PASS elevated collapse & expand bridge capability, rebinding, foreground and stop');
