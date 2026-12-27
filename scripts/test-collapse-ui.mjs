// REQ-033：编译真实组件，模拟桥接推送，检查收起时剩余的直点区域和设置项。
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles } = buildSync({
  absWorkingDir: root, bundle: true, write: false, platform: 'node', format: 'cjs',
  tsconfig: 'tsconfig.ui.json', loader: { '.css': 'empty' }, external: ['preact/hooks'],
  stdin: { resolveDir: root, loader: 'ts', contents: `
    export { OverlayApp } from './ui/overlay/OverlayApp';
    export { BoardProjectionLayer } from './ui/overlay/widgets/BoardProjectionLayer';
    export { BossPredictWidget } from './ui/overlay/widgets/BossPredictWidget';
    export { RailApp } from './ui/rail/RailApp';
    export { FullscreenTopBar } from './ui/overlay/widgets/FullscreenTopBar';
    export { CollapseShortcut } from './ui/studio/career/CollapseShortcut';
    export { ExpandShortcut } from './ui/studio/career/ExpandShortcut';
    export { BanPoolWidget } from './ui/overlay/widgets/BanPoolWidget';
    export { EnemyWidget } from './ui/overlay/widgets/EnemyWidget';
    export { normalizeOverlayPreferences as normalize } from './ui/shared/phase-layout';
  ` },
});

const events = {}, changes = [], hover = [];
const api = {
  ready() {}, async getPreferences() {}, async routeData() {},
  setPreferences: patch => changes.push(patch),
  setHoverInteractive: value => hover.push(value),
};
for (const event of ['Frame', 'Status', 'SimState', 'Preferences', 'Cursor', 'Modal', 'DrawerToggle', 'PluginTheme']) {
  api['on' + event] = fn => {
    assert.ok(!events[event], '不应重复订阅 ' + event);
    events[event] = fn;
    return () => { delete events[event]; };
  };
}
const win = { overlayApi: api, railApi: api, addEventListener() {}, removeEventListener() {}, innerWidth: 960, innerHeight: 540 };
let hitTarget = 'data-direct-click', themeStyle;
const doc = {
  elementFromPoint: () => ({ closest: selector => selector.includes(hitTarget) ? {} : null }),
  addEventListener() {},
  removeEventListener() {},
  documentElement: { dataset: {}, removeAttribute() {} },
  head: { appendChild(style) { themeStyle = style; } },
  getElementById: id => themeStyle?.id === id ? themeStyle : null,
  createElement: () => ({ setAttribute() {}, remove() { themeStyle = null; } }),
};

