const assert = require('node:assert/strict');
const { normalizeCollapseShortcut: normalize } = require('../dist/engine/collapse-shortcut');
const { CollapseHotkey } = require('../dist/main/collapse-hotkey');
const { normalizeOverlayPreferences: prefs } = require('../dist/main/overlay-prefs');
for (const value of ['F8', 'Shift+F9', 'F10', 'F12', '`', 'Esc', 'F0', 'A', 'Alt+F4', 'Ctrl+Shift+F4',
  'Cmd+F1', 'Ctrl+Control+F2', '+F3', 'F1+F2', 7, [], null, ' ']) assert.equal(normalize(value), null);
assert.equal(normalize(' Shift + control + Alt+f11'), 'Ctrl+Alt+Shift+F11');
assert.equal(normalize(''), '');
assert.equal(prefs({}).collapseShortcut, 'F7');
const custom = prefs({ collapseShortcut: 'alt+f2', collapsed: true });
assert.equal(prefs({ collapseShortcut: 'Ctrl+F8', collapsed: 0 }, custom).collapseShortcut, 'Alt+F2');
assert.equal(prefs({ collapseShortcut: '' }, custom).collapseShortcut, '');
assert.equal(prefs({ collapsed: 'false' }, custom).collapsed, true);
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
console.log('PASS collapse shortcut validation, preferences and handoff');

// 模拟已启动的提权桥。真实文件协议、能力协商、撤销旧绑定、失焦和停止均不依赖 Windows。
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { LiveCapture } = require('../dist/live/capture');
  const { LiveSession } = require('../dist/live/session');
  const dir = fs.mkdtempSync(path.join(__dirname, '../dist/test-collapse-'));
  try {
    const capture = new LiveCapture({ dir });
    const session = new LiveSession('');
    session.capture = capture;
    session.captureHotkeysReady = true;
    const setCapability = collapseHotkey => {
      fs.writeFileSync(capture.statusFile, JSON.stringify({ status: 'running', collapseHotkey }));
      session.captureCollapseReady = capture.status().collapseHotkey === true;
    };
    const flag = () => fs.readFileSync(capture.fgFlagFile, 'utf8');
    setCapability(undefined);
    assert.equal(session.hasElevatedCollapse(), false);
    session.setForegroundCapture(true);
    assert.equal(flag(), '1\n');
    setCapability(true);
    assert.equal(session.hasElevatedCollapse(), true);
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
    session.drainHotkeys();
    assert.deepEqual(events, ['Collapse', 'F10']);
    for (const key of ['Ctrl+F4', 'F10', '']) {
      session.setForegroundCapture(true, key);
      assert.equal(flag(), '1\n');
      enqueue(711);
      session.drainHotkeys();
    }
    session.setForegroundCapture(true, 'Ctrl+F1');
    assert.equal(flag(), '1\n201\n');
    session.setForegroundCapture(false);
    assert.equal(fs.existsSync(capture.fgFlagFile), false);
    enqueue(201);
    session.drainHotkeys();
    assert.deepEqual(events, ['Collapse', 'F10']);
    session.stopping = true;
    session.setForegroundCapture(true);
    assert.equal(fs.existsSync(capture.fgFlagFile), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log('PASS elevated collapse bridge capability, rebinding, foreground and stop');
