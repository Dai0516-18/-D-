// game-logic.js の Node ハーネス。ブラウザ不要で仕様どおりか確かめる。
var L = require('./game-logic.js');
var assert = require('assert');

function fresh() { return L.createGame(); }

// 1. エネルギー：開始40、毎秒+2.5、上限100（47回目）
var g = fresh();
assert.strictEqual(g.energy, 40);
L.tick(g, 10);
assert.ok(Math.abs(g.energy - 65) < 0.001, 'energy after 10s: ' + g.energy);
L.tick(g, 200);
assert.strictEqual(g.energy, 100, 'energy capped at 100');

// 2. 解放スケジュール（本番）：0-60s スライムのみ、60s ゴーレム、120s ワイバーン
g = fresh();
assert.strictEqual(L.unlockedAt(g, 'slime'), true);
assert.strictEqual(L.unlockedAt(g, 'golem'), false);
assert.strictEqual(L.unlockedAt(g, 'wyvern'), false);
L.tick(g, 60);
assert.strictEqual(L.unlockedAt(g, 'golem'), true);
assert.strictEqual(L.unlockedAt(g, 'wyvern'), false);
L.tick(g, 60);
assert.strictEqual(L.unlockedAt(g, 'wyvern'), true);

// 3. ステージ補正なし（47回目）：街でも森でもコスト・威力は同じ
g = fresh();
assert.strictEqual(g.stage, 'city');
assert.strictEqual(L.costOf(g, 'slime'), 10);
assert.strictEqual(L.costOf(g, 'golem'), 25);
assert.strictEqual(L.costOf(g, 'wyvern'), 50);
assert.strictEqual(L.damageOf(g, 'wyvern'), 400);
assert.strictEqual(L.damageOf(g, 'slime'), 100);
g = L.createGame({ stage: 'forest' });
assert.strictEqual(g.stage, 'forest');
assert.strictEqual(L.costOf(g, 'slime'), 10, 'forest slime cost unchanged');
assert.strictEqual(L.damageOf(g, 'wyvern'), 400, 'forest wyvern damage unchanged');

// 4. 召喚：コストが引かれ、解放前・エネルギー不足では呼べない
g = fresh();
assert.strictEqual(L.summon(g, 'own', 'golem'), null, 'golem locked at 0s');
var m = L.summon(g, 'own', 'slime');
assert.ok(m && m.side === 'own' && m.kind === 'slime');
assert.strictEqual(g.energy, 30, '40 - slime cost 10 = 30');
g.energy = 0;
assert.strictEqual(L.summon(g, 'own', 'slime'), null, 'not enough energy');

// 5. 経験値とレベルアップ：スライム5体で100xp → Lv2、攻撃・HP +12%
g = fresh();
L.gainXp(g, 20 * 5);
assert.strictEqual(g.level, 2, 'level 2 after 100xp');
assert.ok(Math.abs(L.buff(g) - 1.12) < 0.001);
assert.ok(Math.abs(L.damageOf(g, 'golem') - 240 * 1.12) < 0.001);

// 6. 銃撃：敵モンスターに300ダメージ、倒すと経験値。射程45以内でないと当たらない
g = fresh();
var e0 = L.summon(g, 'enemy', 'slime');
assert.ok(e0);
assert.strictEqual(L.shoot(g, { type: 'monster', id: e0.id }), false, 'out of range from spawn (z=32 to z=-30)');
L.setPlayerPos(g, 0, 0); // 前線に出る
var e = e0;
g.enemyEnergy = 0; // このあと敵モンスターが増えて邪魔しないように
L.shoot(g, { type: 'monster', id: e.id });
assert.strictEqual(e.hp, 260, 'beginner slime 560 - gun 300');
assert.strictEqual(L.shoot(g, { type: 'monster', id: e.id }), false, 'gun cooldown blocks instant re-fire');
L.tick(g, 0.3); L.shoot(g, { type: 'monster', id: e.id });
assert.strictEqual(g.monsters.length, 0, 'slime dead');
assert.strictEqual(g.xp, 20, 'xp for slime kill');
assert.strictEqual(g.kills, 1);

// 7. 本丸破壊で勝利、時間切れは本丸HPが多い方が勝ち
g = fresh();
g.base.enemy = 75;
assert.strictEqual(L.shoot(g, { type: 'base' }), false, 'cannot shoot enemy base from spawn');
L.setPlayerPos(g, 0, 0);
assert.strictEqual(L.shoot(g, { type: 'base' }), true, 'in range from mid-field');
assert.strictEqual(g.base.enemy, 0, 'gun does quarter damage (75) to base');
assert.strictEqual(g.over, true);
assert.strictEqual(g.result, 'win');
g = fresh();
g.base.own = 4000; g.base.enemy = 3000; // 残り割合 80% vs 10%
L.tick(g, 180);
assert.strictEqual(g.over, true);
assert.strictEqual(g.result, 'win', 'timeout: higher remaining ratio wins');
assert.strictEqual(g.resultReason, 'timeout');
g = fresh();
g.base.own = 2500; g.base.enemy = 15000; // どちらも50%
L.tick(g, 180);
assert.strictEqual(g.result, 'lose', 'timeout tie is a loss (YOU WIN/YOU LOSE only)');

