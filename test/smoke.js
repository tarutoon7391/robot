// オンライン対戦の通しテスト:サーバーを起動して、2人分の WebSocket クライアントで試合をする
const { spawn } = require("child_process");
const path = require("path");
const WebSocket = require("ws");
const PORT = 3901;
const URL = process.env.URL || ("ws://127.0.0.1:" + PORT + "/ws");
const assert = (c, m) => { if (!c) { console.error("NG:", m); process.exit(1); } console.log("OK:", m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name, spec) {
  const ws = new WebSocket(URL);
  const c = { ws, name, msgs: [], snaps: 0, last: null, on: {} };
  ws.on("message", (raw) => { const m = JSON.parse(String(raw)); if (m.t === "s") { c.snaps++; c.last = m; } else c.msgs.push(m); });
  c.send = (m) => ws.send(JSON.stringify(m));
  c.spec = spec;
  c.ready = new Promise((r) => ws.on("open", r));
  c.until = async (pred, ms, what) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const m = c.msgs.find(pred); if (m) return m; await wait(20); } throw new Error(name + " timeout: " + what); };
  return c;
}

(async () => {
  let srv = null;
  if (!process.env.URL) {
    srv = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: "pipe" });
    await new Promise((r) => srv.stdout.on("data", (d) => { if (String(d).includes("server on")) r(); }));
  }
  try {
    // ルームコードで対戦
    const A = client("A", { name: "テストA<b>", color: "#FF7A45", shape: "wedge", drive: "power", parts: { cannon: 1, boost: 1, power: 3, blade: 1, warp: 1, stealth: 1 } });
    const B = client("B", { name: "テストB", color: "javascript:x", shape: "???", drive: "speed", parts: { armor: 2 } });
    await Promise.all([A.ready, B.ready]);
    A.send({ t: "create", spec: A.spec });
    const room = await A.until((m) => m.t === "room", 3000, "room");
    assert(/^[A-Z2-9]{4}$/.test(room.code), "ルームコード " + room.code);
    B.send({ t: "join", code: "ZZZZ", spec: B.spec });
    await B.until((m) => m.t === "err", 3000, "err");
    assert(true, "まちがったコードはエラー");
    B.send({ t: "join", code: room.code.toLowerCase(), spec: B.spec });
    const sa = await A.until((m) => m.t === "start", 3000, "startA"), sb = await B.until((m) => m.t === "start", 3000, "startB");
    assert(sa.you === 0 && sb.you === 1, "両方に start(you=0/1)");
    assert(sa.specs[0].name === "テストAb" && sa.specs[1].color === "#FF7A45" && sa.specs[1].shape === "square", "名前・色・形がサーバーで直される");
    const costA = require("../public/core.js").partsCost(sa.specs[0].parts);
    assert(costA <= 12 && !sa.specs[0].parts.blade, "パーツはコスト12以内に直される(cost " + costA + ")");
    await wait(300);
    assert(A.snaps > 5 && A.last.ph === "count", "カウントダウン中の状態が届く(" + A.snaps + "回)");
    await wait(2400);
    assert(A.last.ph === "fight", "はっけよい → fight");
    A.send({ t: "in", q: 1, k: 1, s: 0 }); // 前へ + キャノン(入力は番号つき。とぎれたら最後の入力が続く)
    await wait(400);
    const evs = [];
    const t0 = Date.now(); let got = null;
    while (Date.now() - t0 < 15000 && !got) { if (A.last && A.last.ev) evs.push(...A.last.ev); got = A.msgs.find((m) => m.t === "re"); await wait(30); }
    assert(got && got.w === 0, "前に進んだAが勝つ(" + (got && got.kind) + ")");
    const rate = A.snaps / ((Date.now() - t0) / 1000 + 3);
    assert(rate > 40, "状態はだいたい60回/秒(" + rate.toFixed(1) + ")");
    // 2ラウンド目もAが勝って試合終了
    A.msgs.length = 0;
    const over = await A.until((m) => m.t === "over", 25000, "over");
    assert(over.sc[0] === 2, "Aが2本先取して試合終了 " + over.sc.join("-"));
    // もう一度
    A.msgs.length = 0; B.msgs.length = 0;
    A.send({ t: "rematch" });
    await B.until((m) => m.t === "rematchAsk", 3000, "rematchAsk");
    B.send({ t: "rematch" });
    await A.until((m) => m.t === "start", 3000, "rematch start");
    assert(true, "もう一度で同じ相手と再戦");
    // 途中で抜けると相手に知らせる
    B.send({ t: "leave" });
    const left = await A.until((m) => m.t === "opLeft", 3000, "opLeft");
    assert(left.during === true, "相手が抜けたら opLeft(試合中)");
    // クイックマッチ
    const C = client("C", {}), D = client("D", {});
    await Promise.all([C.ready, D.ready]);
    C.send({ t: "quick", spec: {} });
    await C.until((m) => m.t === "queued", 3000, "queued");
    D.send({ t: "quick", spec: {} });
    const sc = await C.until((m) => m.t === "start", 3000, "quick start");
    assert(sc.you === 0, "クイックマッチで2人がマッチ");
    // 切断すると相手に知らせる
    D.ws.terminate();
    await C.until((m) => m.t === "opLeft", 3000, "opLeft on close");
    assert(true, "切断も opLeft");
    // 変なメッセージで落ちない
    C.ws.send("not json"); C.send({ t: "in", q: "a", k: "x", s: 99 }); C.send({ t: "in" }); C.send({ t: "join", code: null });
    await wait(200);
    C.send({ t: "ping", c: 1 });
    await C.until((m) => m.t === "pong", 2000, "pong");
    assert(true, "変なメッセージでもサーバーは動いている");
    [A, B, C].forEach((x) => x.ws.close());
    console.log("ALL OK");
  } catch (e) { console.error("NG:", e.message); process.exitCode = 1; }
  finally { if (srv) srv.kill(); setTimeout(() => process.exit(), 100); }
})();
