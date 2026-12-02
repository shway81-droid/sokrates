const test = require("node:test");
const assert = require("node:assert/strict");
const VT = require("./load").load("core/voice-turn.js");

// ---------- 가짜 도구 ----------
const tick = () => new Promise((r) => setImmediate(r));

// 손으로 시간을 넘기는 시계: advance(ms) 동안 때가 된 타이머를 차례로 부릅니다.
function fakeClock() {
  let now = 0, seq = 0;
  const timers = new Map();
  const clock = {
    now: () => now,
    setTimeout(fn, ms) { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout(id) { timers.delete(id); },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await tick();
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
      await tick();
    },
  };
  return clock;
}

// 가짜 연결부: speak 는 테스트가 finish(결과)로 끝냅니다. listen 은 handlers 를 잡아 둡니다.
function fakeVoice({ canListen = true, canSpeak = true, needsPress = true, listenResult = "listening" } = {}) {
  const v = {
    needsPress, listenResult, speaks: [], stops: 0, listens: [], stopListens: 0,
    ready: Promise.resolve({ canListen, canSpeak }),
    speak(lines, name) { let finish; const p = new Promise((r) => { finish = r; }); v.speaks.push({ lines, name, finish }); return p; },
    stopSpeaking() { v.stops++; return Promise.resolve(); },
    listen(h) { v.listens.push(h); return Promise.resolve(v.listenResult); },
    stopListening() { v.stopListens++; return Promise.resolve(); },
    get h() { return v.listens[v.listens.length - 1]; },
  };
  return v;
}

function memStore(init = {}) {
  const m = { ...init };
  return { get: (k) => (k in m ? m[k] : null), set: (k, v) => { m[k] = v; }, m };
}

async function setup(opts = {}, store = memStore()) {
  const voice = fakeVoice(opts);
  const clock = fakeClock();
  const toasts = [];
  const ctl = VT.createController({ voice, clock, store, toast: (t) => toasts.push(t) });
  await ctl.ready;
  return { voice, clock, store, toasts, ctl };
}

// ---------- Task 1: 읽기 ----------
test("constants follow the spec", () => {
  assert.deepEqual(VT.TIMING, { pauseMs: 1500, itemsPauseMs: 2500, explainPauseMs: 3000, countdownMs: 2500, idleMs: 8000, coolMs: 300000 });
  assert.deepEqual(VT.VOICE_OF, { "소크라테스": "M1", "모르는 친구": "M1", "오답 탐정": "M1" });
});

test("say reads lines in the who's voice and goes back to idle", async () => {
  const { voice, ctl } = await setup();
  const owner = {};
  ctl.say(owner, "talk:0", ["질문"], "소크라테스");
  assert.equal(voice.speaks.length, 1);
  assert.deepEqual(voice.speaks[0].lines, ["질문"]);
  assert.equal(voice.speaks[0].name, "M1");
  assert.equal(ctl.state().phase, "reading");
  voice.speaks[0].finish("done");
  await tick();
  assert.equal(ctl.state().phase, "idle");
});

test("same key in same session is read once", async () => {
  const { voice, ctl } = await setup();
  const owner = {};
  ctl.say(owner, "talk:0", ["질문"], "소크라테스");
  voice.speaks[0].finish("done");
  await tick();
  ctl.say(owner, "talk:0", ["질문"], "소크라테스");
  assert.equal(voice.speaks.length, 1);
});

test("same key in a new session is read again", async () => {
  const { voice, ctl } = await setup();
  ctl.say({}, "input", ["안내"], "소크라테스");
  ctl.say({}, "input", ["안내"], "소크라테스");
  assert.equal(voice.speaks.length, 2);
});

test("same key with different text is read again", async () => {
  const { voice, ctl } = await setup();
  const owner = {};
  ctl.say(owner, "p0:line:0", ["처음"], "오답 탐정");
  ctl.say(owner, "p0:line:0", ["다른 말"], "오답 탐정");
  assert.equal(voice.speaks.length, 2);
});