// 8. やられたら5秒後にリスポーン
g = fresh();
L.hurtPlayer(g, 3000);
assert.strictEqual(g.player.alive, false);
assert.strictEqual(g.player.respawnIn, 5);
L.tick(g, 5);
assert.strictEqual(g.player.alive, true);
assert.strictEqual(g.player.hp, 2000);

// 9. 敵AIの召喚：65秒後（ゴーレム解放済み）はスライムとゴーレムが
// 呼べて、ワイバーンはまだ呼べない。
g = fresh();
L.tick(g, 65);
var kinds = L.summonableKinds(g, 'enemy');
assert.ok(kinds.indexOf('slime') >= 0 && kinds.indexOf('golem') >= 0, 'enemy can summon slime+golem: ' + kinds);
assert.strictEqual(kinds.indexOf('wyvern'), -1, 'wyvern not yet unlocked');
var em0 = L.summon(g, 'enemy', kinds[0]);
assert.ok(em0 && em0.side === 'enemy');
assert.ok(g.enemySummons > 0, 'enemy AI summoned: ' + g.enemySummons);

// 10. 3分フルシミュレーションが終わる。放置では両櫓無傷で割合同点→敗北。
g = fresh();
for (var t = 0; t < 180; t++) L.tick(g, 1);
assert.strictEqual(g.over, true, 'game ends within 180s, result=' + g.result);
assert.strictEqual(g.result, 'lose', 'idle tie at timeout is a loss');
// ブラウザ側のAIを模した召喚を入れると試合が動く
g = fresh();
for (var t = 0; t < 180 && !g.over; t++) {
  L.tick(g, 1);
  var ks = L.chooseSummonKind(g, 'enemy');
  if (ks) L.summon(g, 'enemy', ks);
}
assert.strictEqual(g.over, true, 'game with AI summons ends within 180s, result=' + g.result);
assert.ok(['win', 'lose'].indexOf(g.result) >= 0);

// 11. レベルは陣営ごと：自分がレベルアップしても敵モンスターは強くならない。敵が倒すと敵もレベルアップ
g = fresh();
L.gainXp(g, 100); // 自分だけ Lv2
assert.strictEqual(g.level, 2);
assert.strictEqual(g.enemyLevel, 1);
g.enemyEnergy = 100;
var em = L.summon(g, 'enemy', 'slime');
assert.ok(em);
assert.strictEqual(em.hp, 560, 'beginner enemy slime 800*0.7, not buffed by own level');
assert.strictEqual(em.atk, 70, 'beginner enemy slime atk 100*0.7');
g.energy = 100;
var om = L.summon(g, 'own', 'slime');
assert.ok(Math.abs(om.hp - 896) < 0.001, 'own slime buffed by own level');
L.gainXp(g, 100, 'enemy'); // 敵も Lv2
assert.strictEqual(g.enemyLevel, 2);
var em2 = L.summon(g, 'enemy', 'slime');
assert.ok(Math.abs(em2.hp - 627) < 1, 'enemy slime buffed by enemy level');
assert.ok(Math.abs(em2.atk - 78.4) < 0.001, 'enemy slime atk buffed by enemy level: ' + em2.atk);

// 12. 無料召喚は廃止（47回目）：解放後もコストがかかる
g = fresh();
assert.strictEqual(L.costOf(g, 'golem'), 25);
assert.strictEqual(L.costOf(g, 'wyvern'), 50);
g.time = 125; g.energy = 100; g.enemyEnergy = 100;
assert.strictEqual(L.costOf(g, 'golem'), 25, 'golem still costs 25 after unlock');
assert.strictEqual(L.costOf(g, 'wyvern'), 50, 'wyvern still costs 50 after unlock');
g.energy = 0;
assert.strictEqual(L.summon(g, 'own', 'wyvern'), null, 'no free wyvern');
g.energy = 50;
var wm = L.summon(g, 'own', 'wyvern');
assert.ok(wm && wm.kind === 'wyvern');
assert.strictEqual(g.energy, 0, 'wyvern cost 50 spent');

