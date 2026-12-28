/**
 * 画布循环：平静时降到约 30 帧，没人用时停下，几块画布互不饿死，高刷新率屏幕不画满。
 * 时间和屏幕刷新都是模拟的，不依赖浏览器。
 */
import assert from 'node:assert/strict';

let now = 0, serial = 0, vsync = 1000 / 60;
let frames = new Map(), timers = new Map();
const heard = {}, views = [];
Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });
globalThis.requestAnimationFrame = f => (frames.set(++serial, f), serial);
globalThis.cancelAnimationFrame = id => frames.delete(id);
globalThis.clearTimeout = id => timers.delete(id);
globalThis.window = {
  addEventListener: (name, f) => (heard[name] ??= []).push(f),
  setTimeout: (f, ms) => (timers.set(++serial, { f, at: now + ms }), serial),
};
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.IntersectionObserver = class {
  constructor(f) { this.see = on => f([{ isIntersecting: on }]); views.push(this); }
  observe() {}
  disconnect() {}
};
const happen = name => heard[name].forEach(f => f({ target: window }));

/** 往前走一段时间，每次屏幕刷新前先处理到点的定时器 */
let beat = 0;
function run(ms) {
  const end = now + ms;
  while (beat + vsync <= end) {
    beat += vsync;
    for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= beat) { now = Math.max(now, t.at); timers.delete(id); t.f(); }
    now = beat;
    const due = frames;
    frames = new Map();
    for (const f of due.values()) f(now);
  }
  now = end;
}

const { loop } = await import('../ui/studio/career/loop.ts');
function canvas(state) {
  const c = { state, at: [], flow: 1 };
  c.run = loop({}, (_dt, t, flow) => { c.at.push(t); c.flow = flow; return c.state; });
  c.view = views.at(-1);
  c.view.see(true);
  c.run.wake();
  return c;
}
/** 这段时间里每秒画几次 */
function rate(c, ms = 1000) {
  c.at.length = 0;
  run(ms);
  return Math.round(c.at.length / ms * 1000);
}
const about = (got, want, slack, what) => assert.ok(Math.abs(got - want) <= slack, `${what}：应为 ${want} 左右，实际 ${got}`);

// 动的时候满帧，平静后减半；叫醒后马上回到满帧。
const a = canvas(true);
about(rate(a), 60, 1, '动的时候');
a.state = 'rest';
run(100);
about(rate(a), 30, 1, '平静时');
a.state = true;
a.run.wake();
about(rate(a), 60, 1, '叫醒后');

// 两块画布错开一帧开始平静，都要有机会画，而且凑在同一帧。
a.state = 'rest';
run(vsync);
const b = canvas(true);
run(vsync * 2);
b.state = 'rest';
run(200);
about(rate(a), 30, 1, '两块都平静时的第一块');
about(rate(b), 30, 1, '两块都平静时的第二块');
a.at.length = b.at.length = 0;
run(500);
assert.deepEqual(a.at, b.at, '平静时两块画布画在同一帧');

// 没人碰就慢慢停，停稳后不再占用；鼠标一动两块都接着走。
run(31_000);
assert.ok(a.flow === 0 && b.flow === 0, '停之前先慢下来');
assert.equal(rate(a), 0);
assert.equal(frames.size + timers.size, 0, '停稳后没有空转');
happen('pointermove');
about(rate(a), 30, 1, '鼠标回来后');
about(rate(b), 30, 1, '鼠标回来后的另一块');
assert.equal(a.flow, 1);

// 切到别的窗口马上开始停；这时真有东西要动，仍然满帧画完。
happen('blur');
run(2000);
assert.equal(rate(a), 0);
b.state = true;
b.run.wake();
about(rate(b), 60, 1, '失去焦点后数据变了');
b.state = 'rest';
run(100);
assert.equal(rate(b), 0);

// 滚出屏幕就停，回来接着走。
happen('focus');
a.view.see(false);
assert.equal(rate(a), 0);
a.view.see(true);
about(rate(a), 30, 1, '滚回来后');

// 各种刷新率：动的时候不超过 110 帧，也不低于 60；平静时都在 30 左右；两块画布不错开。
for (const hz of [60, 75, 90, 100, 120, 144, 165, 240]) {
  vsync = 1000 / hz;
  beat = now;
  happen('pointermove');
  a.state = b.state = true;
  a.run.wake();
  run(vsync);
  b.run.wake();
  run(300);
  const busy = rate(a);
  assert.ok(busy >= 59 && busy <= 111, `${hz} Hz 动的时候每秒 ${busy} 帧`);
  a.at.length = b.at.length = 0;
  run(300);
  assert.deepEqual(a.at, b.at, `${hz} Hz 时两块画布画在同一帧`);
  a.state = b.state = 'rest';
  run(300);
  const calm = rate(b);
  assert.ok(calm >= 24 && calm <= 34, `${hz} Hz 平静时每秒 ${calm} 帧`);
}

// 停掉以后不留任何动静。
a.run.stop();
b.run.stop();
happen('pointermove');
assert.equal(frames.size + timers.size, 0);
console.log('画布循环通过');
