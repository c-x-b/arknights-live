import { Account } from './Account';
import type { SklandGarrisonSummary } from '../../../src/main/skland';
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { MatchReview, LocalHistoryMatchItem } from '@engine/review';
import { Companion, Settings, type CompanionProps } from './Companion';
import { PreviewBar } from '../components/PreviewBar';
import { UpdateBar } from '../components/UpdateBar';
import { UpdateNotesModal } from '../components/UpdateNotesModal';
import { GuidePage } from './GuidePage';
import type { RecordSummary } from '../types';
import { Detail } from './Detail';
import { MatchBar } from './MatchBar';
import { MatchList } from './MatchList';
import { Overview } from './Overview';
import { ReviewLoader } from './review-loader';
import { withOfficial, localMatch, matchesQuery, type Match } from './model';
import { calm, useFor } from './motion';
import { applyTexture } from './texture';
import { TURN, TURN_EASE, wipe } from './wipe';
import './tokens.css';
import './base.css';
import './components.css';
import './overview.css';
import './match.css';
import './match-page.css';
import './review.css';
import './settings.css';
import './studio-career.css';

const tabs = ['总览', '对局', '攻略中心', '设置'] as const;
const blank = { mode: '', strategy: '', difficulty: '' };
const LIST_KEY = 'arknights-live:match-list';
const narrowQuery = window.matchMedia('(max-width: 1239px)');
function readListOpen() {
  try {
    return window.localStorage.getItem(LIST_KEY) !== '0';
  } catch {
    return true;
  }
}
/** 始终在对局页左上角的同一个按钮，开合后焦点和鼠标位置都不变。 */
function ListToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
  const label = open ? '收起对局列表' : '展开对局列表';
  return (
    <button type="button" class="list-toggle" title={label} aria-label={label} aria-controls="match-list" aria-expanded={open} onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 4.5h18v15H3zM9 4.5v15" />
        <path class="fold" d="m16.5 9-3 3 3 3" />
      </svg>
    </button>
  );
}
type Props = {
  saved?: { name: string; continuing: boolean };
  rescan: number;
  companion: CompanionProps;
  records: RecordSummary[];
  guideRequest?: { file?: string };
  onReplay: (file: string, ms?: number) => Promise<void>;
  /** 棋盘回放或实时画面；为空时显示复盘。 */
  board: ComponentChildren;
  /** 棋盘正在回放的记录；实时画面时为空。 */
  boardFile: string | null;
  onCloseBoard: () => void;
};