// 保留顶层 hook 状态，只在首次渲染后运行 OverlayApp 的订阅。
let slots, cursor, effects;
const hooks = {
  useState(initial) {
    const i = cursor++, state = slots;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [state[i], next => { state[i] = typeof next === 'function' ? next(state[i]) : next; }];
  },
  useRef: initial => slots[cursor++] ??= { current: initial },
  useMemo: fn => fn(),
  useEffect(fn, deps) {
    const i = cursor++, state = slots;
    if (deps && state[i] && deps.length === state[i].deps?.length && deps.every((v, n) => v === state[i].deps[n])) return;
    effects.push(() => {
      state[i]?.cleanup?.();
      const cleanup = fn();
      state[i] = { deps, cleanup };
      return cleanup;
    });
  },
  useLayoutEffect(fn, deps) {
    const i = cursor++, state = slots;
    if (deps && state[i] && deps.length === state[i].deps?.length && deps.every((v, n) => v === state[i].deps[n])) return;
    effects.push(() => {
      state[i]?.cleanup?.();
      const cleanup = fn();
      state[i] = { deps, cleanup };
      return cleanup;
    });
  },
};
const mod = {};
new Function('module', 'require', 'window', 'document', outputFiles[0].text)(
  mod, name => { assert.equal(name, 'preact/hooks'); return hooks; }, win, doc,
);
const { OverlayApp, BoardProjectionLayer, BossPredictWidget, RailApp, FullscreenTopBar, CollapseShortcut, ExpandShortcut, BanPoolWidget, EnemyWidget, normalize } = mod.exports;
const overlay = [];
function render(Component, props, state = []) {
  slots = state;
  cursor = 0;
  effects = [];
  return Component(props);
}
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree?.props) return [];
  return [tree, ...nodes(tree.props.children)];
}
const buttons = tree => nodes(tree).filter(n => n.type === 'button');
const app = () => render(OverlayApp, {}, overlay);
const bar = tree => render(FullscreenTopBar, nodes(tree).find(n => n.type === FullscreenTopBar).props);
app();
const cleanups = effects.map(fn => fn());
const prep = round => ({
  round, phase: 'prep', mySeat: 1,
  board: [{ x: 2, y: 2, skillfulKey: 'a' }, { x: 2, y: 3, skillfulKey: 'b' }, { x: 5, y: 8, n: '远端' }],
  covenants: [{ id: 'skillfulShip', active: true, stackCount: 40, tiers: [2] }],
});
events.Frame({ state: prep(14), listening: true });
events.Preferences(normalize({ collapseShortcut: 'Shift+Ctrl+F11' }));
for (const open of [false, true]) {
  if (open) events.DrawerToggle();
  const tab = bar(app());
  const btn = buttons(tab).find(n => n.props['aria-label'] === '收起悬浮窗');
  assert.equal(btn.props['data-direct-click'], '1');
  assert.match(btn.props.title, /Ctrl\+Shift\+F11/);
  btn.props.onClick();
  assert.deepEqual(changes.pop(), { collapsed: true });
  assert.equal(nodes(tab).some(n => n.props.class === 'ov-top-drawer'), open);
}
for (const calibrating of [true, false]) {
  events.Status({ widgetsHidden: false, railVisible: false, targetTitle: '', unlocked: true, calibrating });
  buttons(bar(app())).find(n => n.props['aria-label'] === '收起悬浮窗').props.onClick();
  assert.deepEqual(changes.pop(), { collapsed: true });
}
events.Status({ widgetsHidden: false, railVisible: false, targetTitle: '', unlocked: false });
app();
hitTarget = 'data-skillful-hover';
events.Cursor({ inside: true, x: 0.7, y: 0.6 });
const projected = nodes(app()).find(n => n.type === BoardProjectionLayer).props.aura;
assert.deepEqual(projected.missed.map(u => u.name), ['远端']);
assert.deepEqual(hover, [], '灵巧悬停不应抢占直点');
hitTarget = 'data-direct-click';
events.Modal({ tab: 'sim' });
events.Cursor({ inside: true, x: 0.75, y: 0.01 });
events.Status({ widgetsHidden: true, railVisible: true, targetTitle: '', unlocked: false });
assert.deepEqual(hover, [true, false], '收起时必须释放旧热区');
events.Frame({ state: prep(15), listening: true });
const progress = { round: 15, seat: 1, status: 'running', bossProgress: { seconds: 12, damage: 310000, remaining: 66 } };
events.SimState(progress);
events.PluginTheme({ pluginId: 'demo', revision: 1, css: ':root { --ov-accent: #abc; }' });
assert.equal(doc.documentElement.dataset.akTheme, 'demo', '收起后保持主题热同步');
const hidden = app();
assert.deepEqual(hidden.props.children.filter(n => n && !n.props.hidden).map(n => n.type), [FullscreenTopBar],
  '收起无棋盘、浮层或挂件热区');
assert.equal(nodes(hidden).find(n => n.props.class === 'ov-widgets').props.hidden, true, '保留战斗计时组件');
const restore = bar(hidden);
assert.equal(nodes(restore).length, 1);
assert.equal(restore.props['data-direct-click'], '1');
assert.equal(restore.props['data-top-drawer-zone'], undefined, '悬停恢复按钮不应弹抽屉');
restore.props.onClick();
assert.deepEqual(changes.pop(), { collapsed: false });
events.Status({ widgetsHidden: false, railVisible: false, targetTitle: '', unlocked: false });
const restored = app();
assert.equal(nodes(restored).find(n => n.type === FullscreenTopBar).props.state.round, 15);
assert.equal(nodes(restored).find(n => n.type === BossPredictWidget).props.sim, progress, '展开后接续最新推演进度');
assert.equal(nodes(restored).find(n => n.type === BoardProjectionLayer).props.aura, null, '展开不应残留灵巧投影');
assert.equal(nodes(restored).find(n => 'tab' in n.props).props.tab, null);
assert.equal(nodes(bar(restored)).some(n => n.props.class === 'ov-top-drawer'), false);
events.PluginTheme(null);
assert.equal(themeStyle, null);
cleanups.forEach(cleanup => cleanup?.());
assert.deepEqual(events, {}, '卸载后应释放主题、推演及状态订阅');
buttons(render(RailApp)).find(n => n.props.title?.includes('收起悬浮窗')).props.onClick();
assert.deepEqual(changes.pop(), { collapsed: true });

