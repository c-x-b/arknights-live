// Run with Node 24, or Node 22 with --experimental-strip-types.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { examples } from '../ui/studio/career/demo.ts';
import { advanceWave } from '../ui/studio/career/water-wave.ts';
import { withOfficial, localMatch, localHighlights, layerValue, matchesQuery, rate, roundsOf, damageText, roundDamage, shopGroups, roundSpans, blankReason, resolveSklandStrategy, teamDamage } from '../ui/studio/career/model.ts';
import { cashOf, fightsOf, layeredBonds, lifeOf, sourcesOf, strategySteps, teamOf } from '../ui/studio/career/review-model.ts';

// 每次换局都会重新开始 1.1 秒的加速。连续换局时，长帧和交替帧都不能激起锯齿。
for (const frames of [[1000 / 60], [1000 / 30], [34], [8, 16, 33, 34, 17], [1000 / 120, 1000 / 60]]) {
  const wave = { y: Array(31).fill(0), v: Array(31).fill(0), seed: 1.7, remainder: 0 };
  let clock = 0, peak = 0, slope = 0;
  for (let ms = 0, i = 0; ms < 7500; i++) {
    const frame = frames[i % frames.length];
    const dt = frame / 1000 * (ms < 3500 ? 1.85 : 1);
    clock += dt * 2.6;
    advanceWave(wave, dt, clock, ms < 3300 ? 6 * Math.sin(ms / 110) : 0);
    peak = Math.max(peak, ...wave.y.map(Math.abs));
    for (let j = 1; j < wave.y.length; j++) slope = Math.max(slope, Math.abs(wave.y[j] - wave.y[j - 1]));
    ms += frame;
  }
  assert.ok(slope < 4, `帧间隔 ${frames} ms，水面出现锯齿，相邻采样点高度差 ${slope}px`);
  assert.ok(peak > 0.5, '正常水波仍应可见');
  assert.ok(wave.y.every(y => Math.abs(y) < 0.1), '停止搅动后弹簧应恢复平静');
}
console.log('PASS damage water stability during match changes');

assert.equal(examples.length, 20);
assert.ok(examples.every(m => !m.file && m.demo.length && m.id.startsWith('sample-')));
assert.equal(examples.filter(m => m.mode === '单人').length, 7);
assert.equal(rate(examples).text, '84.2%');
assert.deepEqual(examples.find(m => m.max === 7).demo.map(r => r.number), [1, 2, 3, 4, 5, 7]);
assert.equal(damageText(0), '0');
assert.equal(damageText(null), '—');

const rec = {file: 'example.jsonl', name: 'example'};
const row = localMatch(rec, {modeId: 'mode_single_19', finalHp: 4, cleared: false, openingBand: '复奏', strategy: '华法琳'});
assert.equal(row.strategy, '复奏');
assert.equal(row.result, 'unknown');
assert(matchesQuery(row, 'EXAMPLE.jsonl'));
assert(matchesQuery(row, '复奏'));
assert(matchesQuery({...row, units:[{name:'华法琳'}]}, '华法琳'));
assert(matchesQuery({...row, bonds:[{name:'精准'}]}, '精准'));
assert(!matchesQuery(row, '不存在'));
assert(matchesQuery({...row, bonds:[{name:'精准'}]}, ' 复奏  精准 '), '空格隔开的词都要找到');
assert(!matchesQuery({...row, bonds:[{name:'精准'}]}, '复奏 炎'));
assert.equal(rate([row]).value, null);
assert.equal(localMatch(rec, {finalHp: 0}).result, 'loss');
assert.equal(localMatch(rec, {finalHp: 10, bossDefeatedTeam: true}).result, 'loss');
assert.equal(localMatch(rec).unavailable, true);

