// 오답 탐정 문제의 "맞는 문장"(숨은 틀린 문장 말고 3개)이 아직 안 배운 내용을 쓰지 않는지 검사합니다.
// 2026-12-11: 2-2.m10.a(강화도 조약·서양식 건물을 2-9차시에), 1-1(단양 금굴을 1-1차시에) 같은 문제를 막으려고 만들었습니다.
//
// 방법: 눈에 띄는 고유 낱말(지명·유물·인물·사건·제도) 목록 TERMS 가운데 문장에 나온 낱말이,
// 그 문제를 내는 교과서마다 "그 오개념 차시까지 배운 개념·바른 생각(truth)" 안에 있어야 합니다.
// 한계: TERMS 에 없는 낱말(일반 낱말, 동사 등)은 검사하지 못합니다. 새 고유 낱말을 쓰면 TERMS 에도 넣어 주세요.
// 개념 데이터에 출처가 빠졌지만 교과서 원문(work/)에서 그 차시에 나오는 것을 확인한 낱말은 TAUGHT_FROM 에 적습니다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DATA = path.join(__dirname, "..", "data");
const units = require(path.join(DATA, "units.js"));
const squash = (s) => String(s).replace(/\s+/g, "");

// 같은 무리(배열)의 낱말은 같은 것으로 봅니다. 한 글자 낱말이나 일반 낱말(예: "과거")은 넣지 않습니다.
const TERMS = [
  // 1단원
  ["단양 금굴", "금굴"], ["암사동"], ["전곡리"], ["주먹도끼"], ["슴베찌르개"], ["쌍코뿔이"], ["빗살무늬"],
  ["가락바퀴"], ["민무늬"], ["반달 돌칼"], ["고인돌"], ["비파형 동검"], ["8조법"], ["삼국유사"], ["한서"],
  ["졸본"], ["국내성"], ["광개토"], ["장수왕"], ["근초고왕"], ["진흥왕"], ["무령왕"], ["칠지도"], ["미륵사"],
  ["벽화"], ["무용총"], ["안악"], ["수산리"], ["불국사"], ["석굴암"], ["촌락 문서"], ["대조영"], ["말갈"],
  ["수막새"], ["견훤"], ["궁예"], ["광종"], ["성종"], ["과거제"], ["노비안검"], ["벽란도"], ["서희"],
  ["강감찬"], ["귀주"], ["팔만대장경"], ["초조대장경"], ["직지"], ["금속 활자"], ["청자"], ["상감"],
  ["변발"], ["삼별초"], ["연등회"], ["팔관회"], ["손변"], ["고려도경"], ["목간"],
  // 2단원
  ["이성계"], ["정도전"], ["8도", "팔도"], ["위화도"], ["경복궁"], ["근정전"], ["종묘"], ["사직단"], ["숭례문"], ["흥인지문"],
  ["성균관"], ["향교"], ["서원"], ["서당"], ["경국대전"], ["삼강행실도"], ["훈민정음"], ["집현전"], ["측우기"],
  ["자격루"], ["혼천의"], ["4군", "6진"], ["여진"], ["호패"], ["관례"], ["혼례"], ["상례"], ["제례"], ["향약"],
  ["임진왜란"], ["병자호란"], ["이순신"], ["거북선"], ["남한산성"], ["탕평"], ["규장각"], ["화성"], ["세도"],
  ["홍경래"], ["자연재해"], ["전염병"], ["봉기"], ["모내기"], ["장시"], ["보부상"], ["상평통보"], ["공명첩"],
  ["족보"], ["실학"], ["자명종"], ["천리경"], ["세계지도"], ["천주교"], ["동학"], ["최제우"], ["판소리"],
  ["탈놀이"], ["한글 소설"], ["풍속화"], ["민화"], ["흥선 대원군"], ["척화비"], ["강화도 조약"], ["개항"],
  ["갑신정변"], ["전봉준"], ["갑오개혁"], ["청일 전쟁"], ["대한 제국"], ["독립 협회"], ["독립신문"], ["전차"],
  ["전등"], ["철도"], ["서양식"],
  // 3단원
  ["을사늑약"], ["헤이그"], ["의병"], ["안중근"], ["이토 히로부미"], ["이재명"], ["이완용"], ["총독"], ["헌병"],
  ["토지 조사"], ["3·1 운동"], ["유관순"], ["임시 정부"], ["연해주"], ["만주"], ["봉오동"], ["청산리"],
  ["김좌진"], ["홍범도"], ["이봉창"], ["윤봉길"], ["한인 애국단"], ["물산 장려"], ["조선어 학회"], ["6·10"],
  ["광주 학생"], ["신채호"], ["창씨개명", "일본식 성"], ["광복"], ["38도선"], ["소련"], ["미군"],
  ["5·10", "총선거"], ["제헌"], ["이승만"], ["김구"], ["대한민국 정부"], ["북한군"], ["중국군"],
  ["국제 연합군"], ["인천 상륙"], ["1·4 후퇴"], ["낙동강"], ["압록강"], ["부산"], ["피란"], ["정전"],
  ["휴전선"], ["이산가족"], ["전쟁고아"], ["흥남"],
].map((g) => g.map(squash));