// 13. モンスター上限：1陣営あたり最大15体まで。16体目は失敗し、
// エネルギーは消費しない。倒れて空きができたらまた出せる。
g = fresh();
for (var i = 0; i < 15; i++) {
  g.energy = 100;
  assert.ok(L.summon(g, 'own', 'slime'), 'own slime ' + (i + 1) + ' summoned');
}
assert.strictEqual(L.countMonsters(g, 'own'), 15, 'own has 15 monsters');
assert.strictEqual(L.summonableKinds(g, 'own').length, 0, 'no summonable kinds at cap');
g.energy = 100;
assert.strictEqual(L.summon(g, 'own', 'slime'), null, '16th own summon fails');
assert.strictEqual(g.energy, 100, 'no energy spent on failed summon');
assert.strictEqual(L.canSummon(g, 'slime'), false, 'canSummon false at cap');
// 敵側も同じ上限
g = fresh();
for (var j = 0; j < 15; j++) {
  g.enemyEnergy = 100;
  assert.ok(L.summon(g, 'enemy', 'slime'), 'enemy slime ' + (j + 1) + ' summoned');
}
assert.strictEqual(L.countMonsters(g, 'enemy'), 15, 'enemy has 15 monsters');
g.enemyEnergy = 100;
assert.strictEqual(L.summon(g, 'enemy', 'slime'), null, '16th enemy summon fails');
assert.strictEqual(g.enemyEnergy, 100, 'no enemy energy spent on failed summon');
// 倒れて空きができたらまた出せる（銃で1体倒す）
var target = g.monsters[0];
L.setPlayerPos(g, target.x, target.z);
for (var s = 0; s < 2; s++) { L.tick(g, 0.3); L.shoot(g, { type: 'monster', id: target.id }); }
assert.strictEqual(L.countMonsters(g, 'enemy'), 14, 'one enemy slime died, 14 left');
g.enemyEnergy = 100;
assert.ok(L.summon(g, 'enemy', 'slime'), 'summon works again after a death');
assert.strictEqual(L.countMonsters(g, 'enemy'), 15, 'back to 15');

// 14. ワイバーンの間合い（44回目）：射程7.5で止まって攻撃し、
// 相手が近づいたら後退して体の下に入れない。ダメージ・間隔は不変。
g = fresh();
g.time = 125; g.energy = 100; g.enemyEnergy = 100; // ワイバーン解放済み
var wy = L.summon(g, 'own', 'wyvern');
var sl = L.summon(g, 'enemy', 'slime');
wy.x = 0; wy.z = 10; sl.x = 0; sl.z = 0; sl.hp = 100000; sl.maxHp = 100000; wy.hp = 100000;
var minGap = 1e9, wyAttacks = 0, prevSlHp = sl.hp;
for (var f = 0; f < 60 * 12; f++) {
  L.tick(g, 1 / 60);
  var gap = Math.abs(sl.z - wy.z);
  if (gap < minGap) minGap = gap;
  if (sl.hp < prevSlHp) { wyAttacks++; prevSlHp = sl.hp; }
}
assert.ok(wyAttacks >= 5, 'wyvern attacks slime from standoff: ' + wyAttacks);
assert.ok(minGap > 4.5, 'slime never gets under wyvern body, minGap=' + minGap.toFixed(2));
// ゴーレム相手でも間合いを保つ（後退速度2.8 > ゴーレム速度1.5）
g = fresh();
g.time = 125; g.energy = 100; g.enemyEnergy = 100;
wy = L.summon(g, 'own', 'wyvern');
var go = L.summon(g, 'enemy', 'golem');
wy.x = 0; wy.z = 0; go.x = 0; go.z = -14; go.hp = 100000; go.maxHp = 100000; wy.hp = 100000;
minGap = 1e9;
for (var f2 = 0; f2 < 60 * 15; f2++) {
  L.tick(g, 1 / 60);
  var gap2 = Math.abs(go.z - wy.z);
  if (gap2 < minGap) minGap = gap2;
}
assert.ok(minGap > 5.5, 'golem kept at standoff, minGap=' + minGap.toFixed(2));
assert.ok(go.hp < 100000, 'wyvern damaged golem');
// 本丸攻撃：射程7.5で止まって本丸を殴る（中に入り込まない）
g = fresh();
g.time = 125; g.energy = 100; g.enemyEnergy = 100;
wy = L.summon(g, 'own', 'wyvern');
wy.x = 0; wy.z = -20;
for (var f3 = 0; f3 < 60 * 10; f3++) L.tick(g, 1 / 60);
assert.ok(g.base.enemy < 30000, 'wyvern attacks enemy base');
assert.ok(Math.abs(-38 - wy.z) > 6.5 && Math.abs(-38 - wy.z) <= 7.6,
  'wyvern stops at range from base, dz=' + Math.abs(-38 - wy.z).toFixed(2));
// スライム・ゴーレムの間合いは従来どおり（マンハッタン距離・射程不変）
assert.strictEqual(L.MONSTER_STATS.slime.range, 2.2);
assert.strictEqual(L.MONSTER_STATS.golem.range, 2.5);
assert.strictEqual(L.MONSTER_STATS.wyvern.range, 7.5);

