import { useMemo, useRef } from 'preact/hooks';
import type { MatchReview } from '@engine/review';
import { EntryProvider, useEntry } from './entry';
import { Lineup } from './Lineup';
import { Money } from './Money';
import { roundsOf, type Match } from './model';
import { useFlowMorph, useMatchMorph } from './morph';
import { useFor } from './motion';
import { fightsOf, layeredBonds } from './review-model';
import { Sources } from './Sources';
import { Team } from './Team';
import { TrendPanel } from './Trend';

interface Props {
  match: Match;
  review?: MatchReview;
  replay: (ms: number) => void;
  error: string;
  retry?: () => void;
}
/** 复盘分析：整局总览。单回合的内容在棋盘回放里看。换对局时组件都留着，只换数据。 */
export function Detail({ match: m, review, replay, error, retry }: Props) {
  const list = useMemo(() => m.demo ?? (review ? roundsOf(review) : []), [review, m.demo]);
  // 没录到开局时不知道模式，出现过协防就一定是联机。
  const coop = m.mode === '联机' || (!m.mode && list.some((r) => r.source?.summary.assist));
  const fights = useMemo(() => fightsOf(m, list, coop, review), [m, list, coop, review]);
  const bonds = useMemo(() => layeredBonds(list, m.official, review?.covenantAttribution?.bonds), [list, m.official, review]);
  const [picked, setPicked] = useFor(m.id, '');
  const bond = bonds.find((b) => b.id === picked) ?? bonds[0];
  const [view, plan] = useEntry(m.id);
  const flow = useRef<HTMLElement>(null);
  useMatchMorph(view, m.id);
  useFlowMorph(flow, m.id + '/' + bond?.id);
  return (
    <EntryProvider value={plan}>
      {/* 盟约图标被滑块盖住的部分用它染成亮黄 */}
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <filter id="ignite" color-interpolation-filters="sRGB">
          <feFlood flood-color="#ffd75e" />
          <feComposite in2="SourceAlpha" operator="in" />
        </filter>
      </svg>
      <div ref={view} class="rv">
        {error && (
          <p class="tag tag-warn rv-error">
            {error}
            {retry && <button class="btn-ghost" onClick={retry}>重试</button>}
          </p>
        )}
        <Lineup match={m} fights={fights} list={list} coop={coop} />
        {list.length > 0 && (
          <section ref={flow} class="flow">
            <TrendPanel list={list} coop={coop} bonds={bonds} bond={bond} pick={setPicked} replay={m.file && !m.demo ? replay : undefined} />
            {review && bond && <Sources bond={bond} review={review} />}
          </section>
        )}
        {review && !list.length && <p class="rv-loading">没有逐回合数据</p>}
        {list.some((r) => r.expenses || r.source?.finance) && <Money rows={list} />}
        {review && coop && review.teamProfiles.length > 1 && <Team match={m} review={review} />}
      </div>
    </EntryProvider>
  );
}
