// 复盘分析页各模块的数据，只算数不碰界面。scripts/test-career.mjs 直接测这个文件。
import type { MatchReview } from '@engine/review';
import { bandNameById, layerValue, roundDamage, sum, teamDamage, type Match, type Round, type Unit } from './model.ts';

type ReviewRound = MatchReview['rounds'][number];

/* ---------- 首领战 ---------- */

export interface Fight {
  number: number;
  name: string;
  enemyId?: string;
  units: Unit[];
  total: number | null;
  /** 我方占全队的比例，只有联机且四人伤害都测得到时才有。 */
  share: number | null;
  /** 圆环画到哪里：联机是占全队比例，单人是打掉的首领血量。 */
  ring: number | null;
  partial: boolean;
  /** 全队伤害，测不到时是 0 */
  team: number;
  /** 没对应到干员的伤害 */
  extra: number;
}

export function fightsOf(match: Match, list: Round[], coop: boolean, review?: MatchReview): Fight[] {
  return list
    .filter((r) => (r.source ? r.source.isBoss : r.number >= 14))
    .map((r) => {
      const summary = r.source?.summary;
      const report = review ? roundDamage(review, r) : null;
      const saved = r.number === 14 ? match.boss14 : r.number === 15 ? match.boss15 : null;
      const last = r === list.at(-1);
      const total = report?.total ?? saved ?? null;
      const team = report?.team || (last && match.demoTeam) || 0;
      const share = report ? (report.share ?? null) : total != null && team ? total / team : null;
      const hp = review?.damage.find((d) => d.round === r.number)?.bossMaxHp;
      return {
        number: r.number,
        name: summary?.bossName || '首领',
        enemyId: summary?.bossEnemyId || undefined,
        units: byDamage(report?.units ?? (last && match.units.length ? match.units : r.board)),
        total,
        share,
        ring: !coop ? (total != null && hp ? Math.min(1, total / hp) : null) : share,
        partial: !!report?.partial,
        team,
        extra: sum((report?.extra ?? []).map((o) => o.damage)),
      };
    });
}

/** 按总伤害从高到低；没有任何伤害数据时保持原来的顺序。 */
function byDamage(units: Unit[]) {
  return units.some((u) => u.damage != null) ? [...units].sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1)) : units;
}

/* ---------- 盟约层数 ---------- */

export interface Layered {
  id: string;
  name: string;
  peak: number;
  /** 打完最后一回合的层数，森空岛的优先 */
  end: number | null;
}

/** 整局叠过层的盟约，先按结算层数、再按最高层数排。totals 是层数来源里的总数。 */
export function layeredBonds(
  list: Round[],
  official?: Match['official'],
  totals: Array<{ bondId: string; name: string; total: number }> = [],
): Layered[] {
  const ids = new Map<string, string>();
  for (const b of totals) if (b.total > 0) ids.set(b.name, b.bondId);
  for (const row of list) for (const b of row.layers ?? row.bonds) if (b.stack != null) ids.set(b.name, b.id);
  for (const b of official?.bonds ?? []) if (b.layer != null && !ids.has(b.name)) ids.set(b.name, b.id);
  return [...ids]
    .map(([name, id]) => ({
      id,
      name,
      end: official?.bonds.find((x) => x.name === name)?.layer ?? totals.find((x) => x.name === name)?.total ?? null,
      peak: Math.max(0, ...list.map((row) => layerValue(row, name, false) ?? 0)),
    }))
    .filter((b) => b.peak > 0 || (b.end ?? 0) > 0)
    .sort((a, b) => (b.end ?? -1) - (a.end ?? -1) || b.peak - a.peak);
}

/** 最后一回合战斗中还叠过层时，走势图末尾才多一格「结算」。 */
export function hasSettle(list: Round[], bonds: Layered[]) {
  const last = list.at(-1);
  return !last || bonds.some((b) => b.end != null && b.end !== layerValue(last, b.name, false));
}