// 15. アグロ（45回目）：攻撃を受けたら前に進み続けず、攻撃者と戦う
// 状態に遷移する。攻撃者が倒れた・離れたら元の目標へ戻る。
// (a) 後ろからワイバーンに撃たれたスライムは振り返って戦う
g = fresh();
g.time = 125; g.energy = 100; g.enemyEnergy = 100;
wy = L.summon(g, 'own', 'wyvern');
sl = L.summon(g, 'enemy', 'slime');
wy.x = 0; wy.z = -6; sl.x = 0; sl.z = 0; // スライムは+z（自軍本丸）へ前進中、ワイバーンはその後ろ
wy.hp = 100000; wy.maxHp = 100000; sl.hp = 100000; sl.maxHp = 100000;
for (var fa = 0; fa < 60 * 6; fa++) L.tick(g, 1 / 60);
assert.strictEqual(sl.aggroId, wy.id, 'slime aggros on wyvern attacker');
assert.ok(sl.z < -3, 'slime turned back toward wyvern instead of advancing, z=' + sl.z.toFixed(2));
assert.ok(wy.hp < 100000, 'slime fights back against wyvern');
// (b) ゴーレムも攻撃者へ進路を変える（横方向へ寄る）
g = fresh();
g.time = 125; g.energy = 100; g.enemyEnergy = 100;
wy = L.summon(g, 'own', 'wyvern');
go = L.summon(g, 'enemy', 'golem');
wy.x = 6; wy.z = 0; go.x = 0; go.z = -6;
wy.hp = 100000; wy.maxHp = 100000; go.hp = 100000; go.maxHp = 100000;
for (var fb = 0; fb < 60 * 8; fb++) L.tick(g, 1 / 60);
assert.strictEqual(go.aggroId, wy.id, 'golem aggros on wyvern attacker');
assert.ok(go.x > 2, 'golem diverted sideways toward wyvern, x=' + go.x.toFixed(2));
// (c) 攻撃者が倒れたらアグロ解除して元の前進へ戻る
g = fresh();
g.time = 125; g.energy = 100; g.enemyEnergy = 100;
wy = L.summon(g, 'own', 'wyvern');
sl = L.summon(g, 'enemy', 'slime');
wy.x = 0; wy.z = -6; sl.x = 0; sl.z = 0;
wy.hp = 100000; wy.maxHp = 100000; sl.hp = 100000; sl.maxHp = 100000;
for (var fc = 0; fc < 60 * 2; fc++) L.tick(g, 1 / 60);
assert.strictEqual(sl.aggroId, wy.id, 'slime aggrod before attacker death');
g.monsters = g.monsters.filter(function (mm) { return mm.id !== wy.id; }); // ワイバーン死亡
L.tick(g, 0.1);
assert.strictEqual(sl.aggroId, null, 'aggro cleared when attacker died');
var zBefore = sl.z;
for (var fc2 = 0; fc2 < 60 * 2; fc2++) L.tick(g, 1 / 60);
assert.ok(sl.z > zBefore + 4, 'slime resumes advancing to base, z ' + zBefore.toFixed(2) + ' -> ' + sl.z.toFixed(2));
// (d) プレイヤーの銃：近くで撃たれたらプレイヤーを追って攻撃し、
// 大きく離れたら諦めて戻る。遠距離（18m超）から撃たれても追わない
g = fresh();
sl = L.summon(g, 'enemy', 'slime');
sl.x = 0; sl.z = 0;
L.setPlayerPos(g, 0, 10);
assert.strictEqual(L.shoot(g, { type: 'monster', id: sl.id }), true);
assert.strictEqual(sl.aggroPlayer, true, 'slime aggros on player who shot it');
for (var fd = 0; fd < 60 * 4; fd++) L.tick(g, 1 / 60);
assert.ok(g.player.hp < 2000, 'slime chased and attacked player, hp=' + g.player.hp);
L.setPlayerPos(g, 14, 32); // 大きく離れる
L.tick(g, 0.1);
assert.strictEqual(sl.aggroPlayer, false, 'aggro dropped when player far away');
g = fresh();
sl = L.summon(g, 'enemy', 'slime');
sl.x = 0; sl.z = -30;
L.setPlayerPos(g, 0, 0); // 距離30（銃は届くがアグロ範囲外）
assert.strictEqual(L.shoot(g, { type: 'monster', id: sl.id }), true);
assert.strictEqual(sl.aggroPlayer, false, 'no aggro from long-range shot');
// (e) 射程内で戦っている相手を優先：目の前のゴーレムと戦うスライムは
// 遠くのワイバーンに撃たれてもそちらへ切り替えない
g = fresh();
g.time = 125; g.energy = 100; g.enemyEnergy = 100;
go = L.summon(g, 'own', 'golem');
sl = L.summon(g, 'enemy', 'slime');
wy = L.summon(g, 'own', 'wyvern');
go.x = 0; go.z = 0; sl.x = 0; sl.z = 2; wy.x = 0; wy.z = 9;
go.hp = 100000; go.maxHp = 100000; sl.hp = 100000; sl.maxHp = 100000; wy.hp = 100000; wy.maxHp = 100000;
for (var fe = 0; fe < 60 * 2; fe++) L.tick(g, 1 / 60);
assert.strictEqual(sl.aggroId, go.id, 'slime keeps fighting in-range golem, not wyvern');
// (f) 複数から撃たれても振動しない：最初に撃ったワイバーンを追い続ける
g = fresh();
g.time = 125; g.energy = 100; g.enemyEnergy = 100;
var wyA = L.summon(g, 'own', 'wyvern');
var wyB = L.summon(g, 'own', 'wyvern');
sl = L.summon(g, 'enemy', 'slime');
wyA.x = 0; wyA.z = -6; wyB.x = 3; wyB.z = -6; sl.x = 0; sl.z = 0;
wyA.hp = 100000; wyA.maxHp = 100000; wyB.hp = 100000; wyB.maxHp = 100000;
sl.hp = 100000; sl.maxHp = 100000;
var aggroSwitches = 0, prevAggro = null;
for (var ff = 0; ff < 60 * 5; ff++) {
  L.tick(g, 1 / 60);
  if (sl.aggroId !== prevAggro) { if (prevAggro !== null) aggroSwitches++; prevAggro = sl.aggroId; }
}
assert.strictEqual(sl.aggroId, wyA.id, 'slime stays on first attacker');
assert.strictEqual(aggroSwitches, 0, 'no aggro oscillation, switches=' + aggroSwitches);
// ダメージ量・HP・速度・射程・攻撃間隔は不変
assert.strictEqual(L.MONSTER_STATS.slime.speed, 3.0);
assert.strictEqual(L.MONSTER_STATS.golem.speed, 1.5);
assert.strictEqual(L.MONSTER_STATS.wyvern.atk, 400);


