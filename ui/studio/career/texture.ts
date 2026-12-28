const SIDE = 128;
const STRENGTH = 0.4;

/** 磨砂颗粒：固定种子的随机浅点和深点，平均亮度不变，一格正好一个屏幕像素。 */
function grain(density: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const g = canvas.getContext('2d');
  if (!g) return 'none';
  const image = g.createImageData(SIDE, SIDE);
  let seed = 7;
  for (let i = 0; i < SIDE * SIDE; i++) {
    seed = (seed * 16807) % 2147483647;
    const r = (seed / 2147483647) * 2 - 1,
      o = i * 4;
    image.data[o] = image.data[o + 1] = image.data[o + 2] = r > 0 ? 255 : 0;
    image.data[o + 3] = Math.round(255 * Math.abs(r) * (r > 0 ? 0.07 : 0.42) * STRENGTH);
  }
  g.putImageData(image, 0, 0);
  const size = SIDE / density + 'px';
  return `url(${canvas.toDataURL()}) 0 0 / ${size} ${size}`;
}

/** 把颗粒写进 --grain，换到像素比不同的屏幕时重做一张。 */
export function applyTexture(root: HTMLElement) {
  let query: MediaQueryList | undefined;
  const apply = () => {
    query?.removeEventListener('change', apply);
    const density = window.devicePixelRatio || 1;
    root.style.setProperty('--grain', grain(density));
    query = window.matchMedia(`(resolution: ${density}dppx)`);
    query.addEventListener('change', apply);
  };
  apply();
  return () => query?.removeEventListener('change', apply);
}
