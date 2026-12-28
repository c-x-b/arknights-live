import { clamp } from './palette.ts';

export interface Wave {
  y: number[];
  v: number[];
  seed: number;
  remainder: number;
}

// 沿用正常 60 fps 时每帧 4 步的精度。换局加速和掉帧只增加步数，不改变弹簧步长。
const STEP_SECONDS = 1 / 240;

/** 推进一排相互牵引的弹簧。y 是相对水位的偏移，v 是竖直速度。 */
export function advanceWave(wave: Wave, dt: number, clock: number, slosh: number) {
  const { y, v, seed } = wave;
  const n = y.length;
  const elapsed = wave.remainder + dt;
  const passes = Math.floor(elapsed / STEP_SECONDS);
  wave.remainder = elapsed - passes * STEP_SECONDS;
  const q = STEP_SECONDS * 1.7;
  for (let pass = 0; pass < passes; pass++) {
    let mean = 0;
    for (let i = 0; i < n; i++) {
      const a = y[Math.max(0, i - 1)],
        b = y[Math.min(n - 1, i + 1)];
      v[i] += (1500 * (a + b - 2 * y[i]) - 26 * y[i] - 2.6 * v[i]) * q + slosh * Math.sin((i / n) * 7 + seed + clock * 3) * q * 26;
    }
    for (let i = 0; i < n; i++) {
      y[i] = clamp(y[i] + v[i] * q, -16, 16);
      mean += y[i];
    }
    mean /= n;
    for (let i = 0; i < n; i++) y[i] -= mean;
  }
}
