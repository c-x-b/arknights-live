// npm run build 后用 Node 24 运行。只读本地录像，计时到详情数据返回，不含 Electron 绘制。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { ReviewLoader } from '../ui/studio/career/review-loader.ts';
import { ReviewReader, listCareerRecords } from '../dist/main/career-index.js';
import { ROOT_DIR, PRIVATE_RECORDS_DIR, FIXTURE_RECORDS_DIR } from './record-helper.js';

const local = fs.existsSync(PRIVATE_RECORDS_DIR) ? listCareerRecords(PRIVATE_RECORDS_DIR).filter(r => r.size > 1_000_000) : [];
const dir = local.length >= 4 ? PRIVATE_RECORDS_DIR : FIXTURE_RECORDS_DIR;
const files = (local.length >= 4 ? local : listCareerRecords(dir).filter(r => r.size > 500_000))
  .sort((a, b) => a.file < b.file ? -1 : 1).slice(0, 4);
assert.equal(files.length, 4);
console.log(dir === PRIVATE_RECORDS_DIR ? '本地录像' : '公开样例', files.map(r => Math.round(r.size / 1024)), 'KiB');

async function run(sequence, interval) {
  const reader = new ReviewReader(ROOT_DIR, dir, path.join(ROOT_DIR, 'assets'), os.tmpdir());
  let reads = 0;
  const loader = new ReviewLoader(file => {
    reads++;
    return reader.read(file, 'review');
  });
  try {
    let start;
    const { promise, resolve } = Promise.withResolvers();
    for (const [i, key] of [...sequence].entries()) {
      if (i) await delay(interval);
      const { file, size, mtimeMs } = files['ABCD'.indexOf(key)];
      start = performance.now();
      loader.select(file, size + '/' + mtimeMs, i === sequence.length - 1 ? resolve : () => {});
    }
    const review = await promise;
    const ms = Math.round(performance.now() - start);
    assert.equal(review?.meta.name, files[3].name);
    return { sequence, interval, reads, ms };
  } finally {
    reader.stop();
  }
}

// Worker 在主程序中不阻止退出。这里让独立进程等到最后一个结果。
const keep = setInterval(() => {}, 5000);
try {
  const rows = [await run('D', 0)];
  for (const interval of [150, 300, 600]) {
    rows.push(await run('ABCDABCD', interval));
    rows.push(await run('ABCABCAD', interval)); // 最后一局必定未命中缓存
  }
  console.table(rows);
} finally {
  clearInterval(keep);
}
