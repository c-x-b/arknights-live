/** 画布里用的黄：和界面同一个色相，只给明度和饱和度，保证水面、圆盘的颜色是一家。 */
const HUE = 82;

/** OKLCH 转线性 RGB */
function linear(l: number, c: number, h: number) {
  const x = c * Math.cos((h * Math.PI) / 180),
    y = c * Math.sin((h * Math.PI) / 180);
  l /= 100;
  const L = (l + 0.3963377774 * x + 0.2158037573 * y) ** 3,
    M = (l - 0.1055613458 * x - 0.0638541728 * y) ** 3,
    S = (l - 0.0894841775 * x - 1.291485548 * y) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}
/** 这个明度下屏幕能显示的最大饱和度 */
function maxChroma(l: number, h: number) {
  let lo = 0,
    hi = 0.4;
  for (let i = 0; i < 18; i++) {
    const c = (lo + hi) / 2;
    if (linear(l, c, h).every((v) => v >= 0 && v <= 1)) lo = c;
    else hi = c;
  }
  return lo;
}
const encode = (v: number) => (v < 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

const known = new Map<number, string>();
/** 明度 0–100，饱和度是可显示上限的百分比。 */
export function tint(light: number, chroma: number, alpha = 1) {
  const key = light * 1000 + chroma;
  let rgb = known.get(key);
  if (!rgb) {
    rgb = linear(light, (maxChroma(light, HUE) * chroma) / 100, HUE)
      .map((v) => Math.round(255 * Math.min(1, encode(Math.max(0, v)))))
      .join(' ');
    known.set(key, rgb);
  }
  return `rgb(${rgb} / ${alpha})`;
}

export const white = (alpha: number) => `rgb(255 255 255 / ${alpha.toFixed(3)})`;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** 两头慢中间快 */
export const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
