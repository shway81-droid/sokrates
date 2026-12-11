const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./load");
const G = load("core/guard.js");
const E = load("methods/elenchus.js");
const mini = require("./fixtures/topic-mini.js");

// 정해 둔 응답을 차례로 돌려주는 가짜 AI. Error 를 넣으면 throw 합니다.
function fakeLLM(responses) {
  const calls = [];
  return {
    calls,
    async call(req) {
      calls.push(req);
      const r = responses.shift();
      if (r === undefined) throw new Error("응답이 더 없음");
      if (r instanceof Error) throw r;
      return r;
    },
  };
}
const three = ["북한이 남침했다", "유엔군이 도와주었다", "전쟁은 1953년에 끝났다"];
const CHECK = { stage: "check", checks: ["ok", "ok", "think"], target: 2, mode: "counter", question: "전쟁이 끝났다면 왜 지금도 휴전선이 있을까요?" };
const REASON = { stage: "check", checks: ["ok", "ok", "ok"], target: 0, mode: "reason", question: "왜 그렇게 되었을까요?" };
const Q = (q) => ({ stage: "question", question: q, verdict: "none", summary: [] });
const V = (v) => ({ stage: "verdict", question: "", verdict: v, summary: ["알게 된 것", "다시 생각한 것", "정전과 종전은 어떻게 다를까요?"] });
const msgText = (req) => req.messages[0].content.map((b) => b.text).join("\n");
const make = (responses) => { const fake = fakeLLM(responses); return { fake, s: E.createSession({ topic: mini, textbookId: "a", llm: fake }) }; };

