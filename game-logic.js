// FPS×戦略 試作版のコアロジック（ブラウザ依存なし）。
// 数字は全部仮置き。2026-11-23 11:14 JST に送った仕様案と同じ値。
// Node でも読めるし、ブラウザでは window.FPSLogic になる。
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.FPSLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CONFIG = {
    // 47回目：本番ルール。3分戦闘、ゴーレム60秒・ワイバーン120秒解放。
    // エネルギーは開始40・毎秒+2.5。旧仕様（開始20・毎秒+1）では出せるたびに
    // スライムへ使うと貯まらず、ゴーレムもワイバーンも出なかったため、
    // 回復を増やし、AIも解放前に少し貯めるようにした。
    duration: 180,
    energyStart: 40, energyRegen: 2.5, energyMax: 100,
    // 櫓耐久5000〜50000に合わせ、モンスターHP・攻撃は旧試作の約20倍。
    baseHp: 5000, playerHp: 2000, gunDamage: 300, gunCooldown: 0.3, gunRange: 45, respawnDelay: 5,
    unlockAt: { slime: 0, golem: 60, wyvern: 120 },
    debugFreeAfterUnlock: false,
    cost: { slime: 10, golem: 25, wyvern: 50 },
    xpPerKill: { slime: 20, golem: 40, wyvern: 80 },
    xpNext: 100,
    levelBuff: 0.12,
    maxMonstersPerSide: 15,
    stage: 'city',
    turretRange: 13,
    turretDetectRange: 9
  };

  // 櫓強化（47回目）。全項目レベル1〜10。
  var UPGRADE_KEYS = ['baseHp', 'turretAtk', 'turretCount', 'turretHp'];
  var UPGRADE_INFO = {
    baseHp: { label: '櫓の耐久力' },
    turretAtk: { label: '櫓防衛システム攻撃力' },
    turretCount: { label: '防衛システム追加配置' },
    turretHp: { label: '防衛システム耐久力' }
  };
  function clampLevel(v) {
    v = Math.floor(Number(v) || 1);
    return Math.max(1, Math.min(10, v));
  }
  function sanitizeUpgrades(u) {
    u = u || {};
    var out = {};
    UPGRADE_KEYS.forEach(function (k) { out[k] = clampLevel(u[k]); });
    return out;
  }
  function defaultProfile() {
    return { coins: 1000, upgrades: sanitizeUpgrades(null) };
  }
  function sanitizeProfile(p) {
    p = p || {};
    return {
      coins: Math.max(0, Math.floor(Number(p.coins) || 0)),
      upgrades: sanitizeUpgrades(p.upgrades)
    };
  }
  // レベルn→n+1：100,300,600,1000,1500,2100,2800,3600,4500。
  function upgradeCost(level) {
    level = clampLevel(level);
    return level >= 10 ? null : 100 * level * (level + 1) / 2;
  }
  function turretInterval(level) {
    // L1は4秒に1回（頻度低）、L10は1.6秒に1回（頻度高）。
    return 4 - (clampLevel(level) - 1) * (2.4 / 9);
  }
  function upgradeEffect(key, level) {
    level = clampLevel(level);
    if (key === 'baseHp') return 5000 * level;
    if (key === 'turretAtk') return 100 * level;
    if (key === 'turretCount') return level;
    if (key === 'turretHp') return 500 * level;
    return null;
  }
  function canUpgrade(profile, key) {
    if (!profile || UPGRADE_KEYS.indexOf(key) < 0) return false;
    var cost = upgradeCost(profile.upgrades[key]);
    return cost != null && profile.coins >= cost;
  }
  function applyUpgrade(profile, key) {
    if (!canUpgrade(profile, key)) return false;
    profile.coins -= upgradeCost(profile.upgrades[key]);
    profile.upgrades[key]++;
    return true;
  }

  // 難易度（47回目）。敵櫓・防衛システム・敵モンスター・召喚ペースが変わる。
  var DIFFICULTIES = {
    beginner: {
      // 48回目：弱いまま数で圧をかける。開始エネルギーと回復・召喚頻度を
      // 増やし、敵櫓も少し硬くして1分弱で終わらないようにした。
      label: '初級', reward: 1000, enemyBaseHp: 30000, enemyLevel: 1,
      enemyHpMult: 0.7, enemyAtkMult: 0.7, enemyEnergyStart: 80, enemyEnergyRegen: 3.4,
      enemySummonMin: 1.0, enemySummonMax: 1.8, enemyShooterDamage: 80,
      turretLevels: { turretAtk: 1, turretCount: 1, turretHp: 1 }
    },
    intermediate: {
      // 48回目：初級よりさらに敵の数が増えるよう開始・回復・頻度を上げた。
      label: '中級', reward: 5000, enemyBaseHp: 35000, enemyLevel: 1,
      enemyHpMult: 1.0, enemyAtkMult: 1.0, enemyEnergyStart: 80, enemyEnergyRegen: 3.0,
      enemySummonMin: 1.0, enemySummonMax: 1.7, enemyShooterDamage: 160,
      turretLevels: { turretAtk: 3, turretCount: 3, turretHp: 3 }
    },
    advanced: {
      label: '上級', reward: 10000, enemyBaseHp: 45000, enemyLevel: 3,
      enemyHpMult: 1.05, enemyAtkMult: 1.05, enemyEnergyStart: 40, enemyEnergyRegen: 1.9,
      enemySummonMin: 1.6, enemySummonMax: 2.6, enemyShooterDamage: 220,
      turretLevels: { turretAtk: 6, turretCount: 6, turretHp: 6 }
    },
    super: {
      label: '超級', reward: 30000, enemyBaseHp: 50000, enemyLevel: 10,
      enemyHpMult: 1.0, enemyAtkMult: 1.0, enemyEnergyStart: 40, enemyEnergyRegen: 2.0,
      enemySummonMin: 1.2, enemySummonMax: 2.2, enemyShooterDamage: 280,
      turretLevels: { turretAtk: 10, turretCount: 10, turretHp: 10 }
    }
  };
  function difficultyOf(state) {
    return DIFFICULTIES[state && state.difficulty] || DIFFICULTIES.beginner;
  }
  // コイン獲得（47回目・ユーザー確定仕様）：勝利は難易度コイン全額、
  // 敗北は難易度コインの3分の1（端数は切り捨て）。
  function resultCoins(difficulty, result) {
    var d = DIFFICULTIES[difficulty] || DIFFICULTIES.beginner;
    return result === 'win' ? d.reward : Math.floor(d.reward / 3);
  }

  // モンスターの素の性能。kind は slime / golem / wyvern の3種だけ。
  // bodyRadius は建物の当たり判定で使う体の半径、baseGap は櫓の壁面から
  // 中心までの距離がこれ以下になったら櫓を攻撃する値（49回目）。
  var MONSTER_STATS = {
    slime:  { hp: 800,  atk: 100,  speed: 3.0, range: 2.2, bodyRadius: 0.7, baseGap: 0.75, element: 'water' },
    golem:  { hp: 2400, atk: 240, speed: 1.5, range: 2.5, bodyRadius: 0.9, baseGap: 0.95, element: 'earth' },
    // ワイバーンは炎ブレスの遠距離型（44回目）。口元が体の中心から
    // 前約4.3mに出るため、射程3.0だと相手が口元より後ろ・体の下に
    // 入って炎が当たって見えなかった。射程7.5で止まって吐き、
    // 相手が minRange より近づいたら backSpeed で後退して間合いを保つ。
    wyvern: { hp: 1600, atk: 400, speed: 4.0, range: 7.5, minRange: 6.8, backSpeed: 3.3, bodyRadius: 1.0, baseGap: 2.5, element: 'fire' }
  };

  // ---- 建物の当たり判定（49回目） ----
  // 櫓モデルの石垣は中心(0,±38)から横±7m・前後±5m（前面は z=±33）。
  // 従来はモンスターが中心から射程（スライム2.2／ゴーレム2.5）まで
  // 進んでから櫓を攻撃していたため、石垣の中に2.5m以上入り込んで
  // 見えなくなっていた。建物・防衛システムに当たり判定を付け、
  // 壁の外側で止まって攻撃するようにする。
  var BASE_HALF_W = 7, BASE_HALF_D = 5, BASE_Z = 38;
  var TURRET_RADIUS = 1.35; // 防衛システム土台の半径（モデルは最大約1.58）
  var PLAYER_RADIUS = 0.6;

  // ステージ装飾の配置。index.html の見た目と当たり判定がずれないよう、
  // 配置の生成はここに置き、描画側もこのデータを使う（乱数の消費順も
  // 47回目の装飾生成と同一で、見た目は変わらない）。
  function seededRand(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a * 1664525 + 1013904223) >>> 0;
      return a / 4294967296;
    };
  }
  var layoutCache = {};
  function stageLayout(stage) {
    stage = stage === 'forest' ? 'forest' : 'city';
    if (layoutCache[stage]) return layoutCache[stage];
    var layout = { buildings: [], trees: [], rocks: [] };
    if (stage === 'city') {
      var rnd = seededRand(12345);
      for (var i = 0; i < 34; i++) {
        var side = i % 2 ? 1 : -1;
        var x = side * (11 + rnd() * 15);
        var z = -36 + rnd() * 72;
        var w = 4 + rnd() * 4, d = 4 + rnd() * 4, h = 6 + rnd() * 13;
        var windows = [];
        for (var wy = 2; wy < h - 1; wy += 2.4) {
          if (rnd() < 0.45) continue;
          windows.push({ y: wy, z: z + (rnd() - 0.5) * (d - 1.4) });
        }
        layout.buildings.push({ x: x, z: z, w: w, d: d, h: h, side: side, windows: windows });
      }
    } else {
      var rnd2 = seededRand(67890);
      for (var j = 0; j < 52; j++) {
        var tside = j % 2 ? 1 : -1;
        layout.trees.push({
          x: tside * (10 + rnd2() * 17), z: -38 + rnd2() * 76,
          h: 3.2 + rnd2() * 2.6
        });
      }
      for (var k = 0; k < 14; k++) {
        var rs = k % 2 ? 1 : -1;
        var rr = 0.7 + rnd2() * 0.9;
        layout.rocks.push({
          x: rs * (9.5 + rnd2() * 8), z: -36 + rnd2() * 72, r: rr,
          rot: [rnd2() * 3, rnd2() * 3, rnd2() * 3]
        });
      }
    }
    layoutCache[stage] = layout;
    return layout;
  }

  // 静的な当たり判定（両軍の櫓＋ステージ装飾）。防衛システムは
  // 生存中のものだけ collidersFor で足す。
  function staticColliders(stage) {
    var out = [
      { type: 'aabb', kind: 'base', side: 'own',
        minX: -BASE_HALF_W, maxX: BASE_HALF_W, minZ: BASE_Z - BASE_HALF_D, maxZ: BASE_Z + BASE_HALF_D },
      { type: 'aabb', kind: 'base', side: 'enemy',
        minX: -BASE_HALF_W, maxX: BASE_HALF_W, minZ: -BASE_Z - BASE_HALF_D, maxZ: -BASE_Z + BASE_HALF_D }
    ];
    var layout = stageLayout(stage);
    layout.buildings.forEach(function (b) {
      out.push({ type: 'aabb', kind: 'building',
        minX: b.x - b.w / 2, maxX: b.x + b.w / 2, minZ: b.z - b.d / 2, maxZ: b.z + b.d / 2 });
    });
    layout.trees.forEach(function (t) {
      out.push({ type: 'circle', kind: 'tree', x: t.x, z: t.z, r: 0.55 });
    });
    layout.rocks.forEach(function (r) {
      out.push({ type: 'circle', kind: 'rock', x: r.x, z: r.z, r: r.r * 0.8 });
    });
    return out;
  }
  // forSide を指定すると、その陣営のモンスター用に敵の防衛システムだけを
  // 足す（自軍の防衛システムに引っかかって後退・前進が止まらないように）。
  // 省略時はプレイヤー用に両軍の防衛システムを足す。
  function collidersFor(state, forSide) {
    var out = (state.colliders || staticColliders(state.stage)).slice();
    (state.turrets || []).forEach(function (t) {
      if (!t.alive) return;
      if (forSide && t.side === forSide) return;
      out.push({ type: 'circle', kind: 'turret', id: t.id, x: t.x, z: t.z, r: TURRET_RADIUS });
    });
    return out;
  }

  // 円（中心 pos・半径 radius）を当たり判定の外へ押し出す。押し出しは
  // 最も浅い方向へ行うので、壁に沿って滑って回り込める。pos を書き換える。
  function resolveCollisions(pos, radius, colliders) {
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < colliders.length; i++) {
        var c = colliders[i];
        if (c.type === 'aabb') {
          var minX = c.minX - radius, maxX = c.maxX + radius;
          var minZ = c.minZ - radius, maxZ = c.maxZ + radius;
          if (pos.x <= minX || pos.x >= maxX || pos.z <= minZ || pos.z >= maxZ) continue;
          var pushL = pos.x - minX, pushR = maxX - pos.x;
          var pushD = pos.z - minZ, pushU = maxZ - pos.z;
          var min = Math.min(pushL, pushR, pushD, pushU);
          if (min === pushL) pos.x = minX;
          else if (min === pushR) pos.x = maxX;
          else if (min === pushD) pos.z = minZ;
          else pos.z = maxZ;
        } else {
          var dx = pos.x - c.x, dz = pos.z - c.z;
          var rr = c.r + radius;
          var d2 = dx * dx + dz * dz;
          if (d2 >= rr * rr) continue;
          if (d2 < 1e-8) { pos.x = c.x + rr; continue; }
          var d = Math.sqrt(d2);
          pos.x = c.x + dx / d * rr;
          pos.z = c.z + dz / d * rr;
        }
      }
    }
    return pos;
  }

  // 点から櫓（対象陣営の石垣AABB）までの距離。壁面に触れていれば0。
  function baseGapOf(x, z, targetSide) {
    var cz = targetSide === 'own' ? BASE_Z : -BASE_Z;
    var dx = Math.max(Math.abs(x) - BASE_HALF_W, 0);
    var dz = Math.max(Math.abs(z - cz) - BASE_HALF_D, 0);
    return Math.sqrt(dx * dx + dz * dz);
  }

  // アグロ（45回目）：攻撃を受けたら、前に進み続けるのではなく
  // 攻撃者と戦う状態に遷移する。攻撃者が倒れた・大きく離れた・
  // 一定時間攻撃を受けていない場合は、元の目標（近い敵／本丸）へ戻る。
  var AGGRO_TIME = 4;         // 最後に攻撃を受けてから何秒で元の目標に戻るか
  var AGGRO_SWITCH_CD = 1.5;  // ターゲット切り替えの最短間隔（振動防止）
  var AGGRO_DROP_DIST = 24;   // 攻撃者からこれ以上離れたら諦めて戻る
  var AGGRO_PLAYER_DIST = 18; // プレイヤーの銃はこの距離以内で撃たれたときだけ追う

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function makeTurrets(side, levels) {
    levels = sanitizeUpgrades(levels);
    var baseZ = side === 'own' ? 38 : -38;
    var frontDir = side === 'own' ? -1 : 1;
    // 正面を0度として、櫓の周囲へ配置する。数が増えるほど側面・背面にも増える。
    var angles = [0, -35, 35, -70, 70, -105, 105, -140, 140, 180];
    var out = [];
    for (var i = 0; i < levels.turretCount; i++) {
      var a = angles[i] * Math.PI / 180;
      out.push({
        id: side + '-turret-' + (i + 1), kind: 'turret', side: side,
        x: Math.max(-12, Math.min(12, Math.sin(a) * 9)),
        z: baseZ + frontDir * Math.cos(a) * 9,
        hp: upgradeEffect('turretHp', levels.turretHp),
        maxHp: upgradeEffect('turretHp', levels.turretHp),
        atk: upgradeEffect('turretAtk', levels.turretAtk),
        interval: turretInterval(levels.turretAtk),
        range: CONFIG.turretRange,
        cool: 0.35 + i * 0.17, alive: true,
        targetX: 0, targetZ: baseZ + frontDir * 12
      });
    }
    return out;
  }

  function createGame(options) {
    options = options || {};
    var difficulty = DIFFICULTIES[options.difficulty] ? options.difficulty : 'beginner';
    var diff = DIFFICULTIES[difficulty];
    var upgrades = sanitizeUpgrades(options.upgrades);
    var ownBaseHp = upgradeEffect('baseHp', upgrades.baseHp);
    return {
      time: 0, over: false, result: null, resultReason: null,
      stage: options.stage === 'forest' ? 'forest' : 'city',
      difficulty: difficulty,
      upgrades: upgrades,
      energy: CONFIG.energyStart,
      enemyEnergy: diff.enemyEnergyStart != null ? diff.enemyEnergyStart : CONFIG.energyStart,
      level: 1, xp: 0, xpNext: CONFIG.xpNext,
      enemyLevel: diff.enemyLevel, enemyXp: 0,
      enemyXpNext: CONFIG.xpNext + (diff.enemyLevel - 1) * 50,
      player: { hp: CONFIG.playerHp, maxHp: CONFIG.playerHp, alive: true, respawnIn: 0, cool: 0, x: 0, z: 32,
        deathCause: null, lastHit: null },
      colliders: staticColliders(options.stage === 'forest' ? 'forest' : 'city'),
      base: { own: ownBaseHp, enemy: diff.enemyBaseHp },
      baseMax: { own: ownBaseHp, enemy: diff.enemyBaseHp },
      turrets: makeTurrets('own', upgrades).concat(makeTurrets('enemy', diff.turretLevels)),
      events: [],
      monsters: [],
      nextId: 1,
      kills: 0, summons: 0, enemySummons: 0,
      log: []
    };
  }

  // レベル補正は陣営ごと。自分のレベルアップで敵モンスターまで強くならない。
  function buff(state, side) {
    var lv = side === 'enemy' ? state.enemyLevel : state.level;
    return 1 + (lv - 1) * CONFIG.levelBuff;
  }

  function costOf(state, kind) {
    return CONFIG.cost[kind];
  }

  function damageOf(state, kind, side) {
    var d = MONSTER_STATS[kind].atk * buff(state, side);
    if (side === 'enemy') d *= difficultyOf(state).enemyAtkMult;
    return d;
  }

  function unlockedAt(state, kind) { return state.time >= CONFIG.unlockAt[kind]; }

  // 生存中のモンスター数（陣営ごと）。倒れたものは monsters から抜けるので、
  // この数がそのまま生存数。15体上限の判定に使う。
  function countMonsters(state, side) {
    var n = 0;
    state.monsters.forEach(function (m) { if (m.side === side) n++; });
    return n;
  }

  function canSummon(state, kind) {
    return !state.over && unlockedAt(state, kind) && state.energy >= costOf(state, kind) &&
      countMonsters(state, 'own') < CONFIG.maxMonstersPerSide;
  }

  // その陣営が今呼べるモンスターの種類。敵AIの選択（index.html）が使う。
  // 解放済み・コストを払える・上限未満のものだけを返す。
  function summonableKinds(state, side) {
    if (state.over) return [];
    var energy = side === 'enemy' ? state.enemyEnergy : state.energy;
    if (countMonsters(state, side) >= CONFIG.maxMonstersPerSide) return [];
    return ['slime', 'golem', 'wyvern'].filter(function (k) {
      return unlockedAt(state, k) && energy >= costOf(state, k);
    });
  }

  function summon(state, side, kind) {
    // 上限到達時は失敗。エネルギーは消費しない（両陣営共通）。
    if (countMonsters(state, side) >= CONFIG.maxMonstersPerSide) return null;
    if (side === 'own') {
      if (!canSummon(state, kind)) return null;
      state.energy -= costOf(state, kind);
      state.summons++;
    } else {
      if (state.time < CONFIG.unlockAt[kind] || state.enemyEnergy < costOf(state, kind)) return null;
      state.enemyEnergy -= costOf(state, kind);
      state.enemySummons++;
    }
    var s = MONSTER_STATS[kind];
    var hpMult = buff(state, side) * (side === 'enemy' ? difficultyOf(state).enemyHpMult : 1);
    var m = {
      id: state.nextId++, kind: kind, side: side,
      hp: Math.round(s.hp * hpMult), maxHp: Math.round(s.hp * hpMult),
      atk: damageOf(state, kind, side),
      x: side === 'own' ? (Math.random() * 6 - 3) : (Math.random() * 6 - 3),
      z: side === 'own' ? 30 : -30,
      cool: 0,
      // アグロ（45回目）：攻撃してきた相手。aggroId はモンスターの id、
      // aggroPlayer はプレイヤーの銃で撃たれたとき。aggroUntil は期限。
      aggroId: null, aggroPlayer: false, aggroTurretId: null, aggroUntil: 0, aggroSwitchAt: -99
    };
    state.monsters.push(m);
    return m;
  }

  // 経験値は倒した側の陣営に入る。side を省くと自軍。
  function gainXp(state, amount, side) {
    if (side === 'enemy') {
      state.enemyXp += amount;
      while (state.enemyXp >= state.enemyXpNext) {
        state.enemyXp -= state.enemyXpNext;
        state.enemyLevel++;
        state.enemyXpNext = CONFIG.xpNext + (state.enemyLevel - 1) * 50;
        state.log.push('敵もレベルアップ！ 敵Lv' + state.enemyLevel + '（攻撃・HP +10%）');
      }
      return;
    }
    state.xp += amount;
    while (state.xp >= state.xpNext) {
      state.xp -= state.xpNext;
      state.level++;
      state.xpNext = CONFIG.xpNext + (state.level - 1) * 50;
      state.log.push('レベルアップ！ Lv' + state.level + '（攻撃・HP +10%）');
    }
  }

  // モンスターが倒れたときの処理。killerSide が倒した側。
  function killMonster(state, monster, killerSide) {
    state.monsters = state.monsters.filter(function (m) { return m.id !== monster.id; });
    if (killerSide === 'own') {
      state.kills++;
      gainXp(state, CONFIG.xpPerKill[monster.kind]);
    } else if (killerSide === 'enemy') {
      gainXp(state, CONFIG.xpPerKill[monster.kind], 'enemy');
    }
  }

  // ---- アグロ（45回目） ----
  // 距離の取り方は tick と同じ（ワイバーンだけユークリッド、他はマンハッタン）。
  function distMetric(m, x, z) {
    return m.kind === 'wyvern'
      ? Math.sqrt((z - m.z) * (z - m.z) + (x - m.x) * (x - m.x))
      : Math.abs(z - m.z) + Math.abs(x - m.x);
  }
  function clearAggro(m) { m.aggroId = null; m.aggroPlayer = false; m.aggroTurretId = null; }
  function aggroAlive(state, m) {
    if (m.aggroPlayer) return state.player.alive;
    if (m.aggroId == null) return false;
    return state.monsters.some(function (o) { return o.id === m.aggroId; });
  }
  // victim が attacker（敵モンスター、または 'player'）から攻撃を受けたとき。
  // 基本は攻撃者をターゲットにして戦う状態へ遷移する。ただし：
  // - 既に射程内の敵と戦っている場合はそちらを優先し、切り替えない
  //   （目の前の相手を殴り続け、遠くの攻撃者に振り回されない）。
  // - 直近に切り替えたばかりの間は、現在の対象が生きている限り
  //   別の攻撃者へ切り替えない（複数から撃たれても振動しない）。
  // - プレイヤーの銃は遠距離（18m超）から撃たれても追いかけない。
  function aggroOnHit(state, victim, attacker) {
    if (victim.hp <= 0) return;
    var s = MONSTER_STATS[victim.kind];
    var engaged = null, engagedDist = 1e9;
    state.monsters.forEach(function (o) {
      if (o.side === victim.side) return;
      var d = distMetric(victim, o.x, o.z);
      if (d <= s.range && d < engagedDist) { engagedDist = d; engaged = o; }
    });
    if (engaged && (attacker === 'player' || engaged.id !== attacker.id)) {
      if (!victim.aggroPlayer && victim.aggroId === engaged.id) {
        victim.aggroUntil = state.time + AGGRO_TIME;
      }
      return;
    }
    var newId = attacker === 'player' ? 'player' : attacker.id;
    var curId = victim.aggroPlayer ? 'player' : victim.aggroId;
    if (curId === newId) { victim.aggroUntil = state.time + AGGRO_TIME; return; }
    if (attacker === 'player') {
      var pd = Math.sqrt((state.player.x - victim.x) * (state.player.x - victim.x) +
        (state.player.z - victim.z) * (state.player.z - victim.z));
      if (pd > AGGRO_PLAYER_DIST) return;
    }
    // 現在の対象が生きていて、直近に切り替えたばかり、または今も攻撃を
    // 続けている（最後の被弾から1.2秒以内）間は切り替えない。現在の
    // 攻撃者が攻撃をやめたら、期限切れを待たずに新しい攻撃者へ移れる。
    if (curId != null && aggroAlive(state, victim) &&
        (state.time - victim.aggroSwitchAt < AGGRO_SWITCH_CD ||
         state.time < victim.aggroUntil - (AGGRO_TIME - 1.2))) return;
    victim.aggroId = attacker === 'player' ? null : attacker.id;
    victim.aggroPlayer = attacker === 'player';
    victim.aggroTurretId = null;
    victim.aggroUntil = state.time + AGGRO_TIME;
    victim.aggroSwitchAt = state.time;
  }
  // 現在のアグロ対象。期限切れ・対象の死亡・大きく離れた場合は解除して
  // null を返し、元の目標（近い敵／本丸）へ戻る。
  function aggroTarget(state, m) {
    if (!m.aggroPlayer && m.aggroId == null) return null;
    if (state.time > m.aggroUntil) { clearAggro(m); return null; }
    if (m.aggroPlayer) {
      if (!state.player.alive) { clearAggro(m); return null; }
      var pd = Math.sqrt((state.player.x - m.x) * (state.player.x - m.x) +
        (state.player.z - m.z) * (state.player.z - m.z));
      if (pd > AGGRO_DROP_DIST) { clearAggro(m); return null; }
      return { x: state.player.x, z: state.player.z, monster: null, isPlayer: true };
    }
    var t = null;
    state.monsters.forEach(function (o) { if (o.id === m.aggroId) t = o; });
    if (!t) { clearAggro(m); return null; }
    var d = Math.sqrt((t.x - m.x) * (t.x - m.x) + (t.z - m.z) * (t.z - m.z));
    if (d > AGGRO_DROP_DIST) { clearAggro(m); return null; }
    return { x: t.x, z: t.z, monster: t, isPlayer: false };
  }

  // ---- 櫓防衛システム（47回目） ----
  function turretById(state, id) {
    var found = null;
    (state.turrets || []).forEach(function (t) { if (t.id === id) found = t; });
    return found;
  }
  function aggroOnTurretHit(state, victim, turret) {
    if (victim.hp <= 0 || !turret.alive) return;
    var s = MONSTER_STATS[victim.kind];
    var engaged = false;
    state.monsters.forEach(function (o) {
      if (o.side !== victim.side && distMetric(victim, o.x, o.z) <= s.range) engaged = true;
    });
    if (engaged) return; // 目の前の敵モンスターを優先
    if (victim.aggroTurretId === turret.id) {
      victim.aggroUntil = state.time + AGGRO_TIME;
      return;
    }
    var curAlive = victim.aggroPlayer ? state.player.alive :
      (victim.aggroId != null ? aggroAlive(state, victim) :
        (victim.aggroTurretId ? !!(turretById(state, victim.aggroTurretId) || {}).alive : false));
    if (curAlive && (state.time - victim.aggroSwitchAt < AGGRO_SWITCH_CD ||
        state.time < victim.aggroUntil - (AGGRO_TIME - 1.2))) return;
    victim.aggroId = null;
    victim.aggroPlayer = false;
    victim.aggroTurretId = turret.id;
    victim.aggroUntil = state.time + AGGRO_TIME;
    victim.aggroSwitchAt = state.time;
  }
  function aggroTurretTarget(state, m) {
    if (!m.aggroTurretId) return null;
    if (state.time > m.aggroUntil) { clearAggro(m); return null; }
    var t = turretById(state, m.aggroTurretId);
    if (!t || !t.alive) { clearAggro(m); return null; }
    var d = Math.sqrt((t.x - m.x) * (t.x - m.x) + (t.z - m.z) * (t.z - m.z));
    if (d > AGGRO_DROP_DIST) { clearAggro(m); return null; }
    return t;
  }
  function nearestTurret(state, m, maxDist) {
    var best = null, bd = 1e9;
    (state.turrets || []).forEach(function (t) {
      if (!t.alive || t.side === m.side) return;
      var d = distMetric(m, t.x, t.z);
      if (d < bd) { bd = d; best = t; }
    });
    return bd <= maxDist ? best : null;
  }
  function damageTurret(state, turret, dmg, attackerSide) {
    if (!turret || !turret.alive) return false;
    turret.hp -= dmg;
    if (turret.hp <= 0) {
      turret.hp = 0;
      turret.alive = false;
      state.events.push({ type: 'turretDestroyed', id: turret.id, side: turret.side, x: turret.x, z: turret.z });
      state.log.push((turret.side === 'enemy' ? '敵' : '自軍') + 'の防衛システムを破壊！');
      return true;
    }
    return false;
  }
  function tickTurrets(state, dt) {
    var dead = [];
    (state.turrets || []).forEach(function (t) {
      if (!t.alive) return;
      t.cool -= dt;
      var target = null, bd = 1e9;
      state.monsters.forEach(function (m) {
        if (m.side === t.side) return;
        var d = Math.sqrt((m.x - t.x) * (m.x - t.x) + (m.z - t.z) * (m.z - t.z));
        if (d <= t.range && d < bd) { bd = d; target = m; }
      });
      var targetPlayer = false;
      if (!target && t.side === 'enemy' && state.player.alive) {
        var pd = Math.sqrt((state.player.x - t.x) * (state.player.x - t.x) +
          (state.player.z - t.z) * (state.player.z - t.z));
        if (pd <= t.range) targetPlayer = true;
      }
      if (target) { t.targetX = target.x; t.targetZ = target.z; }
      else if (targetPlayer) { t.targetX = state.player.x; t.targetZ = state.player.z; }
      if (t.cool > 0 || (!target && !targetPlayer)) return;
      t.cool = t.interval;
      var tx = target ? target.x : state.player.x;
      var tz = target ? target.z : state.player.z;
      state.events.push({
        type: 'turretShot', id: t.id, side: t.side, x: t.x, z: t.z,
        tx: tx, tz: tz, targetId: target ? target.id : null, targetPlayer: targetPlayer
      });
      if (target) {
        target.hp -= t.atk;
        if (target.hp <= 0) dead.push({ m: target, killer: t.side });
        else aggroOnTurretHit(state, target, t);
      } else {
        hurtPlayer(state, t.atk, { label: '敵の防衛システム', x: t.x, z: t.z });
      }
    });
    dead.forEach(function (d) { killMonster(state, d.m, d.killer); });
  }

  // 召喚AIの選択。解放直前にエネルギーを使い切るとゴーレム／ワイバーンが
  // 出ないため、解放15秒前からは次のコスト分を貯める。解放後は強い順を優先しつつ、
  // たまに小さいモンスターも出す。index.htmlの敵AIとシミュレーションで共用する。
  function chooseSummonKind(state, side) {
    var kinds = summonableKinds(state, side);
    if (!kinds.length) return null;
    var energy = side === 'enemy' ? state.enemyEnergy : state.energy;
    var count = countMonsters(state, side);
    var nextKind = state.time < CONFIG.unlockAt.golem ? 'golem'
      : (state.time < CONFIG.unlockAt.wyvern ? 'wyvern' : null);
    if (nextKind) {
      var wait = CONFIG.unlockAt[nextKind] - state.time;
      if (wait <= 15 && energy < CONFIG.cost[nextKind] + CONFIG.cost.slime) return null;
    }
    if (state.time >= CONFIG.unlockAt.wyvern) {
      if (kinds.indexOf('wyvern') >= 0) return 'wyvern';
      // ワイバーン用に貯める。軍が薄いときだけゴーレム／スライムでつなぐ。
      if (count >= 1 && energy < CONFIG.cost.wyvern) return null;
      if (kinds.indexOf('golem') >= 0) return 'golem';
      return kinds[0];
    }
    if (state.time >= CONFIG.unlockAt.golem) {
      if (kinds.indexOf('golem') >= 0 && (energy >= 35 || count < 3 || Math.random() < 0.7)) return 'golem';
      if (count >= 3 && energy < CONFIG.cost.golem) return null;
      return kinds.indexOf('slime') >= 0 && energy >= 35 ? 'slime' : null;
    }
    return 'slime';
  }

  // 1フレーム分の進行。dt は秒。敵AIの召喚もここでやる。
  function tick(state, dt) {
    if (state.over) return;
    state.time += dt;
    state.energy = Math.min(CONFIG.energyMax, state.energy + CONFIG.energyRegen * dt);
    state.enemyEnergy = Math.min(CONFIG.energyMax, state.enemyEnergy + difficultyOf(state).enemyEnergyRegen * dt);
    if (state.player.cool > 0) state.player.cool -= dt;

    // プレイヤーのリスポーン
    if (!state.player.alive) {
      state.player.respawnIn -= dt;
      if (state.player.respawnIn <= 0) {
        state.player.alive = true;
        state.player.hp = CONFIG.playerHp;
        state.player.deathCause = null;
        state.player.lastHit = null;
        state.log.push('リスポーンしたよ（自軍本丸近く）');
      }
    }

    // 敵AIの召喚はここではやらない。index.html が1〜2.5秒ごとに
    // summonableKinds からランダムに1種類選んで呼ぶ（選択は描画側の仕事）。
    // 毎ティック最強を買う方式だと、無料設定と合わさってモンスターが
    // 増えすぎて重くなるため。

    // 櫓防衛システムの自動射撃（47回目）
    tickTurrets(state, dt);
    if (state.over) return;

    // モンスターの移動と攻撃
    var dead = [];
    var collidersBySide = { own: collidersFor(state, 'own'), enemy: collidersFor(state, 'enemy') };
    state.monsters.forEach(function (m) {
      m.cool -= dt;
      var targetZ = m.side === 'own' ? -38 : 38; // 敵の本丸へ進む
      var dir = targetZ > m.z ? 1 : -1;
      var s = MONSTER_STATS[m.kind];
      // 目の前に敵モンスターがいたら止まって殴る。距離はスライム・
      // ゴーレムがマンハッタン、ワイバーンだけユークリッド（44回目。
      // 斜めの相手にも射程どおりに届くように）。
      var foe = null, best = 1e9;
      state.monsters.forEach(function (o) {
        if (o.side === m.side) return;
        var d = m.kind === 'wyvern'
          ? Math.sqrt((o.z - m.z) * (o.z - m.z) + (o.x - m.x) * (o.x - m.x))
          : Math.abs(o.z - m.z) + Math.abs(o.x - m.x);
        if (d < best) { best = d; foe = o; }
      });
      var aggro = aggroTarget(state, m);
      if (foe && best <= s.range) {
        // アグロ対象と射程内で戦っている間は期限を更新し続ける
        if (aggro && !aggro.isPlayer && foe.id === m.aggroId) {
          m.aggroUntil = state.time + AGGRO_TIME;
        }
        if (m.cool <= 0) {
          foe.hp -= m.atk;
          m.cool = 1;
          aggroOnHit(state, foe, m); // 攻撃を受けた側は攻撃者と戦う状態へ（45回目）
          if (foe.hp <= 0) dead.push({ m: foe, killer: m.side });
        }
        // ワイバーンは相手が前にいて近づきすぎたら後退して間合いを
        // 保つ（44回目）。相手が体の下に入ると炎が当たって見えないため。
        // 後ろの相手からは逃げない（振り向いて吐く。index.html が向きを
        // 合わせる）。自軍本丸の手前（|z|<=33）までしか下がらない。
        if (m.kind === 'wyvern' && best < s.minRange && (foe.z - m.z) * dir > 0) {
          m.z -= dir * s.backSpeed * dt;
          if (m.z > 33) m.z = 33;
          if (m.z < -33) m.z = -33;
        }
      } else if (aggroTurretTarget(state, m) || nearestTurret(state, m, CONFIG.turretDetectRange)) {
        // 防衛システム（47回目）：撃たれたらその防衛システムと戦い、
        // 櫓の近くで進路にある防衛システムも壊してから本丸へ進む。
        var turret = aggroTurretTarget(state, m) || nearestTurret(state, m, CONFIG.turretDetectRange);
        var tdx = turret.x - m.x, tdz = turret.z - m.z;
        var tdE = Math.sqrt(tdx * tdx + tdz * tdz);
        // 防衛システムへの攻撃判定はユークリッド距離（49回目）。当たり判定で
        // 中心間距離が最小でも斜め方向だとマンハッタン距離が射程を超え、
        // 壁に張り付いたまま攻撃できない状態になるため。
        if (tdE <= s.range) {
          if (m.aggroTurretId === turret.id) m.aggroUntil = state.time + AGGRO_TIME;
          if (m.cool <= 0) {
            m.cool = 1;
            damageTurret(state, turret, m.atk * 2, m.side); // 建造物へは2倍
          }
          if (m.kind === 'wyvern' && tdE < s.minRange && tdE > 0.001) {
            m.x -= tdx / tdE * s.backSpeed * dt;
            m.z -= tdz / tdE * s.backSpeed * dt;
            if (m.x > 14) m.x = 14;
            if (m.x < -14) m.x = -14;
            if (m.z > 33) m.z = 33;
            if (m.z < -33) m.z = -33;
          }
        } else if (tdE > 0.001) {
          var tstep = s.speed * dt;
          if (m.kind === 'wyvern') tstep = Math.min(tstep, Math.max(0, tdE - s.range));
          m.x += tdx / tdE * tstep;
          m.z += tdz / tdE * tstep;
          if (m.x > 14) m.x = 14;
          if (m.x < -14) m.x = -14;
        }
      } else if (aggro) {
        // アグロ中（45回目）：本丸へ進むのをやめ、攻撃者へ向かって戦う。
        // 射程内の敵モンスターがいる場合は上の分岐が優先されるので、
        // ここに来るのは「攻撃者が射程外」か「相手がプレイヤー」のとき。
        var adx = aggro.x - m.x, adz = aggro.z - m.z;
        var adE = Math.sqrt(adx * adx + adz * adz);
        if (distMetric(m, aggro.x, aggro.z) <= s.range) {
          m.aggroUntil = state.time + AGGRO_TIME; // 戦っている間は期限を更新
          // プレイヤーが射程内なら殴る／炎を吐く（ダメージは通常攻撃と同じ）
          if (aggro.isPlayer && m.cool <= 0) {
            m.cool = 1;
            hurtPlayer(state, m.atk, {
              label: '敵' + ({ slime: 'スライム', golem: 'ゴーレム', wyvern: 'ワイバーン' })[m.kind],
              x: m.x, z: m.z
            });
          }
          // ワイバーンはプレイヤーに近づかれたら離れる方向へ後退して間合いを保つ
          if (m.kind === 'wyvern' && adE < s.minRange && adE > 0.001) {
            m.x -= adx / adE * s.backSpeed * dt;
            m.z -= adz / adE * s.backSpeed * dt;
            if (m.x > 14) m.x = 14;
            if (m.x < -14) m.x = -14;
            if (m.z > 33) m.z = 33;
            if (m.z < -33) m.z = -33;
          }
        } else if (adE > 0.001) {
          var step = s.speed * dt;
          // ワイバーンは射程の縁で止まる（近づきすぎて体の下に入れない）
          if (m.kind === 'wyvern') step = Math.min(step, Math.max(0, adE - s.range));
          m.x += adx / adE * step;
          m.z += adz / adE * step;
          if (m.x > 14) m.x = 14;
          if (m.x < -14) m.x = -14;
        }
      } else if (baseGapOf(m.x, m.z, m.side === 'own' ? 'enemy' : 'own') <= s.baseGap) {
        // 櫓の壁の外側に着いたら櫓を殴る（49回目。従来は中心から射程まで
        // 進んでいたため石垣の中に入り込んで見えなくなっていた）
        if (m.cool <= 0) {
          if (m.side === 'own') state.base.enemy -= m.atk; else state.base.own -= m.atk;
          m.cool = 1;
        }
      } else {
        // 櫓の前面へ進む。横にずれている場合は前面の範囲へ寄せながら進み、
        // 櫓の横を通り過ぎてしまわないようにする。
        var frontX = Math.max(-4.5, Math.min(4.5, m.x));
        var frontZ = targetZ - dir * BASE_HALF_D;
        var bdx = frontX - m.x, bdz = frontZ - m.z;
        var bdE = Math.sqrt(bdx * bdx + bdz * bdz);
        if (bdE > 0.001) {
          var bstep = Math.min(s.speed * dt, bdE);
          m.x += bdx / bdE * bstep;
          m.z += bdz / bdE * bstep;
        }
      }
      // 建物・防衛システムの当たり判定（49回目）：中に入り込まず、
      // 壁に沿って滑って回り込めるよう押し出す。
      resolveCollisions(m, s.bodyRadius, collidersBySide[m.side]);
    });
    dead.forEach(function (d) { killMonster(state, d.m, d.killer); });

    // 勝敗判定。櫓破壊が最優先。時間切れは残り耐久の割合が多い方が勝ち。
    // 割合が同じ場合はクリア扱いにせず敗北（YOU LOSE）にする。
    if (state.base.enemy <= 0) {
      state.base.enemy = 0; state.over = true; state.result = 'win'; state.resultReason = 'baseDestroyed';
    } else if (state.base.own <= 0) {
      state.base.own = 0; state.over = true; state.result = 'lose'; state.resultReason = 'baseDestroyed';
    } else if (state.time >= CONFIG.duration) {
      state.over = true;
      state.resultReason = 'timeout';
      state.result = (state.base.own / state.baseMax.own) > (state.base.enemy / state.baseMax.enemy)
        ? 'win' : 'lose';
    }
  }

  function setPlayerPos(state, x, z) { state.player.x = x; state.player.z = z; }

  // プレイヤーの銃撃。target は {type:'monster', id} か {type:'base'}。
  // 射程45以内でないと当たらない（自陣から本丸は撃てない）。
  function shoot(state, target) {
    if (state.over || !state.player.alive || state.player.cool > 0) return false;
    var tx, tz;
    var m = null;
    var turret = null;
    if (target.type === 'base') { tx = 0; tz = -38; }
    else if (target.type === 'turret') {
      turret = turretById(state, target.id);
      if (!turret || !turret.alive || turret.side !== 'enemy') return false;
      tx = turret.x; tz = turret.z;
    } else {
      state.monsters.forEach(function (o) { if (o.id === target.id) m = o; });
      if (!m || m.side !== 'enemy') return false;
      tx = m.x; tz = m.z;
    }
    var dx = tx - state.player.x, dz = tz - state.player.z;
    if (Math.sqrt(dx * dx + dz * dz) > CONFIG.gunRange) return false;
    state.player.cool = CONFIG.gunCooldown;
    if (target.type === 'base') {
      // 本丸は硬い：銃のダメージは1/4。モンスターが本丸壊しの主役。
      state.base.enemy -= CONFIG.gunDamage * 0.25 * buff(state);
    } else if (target.type === 'turret') {
      damageTurret(state, turret, CONFIG.gunDamage * buff(state), 'own');
    } else {
      m.hp -= CONFIG.gunDamage * buff(state);
      if (m.hp <= 0) killMonster(state, m, 'own');
      else aggroOnHit(state, m, 'player'); // 撃たれたらプレイヤーと戦う状態へ（45回目）
    }
    if (state.base.enemy <= 0 && !state.over) { state.base.enemy = 0; state.over = true; state.result = 'win'; state.resultReason = 'baseDestroyed'; }
    return true;
  }

  // 敵AIの銃撃（敵AIもプレイヤーと同じように撃ってくる）。一定間隔で呼ぶ想定。
  // shooterX は射手の現在位置（被弾方向表示用、省略可）。
  function enemyShoot(state, shooterX) {
    if (state.over) return 0;
    var dmg = difficultyOf(state).enemyShooterDamage;
    if (state.player.alive) {
      hurtPlayer(state, dmg, { label: '敵射手', x: shooterX || 0, z: -30 });
    } else {
      state.base.own -= dmg;
    }
    if (state.base.own <= 0 && !state.over) { state.base.own = 0; state.over = true; state.result = 'lose'; state.resultReason = 'baseDestroyed'; }
    return dmg;
  }

  // プレイヤーへのダメージ。source は {label, x, z}（死因・被弾方向表示用、49回目）。
  // 最後にダメージを与えた相手を記録し、倒れたら deathCause に残す。
  function hurtPlayer(state, dmg, source) {
    if (!state.player.alive || state.over) return;
    if (source && source.label) {
      state.player.lastHit = { label: source.label, x: source.x, z: source.z, at: state.time };
    }
    state.player.hp -= dmg;
    if (state.player.hp <= 0) {
      state.player.alive = false;
      state.player.respawnIn = CONFIG.respawnDelay;
      state.player.deathCause = source && source.label ? source.label : null;
      state.log.push((state.player.deathCause ? state.player.deathCause + 'にやられた！ ' : 'やられた！ ') +
        '5秒後にリスポーン');
    }
  }

  function timeLeft(state) { return Math.max(0, CONFIG.duration - state.time); }

  return {
    CONFIG: CONFIG, MONSTER_STATS: MONSTER_STATS,
    UPGRADE_KEYS: UPGRADE_KEYS, UPGRADE_INFO: UPGRADE_INFO, DIFFICULTIES: DIFFICULTIES,
    defaultProfile: defaultProfile, sanitizeProfile: sanitizeProfile,
    sanitizeUpgrades: sanitizeUpgrades, upgradeCost: upgradeCost,
    upgradeEffect: upgradeEffect, turretInterval: turretInterval,
    canUpgrade: canUpgrade, applyUpgrade: applyUpgrade, resultCoins: resultCoins,
    turretById: turretById, nearestTurret: nearestTurret,
    aggroTurretTarget: aggroTurretTarget, chooseSummonKind: chooseSummonKind,
    AGGRO_TIME: AGGRO_TIME, AGGRO_SWITCH_CD: AGGRO_SWITCH_CD,
    AGGRO_DROP_DIST: AGGRO_DROP_DIST, AGGRO_PLAYER_DIST: AGGRO_PLAYER_DIST,
    createGame: createGame, tick: tick, summon: summon, canSummon: canSummon,
    costOf: costOf, damageOf: damageOf, unlockedAt: unlockedAt,
    countMonsters: countMonsters, summonableKinds: summonableKinds,
    shoot: shoot, setPlayerPos: setPlayerPos, enemyShoot: enemyShoot, hurtPlayer: hurtPlayer,
    stageLayout: stageLayout, staticColliders: staticColliders, collidersFor: collidersFor,
    resolveCollisions: resolveCollisions, baseGapOf: baseGapOf,
    BASE_HALF_W: BASE_HALF_W, BASE_HALF_D: BASE_HALF_D, BASE_Z: BASE_Z,
    TURRET_RADIUS: TURRET_RADIUS, PLAYER_RADIUS: PLAYER_RADIUS,
    gainXp: gainXp, timeLeft: timeLeft, buff: buff
  };
});
