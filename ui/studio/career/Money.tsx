import { useState } from 'preact/hooks';
import { useSectionEntry } from './entry';
import { roundSpans, type Round } from './model';
import { cashOf } from './review-model';
import { percent } from './Visuals';

const gapHint = '有少量差额没有找到对应的操作，已计入「其他」';

/** 整局资金：左边支出，右边收入。 */
export function Money({ rows }: { rows: Round[] }) {
  return (
    <section ref={useSectionEntry('cash')} class="ledger" data-wait>
      <CashSide no="04" title="资金支出" rows={rows} side="out" />
      <CashSide no="05" title="资金收入" rows={rows} side="in" />
    </section>
  );
}

function CashSide({ no, title, rows, side }: { no: string; title: string; rows: Round[]; side: 'out' | 'in' }) {
  const [hover, setHover] = useState('');
  const { total, items, missing, gap } = cashOf(rows, side);
  // 色块和分类互相点亮。
  const link = (name: string) => ({
    class: hover === name ? 'on' : '',
    onMouseEnter: () => setHover(name),
  });
  return (
    <div class="cash" data-side={side}>
      <div class="sec-head">
        <h2 data-no={no}>{title}</h2>
        <strong>{total?.toLocaleString() ?? '—'}</strong>
        {missing.length > 0 && total != null && (
          <span class="short-of" title={roundSpans(missing)}>
            缺 {missing.length} 回合
          </span>
        )}
      </div>
      <div class="cash-in" onMouseLeave={() => setHover('')}>
        <div class="cash-bar">
          {items.map((s) => (
            <i {...link(s.name)} style={{ flexGrow: s.v, background: `var(--cash-${s.tone})` }} title={`${s.name} ${s.v} · ${percent(s.share)}`} />
          ))}
        </div>
        <div class="cash-list">
          {items.map((s) => (
            <div {...link(s.name)} title={gap && s.name === '其他' ? gapHint : undefined}>
              <i style={{ background: `var(--cash-${s.tone})` }} />
              <span>{s.name}</span>
              <b>{s.v.toLocaleString()}</b>
              <em>{percent(s.share)}</em>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