test("rejects blank items", async () => { const { s } = make([]); await assert.rejects(s.submitItems(["a", " ", "c"])); });
test("rejects fewer than three items", async () => { const { s } = make([]); await assert.rejects(s.submitItems(["a", "b"])); });
test("check result shown", async () => {
  const { s } = make([CHECK]);
  const st = await s.submitItems(three);
  assert.equal(st.phase, "asking"); assert.deepEqual(st.checks, CHECK.checks); assert.equal(st.target, 2);
  assert.equal(st.question, CHECK.question); assert.equal(st.maxQuestions, 3);
});
test("counter flow ends after 3 answers", async () => {
  const { fake, s } = make([CHECK, Q("정전은 전쟁을 끝낸 것일까요?"), Q("휴전선은 왜 지금도 있을까요?"), V("revisit")]);
  await s.submitItems(three); await s.submitAnswer("1"); await s.submitAnswer("2");
  const st = await s.submitAnswer("3");
  assert.equal(st.phase, "done"); assert.equal(st.turns.length, 3); assert.equal(st.verdict, "revisit");
  assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.verdict);
});
test("reason mode: a clear reason can be judged after one answer", async () => {
  const { fake, s } = make([REASON, V("strong")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("일본이 쳐들어와서 나라를 지키려고요");
  assert.equal(st.maxQuestions, 2); assert.equal(st.phase, "done"); assert.equal(st.verdict, "strong");
  assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.next); // AI가 더 물을지 판정할지 고를 수 있었음
});
test("reason mode: a vague reason gets one follow-up, then a verdict", async () => {
  const { fake, s } = make([REASON, Q("무엇으로부터 나라를 구하려 했을까요?"), V("strong")]);
  await s.submitItems(three);
  let st = await s.submitAnswer("나라를 구하기 위해서");
  assert.equal(st.phase, "asking"); assert.equal(st.question, "무엇으로부터 나라를 구하려 했을까요?");
  st = await s.submitAnswer("일본이 쳐들어와서요");
  assert.equal(st.phase, "done"); assert.equal(st.turns.length, 2); assert.equal(st.verdict, "strong");
  assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.verdict); // 두 번째 답 뒤에는 반드시 판정
});
test("prompt: reason without a textbook cause gets a follow-up, not the answer", () => {
  const rule = E.SYSTEM_PROMPT.split(/\r?\n/).find((l) => l.includes('mode "reason"') && l.includes("한 번 더"));
  assert.ok(rule && rule.includes("근거") && rule.includes("정답"), "이유 묻기 후속 질문 규칙이 없음");
});
test("early verdict accepted", async () => {
  const { s } = make([CHECK, V("revisit")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("아, 멈춘 거네요");
  assert.equal(st.verdict, "revisit"); assert.equal(st.turns.length, 1); assert.equal(st.phase, "done");
});
test("guard fail retries once then default question", async () => {
  const bad = { ...CHECK, question: "가".repeat(60) + "?" };
  const { fake, s } = make([bad, bad]);
  const st = await s.submitItems(three);
  assert.equal(st.question, G.DEFAULT_QUESTION); assert.equal(fake.calls.length, 2);
  // 질문만 걸렸으므로 AI의 판단(checks·target·mode)은 살립니다.
  assert.deepEqual(st.checks, CHECK.checks); assert.equal(st.target, 2); assert.equal(st.mode, "counter");
});
test("an unusable judgment falls back to unsure ×3 with a reason question, not think ×3", async () => {
  const bad = { ...CHECK, checks: ["ok", "ok", "ok"], mode: "counter" }; // counter 대상이 think가 아님
  const { s } = make([bad, bad]);
  const st = await s.submitItems(three);
  assert.deepEqual(st.checks, ["unsure", "unsure", "unsure"]); assert.equal(st.mode, "reason");
  assert.equal(st.question, G.DEFAULT_QUESTION); assert.equal(st.maxQuestions, 2); assert.equal(st.fallbacks, 1);
});
test("quiz, leading and judging questions are blocked like the shape check", async () => {
  for (const q of ["전쟁은 몇 년에 끝났을까요?", "이봉창이 노린 마차는 어느 도시에 있었을까요?", "휴전선의 이름은 무엇일까요?",
    "1953년에는 싸움만 멈춘 것 아닐까요?", "군인 말고 다른 사람도 다치지 않았을까요?", "정답이 뭘까요?", "틀린 생각은 어느 것일까요?"])
    assert.ok(E.lint.questionProblem(q), q);
  for (const q of [CHECK.question, "같은 사람이 도쿄와 상하이에서 모두 폭탄을 던졌을까요?", "북한군은 무엇을 이루려고 남쪽으로 쳐들어왔을까요?",
    "1953년에 끝났다면 그 뒤로 싸움이 아예 없었을까요?", "임시 정부는 왜 중국 상하이에 세워졌을까요?", "커다란 덮개돌을 몇 사람이 들어 올릴 수 있을까요?",
    "싸우지 않은 사람은 전쟁에서 다치지 않을까요?", "양반이 농사로 바빴다면 과거 공부는 언제 했을까요?"])
    assert.equal(E.lint.questionProblem(q), null, q);
  const quiz = { ...CHECK, question: "전쟁은 몇 년에 끝났을까요?" };
  const { fake, s } = make([quiz, CHECK]);
  const st = await s.submitItems(three);
  assert.equal(fake.calls.length, 2); assert.equal(st.question, CHECK.question);
  assert.match(msgText(fake.calls[1]), /퀴즈/);
});
test("finishNow on the error screen ends with the default summary without calling the AI", async () => {
  const { fake, s } = make([CHECK, new Error("429")]);
  await s.submitItems(three);
  const err = await s.submitAnswer("아직 남북이 나뉘어 있어서요.");
  assert.equal(err.phase, "error");
  const st = await s.finishNow();
  assert.equal(fake.calls.length, 2); assert.equal(st.phase, "done"); assert.equal(st.verdict, "hold");
  assert.deepEqual(st.summary, G.DEFAULT_SUMMARY); assert.equal(st.turns.length, 1); assert.equal(st.error, null);
});
test("guard fail then success uses second", async () => {
  const bad = { ...CHECK, question: "정답은 정전 협정이에요." };
  const { s } = make([bad, CHECK]);
  const st = await s.submitItems(three);
  assert.equal(st.question, CHECK.question);
});
test("guard fail on verdict falls back to hold", async () => {
  const badV = { stage: "verdict", question: "", verdict: "strong", summary: ["하나", "둘"] };
  const { s } = make([REASON, Q("무엇 때문이었을까요?"), badV, badV, badV]); // 세 줄 정리는 세 번까지 냅니다
  await s.submitItems(three);
  await s.submitAnswer("이유");
  const st = await s.submitAnswer("근거"); // 이유 묻기는 두 번째 답 뒤에 반드시 판정합니다
  assert.equal(st.verdict, "hold"); assert.deepEqual(st.summary, G.DEFAULT_SUMMARY);
});
test("finishNow goes to verdict", async () => {
  const { fake, s } = make([CHECK, V("hold")]);
  await s.submitItems(three);
  const st = await s.finishNow();
  assert.equal(st.phase, "done"); assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.verdict);
});
test("llm error keeps input", async () => {
  const { s } = make([new Error("401")]);
  const st = await s.submitItems(three);
  assert.equal(st.phase, "error"); assert.deepEqual(st.items, three);
  assert.equal(st.error, "AI 연결에 문제가 있어요. 선생님이 직접 물어봐 주세요.");
});
test("retry after error repeats the call", async () => {
  const { s } = make([new Error("network"), CHECK]);
  await s.submitItems(three);
  const st = await s.retry();
  assert.equal(st.phase, "asking"); assert.equal(st.question, CHECK.question);
});
test("ignores answer while pending", async () => {
  const { s } = make([CHECK, Q("정전은 전쟁을 끝낸 것일까요?")]);
  await s.submitItems(three);
  const p1 = s.submitAnswer("a");
  const st2 = await s.submitAnswer("b");
  assert.equal(st2.phase, "waiting");
  await p1;
  assert.equal(s.getState().turns.length, 1);
});
test("cancelled session ignores late result", async () => {
  const { s } = make([CHECK]);
  const p = s.submitItems(three);
  s.cancel();
  await p;
  assert.equal(s.getState().phase, "input");
});
test("prompt carries scope and items", async () => {
  const { fake, s } = make([CHECK]);
  await s.submitItems(three);
  const req = fake.calls[0];
  assert.equal(req.system, E.SYSTEM_PROMPT);
  assert.equal(req.messages.length, 1); assert.equal(req.messages[0].role, "user");
  assert.ok(msgText(req).includes("[반례에 쓸 수 있는 범위: 교과서A]"));
  assert.ok(msgText(req).includes(three[2]));
});
test("later prompt carries turns", async () => {
  const { fake, s } = make([CHECK, Q("정전은 전쟁을 끝낸 것일까요?")]);
  await s.submitItems(three); await s.submitAnswer("정전 협정이요");
  assert.ok(msgText(fake.calls[1]).includes("정전 협정이요"));
  assert.equal(fake.calls[1].schema, E.SCHEMAS.next);
});
test("state is a copy", async () => {
  const { s } = make([CHECK]);
  const st = await s.submitItems(three);
  st.items.push("x");
  assert.equal(s.getState().items.length, 3);
});
test("fallbacks are counted so a live check can see them", async () => {
  const bad = { stage: "check", checks: ["ok"], target: 0, mode: "counter", question: "x" };
  const { s } = make([bad, bad, V("revisit")]);
  let st = await s.submitItems(three);
  assert.equal(st.fallbacks, 1);
  st = await s.finishNow();
  assert.equal(st.fallbacks, 1);
  const { s: s2 } = make([CHECK]);
  assert.equal((await s2.submitItems(three)).fallbacks, 0);
});
test("reason question must be answerable from the chosen textbook", () => {
  assert.ok(E.SYSTEM_PROMPT.includes("이유가 [반례에 쓸 수 있는 범위]에 나와 있는 항목"));
});
test("a student who revises the target idea is revisit, not strong", () => {
  assert.ok(E.SYSTEM_PROMPT.includes("처음 말한 대상 항목을 고쳐 말하면"));
});
test("check keeps the misconception id only when it is in the chosen textbook", async () => {
  const withId = (id) => ({ ...CHECK, misconception: id });
  for (const [id, want] of [["m1", "m1"], ["m3", null], ["none", null], [undefined, null]]) {
    const { s } = make([id === undefined ? CHECK : withId(id)]);
    assert.equal((await s.submitItems(three)).misconception, want, String(id));
  }
});
test("check schema asks for the misconception id", () => {
  assert.ok(E.SCHEMAS.check.required.includes("misconception"));
  assert.ok(E.SYSTEM_PROMPT.includes("misconception"));
});

// ---- 차시 범위 (주제 확장) ----
const unit = require("./fixtures/unit-mini.js");
const T = load("core/topic.js");
const merged = () => T.mergeTopics(structuredClone(unit), "작은 단원");
const makeL = (responses, lessonId) => { const fake = fakeLLM(responses); return { fake, s: E.createSession({ topic: merged(), textbookId: "a", lessonId, llm: fake }) }; };

test("prompt is not tied to 6·25", () => {
  assert.ok(!E.SYSTEM_PROMPT.includes("6·25와 관계없는"));
  assert.ok(!E.SYSTEM_PROMPT.includes("6·25와 관계있는"));
  assert.ok(E.SYSTEM_PROMPT.includes("오늘 주제와 관계없는"));
  assert.ok(E.SYSTEM_PROMPT.includes('"3-2.m01"'));
  assert.ok(!E.SYSTEM_PROMPT.includes('"m01"'), "옛 id 형식 예시가 남아 있음");
});
test("lesson goes into the message", async () => {
  const { fake, s } = makeL([{ ...CHECK, misconception: "u-2.m1" }, V("revisit")], "3-3");
  await s.submitItems(three);
  assert.ok(msgText(fake.calls[0]).includes("[오늘 차시: 교과서A 3단원 3~4차시 셋째 차시]"));
  assert.equal(s.getState().misconception, "u-2.m1");
});
test("misconception from a later lesson or old id form is dropped", async () => {
  for (const id of ["u-2.m2", "m01"]) {
    const { s } = makeL([{ ...CHECK, misconception: id }], "3-3");
    await s.submitItems(three);
    assert.equal(s.getState().misconception, null, id);
  }
});

// ---- 세 줄 정리 (차시별 테스트 2026-11-24) ----
test("retry tells the AI why the first answer was rejected", async () => {
  const bad = { stage: "verdict", question: "", verdict: "revisit", summary: ["a", "처음에는 끝났다고 생각했다", "정전과 종전은 어떻게 다를까요?"] };
  const { fake, s } = make([CHECK, bad, V("revisit")]);
  await s.submitItems(three);
  const st = await s.finishNow();
  assert.equal(st.verdict, "revisit"); assert.equal(st.fallbacks, 0);
  const second = msgText(fake.calls.at(-1));
  assert.ok(second.includes("검사에 걸렸") && second.includes("고친 생각"), "다시 물을 때 까닭이 없음");
  assert.ok(!msgText(fake.calls.at(-2)).includes("검사에 걸렸"));
});
test("prompt: summary rules for each line", () => {
  const p = E.SYSTEM_PROMPT;
  assert.ok(p.includes("학생에게 보여 주는 글"), "3인칭 금지 규칙 없음");
  assert.ok(p.includes("알게 된 것") && p.includes("오개념은 적지 않습니다"), "첫째 줄 규칙 없음");
  assert.ok(p.includes("고친 생각 자체를"), "다시 볼 생각 둘째 줄 규칙 없음");
  assert.ok(p.includes("생각을 바꾸지 않았으면"), "보류 둘째 줄 규칙 없음");
});
// 엘렌코스 질문은 길어지기 쉬워, 같은 요청만 다시 보내면 두 번 다 걸려 기본 질문으로 문답이 끊겼습니다(하이쿠 점검).
// 까닭을 알려 주되, 다시 낼 때는 질문만 낼 수 있게 해서 판정으로 넘어가지 못하게 합니다.
test("a failed question is retried with its reason, and the retry can only be a question", async () => {
  const longQ = Q("가".repeat(60) + "요?");
  const { fake, s } = make([CHECK, longQ, Q("정전은 전쟁을 끝낸 것일까요?")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("정전 협정이요");
  assert.equal(st.question, "정전은 전쟁을 끝낸 것일까요?");
  const retry = msgText(fake.calls[2]);
  assert.ok(retry.includes("검사에 걸렸") && retry.includes("62자"), retry);
  assert.deepEqual(fake.calls[2].schema.properties.stage.enum, ["question"]);
  assert.deepEqual(fake.calls[1].schema.properties.stage.enum, ["question", "verdict"], "첫 요청은 판정도 낼 수 있음");
});
test("a failed first question in the check step is retried with its reason", async () => {
  const bad = { ...CHECK, question: "휴전선은 왜 지금도 있을까?" };
  const { fake, s } = make([bad, CHECK]);
  const st = await s.submitItems(three);
  assert.equal(st.question, CHECK.question);
  assert.ok(msgText(fake.calls[1]).includes("존댓말"), msgText(fake.calls[1]));
  assert.equal(fake.calls[1].schema, E.SCHEMAS.check);
});
test("a question that repeats an earlier one is retried", async () => {
  const { fake, s } = make([CHECK, Q(CHECK.question), Q("휴전선은 왜 지금도 있을까요?")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("모르겠어요");
  assert.equal(st.question, "휴전선은 왜 지금도 있을까요?");
  assert.ok(msgText(fake.calls[2]).includes("앞에서 한 질문"), msgText(fake.calls[2]));
  assert.equal(st.fallbacks, 0);
});
test("a summary that fails twice gets a third try before falling back", async () => {
  const bad = { stage: "verdict", question: "", verdict: "revisit", summary: ["가".repeat(45), "b", "다음에 무엇을 볼까요?"] };
  const { fake, s } = make([CHECK, bad, bad, V("revisit")]);
  await s.submitItems(three);
  const st = await s.finishNow();
  assert.equal(st.verdict, "revisit"); assert.equal(st.fallbacks, 0); assert.equal(fake.calls.length, 4);
});
test("summary retry asks to keep the verdict", async () => {
  const bad = { stage: "verdict", question: "", verdict: "revisit", summary: ["a", "b", "c"] };
  const { fake, s } = make([CHECK, bad, V("revisit")]);
  await s.submitItems(three);
  await s.finishNow();
  assert.ok(msgText(fake.calls.at(-1)).includes("판정은 그대로"));
});
test("prompt: a student who only insists is hold, not revisit or strong", () => {
  const rule = E.SYSTEM_PROMPT.split(/\r?\n/).find((l) => l.startsWith('- "hold"'));
  assert.ok(rule && rule.includes("끝까지 고집") && rule.includes("스스로 고쳐 말했을 때만"));
});

// ---- 교과서 원문으로 판단하기 (2026-11-24 설계: textbook-source) ----
test("today's textbook text goes into a cached system block", async () => {
  const fake = fakeLLM([CHECK]);
  const s = E.createSession({ topic: mini, textbookId: "a", llm: fake, sourceText: "=== p.130 ===\n수많은 사람이 죽거나 다쳤다." });
  await s.submitItems(three);
  const sys = fake.calls[0].system;
  assert.ok(Array.isArray(sys), "원문이 있으면 system이 블록 배열");
  assert.equal(sys[0].text, E.SYSTEM_PROMPT);
  assert.ok(sys[1].text.startsWith("[오늘 차시 교과서 원문]") && sys[1].text.includes("수많은 사람이 죽거나 다쳤다"));
  assert.deepEqual(sys[1].cache_control, { type: "ephemeral" });
});
test("blank textbook text keeps the plain system prompt", async () => {
  const fake = fakeLLM([CHECK]);
  const s = E.createSession({ topic: mini, textbookId: "a", llm: fake, sourceText: "  " });
  await s.submitItems(three);
  assert.equal(fake.calls[0].system, E.SYSTEM_PROMPT);
});
test("prompt: judge by the textbook text, and 'outside' only for unrelated talk", () => {
  const p = E.SYSTEM_PROMPT;
  assert.ok(p.includes("[오늘 차시 교과서 원문]"));
  assert.ok(p.includes('"unsure"'));
  assert.ok(p.includes("표현이 달라도"));
});
test("check schema and state accept unsure", async () => {
  assert.ok(E.SCHEMAS.check.properties.checks.items.enum.includes("unsure"));
  const { s } = make([{ ...CHECK, checks: ["ok", "unsure", "think"] }]);
  assert.deepEqual((await s.submitItems(three)).checks, ["ok", "unsure", "think"]);
});
test("prompt: 'think' only for a real misconception or a clear contradiction", () => {
  const line = E.SYSTEM_PROMPT.split(/\r?\n/).find((l) => l.trim().startsWith('"think"'));
  assert.ok(line && line.includes("분명히 어긋남") && line.includes("덜 자세하거나"));
  assert.ok(E.SYSTEM_PROMPT.includes("원문은 학생 말이 교과서에 있는지 찾는 데"));
});

test("think needs the misconception's wrong claim inside the student's own sentence", () => {
  const line = E.SYSTEM_PROMPT.split(/\r?\n/).find((l) => l.trim().startsWith('"think"'));
  assert.ok(line.includes("실제로 들어 있어야"), line);
});

test("summary rules ask for short lines and a real question on the third line", () => {
  const p = E.SYSTEM_PROMPT;
  assert.ok(p.includes("30자 안팎"));
  const third = p.split(/\r?\n/).find((l) => l.startsWith('- 셋째 줄'));
  assert.ok(third.includes("근거나 사실 문장으로 쓰지 않습니다"), third);
});

// 세 줄을 배열 자리로만 받으면 AI가 학생이 말한 3가지를 그대로 옮겨 적어 셋째 줄이 질문이 아니게 되는 일이 잦았습니다.
test("summary schema names each line so the third one is clearly the question", () => {
  for (const sch of [E.SCHEMAS.next, E.SCHEMAS.verdict]) {
    const s = sch.properties.summary;
    assert.equal(s.type, "object");
    assert.deepEqual(s.required, ["learned", "rethought", "nextQuestion"]);
    assert.ok(s.properties.nextQuestion.description.includes("물음표"));
  }
});

test("named summary from the AI becomes the three lines in order", async () => {
  const named = { stage: "verdict", question: "", verdict: "strong",
    summary: { learned: "북한이 남침했다", rethought: "정전 협정을 근거로 댔다", nextQuestion: "정전과 종전은 어떻게 다를까요?" } };
  const { s } = make([CHECK, named]);
  await s.submitItems(three);
  const st = await s.submitAnswer("정전 협정이에요");
  assert.equal(st.verdict, "strong");
  assert.deepEqual(st.summary, ["북한이 남침했다", "정전 협정을 근거로 댔다", "정전과 종전은 어떻게 다를까요?"]);
  assert.equal(st.fallbacks, 0);
});

test("summary rules say what the second line is after a retry with no counterexample", () => {
  const p = E.SYSTEM_PROMPT;
  assert.ok(p.includes("다시 말해 보게 하기(retry)로 끝난 판정 보류"));
  assert.ok(p.includes('"반례"'));
});

// 차시마다 같은 단원 개념 글은 메시지 첫 블록에 두고 캐시합니다. 학생마다 다른 글만 둘째 블록에 둡니다.
test("unit context is the cached first block of the message", async () => {
  const { fake, s } = make([CHECK, Q("정전은 전쟁을 끝낸 것일까요?"), V("revisit")]);
  await s.submitItems(three); await s.submitAnswer("1"); await s.submitAnswer("2");
  const [ctx, rest] = fake.calls[0].messages[0].content;
  assert.ok(ctx.text.includes("[반례에 쓸 수 있는 범위: 교과서A]"));
  assert.deepEqual(ctx.cache_control, { type: "ephemeral" });
  assert.ok(!rest.text.includes("[반례에 쓸 수 있는 범위") && rest.text.includes(three[2]));
  assert.equal(rest.cache_control, undefined);
  assert.ok(fake.calls.every((c) => JSON.stringify(c.messages[0].content[0]) === JSON.stringify(ctx)), "모든 호출에서 같은 캐시 블록");
});

// ---- 엘렌코스다운 반례 (2026-11-24) ----
// 반례는 이름·숫자를 맞히는 퀴즈가 아니라, 학생 말을 따라가 그 말이 앞뒤가 안 맞는다는 것을 스스로 보게 하는 질문입니다.
test("prompt: counter questions are not name or number quizzes", () => {
  const p = E.SYSTEM_PROMPT;
  assert.ok(p.includes("[반례 질문 만드는 법]"));
  assert.ok(p.includes("퀴즈가 아닙니다"));
});
test("prompt: the next question sets what the student admitted beside the first claim", () => {
  assert.ok(E.SYSTEM_PROMPT.includes("처음 한 말과 나란히"));
});
test("prompt: a reason the student gives is tested next", () => {
  assert.ok(E.SYSTEM_PROMPT.includes("그 까닭을 시험하는 질문"));
});
test("prompt: after 'I don't know' ask something answerable without that fact", () => {
  assert.ok(E.SYSTEM_PROMPT.includes("몰라도 답할 수 있는"));
});
test("prompt: keep asking while the student asks back", () => {
  const p = E.SYSTEM_PROMPT;
  assert.ok(p.includes("되물으면"));
  assert.ok(p.includes("판정하지 말고 질문을 이어"));
});
test("prompt example does not open with a name quiz", () => {
  assert.ok(!E.SYSTEM_PROMPT.includes("협정의 이름은"));
});

// ---- 하이쿠 점검에서 남은 문제 (2026-11-24) ----
test("prompt: questions are short polite '~요?' questions and never repeated", () => {
  const rule = E.SYSTEM_PROMPT.split(/\r?\n/).find((l) => l.startsWith("2. "));
  assert.ok(rule.includes("30자 안팎"), rule);
  assert.ok(rule.includes("요?"), rule);
  assert.ok(rule.includes("되풀이하지"), rule);
});
test("prompt: on hold, the first line does not slip in what the student never said", () => {
  const first = E.SYSTEM_PROMPT.split(/\r?\n/).find((l) => l.startsWith("- 첫째 줄"));
  assert.ok(first.includes("판정 보류일 때"), first);
});
test("summary schema descriptions ask for about 30 characters", () => {
  const p = E.SCHEMAS.verdict.properties.summary.properties;
  for (const k of ["learned", "rethought", "nextQuestion"]) assert.ok(p[k].description.includes("30자 안팎"), k);
  assert.ok(p.nextQuestion.description.includes("요?"));
});
// 반례 만드는 법을 넣자 AI가 반례를 쓸 곳을 찾으려고 맞는 말까지 think로 정하는 일이 생겼습니다
// (소넷 4/4: "31운동을 통해 임시정부가 세워졌다"). think는 내용 확인 기준으로만 정합니다.
test("prompt: being able to build a counter question is no reason to mark think", () => {
  const p = E.SYSTEM_PROMPT;
  const start = p.indexOf("[반례 질문 만드는 법]");
  const firstRule = p.slice(start).split(/\r?\n/)[1];
  assert.ok(firstRule.includes('이미 "think"로 정한 항목에만'), firstRule);
});

// ---- 아티팩트판에서 가져온 원칙 검사(가상 학생 100명 비교, 2026-11-27) ----
// 화면에 띄울 수 있는 모양(guard)과 달리, 원칙에 걸리면 까닭을 알려 한 번만 다시 받고
// 다시 받은 답에 남아 있어도 그 답을 씁니다. 기본값으로 바꾸지 않아 Haiku에서도 수업이 덜 끊깁니다.
const lastNote = (fake) => msgText(fake.calls.at(-1));
const VS = (lines, v = "hold") => ({ stage: "verdict", question: "", verdict: v, summary: lines });

test("principle: a think item with mode retry is asked again for counter", async () => {
  const bad = { stage: "check", checks: ["think", "outside", "ok"], target: 1, mode: "retry", question: "오늘 배운 것 중에서 하나 더 말해 볼까요?" };
  const good = { stage: "check", checks: ["think", "outside", "ok"], target: 0, mode: "counter", question: "북한만 전쟁을 했을까요?" };
  const { fake, s } = make([bad, good]);
  const st = await s.submitItems(three);
  assert.equal(fake.calls.length, 2); assert.match(lastNote(fake), /mode는 counter/);
  assert.equal(st.mode, "counter"); assert.equal(st.target, 0); assert.equal(st.fallbacks, 0);
});
test("principle: an outside item with mode reason is asked again for retry", async () => {
  const bad = { stage: "check", checks: ["ok", "outside", "ok"], target: 0, mode: "reason", question: "왜 그렇게 되었을까요?" };
  const good = { stage: "check", checks: ["ok", "outside", "ok"], target: 1, mode: "retry", question: "오늘 배운 것 중에서 하나 더 말해 볼까요?" };
  const { fake, s } = make([bad, good]);
  const st = await s.submitItems(three);
  assert.match(lastNote(fake), /mode는 retry/); assert.equal(st.mode, "retry");
});
test("principle: asked once only — a second answer that still breaks it is kept, not the default", async () => {
  const bad = { stage: "check", checks: ["ok", "outside", "ok"], target: 0, mode: "reason", question: "왜 그렇게 되었을까요?" };
  const { fake, s } = make([bad, bad]);
  const st = await s.submitItems(three);
  assert.equal(fake.calls.length, 2); assert.equal(st.mode, "reason"); assert.equal(st.question, bad.question);
  assert.equal(st.fallbacks, 0);
});
test("principle: a hold right after 'I don't know' with questions left is asked again as a question", async () => {
  const { fake, s } = make([CHECK, V("hold"), Q("전쟁이 멈추면 다시 싸울 수도 있을까요?")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("잘 모르겠어요");
  assert.equal(st.phase, "asking"); assert.equal(st.question, "전쟁이 멈추면 다시 싸울 수도 있을까요?");
  assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.question); assert.match(lastNote(fake), /모르겠다고/);
});
test("principle: a hold after a real answer is not asked again", async () => {
  const { fake, s } = make([CHECK, V("hold")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("그래도 1953년에 끝났어요");
  assert.equal(st.verdict, "hold"); assert.equal(fake.calls.length, 2);
});
test("principle: with no questions left, a hold after 'I don't know' stands", async () => {
  const { fake, s } = make([CHECK, Q("휴전선은 왜 지금도 있을까요?"), Q("다시 싸울 수도 있을까요?"), V("hold")]);
  await s.submitItems(three); await s.submitAnswer("1"); await s.submitAnswer("2");
  const st = await s.submitAnswer("몰라요");
  assert.equal(st.verdict, "hold"); assert.equal(fake.calls.length, 4);
});
test("principle: if the easier question keeps failing the guard, the AI's own hold is kept", async () => {
  const longQ = Q("가".repeat(60) + "?");
  const { fake, s } = make([CHECK, V("hold"), longQ, longQ]);
  await s.submitItems(three);
  const st = await s.submitAnswer("모르겠어요");
  assert.equal(fake.calls.length, 4); assert.equal(st.verdict, "hold");
  assert.deepEqual(st.summary, V("hold").summary); assert.equal(st.fallbacks, 0);
});
test("principle: a summary line that only says what the student said is asked again", async () => {
  const fixed = VS(["북한이 남침해 전쟁이 시작되었다", "1953년에는 싸움이 멈추었다", "정전과 종전은 어떻게 다를까요?"], "revisit");
  const { fake, s } = make([CHECK, VS(["북한의 남침을 말했어요", "1953년에는 싸움이 멈추었다", "정전과 종전은 어떻게 다를까요?"], "revisit"), fixed]);
  await s.submitItems(three);
  const st = await s.submitAnswer("아, 멈춘 거네요");
  assert.match(lastNote(fake), /말했어요/); assert.match(lastNote(fake), /판정은 그대로/);
  assert.deepEqual(st.summary, fixed.summary);
});
test("principle: a joke item copied into the summary is asked again", async () => {
  const items = ["북한이 남침했다", "급식 치킨이 맛있었다", "전쟁은 1953년에 끝났다"];
  const check = { stage: "check", checks: ["ok", "outside", "think"], target: 2, mode: "counter", question: "전쟁이 끝났다면 왜 휴전선이 있을까요?" };
  const copied = VS(["북한이 남침했다", "급식에 나온 치킨은 맛있었다", "정전과 종전은 어떻게 다를까요?"]);
  const clean = VS(["북한이 남침했다", "1953년에 전쟁이 끝났다고 생각했어요", "정전과 종전은 어떻게 다를까요?"]);
  const fake = fakeLLM([check, copied, clean]);
  const s = E.createSession({ topic: mini, textbookId: "a", llm: fake });
  await s.submitItems(items);
  const st = await s.submitAnswer("그래도 끝났어요");
  assert.match(lastNote(fake), /주제와 관계없는 말/); assert.deepEqual(st.summary, clean.summary);
});
test("principle: a next-time question that lists choices is asked again", async () => {
  const choice = VS(["북한이 남침했다", "1953년에는 싸움이 멈추었다", "정전일까요, 종전일까요?"], "revisit");
  const { fake, s } = make([CHECK, choice, V("revisit")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("아, 멈춘 거네요");
  assert.match(lastNote(fake), /고르게/); assert.deepEqual(st.summary, V("revisit").summary);
});
test("principle: a dialogue question that lists choices is asked again as a question", async () => {
  const { fake, s } = make([CHECK, Q("끝난 것일까요, 멈춘 것일까요?"), Q("휴전선은 왜 지금도 있을까요?")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("끝났어요");
  assert.equal(st.question, "휴전선은 왜 지금도 있을까요?");
  assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.question); assert.match(lastNote(fake), /고르게/);
});
test("principle: a first question with '아니면' choices is asked again", async () => {
  const bad = { ...CHECK, question: "전쟁이 끝났나요 아니면 멈췄나요?" };
  const { fake, s } = make([bad, CHECK]);
  const st = await s.submitItems(three);
  assert.equal(fake.calls.length, 2); assert.equal(st.question, CHECK.question);
});
test("principle: a fallback summary is not checked against the principles", () => {
  assert.equal(E.lint.styleProblem({ stage: "verdict", summary: G.DEFAULT_SUMMARY.slice() }, three, ["ok", "ok", "ok"]), null);
});

// ---- Haiku 약점 두 가지(2026-11-30 실제 점검 5번·24번) ----
test("prompt: short or differently written textbook words are ok, only vague words are unsure", () => {
  const p = E.SYSTEM_PROMPT;
  const ok = p.split(/\r?\n/).find((l) => l.trim().startsWith('"ok"'));
  assert.ok(ok && /짧게/.test(ok) && ok.includes("31운동") && ok.includes("815"), ok);
  const unsure = p.split(/\r?\n/).find((l) => l.trim().startsWith('"unsure"'));
  assert.ok(unsure && /막연/.test(unsure) && unsure.includes('"전쟁"'), unsure);
  const outside = p.split(/\r?\n/).find((l) => l.trim().startsWith('"outside"'));
  assert.ok(outside && /이름·낱말이 들어 있으면/.test(outside), outside);
});
test("prompt: a matching reason is strong, and hold is kept narrow", () => {
  const lines = E.SYSTEM_PROMPT.split(/\r?\n/);
  const strong = lines.find((l) => l.includes('"strong"(튼튼한 생각)'));
  assert.ok(strong && /까닭이 들어 있/.test(strong), strong);
  const hold = lines.find((l) => l.includes('"hold"(판정 보류)'));
  assert.ok(hold && hold.includes("그래도") && /까닭도.*고친 말도 없을 때만/.test(hold), hold);
});
test("principle: in reason mode, a hold with a question left is asked again (strong allowed)", async () => {
  const { fake, s } = make([REASON, V("hold"), V("strong")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("북한은 힘으로 통일하려고 쳐들어왔어요");
  assert.equal(st.verdict, "strong"); assert.equal(fake.calls.length, 3);
  assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.next); assert.match(lastNote(fake), /까닭/);
});
test("principle: in reason mode, a second hold is kept", async () => {
  const { fake, s } = make([REASON, V("hold"), V("hold")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("그냥 그랬어요");
  assert.equal(st.verdict, "hold"); assert.equal(fake.calls.length, 3); assert.equal(st.fallbacks, 0);
});
test("principle: in reason mode, 'I don't know' still gets a question-only retry", async () => {
  const { fake, s } = make([REASON, V("hold"), Q("나라를 지키려면 무엇이 필요했을까요?")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("몰라요");
  assert.equal(st.phase, "asking"); assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.question);
});
test("prompt: doubting one's own first idea counts as revisit", () => {
  const revisit = E.SYSTEM_PROMPT.split(/\r?\n/).find((l) => l.includes('"revisit"(다시 볼 생각)'));
  assert.ok(revisit && revisit.includes("맞는지 모르겠어요") && /의심/.test(revisit), revisit);
});
test("principle: a hold after 'I'm not sure my idea is right' is asked again with revisit in view, not forced into a question", async () => {
  const { fake, s } = make([CHECK, V("hold"), V("revisit")]);
  await s.submitItems(three);
  const st = await s.submitAnswer("어... 그럼 제가 말한 게 맞는지 잘 모르겠어요.");
  assert.equal(st.verdict, "revisit"); assert.equal(fake.calls.length, 3);
  assert.equal(fake.calls.at(-1).schema, E.SCHEMAS.next); assert.match(lastNote(fake), /의심/);
});

// ---- 소넷·하이쿠 비교(2026-12-11): 반례 뒤 정리 첫째 줄이 대상 항목을 되풀이하면 한 번 다시 받기 ----
// Haiku는 반례 사례 20건 중 14건에서 첫째 줄(알게 된 것)에 둘째 줄(다시 생각한 것)과 같은 대상 항목을 적었습니다.
test("principle: a first summary line that repeats the counter target is asked again", async () => {
  const dup = VS(["1953년에 전쟁은 끝난 게 아니라 멈췄다", "1953년에 전쟁이 끝난 게 아니라 멈췄다", "정전과 종전은 어떻게 다를까요?"], "revisit");
  const fixed = VS(["북한이 남침했고 유엔군이 도와주었다", "1953년에 전쟁이 끝난 게 아니라 멈췄다", "정전과 종전은 어떻게 다를까요?"], "revisit");
  const { fake, s } = make([CHECK, dup, fixed]);
  await s.submitItems(three);
  const st = await s.submitAnswer("아, 멈춘 거네요");
  assert.equal(fake.calls.length, 3);
  assert.match(lastNote(fake), /대상 항목/); assert.match(lastNote(fake), /판정은 그대로/);
  assert.deepEqual(st.summary, fixed.summary); assert.equal(st.fallbacks, 0);
});
test("principle: the target check is only for counter — a reason summary about the asked item is kept", async () => {
  const ok = VS(["북한이 남침해 전쟁이 시작되었다", "힘으로 통일하려고 쳐들어왔다", "정전과 종전은 어떻게 다를까요?"], "strong");
  const { fake, s } = make([REASON, ok]);
  await s.submitItems(three);
  const st = await s.submitAnswer("힘으로 통일하려고요");
  assert.equal(fake.calls.length, 2); assert.deepEqual(st.summary, ok.summary);
});
test("lint: real Haiku and Sonnet first lines after a counterexample", () => {
  const items = ["고조선은 단군왕검이 세웠다", "발해는 삼국 시대에 고구려와 나란히 있던 나라다", "고려는 몽골에 오랫동안 맞서 싸웠다"];
  const checks = ["ok", "think", "ok"];
  const out = (l1) => ({ stage: "verdict", question: "", verdict: "revisit", summary: [l1, "발해는 고구려가 망한 뒤에 세워진 나라이다", "발해는 왜 고구려를 이었다고 했을까요?"] });
  assert.match(E.lint.styleProblem(out("고구려가 망한 뒤 고구려 사람들이 발해를 세웠어요"), items, checks, 1, "counter"), /대상 항목/);
  assert.equal(E.lint.styleProblem(out("단군왕검이 고조선을 세웠고 고려는 몽골에 오래 맞섰다"), items, checks, 1, "counter"), null);
  // 다른 맞는 항목이 없으면(나머지가 outside) 첫째 줄을 따지지 않습니다.
  assert.equal(E.lint.styleProblem(out("고구려가 망한 뒤 고구려 사람들이 발해를 세웠어요"), items, ["outside", "think", "outside"], 1, "counter"), null);
});