const [round] = roundsOf({
  meta: {modeId: 'mode_single_19'},
  rounds: [{
    round: 15, battleStartMs: 23, startMs: 0, preBattleState: {phase:'battle', board: [], bench: []},
    summary: {activeBonds: [{id: 'test', name: '测试', stackCount: 81}], peakBonds: [{id: 'test',name:'测试', stackCount: 92}]},
    changes: {decisions: [], newElites: [], newEquips: []},
  }],
});
assert.equal(round.bonds[0].stack, 81);
assert.equal(round.ms, 0);
assert.equal(layerValue(round,'测试',false),81);
assert.equal(layerValue(round,'测试',true),92);
{
  // 有层数就要画出来：没点亮、没打到开战都一样；没同步到盟约数据才是未知。
  const at=(phase,covenants)=>roundsOf({meta:{modeId:'mode_single_19'},rounds:[{...round.source,preBattleState:{phase,board:[],bench:[],covenants},summary:{activeBonds:[],peakBonds:[]}}]})[0];
  const dark={id:'dark',name:'未点亮',stack:true,active:false,count:0,stackCount:48,source:'server'};
  for(const phase of ['battle','prep']) assert.equal(layerValue(at(phase,[dark]),'未点亮',false),48);
  assert.equal(layerValue(at('battle',[dark]),'别的盟约',false),0);
  assert.equal(layerValue(at('battle',[{...dark,stackCount:null,source:'lineup'}]),'未点亮',false),null);
}
console.log('PASS career preview isolation, incomplete matches, missing rounds, start vs peak and replay time');


const round8 = {
  round: 8, isBoss: false, preBattleState: { board: [], bench: [] },
  summary: { activeBonds: [], hpStart: 16, hpEnd: 16, hpLoss: 5, settledHp: 11, leaks: 5 },
  changes: { decisions: [], newElites: [], newEquips: [] },
};
const solo = { meta: {modeId: 'mode_single_19', mySeat: 1}, rounds: [round8] };
assert.deepEqual([roundsOf(solo)[0].hp, roundsOf(solo)[0].hpLoss], [11,5]);
const coop = { ...solo, meta: {modeId: 'mode_multi_normal', mySeat: 1} };
{
  // 人人漏怪时没有协防阶段，漏怪直接扣血；进入过协防却没有明细才留空。
  const r=roundsOf(coop)[0];
  assert.deepEqual([r.leaks,r.cover,r.saved,r.through],[5,0,0,5]);
  const lost=roundsOf({...coop,rounds:[{...round8,summary:{...round8.summary,assistMissing:true}}]})[0];
  assert.deepEqual([lost.leaks,lost.cover],[undefined,undefined]);
}
const quiet = (extra) => roundsOf({...coop, rounds:[{...round8, summary:{...round8.summary, leaks:0, ...extra}}]})[0];
assert.deepEqual([quiet().leaks, quiet().cover], [0,0], '无人漏怪时没有协防阶段');
assert.equal(quiet({assistMissing:true}).cover, undefined);
round8.summary.assist = {status: 'settled', pending:0, players:[{seat:1, leaks:5, caught:3, finalLeaks:2, timeoutLeaks:0}], defenders:[{seat:2,caught:3}]};
const assisted = roundsOf(coop)[0];
assert.deepEqual([assisted.leaks, assisted.cover, assisted.saved, assisted.through], [5,0,3,2]);
{
  const player={seat:1, leaks:5, caught:3, finalLeaks:1, timeoutLeaks:1};
  const r=roundsOf({...coop,rounds:[{...round8,summary:{...round8.summary,assist:{...round8.summary.assist,status:'timeout',players:[player]}}}]})[0];
  assert.deepEqual([r.leaks,r.cover,r.saved,r.through],[5,0,3,2],'超时没清掉的怪算最终漏怪');
}
round8.summary.assist.status = 'partial';
assert.equal(roundsOf(coop)[0].cover, undefined);
assert.deepEqual(shopGroups({actions:['sell','buy','pick','buy'].map(kind => ({kind,product:{chess:62}}))})
  .map(g => [g.kind,g.count]), [['buy',2],['pick',1],['sell',1]]);

