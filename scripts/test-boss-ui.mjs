import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { computePhaseLayout, resolveOverlayPhase } from '../ui/shared/phase-layout.ts';

// 内存打包实际组件并检查 Preact VNode，无需 Electron、浏览器或写入构建目录。
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../ui/overlay/widgets/BossPredictWidget.tsx', import.meta.url))],
  bundle: true, write: false, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact',
});
const { BossPredictWidget } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

function flatten(node) {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (node == null || typeof node === 'boolean') return [];
  if (typeof node !== 'object') return [String(node)];
  return [node, ...flatten(node.props.children)];
}
const text = nodes => nodes.filter(x => typeof x === 'string').join('');
const state = { round: 15, phase: 'prep', mySeat: 2, boss: { name: '测试首领' } };
const boss = {
  poolHp: 2_000_000, meanDamage: 500_000, minDamage: 300_000, maxDamage: 700_000,
  killSec: 41.23, kills: 2, seeds: 3, elapsedMs: 125.4, errors: 0, participants: 3, expected: 4,
  units: Array.from({ length: 8 }, (_, i) => ({
    uid: i, name: '干员' + i, damage: i * 10_000, deaths: i === 1 ? 5 : 0,
  })),
};
const sim = { status: 'ready', seat: 2, round: 15, isSelf: true, boss, result: null };
const render = (simPatch, statePatch, extra) => flatten(BossPredictWidget({
  state: { ...state, ...statePatch }, sim: { ...sim, ...simPatch }, ...extra,
}));

let clicked = 0;
const nodes = render({}, {}, { hasR14Recap: true, onOpenR14Recap: () => clicked++ });
const body = text(nodes);
for (const fragment of ['R15', '我的伤害预测', '快照不全 3/4', '平均总伤 50.0万', '30.0万 – 70.0万', '血池占比 25.0%',
  '击杀均时 41.2 秒', '击杀 2/3 遍', '阵亡预警 · 累计 干员1 ×5', '125 ms']) {
  assert.ok(body.includes(fragment), fragment);
}
const direct = nodes.filter(n => n.props?.['data-direct-click'] || n.props?.['data-interactive-surface']);
assert.equal(direct.length, 1, '仅战报按钮允许直点');
assert.equal(direct[0].props.children, 'R14 战报');
direct[0].props.onClick();
assert.equal(clicked, 1);
assert.equal(nodes.filter(n => n.props?.class === 'ov-bp-rank').length, 6);
assert.ok(body.indexOf('干员7') < body.indexOf('干员6'));
assert.equal(boss.units[0].uid, 0, '展示排序不改写 IPC 结果');
assert.match(text(render({ status: 'running' })), /平均总伤.*继续采样/);
assert.match(text(render({ status: 'running', boss: undefined })), /正在推演/);
assert.match(text(render({ status: 'error', error: '样本异常' })), /样本异常/);
assert.match(text(render({ status: 'disabled' })), /推演已关闭/);
assert.match(text(render({ seat: 3, isSelf: false }, { viewingSeat: 3 })), /队友 3P伤害预测.*平均总伤/);
for (const patch of [{ stale: true }, { round: 14 }, { seat: 4 }, { status: 'disabled' }, { isFutureWave: true }]) {
  assert.doesNotMatch(text(render(patch)), /平均总伤|阵亡预警/);
}
assert.doesNotMatch(text(render({}, { viewingSeat: 3 })), /平均总伤/);
assert.match(text(render({ seat: 3, bossSelectedSeat: 3, isSelf: false })), /队友 3P伤害预测/);
assert.equal(text(render({}, { round: 13 })), '');
const solo = text(render({ round: 14, boss: {
  ...boss, poolHp: 0, participants: 1, expected: 1, kills: 0, killSec: null, units: [], errors: 1,
} }, { round: 14 }));
assert.match(solo, /单人.*血池占比 —.*未击杀.*引擎异常 1 次/);
assert.doesNotMatch(solo, /NaN|Infinity|战报|阵亡预警/);
for (const phase of ['prep', 'battle', 'assist', 'waiting', 'result', 'idle']) {
  const layout = computePhaseLayout(resolveOverlayPhase({ ...state, phase }));
  assert.equal(layout.boss_predict.visible, phase === 'prep');
}
console.log('Boss 预测卡的首遍采样、伤害/血池、排行/阵亡、观战隔离、战报直点与阶段避让通过');

const red = {
  uid: 7, name: '甲', skill: 'S2', peak: 345000, count: 2, loss: 645000,
  base: 262000, sources: ['魔王 S2 鼓舞', '铃兰 S3 脆弱'], approximate: false, snapshot: {},
};
const yellow = {
  ...red, uid: 8, name: '乙', skill: '普攻', peak: 299999, count: 0, loss: 0, approximate: true,
};
const limits = [red, yellow];
const combined = render({ limits }, {}, { hasR14Recap: true, onOpenR14Recap: () => clicked++ });
const actions = combined.filter(n => n.props?.['data-direct-click'] || n.props?.['data-interactive-surface']);
assert.deepEqual(actions.map(n => n.props.children), ['R14 战报', '翻页 ↓'], '战报与限伤并存时仅允许两处直点');
actions[0].props.onClick();
assert.equal(clicked, 2);
const warning = render({ status: 'running', boss: undefined, limits });
const message = text(warning);
for (const fragment of ['正在推演', '触限 1 项', '逼近 1 项', '已触限 · 甲 S2 · 峰值 345,000',
  '带拐触限 · 本体 262,000', '累计 2 次 · 整击损失约 64.5万', '魔王 S2 鼓舞 + 铃兰 S3 脆弱',
  '逼近 · 乙 普攻 · 峰值 299,999', '估算 · 去拐']) {
  assert.ok(message.includes(fragment), fragment);
}
const one = patch => text(render({ limits: [{ ...red, ...patch }] }));
assert.match(one({ base: 299999.01 }), /本体已触限 300,000/);
assert.match(one({ base: null, sources: [] }), /去拐伤害未知.*待确认/);
assert.doesNotMatch(one({ base: null }), /带拐触限|本体已触限/);
assert.doesNotMatch(one(yellow), /已触限|带拐触限|整击损失/);
assert.match(text(render({ boss: { ...boss, limits } })), /带拐触限/);
assert.match(text(render({ boss: { ...boss, probeUnavailable: true } })), /不支持限伤检查/);
assert.match(text(render({ boss: { ...boss, probeErrors: 1 } })), /限伤归因不完整/);
for (const patch of [{ stale: true }, { round: 14 }, { seat: 3 }, { status: 'error' }, { isFutureWave: true }]) {
  assert.doesNotMatch(text(render({ ...patch, limits })), /限伤|触限|逼近/);
}
const controls = warning.filter(n => n.props?.['data-direct-click'] || n.props?.['data-interactive-surface']);
assert.equal(controls.length, 1);
assert.equal(controls[0].type, 'button');
const scrollBox = { scrollTop: 0, scrollHeight: 96, clientHeight: 48 };
const click = () => controls[0].props.onClick({ currentTarget: {
  closest: () => ({ querySelector: () => scrollBox }),
} });
click();
assert.equal(scrollBox.scrollTop, 48);
click();
assert.equal(scrollBox.scrollTop, 0);
console.log('Boss 限伤流式预警、去拐、临界取整、旧结果隔离和穿透翻页通过');

assert.match(text(render({ status: 'running', boss: undefined, bossProgress: { seconds: 12, damage: 310000, remaining: 66 } })),
  /已推演 12 秒 · 累计 31.0万 · 血池剩余 66%/);