function useHistory(records: RecordSummary[], rescan: number) {
  const [history, setHistory] = useState<LocalHistoryMatchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState(false);
  const lastReset = useRef(0),
    initialized = useRef(false);
  useEffect(() => {
    if (!records.length && !initialized.current && !rescan) return;
    initialized.current = true;
    let current = true;
    const reset = rescan !== lastReset.current;
    lastReset.current = rescan;
    setLoading(true);
    setDone(0);
    setFailed(false);
    const unsub = window.api!.onCareerProgress(({ rows, done }) => {
      if (current) {
        setDone(done);
        setHistory(rows);
      }
    });
    void window
      .api!.careerIndex(reset)
      .then((rows) => {
        if (current) setHistory(rows);
      })
      .catch(() => {
        if (current) {
          setHistory([]);
          setFailed(true);
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
      unsub();
    };
  }, [records, rescan]);
  const matches = useMemo(() => {
    const index = new Map(history.map((h) => [h.file, h]));
    return records.map((r) => localMatch(r, index.get(r.file))).sort((a, b) => b.date.localeCompare(a.date));
  }, [history, records]);
  return { matches, loading, done, failed };
}

/** 已经读完、正在显示的那一局。换对局时先留着上一局，新的读完再一起换。 */
interface Loaded {
  id: string;
  file?: string;
  stamp: string;
  review?: MatchReview;
  error: string;
}
function useReview(record: Match | undefined, records: RecordSummary[], active: boolean) {
  const [loader] = useState(() => new ReviewLoader((file) => window.api!.analyzeRecord(file)));
  const [loaded, setLoaded] = useState<Loaded>();
  const [attempt, setAttempt] = useState(0);
  const id = record?.id,
    file = record?.file;
  const stampOf = (path?: string) => {
    const info = path && records.find((r) => r.file === path);
    return info ? info.size + '/' + info.mtimeMs : '';
  };
  const stamp = stampOf(file);
  useLayoutEffect(() => {
    if (!active || !id) return;
    if (!file) return setLoaded({ id, stamp, error: '' });
    loader.select(file, stamp, (review) => {
      setLoaded({ id, file, stamp, review, error: review ? '' : '无法分析该记录，请检查文件是否完整。' });
    });
    return () => loader.clearSelection();
  }, [id, file, stamp, active, attempt, loader]);
  const visible = loaded && loaded.stamp === stampOf(loaded.file) ? loaded : undefined;
  const pending = active && !!file && (visible?.id !== id || visible?.file !== file);
  function retry() {
    setLoaded(undefined);
    setAttempt((n) => n + 1);
  }
  const prefetch = (path?: string) => {
    const version = stampOf(path);
    if (path && version) loader.prefetch(path, version);
  };
  return { loaded: visible, pending, retry, prefetch };
}

/** 鼠标在某一局上停一下、或键盘移到它，多半就要点开。返回挂在列表外层的事件。 */
function useIntent(prefetch: (file?: string) => void) {
  const now = useRef(prefetch);
  now.current = prefetch;
  const waiting = useRef<{ file?: string; timer: number }>({ timer: 0 }).current;
  useEffect(() => () => window.clearTimeout(waiting.timer), []);
  return (e: Event) => {
    const file = (e.target as Element).closest<HTMLElement>('[data-record]')?.dataset.record;
    if (file === waiting.file) return;
    window.clearTimeout(waiting.timer);
    waiting.file = file;
    if (file) waiting.timer = window.setTimeout(() => now.current(file), 60);
  };
}

function ReviewPending() {
  const [show, setShow] = useState(false);
  useLayoutEffect(() => {
    const timer = window.setTimeout(() => setShow(true), 300);
    return () => window.clearTimeout(timer);
  }, []);
  return show ? <span class="review-pending" role="status" aria-label="正在读取对局" /> : null;
}

/** 列表开合和进出棋盘时，顶栏左边从原来的位置滑到新位置；正文的宽度一步到位，不跟着每帧重排。 */
function usePaneMotion(boardOpen: boolean, listShown: boolean, floats: boolean) {
  const pane = useRef<HTMLElement>(null);
  const seen = useRef({ boardOpen, key: '' });
  const from = useRef<number | null>(null),
    slide = useRef<Animation>(undefined),
    turning = useRef(false);
  const [, redraw] = useState(0);
  const bar = () => pane.current?.querySelector<HTMLElement>('.match-bar');
  const key = `${floats}/${listShown}`;
  const turned = seen.current.boardOpen !== boardOpen;
  if (turned || seen.current.key !== key) {
    // 这次渲染之前的位置，动画走到一半时量到的就是当前看到的。
    from.current = bar()?.getBoundingClientRect().left ?? null;
    if (turned) turning.current = true;
    seen.current = { boardOpen, key };
  }
  useLayoutEffect(() => {
    const el = bar(),
      start = from.current;
    slide.current?.cancel();
    if (!el || start == null || calm() || !el.clientWidth) return;
    const shift = start - el.getBoundingClientRect().left;
    if (Math.abs(shift) < 1) return;
    const end = parseFloat(getComputedStyle(el).marginLeft);
    slide.current = el.animate(
      [{ marginLeft: end + shift + 'px' }, { marginLeft: end + 'px' }],
      turning.current ? { duration: TURN, easing: TURN_EASE } : { duration: listShown ? 280 : 240, easing: 'cubic-bezier(.24,.73,.24,1)' },
    );
  }, [boardOpen, key]);
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) return void (first.current = false);
    const stage = pane.current!.querySelector<HTMLElement>('.match-stage')!;
    const stop = wipe(stage, stage.querySelector<HTMLElement>(boardOpen ? '.board-host' : '.main-panel')!, boardOpen);
    const done = window.setTimeout(() => {
      turning.current = false;
      redraw((n) => n + 1);
    }, TURN + 20);
    return () => {
      stop();
      window.clearTimeout(done);
    };
  }, [boardOpen]);
  return { pane, turning: turning.current };
}