/** 没漏怪、联机时也没有兜怪的普通回合。 */
export const quietRound = (r: Round, coop: boolean) => !r.source?.isBoss && r.leaks === 0 && (!coop || r.cover === 0);

export interface SourceRow {
  key: string;
  kind: NonNullable<MatchReview['covenantAttribution']>['bonds'][number]['sources'][number]['kind'] | 'unknown';
  name: string;
  av?: string;
  note?: string;
  stacks: number;
  /** 占这个盟约总层数的比例 */
  share: number;
}

/** 一个盟约的层数来源，从多到少。总数对不上来源之和时，差额单独列一行。 */
export function sourcesOf(review: MatchReview, bond: Layered): { total: number; rows: SourceRow[] } {
  const found = review.covenantAttribution?.bonds.find((b) => b.bondId === bond.id);
  const known = (found?.sources ?? []).filter((s) => s.stacks > 0);
  const counted = sum(known.map((s) => s.stacks));
  // 和走势图的「结算」用同一个总数，两边不会各说各话。归因偶尔会多算几层，只影响占比的分母。
  const total = Math.max(found?.total ?? 0, bond.end ?? 0) || counted,
    whole = Math.max(total, counted);
  const rows: Array<Omit<SourceRow, 'share'>> = known.map(({ key, kind, name, av, note, stacks }) => ({ key: key || kind + ':' + name, kind, name, av, note, stacks }));
  if (total > counted) rows.push({ key: 'unknown', kind: 'unknown', name: '未记录来源', stacks: total - counted });
  return { total, rows: rows.sort((a, b) => b.stacks - a.stacks).map((r) => ({ ...r, share: r.stacks / whole })) };
}

/* ---------- 策略 ---------- */

/** 某一回合先后用过的策略 */
export type StrategyStep = { round: number; names: string[] };

export const isRandomStrategy = (m: Match, review?: MatchReview) =>
  review?.strategy?.initialBandId === 'band_random' || m.official?.strategyId === 'band_random';

/** 「追随者们」每回合随机抽指令，逐回合列；其他策略只列开局和每次更换。 */
export function strategySteps(m: Match, review?: MatchReview): StrategyStep[] {
  const s = review?.strategy,
    rounds = review?.rounds ?? [],
    steps: StrategyStep[] = [];
  const put = (round: number, name: string | undefined, previous?: string) => {
    if (!name) return;
    const last = steps.at(-1);
    if (last?.round !== round) steps.push({ round, names: previous ? [previous, name] : [name] });
    else if (last.names.at(-1) !== name) last.names.push(name);
  };
  if (isRandomStrategy(m, review)) {
    const drawn = s?.roundCommands?.length
      ? s.roundCommands
      : rounds
          .map((r) => ({ round: r.round, id: r.preBattleState.command?.id, band: r.summary.commandBand, name: r.summary.commandName }))
          .filter((c) => c.id !== 'aceffect_band_72');
    for (const c of drawn) put(c.round, c.band || c.name || undefined);
    return steps;
  }
  put(1, s?.initialBand);
  for (const r of rounds) {
    const name = r.summary.commandBand,
      current = steps.at(-1)?.names.at(-1);
    if (name && name !== current) put(r.round, name, current);
  }
  return steps;
}

/* ---------- 整局资金 ---------- */

/** [类别, 色号]，顺序和 Round.expenses、Round.income 一致；色号对应 tokens.css 的 --cash-N。 */
const cats = {
  out: [['干员', 1], ['装备', 4], ['刷新', 3], ['升本', 2], ['其他', 6]],
  in: [['基础发放', 1], ['远见', 3], ['装备', 4], ['出售收入', 2], ['悬赏收入', 5], ['其他', 6]],
} as const;

export interface Cash {
  /** 一个回合都没对上账时是 null */
  total: number | null;
  items: Array<{ name: string; tone: number; v: number; share: number }>;
  /** 没算进来的回合 */
  missing: number[];
  /** 「其他」里含有没找到对应操作的小差额 */
  gap: boolean;
}

