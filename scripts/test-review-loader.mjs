import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { ReviewLoader } from '../ui/studio/career/review-loader.ts';

const requests = [], shown = [];
const loader = new ReviewLoader(file => new Promise((resolve, reject) => requests.push({ file, resolve, reject })));
const pick = (file, stamp = '1') => loader.select(file, stamp, review => shown.push(review ?? 'error'));
async function finish(file, result = file) {
  assert.equal(requests.length, 1);
  const task = requests.shift();
  assert.equal(task.file, file);
  if (result === null) task.reject(new Error('bad record'));
  else task.resolve(result);
  await tick();
}

pick('A'); pick('B'); pick('C'); pick('A');
await finish('A');
assert.deepEqual(shown, ['A']);
assert.equal(requests.length, 0);
pick('B'); pick('C'); pick('D');
await finish('B');
assert.deepEqual(shown, ['A']);
pick('C'); pick('B');
assert.deepEqual(shown, ['A', 'B'], '命中缓存不等待在途的 D，也不再派发 C');
await finish('D');
assert.equal(requests.length, 0);
pick('A', '2'); pick('A', '3');
await finish('A', 'old');
assert.equal(shown.at(-1), 'B');
await finish('A', 'new');
assert.equal(shown.at(-1), 'new');
pick('E'); pick('F');
await finish('E', null);
assert.equal(shown.at(-1), 'new');
await finish('F', null);
assert.equal(shown.at(-1), 'error');
pick('F');
await finish('F');
assert.equal(shown.at(-1), 'F');
pick('G'); pick('H'); loader.clearSelection();
await finish('G');
assert.equal(shown.at(-1), 'F');
assert.equal(requests.length, 0, '离开页面后不再提交 H');
for (const file of ['I','J','K','L','M','N']) { pick(file); await finish(file); }
pick('I'); pick('O'); await finish('O');
pick('I');
assert.equal(shown.at(-1), 'I', '命中应更新使用顺序');
pick('J'); await finish('J');

// 提前读：点开已读好的不再请求；点别的局时排在用户要看的后面；同一局正在读就直接等它。
const seen = shown.length;
loader.prefetch('P', '1'); await finish('P');
assert.equal(shown.length, seen, '提前读不改变当前显示');
pick('P');
assert.equal(shown.at(-1), 'P');
assert.equal(requests.length, 0);
loader.prefetch('Q', '1'); loader.prefetch('R', '1'); loader.prefetch('S', '1'); pick('T');
await finish('Q'); await finish('T');
assert.equal(shown.at(-1), 'T');
assert.equal(requests.length, 0, '用户点了别的局，之前猜的不再读');
loader.prefetch('U', '1'); pick('U'); await finish('U');
assert.equal(shown.at(-1), 'U');
loader.prefetch('V', '1'); loader.prefetch('W', '1'); await finish('V'); await finish('W');
pick('Y'); loader.prefetch('Y', '1'); await finish('Y');
assert.equal(requests.length, 0, '正在读的那局不会读第二遍');
pick('U');
loader.prefetch('X', '1'); await finish('X', null);
assert.equal(shown.at(-1), 'U', '提前读失败不提示');
pick('X'); await finish('X');
assert.equal(shown.at(-1), 'X', '提前读失败后仍可正常打开');
console.log('PASS review selection, coalescing, stale replies, retry, version, prefetch and LRU');
