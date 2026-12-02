# 말로 주고받기 (아티팩트판) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 아티팩트판에서 AI의 말은 소리로 듣고 학생의 답은 말로 넣어, 대화하듯 주고받게 합니다.

**Architecture:** 화면은 공통 음성 부품(`core/voice-turn.js`, DOM 없는 상태 흐름)만 부르고, 실제 소리는 연결부(`artifact/voice.js`, claude.ai `dictation`·`tts`)가 맡습니다. `core/parts.js`가 부품을 버튼·상태 글로 화면에 붙이고, `core/app.js`가 부품을 만들어 `kit.voice`로 건넵니다. 웹앱 `index.html`은 두 파일을 싣지 않으므로 `kit.voice`가 `null`이고 지금과 똑같이 동작합니다.

**Tech Stack:** 브라우저 바닐라 JS(IIFE + `module.exports` 겸용), Node 내장 테스트(`node:test`), claude.ai 아티팩트 계약 0.2.99.

**Spec:** `docs/superpowers/specs/2026-12-01-voice-conversation-design.md`

## Global Constraints

- 모든 명령은 `app/`에서 실행합니다. 테스트: `node --test tests/*.test.js` (시작 시 407개 통과).
- 웹앱 `index.html`, `tests/views.html`, AI 엔진 파일(`methods/elenchus.js`, `methods/friend.js`, `methods/detective.js`, `artifact/elenchus.js`, `core/llm.js`, `artifact/llm.js`)은 바꾸지 않습니다.
- 음성을 못 쓰면(`SokVoice` 없음, `claude.use()`가 `null`, 소리 끔) 화면은 지금 HTML과 똑같아야 합니다.
- 소리로 읽지 않는 것: 선생님 도움말, 문답 기록, 교과서 내용, 정답 문장 표시.
- 화면 글은 지금처럼 해요체입니다. 학생 이름, 교과서 본문은 어디에도 저장하지 않습니다.
- 브라우저 파일 모양: `(function (root) { ... if (typeof module !== "undefined" && module.exports) module.exports = X; else root.X = X; })(this);`
- 커밋과 푸시는 사용자님이 말씀하실 때만 합니다. 각 작업 끝의 "커밋" 단계는 사용자님이 허락하신 경우에만 실행합니다.
- 마이크 허용 창은 사용자님이 직접 누릅니다. 대신 누르지 않습니다.
- 시간 값(스펙 5.2): 멈춤 판단 1.5초, 엘렌코스 세 칸 2.5초, 모르는 친구 설명 3초, 카운트다운 2.5초, 무응답 8초, 한도 쉼 5분.
- 목소리(스펙 5.3): 소크라테스 `rounded`, 모르는 친구 `airy`, 오답 탐정 `glassy`. 읽기 언어 `"ko"`.

## Review Focus

1. 듣는 중에 [바로 정리하기]·[다음 학생]·[처음으로]를 누르면, 늦게 도착한 말이 다음 화면 칸에 들어가면 안 됩니다 → Task 2 `late words after reset are ignored`.
2. 아무 말 없이 멈추면 빈 답을 보내면 안 됩니다 → Task 2 `empty speech never submits`.
3. 설정을 열었다 닫으면 같은 화면이 다시 그려지는데, 질문을 처음부터 다시 읽으면 안 됩니다 → Task 1 `same key in same session is read once`.
4. 카운트다운 중 Enter나 [지금 보내기]로 보낸 뒤 카운트다운이 또 보내면 안 됩니다(두 번 보냄) → Task 2 `sendNow cancels the countdown`.
5. `dictation.start()`가 누름에서 곧바로 불리지 않으면 거절됩니다 → Task 3 `start is called synchronously`.

---

### Task 1: 공통 부품 — 읽기, 한 번만 읽기, 켜고 끄기, 한도 쉼

**Files:**
- Create: `app/core/voice-turn.js`
- Test: `app/tests/voice-turn.test.js`

**Interfaces:**
- Consumes: 연결부 모양(Task 3이 만듦, 여기서는 가짜로 시험)
  ```
  voice = {
    needsPress: boolean,
    ready: Promise<{ canListen: boolean, canSpeak: boolean }>,
    speak(lines: string[], voiceName: string): Promise<"done"|"stopped"|"failed"|"limited"|"off">,   // 거절하지 않음
    stopSpeaking(): Promise<void>,
    listen(h: { onPartial(text), onFinal(text), onEnd(reason) }): Promise<"listening"|"retry"|"failed"|"limited"|"off">,
    stopListening(): Promise<void>,   // 마지막 글이 onFinal 로 다 온 뒤 끝남
  }
  ```
