// 말로 주고받기 공통 부품(DOM 없음). 화면은 이 부품만 부르고, 실제 소리는 연결부(SokVoice)가 맡습니다.
// 연결부 모양: { needsPress, ready, speak(lines, voiceName), stopSpeaking(), listen(handlers), stopListening() }
// 아티팩트판은 artifact/voice.js 가 연결부를 내고, 웹앱은 아직 연결부가 없어 이 부품을 쓰지 않습니다.
(function (root) {
  // 시간 값(밀리초). 시연해 보며 여기서만 고칩니다.
  const TIMING = { pauseMs: 1500, itemsPauseMs: 2500, explainPauseMs: 3000, countdownMs: 2500, idleMs: 8000, coolMs: 300000 };
  // 방법마다 다른 목소리
  const VOICE_OF = { "소크라테스": "M1", "모르는 친구": "M1", "오답 탐정": "M1" }; // Supertonic 목소리(세 방법 모두 M1)
  const STORE_KEY = "sok.voice";
  const MSG = {
    speakOff: "이 화면에서는 소리로 읽을 수 없어요. 글로 읽어 주세요.",
    speakLimited: "소리 읽기를 많이 써서 5분 동안 글로만 보여 드려요.",
    listenOff: "이 화면에서는 말로 넣을 수 없어요. 글로 적어 주세요.",
    listenLimited: "말하기를 많이 써서 5분 동안 글로 적어 주세요.",
    listenRetry: "한 번 더 눌러 주세요.",
    speakPress: "소리를 다시 들으려면 다시 듣기를 눌러 주세요.",
  };
  const blank = (t) => !t || !String(t).trim();

  const realClock = {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
  };
  const defaultStore = {
    get(k) { try { return typeof localStorage !== "undefined" ? localStorage.getItem(k) : null; } catch { return null; } },
    set(k, v) { try { if (typeof localStorage !== "undefined") localStorage.setItem(k, v); } catch { /* 저장이 막힌 브라우저 */ } },
  };

  function createController({ voice, clock = realClock, store = defaultStore, toast = () => {} }) {
    const cap = { listen: false, speak: false }; // 연결부가 되는지(ready 전에는 모두 false)
    const coolUntil = { listen: 0, speak: 0 };    // 한도에 걸려 쉬는 끝 시각
    let on = store.get(STORE_KEY) !== "off";
    let phase = "idle";
    let subscribers = [];
    let readGen = 0;      // 읽기마다 번호: reset·새 읽기 뒤 늦게 끝난 읽기를 무시합니다
    let lastRead = null;  // { lines, voiceName, id, owner }
    let reading = null;   // 지금 읽는 것 { id, owner }
    // 화면을 다시 그리는 사이(reset → 그리기 → settle)에 이어 읽을 수 있는 읽기. 새 화면이 같은 것을 말하면 이어 갑니다.
    let pending = null;   // { id, owner, claimed }
    let pressToasted = false; // '다시 듣기를 눌러 주세요'는 소리가 다시 날 때까지 한 번만
    const spoken = new WeakMap(); // owner(세션) → 읽은 열쇠들

    // 듣기 상태. target = { fields:[{get,set}], onSubmit, pauseMs?, multi? }
    let target = null;
    let fieldIndex = 0;
    let listenGen = 0;    // 듣기마다 번호: reset·새 듣기 뒤 늦게 온 글을 무시합니다
    let only = false;     // 칸 하나만 다시 말하기
    let committed = "";   // 확정된 글(지금 칸)
    let partial = "";     // 바뀌는 추측 글
    let needSep = false;  // 원래 칸 글 뒤에 처음 붙일 때 빈칸 하나
    let finishing = false;
    let waitedGuess = false; // 굳지 않은 추측 때문에 한 번 더 기다렸는지
    const timers = { pause: null, idle: null, countdown: null };

    const ctl = {};
    ctl.ready = Promise.resolve(voice.ready).then((r) => {
      cap.listen = !!(r && r.canListen);
      cap.speak = !!(r && r.canSpeak);
    }, () => {});

    const emit = () => { const s = ctl.state(); subscribers.slice().forEach((fn) => fn(s)); };
    const setPhase = (p) => { if (phase !== p) { phase = p; emit(); } };
    const resting = (kind) => clock.now() < coolUntil[kind];

    ctl.hasVoice = () => cap.listen || cap.speak;
    ctl.enabled = () => on;
    ctl.canSpeak = () => on && cap.speak && !resting("speak");
    ctl.canListen = () => on && cap.listen && !resting("listen");
    ctl.state = () => ({ phase, fieldIndex });
    ctl.subscribe = (fn) => { subscribers.push(fn); return () => { subscribers = subscribers.filter((f) => f !== fn); }; };

    ctl.setEnabled = (value) => {
      on = !!value;
      store.set(STORE_KEY, on ? "on" : "off");
      if (!on) { ctl.reset(); ctl.settle(); }
    };

    function read(lines, voiceName, id, owner) {
      const gen = ++readGen;
      lastRead = { lines, voiceName, id, owner };
      reading = { id, owner };
      pending = null; // 새 읽기가 앞의 읽기를 대신합니다
      setPhase("reading");
      Promise.resolve(voice.speak(lines, voiceName)).then((result) => {
        if (gen !== readGen) return; // 그사이 멈췄거나 새 읽기가 시작됨
        reading = null;
        if (result === "done") pressToasted = false;
        // 보는 사람이 플랫폼의 멈춤을 누른 뒤에는 누름 없이 읽을 수 없습니다. [다시 듣기]로 다시 엽니다.
        if (result === "gesture" && !pressToasted) { pressToasted = true; toast(MSG.speakPress); }
        if (result === "off") { if (cap.speak) toast(MSG.speakOff); cap.speak = false; }
        if (result === "limited") { coolUntil.speak = clock.now() + TIMING.coolMs; toast(MSG.speakLimited); }
        if (!target) return setPhase("idle");
        if (result === "done" && !voice.needsPress && ctl.canListen()) return ctl.listen();
        setPhase("ready");
      });
    }

    // ---------- 듣기 ----------
    function clearTimers() {
      Object.keys(timers).forEach((k) => { if (timers[k] != null) clock.clearTimeout(timers[k]); timers[k] = null; });
    }
    const field = () => target.fields[fieldIndex];
    const shown = () => (partial ? committed + (committed && !/^\s/.test(partial) ? " " : "") + partial : committed);
    const paint = () => { field().set(blank(committed) && !partial ? committed : shown().replace(/^\s+/, "")); };
    const allFilled = () => target.fields.every((f) => !blank(f.get()));

    function startIdle() {
      if (timers.idle != null) clock.clearTimeout(timers.idle);
      timers.idle = clock.setTimeout(onIdle, TIMING.idleMs);
    }
    function heard() {
      if (finishing) return; // 멈추는 중에 오는 마지막 글은 받기만 하고 시간을 다시 재지 않습니다
      if (timers.idle != null) { clock.clearTimeout(timers.idle); timers.idle = null; }
      if (timers.pause != null) clock.clearTimeout(timers.pause);
      timers.pause = clock.setTimeout(onPause, target.pauseMs != null ? target.pauseMs : TIMING.pauseMs);
    }
    // 듣기를 끊습니다(우리가 멈춤). 늦게 오는 글은 버립니다.
    function cut() {
      listenGen++;
      clearTimers();
      if (phase === "listening") voice.stopListening();
      finishing = false;
    }

    function onIdle() {
      timers.idle = null;
      cut();
      field().set(committed);
      setPhase("ready");
    }

    function onPause() {
      timers.pause = null;
      // 아직 굳지 않은 말이 있으면 한 번만 더 기다립니다(다음 칸으로 잘못 넘어가지 않게).
      // 그래도 남아 있으면(시끄러운 교실) 듣기를 멈춰 마지막 글을 이 칸에 받습니다.
      if (!blank(partial)) {
        if (!waitedGuess) { waitedGuess = true; heard(); return; }
        return finish();
      }
      if (target.multi && !only && !blank(committed)) {
        const next = target.fields.findIndex((f, i) => i > fieldIndex && blank(f.get()));
        if (next >= 0) {
          field().set(committed.replace(/^\s+/, ""));
          fieldIndex = next; committed = ""; partial = ""; needSep = false; waitedGuess = false;
          startIdle();
          emit();
          return;
        }
      }
      finish();
    }

    // 말을 멈춤: 마지막 글까지 받고, 칸이 다 찼으면 카운트다운, 아니면 기다림.
    async function finish() {
      const gen = listenGen;
      finishing = true;
      clearTimers();
      await voice.stopListening();
      if (gen !== listenGen) return;
      listenGen++;
      finishing = false;
      partial = "";
      field().set(committed.replace(/^\s+/, ""));
      if (!allFilled()) return setPhase("ready");
      setPhase("countdown");
      timers.countdown = clock.setTimeout(() => { timers.countdown = null; ctl.sendNow(); }, TIMING.countdownMs);
    }

    function failListen(result) {
      if (result === "retry") toast(MSG.listenRetry);
      if (result === "off") { if (cap.listen) toast(MSG.listenOff); cap.listen = false; }
      if (result === "limited") { coolUntil.listen = clock.now() + TIMING.coolMs; toast(MSG.listenLimited); }
      setPhase("ready");
    }

    ctl.bind = (t) => {
      target = t;
      fieldIndex = 0;
      if (phase !== "reading") setPhase("ready");
    };

    // 꼭 사람의 누름에서 곧바로 부릅니다. 연결부 listen 을 await 없이 이 차례 안에서 부릅니다.
    ctl.listen = ({ index, only: onlyOne = false } = {}) => {
      if (!target || !ctl.canListen()) return;
      clearTimers();
      const gen = ++listenGen;
      finishing = false;
      let idx = index;
      if (idx == null) { idx = target.fields.findIndex((f) => blank(f.get())); if (idx < 0) idx = 0; }
      fieldIndex = idx;
      only = onlyOne;
      if (only) target.fields[idx].set("");
      committed = target.fields[idx].get() || "";
      partial = "";
      waitedGuess = false;
      needSep = !blank(committed);
      const handlers = {
        onPartial(t) { if (gen !== listenGen) return; partial = t || ""; paint(); heard(); },
        onFinal(t) {
          if (gen !== listenGen) return;
          t = t || "";
          if (blank(committed)) committed = t.replace(/^\s+/, "");
          else committed += needSep && !/^\s/.test(t) ? ` ${t}` : t;
          needSep = false;
          partial = "";
          waitedGuess = false;
          paint();
          heard();
        },
        onEnd(reason) {
          if (gen !== listenGen || finishing) return;
          listenGen++;
          clearTimers();
          partial = "";
          field().set(committed);
          if (reason === "rate_limited") return failListen("limited");
          if (reason === "not_granted" || reason === "unavailable") return failListen("off");
          setPhase("ready");
        },
      };
      const started = voice.listen(handlers);
      if (phase === "reading") { readGen++; reading = null; voice.stopSpeaking(); }
      pending = null;
      setPhase("listening");
      emit();
      startIdle();
      Promise.resolve(started).then((result) => {
        if (gen !== listenGen || result === "listening") return;
        listenGen++;
        clearTimers();
        failListen(result);
      });
    };

    ctl.retry = () => {
      if (!target) return;
      cut();
      if (target.multi) target.fields.forEach((f) => f.set(""));
      else target.fields[0].set("");
      ctl.listen();
    };

    // 카운트다운 중에 "더 말할 게 있어요": 방금 채운 칸 뒤에 이어 듣습니다(누름에서 곧바로 부름).
    ctl.resume = () => {
      if (!target) return;
      ctl.listen({ index: fieldIndex });
    };

    ctl.sendNow = () => {
      if (!target) return;
      const t = target;
      cut();
      setPhase("idle");
      t.onSubmit();
    };

    ctl.userTyped = () => {
      if (phase !== "countdown" && phase !== "listening") return;
      cut();
      setPhase("ready");
    };

    ctl.say = (owner, key, lines, who) => {
      if (!ctl.canSpeak() || !lines || !lines.length) return;
      const id = `${key}|${lines.join("\n")}`;
      let seen = spoken.get(owner);
      if (!seen) { seen = new Set(); spoken.set(owner, seen); }
      if (seen.has(id)) {
        // 다시 그린 화면이 지금 읽는 것을 또 말하면 끊지 않고 이어 갑니다.
        if (pending && pending.owner === owner && pending.id === id) { pending.claimed = true; setPhase("reading"); }
        return;
      }
      seen.add(id);
      read(lines, VOICE_OF[who] || "M1", id, owner);
    };

    ctl.repeat = () => { if (lastRead && ctl.canSpeak()) read(lastRead.lines, lastRead.voiceName, lastRead.id, lastRead.owner); };

    ctl.stopReading = () => {
      readGen++;
      reading = null;
      pending = null;
      voice.stopSpeaking();
      if (phase === "reading") setPhase(target ? "ready" : "idle");
    };

    // 화면을 바꾸기 전에 부릅니다. 읽기는 바로 끊지 않고, 새 화면을 그린 뒤 settle 에서 정합니다.
    ctl.reset = () => {
      if (reading && !pending) pending = { id: reading.id, owner: reading.owner, claimed: false };
      else if (pending) pending.claimed = false;
      cut();
      target = null;
      fieldIndex = 0;
      subscribers = [];
      phase = "idle";
    };

    // 새 화면을 다 그린 뒤 부릅니다. 새 화면이 이어 말하지 않은 읽기는 여기서 멈춥니다.
    ctl.settle = () => {
      const p = pending;
      pending = null;
      if (!p || p.claimed) return;
      readGen++;
      reading = null;
      voice.stopSpeaking();
    };

    return ctl;
  }

  const SokVoiceTurn = { TIMING, VOICE_OF, createController };
  if (typeof module !== "undefined" && module.exports) module.exports = SokVoiceTurn;
  else root.SokVoiceTurn = SokVoiceTurn;
})(this);
