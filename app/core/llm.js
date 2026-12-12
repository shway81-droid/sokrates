// Claude 호출과 설정 저장. 나중에 서버(B안)로 옮길 때는 이 파일의 createClaudeLLM만 바꾸면 됩니다.
(function (root) {
  // SDK는 저장소 안 vendor 폴더의 한 파일 묶음을 씁니다(외부 CDN에 기대지 않음, 만든 방법: vendor/README.md).
  // import()는 이 스크립트(core/llm.js) 기준으로 주소를 풀므로 ../ 로 올라갑니다.
  const SDK_URL = "../vendor/anthropic-sdk-1.13.0.js";
  const MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"];
  const EFFORTS = ["low", "medium", "high"];
  const DEFAULTS = { model: "claude-haiku-5-5", effort: "low" };
  const KEYS = { apiKey: "sok.apiKey", model: "sok.model", effort: "sok.effort", forget: "sok.forgetKeyOnClose" };
  // 안전 문제로 답을 거절하면 다른 모델이 대신 답하는 서버 기능 (Haiku 5.5는 지원하지 않음)
  const FALLBACK_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5"];

  const defaultStorage = () => (typeof localStorage !== "undefined" ? localStorage : null);
  // "창을 닫으면 키 지우기"를 고르면 키를 sessionStorage에 둡니다: 같은 탭에서 새로 고쳐도 남고, 탭·창을 닫으면 브라우저가 지웁니다.
  const defaultSession = () => (typeof sessionStorage !== "undefined" ? sessionStorage : null);

  function safeGet(storage, key) {
    try { return storage ? storage.getItem(key) : null; } catch { return null; }
  }

  const safeSet = (storage, key, value) => { try { if (storage) storage.setItem(key, value); } catch { /* 저장이 막힌 브라우저 */ } };
  const safeRemove = (storage, key) => { try { if (storage) storage.removeItem(key); } catch { /* 무시 */ } };

  // forgetOnClose: 키를 이 창에만 둘지(선생님이 고른 값을 기억합니다). 키는 창에 둔 것을 먼저 봅니다.
  function loadSettings(storage = defaultStorage(), session = defaultSession()) {
    const model = safeGet(storage, KEYS.model);
    const effort = safeGet(storage, KEYS.effort);
    return {
      apiKey: safeGet(session, KEYS.apiKey) || safeGet(storage, KEYS.apiKey) || null,
      model: MODELS.includes(model) ? model : DEFAULTS.model,
      effort: EFFORTS.includes(effort) ? effort : DEFAULTS.effort,
      forgetOnClose: safeGet(storage, KEYS.forget) === "1",
    };
  }

  // apiKey를 비워 두면 지금 키를 그대로 두되, forgetOnClose가 바뀌었으면 키를 알맞은 곳으로 옮깁니다.
  function saveSettings(s, storage = defaultStorage(), session = defaultSession()) {
    if (s.model) safeSet(storage, KEYS.model, s.model);
    if (s.effort) safeSet(storage, KEYS.effort, s.effort);
    if (typeof s.forgetOnClose === "boolean") {
      if (s.forgetOnClose) safeSet(storage, KEYS.forget, "1"); else safeRemove(storage, KEYS.forget);
    }
    const forget = typeof s.forgetOnClose === "boolean" ? s.forgetOnClose : safeGet(storage, KEYS.forget) === "1";
    const key = (s.apiKey && s.apiKey.trim()) || safeGet(session, KEYS.apiKey) || safeGet(storage, KEYS.apiKey);
    if (!key) return;
    if (forget) { safeSet(session, KEYS.apiKey, key); safeRemove(storage, KEYS.apiKey); }
    else { safeSet(storage, KEYS.apiKey, key); safeRemove(session, KEYS.apiKey); }
  }

  function clearKey(storage = defaultStorage(), session = defaultSession()) {
    safeRemove(storage, KEYS.apiKey);
    safeRemove(session, KEYS.apiKey);
  }

  function buildRequest({ model, effort, system, messages, schema }) {
    const req = {
      model,
      max_tokens: 8000,
      system,
      messages,
      output_config: { effort, format: { type: "json_schema", schema } },
    };
    if (FALLBACK_MODELS.includes(model)) {
      req.betas = ["server-side-fallback-2026-07-01"];
      req.fallbacks = "default";
    }
    return req;
  }

  function parseResponse(msg) {
    if (msg.stop_reason === "refusal") throw new Error("AI가 답을 거절했습니다");
    const block = (msg.content || []).find((b) => b.type === "text");
    if (!block) throw new Error("AI 응답에 글이 없습니다");
    return JSON.parse(block.text);
  }

  let sdkPromise = null;
  function loadSdk() {
    if (!sdkPromise) {
      sdkPromise = import(SDK_URL).catch((e) => {
        sdkPromise = null; // 다음 시도에서 다시 불러옵니다
        throw e;
      });
    }
    return sdkPromise;
  }

  // 학교망이 응답 없이 끊어도 오래 기다리지 않게 합니다(최악 약 90초 뒤 오류 화면).
  function clientOptions(apiKey) {
    return { apiKey, dangerouslyAllowBrowser: true, timeout: 45000, maxRetries: 1 };
  }

  // 오류를 선생님이 할 일로 바꿔 말합니다. 학생에게 보이는 문구(ERROR_MESSAGE)와 따로, 오류 화면 아래에 작게 나옵니다.
  function describeError(e) {
    const status = e && (e.status ?? e.statusCode);
    const text = `${(e && e.name) || ""} ${(e && e.message) || ""}`;
    if (status === 401) return "API 키가 맞지 않아요. [설정 확인]에서 키를 다시 넣어 주세요.";
    if (status === 403) return "이 키로는 이 모델을 쓸 수 없어요. [설정 확인]에서 키나 모델을 바꿔 주세요.";
    if (status === 429) return "사용 한도에 걸렸어요. 잠시 뒤 [다시 시도]를 눌러 주세요. 계속되면 Claude Console에서 한도를 확인해 주세요.";
    if (status === 529 || /overloaded/i.test(text)) return "AI 서버가 붐벼요. 잠시 뒤 [다시 시도]를 눌러 주세요.";
    if (typeof status === "number" && status >= 500) return "AI 서버에 잠깐 문제가 생겼어요. 잠시 뒤 [다시 시도]를 눌러 주세요.";
    if (e && e.sdkLoad) return "AI 연결 도구 파일을 불러오지 못했어요. 페이지를 새로 고쳐 주세요.";
    if (/timeout|timed out/i.test(text)) return "AI 응답이 너무 오래 걸렸어요. 인터넷 연결을 확인하고 [다시 시도]를 눌러 주세요.";
    if (/connection|network|fetch/i.test(text)) return "인터넷 연결이 끊겼어요. 연결을 확인하고 [다시 시도]를 눌러 주세요.";
    return null;
  }
  const withHint = (e) => { if (e && typeof e === "object" && !e.hint) e.hint = describeError(e); return e; };

  async function sdkClient(apiKey) {
    let mod;
    try { mod = await loadSdk(); } catch (e) { e.sdkLoad = true; throw e; }
    const Anthropic = mod.default || mod.Anthropic;
    return new Anthropic(clientOptions(apiKey));
  }

  function createClaudeLLM(settings) {
    let client = null;
    return {
      async call({ system, messages, schema }) {
        try {
          if (!client) client = await sdkClient(settings.apiKey);
          const msg = await client.beta.messages.create(
            buildRequest({ model: settings.model, effort: settings.effort, system, messages, schema }));
          return parseResponse(msg);
        } catch (e) {
          throw withHint(e);
        }
      },
    };
  }

  // [설정]에서 키를 저장할 때 아주 짧은 호출로 키가 맞는지 확인합니다(첫 학생이 다 쓴 뒤에야 키 오류를 알게 되지 않게).
  // 돌려주는 값: { ok: true } 또는 { ok: false, badKey, hint }. badKey가 아니면(연결 문제 등) 키는 저장해도 됩니다.
  async function testKey(apiKey, model = DEFAULTS.model) {
    try {
      const client = await sdkClient(apiKey);
      await client.messages.create({ model, max_tokens: 1, messages: [{ role: "user", content: "안녕" }] });
      return { ok: true };
    } catch (e) {
      const status = e && (e.status ?? e.statusCode);
      return { ok: false, badKey: status === 401 || status === 403, hint: describeError(e) };
    }
  }

  const SokLLM = { SDK_URL, MODELS, EFFORTS, DEFAULTS, KEYS, loadSettings, saveSettings, clearKey, buildRequest, parseResponse, clientOptions, createClaudeLLM, describeError, testKey };
  if (typeof module !== "undefined" && module.exports) module.exports = SokLLM;
  else root.SokLLM = SokLLM;
})(this);