// 16. 櫓強化とコイン（47回目）：初期値・費用・効果・上限・不足
var prof = L.defaultProfile();
assert.strictEqual(prof.coins, 1000, 'initial coins 1000');
L.UPGRADE_KEYS.forEach(function (k) { assert.strictEqual(prof.upgrades[k], 1); });
assert.deepStrictEqual([1,2,3,4,5,6,7,8,9].map(L.upgradeCost),
  [100,300,600,1000,1500,2100,2800,3600,4500], 'upgrade costs');
assert.strictEqual(L.upgradeCost(10), null, 'no cost at max level');
assert.strictEqual(L.upgradeEffect('baseHp', 1), 5000);
assert.strictEqual(L.upgradeEffect('baseHp', 10), 50000);
assert.strictEqual(L.upgradeEffect('turretAtk', 1), 100);
assert.strictEqual(L.upgradeEffect('turretAtk', 10), 1000);
assert.strictEqual(L.upgradeEffect('turretCount', 10), 10);
assert.strictEqual(L.upgradeEffect('turretHp', 1), 500);
assert.strictEqual(L.upgradeEffect('turretHp', 10), 5000);
assert.ok(L.turretInterval(1) > L.turretInterval(10), 'higher level fires faster');
assert.strictEqual(L.applyUpgrade(prof, 'baseHp'), true);
assert.strictEqual(prof.upgrades.baseHp, 2);
assert.strictEqual(prof.coins, 900, '100 coins spent');
prof.coins = 50;
assert.strictEqual(L.canUpgrade(prof, 'turretAtk'), false, 'insufficient coins');
assert.strictEqual(L.applyUpgrade(prof, 'turretAtk'), false);
assert.strictEqual(prof.upgrades.turretAtk, 1, 'level unchanged when poor');
prof.coins = 999999;
prof.upgrades.turretHp = 10;
assert.strictEqual(L.canUpgrade(prof, 'turretHp'), false, 'max level cannot upgrade');
// セーブデータの正規化（壊れた値でも落ちない）
var fixed = L.sanitizeProfile({ coins: -5, upgrades: { baseHp: 99, turretAtk: 0 } });
assert.strictEqual(fixed.coins, 0);
assert.strictEqual(fixed.upgrades.baseHp, 10);
assert.strictEqual(fixed.upgrades.turretAtk, 1);
assert.strictEqual(fixed.upgrades.turretCount, 1);