test("repeat reads the last lines again", async () => {
  const { voice, ctl } = await setup();
  const owner = {};
  ctl.say(owner, "talk:0", ["질문"], "모르는 친구");
  voice.speaks[0].finish("done");
  await tick();
  ctl.repeat();
  assert.equal(voice.speaks.length, 2);
  assert.deepEqual(voice.speaks[1].lines, ["질문"]);
  assert.equal(voice.speaks[1].name, "M1");
});

test("off switch: say does nothing and setting is stored", async () => {
  const { voice, ctl, store } = await setup();
  assert.equal(ctl.enabled(), true);
  ctl.setEnabled(false);
  assert.equal(store.m["sok.voice"], "off");
  assert.equal(ctl.enabled(), false);
  assert.equal(ctl.canSpeak(), false);
  assert.equal(ctl.canListen(), false);
  ctl.say({}, "x", ["질문"], "소크라테스");
  assert.equal(voice.speaks.length, 0);
  ctl.setEnabled(true);
  assert.equal(store.m["sok.voice"], "on");
  assert.equal(ctl.canSpeak(), true);
});

test("starts off when store says off", async () => {
  const { ctl } = await setup({}, memStore({ "sok.voice": "off" }));
  assert.equal(ctl.enabled(), false);
});

test("speak 'off' disables reading for the page and toasts once", async () => {
  const { voice, ctl, toasts } = await setup();
  ctl.say({}, "a", ["하나"], "소크라테스");
  voice.speaks[0].finish("off");
  await tick();
  assert.equal(ctl.canSpeak(), false);
  assert.equal(ctl.canListen(), true);
  assert.equal(toasts.length, 1);
  ctl.say({}, "b", ["둘"], "소크라테스");
  assert.equal(voice.speaks.length, 1);
});

test("speak 'limited' rests reading for coolMs then allows again", async () => {
  const { voice, ctl, clock, toasts } = await setup();
  ctl.say({}, "a", ["하나"], "소크라테스");
  voice.speaks[0].finish("limited");
  await tick();
  assert.equal(toasts.length, 1);
  ctl.say({}, "b", ["둘"], "소크라테스");
  assert.equal(voice.speaks.length, 1);
  await clock.advance(299999);
  ctl.say({}, "c", ["셋"], "소크라테스");
  assert.equal(voice.speaks.length, 1);
  await clock.advance(1);
  ctl.say({}, "d", ["넷"], "소크라테스");
  assert.equal(voice.speaks.length, 2);
  assert.equal(toasts.length, 1);
});

test("reset then settle stops an unclaimed reading and clears subscribers", async () => {
  const { voice, ctl } = await setup();
  const seen = [];
  ctl.subscribe((s) => seen.push(s.phase));
  ctl.say({}, "a", ["하나"], "소크라테스");
  assert.deepEqual(seen, ["reading"]);
  ctl.reset();
  ctl.settle();
  assert.equal(voice.stops, 1);
  assert.equal(ctl.state().phase, "idle");
  ctl.say({}, "b", ["둘"], "소크라테스");
  assert.deepEqual(seen, ["reading"]);
});

test("a reading cut by reset does not change the next screen", async () => {
  const { voice, ctl } = await setup();
  ctl.say({}, "a", ["하나"], "소크라테스");
  ctl.reset();
  ctl.say({}, "b", ["둘"], "소크라테스");
  voice.speaks[0].finish("stopped");
  await tick();
  assert.equal(ctl.state().phase, "reading");
});

test("no voice capability: hasVoice false, say no-op", async () => {
  const { voice, ctl } = await setup({ canListen: false, canSpeak: false });
  assert.equal(ctl.hasVoice(), false);
  ctl.say({}, "a", ["하나"], "소크라테스");
  assert.equal(voice.speaks.length, 0);
});

test("say before ready is ignored", () => {
  const voice = fakeVoice();
  const ctl = VT.createController({ voice, clock: fakeClock(), store: memStore() });
  ctl.say({}, "a", ["하나"], "소크라테스");
  assert.equal(voice.speaks.length, 0);
});

