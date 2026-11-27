/* ロボ相撲バトル 共通の仕組み(物理・パーツ・CPU)。ブラウザとサーバーの両方で同じものを使う */
'use strict';
/* ロボット相撲ラボの物理をそのまま使う。元は 0.1秒=1ステップ → ゲームでは 1/60秒=1ステップに直してなめらかにした */
const HZ = 60, DT = 1 / HZ;
const sec = (s) => Math.round(s * HZ);
const SIM = {
  R: 50, EDGE: 5, HALF: 6, COL: 6.6, VMAX: 25, TRACK: 14, GRIP: 1.0,
  LIFT_T: sec(1), LIFT_GRIP: 0.2, LIFT_SPEED: 0.5, LIFT_COOL: sec(2),
  DEPLOY_T: sec(0.5), WING_SPEED: 1.0, WING_TURN: 0.85,
  LOCK_T: sec(5), LOCK_MOVE: 3, ROUND_T: sec(30), PUSHOUT_T: sec(1),
  // ここから下はゲームで足したパーツ・技の数字
  KB_DECAY: 0.88, SHOT_SPEED: 75, SHOT_R: 1.8, SHOT_KB: 1.3, OIL_R: 7, OIL_GRIP: 0.35,
  BOOST_SPD: 1.6, BOOST_POW: 1.25, BARRIER_DEF: 0.3, FUMBARI: 0.65, WARP_D: 16,
};
/* 形:大きさ・重さ・最高速度は同じ。押す力と弱点だけがちがう(ロボット相撲ラボと同じ数字) */
const SHAPES = {
  square: { name: '四角', atk: 1.0, frontAtk: 1.0, def: { front: 1.0, side: 1.2, back: 1.4 }, turn: 1.0,
    desc: 'くせがない形。横から押されると相手の力が1.2倍、うしろからは1.4倍になる。' },
  wedge: { name: 'くさび', atk: 1.0, frontAtk: 1.0, def: { front: 1.0, side: 1.5, back: 1.6 }, turn: 0.6, blade: true,
    desc: '前にブレード。正面から勢いよく(全速の半分以上で)当たると相手をすくい上げ、1秒タイヤを空回りさせる。横・うしろに弱く、回るのがおそい。' },
  circle: { name: '丸', atk: 0.85, frontAtk: 0.85, def: { front: 0.85, side: 0.85, back: 0.85 }, turn: 1.1,
    desc: '押す力は0.85倍。でも丸い体で受け流すので、どこから押されても相手の力が0.85倍。小回りがきく。' },
};
const DRIVES = {
  balance: { name: 'バランス', speed: 1.0, power: 1.0, desc: '速さも押す力もふつう。' },
  speed: { name: 'スピード', speed: 1.2, power: 0.85, desc: '速さ1.2倍(回るのも速い)。でも押す力は0.85倍。' },
  power: { name: 'パワー', speed: 0.8, power: 1.4, desc: '押す力1.4倍。でも速さは0.8倍(回るのもおそい)。' },
};
/* パーツ:kind 'pass' = いつも効く / 'act' = ボタンで使う技。lv はレベルごとのコスト */
const BUDGET = 12, MAX_ACT = 3;
const PARTS = [
  { id: 'power', name: 'パワーアップ', icon: '💪', kind: 'pass', lv: [2, 4, 6], desc: '押す力が 1.15 / 1.3 / 1.45 倍。' },
  { id: 'speed', name: 'スピードアップ', icon: '👟', kind: 'pass', lv: [2, 4, 6], desc: '速さが 1.1 / 1.2 / 1.3 倍(回るのも速くなる)。' },
  { id: 'armor', name: '装甲', icon: '🧱', kind: 'pass', lv: [2, 4], desc: '押されたときの相手の力が 0.88 / 0.76 倍。' },
  { id: 'turn', name: '回転モーター', icon: '🔄', kind: 'pass', lv: [1], desc: '回る速さが 1.35 倍。' },
  { id: 'blade', name: 'ブレード', icon: '🗡️', kind: 'pass', lv: [3], desc: 'どの形でも、正面から勢いよく当たると相手をすくい上げる。' },
  { id: 'fumbari', name: 'ふんばり', icon: '🦶', kind: 'pass', lv: [2], desc: '土俵ぎわでは、押されたときの相手の力が 0.65 倍。' },
  { id: 'cannon', name: 'キャノン', icon: '💥', kind: 'act', lv: [3], desc: '前に弾を撃つ。当たった相手を大きくはじき飛ばす。2.5秒ごとに撃てる。' },
  { id: 'warp', name: 'ワープ', icon: '✨', kind: 'act', lv: [4], desc: '相手のうしろへ瞬間移動して、相手のほうを向く。6秒ごとに使える。' },
  { id: 'stealth', name: 'ステルス', icon: '👻', kind: 'act', lv: [2], desc: '3秒間すがたが消える。CPUはあなたを見失う。12秒ごとに使える。' },
  { id: 'boost', name: 'ブースト', icon: '🚀', kind: 'act', lv: [2], desc: '1秒間、速さ1.6倍・押す力1.25倍。4秒ごとに使える。' },
  { id: 'wings', name: 'つばさ', icon: '🪶', kind: 'act', lv: [2], desc: '6秒間つばさを開く。横から押されても正面と同じ強さ・すくい上げされない。開くとき0.5秒止まる。12秒ごとに使える。' },
  { id: 'barrier', name: 'バリア', icon: '💠', kind: 'act', lv: [3], desc: '2秒間、押されても相手の力0.3倍。弾もすくい上げもきかない。10秒ごとに使える。' },
  { id: 'oil', name: 'オイル', icon: '🛢️', kind: 'act', lv: [2], desc: 'うしろに油をまく。上に乗ったロボはタイヤがすべる(6秒)。5秒ごとに使える。' },
];
const PART_BY = {}; PARTS.forEach((p) => { PART_BY[p.id] = p; });
/* 技は回数制限なし。使ったときからクールタイム(cd)が始まり、0になるとまた使える。dur は効いている時間 */
const SKILL_RULE = {
  cannon: { cd: sec(2.5) }, warp: { cd: sec(6) }, stealth: { cd: sec(12), dur: sec(3) }, boost: { cd: sec(4), dur: sec(1) },
  wings: { cd: sec(12), dur: sec(6) }, barrier: { cd: sec(10), dur: sec(2) }, oil: { cd: sec(5) },
};
const TACTICS = {
  find: { rush: 'まっすぐ突撃', flank: '回りこんで横から', wait: '待ちかまえる' },
  edge: { safe: '早めにもどる', brave: 'ぎりぎりまでねばる' },
  wing: { start: '使えるたびに開く', pushed: '押されたら開く' },
};
/* CPUロボ(勝ち抜きの順番)。skill が高いほど反応が速く、ねらいが正確。CPUもコスト12までのパーツを使う */
const CPUS = [
  { id: 'koron', name: 'コロン', color: '#5BD08A', shape: 'circle', drive: 'speed', find: 'wait', edge: 'safe', wing: 'pushed', skill: 0.2, maxSp: 60, stars: 1,
    parts: { armor: 1 }, desc: 'まん中でのんびり待ちかまえるタイプ。まずはこの子から。' },
  { id: 'kagemaru', name: 'カゲマル', color: '#B9A6FF', shape: 'circle', drive: 'speed', find: 'flank', edge: 'safe', wing: 'pushed', skill: 0.7, stars: 2,
    parts: { speed: 2, turn: 1, stealth: 1, warp: 1 }, desc: '消えたり、うしろにワープしたりする忍者ロボ。押す力は弱い。' },
  { id: 'goro', name: 'ゴロー', color: '#3DB8FF', shape: 'square', drive: 'balance', find: 'rush', edge: 'brave', wing: 'pushed', skill: 0.6, stars: 3,
    parts: { power: 2, cannon: 1, boost: 1 }, desc: 'キャノンを撃ちながら、ブーストで突っこんでくる。弾は横によけよう。' },
  { id: 'dossy', name: 'ドッシー', color: '#FFC93C', shape: 'square', drive: 'power', find: 'rush', edge: 'brave', wing: 'pushed', skill: 0.55, stars: 3,
    parts: { power: 1, speed: 2, armor: 1, barrier: 1 }, desc: 'パワー型なのにスピードアップで速い。かたくて、あぶないとバリアを張る。' },
  { id: 'tsubaki', name: 'ツバキ', color: '#FF8FB8', shape: 'wedge', drive: 'speed', find: 'rush', edge: 'safe', wing: 'pushed', skill: 0.55, stars: 4,
    parts: { boost: 1, oil: 1 }, desc: '速いくさび。ブーストで突っこんですくい上げる。うしろに油をまく。' },
  { id: 'yokozuna', name: 'ヨコヅナ', color: '#FF5A5A', shape: 'wedge', drive: 'power', find: 'rush', edge: 'brave', wing: 'start', skill: 0.95, stars: 5,
    parts: { power: 3, turn: 1, boost: 1, wings: 1 }, desc: '最後の強敵。パワー最大のくさびで、つばさを開いてはブーストで当たり直してくる。' },
];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const normAng = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a <= -Math.PI) a += 2 * Math.PI; return a; };
const angDiff = (a, b) => normAng(a - b);