// 17. 難易度とコイン獲得（勝利=全額、敗北=3分の1切り捨て）
assert.strictEqual(L.resultCoins('beginner', 'win'), 1000);
assert.strictEqual(L.resultCoins('beginner', 'lose'), 333);
assert.strictEqual(L.resultCoins('intermediate', 'win'), 5000);
assert.strictEqual(L.resultCoins('intermediate', 'lose'), 1666);
assert.strictEqual(L.resultCoins('advanced', 'win'), 10000);
assert.strictEqual(L.resultCoins('advanced', 'lose'), 3333);
assert.strictEqual(L.resultCoins('super', 'win'), 30000);
assert.strictEqual(L.resultCoins('super', 'lose'), 10000);
g = L.createGame({ difficulty: 'super', upgrades: { baseHp: 10, turretAtk: 10, turretCount: 10, turretHp: 10 } });
assert.strictEqual(g.baseMax.enemy, 50000, 'super enemy base 50000');
assert.strictEqual(g.baseMax.own, 50000, 'own base from upgrade level');
assert.strictEqual(g.enemyLevel, 10, 'super enemies start at max level');
var enemyTurrets = g.turrets.filter(function (t) { return t.side === 'enemy'; });
assert.strictEqual(enemyTurrets.length, 10, 'super has 10 turrets');
assert.strictEqual(enemyTurrets[0].atk, 1000);
assert.strictEqual(enemyTurrets[0].maxHp, 5000);
g = fresh();
assert.strictEqual(g.turrets.length, 2, 'beginner: 1 own + 1 enemy turret');
assert.strictEqual(g.baseMax.own, 5000);
assert.strictEqual(g.baseMax.enemy, 30000);
assert.strictEqual(g.enemyEnergy, 80, 'beginner enemies start with more energy (48)');
assert.strictEqual(L.DIFFICULTIES.beginner.enemyEnergyRegen, 3.4);
assert.strictEqual(L.DIFFICULTIES.beginner.enemySummonMax, 1.8);
var midGame = L.createGame({ difficulty: 'intermediate' });
assert.strictEqual(midGame.enemyEnergy, 80, 'intermediate enemies start with more energy (48)');
assert.strictEqual(L.DIFFICULTIES.intermediate.enemyEnergyRegen, 3.0);
assert.strictEqual(L.DIFFICULTIES.intermediate.enemySummonMax, 1.7);
assert.strictEqual(L.DIFFICULTIES.advanced.enemyEnergyRegen, 1.9, 'advanced unchanged');
assert.strictEqual(L.DIFFICULTIES.super.enemyEnergyRegen, 2.0, 'super unchanged');

// 18. 防衛システム：自動射撃・プレイヤー狙撃・破壊・モンスターの反撃
g = fresh();
var ownTurret = g.turrets.filter(function (t) { return t.side === 'own'; })[0];
var invader = L.summon(g, 'enemy', 'slime');
invader.x = ownTurret.x; invader.z = ownTurret.z - 8; // 射程13以内
var hpBefore = invader.hp;
for (var ft = 0; ft < 60 * 5; ft++) L.tick(g, 1 / 60);
assert.ok(invader.hp < hpBefore, 'turret auto-shoots invader');
assert.ok(g.events.some(function (e) { return e.type === 'turretShot'; }), 'turretShot event emitted');
// 敵防衛システムはモンスターがいなければプレイヤーを狙う
g = L.createGame({ difficulty: 'super' });
var et = g.turrets.filter(function (t) { return t.side === 'enemy'; })[0];
L.setPlayerPos(g, et.x, et.z + 8);
var php = g.player.hp;
for (var fp = 0; fp < 60 * 3; fp++) L.tick(g, 1 / 60);
assert.ok(g.player.hp < php, 'enemy turret shoots player');
// プレイヤーの銃で防衛システムを壊せる
g = fresh();
et = g.turrets.filter(function (t) { return t.side === 'enemy'; })[0];
L.setPlayerPos(g, et.x, et.z + 10);
assert.strictEqual(L.shoot(g, { type: 'turret', id: et.id }), true);
assert.strictEqual(et.hp, 200, 'turret 500 - gun 300');
L.tick(g, 0.3);
L.shoot(g, { type: 'turret', id: et.id });
assert.strictEqual(et.alive, false, 'turret destroyed by gun');
assert.ok(g.events.some(function (e) { return e.type === 'turretDestroyed'; }), 'destroyed event');
// モンスターは近くの防衛システムを攻撃して壊す
g = fresh();
ownTurret = g.turrets.filter(function (t) { return t.side === 'own'; })[0];
invader = L.summon(g, 'enemy', 'golem'); // 解放前でも直接配置テスト用に time を進める
if (!invader) { g.time = 65; invader = L.summon(g, 'enemy', 'golem'); }
invader.x = ownTurret.x; invader.z = ownTurret.z - 6;
invader.hp = 100000; invader.maxHp = 100000;
for (var fm = 0; fm < 60 * 20 && ownTurret.alive; fm++) L.tick(g, 1 / 60);
assert.strictEqual(ownTurret.alive, false, 'monster destroys turret');

