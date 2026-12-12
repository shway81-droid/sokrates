const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("./load").load("core/llm.js");

// localStorage 흉내
function mem(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const args = { model: "claude-haiku-5-5", effort: "low", system: "S", messages: [{ role: "user", content: "U" }], schema: { type: "object" } };

test("defaults when empty", () => assert.deepEqual(L.loadSettings(mem()), { apiKey: null, model: "claude-haiku-5-5", effort: "low", forgetOnClose: false }));
test("save and load", () => { const m = mem(); L.saveSettings({ apiKey: "k", model: "claude-sonnet-5-5", effort: "medium" }, m); assert.deepEqual(L.loadSettings(m), { apiKey: "k", model: "claude-sonnet-5-5", effort: "medium", forgetOnClose: false }); });
test("unknown model falls back to default", () => assert.equal(L.loadSettings(mem({ "sok.model": "gpt-x" })).model, "claude-haiku-5-5"));
test("clearKey removes only key", () => { const m = mem({ "sok.apiKey": "x", "sok.model": "claude-sonnet-5-5" }); L.clearKey(m); assert.equal(m.getItem("sok.apiKey"), null); assert.equal(m.getItem("sok.model"), "claude-sonnet-5-5"); });
test("storage that throws is tolerated", () => { const bad = { getItem() { throw new Error("blocked"); } }; assert.deepEqual(L.loadSettings(bad), { apiKey: null, model: "claude-haiku-5-5", effort: "low", forgetOnClose: false }); });
test("request uses structured output", () => { const r = L.buildRequest(args); assert.deepEqual(r.output_config.format, { type: "json_schema", schema: args.schema }); assert.equal(r.output_config.effort, "low"); assert.equal(r.model, "claude-haiku-5-5"); assert.equal(r.system, "S"); assert.ok(r.max_tokens >= 4000); });
test("fallback on opus/sonnet only", () => {
  const o = L.buildRequest({ ...args, model: "claude-opus-5-5" });
  assert.equal(o.fallbacks, "default"); assert.deepEqual(o.betas, ["server-side-fallback-2026-07-01"]);
  const h = L.buildRequest({ ...args, model: "claude-haiku-5-5" });
  assert.equal(h.fallbacks, undefined); assert.equal(h.betas, undefined);
});
test("no thinking/temperature fields", () => { const r = L.buildRequest(args); assert.equal(r.thinking, undefined); assert.equal(r.temperature, undefined); });
test("parse response text block", () => assert.deepEqual(L.parseResponse({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: '{"a":1}' }] }), { a: 1 }));
test("refusal throws", () => assert.throws(() => L.parseResponse({ stop_reason: "refusal", content: [] }), /거절/));
test("no text block throws", () => assert.throws(() => L.parseResponse({ stop_reason: "end_turn", content: [] })));
test("client gives up a hung request quickly", () => {
  const o = L.clientOptions("k");
  assert.equal(o.apiKey, "k"); assert.equal(o.dangerouslyAllowBrowser, true);
  assert.ok(o.timeout <= 45000, "timeout"); assert.ok(o.maxRetries <= 1, "maxRetries");
});

// ---- 1순위 보완(2026-12-11): 선생님용 오류 원인 안내 ----
test("describeError turns API errors into teacher actions", () => {
  assert.match(L.describeError({ status: 401 }), /API 키/);
  assert.match(L.describeError({ status: 429 }), /한도/);
  assert.match(L.describeError({ status: 529 }), /붐벼/);
  assert.match(L.describeError({ name: "APIError", message: "Overloaded" }), /붐벼/);
  assert.match(L.describeError({ status: 500 }), /서버/);
  assert.match(L.describeError({ sdkLoad: true, message: "Failed to fetch dynamically imported module" }), /새로 고쳐/);
  assert.match(L.describeError({ name: "APIConnectionTimeoutError", message: "Request timed out." }), /오래/);
  assert.match(L.describeError({ name: "APIConnectionError", message: "Connection error." }), /인터넷/);
  assert.equal(L.describeError(new Error("AI 응답에 글이 없습니다")), null);
});

// ---- 2026-12-12: "창을 닫으면 키 지우기" ----
test("forgetOnClose keeps the key only in session storage, and remembers the choice", () => {
  const local = mem({ "sok.apiKey": "old" }), sess = mem();
  L.saveSettings({ apiKey: "new", model: "claude-haiku-5-5", effort: "low", forgetOnClose: true }, local, sess);
  assert.equal(local.getItem("sok.apiKey"), null); assert.equal(sess.getItem("sok.apiKey"), "new");
  assert.deepEqual(L.loadSettings(local, sess), { apiKey: "new", model: "claude-haiku-5-5", effort: "low", forgetOnClose: true });
  assert.equal(L.loadSettings(local, mem()).apiKey, null); // 창을 닫은 뒤(새 세션)에는 키가 없음
});
test("turning forgetOnClose on or off without a new key moves the saved key", () => {
  const local = mem({ "sok.apiKey": "k" }), sess = mem();
  L.saveSettings({ model: "claude-haiku-5-5", effort: "low", forgetOnClose: true }, local, sess);
  assert.equal(local.getItem("sok.apiKey"), null); assert.equal(sess.getItem("sok.apiKey"), "k");
  L.saveSettings({ model: "claude-haiku-5-5", effort: "low", forgetOnClose: false }, local, sess);
  assert.equal(local.getItem("sok.apiKey"), "k"); assert.equal(sess.getItem("sok.apiKey"), null);
});
test("clearKey removes the key from both places", () => {
  const local = mem({ "sok.apiKey": "a" }), sess = mem({ "sok.apiKey": "b" });
  L.clearKey(local, sess);
  assert.equal(local.getItem("sok.apiKey"), null); assert.equal(sess.getItem("sok.apiKey"), null);
});
test("the SDK comes from the repository, not a CDN", () => {
  assert.equal(L.SDK_URL, "../vendor/anthropic-sdk-1.13.0.js");
  const fs = require("node:fs"), path = require("node:path");
  const code = fs.readFileSync(path.join(__dirname, "../vendor/anthropic-sdk-1.13.0.js"), "utf8");
  assert.doesNotMatch(code, /(from|import)\s*\(?\s*["'](https?:|\/npm\/)/); // 밖의 주소를 다시 불러오지 않음
});