export function cashOf(rows: Round[], side: 'out' | 'in'): Cash {
  const pick = (r: Round) => (side === 'out' ? r.expenses : r.expenses && r.income);
  const from = rows.filter(pick);
  const items = cats[side]
    .map(([name, tone], i) => ({ name, tone, v: sum(from.map((r) => pick(r)![i] ?? 0)) }))
    .filter((s) => s.v > 0)
    .sort((a, b) => b.v - a.v);
  const total = sum(items.map((s) => s.v));
  return {
    total: from.length ? total : null,
    items: items.map((s) => ({ ...s, share: s.v / total })),
    missing: rows.filter((r) => !pick(r)).map((r) => r.number),
    gap: rows.some((r) => r.source?.finance?.gap),
  };
}

/* ---------- 队友对比 ---------- */

/** least 表示只知道不少于这个数。 */
export interface Amount {
  v: number;
  least: boolean;
}

/**
 * 座位的参战情况。
 * out：看到生命从正数变成 0，from–to 是出局的回合。
 * absent：开局时生命就是 0，没有参战。gone：开始记录时生命已经是 0，不知道哪一回合离场。
 * unknown：没有同步到这个座位的生命。
 */
export type Life = { state: 'playing' | 'absent' | 'gone' | 'unknown' } | { state: 'out'; from: number; to: number };

export interface TeamBond {
  id: string;
  name: string;
  stack: number | null;
  active: boolean;
  count: number;
}

export interface TeamRow {
  seat: number;
  me: boolean;
  /** 依次用过的策略 */
  strategies: string[];
  life: Life;
  /** 在场时最后一次同步到的盟约；null 是没有同步到，list 为空是确实没有盟约。list 按层数从高到低，点亮的在前。 */
  bonds: { round: number; list: TeamBond[] } | null;
  leaks: Amount | null;
  cover: Amount | null;
  /** 和 bosses 一一对应，没有参加或没有数据是 null */
  damage: Array<Amount | null>;
}
export interface Team {
  /** team 是全队在这一回合的伤害，测不到时是 0 */
  bosses: Array<{ round: number; name: string; enemyId?: string; team: number }>;
  rows: TeamRow[];
}

const playerAt = (r: ReviewRound, seat: number) => r.preBattleState.players?.find((p) => p.seat === seat);

export function lifeOf(review: MatchReview, seat: number): Life {
  const seen = review.rounds.flatMap((r) => {
    const hp = playerAt(r, seat)?.hp;
    return hp == null ? [] : [{ round: r.round, hp }];
  });
  if (!seen.length) return { state: 'unknown' };
  const alive = seen.filter((s) => s.hp > 0).at(-1);
  if (!alive) return { state: seen[0].round === 1 ? 'absent' : 'gone' };
  // 生命在下一回合才看得到归零；中间有回合没录到时，只能给出一个范围。
  const zero = seen.find((s) => s.round > alive.round);
  if (zero) return { state: 'out', from: alive.round, to: zero.round - 1 };
  // 自己出局后没有下一回合，看整局最后的生命。首领战输掉是全队一起结束，不算个人出局。
  const last = review.rounds.at(-1);
  if (seat === review.meta.mySeat && last && !last.isBoss && review.meta.finalHp === 0) return { state: 'out', from: last.round, to: last.round };
  return { state: 'playing' };
}

function strategiesOf(match: Match, review: MatchReview, seat: number, initialBandId = '') {
  const own = review.strategy;
  const mine = seat === review.meta.mySeat;
  if (initialBandId === 'band_random' || (mine && own?.initialBandId === 'band_random')) return [bandNameById.band_random];
  const names = mine
    ? own?.switched.length
      ? [...own.switched.map((s) => s.band), own.band]
      : [match.strategy]
    : [initialBandId && (bandNameById[initialBandId] ?? initialBandId), ...review.rounds.map((r) => playerAt(r, seat)?.bandName)];
  return names.filter((n): n is string => !!n).filter((n, i, all) => n !== all[i - 1]);
}