function partsCost(p) { let c = 0; for (const pt of PARTS) { const l = (p && p[pt.id]) | 0; if (l > 0) c += pt.lv[Math.min(l, pt.lv.length) - 1]; } return c; }
function activeList(p) { return PARTS.filter((pt) => pt.kind === 'act' && p && p[pt.id] > 0).map((pt) => pt.id).slice(0, MAX_ACT); }
/* 読みこんだパーツを、コスト上限・技の数の上限におさめる */
function sanitizeParts(p) {
  const out = {}; let cost = 0, act = 0;
  for (const pt of PARTS) {
    const l = Math.max(0, Math.min(pt.lv.length, (p && p[pt.id]) | 0)); if (!l) continue;
    const c = pt.lv[l - 1]; if (cost + c > BUDGET) continue;
    if (pt.kind === 'act') { if (act >= MAX_ACT) continue; act++; }
    out[pt.id] = l; cost += c;
  }
  return out;
}
function modsOf(spec) {
  const P = spec.parts || {};
  return {
    pow: [1, 1.15, 1.3, 1.45][P.power | 0] || 1, spd: [1, 1.1, 1.2, 1.3][P.speed | 0] || 1, def: [1, 0.88, 0.76][P.armor | 0] || 1,
    turn: P.turn ? 1.35 : 1, blade: !!P.blade || !!(SHAPES[spec.shape] && SHAPES[spec.shape].blade), fumbari: !!P.fumbari,
  };
}
function makeBot(spec, x, y, th) {
  const b = {
    x, y, th, name: spec.name, color: spec.color, shape: SHAPES[spec.shape] ? spec.shape : 'square', drive: DRIVES[spec.drive] ? spec.drive : 'balance',
    L: 0, R: 0, out: false, outTick: null, press: 0, pushF: 0, pushTotal: 0, contactTick: -1e9, spdMul: 1,
    liftT: 0, lastLift: -1e9, wings: false, wingT: 0, deployT: 0, cl: 'black', cr: 'black', start: { x, y, th },
    stealthT: 0, boostT: 0, barrierT: 0, kx: 0, ky: 0, cd: {},
  };
  b.mods = modsOf(spec);
  b.skills = activeList(spec.parts);
  b.hasParts = Object.assign({}, spec.parts || {});
  for (const id of b.skills) b.cd[id] = 0;
  return b;
}
/* つばさを開く:0.5秒止まってから6秒開く。開いている間は横から押されても正面と同じ強さで耐え、すくい上げられない。回るのは0.85倍 */
function deploy(b) {
  if (b.wings || b.deployT > 0 || b.out) return false;
  b.deployT = SIM.DEPLOY_T; b.L = b.R = 0;
  return true;
}
function canUse(b, id) {
  return !!id && b.skills.includes(id) && !b.out && !(b.cd[id] > 0) && b.deployT === 0 &&
    !(id === 'wings' && b.wings) && !(id === 'stealth' && b.stealthT > 0) && !(id === 'barrier' && b.barrierT > 0) && !(id === 'boost' && b.boostT > 0);
}
/* 技を使う。できたら true */
function useSkill(ar, b, id) {
  if (!canUse(b, id)) return false;
  const i = ar.bots.indexOf(b), op = ar.bots[1 - i], rule = SKILL_RULE[id], ev = ar.pending;
  if (id === 'warp' && (!op || op.out)) return false;
  b.cd[id] = rule.cd;
  const c = Math.cos(b.th), s = Math.sin(b.th);
  if (id === 'cannon') {
    const mx = b.x + c * (SIM.HALF + 2), my = b.y + s * (SIM.HALF + 2);
    ar.shots.push({ x: mx, y: my, vx: c * SIM.SHOT_SPEED, vy: s * SIM.SHOT_SPEED, owner: i, life: sec(1.1), color: b.color });
    ev.push({ k: 'fire', i, x: mx, y: my });
  } else if (id === 'warp') {
    const from = { x: b.x, y: b.y }, lim = SIM.R - 9, base = op.th + Math.PI; // 相手のうしろ
    let best = null;
    for (const off of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 2.6, -2.6]) {
      const px = op.x + Math.cos(base + off) * SIM.WARP_D, py = op.y + Math.sin(base + off) * SIM.WARP_D;
      if (Math.hypot(px, py) <= lim) { best = [px, py]; break; }
    }
    if (!best) { const a = Math.atan2(-op.y, -op.x); best = [op.x + Math.cos(a) * SIM.WARP_D, op.y + Math.sin(a) * SIM.WARP_D]; }
    b.x = best[0]; b.y = best[1]; b.th = Math.atan2(op.y - b.y, op.x - b.x); b.kx = b.ky = 0;
    ev.push({ k: 'warp', i, from, to: { x: b.x, y: b.y } });
  } else if (id === 'stealth') { b.stealthT = rule.dur; ev.push({ k: 'stealth', i }); }
  else if (id === 'boost') { b.boostT = rule.dur; ev.push({ k: 'boost', i }); }
  else if (id === 'wings') { deploy(b); }
  else if (id === 'barrier') { b.barrierT = rule.dur; ev.push({ k: 'barrier', i }); }
  else if (id === 'oil') { ar.oils.push({ x: b.x - c * 11, y: b.y - s * 11, r: SIM.OIL_R, life: sec(6), max: sec(6) }); ev.push({ k: 'oil', i }); }
  return true;
}