assert.equal(normalize({}).collapsed, false);
assert.equal(normalize({ collapseShortcut: 'F8' }).collapseShortcut, 'F7');
assert.equal(normalize({ collapseShortcut: '' }).collapseShortcut, '');
const controls = value => render(CollapseShortcut, { value, change: v => changes.push(v) });
const [mods, keys] = nodes(controls('Ctrl+F7')).filter(n => n.type === 'select');
assert.equal(mods.props.value, 'Ctrl');
assert.equal(keys.props.value, 'F7');
assert.deepEqual(nodes(keys).filter(n => n.type === 'option' && !n.props.disabled).map(n => n.props.value),
  ['', 'F1', 'F2', 'F3', 'F5', 'F6', 'F7', 'F11']);
const select = (n, value) => n.props.onChange({ currentTarget: { value } });
select(mods, 'Ctrl+Alt+Shift');
select(keys, 'F4');
select(keys, '');
const disabled = controls('');
assert.equal(nodes(disabled).find(n => n.type === 'select').props.disabled, true);
buttons(disabled)[0].props.onClick();
assert.deepEqual(changes, ['Ctrl+Alt+Shift+F7', '', 'F7']);

// REQ-039: ExpandShortcut 控件、预加载禁用、冲突提示清理、长组合紧凑文案同步
const expandChanges = [];
const expandControls = (value, conflictWith = 'F7', state = []) =>
  render(ExpandShortcut, { value, conflictWith, change: v => expandChanges.push(v) }, state);
assert.equal(nodes(render(CollapseShortcut, { value: undefined, change() {} }, [])).find(n => n.type === 'select').props.disabled, true,
  'CollapseShortcut 未加载完成时修饰键也必须禁用');
assert.equal(nodes(expandControls(undefined, 'F7', [])).find(n => n.type === 'select').props.disabled, true,
  'ExpandShortcut 未加载完成时修饰键也必须禁用');

const [expMods, expKeys] = nodes(expandControls('`', 'F7')).filter(n => n.type === 'select');
assert.equal(expMods.props.value, '');
assert.equal(expKeys.props.value, '`');
const expOptions = nodes(expKeys).filter(n => n.type === 'option');
assert.equal(expOptions.find(o => o.props.value === 'F7').props.disabled, true, '与收起键 F7 冲突的选项应禁用');
assert.equal(expOptions.find(o => o.props.value === 'E').props.disabled, true, '无修饰键时字母键应禁用');
assert.equal(expOptions.find(o => o.props.value === '[').props.disabled, false, '符号键无需修饰键');
const altExpand = expandControls('Alt+E', 'F7');
const [altMods, altKeys] = nodes(altExpand).filter(n => n.type === 'select');
assert.equal(altMods.props.value, 'Alt');
assert.equal(altKeys.props.value, 'E');
assert.equal(nodes(altKeys).filter(n => n.type === 'option').find(o => o.props.value === 'Q').props.disabled, false);
assert.match(nodes(altKeys).filter(n => n.type === 'option').find(o => o.props.value === 'F4').props.children.join(''), /冲突/);
select(altKeys, 'Q');
buttons(altExpand)[0].props.onClick();
select(altKeys, '');
assert.deepEqual(expandChanges, ['Alt+Q', '`', '']);

// 冲突提示清理：点击冲突默认键触发 alert 后，另一方解除冲突必须自动清掉旧 alert
const collapseAlertState = [];
let cTree = render(CollapseShortcut, { value: 'F6', conflictWith: 'F7', change() {} }, collapseAlertState);
effects.map(fn => fn());
buttons(cTree)[0].props.onClick();
cTree = render(CollapseShortcut, { value: 'F6', conflictWith: 'F7', change() {} }, collapseAlertState);
effects.map(fn => fn());
assert.ok(nodes(cTree).some(n => n.props?.role === 'alert'), '冲突时应显示 alert');
cTree = render(CollapseShortcut, { value: 'F6', conflictWith: '`', change() {} }, collapseAlertState);
effects.map(fn => fn());
cTree = render(CollapseShortcut, { value: 'F6', conflictWith: '`', change() {} }, collapseAlertState);
assert.equal(nodes(cTree).some(n => n.props?.role === 'alert'), false, '对方解除冲突后旧 alert 必须自动清除');

