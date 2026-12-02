// 소리로 읽기 부품: 브라우저 안의 목소리 엔진(core/supertonic.js)으로 글을 문장마다 소리로 만들어 차례로 틉니다.
// 첫 문장을 트는 동안 다음 문장을 만들어, 기다림이 첫 문장만큼으로 줄어듭니다.
// 아티팩트판과 웹앱이 함께 씁니다(Claude 전용 목소리를 쓰지 않음).
// 결과: "done" 다 읽음 · "stopped" 멈춤/새 읽기 · "off" 엔진을 못 불러옴 · "failed" 만들기 실패 · "gesture" 누름이 있어야 소리가 남
(function (root) {
  const SPEED = 1.05;                      // 엔진 기본 빠르기
  const STEPS = { webgpu: 8, wasm: 4 };    // 다듬는 횟수: 그래픽 기능이 없으면 줄여서 덜 기다리게
  const GAP_SEC = 0.15;                    // 문장 사이 쉼

  function createSpeaker({ loadEngine, player }) {
    let enginePromise = null;
    let gen = 0;
    const engine = () => (enginePromise ||= Promise.resolve().then(loadEngine).catch((e) => {
      if (typeof console !== "undefined") console.warn("목소리 엔진을 불러오지 못했어요", e);
      return null;
    }));

    async function speak(lines, voice) {
      const my = ++gen;
      player.stop();
      const eng = await engine();
      if (!eng) return "off";
      if (my !== gen) return "stopped";
      const parts = (lines || []).filter((l) => l && String(l).trim())
        .flatMap((l) => eng.sentences(String(l))).filter((t) => t && t.trim());
      const opts = { speed: SPEED, steps: STEPS[eng.backend] || STEPS.wasm };
      let playing = null;
      const after = async () => {
        const r = await playing;
        if (my !== gen) return "stopped";
        return r === "ended" ? null : r === "gesture" ? "gesture" : "stopped";
      };
      try {
        for (const t of parts) {
          const wav = await eng.synth(t, voice, opts);
          if (my !== gen) return "stopped";
          if (playing) { const r = await after(); if (r) return r; }
          playing = player.play(wav, eng.sampleRate);
        }
        if (playing) { const r = await after(); if (r) return r; }
      } catch (e) {
        if (typeof console !== "undefined") console.warn("소리를 만들지 못했어요", e);
        return my === gen ? "failed" : "stopped";
      }
      return my === gen ? "done" : "stopped";
    }

    function stop() { gen++; player.stop(); }

    return {
      speak, stop,
      preload() { engine(); },
      unlock() { if (player.unlock) player.unlock(); },
    };
  }

  // Web Audio 로 트는 부분(브라우저 전용). 소리는 사람이 페이지를 한 번이라도 누른 뒤에만 납니다.
  function webAudioPlayer() {
    let ctx = null;
    const live = new Set();
    const getCtx = () => {
      if (!ctx) { const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return null; ctx = new AC(); }
      return ctx;
    };
    return {
      unlock() { const c = getCtx(); if (c && c.state === "suspended") c.resume().catch(() => {}); },
      async play(wav, sampleRate) {
        const c = getCtx();
        if (!c) return "stopped";
        if (c.state === "suspended") {
          try { await Promise.race([c.resume(), new Promise((r) => setTimeout(r, 400))]); } catch { /* 누름 없음 */ }
          if (c.state !== "running") return "gesture";
        }
        const pad = Math.round(GAP_SEC * sampleRate);
        const buf = c.createBuffer(1, wav.length + pad, sampleRate);
        buf.copyToChannel(wav, 0);
        const src = c.createBufferSource();
        src.buffer = buf;
        src.connect(c.destination);
        return new Promise((resolve) => {
          const entry = { src, stopped: false };
          entry.done = (r) => { live.delete(entry); resolve(r); };
          live.add(entry);
          src.onended = () => entry.done(entry.stopped ? "stopped" : "ended");
          src.start();
        });
      },
      stop() {
        for (const e of [...live]) { e.stopped = true; try { e.src.stop(); } catch { /* 이미 끝남 */ } e.done("stopped"); }
      },
    };
  }

  const SokVoiceSpeaker = { SPEED, STEPS, createSpeaker, webAudioPlayer };
  if (typeof module !== "undefined" && module.exports) module.exports = SokVoiceSpeaker;
  else root.SokVoiceSpeaker = SokVoiceSpeaker;
})(this);