// ---------- Task 2: 듣기, 멈춤, 카운트다운, 세 칸 ----------
// 글 칸 흉내: values 배열을 읽고 씁니다.
function fieldsOf(values) {
  return values.map((_, i) => ({ get: () => values[i], set: (t) => { values[i] = t; } }));
}
async function bound(values, extra = {}, opts = {}) {
  const env = await setup(opts);
  const submits = [];
  env.values = values;
  env.submits = submits;
  env.ctl.bind({ fields: fieldsOf(values), onSubmit: () => submits.push([...values]), ...extra });
  return env;
}

test("bind goes ready", async () => {
  const { ctl } = await bound([""]);
  assert.equal(ctl.state().phase, "ready");
});

test("pause then countdown then submit once", async () => {
  const { voice, ctl, clock, values, submits } = await bound([""]);
  ctl.listen();
  assert.equal(voice.listens.length, 1);
  await tick();
  assert.equal(ctl.state().phase, "listening");
  voice.h.onFinal("을사늑약");
  await clock.advance(1499);
  assert.equal(ctl.state().phase, "listening");
  await clock.advance(1);
  assert.equal(voice.stopListens, 1);
  assert.equal(ctl.state().phase, "countdown");
  await clock.advance(2500);
  assert.deepEqual(submits, [["을사늑약"]]);
  assert.deepEqual(values, ["을사늑약"]);
});

test("partial text shows and is replaced", async () => {
  const { voice, ctl, values } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onPartial("을사");
  assert.equal(values[0], "을사");
  voice.h.onPartial("을사늑약");
  assert.equal(values[0], "을사늑약");
  voice.h.onPartial("");
  voice.h.onFinal("을사늑약");
  assert.equal(values[0], "을사늑약");
  voice.h.onPartial("때문");
  assert.equal(values[0], "을사늑약 때문");
});

test("final joins after typed text", async () => {
  const { voice, ctl, values } = await bound(["처음"]);
  ctl.listen();
  await tick();
  voice.h.onFinal(" 생각");
  assert.equal(values[0], "처음 생각");
});

test("leading space is dropped in an empty field", async () => {
  const { voice, ctl, values } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onFinal(" 의병");
  assert.equal(values[0], "의병");
});

test("empty speech never submits", async () => {
  const { voice, ctl, clock, submits } = await bound([""]);
  ctl.listen();
  await tick();
  await clock.advance(7999);
  assert.equal(ctl.state().phase, "listening");
  await clock.advance(1);
  assert.equal(voice.stopListens, 1);
  assert.equal(ctl.state().phase, "ready");
  await clock.advance(10000);
  assert.equal(submits.length, 0);
});

test("only blank speech never submits", async () => {
  const { voice, ctl, clock, submits } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onPartial(" ");
  await clock.advance(1500);
  assert.equal(ctl.state().phase, "ready");
  await clock.advance(5000);
  assert.equal(submits.length, 0);
});

test("retry clears and listens again", async () => {
  const { voice, ctl, clock, values } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onFinal("틀린 말");
  await clock.advance(1500);
  assert.equal(ctl.state().phase, "countdown");
  ctl.retry();
  assert.equal(values[0], "");
  assert.equal(voice.listens.length, 2);
  await tick();
  assert.equal(ctl.state().phase, "listening");
  await clock.advance(5000);
  assert.equal(ctl.state().phase, "listening");
});

test("sendNow cancels the countdown", async () => {
  const { voice, ctl, clock, submits } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onFinal("의병");
  await clock.advance(1500);
  ctl.sendNow();
  assert.equal(submits.length, 1);
  await clock.advance(5000);
  assert.equal(submits.length, 1);
});

test("typing cancels the countdown", async () => {
  const { voice, ctl, clock, submits } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onFinal("의병");
  await clock.advance(1500);
  ctl.userTyped();
  assert.equal(ctl.state().phase, "ready");
  await clock.advance(5000);
  assert.equal(submits.length, 0);
});

test("typing while listening stops listening and never submits", async () => {
  const { voice, ctl, clock, submits } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onPartial("의");
  ctl.userTyped();
  assert.equal(voice.stopListens, 1);
  assert.equal(ctl.state().phase, "ready");
  await clock.advance(10000);
  assert.equal(submits.length, 0);
});