const expandAlertState = [];
let eTree = render(ExpandShortcut, { value: 'F6', conflictWith: '`', change() {} }, expandAlertState);
effects.map(fn => fn());
select(nodes(eTree).filter(n => n.type === 'select')[1], 'F8');
eTree = render(ExpandShortcut, { value: 'F6', conflictWith: '`', change() {} }, expandAlertState);
effects.map(fn => fn());
assert.ok(nodes(eTree).some(n => n.props?.role === 'alert'), 'ExpandShortcut 冲突时应显示 alert');
eTree = render(ExpandShortcut, { value: 'F6', conflictWith: 'F7', change() {} }, expandAlertState);
effects.map(fn => fn());
eTree = render(ExpandShortcut, { value: 'F6', conflictWith: 'F7', change() {} }, expandAlertState);
assert.equal(nodes(eTree).some(n => n.props?.role === 'alert'), false, 'ExpandShortcut 更新 conflictWith 后旧 alert 必须自动清除');

// 核验 RailApp / BanPoolWidget / EnemyWidget 动态快捷键文案与长组合紧凑显示
const textOf = tree => {
  if (Array.isArray(tree)) return tree.map(textOf).join('');
  if (tree == null || typeof tree === 'boolean') return '';
  if (typeof tree !== 'object') return String(tree);
  return textOf(tree.props?.children);
};
const railCustom = [];
render(RailApp, {}, railCustom);
const railCleanup = effects.map(fn => fn());
events.Preferences(normalize({ expandShortcut: 'Alt+E' }));
assert.match(textOf(render(RailApp, {}, railCustom)), /F9 编辑 · Alt\+E 展开\/收起/);
events.Preferences(normalize({ expandShortcut: 'Ctrl+Alt+Shift+PageDown' }));
const railLongFoot = nodes(render(RailApp, {}, railCustom)).find(n => n.props?.class === 'rail-foot');
assert.equal(textOf(railLongFoot), 'F9 编辑 · C+A+S+PgDn 展开/收起');
assert.match(railLongFoot.props.title, /Ctrl\+Alt\+Shift\+PageDown/);
events.Preferences(normalize({ expandShortcut: '' }));
assert.equal(textOf(nodes(render(RailApp, {}, railCustom)).find(n => n.props?.class === 'rail-foot')), 'F9 编辑');
railCleanup.forEach(c => c?.());

const banPoolState = {
  banPool: {
    source: 'room',
    bonds: [{ id: 'b1', name: '测试', isCore: true, banned: [], survivors: [] }],
    phoneCombos: [],
    pagerCombos: [],
    options: [{ index: 0, bonds: [{ id: 'b1', name: '测试' }] }],
  },
};
const banPill = render(BanPoolWidget, {
  state: banPoolState, assetsBase: '/a', active: true, unlocked: false, defaultExpanded: false, expandShortcut: 'Ctrl+Alt+Shift+PageDown', toggleSignal: 0,
}, []);
assert.match(textOf(banPill), /C\+A\+S\+PgDn 展开 ▴/);
assert.match(banPill.props.title, /Ctrl\+Alt\+Shift\+PageDown/);
const banPillDisabled = render(BanPoolWidget, {
  state: banPoolState, assetsBase: '/a', active: true, unlocked: false, defaultExpanded: false, expandShortcut: '', toggleSignal: 0,
}, []);
assert.doesNotMatch(textOf(banPillDisabled), /`/);

const enemyTree = render(EnemyWidget, {
  state: { round: 2, phase: 'prep', wavePlan: [{ round: 2, enemies: [] }, { round: 3, enemies: [] }] },
  spec: { variant: 'prep' }, sim: null, assetsBase: '/a', unlocked: false, hovered: null, expandShortcut: 'Ctrl+Alt+Shift+PageDown', onHoverEnemy() {},
}, []);
const enemyBtn = buttons(enemyTree).find(b => b.props['data-direct-click'] === '1');
assert.match(enemyBtn.props.title, /Ctrl\+Alt\+Shift\+PageDown/);
assert.match(textOf(enemyBtn), /全部 \(C\+A\+S\+PgDn\)/);
console.log('PASS REQ-033 / REQ-039 顶栏直点、抽屉、侧栏、穿透、收起跟帧、自定义展开键、冲突清理及紧凑动态文案');
