const test = require("node:test");
const assert = require("node:assert/strict");
const { createClaudeVoice } = require("./load").load("artifact/voice.js");

const tick = () => new Promise((r) => setImmediate(r));
const err = (code) => ({ code, message: code });

// claude.ai dictation 흉내: start 인자를 기록하고, rejects 에 넣은 코드를 차례로 거절합니다.
function fakeDictation() {
  const subs = { partial: [], final: [], state: [] };
  const on = (kind) => (fn) => { subs[kind].push(fn); return () => { subs[kind] = subs[kind].filter((f) => f !== fn); }; };
  const d = {
    startCalls: [], rejects: [], stops: 0,
    start(opts) { d.startCalls.push(opts); const c = d.rejects.shift(); return c ? Promise.reject(err(c)) : Promise.resolve(); },
    stop() { d.stops++; return Promise.resolve(); },
    onPartial: on("partial"), onFinal: on("final"), onState: on("state"),
    emit(kind, e) { subs[kind].slice().forEach((fn) => fn(e)); },
    count: (kind) => subs[kind].length,
  };
  return d;
}
function fakeTts() {
  const t = {
    calls: [], rejects: [], stops: 0,
    speak(what, opts) { t.calls.push({ what, opts }); const c = t.rejects.shift(); return c ? Promise.reject(err(c)) : Promise.resolve({ playedMs: 10 }); },
    stop() { t.stops++; return Promise.reject(err("upstream_error")); },
  };
  return t;
}
function makeUse({ dictation = fakeDictation(), tts = fakeTts() } = {}) {
  const use = (name) => Promise.resolve(name === "dictation" ? dictation : name === "tts" ? tts : null);
  return { use, dictation, tts };
}
function recorder() {
  const r = { partial: [], final: [], end: [] };
  r.h = { onPartial: (t) => r.partial.push(t), onFinal: (t) => r.final.push(t), onEnd: (x) => r.end.push(x) };
  return r;
}

// 가짜 읽기 부품(core/voice-speaker.js 모양)
function fakeSpeaker(result = "done") {
  const sp = { calls: [], stops: 0, preloads: 0,
    speak(lines, voice) { sp.calls.push({ lines, voice }); return Promise.resolve(result); },
    stop() { sp.stops++; }, preload() { sp.preloads++; } };
  return sp;
}

test("ready reports what the viewer can use", async () => {
  const { use } = makeUse();
  const v = createClaudeVoice(use, null);
  assert.equal(v.needsPress, true);
  assert.deepEqual(await v.ready, { canListen: true, canSpeak: false });
  const w = createClaudeVoice(use, fakeSpeaker());
  assert.deepEqual(await w.ready, { canListen: true, canSpeak: true });
});

test("ready survives a rejected use", async () => {
  const v = createClaudeVoice(() => Promise.reject(new Error("x")), null);
  assert.deepEqual(await v.ready, { canListen: false, canSpeak: false });
});

test("speak goes to the in-browser speaker, not claude tts", async () => {
  const { use, tts } = makeUse();
  const sp = fakeSpeaker("stopped");
  const v = createClaudeVoice(use, sp);
  await v.ready;
  assert.equal(await v.speak(["질문", "둘째"], "M1"), "stopped");
  assert.deepEqual(sp.calls, [{ lines: ["질문", "둘째"], voice: "M1" }]);
  assert.equal(tts.calls.length, 0);
  await v.stopSpeaking();
  assert.equal(sp.stops, 1);
});

test("a press starts loading the voice early", async () => {
  const { use } = makeUse();
  const sp = fakeSpeaker();
  const v = createClaudeVoice(use, sp);
  await v.ready;
  v.listen(recorder().h);
  assert.equal(sp.preloads, 1);
});

test("start is called synchronously", async () => {
  const { use, dictation } = makeUse();
  const v = createClaudeVoice(use, null);
  await v.ready;
  const p = v.listen(recorder().h);
  assert.equal(dictation.startCalls.length, 1); // await 전에 이미 불림
  assert.deepEqual(dictation.startCalls[0], { language: "ko" });
  assert.equal(await p, "listening");
});

test("ko unavailable gives retry then starts without language", async () => {
  const { use, dictation } = makeUse();
  const v = createClaudeVoice(use, null);
  await v.ready;
  dictation.rejects.push("unavailable");
  assert.equal(await v.listen(recorder().h), "retry");
  assert.equal(await v.listen(recorder().h), "listening");
  assert.equal(dictation.startCalls[1], undefined);
});

test("unavailable without language gives off", async () => {
  const { use, dictation } = makeUse();
  const v = createClaudeVoice(use, null);
  await v.ready;
  dictation.rejects.push("unavailable", "unavailable");
  await v.listen(recorder().h);
  assert.equal(await v.listen(recorder().h), "off");
});

test("listen maps other rejections", async () => {
  const { use, dictation } = makeUse();
  const v = createClaudeVoice(use, null);
  await v.ready;
  dictation.rejects.push("not_granted", "rate_limited", "dismissed", "no_gesture");
  const got = [];
  for (let i = 0; i < 4; i++) got.push(await v.listen(recorder().h));
  assert.deepEqual(got, ["off", "limited", "failed", "failed"]);
});

test("words and end reach the handlers", async () => {
  const { use, dictation } = makeUse();
  const v = createClaudeVoice(use, null);
  await v.ready;
  const r = recorder();
  await v.listen(r.h);
  dictation.emit("state", { state: "starting" });
  dictation.emit("state", { state: "listening" });
  dictation.emit("partial", { text: "을사" });
  dictation.emit("final", { text: "을사늑약" });
  dictation.emit("state", { state: "idle", reason: "viewer_stopped" });
  assert.deepEqual(r.partial, ["을사"]);
  assert.deepEqual(r.final, ["을사늑약"]);
  assert.deepEqual(r.end, ["viewer_stopped"]);
});

test("a failed start does not report an end", async () => {
  const { use, dictation } = makeUse();
  const v = createClaudeVoice(use, null);
  await v.ready;
  dictation.rejects.push("dismissed");
  const r = recorder();
  const p = v.listen(r.h);
  dictation.emit("state", { state: "starting" });
  dictation.emit("state", { state: "idle", reason: "dismissed" });
  await p;
  assert.deepEqual(r.end, []);
});

test("a new listen drops the old handlers", async () => {
  const { use, dictation } = makeUse();
  const v = createClaudeVoice(use, null);
  await v.ready;
  const a = recorder(), b = recorder();
  await v.listen(a.h);
  await v.listen(b.h);
  dictation.emit("final", { text: "새 말" });
  assert.deepEqual(a.final, []);
  assert.deepEqual(b.final, ["새 말"]);
  assert.equal(dictation.count("final"), 1);
});

test("stopListening waits for the platform stop", async () => {
  const { use, dictation } = makeUse();
  const v = createClaudeVoice(use, null);
  await v.ready;
  await v.stopListening();
  assert.equal(dictation.stops, 1);
});

test("no capability gives off", async () => {
  const v = createClaudeVoice(() => Promise.resolve(null), null);
  await v.ready;
  assert.equal(await v.speak(["a"], "airy"), "off");
  assert.equal(await v.listen(recorder().h), "off");
  await v.stopSpeaking();
  await v.stopListening();
});

test("browser global is null without claude.use", () => {
  // Node 에서는 module.exports 로만 냅니다(전역 SokVoice 없음).
  assert.equal(typeof globalThis.SokVoice, "undefined");
});

void tick;