test("multi fills fields in order on pauses", async () => {
  const { voice, ctl, clock, values, submits } = await bound(["", "", ""], { multi: true, pauseMs: 2500 });
  ctl.listen();
  await tick();
  voice.h.onFinal("가");
  await clock.advance(2500);
  assert.equal(ctl.state().fieldIndex, 1);
  assert.equal(ctl.state().phase, "listening");
  voice.h.onFinal(" 나");
  await clock.advance(2500);
  voice.h.onFinal("다");
  await clock.advance(2500);
  assert.deepEqual(values, ["가", "나", "다"]);
  assert.equal(ctl.state().phase, "countdown");
  await clock.advance(2500);
  assert.deepEqual(submits, [["가", "나", "다"]]);
});

test("multi starts from first empty field", async () => {
  const { ctl } = await bound(["가", "", ""], { multi: true });
  ctl.listen();
  assert.equal(ctl.state().fieldIndex, 1);
});

test("multi idle after some fields goes ready without submitting", async () => {
  const { voice, ctl, clock, values, submits } = await bound(["", "", ""], { multi: true, pauseMs: 2500 });
  ctl.listen();
  await tick();
  voice.h.onFinal("가");
  await clock.advance(2500);
  await clock.advance(8000);
  assert.equal(ctl.state().phase, "ready");
  assert.deepEqual(values, ["가", "", ""]);
  assert.equal(submits.length, 0);
  ctl.listen();
  assert.equal(ctl.state().fieldIndex, 1);
});

test("only mic fills just that field", async () => {
  const { voice, ctl, clock, values } = await bound(["가", "옛말", ""], { multi: true, pauseMs: 2500 });
  ctl.listen({ index: 1, only: true });
  assert.equal(values[1], "");
  await tick();
  voice.h.onFinal("나");
  await clock.advance(2500);
  assert.deepEqual(values, ["가", "나", ""]);
  assert.equal(ctl.state().phase, "ready");
});

test("only mic on a full set counts down", async () => {
  const { voice, ctl, clock, submits } = await bound(["가", "옛말", "다"], { multi: true, pauseMs: 2500 });
  ctl.listen({ index: 1, only: true });
  await tick();
  voice.h.onFinal("나");
  await clock.advance(2500);
  assert.equal(ctl.state().phase, "countdown");
  await clock.advance(2500);
  assert.deepEqual(submits, [["가", "나", "다"]]);
});

test("multi retry clears all fields", async () => {
  const { voice, ctl, clock, values } = await bound(["", "", ""], { multi: true, pauseMs: 2500 });
  ctl.listen();
  await tick();
  voice.h.onFinal("가"); await clock.advance(2500);
  voice.h.onFinal("나"); await clock.advance(2500);
  voice.h.onFinal("다"); await clock.advance(2500);
  ctl.retry();
  assert.deepEqual(values, ["", "", ""]);
  assert.equal(ctl.state().fieldIndex, 0);
});

test("late words after reset are ignored", async () => {
  const { voice, ctl, values } = await bound([""]);
  ctl.listen();
  await tick();
  const old = voice.h;
  ctl.reset();
  assert.equal(voice.stopListens, 1);
  old.onFinal("늦은 말");
  old.onEnd("stopped");
  assert.equal(values[0], "");
  assert.equal(ctl.state().phase, "idle");
});

test("viewer stop goes ready and keeps text", async () => {
  const { voice, ctl, clock, values, submits } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onFinal("의병");
  voice.h.onEnd("viewer_stopped");
  assert.equal(ctl.state().phase, "ready");
  assert.equal(values[0], "의병");
  await clock.advance(10000);
  assert.equal(submits.length, 0);
});

test("listen retry result toasts and goes ready", async () => {
  const { ctl, toasts } = await bound([""], {}, { listenResult: "retry" });
  ctl.listen();
  await tick();
  assert.equal(ctl.state().phase, "ready");
  assert.match(toasts[0], /한 번 더 눌러/);
});

test("listen off disables listening and toasts once", async () => {
  const { ctl, toasts } = await bound([""], {}, { listenResult: "off" });
  ctl.listen();
  await tick();
  assert.equal(ctl.canListen(), false);
  assert.equal(ctl.canSpeak(), true);
  assert.equal(toasts.length, 1);
});

