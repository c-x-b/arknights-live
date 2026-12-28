import type { RefObject } from 'preact';
import { resultText, roundSpans, type Match } from './model';
import { bondUrl, Icon, plainName, Strategy } from './Visuals';

const dayKey = (d: Date) =>
  d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function dateLabel(date: string) {
  if (!date || date === '日期未知') return '未知日期';
  const now = new Date();
  if (date === dayKey(now)) return '今天 · ' + date.slice(5);
  if (date === dayKey(new Date(now.getTime() - 86400000))) return '昨天 · ' + date.slice(5);
  return date;
}

interface Props {
  matches: Match[];
  /** 正在看的对局 */
  current?: string;
  query: string;
  search: (query: string) => void;
  pick: (m: Match) => void;
  replay: (m: Match) => void;
  demo: boolean;
  /** 还在后台分析记录，先不判断哪些记录读不出来 */
  loading: boolean;
  input: RefObject<HTMLInputElement | null>;
}
/** 侧栏的对局记录。搜索只筛选列表，点一局或按回车才打开。 */
export function MatchList({ matches, current, query, search, pick, replay, demo, loading, input }: Props) {
  return (
    <>
      <div class="list-top">
        <label class="list-find">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0ZM12.5 12.5l5 5" />
          </svg>
          <input
            ref={input}
            type="search"
            aria-label="搜索对局"
            placeholder="搜索策略、阵容、盟约或文件名"
            value={query}
            onInput={(e) => search(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.isComposing && query.trim() && matches.length) pick(matches[0]);
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                e.preventDefault();
                search('');
              }
            }}
          />
          {query && (
            <button
              type="button"
              class="list-clear"
              title="清空搜索"
              aria-label="清空搜索"
              onClick={() => {
                search('');
                input.current?.focus();
              }}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M5 5l10 10M15 5L5 15" />
              </svg>
            </button>
          )}
        </label>
      </div>
      <div class="match-list">
        {matches.map((m, i) => {
          const day = m.date.slice(0, 10);
          return (
            <>
              {matches[i - 1]?.date.slice(0, 10) !== day && <div class="match-date">{dateLabel(day)}</div>}
              <Tile key={m.id} match={m} active={current === m.id} pick={pick} replay={replay} demo={demo} loading={loading} />
            </>
          );
        })}
        {!matches.length && query && (
          <div class="list-empty">
            没有匹配的对局
            <button type="button" onClick={() => search('')}>
              清空搜索
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function Tile({ match: m, active, pick, replay, demo, loading }: { match: Match; active: boolean } & Pick<Props, 'pick' | 'replay' | 'demo' | 'loading'>) {
  const note = demo ? '演示' : m.missing ? '记录不全' : m.file && m.unavailable && !loading ? '待检查' : m.file ? '' : '仅概要';
  return (
    <button
      type="button"
      data-record={m.file}
      class={'match-item is-' + m.result + (active ? ' is-current' : '')}
      aria-current={active ? 'true' : undefined}
      title={
        [
          m.file && m.file.split(/[\\/]/).pop() + (m.fileSize ? ' · ' + (m.fileSize / 1048576).toFixed(2) + ' MB' : '') + ' · 双击回放，右键管理记录',
          m.missing && '没有录到 ' + roundSpans(m.missing),
        ]
          .filter(Boolean)
          .join('\n') || undefined
      }
      onClick={() => pick(m)}
      onDblClick={() => m.file && replay(m)}
      onContextMenu={(e) => {
        e.preventDefault();
        if (m.file) void window.api?.recordContextMenu(m.file);
      }}
    >
      <span class="mi-who">
        <Strategy name={m.strategy} size={42} />
        <strong>{plainName(m.strategy)}</strong>
      </span>
      <span class="mi-bonds">
        {m.bonds.slice(0, 4).map((b) => (
          <span>
            <Icon name={b.name} src={bondUrl(b.id)} size={22} />
            {!!b.stack && <b>{b.stack}</b>}
          </span>
        ))}
      </span>
      <span class="mi-end">
        <b>R{m.max || '—'}</b>
        <span>{m.interrupted ? '中断' : resultText[m.result]}</span>
      </span>
      <span class="mi-meta">
        <span>{[m.mode, m.difficulty, note].filter(Boolean).join(' · ')}</span>
        <time>{m.date.slice(11, 16)}</time>
      </span>
    </button>
  );
}
