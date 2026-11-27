// ロボ相撲バトル オンライン対戦サーバー
// - public/ の静的ファイルを配信する
// - /ws の WebSocket で2人対戦のルームを管理する(クイックマッチ / ルームコード)
// - 試合の計算はサーバーで行う(public/core.js をそのまま使う)。60回/秒で進めて、毎回状態を送る
// - ブラウザは毎ステップ「番号つきの入力」を送る。サーバーは1ステップに1つずつ使い、どこまで使ったか(ack)を返す
//   → ブラウザは自分の入力を先に動かして(予測)、届いた正しい状態から未処理の入力をやり直す(遅延をかくす)
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const C = require("./public/core.js");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, "public");
const SNAP_EVERY = 1;                 // 毎ステップ(60回/秒)状態を送る
const COUNT_T = C.sec(2.4), END_T = C.sec(2.3);
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const START = [{ x: -25, y: 0, th: 0 }, { x: 25, y: 0, th: Math.PI }];

// ---------- 静的ファイル ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".json": "application/json" };
const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent((req.url || "/").split("?")[0]); } catch (e) { res.writeHead(400); res.end(); return; }
  if (url === "/healthz") { res.writeHead(200); res.end("ok"); return; }
  const file = path.normalize(path.join(PUBLIC, url === "/" ? "index.html" : url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
});