const boss = {number: 15, state: {board:[{c:115},{c:115},{c:101}]}, board:[{},{},{}]};
const dmg = {
  round:15, partial:false, startedAt:100, endedAt:2100,
  players:[{seat:1,source:'reported',damage:210}],
  operators:[{seat:1,chess:115,damage:200},{seat:2,chess:115,damage:400},{seat:1,chess:null,damage:10}],
};
const analyze = () => roundDamage({...solo,damage:[dmg]},boss);
assert.equal(analyze().units[0].combined,2);
assert.equal(analyze().units[0].dps,100);
assert.equal(analyze().units.reduce((sum,u)=>sum+(u.damage??0),0),200);
assert.equal(analyze().extra[0].damage,10);
{
  // 0.2.7 起同名干员按实体编号各有一条记录：逐只对应，不再合计，也不掉进「另计伤害」。
  const twins={number:15,state:{board:[{id:7,c:115},{id:9,c:115},{id:4,c:101}]},board:[{name:'a'},{name:'b'},{name:'c'}]};
  const split={...dmg,operators:[{seat:1,chess:115,unitId:9,damage:200},{seat:1,chess:115,unitId:7,damage:150},{seat:1,chess:101,unitId:null,damage:30}]};
  const got=roundDamage({...solo,damage:[split]},twins);
  assert.deepEqual(got.units.map(u=>[u.name,u.damage,u.combined,u.included]),
    [['b',200,undefined,undefined],['a',150,undefined,undefined],['c',30,undefined,undefined]]);
  assert.equal(got.extra.length,0);
  // 只有一只造成过伤害时，另一只留空，不标「已合计」。
  const one=roundDamage({...solo,damage:[{...split,operators:split.operators.slice(0,1)}]},twins).units;
  assert.deepEqual(one.map(u=>[u.name,u.damage,u.included]),[['b',200,undefined],['a',undefined,undefined],['c',undefined,undefined]]);
}
{
  // 占全队比例：四个座位都有实测总伤害才显示；榜单与里程碑只是下限，单人局不显示。
  const seats=(...source)=>source.map((s,i)=>({seat:i+1,source:s,damage:s==='pending'?null:[210,390,200,200][i]}));
  const share=(meta,players)=>roundDamage({meta,damage:[{...dmg,players}]},boss).share;
  const multi={modeId:'mode_multi_normal',mySeat:1};
  assert.equal(share(multi,seats('settlement','settlement','settlement','settlement')),0.21);
  assert.equal(share(multi,seats('reported','reported','reported','reported')),0.21);
  assert.equal(share(multi,seats('reported','ranking','reported','reported')),null);
  assert.equal(share(multi,seats('reported','reported','reported','pending')),null);
  assert.equal(share({...multi,modeId:'mode_single_19'},seats('reported','reported','reported','reported')),null);
  // R14 没有结算：全队共用血条，击杀后以 Boss 总血量为全队伤害；未确认击杀则不给比例。
  const r14=(extra)=>roundDamage({meta:multi,damage:[{...dmg,players:seats('reported','milestone','milestone','reported'),...extra}]},boss).share;
  assert.equal(r14({defeated:true,bossMaxHp:840}),0.25);
  assert.equal(r14({defeated:true,bossMaxHp:200}),1,'溢出伤害不超过 100%');
  assert.equal(r14({defeated:false,bossMaxHp:840}),null);
  assert.equal(r14({defeated:true,bossMaxHp:null}),null);
}
dmg.endedAt=null;
assert.equal(analyze().units[0].dps,undefined);
dmg.players[0].source='milestone';
assert.equal(analyze().total,null);
dmg.partial=true;
assert.equal(analyze().units[0].damage,undefined);
{
  assert.deepEqual([[1,2,3,5],[7],[1,2,3,4,5,6,7,8,9,10,11]].map(roundSpans),['R1–R3、R5','R7','R1–R11']);
  const late=localMatch(rec,{missing:[1,2,3]}),full=localMatch(rec,{missing:[],modeId:'mode_multi_normal'});
  assert.deepEqual([late.missing,full.missing],[[1,2,3],undefined]);
  assert.equal(blankReason(late,[],'leaks'),'没有录到 R1–R3，无法统计整局');
  const rows=[{number:4,leaks:0,expenses:[1]},{number:5},{number:14,source:{isBoss:true},expenses:[1]}];
  assert.equal(blankReason(full,rows,'leaks'),'R5 没有完整的结算记录，无法统计整局');
  assert.equal(blankReason(full,rows,'expenses'),'R5 资金待核对，无法统计整局');
  assert.equal(blankReason(full,[],'leaks'),undefined,'还在读取时不说明原因');
  assert.equal(blankReason({...full,file:undefined},rows,'leaks'),undefined,'仅森空岛概要');
}
console.log('PASS settled HP, assistance scope, shop grouping and per-seat boss damage');

