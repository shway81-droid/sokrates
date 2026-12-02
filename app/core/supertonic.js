// 브라우저 안에서 도는 한국어 목소리(Supertonic 3). 서버 없이 이 컴퓨터가 직접 소리를 만듭니다.
// 바탕: supertone-inc/supertonic 의 web/helper.js (MIT License, Copyright (c) Supertone Inc.)를 줄이고
// 배열을 Float32Array 로 바꿔 빠르게 했습니다. 모델은 OpenRAIL-M 라이선스입니다.
// 모델 파일은 14MB 조각으로 나뉘어 있고(아티팩트 파일 한도), 한 번 받으면 브라우저 Cache Storage 에 둡니다.
// 쓰는 법: const eng = await SokSupertonic.load({ base: "voice/" }); const wav = await eng.synth("한 문장.", "M1", { speed, steps });
// 문장 나누기·차례로 틀기는 core/voice-speaker.js 가 맡습니다. 목소리 파일은 voices/M1.json 하나만 올립니다.
(function (root) {
  const CACHE = "sok-supertonic-3h-v1";
  const MODELS = ["duration_predictor", "text_encoder", "vector_estimator", "vocoder"];

  // ---------- 글 다듬기 (helper.js 의 preprocessText 와 같음) ----------
  const REPL = { "–": "-", "‑": "-", "—": "-", "_": " ", "“": '"', "”": '"', "‘": "'", "’": "'", "´": "'", "`": "'",
    "[": " ", "]": " ", "|": " ", "/": " ", "#": " ", "→": " ", "←": " " };
  function preprocess(text, lang) {
    text = text.normalize("NFKD");
    text = text.replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, "");
    for (const [k, v] of Object.entries(REPL)) text = text.replaceAll(k, v);
    text = text.replace(/[♥☆♡©\\]/g, "");
    text = text.replaceAll("@", " at ");
    text = text.replace(/ ,/g, ",").replace(/ \./g, ".").replace(/ !/g, "!").replace(/ \?/g, "?").replace(/ ;/g, ";").replace(/ :/g, ":").replace(/ '/g, "'");
    while (text.includes('""')) text = text.replace('""', '"');
    while (text.includes("''")) text = text.replace("''", "'");
    text = text.replace(/\s+/g, " ").trim();
    if (!/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(text)) text += ".";
    return `<${lang}>${text}</${lang}>`;
  }

  // 문장 나누기: 첫 문장을 먼저 만들어 읽기 시작하고, 읽는 동안 다음 문장을 만듭니다.
  // "좋아요."처럼 아주 짧은 문장은 다음 문장과 붙입니다(너무 잘게 끊으면 말투가 어색함).
  function sentences(text, minLen = 12) {
    const out = [];
    for (const para of text.split(/\n+/)) {
      let cur = "";
      for (const s of para.trim().split(/(?<=[.!?…])\s+/)) {
        if (!s) continue;
        cur = cur ? `${cur} ${s}` : s;
        if (cur.length >= minLen) { out.push(cur); cur = ""; }
      }
      if (cur.trim()) { if (out.length && cur.length < minLen) out[out.length - 1] += ` ${cur}`; else out.push(cur.trim()); }
    }
    return out;
  }

  // ---------- 파일 받기 (조각 → 하나로, Cache Storage 에 보관) ----------
  async function cachedFetch(url, onBytes) {
    let cache = null;
    try { cache = await caches.open(CACHE); } catch { /* 저장소가 막힌 브라우저 */ }
    if (cache) {
      try { const hit = await cache.match(url); if (hit) { const b = await hit.arrayBuffer(); onBytes(b.byteLength, true); return b; } } catch { /* 없으면 받기 */ }
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} 받기 실패 (${res.status})`);
    const b = await res.arrayBuffer();
    onBytes(b.byteLength, false);
    if (cache) { try { await cache.put(url, new Response(b.slice(0))); } catch { /* 공간이 모자라면 다음에 다시 받음 */ } }
    return b;
  }
  async function joined(base, entry, onBytes) {
    const parts = await Promise.all(entry.parts.map((p) => cachedFetch(base + p, onBytes)));
    const out = new Uint8Array(entry.bytes);
    let at = 0;
    for (const p of parts) { out.set(new Uint8Array(p), at); at += p.byteLength; }
    return out;
  }

  async function load({ base = "voice/", onProgress = () => {}, preferWasm = false, warmVoice = "M1" } = {}) {
    const ort = root.ort;
    if (!ort) throw new Error("onnxruntime-web 이 없습니다");
    const t0 = performance.now();
    const manifest = await (await fetch(base + "m/manifest.json")).json();
    const cfg = await (await fetch(base + "m/tts.json")).json();
    const indexer = await (await fetch(base + "m/unicode_indexer.json")).json();
    const total = Object.values(manifest).reduce((s, e) => s + e.bytes, 0);
    let got = 0, fromCache = 0;
    const onBytes = (n, cached) => { got += n; if (cached) fromCache += n; onProgress({ got, total, fromCache }); };

    const wasm = await joined(base, manifest.ort_wasm, onBytes);
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.wasmPaths = { mjs: new URL(base + "ort/ort-wasm-simd-threaded.jsep.mjs", location.href).href };
    ort.env.wasm.numThreads = 1; // 아티팩트 안에서는 여러 스레드를 쓸 수 없습니다
    const bytes = {};
    for (const k of MODELS) bytes[k] = await joined(base, manifest[k], onBytes);

    // 그래픽 기능(WebGPU)이 되면 먼저 써 보고, 안 되면 WASM 으로 돌아갑니다.
    let backend = "wasm";
    const make = (ep) => Promise.all(MODELS.map((k) => ort.InferenceSession.create(bytes[k], { executionProviders: [ep], graphOptimizationLevel: "all" })));
    let sess = null;
    if (!preferWasm && root.navigator && navigator.gpu) {
      try { if (await navigator.gpu.requestAdapter()) { sess = await make("webgpu"); backend = "webgpu"; } } catch (e) { console.warn("WebGPU 안 됨, WASM 으로", e); sess = null; }
    }
    if (!sess) sess = await make("wasm");
    const [dp, enc, est, voc] = sess;
    const sr = cfg.ae.sample_rate;
    const chunk = cfg.ae.base_chunk_size * cfg.ttl.chunk_compress_factor;
    const latentDim = cfg.ttl.latent_dim * cfg.ttl.chunk_compress_factor;
    const styles = {};

    async function style(id) {
      if (styles[id]) return styles[id];
      const j = await (await fetch(`${base}voices/${id}.json`)).json();
      const t = (s) => new ort.Tensor("float32", Float32Array.from(s.data.flat(Infinity)), s.dims);
      return (styles[id] = { ttl: t(j.style_ttl), dp: t(j.style_dp) });
    }

    function randn(n) {
      const a = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const u1 = Math.max(0.0001, Math.random()), u2 = Math.random();
        a[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      }
      return a;
    }

    // 한 덩어리(한두 문장)를 소리로 만듭니다.
    async function synthOne(text, st, { speed = 1.05, steps = 8 } = {}) {
      const p = preprocess(text, "ko");
      const ids = new BigInt64Array(p.length);
      for (let j = 0; j < p.length; j++) { const c = p.codePointAt(j); ids[j] = BigInt(c < indexer.length ? indexer[c] : -1); }
      const textIds = new ort.Tensor("int64", ids, [1, p.length]);
      const textMask = new ort.Tensor("float32", new Float32Array(p.length).fill(1), [1, 1, p.length]);
      const dur = (await dp.run({ text_ids: textIds, style_dp: st.dp, text_mask: textMask })).duration.data[0] / speed;
      const textEmb = (await enc.run({ text_ids: textIds, style_ttl: st.ttl, text_mask: textMask })).text_emb;
      const wavLen = Math.floor(dur * sr);
      const L = Math.floor((wavLen + chunk - 1) / chunk);
      let xt = randn(latentDim * L);
      const latentMask = new ort.Tensor("float32", new Float32Array(L).fill(1), [1, 1, L]);
      const totalStep = new ort.Tensor("float32", new Float32Array([steps]), [1]);
      for (let s = 0; s < steps; s++) {
        const out = await est.run({ noisy_latent: new ort.Tensor("float32", xt, [1, latentDim, L]), text_emb: textEmb, style_ttl: st.ttl,
          latent_mask: latentMask, text_mask: textMask, current_step: new ort.Tensor("float32", new Float32Array([s]), [1]), total_step: totalStep });
        xt = new Float32Array(out.denoised_latent.data);
      }
      const wav = (await voc.run({ latent: new ort.Tensor("float32", xt, [1, latentDim, L]) })).wav_tts.data;
      return new Float32Array(wav.subarray ? wav.subarray(0, Math.min(wav.length, wavLen)) : wav.slice(0, wavLen));
    }

    // 첫 계산은 그래픽 기능 준비 때문에 느립니다. 짧은 글로 미리 한 번 돌려 둡니다.
    const loadMs = performance.now() - t0;
    const tw = performance.now();
    await synthOne("안녕하세요.", await style(warmVoice), { steps: 1 });
    const warmMs = performance.now() - tw;

    return {
      backend, sampleRate: sr, loadMs, warmMs,
      sentences,
      // 한 문장을 소리(Float32Array, sampleRate)로 만듭니다.
      async synth(text, voiceId, opts = {}) {
        return synthOne(text, await style(voiceId), opts);
      },
    };
  }

  root.SokSupertonic = { load, sentences, preprocess };
})(this);
