import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { MatchReview } from '@engine/review';
import { createConfluence } from './confluence';
import { sourcesOf, type Layered, type SourceRow } from './review-model';
import { avatarUrl, bondUrl, enemyUrl, equipUrl, Icon, percent } from './Visuals';

/** 当前盟约的层数来源，和走势图选的盟约联动。列表放不下时只在这一块里滚动。 */
export function Sources({ bond, review }: { bond: Layered; review: MatchReview }) {
  const { total, rows } = useMemo(() => sourcesOf(review, bond), [review, bond]);
  const list = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const art = useRef<ReturnType<typeof createConfluence>>(undefined);
  useLayoutEffect(() => {
    const made = (art.current = createConfluence(canvas.current!, list.current!));
    return () => made.stop();
  }, []);
  useLayoutEffect(() => {
    list.current!.scrollTop = 0;
    art.current!.sync();
  }, [rows]);

  const boss = review.rounds.filter((r) => r.isBoss).at(-1)?.summary.bossEnemyId;
  const icon = (s: SourceRow) => {
    if (s.av) return avatarUrl(s.av);
    if (s.kind === 'boss') return boss ? enemyUrl(boss) : undefined;
    if (s.kind === 'item') return equipUrl(s.name);
    const id = s.kind === 'bond' && review.covenantAttribution?.bonds.find((b) => b.name === s.name)?.bondId;
    return id ? bondUrl(id) : undefined;
  };
  return (
    <div class="origin">
      <div class="sec-head">
        <h2 data-no="03">层数来源</h2>
        <span class="origin-bond">
          <i>{bond.name}</i>
          <b>{total || '—'}</b>
          <i>层</i>
        </span>
      </div>
      <div ref={list} class="src-list">
        {rows.map((s) => (
          <div key={s.key} class={'src is-' + s.kind} data-source={s.key} data-share={s.share}>
            <span class="src-face">{s.kind === 'unknown' ? '?' : <Icon name={s.name} src={icon(s)} size={0} />}</span>
            <span class="src-name" title={[s.name, s.note].filter(Boolean).join('\n')}>
              {s.name}
            </span>
            <b>{s.stacks}</b>
            <em>{percent(s.share)}</em>
            <span class="src-bar" />
          </div>
        ))}
        {!rows.length && <p class="src-none">暂无记录</p>}
      </div>
      <canvas ref={canvas} class="src-art" aria-hidden="true" />
    </div>
  );
}