test("listen limited rests listening for coolMs", async () => {
  const { ctl, clock, toasts } = await bound([""], {}, { listenResult: "limited" });
  ctl.listen();
  await tick();
  assert.equal(ctl.canListen(), false);
  assert.equal(toasts.length, 1);
  await clock.advance(300000);
  assert.equal(ctl.canListen(), true);
});

test("end with rate_limited while listening rests listening", async () => {
  const { voice, ctl } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onEnd("rate_limited");
  assert.equal(ctl.canListen(), false);
  assert.equal(ctl.state().phase, "ready");
});

test("listen while reading also stops reading", async () => {
  const { voice, ctl } = await bound([""]);
  ctl.say({}, "q", ["질문"], "소크라테스");
  ctl.listen();
  assert.equal(voice.stops, 1);
  assert.equal(voice.listens.length, 1);
});

test("listen calls the adapter before anything else", async () => {
  const { voice, ctl } = await bound([""]);
  ctl.listen();
  assert.equal(voice.listens.length, 1); // 같은 차례(동기)에 불림
});

test("reading done with a bound field goes ready when a press is needed", async () => {
  const { voice, ctl } = await bound([""]);
  ctl.say({}, "q", ["질문"], "소크라테스");
  voice.speaks[0].finish("done");
  await tick();
  assert.equal(ctl.state().phase, "ready");
  assert.equal(voice.listens.length, 0);
});

test("needsPress false starts listening after reading", async () => {
  const { voice, ctl } = await bound([""], {}, { needsPress: false });
  ctl.say({}, "q", ["질문"], "소크라테스");
  voice.speaks[0].finish("done");
  await tick();
  assert.equal(voice.listens.length, 1);
});

test("bind while reading keeps reading", async () => {
  const env = await setup();
  env.ctl.say({}, "q", ["질문"], "소크라테스");
  env.ctl.bind({ fields: fieldsOf([""]), onSubmit() {} });
  assert.equal(env.ctl.state().phase, "reading");
});

test("off switch while listening stops listening", async () => {
  const { voice, ctl } = await bound([""]);
  ctl.listen();
  await tick();
  ctl.setEnabled(false);
  assert.equal(voice.stopListens, 1);
  assert.equal(ctl.state().phase, "idle");
});

// ---------- 검토 뒤 고침 ----------
test("a redraw that says the same thing keeps the reading going", async () => {
  const { voice, ctl } = await setup();
  const owner = {};
  ctl.say(owner, "p0:pick", ["문제"], "오답 탐정");
  ctl.reset();
  ctl.say(owner, "p0:pick", ["문제"], "오답 탐정");
  ctl.settle();
  assert.equal(voice.stops, 0);
  assert.equal(voice.speaks.length, 1);
  assert.equal(ctl.state().phase, "reading");
  voice.speaks[0].finish("done");
  await tick();
  assert.equal(ctl.state().phase, "idle");
});

test("a claimed reading shows reading to the new screen's row", async () => {
  const { voice, ctl } = await setup();
  const owner = {};
  ctl.say(owner, "why", ["왜"], "오답 탐정");
  ctl.reset();
  const seen = [];
  ctl.bind({ fields: fieldsOf([""]), onSubmit() {} });
  ctl.subscribe((s) => seen.push(s.phase));
  ctl.say(owner, "why", ["왜"], "오답 탐정");
  ctl.settle();
  assert.deepEqual(seen, ["reading"]);
  voice.speaks[0].finish("done");
  await tick();
  assert.equal(ctl.state().phase, "ready");
});

test("settle without a redraw claim stops the reading once", async () => {
  const { voice, ctl } = await setup();
  ctl.say({}, "a", ["하나"], "소크라테스");
  ctl.reset();
  ctl.reset();
  ctl.settle();
  ctl.settle();
  assert.equal(voice.stops, 1);
});

