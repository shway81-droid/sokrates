// 아티팩트판 음성 연결부(SokVoice). 듣기는 claude.ai 의 dictation(말→글)을 쓰고,
// 읽기는 브라우저 안의 목소리 엔진(core/voice-speaker.js + core/supertonic.js)이 맡습니다.
// 웹앱에도 같은 목소리를 써야 해서 claude.ai 의 tts 는 쓰지 않습니다.
// dictation 을 못 쓰는 곳(조직 밖·사파리·휴대폰 앱)에서는 타자로 씁니다(core/voice-turn.js 가 판단).
(function (root) {
  const codeOf = (e) => (e && e.code) || "upstream_error";

  function createClaudeVoice(use, speaker) {
    let dictation = null;
    let noLang = false;   // "ko" 로 안 되면 다음 누름부터 언어를 빼고 시작합니다
    let unsubs = [];

    const get = (name) => Promise.resolve().then(() => use(name)).catch(() => null);
    const ready = get("dictation").then((d) => {
      dictation = d || null;
      return { canListen: !!dictation, canSpeak: !!speaker };
    });

    function speak(lines, voiceName) {
      if (!speaker) return Promise.resolve("off");
      return speaker.speak(lines, voiceName);
    }

    async function stopSpeaking() {
      if (speaker) speaker.stop();
    }

    // 사람의 누름에서 곧바로 불립니다: dictation.start 를 이 함수의 첫 일로 부릅니다(그 앞에 await 없음).
    function listen(h) {
      if (!dictation) return Promise.resolve("off");
      const withLang = !noLang;
      const started = dictation.start(withLang ? { language: "ko" } : undefined);
      if (speaker) speaker.preload(); // 첫 대답을 읽을 목소리를 미리 불러 둡니다
      unsubs.forEach((u) => u());
      let live = false; // listening 이 된 뒤의 idle 만 '끝남'으로 알립니다
      unsubs = [
        dictation.onPartial((e) => h.onPartial(e.text)),
        dictation.onFinal((e) => h.onFinal(e.text)),
        dictation.onState((e) => {
          if (e.state === "listening") live = true;
          if (e.state === "idle" && live) { live = false; h.onEnd(e.reason || "upstream_error"); }
        }),
      ];
      return Promise.resolve(started).then(() => "listening", (e) => {
        const c = codeOf(e);
        if (c === "unavailable" && withLang) { noLang = true; return "retry"; }
        if (c === "unavailable" || c === "not_granted") return "off";
        if (c === "rate_limited") return "limited";
        return "failed";
      });
    }

    async function stopListening() {
      if (!dictation) return;
      try { await dictation.stop(); } catch { /* 이미 멈춤 */ }
    }

    return { needsPress: true, ready, speak, stopSpeaking, listen, stopListening };
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { createClaudeVoice };
  else {
    // 목소리 엔진 파일은 이 아티팩트의 voice/ 아래에 함께 올라갑니다. 첫 누름 때 불러오기 시작합니다.
    const S = root.SokVoiceSpeaker, T = root.SokSupertonic;
    const speaker = S && T && root.ort
      ? S.createSpeaker({ loadEngine: () => T.load({ base: "voice/" }), player: S.webAudioPlayer() })
      : null;
    if (speaker && root.addEventListener) {
      const first = () => { speaker.unlock(); speaker.preload(); };
      root.addEventListener("pointerdown", first, { capture: true });
      root.addEventListener("keydown", first, { capture: true });
    }
    // window.claude 가 스크립트보다 늦게 생길 수 있어, 부를 때 찾습니다(없으면 null → 듣기 없음).
    root.SokVoice = createClaudeVoice((n) => (root.claude && root.claude.use ? root.claude.use(n) : null), speaker);
  }
})(this);
