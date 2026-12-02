const test = require("node:test");
const assert = require("node:assert/strict");
const { createSpeaker, SPEED, STEPS } = require("./load").load("core/voice-speaker.js");

const tick = () => new Promise((r) => setImmediate(r));

// 가짜 엔진: synth 는 테스트가 done(i) 로 끝냅니다. hold=false 면 바로 끝납니다.
function fakeEngine({ backend = "webgpu", hold = false, fail = null } = {}) {
  const e = {
    backend, sampleRate: 100, calls: [], pending: [],
    sentences: (t) => t.split("|"),
    synth(text, voice, opts) {
      e.calls.push({ text, voice, opts });
      if (fail) return Promise.reject(new Error(fail));
      const wav = new Float32Array(10);
      if (!hold) return Promise.resolve(wav);
      return new Promise((r) => e.pending.push(() => r(wav)));
    },
    done(i = 0) { e.pending.splice(i, 1)[0](); },
  };
  return e;
}
// 가짜 소리 틀기: play 는 테스트가 end() 로 끝냅니다. hold=false 면 바로 끝납니다.
function fakePlayer({ hold = false, result = "ended" } = {}) {
  const p = {
    plays: [], stops: 0, unlocks: 0, open: [],
    play(wav, sr) {
      p.plays.push({ n: wav.length, sr });
      if (!hold) return Promise.resolve(result);
      return new Promise((r) => p.open.push(r));
    },
    end() { p.open.shift()("ended"); },
    stop() { p.stops++; p.open.splice(0).forEach((r) => r("stopped")); },
    unlock() { p.unlocks++; },
  };
  return p;
}
function setup({ engine = fakeEngine(), player = fakePlayer(), load } = {}) {
  let loads = 0;
  const sp = createSpeaker({ loadEngine: load || (() => { loads++; return Promise.resolve(engine); }), player });
  return { sp, engine, player, loads: () => loads };
}

test("constants: normal pace, more smoothing with graphics", () => {
  assert.equal(SPEED, 1.05);
  assert.deepEqual(STEPS, { webgpu: 8, wasm: 4 });
});

test("speak makes each sentence in the voice and plays them in order", async () => {
  const { sp, engine, player } = setup();
  assert.equal(await sp.speak(["가|나", "다"], "M1"), "done");
  assert.deepEqual(engine.calls.map((c) => c.text), ["가", "나", "다"]);
  assert.ok(engine.calls.every((c) => c.voice === "M1" && c.opts.speed === 1.05 && c.opts.steps === 8));
  assert.equal(player.plays.length, 3);
  assert.equal(player.plays[0].sr, 100);
});

test("slow computers smooth fewer times", async () => {
  const { sp, engine } = setup({ engine: fakeEngine({ backend: "wasm" }) });
  await sp.speak(["가"], "M1");
  assert.equal(engine.calls[0].opts.steps, 4);
});

test("the first sentence plays while the next is being made", async () => {
  const engine = fakeEngine({ hold: true });
  const player = fakePlayer({ hold: true });
  const { sp } = setup({ engine, player });
  const done = sp.speak(["가|나"], "M1");
  await tick();
  engine.done();
  await tick();
  assert.equal(player.plays.length, 1);
  assert.equal(engine.calls.length, 2); // 첫 문장을 트는 동안 둘째 문장을 만듦
  engine.done();
  await tick();
  assert.equal(player.plays.length, 1); // 첫 문장이 끝나야 둘째를 틂
  player.end();
  await tick();
  assert.equal(player.plays.length, 2);
  player.end();
  assert.equal(await done, "done");
});

test("stop while making returns stopped and plays nothing", async () => {
  const engine = fakeEngine({ hold: true });
  const { sp, player } = setup({ engine });
  const done = sp.speak(["가|나"], "M1");
  await tick();
  sp.stop();
  engine.done();
  assert.equal(await done, "stopped");
  assert.equal(player.plays.length, 0);
});

test("stop while playing stops the sound", async () => {
  const player = fakePlayer({ hold: true });
  const { sp } = setup({ player });
  const done = sp.speak(["가|나"], "M1");
  await tick(); await tick();
  sp.stop();
  assert.equal(await done, "stopped");
  assert.ok(player.stops >= 1);
  assert.equal(player.plays.length, 1);
});

test("a new speak replaces the one speaking", async () => {
  const player = fakePlayer({ hold: true });
  const { sp } = setup({ player });
  const first = sp.speak(["가"], "M1");
  await tick(); await tick();
  const second = sp.speak(["나"], "M1");
  assert.equal(await first, "stopped");
  await tick(); await tick();
  player.end();
  assert.equal(await second, "done");
});

test("the engine loads once, only when first needed or preloaded", async () => {
  const { sp, loads } = setup();
  assert.equal(loads(), 0);
  sp.preload();
  sp.preload();
  await sp.speak(["가"], "M1");
  await sp.speak(["나"], "M1");
  assert.equal(loads(), 1);
});

test("an engine that cannot load gives off and is not tried again", async () => {
  let loads = 0;
  const { sp } = setup({ load: () => { loads++; return Promise.reject(new Error("메모리 부족")); } });
  assert.equal(await sp.speak(["가"], "M1"), "off");
  assert.equal(await sp.speak(["나"], "M1"), "off");
  assert.equal(loads, 1);
});

test("a failed sentence gives failed", async () => {
  const { sp } = setup({ engine: fakeEngine({ fail: "계산 실패" }) });
  assert.equal(await sp.speak(["가"], "M1"), "failed");
});

test("sound the browser will not play yet asks for a press", async () => {
  const { sp } = setup({ player: fakePlayer({ result: "gesture" }) });
  assert.equal(await sp.speak(["가"], "M1"), "gesture");
});

test("blank lines are skipped", async () => {
  const { sp, engine } = setup();
  assert.equal(await sp.speak(["", "  ", "가"], "M1"), "done");
  assert.deepEqual(engine.calls.map((c) => c.text), ["가"]);
});