class Arena {
  constructor() { this.bots = []; this.tick = 0; this.touching = false; this.lock = null; this.resets = 0; this.events = []; this.pending = []; this.shots = []; this.oils = []; }
  add(b) { this.bots.push(b); this.sense(b); return b; }
  sense(b) { // 色センサー(土俵ぎわの白線が見えているか)。表示用
    const c = Math.cos(b.th), s = Math.sin(b.th), lx = s, ly = -c, h = SIM.HALF;
    const fx = b.x + c * (h - 1), fy = b.y + s * (h - 1);
    const at = (x, y) => (Math.hypot(x, y) >= SIM.R - SIM.EDGE ? 'white' : 'black');
    b.cl = at(fx + lx * (h - 1.5), fy + ly * (h - 1.5)); b.cr = at(fx - lx * (h - 1.5), fy - ly * (h - 1.5));
  }
  onOil(b) { return this.oils.some((o) => Math.hypot(b.x - o.x, b.y - o.y) < o.r); }
  step() {
    const bots = this.bots, ev = this.events = this.pending;
    this.pending = [];
    for (const b of bots) {
      if (b.stealthT > 0) b.stealthT--; if (b.boostT > 0) b.boostT--; if (b.barrierT > 0) b.barrierT--;
      if (b.wingT > 0 && --b.wingT === 0) b.wings = false; // つばさを閉じる
      for (const k in b.cd) if (b.cd[k] > 0) b.cd[k]--;
    }
    this.oils = this.oils.filter((o) => --o.life > 0);
    const moves = bots.map((b, i) => {
      b.spdMul = DRIVES[b.drive].speed * b.mods.spd * (b.boostT > 0 ? SIM.BOOST_SPD : 1) * (b.wings ? SIM.WING_SPEED : 1);
      if (b.out) return { dx: 0, dy: 0 };
      if (b.deployT > 0) { // つばさを開いている間は止まる
        b.deployT--; if (b.deployT === 0) { b.wings = true; b.wingT = SKILL_RULE.wings.dur; ev.push({ k: 'wing', i }); }
        return { dx: 0, dy: 0 };
      }
      let grip = b.liftT > 0 ? SIM.LIFT_GRIP : 1; // 浮かされている間はタイヤが空回り
      if (this.onOil(b)) grip = Math.min(grip, SIM.OIL_GRIP); // 油の上ではすべる
      const vL = clamp(b.L, -100, 100) / 100 * SIM.VMAX * grip * b.spdMul, vR = clamp(b.R, -100, 100) / 100 * SIM.VMAX * grip * b.spdMul;
      const v = (vL + vR) / 2, w = (vL - vR) / SIM.TRACK * SHAPES[b.shape].turn * b.mods.turn * (b.wings ? SIM.WING_TURN : 1);
      const thm = b.th + w * DT / 2;
      b.th = normAng(b.th + w * DT);
      return { dx: Math.cos(thm) * v * DT, dy: Math.sin(thm) * v * DT };
    });
    bots.forEach((b, i) => { b.x += moves[i].dx; b.y += moves[i].dy; b.press = 0; b.pushF = 0; });
    for (const b of bots) if (b.liftT > 0) b.liftT--;
    const was = this.touching;
    this.touching = false;
    if (bots.length === 2 && !bots[0].out && !bots[1].out) {
      const [A, B] = bots;
      let nx = B.x - A.x, ny = B.y - A.y, d = Math.hypot(nx, ny);
      const minD = SIM.COL * 2;
      if (d < minD + 0.3) {
        if (d < 1e-6) { nx = 1; ny = 0; d = 1e-6; }
        nx /= d; ny /= d;
        const fA = Math.max(0, moves[0].dx * nx + moves[0].dy * ny);
        const fB = Math.max(0, -(moves[1].dx * nx + moves[1].dy * ny));
        const locOf = (def, att) => { // どこに当たったか(押される側から見た向き)
          const a = Math.abs(angDiff(Math.atan2(att.y - def.y, att.x - def.x), def.th));
          return a < Math.PI / 4 ? 'front' : a > Math.PI * 3 / 4 ? 'back' : 'side';
        };
        const locB = locOf(B, A), locA = locOf(A, B);
        const sA = SHAPES[A.shape], sB = SHAPES[B.shape];
        const frontA = locA === 'front', frontB = locB === 'front';
        const defOf = (X, sX, loc) => sX.def[loc === 'side' && X.wings ? 'front' : loc];
        // パーツによる「受ける力」(装甲・ふんばり・バリア)
        const recv = (X) => X.mods.def * (X.mods.fumbari && Math.hypot(X.x, X.y) > SIM.R - 12 ? SIM.FUMBARI : 1) * (X.barrierT > 0 ? SIM.BARRIER_DEF : 1);
        const powOf = (X) => DRIVES[X.drive].power * X.mods.pow * (X.boostT > 0 ? SIM.BOOST_POW : 1);
        // 押す力は「型」の力で決まる(速さのちがいは押す力に入れない)
        const eA = fA / A.spdMul * powOf(A) * (frontA ? sA.frontAtk : sA.atk) * defOf(B, sB, locB) * recv(B);
        const eB = fB / B.spdMul * powOf(B) * (frontB ? sB.frontAtk : sB.atk) * defOf(A, sA, locA) * recv(A);
        const o = minD - d;
        if (o > 0) {
          const s = eA + eB, shareB = s > 1e-9 ? eA / s : 0.5;
          const bAlong = moves[1].dx * nx + moves[1].dy * ny;
          B.x += nx * o * shareB; B.y += ny * o * shareB;
          A.x -= nx * o * (1 - shareB); A.y -= ny * o * (1 - shareB);
          // バンパーどうしの摩擦:くっついている間は横方向にいっしょに動く
          const tx = -ny, ty = nx;
          const tA = moves[0].dx * tx + moves[0].dy * ty, tB = moves[1].dx * tx + moves[1].dy * ty;
          const tAvg = (tA + tB) / 2, k = SIM.GRIP;
          A.x += tx * (tAvg - tA) * k; A.y += ty * (tAvg - tA) * k;
          B.x += tx * (tAvg - tB) * k; B.y += ty * (tAvg - tB) * k;
          const pairMove = bAlong + o * shareB;
          const slow = -0.2 * pairMove; // 押し合っている間は、2台いっしょに少しゆっくり
          A.x += nx * slow; A.y += ny * slow; B.x += nx * slow; B.y += ny * slow;
        }
        const stepLen = SIM.VMAX * DT;
        const p = Math.min(100, Math.round(10 + 45 * (eA + eB) / stepLen));
        if (frontA) A.press = p;
        if (frontB) B.press = p;
        A.pushF = eA / stepLen; B.pushF = eB / stepLen;
        A.pushTotal += 100 * eA / stepLen * DT / 0.1; B.pushTotal += 100 * eB / stepLen * DT / 0.1;
        A.contactTick = B.contactTick = this.tick + 1;
        this.touching = true;
        if (!was) {
          ev.push({ k: 'bump', x: (A.x + B.x) / 2, y: (A.y + B.y) / 2, s: clamp(A.pushF + B.pushF, 0, 2.2) });
          // ブレードのすくい上げ:正面から勢いよくぶつかった瞬間に相手を浮かせる
          const canLift = (X, Y, fX, locX) => X.mods.blade && locX === 'front' && fX / stepLen >= SIM.LIFT_SPEED && Y.liftT === 0 && !Y.wings && Y.barrierT === 0 && !(Y.lastLift > this.tick - SIM.LIFT_COOL);
          const la = canLift(A, B, fA, locA), lb = canLift(B, A, fB, locB);
          let who = -1;
          if (la && lb) who = fA > fB * 1.02 ? 0 : fB > fA * 1.02 ? 1 : -1;
          else if (la) who = 0; else if (lb) who = 1;
          if (who >= 0) {
            const V = who === 0 ? B : A;
            V.liftT = SIM.LIFT_T; V.lastLift = this.tick;
            ev.push({ k: 'lift', by: who });
          }
        }
        if (eA > eB && fA > 0 && locB !== 'front') ev.push({ k: 'side', by: 0, loc: locB });
        else if (eB > eA && fB > 0 && locA !== 'front') ev.push({ k: 'side', by: 1, loc: locA });
      }
    }
    // キャノンではじかれた動き
    for (const b of bots) {
      if (b.out) continue;
      if (Math.abs(b.kx) + Math.abs(b.ky) > 0.01) { b.x += b.kx; b.y += b.ky; b.kx *= SIM.KB_DECAY; b.ky *= SIM.KB_DECAY; } else { b.kx = 0; b.ky = 0; }
    }
    // 弾
    this.shots = this.shots.filter((s) => {
      s.x += s.vx * DT; s.y += s.vy * DT; s.life--;
      const t = bots[1 - s.owner];
      if (t && !t.out && Math.hypot(t.x - s.x, t.y - s.y) < SIM.COL + SIM.SHOT_R) {
        if (t.barrierT > 0) ev.push({ k: 'block', i: 1 - s.owner, x: s.x, y: s.y });
        else {
          const v = Math.hypot(s.vx, s.vy);
          t.kx += s.vx / v * SIM.SHOT_KB; t.ky += s.vy / v * SIM.SHOT_KB; t.contactTick = this.tick + 1;
          ev.push({ k: 'shotHit', i: 1 - s.owner, x: s.x, y: s.y });
        }
        return false;
      }
      return s.life > 0 && Math.hypot(s.x, s.y) < SIM.R + 14;
    });
    this.tick++;
    bots.forEach((b, i) => {
      if (!b.out && Math.hypot(b.x, b.y) > SIM.R) {
        b.out = true; b.outTick = this.tick; b.L = b.R = 0;
        ev.push({ k: 'out', i, pushed: this.tick - b.contactTick <= SIM.PUSHOUT_T });
      }
    });
    this.checkLock();
    for (const b of bots) this.sense(b);
  }
  /* くっついたまま5秒たっても、2台がほとんど動かないときは仕切り直し(スタート位置にもどす) */
  checkLock() {
    const bots = this.bots;
    if (bots.length !== 2 || !this.touching || bots[0].out || bots[1].out) { this.lock = null; return; }
    const mx = (bots[0].x + bots[1].x) / 2, my = (bots[0].y + bots[1].y) / 2;
    if (!this.lock) { this.lock = { t: this.tick, x: mx, y: my }; return; }
    if (this.tick - this.lock.t < SIM.LOCK_T) return;
    if (Math.hypot(mx - this.lock.x, my - this.lock.y) < SIM.LOCK_MOVE) {
      for (const b of bots) { b.x = b.start.x; b.y = b.start.y; b.th = b.start.th; b.kx = b.ky = 0; }
      this.resets++; this.lock = null; this.touching = false;
      this.events.push({ k: 'reset' });
    } else this.lock = { t: this.tick, x: mx, y: my };
  }
}

