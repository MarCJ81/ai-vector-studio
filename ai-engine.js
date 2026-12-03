/* ============================================================
   ai-engine.js · Unlimited-SVG 연결 클라이언트
   ------------------------------------------------------------
   두 갈래
     1) 공식 Hugging Face Space (baidu/Unlimited-SVG, ZeroGPU)
        - 브라우저에서 직접 호출을 시도한다. Space 는 CORS 를 열어 주지
          않으므로 보통 'unreachable' 로 끝난다 → 앱은 원인과 함께
          새 탭에서 여는 버튼을 보여 준다.
     2) 내 PC / 무료 Colab GPU (vLLM, OpenAI 호환)
        - POST {base}/v1/chat/completions, 이미지는 data URL, 프롬프트 " SVG:"
        - 없으면 커스텀 {base}/vectorize (JSON {image, temperature})
   모델 카드: 2048×2048 회색(127,127,127) 패딩, temperature 0~0.3 도면 /
   0.5~0.8 사진, 최대 30,000 토큰, 출력에서 첫 <svg>…</svg> 를 취한다.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AiEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var SPACE_PAGE = 'https://huggingface.co/spaces/baidu/Unlimited-SVG';
  var SPACE_API = 'https://baidu-unlimited-svg.hf.space';
  var MODEL_ID = 'Unlimited-SVG';
  var PROMPT = '<image> SVG:';
  var MAX_TOKENS = 30000;
  var TIMEOUT_MS = 600000;

  /* ==========================================================
     0 · 오류
     ========================================================== */
  function aiError(code, message, extra) {
    var e = new Error(message || code);
    e.code = code;
    if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
    return e;
  }

  function classifyError(err, context) {
    if (!err) return { code: 'unknown', message: '알 수 없는 오류' };
    if (err.code && /^(cors|http|auth|timeout|empty|queue|aborted|unreachable|bad-svg|parse)$/.test(err.code)) {
      return { code: err.code, message: err.message, status: err.status, detail: err.detail };
    }
    if (err.name === 'AbortError') {
      return { code: context === 'timeout' ? 'timeout' : 'aborted', message: err.message };
    }
    if (err instanceof TypeError) {
      return {
        code: 'cors',
        message: '서버에 닿지 못했습니다. 주소·서버 실행·CORS 허용을 확인하세요.',
        detail: err.message
      };
    }
    return { code: 'unknown', message: err.message || String(err) };
  }

  /* ==========================================================
     1 · 텍스트에서 SVG 꺼내기
     ========================================================== */
  function extractSvg(text) {
    var s = String(text == null ? '' : text);
    if (!s) return null;
    // 코드펜스 안에 들어 있는 경우가 흔하다
    var fence = s.match(/```(?:svg|xml)?\s*([\s\S]*?)```/i);
    if (fence && /<svg\b/i.test(fence[1])) s = fence[1];
    var m = s.match(/<svg\b[\s\S]*?<\/svg>/i);
    if (!m) return null;
    var svg = m[0];
    // 모델이 남긴 마크다운·설명 제거
    return svg.trim();
  }

  /* ==========================================================
     2 · 주소 정리
     ========================================================== */
  function normalizeBase(url) {
    var u = String(url || '').trim();
    if (!u) return '';
    u = u.replace(/\s+/g, '');
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/v1$/i, '');
    return u;
  }

  function authHeaders(key) {
    var h = {};
    if (key) h.Authorization = /^bearer\s/i.test(key) ? key : 'Bearer ' + key;
    return h;
  }

  /* ==========================================================
     3 · 요청 본문
     ========================================================== */
  function buildChatBody(dataUrl, opts) {
    var o = opts || {};
    return {
      model: o.model || MODEL_ID,
      messages: [{
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: dataUrl } },
          { type: 'text', text: PROMPT }
        ]
      }],
      temperature: o.temperature == null ? 0.1 : Number(o.temperature),
      top_p: 1,
      max_tokens: o.maxTokens || MAX_TOKENS,
      stream: true
    };
  }

  function buildCustomBody(dataUrl, opts) {
    var o = opts || {};
    return {
      image: dataUrl,
      prompt: PROMPT,
      temperature: o.temperature == null ? 0.1 : Number(o.temperature),
      max_tokens: o.maxTokens || MAX_TOKENS
    };
  }

  /* ==========================================================
     4 · 스트림 읽기
     ========================================================== */
  function parseSSEBlock(block) {
    var out = [];
    String(block || '').split(/\r?\n/).forEach(function (line) {
      if (line.indexOf('data:') !== 0) return;
      var payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      try { out.push(JSON.parse(payload)); } catch (e) { /* keep-alive 등 */ }
    });
    return out;
  }

  async function readStream(res, onDelta) {
    var reader = res.body.getReader();
    var dec = new TextDecoder();
    var buf = '';
    var text = '';
    var consume = function (block) {
      var events = parseSSEBlock(block);
      for (var i = 0; i < events.length; i++) {
        var j = events[i];
        if (j && j.error) throw aiError('queue', String(j.error));
        var d = deltaOf(j);
        if (d) {
          text += d;
          if (onDelta) onDelta(text);
        }
      }
    };
    while (true) {
      var r = await reader.read();
      if (r.done) break;
      buf += dec.decode(r.value, { stream: true });
      var idx;
      while ((idx = buf.search(/\r?\n\r?\n/)) >= 0) {
        var block = buf.slice(0, idx);
        buf = buf.slice(idx + (buf.charAt(idx) === '\r' ? 4 : 2));
        consume(block);
      }
    }
    // 마지막 블록
    if (buf.trim()) consume(buf);
    return text;
  }

  /** OpenAI 델타 · HF Space({"add":"…"}) 둘 다 */
  function deltaOf(j) {
    if (!j) return '';
    if (typeof j.add === 'string') return j.add;
    if (j.error) return '';
    if (j.choices && j.choices[0]) {
      var c = j.choices[0];
      if (c.delta && c.delta.content) return c.delta.content;
      if (c.message && typeof c.message.content === 'string') return c.message.content;
    }
    return '';
  }

  function readJsonContent(json) {
    if (!json) return '';
    if (typeof json === 'string') return json;
    if (json.svg) return json.svg;
    if (json.output) return typeof json.output === 'string' ? json.output : extractSvg(JSON.stringify(json.output)) || '';
    if (json.text) return json.text;
    if (json.choices && json.choices[0]) {
      var c = json.choices[0];
      if (c.message && c.message.content) return typeof c.message.content === 'string' ? c.message.content : JSON.stringify(c.message.content);
      if (c.delta && c.delta.content) return c.delta.content;
    }
    return '';
  }

  /* ==========================================================
     5 · 연결 테스트
     ========================================================== */
  async function testConnection(baseUrl, key) {
    var base = normalizeBase(baseUrl);
    if (!base) throw aiError('unreachable', '서버 주소가 비어 있습니다.');
    var headers = authHeaders(key);
    var t0 = Date.now();

    var res;
    try {
      res = await fetchWithTimeout(base + '/v1/models', { headers: headers }, 12000, 'timeout');
    } catch (e) {
      throw aiError('unreachable', '서버에 닿지 못했습니다.', { detail: e.message });
    }
    if (res.ok) {
      var json = null;
      try { json = await res.json(); } catch (e) { /* ignore */ }
      var models = (json && json.data) ? json.data.map(function (m) { return m.id; }) : [];
      return { ok: true, via: '/v1/models', models: models, latency: Date.now() - t0 };
    }
    if (res.status === 401 || res.status === 403) throw aiError('auth', 'API 키가 거부되었습니다.', { status: res.status });

    try {
      var h = await fetchWithTimeout(base + '/health', { headers: headers }, 8000, 'timeout');
      if (h.ok) return { ok: true, via: '/health', models: [], latency: Date.now() - t0 };
    } catch (e2) { /* noop */ }
    throw aiError('http', '연결 테스트 실패 (HTTP ' + res.status + ')', { status: res.status });
  }

  async function fetchWithTimeout(url, init, ms) {
    if (init && init.signal === null) delete init.signal;
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms);
    var ext = init && init.signal;
    if (ext && ext.addEventListener) ext.addEventListener('abort', function () { ctrl.abort(); });
    try {
      return await fetch(url, Object.assign({}, init, { signal: ctrl.signal, mode: 'cors' }));
    } catch (e) {
      if (e.name === 'AbortError') throw aiError('timeout', '시간 초과 (' + Math.round(ms / 1000) + '초)');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ==========================================================
     6 · 변환 호출
     ========================================================== */
  async function vectorizeOpenAI(baseUrl, dataUrl, opts) {
    var base = normalizeBase(baseUrl);
    var o = opts || {};
    var headers = Object.assign({ 'Content-Type': 'application/json' }, authHeaders(o.key));
    var ctrl = new AbortController();
    var timedOut = false;
    var timer = setTimeout(function () { timedOut = true; ctrl.abort(); }, o.timeoutMs || TIMEOUT_MS);
    if (o.signal && o.signal.addEventListener) o.signal.addEventListener('abort', function () { ctrl.abort(); });
    var onProgress = o.onProgress;
    var started = Date.now();
    var ticks = setInterval(function () {
      if (onProgress) onProgress({ chars: 0, elapsed: Date.now() - started, phase: 'wait' });
    }, 1000);
    try {
      var res = await fetch(base + '/v1/chat/completions', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(buildChatBody(dataUrl, o)),
        signal: ctrl.signal,
        mode: 'cors'
      });
      if (!res.ok) {
        var body = '';
        try { body = (await res.text()).slice(0, 600); } catch (e) { /* noop */ }
        var code = res.status === 401 || res.status === 403 ? 'auth' : (res.status === 429 ? 'queue' : 'http');
        throw aiError(code, 'HTTP ' + res.status, { status: res.status, detail: body });
      }
      var ctype = (res.headers.get('content-type') || '').toLowerCase();
      var text;
      if (ctype.indexOf('application/json') >= 0 || !res.body) {
        text = readJsonContent(await res.json());
      } else {
        var chars = 0;
        text = await readStream(res, function (acc) {
          chars = acc.length;
          if (onProgress) onProgress({ chars: chars, elapsed: Date.now() - started, phase: 'stream' });
        });
      }
      if (!text) throw aiError('empty', '모델이 빈 응답을 보냈습니다.');
      return { text: text, elapsed: Date.now() - started, via: '/v1/chat/completions' };
    } catch (e) {
      if (e.name === 'AbortError') throw aiError(timedOut ? 'timeout' : 'aborted', timedOut ? '시간 초과' : '요청을 멈췄습니다.');
      throw e;
    } finally {
      clearTimeout(timer);
      clearInterval(ticks);
    }
  }

  async function vectorizeCustom(baseUrl, dataUrl, opts) {
    var base = normalizeBase(baseUrl);
    var o = opts || {};
    var headers = Object.assign({ 'Content-Type': 'application/json' }, authHeaders(o.key));
    var started = Date.now();
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, o.timeoutMs || TIMEOUT_MS);
    if (o.signal && o.signal.addEventListener) o.signal.addEventListener('abort', function () { ctrl.abort(); });
    var res;
    try {
      res = await fetch(base + '/vectorize', {
        method: 'POST', headers: headers,
        body: JSON.stringify(buildCustomBody(dataUrl, o)),
        signal: ctrl.signal,
        mode: 'cors'
      });
    } catch (e) {
      if (e.name === 'AbortError') throw aiError('aborted', '요청을 멈췄습니다.');
      throw e;
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      var detail = '';
      try { detail = (await res.text()).slice(0, 600); } catch (e) { /* noop */ }
      throw aiError(res.status === 401 || res.status === 403 ? 'auth' : 'http', 'HTTP ' + res.status, { status: res.status, detail: detail });
    }
    var ctype = (res.headers.get('content-type') || '').toLowerCase();
    var text;
    if (ctype.indexOf('application/json') >= 0) text = readJsonContent(await res.json());
    else text = await res.text();
    if (!text) throw aiError('empty', '서버가 빈 응답을 보냈습니다.');
    return { text: text, elapsed: Date.now() - started, via: '/vectorize' };
  }

  /**
   * 내 PC/Colab 서버 호출. OpenAI 호환이 먼저, 404/405 면 커스텀 /vectorize.
   */
  async function vectorizeServer(baseUrl, dataUrl, opts) {
    try {
      return await vectorizeOpenAI(baseUrl, dataUrl, opts);
    } catch (e) {
      if (e && e.code === 'http' && (e.status === 404 || e.status === 405)) {
        return await vectorizeCustom(baseUrl, dataUrl, opts);
      }
      throw e;
    }
  }

  /* ==========================================================
     7 · HF Space (공식 데모)
     ========================================================== */
  async function spaceGenerate(dataUrl, opts) {
    var o = opts || {};
    var started = Date.now();
    var blob;
    try {
      blob = await (await fetch(dataUrl)).blob();
    } catch (e) {
      throw aiError('unreachable', '이미지를 준비하지 못했습니다.');
    }
    var up;
    try {
      up = await fetchWithTimeout(SPACE_API + '/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: blob,
        signal: o.signal || null
      }, 25000, 'timeout');
    } catch (e) {
      throw aiError('unreachable', 'HF Space 에 닿지 못했습니다.', { detail: e.message });
    }
    if (!up.ok) throw aiError('http', 'HF Space 업로드 실패 (HTTP ' + up.status + ')', { status: up.status });
    var upJson;
    try { upJson = await up.json(); } catch (e) {
      throw aiError('unreachable', 'HF Space 응답을 읽지 못했습니다.', { detail: e.message });
    }
    var path = upJson && upJson.path;
    if (!path) throw aiError('empty', 'HF Space 가 업로드 경로를 주지 않았습니다.');

    var text = '';
    var partial = '';
    for (var take = 0; take < 8; take++) {
      var call;
      try {
        call = await fetchWithTimeout(SPACE_API + '/gradio_api/call/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: [path, o.temperature == null ? 0.1 : Number(o.temperature), o.maxTokens || MAX_TOKENS, partial] }),
          signal: o.signal || null
        }, 25000, 'timeout');
      } catch (e) {
        throw aiError('unreachable', 'HF Space 호출이 브라우저에서 차단되었습니다.', { detail: e.message });
      }
      if (!call.ok) throw aiError('queue', 'HF Space 대기열이 응답하지 않습니다 (HTTP ' + call.status + ').', { status: call.status });
      var callJson = await call.json();
      var eventId = callJson && callJson.event_id;
      if (!eventId) throw aiError('queue', 'HF Space 이벤트를 받지 못했습니다.');

      var res = await fetchWithTimeout(SPACE_API + '/gradio_api/call/generate/' + eventId, { signal: o.signal || null }, 300000, 'timeout');
      if (!res.ok) throw aiError('queue', 'HF Space 스트림 오류 (HTTP ' + res.status + ')', { status: res.status });
      var before = text.length;
      var chunk = await readStream(res, function (acc) {
        if (o.onProgress) o.onProgress({ chars: before + acc.length, elapsed: Date.now() - started, phase: 'stream' });
      });
      text += chunk;
      // 완성된 </svg> 가 나오면 끝. 아니면 이어 그리기(긴 SVG는 GPU 테이크를 넘긴다).
      if (/<\/svg\s*>/i.test(text)) break;
      if (!chunk) break;
      partial = text;
      if (o.onProgress) o.onProgress({ chars: text.length, elapsed: Date.now() - started, phase: 'continue', take: take + 1 });
    }
    return { text: text, elapsed: Date.now() - started, via: 'hf-space' };
  }

  return {
    VERSION: VERSION,
    SPACE_PAGE: SPACE_PAGE,
    SPACE_API: SPACE_API,
    MODEL_ID: MODEL_ID,
    PROMPT: PROMPT,
    MAX_TOKENS: MAX_TOKENS,
    extractSvg: extractSvg,
    normalizeBase: normalizeBase,
    authHeaders: authHeaders,
    buildChatBody: buildChatBody,
    buildCustomBody: buildCustomBody,
    parseSSEBlock: parseSSEBlock,
    classifyError: classifyError,
    testConnection: testConnection,
    vectorizeOpenAI: vectorizeOpenAI,
    vectorizeCustom: vectorizeCustom,
    vectorizeServer: vectorizeServer,
    spaceGenerate: spaceGenerate
  };
});
