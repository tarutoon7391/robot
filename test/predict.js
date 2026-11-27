// 予測(先に動かす)がサーバーの結果と合っているかのテスト
// 通信の遅れ(片道 LAG ミリ秒)をわざと入れた2人のクライアントで対戦し、
// 「予測していた自分の位置」と「正しい状態からやり直した位置」のずれを測る。ブラウザと同じやり方で予測する
const { spawn } = require("child_process");
const path = require("path");
const WebSocket = require("ws");
const C = require("../public/core.js");
const PORT = 3902, LAG = Number(process.env.LAG || 60);
const URL = process.env.URL || ("ws://127.0.0.1:" + PORT + "/ws");
const START = [{ x: -25, y: 0, th: 0 }, { x: 25, y: 0, th: Math.PI }];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function predictingClient(name, spec, script) {
  const ws = new WebSocket(URL);
  const c = { name, ws, you: -1, ar: null, specs: null, pending: [], seq: 0, kb: [0, 0], phase: "wait", errs: [], bigErrs: 0, tick: 0, done: false, msgs: [] };
  const sendLag = (m) => setTimeout(() => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); }, LAG);
  c.sendNow = (m) => ws.send(JSON.stringify(m));
  function restore(m) {
    const ar = c.ar;
    ar.tick = m.tk; ar.touching = !!m.to; ar.lock = m.lk ? { t: m.lk[0], x: m.lk[1], y: m.lk[2] } : null; ar.pending = []; ar.events = [];
    ar.shots = m.sh.map((q) => ({ x: q[0], y: q[1], vx: q[2], vy: q[3], owner: q[4], life: q[5] }));
    ar.oils = m.oi.map((o) => ({ x: o[0], y: o[1], r: o[2], life: o[3], max: o[4] }));
    m.b.forEach((q, i) => {
      const b = ar.bots[i], f = q[5];
      Object.assign(b, { x: q[0], y: q[1], th: q[2], L: q[3], R: q[4], out: !!(f & 1), wings: !!(f & 2), wingUsed: !!(f & 4), liftT: q[6], deployT: q[7], stealthT: q[8], boostT: q[9], barrierT: q[10], pushF: q[11], press: q[12], kx: q[15], ky: q[16], lastLift: q[17], contactTick: q[18], outTick: q[19] });
      b.skills.forEach((id, k) => { b.uses[id] = q[13][k]; b.cd[id] = q[14][k]; });
      ar.sense(b);
    });
  }
  function predictTick(inp) {
    const ar = c.ar, me = ar.bots[c.you], op = ar.bots[1 - c.you];
    if (inp.s >= 0) C.useSkill(ar, me, me.skills[inp.s]);
    if (!me.out && me.deployT === 0) { const [l, r] = C.motorFromBits(inp.k); me.L = l; me.R = r; }
    if (!op.out && op.deployT === 0) { const [l, r] = C.motorFromBits(c.kb[1 - c.you]); op.L = l; op.R = r; }
    ar.step();
  }
  ws.on("message", (raw) => setTimeout(() => {
    const m = JSON.parse(String(raw));
    if (m.t === "start") { c.you = m.you; c.specs = m.specs; c.ar = new C.Arena(); m.specs.forEach((s, i) => c.ar.add(C.makeBot(s, START[i].x, START[i].y, START[i].th))); return; }
    if (m.t !== "s") { c.msgs.push(m); if (m.t === "over") c.done = true; return; }
    if (!c.ar) return;
    c.kb = m.kb; c.phase = m.ph;
    while (c.pending.length && c.pending[0].q <= m.ack[c.you]) c.pending.shift();
    const me = c.ar.bots[c.you], bx = me.x, by = me.y;
    restore(m);
    if (m.ph === "fight") for (const p of c.pending) predictTick(p);
    if (m.ph === "fight" && !me.out) { const e = Math.hypot(me.x - bx, me.y - by); c.errs.push(e); if (e > 3) c.bigErrs++; }
  }, LAG));
  c.ready = new Promise((r) => ws.on("open", r));
  c.loop = setInterval(() => { // 60回/秒:入力を送って予測で動かす
    if (!c.ar || c.done) return;
    c.tick++;
    const inp = { q: ++c.seq, k: script(c.tick), s: c.tick % 90 === 0 ? 0 : -1 };
    sendLag({ t: "in", q: inp.q, k: inp.k, s: inp.s });
    c.pending.push(inp);
    if (c.phase === "fight") predictTick(inp);
  }, 1000 / 60);
  return c;
}

(async () => {
  let srv = null;
  if (!process.env.URL) {
    srv = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: "pipe" });
    await new Promise((r) => srv.stdout.on("data", (d) => { if (String(d).includes("server on")) r(); }));
  }
  let ok = true;
  try {
    const spec = (name, shape) => ({ name, color: "#FF7A45", shape, drive: "balance", parts: { cannon: 1, boost: 1, warp: 1 } });
    // A は くねくね動く、B は じっとしている(Bの予測は相手が読めるのでほぼ合うはず)
    const A = predictingClient("A", spec("A", "square"), (t) => [1, 1 | 4, 1, 1 | 8, 0, 4][Math.floor(t / 25) % 6]);
    const B = predictingClient("B", spec("B", "circle"), () => 0);
    await Promise.all([A.ready, B.ready]);
    A.sendNow({ t: "create", spec: spec("A", "square") });
    await wait(300 + LAG * 2);
    const room = A.msgs.find((m) => m.t === "room");
    B.sendNow({ t: "join", code: room.code, spec: spec("B", "circle") });
    const t0 = Date.now();
    while (!A.done && Date.now() - t0 < 60000) await wait(100);
    const stat = (c) => { const e = c.errs.slice().sort((a, b) => a - b); const avg = e.reduce((a, b) => a + b, 0) / (e.length || 1); return { n: e.length, avg: avg.toFixed(3), p95: (e[Math.floor(e.length * 0.95)] || 0).toFixed(3), big: c.bigErrs }; };
    const sa = stat(A), sb = stat(B);
    console.log("片道の遅れ", LAG, "ms / A(動く):", JSON.stringify(sa), "/ B(止まっている):", JSON.stringify(sb));
    const over = A.msgs.find((m) => m.t === "over");
    console.log("試合結果", over ? over.sc.join("-") : "終わらず");
    if (!(sa.n > 100 && Number(sa.avg) < 0.5)) { console.error("NG: 自分の予測がずれすぎ"); ok = false; }
    else console.log("OK: 自分の予測はサーバーとほぼ同じ(平均のずれ " + sa.avg + ")");
    [A, B].forEach((c) => { clearInterval(c.loop); c.ws.close(); });
  } catch (e) { console.error("NG:", e.message); ok = false; }
  finally { if (srv) srv.kill(); process.exitCode = ok ? 0 : 1; setTimeout(() => process.exit(), 100); }
})();
