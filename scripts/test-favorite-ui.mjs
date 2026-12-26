// REQ-034：用同一份 Career 状态检查列表、复盘、回放和收藏筛选。
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles } = buildSync({
  absWorkingDir: root, bundle: true, write: false, platform: 'node', format: 'cjs',
  tsconfig: 'tsconfig.ui.json', loader: { '.css': 'empty' }, external: ['preact/hooks', 'preact/compat', 'echarts/*'],
  stdin: { resolveDir: root, loader: 'ts', contents: `
    export { Career } from './ui/studio/career/Career';
    export { Settings } from './ui/studio/career/Companion';
    export { PluginManagerSection } from './ui/studio/settings/PluginManagerSection';
    export { CollapseShortcut } from './ui/studio/career/CollapseShortcut';
    export { DataDirectory } from './ui/studio/career/DataDirectory';
    export { MatchBar } from './ui/studio/career/Detail';
    export * from './ui/studio/career/Favorites';
  ` },
});
const [a, b] = ['C:\\记录\\a.jsonl', 'C:\\记录\\b.jsonl'];
const saved = new Set([b]), writes = [];
let failRead = true, failWrite = false;
const api = {
  onCareerProgress: () => () => {}, async careerIndex() { return []; },
  async listFavorites() {
    if (failRead) throw Error('read');
    return [...saved];
  },
  async setFavorite(file, on) {
    writes.push([file, on]);
    if (failWrite) throw Error('write');
    if (on) saved.add(file);
    else saved.delete(file);
    return on;
  },
};
const win = {
  api, matchMedia: () => ({ matches: false, addEventListener() {} }),
  addEventListener() {}, removeEventListener() {}, setTimeout() {}, clearTimeout() {},
};
let cursor, effects;
const slots = [];
const hooks = {
  useState(initial) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
  },
  useRef: initial => slots[cursor++] ??= { current: initial },
  useMemo: fn => fn(), useCallback: fn => fn,
  useEffect(fn, deps) {
    const i = cursor++;
    if (slots[i] && deps?.every((v, n) => v === slots[i].deps[n])) return;
    effects.push(() => {
      slots[i]?.cleanup?.();
      slots[i] = { deps, cleanup: fn() };
    });
  },
};
const mod = {};
new Function('module', 'require', 'window', outputFiles[0].text)(mod, name => {
  if (name === 'preact/compat') return { memo: fn => fn };
  assert.equal(name, 'preact/hooks');
  return hooks;
}, win);
const { Career, MatchBar, FavoriteButton, FavoriteFeedback, isFavorite } = mod.exports;
const props = {
  companion: { prefs: {} }, rescan: 0,
  records: [a, b].map(file => ({ file, name: file, size: 1024, mtimeMs: 0 })),
};
function render(extra) {
  cursor = 0;
  effects = [];
  const tree = Career({ ...props, ...extra });
  effects.forEach(fn => fn());
  return tree;
}
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree?.props) return [];
  return [tree, ...nodes(tree.props.children)];
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const component = (tree, type) => nodes(tree).find(n => n.type === type);
const rows = tree => nodes(tree).filter(n => n.props['data-record']).map(n => n.props['data-record']);
const listStar = (tree, file) => FavoriteButton(nodes(tree).find(n => n.type === FavoriteButton && n.props.match.file === file).props);
const barStar = tree => FavoriteButton(component(MatchBar(component(tree, MatchBar).props), FavoriteButton).props);
const feedback = tree => FavoriteFeedback(component(tree, FavoriteFeedback).props);
const filter = tree => nodes(tree).find(n => n.props.class === 'favorite-filter');
const click = node => node.props.onClick();

assert.equal(listStar(render(), a).props.disabled, true);
await settle();
const alert = feedback(render());
assert.equal(alert.props.role, 'alert');
failRead = false;
click(component(alert, 'button'));
render();
await settle();
let tree = render();
assert.equal(feedback(tree), null);
assert.equal(listStar(tree, b).props['aria-pressed'], true);
assert.equal(barStar(tree).props['aria-pressed'], false);
for (const entry of nodes(tree).filter(n => n.props.class === 'match-entry')) {
  assert.equal(component(component(entry, 'button'), FavoriteButton), undefined, '星标不嵌入回放按钮');
}
click(listStar(tree, a));
click(barStar(tree));
assert.equal(listStar(render(), a).props.disabled, true);
await settle();
assert.deepEqual(writes, [[a, true]], '同局写入中去重');
tree = render();
assert.equal(barStar(tree).props['aria-pressed'], true);
const replay = { board: true, boardFile: b };
click(barStar(render(replay)));
await settle();
assert.deepEqual(writes.at(-1), [b, false], '回放操作必须指向正在播放的文件');
tree = render(replay);
assert.equal(listStar(tree, b).props['aria-pressed'], false);
click(filter(tree));
tree = render(replay);
assert.deepEqual(rows(tree), [a]);
assert.equal(barStar(tree).props['aria-pressed'], false, '筛选不应切换回放中的收藏目标');
failWrite = true;
click(listStar(tree, a));
await settle();
tree = render(replay);
assert.deepEqual(rows(tree), [a]);
assert.equal(feedback(tree).props.role, 'alert');
failWrite = false;
click(listStar(tree, a));
await settle();
tree = render(replay);
assert.deepEqual(rows(tree), []);
assert.equal(feedback(tree), null);
assert.ok(nodes(tree).some(n => n.props.class === 'match-list-empty'));
click(filter(tree));
assert.deepEqual(rows(render(replay)), [a, b]);

const files = new Set([a]);
assert.ok(isFavorite({ file: a, official: {} }, files));
assert.ok(!isFavorite({ file: 'D:\\记录\\a.jsonl' }, files));
for (const match of [{ official: {} }, { file: a, demo: [] }]) {
  assert.equal(isFavorite(match, files), false);
  assert.equal(FavoriteButton({ match }), null);
  assert.equal(component(MatchBar({ match }), FavoriteButton), undefined);
}
assert.equal(component(MatchBar({ board: true }), FavoriteButton), undefined);
// 从真实 Career 入口检查合体后的设置页，避免合并时入口丢失或重复挂载。
const { Settings, PluginManagerSection, CollapseShortcut, DataDirectory } = mod.exports;
const settings = Settings(component(render(), Settings).props);
for (const section of [PluginManagerSection, CollapseShortcut, DataDirectory]) {
  assert.equal(nodes(settings).filter(n => n.type === section).length, 1, section.name);
}
console.log('PASS REQ-034 收藏同步、并发去重、筛选、读写失败、回放与仅概要隔离');