/* 勝ち負けの判定(ロボット相撲ラボと同じ) */
function judgeRound(ar) {
  const [A, B] = ar.bots;
  if (A.out || B.out) {
    let li;
    if (A.out && B.out) li = Math.hypot(A.x, A.y) >= Math.hypot(B.x, B.y) ? 0 : 1;
    else li = A.out ? 0 : 1;
    const loser = ar.bots[li];
    const pushed = loser.outTick - loser.contactTick <= SIM.PUSHOUT_T;
    return { winner: 1 - li, kind: pushed ? '押し出し' : '自分で出た' };
  }
  if (ar.tick >= SIM.ROUND_T) {
    const dA = Math.hypot(A.x, A.y), dB = Math.hypot(B.x, B.y);
    if (Math.abs(dA - dB) >= 1) return { winner: dA < dB ? 0 : 1, kind: '時間切れ判定', note: 'まん中に近いほうの勝ち' };
    if (Math.round(A.pushTotal) !== Math.round(B.pushTotal)) return { winner: A.pushTotal > B.pushTotal ? 0 : 1, kind: '時間切れ判定', note: '押し合いの合計が多いほうの勝ち' };
    return { winner: -1, kind: '引き分け' };
  }
  return null;
}

/* ===== CPUの動き(オート操縦) =====
   cfg = { find: 'rush'|'flank'|'wait', edge: 'safe'|'brave', wing: 'start'|'pushed', skill: 0〜1 }
   skill が低いと、考える間かくが長く(反応がおそい)、ねらいがぶれる */
