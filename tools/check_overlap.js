// 오답 탐정 겹침 검사(PRD 7.3 ④): 같은 교과서·같은 차시에 함께 나올 수 있는 두 문제 A·B에서
// "A의 문장에 B의 정답 낱말(leakWords)이 있는가"를 모두 셉니다. 있으면 A를 보는 순간 B의 답이 보입니다.
// 실행: node tools/check_overlap.js [묶음 id ...]   (없으면 모든 묶음)
// 결과: 겹침마다 한 줄. 겹침이 없으면 "겹침 0"을 찍고 0으로 끝납니다. 겹침이 있으면 1로 끝납니다.
const fs = require("node:fs");
const path = require("node:path");

const DATA = path.join(__dirname, "..", "app", "data");
const want = process.argv.slice(2);
const flat = (t) => String(t).replace(/\s+/g, "");
const ids = fs.readdirSync(DATA).map((f) => (f.match(/^detective-(\d+-\d+)\.js$/) || [])[1]).filter(Boolean)
  .filter((id) => !want.length || want.includes(id)).sort();

let total = 0;
for (const id of ids) {
  const topic = require(path.join(DATA, `topic-${id}.js`));
  const { problems } = require(path.join(DATA, `detective-${id}.js`));
  const misc = new Map(topic.misconceptions.map((m) => [m.id, m]));
  const lessonOf = (p, tb) => (misc.get(p.misconception)?.sources[tb] || {}).lesson;
  const seen = new Set();
  for (const tb of topic.textbooks.map((t) => t.id)) {
    const mine = problems.filter((p) => p.textbooks.includes(tb));
    for (const a of mine) for (const b of mine) {
      if (a.misconception === b.misconception || lessonOf(a, tb) !== lessonOf(b, tb)) continue;
      const seenText = flat(a.sentences.join(" "));
      const hit = (b.leakWords || []).filter((w) => seenText.includes(flat(w)));
      const key = `${a.id}>${b.id}`;
      if (!hit.length || seen.has(key)) continue;
      seen.add(key);
      total++;
      console.log(`${tb} ${lessonOf(a, tb)}: ${a.id} 문장에 ${b.id} 정답 낱말 [${hit.join(", ")}]`);
    }
  }
}
console.log(total ? `겹침 ${total}` : "겹침 0");
process.exit(total ? 1 : 0);
