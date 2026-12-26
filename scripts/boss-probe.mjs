import { explainBossHit } from './boss-attribution.mjs';

function skillLabel(op, ctx, lossInput) {
  if (lossInput != null) return '流失';
  if (ctx.credit?.kind === 'token' || ctx.source?.kind === 'token') return '召唤物';
  const skill = op.skill;
  if (ctx.dmg.isSkill || (ctx.dmg.isAttack && skill?.active)) {
    const i = skill?.def?.index;
    const name = Number.isInteger(i) ? `S${i + 1}` : skill?.name || '技能';
    return ctx.dmg.isSkill ? name : `${name}期间普攻`;
  }
  if (ctx.dmg.isAttack) return '普攻';
  return ctx.dmg.type === 'elemental' ? '元素伤害' : '其他伤害';
}

/** 每次请求独立统计。仅留每名干员每种技能、每种触限原因的峰值快照，不持有战场或单位引用。 */
export function createBossProbe(mods, raw, pid, onChange) {
  const limit = mods.BOSS_HIT_LIMIT;
  const stats = new Map();
  const cappedSkills = new Set();
  const dynamic = new WeakMap();
  let lastUpdate = -Infinity;
  let severity = 0;
  let failures = 0;
  function rows() {
    return [...stats.values()].map(row => ({ ...row }))
      .sort((a, b) => b.peak - a.peak || a.uid - b.uid);
  }
  function attach(battle, player, seed) {
    if (pid !== player || !(limit > 0)) return;
    battle.bossHitProbe = {
      factor(dmg, key, mul, amount, penetration) {
        if (!dynamic.has(dmg)) dynamic.set(dmg, []);
        dynamic.get(dmg).push({ key, mul, amount, ...penetration });
      },
      hit(ctx, estimate, ss, ts, final, lossInput) {
        const value = Math.ceil(estimate);
        if (!(value >= limit * 0.9)) return;
        let op = ctx.credit ?? ctx.source;
        for (let depth = 0; depth < 4 && op?.kind === 'token'; depth++) op = op.ownerUnit;
        if (op?.kind !== 'op' || op.ownerId !== pid) return;
        const skill = skillLabel(op, ctx, lossInput);
        const key = `${op.uid}:${skill}`;
        const capped = value >= limit;
        // 同一技能随血量或拐的覆盖变化可同时存在两种触限原因。逐击归因，分组计损。
        if (!capped && (stats.get(key)?.peak >= value || cappedSkills.has(key))) return;
        // 重锤的条件穿透挂在共用 scope 上。与持有的电流维式重锤属性合并为同一拐。
        const factors = (dynamic.get(ctx.dmg) ?? []).map(effect => {
          if (!effect.key?.startsWith('item:hammer#')) return effect;
          for (const buff of ctx.source?.buffs ?? []) {
            const [, id] = /^item:([^:@#]+)/.exec(buff.key) ?? [];
            if (id && raw.items?.[id]?.name === '电流维式重锤') return { ...effect, key: 'item:' + id };
          }
          return effect;
        });
        let explanation;
        try {
          explanation = explainBossHit({ battle, ctx, estimate, ss, ts, final, lossInput,
            dynamic: factors, mods, raw });
        } catch {
          failures++;
          explanation = { base: null, sources: [], approximate: true, snapshot: { estimate } };
        }
        const cause = !capped ? 'near' : explanation.base == null ? 'unknown'
          : Math.ceil(explanation.base) >= limit ? 'self' : explanation.sources.length ? 'assisted' : 'unknown';
        const group = capped ? key + ':' + cause : key;
        const row = stats.get(group) ?? { uid: op.uid, name: op.name, skill, cause, peak: 0, count: 0, loss: 0 };
        if (capped) {
          stats.delete(key);
          cappedSkills.add(key);
          row.count++;
          // 官方规则撤销整击，累计的是被撤销的理论伤害，不是超出上限的差额。
          row.loss += value;
        }
        if (value > row.peak) {
          Object.assign(row, explanation, {
            peak: value,
            snapshot: { ...explanation.snapshot, seed, time: battle.time, skillId: op.skill?.id },
          });
          stats.set(group, row);
        }
        if (!onChange) return;
        const level = row.count ? 2 : 1;
        const now = performance.now();
        if (level > severity || now - lastUpdate >= 150) {
          severity = Math.max(severity, level);
          lastUpdate = now;
          onChange(rows());
        }
      },
    };
  }
  return { attach, rows, get failures() { return failures; } };
}
