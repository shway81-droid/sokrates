const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load } = require("./load");
const { cases, CORRECT } = load("tests/live-friend-cases.js");
const C = load("core/catalog.js");
const units = load("data/units.js");

const DATA = path.join(__dirname, "..", "data");
const topics = {};
for (const f of fs.readdirSync(DATA).filter((f) => /^topic-\d+-\d+\.js$/.test(f))) {
  const t = require(path.join(DATA, f));
  topics[t.id] = t;
}
const allMisc = new Set(Object.values(topics).flatMap((t) => t.misconceptions.map((m) => m.id)));
const FIELDS = new Set(["name", "group", "textbookId", "unitId", "key", "explanation", "answers", "mixup", "byMisc", "byTruth", "expect"]);

test("friend live cases: 3단원 18건 + 1·2단원 7건, 교과서마다 5건 이상", () => {
  assert.equal(cases.filter((c) => c.unitId === 3).length, 18);
  assert.equal(cases.filter((c) => c.group === "1·2단원").length, 7);
  assert.ok(cases.filter((c) => c.byTruth).every((c) => c.unitId !== 3 && !c.byMisc), "byTruth는 1·2단원에만, byMisc와 함께 쓰지 않음");
  for (const id of ["chunjae", "icecream", "visang"]) assert.ok(cases.filter((c) => c.textbookId === id).length >= 5, id);
});

test("friend live cases: 정해진 칸만 있음(학생 이름 칸 없음)", () => {
  for (const c of cases) for (const k of Object.keys(c)) assert.ok(FIELDS.has(k), `${c.name}: ${k}`);
});

test("friend live cases: 차시 key가 그대로 풀립니다", () => {
  for (const c of cases) {
    const sc = C.resolve(units, topics, { textbookId: c.textbookId, unitId: c.unitId, key: c.key });
    assert.equal(sc.textbookId, c.textbookId, c.name);
    assert.equal(sc.choice.key, c.key, c.name);
  }
});

test("friend live cases: 답은 비어 있지 않고, byMisc 의 id 는 데이터에 있음", () => {
  for (const c of cases) {
    assert.ok(c.explanation.trim() && c.mixup.trim(), c.name);
    assert.ok(c.answers.length > 0 && c.answers.every((a) => a.trim()), c.name);
    for (const id of Object.keys(c.byMisc || {})) assert.ok(allMisc.has(id), `${c.name}: ${id}`);
    assert.ok(c.expect && Object.keys(c.expect).length > 0, c.name);
  }
  // 바로잡는 답(CORRECT)은 그 표를 쓰는 가상 학생의 단원(3단원) 오개념에만 필요합니다. 1·2단원은 byTruth로 데이터의 바른 생각을 씁니다.
  const caseUnits = new Set(cases.filter((c) => c.byMisc === CORRECT).map((c) => String(c.unitId)));
  const caseTopics = units.filter((u) => caseUnits.has(String(u.id))).flatMap((u) => u.topics);
  for (const tid of caseTopics) for (const m of topics[tid].misconceptions) assert.ok(CORRECT[m.id], `바로잡는 답이 없음: ${m.id}`);
});