- Produces: `SokVoiceTurn = { TIMING, VOICE_OF, createController }`
  - `TIMING = { pauseMs: 1500, itemsPauseMs: 2500, explainPauseMs: 3000, countdownMs: 2500, idleMs: 8000, coolMs: 300000 }`
  - `VOICE_OF = { "소크라테스": "rounded", "모르는 친구": "airy", "오답 탐정": "glassy" }`
  - `createController({ voice, clock?, store?, toast? })` → `ctl`
    - `clock = { now(), setTimeout(fn, ms), clearTimeout(id) }` (기본: 실제 시계)
    - `store = { get(k), set(k, v) }` (기본: localStorage, 실패해도 무시), 키 `"sok.voice"`, 끔이면 값 `"off"`
    - `toast(msg)` (기본: 아무것도 안 함)
  - `ctl.ready: Promise<void>` · `ctl.hasVoice(): boolean`(연결부가 듣기나 읽기 중 하나라도 됨)
  - `ctl.enabled(): boolean` · `ctl.setEnabled(on: boolean)`(끄면 `reset()`)
  - `ctl.canSpeak(): boolean` · `ctl.canListen(): boolean` (기능 있음 && 켬 && 한도 쉼 아님)
  - `ctl.state(): { phase: "idle"|"reading"|"ready"|"listening"|"countdown", fieldIndex: number }`
  - `ctl.subscribe(fn): () => void` — 상태가 바뀔 때마다 `fn(ctl.state())`
  - `ctl.say(owner: object, key: string, lines: string[], who: string): void`
  - `ctl.repeat(): void` — 마지막으로 읽은 줄을 다시 읽음(한 번만 읽기 검사 없이)
  - `ctl.stopReading(): void`
  - `ctl.reset(): void` — 읽기·듣기·타이머를 멈추고, 묶인 칸을 풀고, 구독자를 모두 지우고 `idle`

- [ ] **Step 1: 실패하는 테스트 쓰기** — 가짜 연결부(`speak` 호출을 기록하고 결과를 손으로 풀어 주는 promise), 가짜 시계(`advance(ms)`), 메모리 store로:

```js
test("say reads lines in the who's voice and goes back to idle", async () => {
  // ctl.say(owner, "talk:0", ["질문"], "소크라테스") → voice.speak(["질문"], "rounded") 한 번, state().phase === "reading"
  // speak 가 "done" 으로 풀리면 phase === "idle" (묶인 칸 없음)
});
test("same key in same session is read once", ...);          // 같은 owner·key·글 두 번 → speak 한 번
test("same key in a new session is read again", ...);         // owner 가 다르면 다시 읽음
test("same key with different text is read again", ...);      // 열쇠에 글이 포함됨
test("repeat reads the last lines again", ...);
test("off switch: say does nothing and setting is stored", ...); // setEnabled(false) → store "sok.voice" === "off", say → speak 0번
test("starts off when store says off", ...);
test("speak 'off' disables reading for the page and toasts once", ...);
test("speak 'limited' rests reading for coolMs then allows again", ...); // advance(300000) 전에는 say 무시, 뒤에는 읽음; toast 한 번
test("reset stops reading and clears subscribers", ...);       // voice.stopSpeaking 불림, subscribe 한 fn 이 reset 뒤 안 불림
test("no voice capability: hasVoice false, say no-op", ...);   // ready 가 {canListen:false, canSpeak:false}
```

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/voice-turn.test.js` · Expected: FAIL (`Cannot find module .../core/voice-turn.js`)

- [ ] **Step 3: `core/voice-turn.js` 에 위 Produces 를 구현** — 한 번만 읽기는 `WeakMap<owner, Set<string>>`, 열쇠는 `` `${key}|${lines.join("\n")}` ``. `say`는 읽는 중이면 바꿔 읽습니다(연결부가 앞 읽기를 대체). `ready` 전에 불린 `say`는 무시합니다.

- [ ] **Step 4: 통과 확인** — Run: `node --test tests/voice-turn.test.js` · Expected: PASS. 이어서 `node --test tests/*.test.js` · Expected: 모두 PASS

- [ ] **Step 5: 커밋(허락하신 경우)** — `git add app/core/voice-turn.js app/tests/voice-turn.test.js` · `feat: 말로 주고받기 공통 부품 — 읽기`

---

### Task 2: 공통 부품 — 듣기, 멈춤, 카운트다운, 세 칸 차례 채우기

**Files:**
- Modify: `app/core/voice-turn.js`
- Test: `app/tests/voice-turn.test.js`

**Interfaces:**
- Consumes: Task 1의 `ctl`
- Produces (ctl에 더함):
  - `ctl.bind(target): void` — `target = { fields: Array<{ get(): string, set(text: string): void }>, onSubmit(): void, pauseMs?: number, multi?: boolean }`. 읽는 중이면 읽기를 이어 가고, 아니면 `ready`. 읽기가 `"done"`으로 끝났을 때 칸이 묶여 있으면 `voice.needsPress ? "ready" : listen()`.
  - `ctl.listen(opts?: { index?: number, only?: boolean }): void` — **반드시 첫 줄에서 `voice.listen()`을 부름**(await 없이). 시작 칸: `index`가 있으면 그 칸(`only`면 그 칸을 비우고 그 칸만), 없으면 첫 빈 칸(없으면 0).
  - `ctl.retry(): void` — `multi`면 모든 칸, 아니면 첫 칸을 비우고 `listen()`
  - `ctl.sendNow(): void` — 듣기·카운트다운을 멈추고 `onSubmit()` 한 번
  - `ctl.userTyped(): void` — 카운트다운이면 멈추고 `ready`(저절로 보내지 않음)

동작(스펙 5.2, 5.3.1):
- 칸 글 = 확정 글 + 임시 글. 확정 글은 듣기 시작 때 그 칸의 글에서 출발하고, `onFinal` 글을 그대로 이어 붙입니다(칸이 비었으면 앞 빈칸 제거). 임시 글은 `onPartial`마다 바꿔 끼웁니다(앞에 빈칸이 필요하면 하나).
- 글이 올 때마다 멈춤 타이머(`target.pauseMs ?? TIMING.pauseMs`)를 다시 겁니다. 듣기 시작 뒤 `idleMs` 동안 글이 하나도 없으면 `stopListening()` 하고 `ready`.
- 멈춤: `multi && !only` 이고 지금 칸 뒤에 빈 칸이 있으면 다음 빈 칸으로 넘어가 계속 듣습니다(`fieldIndex` 바뀜). 아니면 `await voice.stopListening()` → 칸을 확정 글로 → 모든 칸이 비었으면 `ready`, 아니면 `countdown` 후 `countdownMs` 뒤 `sendNow()`.
- 우리가 멈춘 것이 아닌 `onEnd`: `viewer_stopped`·`hidden`·기타 → `ready`(글은 둠). `rate_limited` → 듣기 `coolMs` 쉼 + toast 한 번. `not_granted`·`unavailable` → 이 페이지에서 듣기 끔 + toast 한 번.
- `listen()` 결과: `"retry"` → toast `"한 번 더 눌러 주세요"` 후 `ready`. `"limited"`·`"off"`는 위와 같음. `"failed"` → `ready`.
- `listen()`이 읽는 중에 불리면 `stopSpeaking()`도 부릅니다(기다리지 않음).
- `reset()` 뒤에는 연결부가 늦게 보내는 `onPartial`·`onFinal`·`onEnd`를 모두 무시합니다(듣기마다 세대 번호).

- [ ] **Step 1: 실패하는 테스트 쓰기** — 가짜 연결부의 `listen(h)`는 `h`를 잡아 두고 테스트가 `h.onPartial("…")`, `h.onFinal("…")`를 부릅니다. `stopListening()`은 곧바로 풀립니다.

```js
test("pause then countdown then submit once", ...);   // onFinal("을사늑약") → advance(1500) → phase "countdown" → advance(2500) → onSubmit 1번, 칸 "을사늑약"
test("partial text shows and is replaced", ...);      // 빈 칸: onPartial("을사") → "을사"; onPartial("을사늑약") → "을사늑약"; onPartial("") 뒤 onFinal("을사늑약") → "을사늑약"; 이어서 onPartial("때문") → "을사늑약 때문"
test("final joins after typed text", ...);            // 칸 "처음" 에서 시작, onFinal(" 생각") → "처음 생각"
test("empty speech never submits", ...);              // listen → advance(8000) → phase "ready", onSubmit 0번
test("retry clears and listens again", ...);
test("sendNow cancels the countdown", ...);           // countdown 중 sendNow → onSubmit 1번, advance(5000) 뒤에도 1번
test("typing cancels the countdown", ...);            // countdown 중 userTyped → phase "ready", advance(5000) 뒤 onSubmit 0번
test("multi fills fields in order on pauses", ...);   // multi, pauseMs 2500: onFinal("가") advance(2500) onFinal("나") advance(2500) onFinal("다") advance(2500) → 칸 ["가","나","다"], countdown
test("multi starts from first empty field", ...);     // 칸 ["가","",""] → listen() → fieldIndex 1
test("only mic fills just that field", ...);          // 칸 ["가","옛말",""]: listen({index:1, only:true}) → 칸1 "" 로 비움 → onFinal("나") advance(2500) → 칸 ["가","나",""], 칸2로 넘어가지 않고 phase "ready"(빈 칸이 남음). 칸이 다 차 있었으면 countdown
test("multi retry clears all fields", ...);
test("late words after reset are ignored", ...);      // listen → reset → h.onFinal("늦은 말") → 칸 그대로
test("viewer stop goes ready and keeps text", ...);
test("listen retry result toasts and goes ready", ...);
test("needsPress false starts listening after reading", ...); // needsPress:false, bind 후 say → speak "done" → voice.listen 불림
```

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/voice-turn.test.js` · Expected: 새 테스트 FAIL (`ctl.bind is not a function`)
- [ ] **Step 3: 위 동작을 구현**
- [ ] **Step 4: 통과 확인** — Run: `node --test tests/*.test.js` · Expected: 모두 PASS
- [ ] **Step 5: 커밋(허락하신 경우)** — `feat: 말로 주고받기 공통 부품 — 듣기와 카운트다운`

---

### Task 3: 아티팩트 연결부 `artifact/voice.js`

**Files:**
- Create: `app/artifact/voice.js`
- Test: `app/tests/voice-artifact.test.js`

**Interfaces:**
- Consumes: claude.ai `dictation`·`tts` (`C:\Users\User\AppData\Local\Temp\claude\bundled-skills\2.1.330\4e6ffcc84f19d96a2f7b53267b60cd4c\artifact-capabilities\0.2.99\dictation.d.ts`, `tts.d.ts`)
- Produces: `createClaudeVoice(use: (name: string) => Promise<object|null>)` → Task 1의 연결부 모양. Node에서는 `module.exports = { createClaudeVoice }`, 브라우저에서는 `root.SokVoice = root.claude && root.claude.use ? createClaudeVoice((n) => root.claude.use(n)) : null`.

동작:
- `needsPress: true`. `ready`는 `use("dictation")`, `use("tts")`를 함께 기다려 `{ canListen: !!d, canSpeak: !!t }`(거절되면 `false`).
- `speak(lines, voiceName)` → `tts.speak(lines.map((text) => ({ text, language: "ko" })), { voice: voiceName })`. 풀리면 `"done"`. 거절 코드: `stopped`→`"stopped"`, `rate_limited`→`"limited"`, `not_granted`·`unavailable`→`"off"`, 그 밖→`"failed"`. `tts`가 없으면 `"off"`.
- `listen(h)` → **첫 문장에서** `dictation.start(noLang ? undefined : { language: "ko" })`를 부른 뒤 구독합니다. 앞 구독은 풉니다. `onState`가 `listening`이 된 뒤 `idle`로 오면 `h.onEnd(reason)`. 풀리면 `"listening"`. 거절: `unavailable`이고 `"ko"`로 불렀으면 `noLang = true` 하고 `"retry"`(누름 안에서 다시 부를 수 없으므로, 스펙 3절 "언어를 빼고 한 번 더"를 다음 누름으로 미룸); 언어 없이 `unavailable`·`not_granted` → `"off"`; `rate_limited` → `"limited"`; 그 밖 → `"failed"`. `dictation`이 없으면 `"off"`.
- `stopSpeaking`·`stopListening`은 거절을 삼킵니다.

- [ ] **Step 1: 실패하는 테스트 쓰기** — 가짜 `use`가 돌려주는 가짜 `dictation`(`start` 호출 수와 인자 기록, `onPartial/onFinal/onState` 핸들러 보관), 가짜 `tts`:

```js
test("ready reports what the viewer can use", ...);          // use("tts") → null 이면 { canListen: true, canSpeak: false }
test("speak sends Korean lines in the given voice", ...);    // tts.speak 인자 [{text:"질문", language:"ko"}], {voice:"rounded"}
test("speak maps rejections", ...);                          // rate_limited→"limited", not_granted→"off", stopped→"stopped", upstream_error→"failed"
test("start is called synchronously", async () => {
  const v = createClaudeVoice(fakeUse); await v.ready;
  const p = v.listen(handlers);
  assert.equal(fake.dictation.startCalls.length, 1);         // await 전에 이미 불림
  assert.deepEqual(fake.dictation.startCalls[0], { language: "ko" });
  await p;
});
test("ko unavailable gives retry then starts without language", ...);
test("words and end reach the handlers", ...);               // onPartial·onFinal 전달, listening 뒤 idle(viewer_stopped) → onEnd("viewer_stopped")
test("no capability gives off", ...);
```

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/voice-artifact.test.js` · Expected: FAIL (모듈 없음)
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — Run: `node --test tests/*.test.js` · Expected: 모두 PASS
- [ ] **Step 5: 커밋(허락하신 경우)** — `feat: 아티팩트판 음성 연결부`

---

### Task 4: 화면 부품과 틀에 붙이기 (`parts.js`, `app.js`, `style.css`)

**Files:**
- Modify: `app/core/parts.js` (`answerArea` 55-67행, 내보내기 113행)
- Modify: `app/core/app.js` (`show` 77-83행, `kit` 98-103행, 맨 아래 시작부)
- Modify: `app/core/style.css`

**Interfaces:**
- Consumes: Task 1·2의 `ctl`, Task 3의 `root.SokVoice`, `root.SokVoiceTurn`
- Produces:
  - `kit.voice`: `ctl` 또는 `null`(`root.SokVoice`나 `root.SokVoiceTurn`이 없으면 `null`)
  - `P.say(kit, key: string, lines: string[], who: string): void` — `kit.voice`가 있으면 `kit.voice.say(kit.session, key, lines, who)`
  - `P.voiceControls(kit, target): Element | null` — `kit.voice`가 없거나 `canListen()`이 아니면 `null`. 있으면 `ctl.bind(target)` 하고, 묶인 textarea들의 `data-autofocus`를 떼고, 다음을 담은 줄을 돌려줌: 큰 [말하기](`data-autofocus`, `ctl.listen()`), 상태 글(`aria-live`: 기다림 "말하기를 누르고 말해 주세요" / 듣는 중 "듣고 있어요" / 카운트다운 "곧 보내요"), 카운트다운 때만 [다시 말하기](`ctl.retry()`)·[지금 보내기](`ctl.sendNow()`), 읽은 글이 있으면 [다시 듣기](`ctl.repeat()`). `ctl.subscribe`로 이 줄만 고쳐 그립니다(화면 전체를 다시 그리지 않음). 묶인 textarea의 `keydown`·`paste`에서 `ctl.userTyped()`.
  - `P.fieldMic(kit, index: number): Element | null` — 작은 마이크 단추, `ctl.listen({ index, only: true })`
  - `P.answerArea(kit, { send, finish })` — 시그니처 그대로. 안에서 `P.voiceControls(kit, { fields: [answer 칸], onSubmit: submit })`를 composer 위에 넣음. `kit.voice`가 없으면 지금과 같은 DOM.
- `app.js`:
  - 시작 때 `const voiceCtl = root.SokVoice && root.SokVoiceTurn ? root.SokVoiceTurn.createController({ voice: root.SokVoice, toast }) : null;`
  - `show(view)` 맨 앞에서 `voiceCtl && voiceCtl.reset()`.
  - `kit()`에 `voice: voiceCtl`.
  - `voiceCtl.ready` 뒤 `voiceCtl.hasVoice()`면 위 막대 `.bar-right` 맨 앞에 `#bar-voice` 단추(글 "소리 켬"/"소리 끔", 누르면 `setEnabled` 뒤 지금 화면 `show(app.view)`)와 `#bar-stop-reading` 단추("그만 읽기", `phase === "reading"`일 때만 보임, `ctl.stopReading()`)를 만듦. `app.view`가 `input`·`talk`면 `show(app.view)`로 한 번 다시 그림.
  - `#bar-stop-reading`은 `reset()` 뒤에도 보이게 매 `show`에서 다시 구독합니다.
- `style.css`: `.voice-row`, `.btn.mic`, `.mic-small`, `.voice-status`, `textarea.listening`, 카운트다운 막대(`--countdown-ms` 길이 애니메이션). 기존 색 변수 사용, 어두운 화면에서도 보이게.

- [ ] **Step 1: 실패하는 검사 만들기** — `tests/views.html?run=elenchus&compare=1`이 지금 통과하는지 브라우저로 확인(`preview_start` "sokrates-app" → `http://127.0.0.1:8765/tests/views.html?run=elenchus&compare=1`, `#status`). Expected: 같음. 이 페이지는 음성 파일을 싣지 않으므로 바꾼 뒤에도 같아야 합니다.
- [ ] **Step 2: `parts.js`·`app.js`·`style.css` 를 위 Interfaces대로 고침**
- [ ] **Step 3: 확인** — `node --test tests/*.test.js` Expected: 모두 PASS. 같은 `views.html` 비교(`?v=`를 올려 새 파일을 읽게 함) Expected: 기준과 같음. 웹앱 `http://127.0.0.1:8765/index.html` 에 `#bar-voice`가 없음(JS로 확인).
- [ ] **Step 4: 커밋(허락하신 경우)** — `feat: 말로 주고받기 단추와 상태를 화면 부품에 붙임`

---

### Task 5: 세 방법 화면에 읽기와 말로 받기 넣기

**Files:**
- Modify: `app/methods/elenchus-views.js`, `app/methods/friend-views.js`, `app/methods/detective-views.js`

**Interfaces:**
- Consumes: Task 4의 `P.say`, `P.voiceControls`, `P.fieldMic`, `P.answerArea`, `SokVoiceTurn.TIMING`
- Produces: 없음(화면)

읽기 열쇠와 줄(스펙 5.3, 5.3.2):

| 화면 | 열쇠 | 줄 | 말로 받기 |
|---|---|---|---|
| 엘렌코스 입력 | `input` | `["오늘 배운 3가지를 말해 볼까요?"]` | 세 칸, `multi: true`, `pauseMs: TIMING.itemsPauseMs`, `onSubmit: () => go.click()`; 줄마다 `P.fieldMic(kit, i)` |
| 엘렌코스 문답 | `` `talk:${st.turns.length}` `` | `[st.question]` | `answerArea` |
| 엘렌코스 결과 | `result` | `` [`${v.label}. ${v.message}`, ...st.summary.map((l, i) => `${SUMMARY_LABELS[i]}: ${l}`)] `` | 없음 |
| 모르는 친구 입력 | `input` | `["친구에게 오늘 배운 것을 설명해 볼까요?"]` | 설명 칸, `pauseMs: TIMING.explainPauseMs`, `onSubmit: () => go.click()` |
| 모르는 친구 문답 | `` `talk:${st.turns.length}` `` | `[st.reaction, st.question]`(반응 없으면 질문만) | `answerArea` |
| 모르는 친구 결과 | `result` | `[st.thanks]` | 없음 |
| 오답 탐정 고르기(선택 전, `st.line` 없음) | `` `p${st.index}:pick` `` | `["친구가 배운 것을 이렇게 정리했어요. 한 곳이 이상해요.", ...p.sentences.map((s, i) => `${NUM[i]} ${s}`)]` | 없음 |
| 오답 탐정 고르기(`st.line` 있음) | `` `p${st.index}:line:${taps}` `` | `[st.line]` | 없음 |
| 오답 탐정 문장 누른 뒤 | `` `p${st.index}:why:${taps}` `` | `["이 문장이 왜 이상한가요?"]` | 까닭 칸, `onSubmit: send` |
| 오답 탐정 이어 묻기 | `` `p${st.index}:follow:${r.turns.length}` `` | `[st.question]` | `answerArea` |
| 오답 탐정 문제 사이 | `` `p${st.index}:between` `` | `[st.line]` | 없음 |

`taps = r ? r.wrongTaps.length : 0`. `P.say`는 `P.voiceControls`(또는 `answerArea`) 뒤에 부릅니다(읽기가 끝나면 묶인 칸으로 넘어가도록). 오답 탐정 까닭 칸의 `set`은 `drafts`도 고칩니다(`box.value = t; drafts.set(s, { index: st.index, text: t })`).

- [ ] **Step 1: 고치기** — 위 표대로. `kit.voice`가 없으면 화면 DOM이 지금과 같아야 합니다(`P.say`는 아무것도 안 하고 `P.voiceControls`·`P.fieldMic`은 `null`).
- [ ] **Step 2: 확인** — `node --test tests/*.test.js` Expected: 모두 PASS. `tests/views.html?run=elenchus&compare=1` Expected: 같음. `?run=friend`, `?run=detective` Expected: 오류 없이 끝남(`#status`).
- [ ] **Step 3: 커밋(허락하신 경우)** — `feat: 세 방법 화면에서 말로 주고받기`

---

### Task 6: 가짜 음성으로 화면 확인, 아티팩트에 싣고 올리기

**Files:**
- Modify: `app/artifact/index.html` (`artifact/llm.js` 줄 뒤에 `core/voice-turn.js`, `artifact/voice.js` 두 줄)
- Create: `app/tests/voice.html` (가짜 AI + 가짜 `window.claude`로 아티팩트 화면을 띄우는 확인 페이지)

**Interfaces:**
- Consumes: 앞의 모든 작업
- Produces: `tests/voice.html` — `views.html`처럼 저장소에 쓰지 않고, 가짜 AI 응답 큐(`window.FAKE_QUEUE`)를 쓰며, `window.claude = { use }`로 가짜 `dictation`·`tts`를 줍니다. 가짜 `tts.speak`는 100ms 뒤 풀리고, 테스트용 `window.FAKE_HEAR(text)`가 `onFinal`을 보냅니다. 스크립트 순서는 `artifact/index.html`과 같습니다.

- [ ] **Step 1: `artifact/index.html`에 두 줄 넣고 `tests/voice.html` 만들기**
- [ ] **Step 2: 브라우저 확인** (`http://127.0.0.1:8765/tests/voice.html`, JS로 누르고 상태 읽기). 각각 Expected:
  - 위 막대에 [소리 켬]이 보임. 엘렌코스 입력에서 [말하기] 누르고 `FAKE_HEAR` 세 번(사이에 2.5초) → 세 칸이 차고 2.5초 뒤 첫 AI 호출이 감.
  - 문답에서 질문이 읽히고(`tts.speak` 기록) [말하기] → `FAKE_HEAR("을사늑약")` → 1.5초 + 2.5초 뒤 답이 보내짐.
  - 카운트다운 중 칸에 타자를 치면 보내지지 않음.
  - [소리 끔]을 누르면 [말하기]가 사라지고 타자 화면.
  - 오답 탐정에서 네 문장이 읽히고, 문장을 누르면 "이 문장이 왜 이상한가요?"로 바뀜.
  - [처음으로]를 듣는 중에 누른 뒤 `FAKE_HEAR`가 와도 시작 화면에 글이 들어가지 않음.
- [ ] **Step 3: 전체 확인** — `node --test tests/*.test.js` Expected: 모두 PASS. `tests/views.html?run=elenchus&compare=1` Expected: 같음.
- [ ] **Step 4: 시연 아티팩트 올리기** — 먼저 `Artifact` read(`https://claude.ai/artifact/CcWWH86Z6eB1pVHcSnqVjx`). 그다음 publish: `url` 그 주소, `file_path` `app/artifact/index.html`, `root` `app`, `files`에 바뀐 파일만(`artifact/voice.js`, `core/voice-turn.js`, `core/parts.js`, `core/app.js`, `core/style.css`, `methods/elenchus-views.js`, `methods/friend-views.js`, `methods/detective-views.js`), **`capabilities: {"sample": {}, "dictation": {}, "tts": {}}`**, `contract`는 넘기지 않음. 올린 뒤 files 목록 해시가 로컬과 같은지 확인.
- [ ] **Step 5: 사용자님 실제 확인 요청** — 크롬에서 시연 아티팩트를 열어 마이크 허용(사용자님이 직접)과 실제 목소리를 확인해 주시도록 부탁. 결과는 `docs/`에 짧게 적음.
- [ ] **Step 6: 커밋(허락하신 경우)** — `feat: 아티팩트판 말로 주고받기를 싣고 확인 페이지 추가`