function teamBonds(review: MatchReview, seat: number): TeamRow['bonds'] {
  for (const r of [...review.rounds].reverse()) {
    const p = playerAt(r, seat);
    // 按阵容推算的盟约没有层数，不拿来比较；出局后的状态也不看。
    const synced = p && p.hp !== 0 ? p.covenants.filter((c) => c.source === 'server') : [];
    if (!synced.length) continue;
    // 快照里的盟约可能是更早回合同步来的，按同步时间标回合。
    const at = Math.max(...synced.map((c) => c.syncedAt ?? 0)) - review.meta.t0;
    const heard = at > 0 ? review.rounds.filter((x) => x.startMs <= at).at(-1)?.round : undefined;
    return {
      round: Math.min(r.round, heard ?? r.round),
      list: synced
        .filter((c) => c.active || c.stackCount)
        .map((c) => ({ id: c.id, name: c.name, stack: c.stack ? c.stackCount : null, active: c.active, count: c.count }))
        .sort((a, b) => +b.active - +a.active || (b.stack ?? -1) - (a.stack ?? -1) || b.count - a.count),
    };
  }
  return null;
}

export function teamOf(match: Match, review: MatchReview): Team {
  const bosses = review.rounds.filter((r) => r.isBoss);
  const normal = review.rounds.filter((r) => !r.isBoss);
  // 自己的整局漏怪、兜怪都算得出来，说明每回合的协防记录是全的。
  const complete = match.leaks != null && match.cover != null;
  // 人人漏怪时没有协防阶段，队友漏了几只不知道，只知道每人至少一只。
  const allLeaked = normal.filter((r) => !r.summary.assist && (r.summary.leaks ?? 0) > 0).map((r) => r.round);
  // 从战斗中途才开始录的回合，伤害不完整，和没有数据一样处理。
  const reportOf = (round: number) => review.damage.find((d) => d.round === round && !d.partial);
  const amount = (v: number, exact: boolean): Amount | null => (exact || v > 0 ? { v, least: !exact } : null);
  return {
    bosses: bosses.map((r) => {
      const report = reportOf(r.round);
      return {
        round: r.round,
        name: r.summary.bossName || '首领',
        enemyId: r.summary.bossEnemyId || undefined,
        team: report ? teamDamage(report, review.meta.modeId) : 0,
      };
    }),
    rows: review.teamProfiles.map(({ seat, profile }) => {
      const me = seat === review.meta.mySeat;
      const life = lifeOf(review, seat);
      const here = life.state === 'playing' || life.state === 'out' || life.state === 'unknown';
      const until = life.state === 'out' ? life.to : Infinity;
      const assist = review.assistSummary.bySeat.find((s) => s.seat === seat);
      const extra = allLeaked.filter((n) => n <= until).length;
      return {
        seat,
        me,
        strategies: strategiesOf(match, review, seat, profile?.initialBandId),
        life,
        bonds: teamBonds(review, seat),
        leaks:
          me && match.leaks != null
            ? { v: match.leaks, least: false }
            : here
              ? amount((assist?.leakedIntoAssist ?? 0) + extra, complete && !extra)
              : null,
        cover: me && match.cover != null ? { v: match.cover, least: false } : here ? amount(assist?.caughtForTeam ?? 0, complete) : null,
        damage: bosses.map((b) => {
          const p = reportOf(b.round)?.players.find((x) => x.seat === seat);
          if (p?.damage == null || p.source === 'pending') return null;
          // 没参加的首领战，服务器也会结算出 0。
          if (!p.damage && (!here || b.round > until)) return null;
          return { v: p.damage, least: p.source === 'ranking' || p.source === 'milestone' };
        }),
      };
    }),
  };
}
