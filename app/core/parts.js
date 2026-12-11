// 공통 화면 부품: 여러 방법의 화면이 함께 쓰는 조각들입니다(브라우저 전용).
// 각 함수는 DOM 요소(또는 요소 배열)를 돌려주고, kit(app.js가 건네는 도구)으로 화면을 옮깁니다.
(function (root) {
  const { el } = root.SokUI;

  // 맨 위 학습문제 상자
  function goal(title) {
    return el("div", { class: "goal" }, [el("span", { class: "k", text: "학습문제" }), el("p", { text: title })]);
  }

  // 진행 점 ●○○: done개(지금 묻는 질문까지) 켜짐
  function dots(done, max) {
    return el("span", { class: "dots", "aria-label": `질문 ${Math.min(done, max)} / ${max}` },
      Array.from({ length: max }, (_, i) => el("i", { class: i < done ? "on" : null })));
  }

  // 말풍선 옆 동그라미 그림. 방법마다 다릅니다(코드에 박힌 그림이라 innerHTML로 넣습니다).
  const AVATAR_SVG = {
    "모르는 친구": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.3 2.2 2 3.5 2s2.5-.7 3.5-2"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>',
    "오답 탐정": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>',
  };
  function avatar(who) {
    const a = el("span", { class: "avatar", "aria-hidden": "true" });
    if (AVATAR_SVG[who]) a.innerHTML = AVATAR_SVG[who]; else a.textContent = "?";
    return a;
  }
  // AI 말풍선 한 줄: 그림 + 말풍선. cls는 말풍선에 더할 이름(지금 질문은 "qcard").
  const aiRow = (who, cls, children) => el("div", { class: "bubble-row ai" }, [avatar(who), el("div", { class: `bubble ${cls}` }, children)]);
  const meRow = (text) => el("div", { class: "bubble-row me" }, [el("div", { class: "bubble a", text })]);

  // 지난 문답을 말풍선 대화로 보여 줍니다. turns: [{ q, a }]
  function thread(who, turns) {
    if (!turns || !turns.length) return null;
    return el("div", { class: "history" }, turns.flatMap((t) => [aiRow(who, "past", [el("p", { text: t.q })]), meRow(t.a)]));
  }

  function thinkingCard(who, dotsEl) {
    return aiRow(who, "qcard", [
      el("div", { class: "who" }, [el("span", { text: who }), dotsEl || null]),
      el("div", { class: "thinking" }, [el("span", { text: "생각하는 중이에요" }),
        el("span", { class: "pulse", "aria-hidden": "true" }, [el("i"), el("i"), el("i")])]),
    ]);
  }

  // extra: 질문 위에 붙는 작은 글(모르는 친구의 반응). 없으면 넣지 않습니다.
  function questionCard(who, dotsEl, question, extra = null) {
    return aiRow(who, "qcard", [
      el("div", { class: "who" }, [el("span", { text: who }), dotsEl]),
      extra ? el("div", { class: "reaction", text: extra }) : null,
      el("div", { class: "q", text: question }),
    ]);
  }

  // 답 칸과 [보내기], 그 아래 작은 [바로 정리하기]. send(text)·finish()는 세션 동작의 promise를 돌려줍니다.
  // 말로 주고받기를 쓸 수 있으면 답 칸 위에 [말하기] 줄이 붙습니다(kit.voice 가 없으면 지금과 같은 화면).
  function answerArea(kit, { send, finish }) {
    const answer = el("textarea", { rows: 1, id: "answer", "data-autofocus": true, "aria-label": "학생의 답", placeholder: "학생의 답을 적어 주세요" });
    const sendBtn = el("button", { class: "btn send", type: "button", text: "보내기" });
    const submit = () => {
      if (!answer.value.trim()) { answer.focus(); return; }
      kit.act(send(answer.value));
    };
    sendBtn.addEventListener("click", submit);
    answer.addEventListener("keydown", kit.onEnter(submit));
    const voiceRow = voiceControls(kit, { fields: [answer], onSubmit: submit });
    const rest = [el("div", { class: "composer" }, [answer, sendBtn]), el("div", { class: "row end" }, [
      el("button", { class: "btn quiet", type: "button", text: "바로 정리하기", onclick: () => kit.act(finish()) }),
    ])];
    return voiceRow ? [voiceRow, ...rest] : rest;
  }

  // ---------- 말로 주고받기 (kit.voice 가 있을 때만; 없으면 아무것도 하지 않음) ----------
  // AI의 말을 소리로 읽습니다. 같은 학생(세션)·같은 열쇠·같은 글은 한 번만 읽습니다.
  function say(kit, key, lines, who) {
    if (kit.voice) kit.voice.say(kit.session, key, lines.filter(Boolean), who);
  }

  const VOICE_STATUS = {
    reading: "읽고 있어요. 바로 말하려면 말하기를 눌러 주세요.",
    ready: "말하기를 누르고 말해 주세요.",
    listening: "듣고 있어요",
    countdown: "곧 보내요",
    idle: "",
  };
  // 소리 내지 않는 키(Tab·Shift 등)는 고치는 것으로 보지 않습니다.
  const isEditKey = (e) => e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter";

  // [말하기] 줄. target: { fields: [textarea], onSubmit, pauseMs?, multi?, onSet?(index, text) }
  // 이 줄만 상태에 따라 고쳐 그리고, 화면 전체는 다시 그리지 않습니다.
  function voiceControls(kit, { fields, onSubmit, pauseMs, multi, onSet }) {
    const v = kit.voice;
    if (!v || !v.canListen()) return null;
    v.bind({
      fields: fields.map((box, i) => ({ get: () => box.value, set: (t) => { box.value = t; if (onSet) onSet(i, t); } })),
      onSubmit, pauseMs, multi,
    });
    fields.forEach((box) => {
      box.removeAttribute("data-autofocus");
      box.addEventListener("keydown", (e) => { if (isEditKey(e)) v.userTyped(); });
      // 한글 입력기는 keydown 이 "Process" 로 와서 위에서 못 잡습니다. 조합 시작·글 바뀜(붙여넣기·끌어 놓기 포함)으로도 잡습니다.
      // 코드로 box.value 를 바꾸면 input 이 생기지 않으므로 말로 넣은 글은 여기 걸리지 않습니다.
      box.addEventListener("compositionstart", () => v.userTyped());
      box.addEventListener("input", () => v.userTyped());
    });
    const countdownMs = root.SokVoiceTurn ? root.SokVoiceTurn.TIMING.countdownMs : 2500;
    const mic = el("button", { class: "btn mic", type: "button", "data-autofocus": true, text: "말하기", onclick: () => v.listen() });
    const status = el("span", { class: "voice-status", role: "status" });
    const bar = el("span", { class: "countdown", "aria-hidden": "true", style: `--countdown-ms:${countdownMs}ms` }, [el("i")]);
    const more = el("button", { class: "btn secondary", type: "button", text: "이어 말하기", onclick: () => v.resume() });
    const again = el("button", { class: "btn secondary", type: "button", text: "다시 말하기", onclick: () => v.retry() });
    const now = el("button", { class: "btn", type: "button", text: "지금 보내기", onclick: () => v.sendNow() });
    const hear = el("button", { class: "btn quiet", type: "button", text: "다시 듣기", onclick: () => v.repeat() });
    const paint = (s) => {
      const busy = s.phase === "listening" || s.phase === "countdown";
      mic.hidden = busy;
      more.hidden = again.hidden = now.hidden = bar.hidden = s.phase !== "countdown";
      hear.hidden = busy || !v.canSpeak();
      status.textContent = VOICE_STATUS[s.phase] || "";
      fields.forEach((box, i) => box.classList.toggle("listening", s.phase === "listening" && (!multi || i === s.fieldIndex)));
    };
    paint(v.state());
    v.subscribe(paint);
    return el("div", { class: "voice-row no-print" }, [mic, status, bar, more, again, now, hear]);
  }

  // 엘렌코스 세 칸처럼 칸이 여럿일 때, 그 칸만 다시 말하는 작은 단추
  const MIC_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  function fieldMic(kit, index) {
    const v = kit.voice;
    if (!v || !v.canListen()) return null;
    const b = el("button", { class: "mic-small no-print", type: "button", "aria-label": `${index + 1}번 칸 다시 말하기`, onclick: () => v.listen({ index, only: true }) });
    b.innerHTML = MIC_SVG; // 코드에 박힌 그림
    return b;
  }

  // 오류 화면. finish를 주면 [바로 정리하기]도 둡니다(AI 없이 기본 정리로 끝내 학생 글과 문답을 결과에 남김).
  // errorHint는 선생님용 원인 안내입니다(키 오류·사용 한도·서버 붐빔·연결 끊김).
  function errorArea(kit, { finish = false } = {}) {
    const st = kit.session.getState();
    return [
      el("div", { class: "error-box", role: "alert" }, [
        el("div", { text: st.error }),
        st.errorHint ? el("div", { class: "error-hint", text: st.errorHint }) : null,
      ]),
      el("div", { class: "row end" }, [
        el("button", { class: "btn secondary", type: "button", text: "설정 확인", onclick: kit.openSettings }),
        finish ? el("button", { class: "btn secondary", type: "button", text: "바로 정리하기", onclick: () => kit.act(kit.session.finishNow()) }) : null,
        el("button", { class: "btn", type: "button", text: "다시 시도", "data-autofocus": true, onclick: () => kit.act(kit.session.retry()) }),
      ]),
    ];
  }

  // 판정 보류·다시 볼 생각(또는 함께 더 알아봐요)일 때만 보이는 접힌 상자. TV에서 학생에게 답이 바로 보이지 않게 접어 둡니다.
  // help: { item, truth, where, notes, hints } (ui.js helpFor 결과). where가 없으면 그 줄을 넣지 않습니다.
  function helperBox(help, title = "선생님 도움말") {
    if (!help) return null;
    return el("details", { class: "helper card no-print" }, [el("summary", { text: title }), ...helpLines(help)]);
  }
  function helpLines(help) {
    const line = (k, v) => el("p", {}, [el("span", { class: "k", text: k }), el("span", { text: v })]);
    return [
      help.item && line(help.itemLabel || "살펴볼 생각", help.item), // 모르는 친구는 itemLabel "살펴볼 질문"
      help.truth && line("교과서 내용", help.truth),
      help.where && line("펼쳐 볼 곳", help.where),
      help.notes && help.notes.length > 0 && el("div", { class: "notes" }, [
        el("span", { class: "k", text: "바로 설명할 내용" }),
        el("ul", {}, help.notes.map((n) => el("li", {}, [el("span", { text: n.text }), el("span", { class: "page", text: ` (${n.page}쪽)` })]))),
      ]),
      help.hints && help.hints.length > 0 && line("이어서 물어볼 것", help.hints.join(" · ")),
    ].filter(Boolean);
  }

  // 접힌 문답 기록. 인쇄할 때 펼쳐집니다(app.js의 beforeprint).
  function recordBox(lines) {
    return el("details", { class: "record card" }, [el("summary", { text: "문답 기록 보기" }), ...lines.map((t) => el("p", { text: t }))]);
  }

  function resultActions(kit, text) {
    return el("div", { class: "row end no-print" }, [
      el("button", { class: "btn secondary", type: "button", text: "복사", onclick: () => kit.copy(text) }),
      el("button", { class: "btn secondary", type: "button", text: "인쇄", onclick: () => {
        const d = document.querySelector("#screen details.record"); if (d) d.open = true; window.print(); } }),
      el("button", { class: "btn", type: "button", text: "다음 학생", "data-autofocus": true, onclick: kit.nextStudent }),
    ]);
  }

  root.SokParts = { goal, dots, avatar, thread, thinkingCard, questionCard, answerArea, errorArea, helperBox, helpLines, recordBox, resultActions, say, voiceControls, fieldMic };
})(this);