// 교과서 원문에서 그 차시(또는 더 앞)부터 나오는 것을 확인했지만 개념 출처에는 빠진 낱말. 값은 처음 나오는 차시 id.
const TAUGHT_FROM = {
  chunjae: { 주먹도끼: "1-2", 슴베찌르개: "1-2", 쌍코뿔이: "1-2", 한서: "1-3", 무용총: "1-7", 안악: "1-7", 수산리: "1-7" },
  icecream: { 암사동: "1-3", 한서: "1-6", 무용총: "1-9", 안악: "1-9", 수산리: "1-9", 혼천의: "2-6", 거북선: "2-7" },
  visang: { 무용총: "1-8", 안악: "1-8", 수산리: "1-8", 성종: "1-12", 경복궁: "2-2", 숭례문: "2-2", 호패: "2-2", 거북선: "2-6" },
};

// 묶음(topic)과 오답 탐정 데이터를 진도 순서대로 읽습니다.
const topicIds = units.flatMap((u) => u.topics);
const topics = topicIds.map((id) => require(path.join(DATA, `topic-${id}.js`)));
const sets = topicIds.map((id) => require(path.join(DATA, `detective-${id}.js`)));

// 교과서마다 차시 id → 전체 진도 순번(단원을 넘어 이어짐)
const order = {};
for (const t of topics) {
  for (const tb of t.textbooks) {
    order[tb.id] = order[tb.id] || new Map();
    for (const l of tb.lessons) if (!order[tb.id].has(l.id)) order[tb.id].set(l.id, order[tb.id].size);
  }
}

// 배운 내용 = 개념 text + 오개념 truth (그 교과서 출처가 있는 것만)
const items = topics.flatMap((t) => [
  ...t.concepts.map((c) => ({ text: c.text, sources: c.sources })),
  ...t.misconceptions.map((m) => ({ text: m.truth, sources: m.sources })),
]);
const scopeCache = new Map();
function scopeText(tb, idx) {
  const k = `${tb}@${idx}`;
  if (!scopeCache.has(k)) {
    const text = items
      .filter((x) => x.sources[tb] && order[tb].get(x.sources[tb].lesson) <= idx)
      .map((x) => squash(x.text))
      .join("|");
    scopeCache.set(k, text);
  }
  return scopeCache.get(k);
}
function taught(tb, idx, group) {
  const text = scopeText(tb, idx);
  if (group.some((w) => text.includes(w))) return true;
  const extra = TAUGHT_FROM[tb] || {};
  return group.some((w) => extra[w] && order[tb].get(extra[w]) <= idx);
}

test("TAUGHT_FROM points at real lessons and listed terms", () => {
  const all = new Set(TERMS.flat());
  for (const [tb, map] of Object.entries(TAUGHT_FROM)) {
    assert.ok(order[tb], `없는 교과서 ${tb}`);
    for (const [w, lesson] of Object.entries(map)) {
      assert.ok(order[tb].has(lesson), `${tb} ${w}: 없는 차시 ${lesson}`);
      assert.ok(all.has(squash(w)), `${tb} ${w}: TERMS 에 없는 낱말`);
    }
  }
});

test("visible detective sentences use only terms taught by that lesson in every listed textbook", () => {
  const misc = new Map(topics.flatMap((t) => t.misconceptions.map((m) => [m.id, m])));
  const bad = [];
  for (const d of sets) {
    for (const p of d.problems) {
      const m = misc.get(p.misconception);
      for (const tb of p.textbooks) {
        const lesson = m.sources[tb] && m.sources[tb].lesson;
        const idx = order[tb] && order[tb].get(lesson);
        assert.ok(idx !== undefined, `${p.id} ${tb}: 차시 ${lesson} 를 찾지 못함`);
        p.sentences.forEach((s, i) => {
          if (i === p.hidden) return; // 숨은 틀린 문장은 일부러 틀린 내용이라 빼고 봅니다
          const flat = squash(s);
          for (const g of TERMS) {
            const hit = g.find((w) => flat.includes(w));
            if (hit && !taught(tb, idx, g)) bad.push(`${p.id} #${i} ${tb}@${lesson} [${hit}] ${s}`);
          }
        });
      }
    }
  }
  assert.deepEqual(bad, [], `아직 안 배운 낱말이 보이는 문장:\n${bad.join("\n")}`);
});