// 19. 召喚AIの貯蓄：解放直前はスライムに使わず貯め、解放後は出す
g = fresh();
g.time = 55; g.enemyEnergy = 30;
assert.strictEqual(L.chooseSummonKind(g, 'enemy'), null, 'saves energy before golem unlock');
g.time = 61;
assert.strictEqual(L.chooseSummonKind(g, 'enemy'), 'golem', 'summons golem after unlock');
g.time = 115; g.enemyEnergy = 55;
assert.strictEqual(L.chooseSummonKind(g, 'enemy'), null, 'saves energy before wyvern unlock');
g.time = 121; g.enemyEnergy = 60;
assert.strictEqual(L.chooseSummonKind(g, 'enemy'), 'wyvern', 'summons wyvern after unlock');
// 自軍も同じ判断でゴーレム・ワイバーンが出る（エネルギー経済の確認）
g = L.createGame({ difficulty: 'advanced' });
var seed = 12345;
var origRandom = Math.random;
Math.random = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
var ownKinds = { slime: 0, golem: 0, wyvern: 0 };
for (var fs = 0; fs < 180 && !g.over; fs++) {
  L.tick(g, 1);
  var ok = L.chooseSummonKind(g, 'own');
  if (ok && L.summon(g, 'own', ok)) ownKinds[ok]++;
}
Math.random = origRandom;
assert.ok(ownKinds.golem > 0, 'own golem appears: ' + JSON.stringify(ownKinds));
assert.ok(ownKinds.wyvern > 0, 'own wyvern appears: ' + JSON.stringify(ownKinds));

// 20. 建物の当たり判定（49回目）：モンスターは櫓の中に入り込まず、
// 壁の外側で止まって櫓を攻撃し続ける。プレイヤーも建物に入れない。
['slime', 'golem'].forEach(function (kind) {
  g = fresh();
  g.time = 65; g.enemyEnergy = 100;
  g.turrets.forEach(function (t) { t.alive = false; }); // 防衛システムなしで櫓だけを見る
  var inv = L.summon(g, 'enemy', kind);
  inv.x = 0; inv.z = 20; inv.hp = 100000; inv.maxHp = 100000;
  var maxZ = -1e9;
  for (var fb2 = 0; fb2 < 60 * 20; fb2++) {
    L.tick(g, 1 / 60);
    if (inv.z > maxZ) maxZ = inv.z;
  }
  assert.ok(maxZ < 33, kind + ' never enters own base footprint (front z=33), maxZ=' + maxZ.toFixed(2));
  assert.ok(g.base.own < 5000, kind + ' keeps damaging own base from outside, ownBase=' + g.base.own);
});
// ワイバーンも櫓の外で止まる（従来の間合い維持）
g = fresh();
g.time = 125; g.enemyEnergy = 100;
g.turrets.forEach(function (t) { t.alive = false; });
var ewy = L.summon(g, 'enemy', 'wyvern');
ewy.x = 0; ewy.z = 10; ewy.hp = 100000; ewy.maxHp = 100000;
for (var fw = 0; fw < 60 * 15; fw++) L.tick(g, 1 / 60);
assert.ok(ewy.z < 31 && g.base.own < 5000, 'enemy wyvern attacks base from outside, z=' + ewy.z.toFixed(2));
// 横にずれて進んでも櫓の横を通り過ぎず、前面へ寄って攻撃する
g = fresh();
g.turrets.forEach(function (t) { t.alive = false; });
var sideSlime = L.summon(g, 'enemy', 'slime');
sideSlime.x = 12; sideSlime.z = 20; sideSlime.hp = 100000; sideSlime.maxHp = 100000;
for (var fs2 = 0; fs2 < 60 * 25; fs2++) L.tick(g, 1 / 60);
assert.ok(g.base.own < 5000, 'offset slime reaches base front and attacks, pos=(' +
  sideSlime.x.toFixed(1) + ',' + sideSlime.z.toFixed(1) + ')');
// プレイヤーは櫓・建物・防衛システムに入れない（押し出し＋滑り）
g = fresh();
var ppos = { x: 0, z: 36 }; // 自軍櫓の中
L.resolveCollisions(ppos, L.PLAYER_RADIUS, L.collidersFor(g));
assert.ok(ppos.z <= 33 - L.PLAYER_RADIUS + 0.001 || Math.abs(ppos.x) >= 7,
  'player pushed out of own base: ' + JSON.stringify(ppos));
var building = L.stageLayout('city').buildings[0];
ppos = { x: building.x, z: building.z };
L.resolveCollisions(ppos, L.PLAYER_RADIUS, L.collidersFor(g));
assert.ok(Math.abs(ppos.x - building.x) >= building.w / 2 ||
  Math.abs(ppos.z - building.z) >= building.d / 2, 'player pushed out of city building');