export function Career(props: Props) {
  const { saved, rescan, companion: l, records, guideRequest, onReplay, board, boardFile, onCloseBoard } = props;
  const boardOpen = Boolean(board);
  const [cloud, setCloud] = useState<SklandGarrisonSummary | null>(null);
  const [scope, setScope] = useState('both');
  const [notice, setNotice] = useState('');
  const [updateNotesOpen, setUpdateNotesOpen] = useState(false);
  const handled = useRef('');
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => applyTexture(root.current!), []);

  const [page, setPage] = useState<(typeof tabs)[number]>('总览');
  const [panel, setPanel] = useState(''),
    [drawer, setDrawer] = useState(false);
  const [listOpen, setListOpen] = useState(readListOpen);
  const [narrow, setNarrow] = useState(narrowQuery.matches);
  useEffect(() => {
    const change = () => setNarrow(narrowQuery.matches);
    narrowQuery.addEventListener('change', change);
    return () => narrowQuery.removeEventListener('change', change);
  }, []);
  // 看棋盘或窗口较窄时，列表默认收起，展开后临时盖在内容上；其余时候按用户上次的选择。
  const listFloats = boardOpen || narrow;
  const listShown = listFloats ? drawer : listOpen;
  function toggleList() {
    if (listFloats) return setDrawer(!drawer);
    setListOpen(!listOpen);
    try {
      window.localStorage.setItem(LIST_KEY, listOpen ? '0' : '1');
    } catch {
      // ignore
    }
  }
  const [filters, setFilters] = useState(blank),
    [query, setQuery] = useState('');
  const [selected, setSelected] = useState(''),
    [examples, setExamples] = useState<Match[] | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLElement>(null);
  const { matches, loading, done, failed } = useHistory(records, rescan);
  const [guide, setGuide] = useState<{ file?: string } | undefined>();
  const showGuide = useCallback((request: { file?: string }) => {
    setGuide(request);
    setPage('攻略中心');
    setDrawer(false);
    setPanel('');
  }, []);
  useEffect(() => {
    if (guideRequest) {
      if (guideRequest.file) setExamples(null);
      showGuide(guideRequest);
    }
  }, [guideRequest, showGuide]);
  const all = useMemo(() => {
    if (examples) return examples;
    // Without synced Skland data every scope falls back to local records.
    if (!cloud || scope === 'local') return matches;
    if (scope === 'cloud') return withOfficial([], cloud.recent);
    // Hold back unpaired summaries while their corresponding files are being indexed.
    return loading ? matches : withOfficial(matches, cloud.recent);
  }, [examples, matches, scope, cloud, loading]);

  const filtered = useMemo(
    () =>
      all.filter(
        (m) =>
          (!filters.mode || m.mode === filters.mode) &&
          (!filters.difficulty || m.difficulty === filters.difficulty) &&
          (!filters.strategy || m.strategy === filters.strategy),
      ),
    [all, filters],
  );
  const counted = useMemo(() => filtered.filter((m) => !m.unavailable), [filtered]);
  const shown = useMemo(() => filtered.filter((m) => matchesQuery(m, query)), [filtered, query]);
  // 搜索和筛选只影响列表，正在看的对局不跟着换。
  const record = all.find((m) => m.id === selected) ?? filtered[0];
  const file = record?.file;
  const [playError, setPlayError] = useFor(record?.id ?? '', '');
  const fresh = useRef(false);
  const visit = useCallback((id: string) => {
    fresh.current = true;
    setSelected(id);
    setQuery('');
    setPage('对局');
    setDrawer(false);
  }, []);
  function openNew(file: string) {
    if (boardOpen) onCloseBoard();
    setExamples(null);
    setScope('both');
    setFilters(blank);
    setNotice('');
    visit(file);
  }
  const canOpen = useRef(false);
  // 与原版一致：停在总览或对局页时都跳到新复盘；攻略编辑、回放、设置中不打断。
  canOpen.current = !boardOpen && (page === '总览' || page === '对局') && !examples && !panel && l.live?.phase !== 'playing';
  useEffect(() => {
    if (!saved) return;
    const rec = records.find((r) => r.file.split(/[\\/]/).pop() === saved.name);
    if (!rec) return;
    const id = rec.file + ':' + rec.mtimeMs;
    if (handled.current === id) return;
    handled.current = id;
    setNotice(rec.file);
    if (l.prefs.autoOpen && saved.continuing && canOpen.current) {
      void window
        .api!.showResult(rec.file)
        .then((ok) => {
          if (ok && handled.current === id && canOpen.current) openNew(rec.file);
        })
        .catch(() => {});
    }
  }, [saved, records]);
  const filter = useCallback(
    (strategy: string) => setFilters((f) => ({ ...f, strategy: f.strategy === strategy ? '' : strategy })),
    [],
  );
  const guideVisible = page === '攻略中心' && !examples;
  const open = page === '对局';
  useEffect(() => {
    if (open && record && selected !== record.id) setSelected(record.id);
  }, [open, record?.id, selected]);
  const { loaded, pending, retry, prefetch } = useReview(record, records, open && !boardOpen);
  const intent = useIntent(prefetch);
  // 停在别的页面时，先把点「对局」会看到的那一局读好；正在打的时候不占用处理器。
  const ahead = !open && !loading && l.live?.phase !== 'playing' ? file : undefined;
  useEffect(() => {
    if (!ahead) return;
    const timer = window.setTimeout(() => prefetch(ahead), 500);
    return () => window.clearTimeout(timer);
  }, [ahead, records]);
  const view = record && loaded && all.find((m) => m.id === loaded.id && m.file === loaded.file);
  // 在对局页里换对局时保留滚动位置，从别的页面点进来才回到顶部。
  useLayoutEffect(() => {
    if (!open || !fresh.current) return;
    fresh.current = false;
    main.current?.scrollTo(0, 0);
  }, [open]);
  useEffect(() => {
    if (!panel && !drawer) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPanel('');
      setDrawer(false);
      // 焦点还在列表里时交给开关，免得跟着列表一起藏起来。
      if (pane.current?.querySelector('.list-view')?.contains(document.activeElement)) pane.current.querySelector<HTMLElement>('.list-toggle')?.focus();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [panel, drawer]);
  // 棋盘放在对局页里：打开时切到对局，离开对局页就关掉。
  useEffect(() => {
    if (!boardOpen) return;
    setPage('对局');
    setPanel('');
    setDrawer(false);
  }, [boardOpen]);
  useEffect(() => {
    if (boardOpen && page !== '对局') onCloseBoard();
  }, [page]);
  const boardMatch = boardFile ? matches.find((m) => m.file === boardFile) : undefined;
  const opening = useRef('');
  async function play(file: string, ms?: number) {
    if (opening.current === file) return;
    opening.current = file;
    try {
      await onReplay(file, ms);
      setPlayError('');
    } catch {
      setPlayError('回放打开失败，请检查记录文件。');
    } finally {
      if (opening.current === file) opening.current = '';
    }
  }
  function backToReview() {
    // 回放期间可能换过数据来源，确保回到的是刚才那一局。
    if (boardMatch) {
      if (!all.some((m) => m.id === boardMatch.id)) setScope('both');
      setSelected(boardMatch.id);
    }
    onCloseBoard();
  }
  function pick(m: Match) {
    setSelected(m.id);
    setDrawer(false);
    // 正在看回放时换局，继续停在回放。
    if (!boardOpen) return;
    if (boardFile && m.file) void play(m.file);
    else onCloseBoard();
  }
  const current = boardOpen ? boardMatch?.id : record?.id;
  // 顶栏和下面的内容一起换。
  const barMatch = boardOpen ? boardMatch : (view ?? record);
  const barFile = boardOpen ? boardFile : barMatch?.file;
  const barReview = barMatch && loaded?.id === barMatch.id && loaded.file === barFile ? loaded.review : undefined;
  const { pane, turning } = usePaneMotion(boardOpen, listShown, listFloats);
  // 关掉开发者模式时，收起只在该模式下可用的内容。
  useEffect(() => {
    if (l.devMode) return;
    setExamples(null);
    setPage((p) => (p === '攻略中心' ? '总览' : p));
  }, [l.devMode]);
  async function toggleExamples() {
    const next = examples ? null : (await import('./demo')).examples;
    setScope('both');
    setFilters(blank);
    setSelected('');
    setQuery('');
    setExamples(next);
    setPanel('');
    setPage('总览');
  }
  const count = Object.values(filters).filter(Boolean).length + Number(scope !== 'both' && !!cloud && !examples);
  const status =
    l.live?.phase === 'error'
      ? '启动失败'
      : l.listening
        ? l.live?.phase === 'playing'
          ? l.live.captureWarning ? '监听异常' : '对局中'
          : '等待开局'
        : l.overlayStatus?.preview
          ? '预览中'
          : l.overlayStatus?.attached
            ? '跟随中'
            : '未启动';
  const empty = (
    <div class="empty-state">
      <h2>{all.length ? '没有符合筛选的对局' : '暂无本地对局'}</h2>
      <p>
        {all.length
          ? '清除筛选或调整搜索条件后再试。'
          : '在实时伴侣中选择游戏窗口并开始使用。对局保存后，可在「对局」中查看回放。'}
      </p>
      {all.length ? (
        <button
          class="btn-ghost"
          onClick={() => {
            setFilters(blank);
            setQuery('');
          }}
        >
          重置筛选
        </button>
      ) : (
        <button
          class="btn-accent"
          onClick={(e) => {
            e.stopPropagation();
            setPanel('quick');
          }}
        >
          打开实时伴侣
        </button>
      )}
    </div>
  );
  return (
    <div ref={root} class="career">
      <div
        class="app-root"
        onClick={(e) => {
          if (!(e.target as Element).closest('.popover')) setPanel('');
        }}
      >
        <header class="topbar">
          <div class="topbar-left">
            <a class="topbar-brand" onClick={() => setPage('总览')}>
              <span class="brand-mark brand-mark-sm">卫</span>
              <b class="brand-title">Arknights Live</b>
              {l.appInfo?.version && <span class="brand-ver">v{l.appInfo.version}</span>}
            </a>
            <nav class="top-nav">
              {tabs
                .filter((tab) => tab !== '攻略中心' || l.devMode)
                .map((tab) => (
                  <button
                    data-tab={tab}
                    class={'nav-tab ' + (page === tab ? 'active' : '')}
                    onClick={() => {
                      if (tab === '攻略中心' && !examples && !guide) showGuide({ file: open ? barFile ?? undefined : file });
                      else setPage(tab);
                      setDrawer(false);
                    }}
                  >
                    {tab}
                  </button>
                ))}
            </nav>
          </div>
          <div class="topbar-right">
            {l.devMode && (
              <button class={examples ? 'btn-accent' : 'btn-ghost'} data-demo onClick={toggleExamples}>
                {examples ? '演示数据 · 返回本地' : '演示预览'}
              </button>
            )}
            {(open || page === '总览') && (
              <div class="gf-wrap popover">
                <button class="gf-trigger" onClick={() => setPanel(panel === 'filter' ? '' : 'filter')}>
                  全局筛选 {count > 0 && <span class="gf-badge">{count}</span>} ﹀
                </button>
                {panel === 'filter' && (
                  <div class="gf-menu">
                    {cloud && !examples && (
                      <div class="gf-field">
                        <label class="gf-label">数据来源</label>
                        <select
                          class="gf-select"
                          data-source
                          value={scope}
                          onChange={(e) => {
                            setScope(e.currentTarget.value);
                            setFilters(blank);
                            setQuery('');
                          }}
                        >
                          <option value="both">本地 + 森空岛</option>
                          <option value="local">本地记录</option>
                          <option value="cloud">森空岛结算</option>
                        </select>
                      </div>
                    )}
                    <div class="gf-field">
                      <label class="gf-label">模式</label>
                      <div class="segmented">
                        {['', '联机', '单人'].map((mode) => (
                          <button
                            class={mode === filters.mode ? 'active' : ''}
                            onClick={() => setFilters({ ...filters, mode })}
                          >
                            {mode || '全部'}
                          </button>
                        ))}
                      </div>
                    </div>
                    {(['difficulty', 'strategy'] as const).map((k, i) => (
                      <div class="gf-field">
                        <label class="gf-label">{i ? '策略' : '难度'}</label>
                        <select
                          class="gf-select"
                          value={filters[k]}
                          onChange={(e) => setFilters({ ...filters, [k]: e.currentTarget.value })}
                        >
                          <option value="">全部</option>
                          {[...new Set(all.map((m) => m[k]).filter(Boolean))].map((s) => (
                            <option>{s}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                    <div class="gf-footer">
                      <button class="btn-ghost" onClick={() => setFilters(blank)}>
                        重置筛选
                      </button>
                      <button class="btn-accent" onClick={() => setPanel('')}>
                        完成
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div class="gf-wrap popover">
              <button class="skland-pill" title={l.live?.captureWarning} onClick={() => setPanel(panel === 'quick' ? '' : 'quick')}>
                <i class="skland-dot" style={{ background: l.live?.captureWarning ? '#fbbf24' : l.listening ? 'var(--win)' : 'var(--muted)' }} />
                实时伴侣 · {status} ﹀
              </button>
              {panel === 'quick' && (
                <div class="gf-menu quick">
                  <Companion {...l} />
                </div>
              )}
            </div>
          </div>
        </header>
        <PreviewBar status={l.overlayStatus} onExit={l.onOverlayPreviewStop} />
        <UpdateBar
          state={l.updateState}
          dismissedKey={l.dismissedUpdateKey}
          showError={l.showUpdateErrorBar}
          applyError={l.updateApplyError}
          onDownload={l.onUpdateDownload}
          onCancel={l.onUpdateCancel}
          onApply={l.onUpdateApply}
          onRetry={l.updateState?.repair ? l.onRepair : l.onUpdateDownload}
          onOpenUrl={l.onUpdateOpenUrl}
          onOpenNotes={() => setUpdateNotesOpen(true)}
          onDismiss={l.onDismissUpdate}
          onDismissError={l.onDismissUpdateError}
        />
        <div class="app-body">
          {notice && records.some((r) => r.file === notice) && (
            <div class="notice" role="status">
              {saved?.continuing ? '新对局已保存' : '停止监听时已保存记录'}
              <button class="btn-accent" onClick={() => openNew(notice)}>
                查看复盘
              </button>
              <button class="btn-ghost" onClick={() => setNotice('')}>
                忽略
              </button>
            </div>
          )}
          <section class="view-pane overview-pane" hidden={page !== '总览'}>
            {!loading && !examples && counted.length > 0 && filtered.length > counted.length && (
              <div class="index-note">{filtered.length - counted.length} 份记录未能分析，已从统计中排除</div>
            )}
            {loading && !examples && (
              <div class="index-note">
                后台分析中 · {done} / {records.length}
              </div>
            )}
            {failed && !examples && (
              <div class="index-note">
                统计读取失败{' '}
                <button class="btn-ghost" onClick={l.rebuild}>
                  重试
                </button>
              </div>
            )}
            {counted.length ? (
              <Overview
                profile={examples ? null : (cloud?.career ?? null)}
                player={examples ? undefined : matches.find((m) => m.player)?.player}
                season={examples ? '' : (cloud?.seasonName ?? '')}
                localRounds={examples ? counted.length : counted.filter((m) => m.file && !m.unavailable).length}
                mixed={scope === 'both' && !!cloud && !examples}
                rows={counted}
                current={filters.strategy}
                open={visit}
                filter={filter}
              />
            ) : filtered.length ? (
              <div class="empty-state">
                <h2>{filtered.length} 份本地回放</h2>
                <p>{loading ? '正在分析记录…' : '未能读取统计摘要。'}</p>
                <button class="btn-accent" onClick={() => setPage('对局')}>
                  查看对局
                </button>
              </div>
            ) : (
              empty
            )}
          </section>
          <section
            ref={pane}
            class={
              'view-pane matches-pane' + (listFloats ? ' is-floating' : '') + (listOpen && !narrow ? ' is-pinned' : '') + (turning ? ' is-turning' : '')
            }
            data-list={listShown ? 'open' : 'closed'}
            hidden={!open}
          >
            <ListToggle open={listShown} onClick={toggleList} />
            <div class="shade" onClick={() => setDrawer(false)} />
            <aside
              id="match-list"
              class="list-view"
              aria-label="对局记录"
              inert={!listShown}
              onPointerOver={intent}
              onPointerLeave={intent}
              onFocusIn={intent}
            >
              <MatchList
                matches={shown}
                current={current}
                query={query}
                search={setQuery}
                pick={pick}
                replay={(m) => {
                  if (!boardOpen) void play(m.file!, 0);
                }}
                demo={!!examples}
                loading={loading}
                input={search}
              />
            </aside>
            <div class="match-view">
              <div class="match-top">
                {(boardOpen || barMatch) && (
                  <MatchBar
                    match={barMatch}
                    review={barReview}
                    board={boardOpen}
                    dev={l.devMode}
                    onReview={() => boardOpen && backToReview()}
                    onBoard={() => !boardOpen && barFile && void play(barFile)}
                    guide={() => barFile && showGuide({ file: barFile })}
                  />
                )}
                {pending && <ReviewPending />}
              </div>
              {playError && <p class="tag tag-warn play-error">{playError}</p>}
              <div class="match-stage">
                {board && <div class="board-host">{board}</div>}
                <main ref={main} class={'main-panel' + (boardOpen ? ' is-away' : '')} aria-busy={pending}>
                  {!record ? (
                    empty
                  ) : view ? (
                    <Detail
                      match={view}
                      review={loaded.review}
                      error={loaded.error}
                      retry={pending ? undefined : retry}
                      replay={(ms) => {
                        if (view.file) void play(view.file, ms);
                      }}
                    />
                  ) : (
                    pending && <p class="rv-loading">正在读取记录…</p>
                  )}
                </main>
              </div>
            </div>
          </section>
          {guide && l.devFeatures && (
            <GuidePage request={guide} records={records} active={guideVisible} />
          )}
          {examples && page === '攻略中心' && (
            <div class="empty-state">
              <h2>请使用本地对局制作攻略</h2>
              <p>演示数据没有关联的记录文件，无法编辑或导出攻略。</p>
              <button
                class="btn-accent"
                onClick={async () => {
                  await toggleExamples();
                  showGuide(guide ?? {});
                }}
              >
                返回本地并打开攻略中心
              </button>
            </div>
          )}
          <section class="view-pane settings-pane" hidden={page !== '设置'}>
            <div class="settings-container">
              <div class="settings-page-head">
                <h1>设置</h1>
                <span class="settings-page-note">
                  {examples ? '演示期间的设置也会保存到本机' : '改动会自动保存'}
                </span>
              </div>
              {l.prefError && (
                <p role="alert" class="settings-error">
                  {l.prefError}
                </p>
              )}
              <Settings {...l} onOpenUpdateNotes={() => setUpdateNotesOpen(true)}>
                {/* 收起时也保持挂载：它负责把已同步的战绩读进总览。 */}
                {l.devFeatures && (
                  <Account
                    active={page === '设置'}
                    update={setCloud}
                  />
                )}
              </Settings>
              {loading && (
                <p class="index-note">
                  重建统计中 · {done} / {records.length}
                </p>
              )}
            </div>
          </section>
        </div>
      </div>
      <UpdateNotesModal
        open={updateNotesOpen}
        state={l.updateState}
        onClose={() => setUpdateNotesOpen(false)}
        onDownload={l.onUpdateDownload}
        onApply={l.onUpdateApply}
        onOpenUrl={l.onUpdateOpenUrl}
      />
    </div>
  );
}