test("a new reading after reset is not stopped by settle", async () => {
  const { voice, ctl } = await setup();
  const owner = {};
  ctl.say(owner, "a", ["하나"], "소크라테스");
  ctl.reset();
  ctl.say(owner, "b", ["둘"], "소크라테스");
  ctl.settle();
  assert.equal(voice.stops, 0);
  assert.equal(voice.speaks.length, 2);
  assert.equal(ctl.state().phase, "reading");
});

test("off switch while reading stops at once", async () => {
  const { voice, ctl } = await setup();
  ctl.say({}, "a", ["하나"], "소크라테스");
  ctl.setEnabled(false);
  assert.equal(voice.stops, 1);
});

test("a reading refused for want of a press toasts once and keeps repeat", async () => {
  const { voice, ctl, toasts } = await setup();
  const owner = {};
  ctl.say(owner, "a", ["하나"], "소크라테스");
  voice.speaks[0].finish("gesture");
  await tick();
  assert.deepEqual(toasts, ["소리를 다시 들으려면 다시 듣기를 눌러 주세요."]);
  assert.equal(ctl.state().phase, "idle");
  ctl.say(owner, "b", ["둘"], "소크라테스");
  voice.speaks[1].finish("gesture");
  await tick();
  assert.equal(toasts.length, 1);
  ctl.repeat();
  assert.deepEqual(voice.speaks[2].lines, ["둘"]);
  voice.speaks[2].finish("done");
  await tick();
  ctl.say(owner, "c", ["셋"], "소크라테스");
  voice.speaks[3].finish("gesture");
  await tick();
  assert.equal(toasts.length, 2);
});

test("an unsettled guess waits one extra pause at most", async () => {
  const { voice, ctl, clock, values } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onFinal("의병");
  voice.h.onPartial("운동");
  await clock.advance(1500);
  assert.equal(ctl.state().phase, "listening");
  await clock.advance(1500);
  assert.equal(voice.stopListens, 1);
  assert.equal(ctl.state().phase, "countdown");
  assert.equal(values[0], "의병");
});

test("words flushed by stop do not push back the countdown", async () => {
  const { voice, ctl, clock, submits } = await bound([""]);
  voice.stopListening = () => { voice.stopListens++; voice.h.onFinal(" 운동"); voice.h.onPartial(""); return Promise.resolve(); };
  ctl.listen();
  await tick();
  voice.h.onFinal("의병");
  await clock.advance(1500);
  assert.equal(ctl.state().phase, "countdown");
  await clock.advance(2500);
  assert.deepEqual(submits, [["의병 운동"]]);
  await clock.advance(5000);
  assert.equal(submits.length, 1);
});

test("resume during the countdown appends to the same field", async () => {
  const { voice, ctl, clock, submits, values } = await bound([""]);
  ctl.listen();
  await tick();
  voice.h.onFinal("의병이");
  await clock.advance(1500);
  assert.equal(ctl.state().phase, "countdown");
  ctl.resume();
  assert.equal(voice.listens.length, 2);
  assert.equal(ctl.state().phase, "listening");
  await clock.advance(5000 - 1);
  assert.equal(submits.length, 0);
  voice.h.onFinal("일본군과 싸웠어요");
  await clock.advance(1500);
  assert.equal(values[0], "의병이 일본군과 싸웠어요");
  assert.equal(ctl.state().phase, "countdown");
  await clock.advance(2500);
  assert.deepEqual(submits, [["의병이 일본군과 싸웠어요"]]);
});

test("resume in several fields continues the field just filled", async () => {
  const { voice, ctl, clock, values } = await bound(["", "", ""], { multi: true, pauseMs: 2500 });
  ctl.listen();
  await tick();
  voice.h.onFinal("하나");
  await clock.advance(2500);
  voice.h.onFinal("둘");
  await clock.advance(2500);
  voice.h.onFinal("셋");
  await clock.advance(2500);
  assert.equal(ctl.state().phase, "countdown");
  ctl.resume();
  voice.h.onFinal("더");
  await clock.advance(2500);
  assert.deepEqual(values, ["하나", "둘", "셋 더"]);
  assert.equal(ctl.state().phase, "countdown");
});

module.exports = { fakeClock, fakeVoice, memStore, tick, setup };