const paired = {...row,mode:'单人',ts:1_000_000,durationMs:120000,spent:416,max:15,
  bonds:[{id:'a',name:'精准',stack:968},{id:'b',name:'远见',stack:826}]};
const result={id:'test',passRound:15,startTs:1_000_100,endTs:1_120_500,modeCode:'SINGLE',
  success:true,coinCost:416,bonds:[{id:'a',name:'精准',layer:999},{id:'b',name:'远见',layer:826}]};
const merged=withOfficial([paired],[result]);
assert.equal(merged.length,1);
assert.equal(merged[0].bonds[0].stack,968);
assert.equal(merged[0].official.bonds[0].layer,999);
assert.equal(withOfficial([paired],[{...result,coinCost:450}]).length,2);
assert.equal(withOfficial([paired],[{...result,startTs:0,endTs:0}]).length,2);
assert.equal(withOfficial([paired,{...paired,id:'second'}],[result]).length,3);
assert.equal(withOfficial([paired],[result,{...result,id:'second'}]).length,3);
assert.equal(withOfficial([],[result])[0].file,undefined);
assert.equal(localMatch(rec,{interrupted:true,cleared:true}).result,'unknown');
// 旧版森空岛缓存无 initiator 字段时，通过 strategyId 反查 bands.json 还原策略名（确保图标展示且与本地局合并）。
assert.equal(resolveSklandStrategy({ initiator: '', strategyId: 'band_cannot', strategyName: '利滚利' }), '坎诺特');
assert.equal(resolveSklandStrategy({ initiator: '', strategyId: 'band_prepfin', strategyName: '强制休整' }), '苏苏洛');
assert.equal(resolveSklandStrategy({ initiator: '阿米娅', strategyId: 'band_amiya', strategyName: '众志合一' }), '阿米娅');
assert.equal(resolveSklandStrategy({ initiator: '追随者们', strategyId: 'band_random', strategyName: '好多委托！' }), '“追随者们”');
assert.equal(resolveSklandStrategy({ initiator: '', strategyId: 'band_random', strategyName: '好多委托！' }), '“追随者们”');
assert.equal(resolveSklandStrategy({ initiator: '', strategyId: 'band_unknown_new', strategyName: '新策略' }), '新策略');
assert.equal(withOfficial([], [{ ...result, strategyId: 'band_cannot', initiator: '', strategyName: '利滚利' }])[0].strategy, '坎诺特');
// 本地策略名误记时，合并到森空岛官方记录后以官方 strategyId 规范名校准。
assert.equal(
  withOfficial([{ ...paired, strategy: '苏苏洛' }], [{ ...result, strategyId: 'band_random', initiator: '追随者们', strategyName: '好多委托！' }])[0].strategy,
  '“追随者们”',
);
// “追随者们”复盘：每个回合（含 R1）标注当回合抽选的指令，而非策略切换。
{
  const [r1] = roundsOf({
    meta: { modeId: 'mode_multi_normal', mySeat: 4 },
    strategy: { initialBandId: 'band_random', band: '“追随者们”', name: '好多委托！', switched: [] },
    rounds: [{
      round: 1, isBoss: false, preBattleState: { board: [], bench: [] },
      summary: { activeBonds: [], commandBand: '苏苏洛', commandName: '强制休整' },
      changes: { decisions: [], newElites: [], newEquips: [], commandChanged: null },
    }],
  });
  assert.deepEqual(r1.notes, ['指令 · 苏苏洛']);
  const [r1ViaOfficial] = roundsOf({
    meta: { modeId: 'mode_multi_normal', mySeat: 4 },
    strategy: { band: '苏苏洛', name: '强制休整', switched: [] },
    rounds: [{
      round: 1, isBoss: false, preBattleState: { board: [], bench: [] },
      summary: { activeBonds: [], commandBand: '苏苏洛', commandName: '强制休整' },
      changes: { decisions: [], newElites: [], newEquips: [], commandChanged: '苏苏洛' },
    }],
  }, true);
  assert.deepEqual(r1ViaOfficial.notes, ['指令 · 苏苏洛']);
  assert.equal(
    withOfficial([{ ...paired, strategy: '本地已识别新策略' }], [{ ...result, strategyId: 'band_future_999', initiator: '', strategyName: '未知策略' }])[0].strategy,
    '本地已识别新策略',
  );
}
console.log('PASS source pairing, conflicting costs, ambiguous matches, interruptions and settlement isolation');
{
 const g=(result,mode,difficulty,strategy,bonds=[])=>({result,mode,difficulty,strategy,bonds});
 const top=localHighlights([
  g('win','单人','规程等级 9','复奏',[{name:'精准',stack:968}]), g('unknown','联机','终极模拟','老鲤'),
  g('win','单人','规程等级 19','复奏',[{name:'灵巧',stack:null}]), g('loss','联机','终极模拟','老鲤',[{name:'炎',stack:500}]),
  g('win','联机','险境模拟','复奏')]);
 assert.deepEqual([top.favorite,top.stack.name,top.streak],['复奏','精准',2]);
 assert.deepEqual(localHighlights([]),{favorite:undefined,stack:null,streak:0});
 console.log('PASS local profile highlights: favorite strategy, top stack, streak');
}
{
  // 首领回合的阵容按总伤害从高到低，没有伤害的排最后。
  const list=[{number:14,board:[{name:'a',damage:5},{name:'b'},{name:'c',damage:9}],bench:[],bonds:[],notes:[]}];
  const [f]=fightsOf({boss14:14,units:[]},list,true);
  assert.deepEqual([f.units.map(u=>u.name),f.total,f.share],[['c','a','b'],14,null]);

  // 层数来源从多到少；总数大于来源之和时，差额也按大小排进去。
  const source=(name,stacks)=>({kind:'char',name,stacks});
  const review={covenantAttribution:{bonds:[{bondId:'x',name:'炎',total:100,sources:[source('甲',10),source('乙',50),source('丙',0)]}]}};
  const [bond]=layeredBonds([],undefined,review.covenantAttribution.bonds);
  const got=sourcesOf(review,bond);
  assert.deepEqual([got.total,got.rows.map(r=>[r.name,r.stacks,r.share])],[100,[['乙',50,.5],['未记录来源',40,.4],['甲',10,.1]]]);
  // 森空岛的结算层数更高时，和走势图末尾用同一个总数。
  assert.equal(sourcesOf(review,{...bond,end:160}).total,160);
  assert.deepEqual(sourcesOf(review,{id:'none',name:'无',peak:3,end:null}),{total:0,rows:[]});
  // 归因多算时，总数仍是服务器记的层数，占比加起来还是 1。
  const over=sourcesOf({covenantAttribution:{bonds:[{bondId:'x',name:'炎',total:50,sources:[source('甲',20),source('乙',40)]}]}},{...bond,end:50});
  assert.deepEqual([over.total,over.rows.length,over.rows.reduce((n,r)=>n+r.share,0)],[50,2,1]);

  // 精锐装备只在 eq 里带 ★，名字里没有。
  const worn=roundsOf({meta:{modeId:'mode_single_19'},rounds:[{round:3,isBoss:false,changes:{decisions:[],newElites:[],newEquips:[]},summary:{activeBonds:[],peakBonds:[]},
    preBattleState:{phase:'battle',bench:[],board:[{n:'甲',av:'a',star:'',eq:['电话机★','饮料'],eqn:['电话机','虹彩活血饮料'],x:1,y:1}]}}]})[0];
  assert.deepEqual(worn.board[0].gear,['精锐电话机','虹彩活血饮料']);

  // 占全队的比例只在四个人都有确切数字，或首领已被打掉时才算。
  const four=(source,damage=10)=>Array.from({length:4},(_,i)=>({seat:i+1,source,damage}));
  assert.equal(teamDamage({players:four('settlement')},'mode_multi_normal'),40);
  assert.equal(teamDamage({players:four('ranking'),defeated:true,bossMaxHp:99},'mode_multi_normal'),99);
  assert.equal(teamDamage({players:[...four('settlement').slice(1),{seat:1,source:'ranking',damage:10}]},'mode_multi_normal'),0);
  assert.equal(teamDamage({players:four('settlement')},'mode_single_19'),0);

  // 策略历史：普通局只列开局和更换，追随者们逐回合列抽到的指令。
  const played=(bands,extra={})=>({strategy:{initialBand:bands[0],...extra},rounds:bands.map((commandBand,i)=>({round:i+1,preBattleState:{},summary:{commandBand}}))});
  assert.deepEqual(strategySteps({},played(['复奏','复奏','坚雷','坚雷'])),[{round:1,names:['复奏']},{round:3,names:['复奏','坚雷']}]);
  assert.deepEqual(strategySteps({},played(['复奏','复奏'])),[{round:1,names:['复奏']}]);
  assert.deepEqual(strategySteps({},played(['苏苏洛','苏苏洛'],{initialBandId:'band_random',roundCommands:[{round:1,band:'苏苏洛'},{round:2,band:'苏苏洛'}]})).map(s=>s.round),[1,2]);

  // 支出和收入各自统计，对不上账的回合不当成 0。
  const rows=[{number:1,expenses:[3,0,2,0,0],income:[5,0,0,0,0,0]},{number:2,expenses:[1,0,0,0,0]},{number:3}];
  const out=cashOf(rows,'out'),gain=cashOf(rows,'in');
  assert.deepEqual([out.total,out.items.map(i=>[i.name,i.v]),out.missing],[6,[['干员',4],['刷新',2]],[3]]);
  assert.deepEqual([gain.total,gain.missing],[5,[2,3]]);
  assert.equal(cashOf([{number:1}],'out').total,null);
}
{
  // 队友：出局、没参战、没有数据是三回事，都不能写成 0。
  const cov=(name,stackCount,extra)=>({id:name,name,stack:true,stackCount,active:true,count:3,source:'server',syncedAt:0,...extra});
  const make=(hps,extra={})=>({
    meta:{modeId:'mode_multi_normal',mySeat:1,t0:1000,finalHp:20,...extra.meta},
    strategy:{band:'复奏',switched:[]},
    teamProfiles:[1,2].map(seat=>({seat,isMe:seat===1,profile:{initialBandId:seat===1?'band_bonus':'band_pith'}})),
    assistSummary:{rounds:1,bySeat:[{seat:1,leakedIntoAssist:2,caughtForTeam:3},{seat:2,leakedIntoAssist:4,caughtForTeam:0}]},
    damage:extra.damage??[],
    rounds:hps.map((hp,i)=>({
      round:(extra.from??1)+i, startMs:i*100, isBoss:(extra.from??1)+i>=14,
      summary:{leaks:extra.leaks?.[i]??0,assist:i===0?{}:null},
      preBattleState:{players:[{seat:1,hp:20,bandName:'复奏',covenants:[]},
        ...(hp===undefined?[]:[{seat:2,hp,bandName:extra.bands?.[i]??'Pith',covenants:hp?[cov('炎',10*(i+1),{syncedAt:1000+i*100}),cov('远见',99,{active:false}),cov('坚守',null,{source:'lineup'})]:[]}])]},
    })),
  });
  const me={strategy:'复奏',leaks:2,cover:3};
  assert.deepEqual(lifeOf(make([20,18,0,0]),2),{state:'out',from:2,to:2});
  assert.deepEqual(lifeOf(make([20,null,null,0]),2),{state:'out',from:1,to:3},'中间没录到时给出范围');
  assert.deepEqual(lifeOf(make([20,0,5]),2),{state:'playing'},'后来又有生命就不算出局');
  assert.deepEqual(lifeOf(make([0,0]),2),{state:'absent'});
  assert.deepEqual(lifeOf(make([0,0],{from:12}),2),{state:'gone'},'中途开始记录时不知道何时离场');
  assert.deepEqual(lifeOf(make([undefined,undefined]),2),{state:'unknown'});
  assert.deepEqual(lifeOf(make([9,9],{meta:{finalHp:0}}),1),{state:'out',from:2,to:2});
  assert.deepEqual(lifeOf(make([9,9],{from:14,meta:{finalHp:0}}),1),{state:'playing'},'首领战输掉是全队结束');

  const mate=(review,m=me)=>teamOf(m,review).rows[1];
  const out=mate(make([20,18,0,0]));
  assert.deepEqual([out.bonds.round,out.bonds.list.map(b=>[b.name,b.stack,b.active])],[2,[['炎',20,true],['远见',99,false]]],'出局后看出局前最后一次盟约，推算的不算');
  assert.deepEqual([out.leaks,out.cover],[{v:4,least:false},{v:0,least:false}]);
  const stale=make([20,18,18]);
  stale.rounds[2].preBattleState.players[1].covenants=stale.rounds[1].preBattleState.players[1].covenants;
  assert.equal(mate(stale).bonds.round,2,'沿用旧快照时按同步时间标回合');
  // 人人漏怪没有协防阶段，队友至少各漏一只；自己的整局数算不出来时，队友也只有下限。
  assert.deepEqual(mate(make([20,18],{leaks:[0,5]})).leaks,{v:5,least:true});
  const part=mate(make([20,18]),{strategy:'复奏'});
  assert.deepEqual([part.leaks,part.cover],[{v:4,least:true},null]);
  const none=mate(make([0,0]));
  assert.deepEqual([none.leaks,none.cover,none.bonds],[null,null,null]);

  const damage=[14,15].map(round=>({round,players:[{seat:1,source:'reported',damage:7},{seat:2,source:round===14?'ranking':'settlement',damage:round===14?30:0}]}));
  assert.deepEqual(mate(make([20,20],{from:14,damage})).damage,[{v:30,least:true},{v:0,least:false}]);
  assert.deepEqual(mate(make([20,0],{from:14,damage})).damage,[{v:30,least:true},null],'R14 出局后没有参加 R15');
  assert.deepEqual(mate(make([20,20],{bands:['Pith','苏苏洛']})).strategies,['Pith','苏苏洛']);
  assert.deepEqual(teamOf(me,make([20])).rows[0].strategies,['复奏']);
}
console.log('PASS review page: damage order, layer sources, cash sides, teammate life, covenants and lower bounds');
{
 // 界面目录会完整打进每个增量补丁（上限 5 MiB），图片只能放在 assets/。
 const root=new URL('../',import.meta.url),files=dir=>fs.readdirSync(new URL(dir,root),{recursive:true}).map(String);
 assert.deepEqual(files('ui/').filter(f=>/\.(webp|png|jpe?g|gif|avif)$/i.test(f)),[]);
 // 回放嵌在复盘页里，复盘样式不能漏进去。
 for(const f of files('ui/studio/career/').filter(f=>f.endsWith('.css'))){
  const css=fs.readFileSync(new URL('ui/studio/career/'+f.replaceAll('\\','/'),root),'utf8');
  assert.deepEqual((css.match(/@scope[^{]*/g)??[]).filter(h=>h.trim()!=='@scope (.career) to (.st-replay)'),[],f);
 }
 const bands=JSON.parse(fs.readFileSync(new URL('ui/studio/career/bands.json',root),'utf8'));
 assert.deepEqual([...new Set(Object.values(bands))].map(id=>id+'.webp').sort(),files('assets/strategy-icons/').sort());
 assert(fs.existsSync(new URL('assets/career/season.webp',root)));
 console.log('PASS career images live in assets and every strategy has an icon');
}