const FLANK = { ang: 1.2, rad: 22, go: 1.0 }; // 回りこみ:相手の向きから何ラジアン横の点・その距離・突撃を始める角度
function steer(err, sp, sk) {
  if (Math.abs(err) > 1.2) { const s = Math.sign(err) * lerp(60, 100, sk); return [s, -s]; } // 大きくずれている → その場で回る
  const k = clamp(err * 1.8, -1.6, 1.6);
  return [sp * (1 + k), sp * (1 - k)];
}
function shotComing(ar, me) {
  const i = ar.bots.indexOf(me);
  return ar.shots.some((s) => {
    if (s.owner === i) return false;
    const dx = me.x - s.x, dy = me.y - s.y, d = Math.hypot(dx, dy);
    if (d > 32) return false;
    return (dx * s.vx + dy * s.vy) / (d * Math.hypot(s.vx, s.vy) + 1e-9) > 0.93;
  });
}
/* CPUが技を使うかどうか決める */
function aiSkills(me, ov, ar, cfg, mem, k) {
  if (!me.skills.length || Math.random() > lerp(0.4, 1, k.sk)) return false;
  const can = (id) => canUse(me, id), use = (id) => useSkill(ar, me, id);
  const losing = ar.touching && ov.pushF > me.pushF + 0.05;
  const opR = Math.hypot(ov.x, ov.y);
  if (can('barrier') && ((losing && k.r > SIM.R - 20) || shotComing(ar, me))) return use('barrier');
  if (can('warp') && k.visible && losing && k.r > SIM.R - 16) return use('warp');
  if (can('warp') && k.visible && !ar.touching && k.dist < 30 && k.opFace < 0.5 && Math.random() < 0.06 * k.sk) return use('warp');
  if (can('cannon') && k.visible && Math.abs(k.errOp) < 0.1 && k.dist > 12 && k.dist < 65 && !(ov.barrierT > 0)) return use('cannon');
  if (can('boost') && k.visible && !ar.touching && Math.abs(k.errOp) < 0.25 && k.dist < 24) return use('boost');
  if (can('boost') && ar.touching && !losing && opR > SIM.R - 20) return use('boost');
  if (can('stealth') && !ar.touching && k.dist > 22 && k.dist < 55 && mem.t > sec(0.8)) return use('stealth');
  if (can('oil') && !ar.touching && k.dist < 32 && Math.abs(k.errOp) > 2.2) return use('oil');
  return false;
}
function aiThink(me, op, ar, cfg, mem) {
  if (me.out) return;
  const sk = cfg.skill;
  mem.t = (mem.t || 0) + 1;
  if (mem.back > 0) mem.back--;
  mem.touchT = ar.touching ? (mem.touchT || 0) + 1 : 0;
  mem.free = ar.touching ? 0 : (mem.free || 0) + 1;
  // 相手が見えるか(ステルス中は見えない。さわっていればわかる)。見えない間は、最後に見た場所をめざす
  const visible = op.stealthT === 0 || ar.touching;
  if (visible || !mem.ghost) mem.ghost = { x: op.x, y: op.y, th: op.th, L: op.L, R: op.R, pushF: op.pushF, out: op.out, liftT: op.liftT, wings: op.wings, barrierT: op.barrierT };
  const ov = visible ? op : mem.ghost;
  const r = Math.hypot(me.x, me.y);
  // つばさ(反射的に使う)
  if (canUse(me, 'wings') && me.liftT === 0) {
    if (cfg.wing === 'start' && mem.t > sec(0.2)) { useSkill(ar, me, 'wings'); return; }
    if (cfg.wing !== 'start' && ar.touching && op.pushF > me.pushF + 0.1 && (r > SIM.R - 24 || mem.touchT > sec(1.5))) { useSkill(ar, me, 'wings'); return; }
  }
  if (me.deployT > 0) return;
  if (mem.cool > 0) { mem.cool--; return; }
  mem.cool = Math.round(lerp(12, 1, sk) * (0.7 + Math.random() * 0.6));
  const set = (lr) => { me.L = clamp(Math.round(lr[0]), -100, 100); me.R = clamp(Math.round(lr[1]), -100, 100); };
  if (mem.back > 0) { set(mem.backLR); return; }
  const posA = Math.atan2(me.y, me.x);
  const dx = ov.x - me.x, dy = ov.y - me.y, dist = Math.hypot(dx, dy);
  const noise = (Math.random() - 0.5) * lerp(0.7, 0.06, sk);
  const errOp = angDiff(Math.atan2(dy, dx), me.th) + noise;
  const opFace = Math.abs(angDiff(Math.atan2(me.y - ov.y, me.x - ov.x), ov.th)); // 相手から見た自分の向き(0=相手の正面)
  const top = (cfg.maxSp || 100) * lerp(0.78, 1, sk);
  if (me.liftT > 0) { set([-100, -100]); return; } // 浮かされた → 下がる
  if (ov.out) { set([0, 0]); return; }
  aiSkills(me, ov, ar, cfg, mem, { sk, dist, errOp, r, visible, opFace });
  // 押し合い中
  if (ar.touching) {
    const winning = me.pushF > op.pushF * 1.15 || op.liftT > 0;
    // ブレード持ち:一度下がって、勢いをつけて当たり直す(すくい上げをねらう)
    if (me.mods.blade && sk >= 0.5 && !winning && op.liftT === 0 && !op.wings && op.barrierT === 0 && ar.tick - op.lastLift > SIM.LIFT_COOL &&
        Math.abs(errOp) < 0.6 && mem.touchT > sec(lerp(1.6, 0.5, sk)) && r < SIM.R - 12) {
      mem.back = sec(0.3); mem.backLR = [-100, -100]; set(mem.backLR); return;
    }
    // 正面どうしで動かないとき:下がって当たり直す
    if (opFace < 0.8 && mem.touchT > sec(lerp(4.5, 2.5, sk)) && !winning && r < SIM.R - 14) {
      mem.back = sec(0.35); mem.backLR = [-100, -100]; set(mem.backLR); return;
    }
    // 土俵ぎわで押されている:うまい相手は横へにげる
    if (r > SIM.R - 13 && op.pushF > me.pushF && sk > 0.6 && Math.random() < 0.25 * sk) {
      const tang = angDiff(me.th, posA) >= 0 ? 1 : -1;
      set(tang > 0 ? [100, 20] : [20, 100]); return;
    }
    set(steer(errOp, 100, sk)); return;
  }
  if (!visible && dist < 10) { set([70, -70]); return; } // 見失った:その場で回ってさがす
  // かわす:相手がこちらへまっすぐ突っこんでくるとき、横へよける(回りこみタイプで、うまいCPUだけ)
  if (mem.dodge > 0) { mem.dodge -= mem.cool + 1; set(steer(angDiff(mem.dodgeTh, me.th), 100, sk)); return; }
  if (cfg.find === 'flank' && visible && sk >= 0.6 && dist < 27 && dist > 14 && r < SIM.R - 12 && !(mem.dodgeCool > ar.tick)) {
    const rel = angDiff(Math.atan2(me.y - ov.y, me.x - ov.x), ov.th);
    if (Math.abs(rel) < 0.3 && (ov.L + ov.R) / 2 > 55 && Math.random() < sk) {
      let side = rel === 0 ? (Math.random() < 0.5 ? 1 : -1) : Math.sign(rel);
      const th = ov.th + side * Math.PI / 2;
      if (Math.hypot(me.x + Math.cos(th) * 15, me.y + Math.sin(th) * 15) > SIM.R - 10) side = -side; // 外へはよけない
      mem.dodgeTh = ov.th + side * Math.PI / 2; mem.dodge = sec(0.4); mem.dodgeCool = ar.tick + sec(1.8);
      set(steer(angDiff(mem.dodgeTh, me.th), 100, sk)); return;
    }
  }
  // 土俵ぎわ:中へもどる
  const edgeLim = SIM.R - (cfg.edge === 'safe' ? 15 : 8) - (1 - sk) * 3;
  const outward = Math.cos(angDiff(me.th, posA));
  if (r > edgeLim && outward > -0.3) {
    const toC = angDiff(posA + Math.PI, me.th);
    if (Math.abs(toC) > 2.0) set([-top, -top]); // 外を向いている → まっすぐバック
    else set(steer(toC, top, sk));
    return;
  }
  // 待ちかまえる:まん中で相手のほうを向いて待ち、近づいてきたら押し返す
  if (cfg.find === 'wait' && dist > 30 && mem.t < sec(4)) {
    if (r > 8) { set(steer(angDiff(posA + Math.PI, me.th), 60, sk)); return; }
    if (Math.abs(errOp) > 0.15) { const s = Math.sign(errOp) * 45; set([s, -s]); return; }
    set([0, 0]); return;
  }
  // 回りこむ:相手の横のあたりをめざす。回りこめたら突撃
  if (cfg.find === 'flank' && mem.free < sec(6)) {
    const rel = angDiff(Math.atan2(me.y - ov.y, me.x - ov.x), ov.th);
    if (dist < FLANK.rad + 2 && Math.abs(rel) > FLANK.go) { set(steer(errOp, 100, sk)); return; }
    const side = rel >= 0 ? 1 : -1;
    let tx = ov.x + Math.cos(ov.th + side * FLANK.ang) * FLANK.rad, ty = ov.y + Math.sin(ov.th + side * FLANK.ang) * FLANK.rad;
    const tr = Math.hypot(tx, ty), lim = SIM.R - 16;
    if (tr > lim) { tx *= lim / tr; ty *= lim / tr; }
    set(steer(angDiff(Math.atan2(ty - me.y, tx - me.x), me.th) + noise, top, sk)); return;
  }
  set(steer(errOp, top, sk)); // まっすぐ突撃
}

/* キー入力(ビット: 上1・下2・左4・右8) → 左右のモーター出力。オンラインではサーバーもこれを使う */
const IN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8 };
function motorFrom(up, down, left, right) {
  const t = (up ? 1 : 0) - (down ? 1 : 0), s = (right ? 1 : 0) - (left ? 1 : 0);
  if (t === 0 && s === 0) return [0, 0];
  if (t === 0) return [s * 70, -s * 70];                                   // その場で回る
  if (t > 0) return s === 0 ? [100, 100] : s > 0 ? [100, 35] : [35, 100];  // 前へ(カーブ)
  return s === 0 ? [-100, -100] : s > 0 ? [-35, -100] : [-100, -35];       // うしろへ(左を押すと左回り)
}
const motorFromBits = (k) => motorFrom(k & IN.UP, k & IN.DOWN, k & IN.LEFT, k & IN.RIGHT);

if (typeof module !== 'undefined') module.exports = { IN, motorFrom, motorFromBits, FLANK, SIM, HZ, DT, sec, SHAPES, DRIVES, PARTS, BUDGET, MAX_ACT, CPUS, TACTICS, Arena, makeBot, deploy, judgeRound, aiThink, useSkill, canUse, partsCost, sanitizeParts, activeList, modsOf };