// ---------- ロボットの設定(ブラウザから来たものを正しい形にする) ----------
function cleanSpec(s) {
  s = s && typeof s === "object" ? s : {};
  const name = String(s.name || "").replace(/[\u0000-\u001f<>&"]/g, "").trim().slice(0, 10) || "ロボ";
  const color = /^#[0-9a-fA-F]{6}$/.test(String(s.color)) ? String(s.color) : "#FF7A45";
  const shape = C.SHAPES[s.shape] ? s.shape : "square";
  const drive = C.DRIVES[s.drive] ? s.drive : "balance";
  const raw = Object.assign({}, s.parts && typeof s.parts === "object" ? s.parts : {});
  if (shape === "wedge") delete raw.blade; // くさびは最初からすくい上げできる
  const parts = C.sanitizeParts(raw);
  return { name, color, shape, drive, parts };
}

// ---------- ルーム ----------
const rooms = new Map();
let quickWait = null;
let nextId = 1;

function newCode() {
  for (;;) {
    let c = "";
    for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}
function send(cl, msg) { if (cl && cl.ws.readyState === 1) cl.ws.send(JSON.stringify(msg)); }
function sendAll(room, msg) { const s = JSON.stringify(msg); for (const p of room.players) if (p && p.ws.readyState === 1) p.ws.send(s); }

function makeRoom(players, code) {
  const room = { code: code || newCode(), players, phase: "wait", ar: null, score: [0, 0], round: 0, history: [], phaseT: 0, evBuf: [], rematch: new Set(), steps: 0 };
  rooms.set(room.code, room);
  players.forEach((p, i) => { p.room = room; p.idx = i; p.q = []; p.lastK = 0; });
  return room;
}
function startMatch(room) {
  room.specs = room.players.map((p) => p.spec);
  room.score = [0, 0]; room.round = 0; room.history = []; room.rematch.clear();
  room.players.forEach((p, i) => { p.idx = i; p.q = []; p.lastK = 0; send(p, { t: "start", you: i, specs: room.specs, code: room.code }); });
  nextRound(room);
}
function nextRound(room) {
  room.round++;
  const ar = new C.Arena();
  room.specs.forEach((s, i) => ar.add(C.makeBot(s, START[i].x, START[i].y, START[i].th)));
  room.ar = ar; room.phase = "count"; room.phaseT = COUNT_T; room.evBuf = [];
}
function endRound(room, r) {
  if (r.winner >= 0) room.score[r.winner]++;
  room.history.push({ round: room.round, winner: r.winner, kind: r.kind, note: r.note || "" });
  room.phase = "end"; room.phaseT = END_T;
  sendAll(room, { t: "re", rd: room.round, w: r.winner, kind: r.kind, note: r.note || "", sc: room.score });
}
/* 入力は1ステップに1つずつ使う。たまりすぎたら(通信のゆれ)古いものをとばして追いつく。技はとばさない */
function takeInput(p) {
  const skills = [];
  while (p.q.length > 4) { const x = p.q.shift(); p.lastK = x.k; p.ack = x.q; if (x.s >= 0) skills.push(x.s); }
  if (p.q.length) { const x = p.q.shift(); p.lastK = x.k; p.ack = x.q; if (x.s >= 0) skills.push(x.s); }
  return skills;
}
function stepRoom(room) {
  const ar = room.ar;
  const skills = room.players.map(takeInput);
  if (room.phase === "count") { if (--room.phaseT <= 0) room.phase = "fight"; }
  else if (room.phase === "end") {
    if (--room.phaseT <= 0) {
      if (room.score[0] >= 2 || room.score[1] >= 2 || room.round >= 5) {
        room.phase = "over";
        sendAll(room, { t: "over", sc: room.score, hist: room.history });
      } else nextRound(room);
    }
  } else if (room.phase === "fight") {
    // ブラウザの予測と同じ順番:技 → モーター → 1ステップ
    skills.forEach((list, i) => { const b = ar.bots[i]; for (const s of list) C.useSkill(ar, b, b.skills[s]); });
    room.players.forEach((p, i) => {
      const b = ar.bots[i];
      if (b.out || b.deployT > 0) return;
      const [l, r] = C.motorFromBits(p.lastK); b.L = l; b.R = r;
    });
    ar.step();
    for (const e of ar.events) room.evBuf.push(e);
    const r = C.judgeRound(ar);
    if (r) endRound(room, r);
  }
  if (room.phase !== "over" && ++room.steps % SNAP_EVERY === 0) { sendAll(room, snapshot(room)); room.evBuf = []; }
}
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
function snapshot(room) {
  const ar = room.ar;
  return {
    t: "s", ph: room.phase, cnt: room.phase === "count" ? room.phaseT : 0, tk: ar.tick, rd: room.round, sc: room.score, to: ar.touching ? 1 : 0,
    ack: room.players.map((p) => p.ack), kb: room.players.map((p) => p.lastK), lk: ar.lock ? [ar.lock.t, r2(ar.lock.x), r2(ar.lock.y)] : null,
    b: ar.bots.map((b) => [r2(b.x), r2(b.y), r2(b.th), b.L, b.R,
      (b.out ? 1 : 0) | (b.wings ? 2 : 0) | (b.wingUsed ? 4 : 0) | (b.cl === "white" ? 8 : 0) | (b.cr === "white" ? 16 : 0),
      b.liftT, b.deployT, b.stealthT, b.boostT, b.barrierT, r2(b.pushF), b.press, b.skills.map((id) => b.uses[id]), b.skills.map((id) => b.cd[id]),
      r3(b.kx), r3(b.ky), b.lastLift, b.contactTick, b.outTick]),
    sh: ar.shots.map((s) => [r2(s.x), r2(s.y), r2(s.vx), r2(s.vy), s.owner, s.life]),
    oi: ar.oils.map((o) => [r2(o.x), r2(o.y), o.r, o.life, o.max]),
    ev: room.evBuf,
  };
}
function leaveRoom(cl) {
  if (quickWait === cl) quickWait = null;
  const room = cl.room;
  if (!room) return;
  cl.room = null;
  const other = room.players.find((p) => p && p !== cl);
  rooms.delete(room.code);
  if (other) {
    other.room = null;
    send(other, { t: "opLeft", during: room.phase !== "over" && room.phase !== "wait" });
  }
}

// ---------- ゲームの時計(60回/秒) ----------
let lastT = process.hrtime.bigint(), acc = 0;
setInterval(() => {
  const now = process.hrtime.bigint();
  acc += Number(now - lastT) / 1e9; lastT = now;
  let n = 0;
  while (acc >= C.DT && n < 6) {
    acc -= C.DT; n++;
    for (const room of rooms.values()) if (room.ar && room.phase !== "over" && room.phase !== "wait") stepRoom(room);
  }
  if (n >= 6) acc = 0; // 遅れすぎたら追いかけない
}, 1000 / C.HZ);

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 16 * 1024 });
wss.on("connection", (ws) => {
  const cl = { id: nextId++, ws, spec: cleanSpec(null), room: null, idx: 0, q: [], lastK: 0, ack: 0, alive: true };
  ws.on("pong", () => { cl.alive = true; });
  ws.on("message", (raw) => {
    let m;
    try { m = JSON.parse(String(raw)); } catch (e) { return; }
    if (!m || typeof m.t !== "string") return;
    if (m.t === "in") { // 番号つきの入力(1ステップぶん)
      if (cl.q.length < 60) cl.q.push({ q: Number.isFinite(m.q) ? m.q : 0, k: (m.k | 0) & 15, s: Number.isInteger(m.s) && m.s >= 0 && m.s <= 2 ? m.s : -1 });
      return;
    }
    if (m.t === "ping") { send(cl, { t: "pong", c: m.c }); return; }
    if (m.t === "quick" || m.t === "create" || m.t === "join") {
      leaveRoom(cl);
      cl.spec = cleanSpec(m.spec);
      if (m.t === "quick") {
        if (quickWait && quickWait !== cl && quickWait.ws.readyState === 1) {
          const other = quickWait; quickWait = null;
          startMatch(makeRoom([other, cl]));
        } else { quickWait = cl; send(cl, { t: "queued" }); }
      } else if (m.t === "create") {
        const room = makeRoom([cl]);
        send(cl, { t: "room", code: room.code });
      } else {
        const code = String(m.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
        const room = rooms.get(code);
        if (!room || room.phase !== "wait" || room.players.length !== 1) { send(cl, { t: "err", msg: "そのコードのルームが見つかりません(もう始まっているか、まちがい)" }); return; }
        room.players.push(cl); cl.room = room; cl.idx = 1;
        startMatch(room);
      }
      return;
    }
    if (m.t === "rematch") {
      const room = cl.room;
      if (!room || room.phase !== "over") return;
      room.rematch.add(cl.idx);
      if (room.rematch.size >= 2) startMatch(room);
      else { const other = room.players.find((p) => p !== cl); send(other, { t: "rematchAsk" }); }
      return;
    }
    if (m.t === "leave") { leaveRoom(cl); return; }
  });
  ws.on("close", () => leaveRoom(cl));
  ws.on("error", () => {});
  ws.cl = cl;
});
// つながっているか確認(プロキシに切られないように)
setInterval(() => {
  for (const ws of wss.clients) {
    const cl = ws.cl; if (!cl) continue;
    if (!cl.alive) { ws.terminate(); continue; }
    cl.alive = false; try { ws.ping(); } catch (e) { /* つぎで切る */ }
  }
}, 25000);

server.listen(PORT, () => console.log("ロボ相撲バトル server on :" + PORT));