var tree = L.stageLayout('forest').trees[0];
g = L.createGame({ stage: 'forest' });
ppos = { x: tree.x, z: tree.z };
L.resolveCollisions(ppos, L.PLAYER_RADIUS, L.collidersFor(g));
assert.ok(Math.sqrt((ppos.x - tree.x) * (ppos.x - tree.x) + (ppos.z - tree.z) * (ppos.z - tree.z)) >= 0.55,
  'player pushed out of forest tree');
g = fresh();
var ownT = g.turrets.filter(function (t) { return t.side === 'own'; })[0];
ppos = { x: ownT.x, z: ownT.z };
L.resolveCollisions(ppos, L.PLAYER_RADIUS, L.collidersFor(g));
assert.ok(Math.sqrt((ppos.x - ownT.x) * (ppos.x - ownT.x) + (ppos.z - ownT.z) * (ppos.z - ownT.z)) >=
  L.TURRET_RADIUS + L.PLAYER_RADIUS - 0.001, 'player pushed out of turret');
// 中央進路は建物に塞がれていない
L.stageLayout('city').buildings.forEach(function (b) {
  assert.ok(Math.abs(b.x) - b.w / 2 >= 6.5, 'city corridor kept clear, inner edge=' + (Math.abs(b.x) - b.w / 2).toFixed(2));
});
// モンスターは建物に引っかかって止まらない：斜めに建物へ向かっても滑って回り込む
g = fresh();
var b0 = L.stageLayout('city').buildings[7]; // x約12.4・z約8.5、内側の面はx約9.2
var chaser = L.summon(g, 'enemy', 'slime');
chaser.hp = 100000; chaser.maxHp = 100000;
chaser.x = 4; chaser.z = 2;
// プレイヤーを建物の向こう側に置いてアグロで斜めに追わせる
L.setPlayerPos(g, 13.5, 14);
chaser.aggroPlayer = true; chaser.aggroUntil = 1e9;
var startDist = Math.sqrt(Math.pow(g.player.x - chaser.x, 2) + Math.pow(g.player.z - chaser.z, 2));
for (var fc3 = 0; fc3 < 60 * 8; fc3++) { chaser.aggroUntil = g.time + 10; L.tick(g, 1 / 60); }
var endDist = Math.sqrt(Math.pow(g.player.x - chaser.x, 2) + Math.pow(g.player.z - chaser.z, 2));
assert.ok(endDist < startDist - 4, 'monster slides around building toward player, dist ' +
  startDist.toFixed(1) + ' -> ' + endDist.toFixed(1));
assert.ok(!(Math.abs(chaser.x - b0.x) < b0.w / 2 && Math.abs(chaser.z - b0.z) < b0.d / 2),
  'monster never inside building');

// 21. 死因表示（49回目）：最後にダメージを与えた相手が記録される
g = fresh();
L.hurtPlayer(g, 3000, { label: '敵ゴーレム', x: 1, z: 2 });
assert.strictEqual(g.player.alive, false);
assert.strictEqual(g.player.deathCause, '敵ゴーレム');
assert.strictEqual(g.player.lastHit.label, '敵ゴーレム');
L.tick(g, 5);
assert.strictEqual(g.player.alive, true);
assert.strictEqual(g.player.deathCause, null, 'death cause cleared on respawn');
// 敵射手
g = fresh();
g.player.hp = 10;
L.enemyShoot(g, 3);
assert.strictEqual(g.player.deathCause, '敵射手');
// 敵防衛システム
g = L.createGame({ difficulty: 'super' });
var et2 = g.turrets.filter(function (t) { return t.side === 'enemy'; })[0];
L.setPlayerPos(g, et2.x, et2.z + 8);
g.player.hp = 10;
for (var ft2 = 0; ft2 < 60 * 3 && g.player.alive; ft2++) L.tick(g, 1 / 60);
assert.strictEqual(g.player.deathCause, '敵の防衛システム');
// 敵モンスター（アグロで殴られた）
g = fresh();
var killer = L.summon(g, 'enemy', 'slime');
killer.x = 0; killer.z = 10;
L.setPlayerPos(g, 0, 12);
g.player.hp = 10;
killer.aggroPlayer = true; killer.aggroUntil = 1e9;
for (var fk = 0; fk < 60 * 3 && g.player.alive; fk++) { killer.aggroUntil = g.time + 10; L.tick(g, 1 / 60); }
assert.strictEqual(g.player.deathCause, '敵スライム');

console.log('ALL LOGIC TESTS PASSED (21 groups)');
var sg = fresh();
for (var t = 0; t < 180; t++) L.tick(sg, 1);
console.log('sample full game: result=' + sg.result +
  ' ownBase=' + Math.round(sg.base.own) + ' enemyBase=' + Math.round(sg.base.enemy) +
  ' level=' + sg.level + ' enemyLevel=' + sg.enemyLevel + ' kills=' + sg.kills);
