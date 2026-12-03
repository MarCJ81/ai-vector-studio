/* ============================================================
   원탭 벡터 스튜디오 · app.js
   이미지 → 벡터 파이프라인 실행, 비교 뷰, 4종 내보내기.
   모든 처리는 브라우저 안에서 끝난다 (네트워크 요청 0).
   ============================================================ */
(function () {
  'use strict';

  var C = window.VectorCore;
  var $ = function (id) { return document.getElementById(id); };

  /* VTracer 네이티브 옵션 묶음.
     illustration·pixel·mono = 풀컬러(native), logo = 팔레트 정밀(palette). */
  var PRESETS = {
    illustration: {
      strategy: 'native', mode: 'spline', hierarchical: 'auto',
      colorPrecision: 8, layerDifference: 8, maxColors: 0, colors: 6,
      speckle: 0, simplify: 0.5, denoise: 0.8, supersample: 1, lengthThreshold: 1.6
    },
    logo: {
      strategy: 'palette', mode: 'spline', hierarchical: 'auto',
      colorPrecision: 8, layerDifference: 0, maxColors: 0, colors: 6,
      speckle: 1, simplify: 0.5, denoise: 0, supersample: 'auto', lengthThreshold: 1.6
    },
    pixel: {
      strategy: 'native', mode: 'pixel', hierarchical: 'auto',
      colorPrecision: 8, layerDifference: 8, maxColors: 0, colors: 6,
      speckle: 1, simplify: 0, denoise: 0, supersample: 1, lengthThreshold: 1.2
    },
    mono: {
      strategy: 'native', clustering: 'bw', adaptive: true, mode: 'spline', hierarchical: 'auto',
      colorPrecision: 8, layerDifference: 8, maxColors: 0, colors: 6,
      speckle: 0, simplify: 0.5, denoise: 0.8, supersample: 'auto', lengthThreshold: 1.6
    }
  };

  var PRESET_HINT = {
    illustration: '풀컬러로 따서 그라데이션·작은 글씨·선을 살립니다. 복잡한 일러스트·UI 스크린샷에.',
    logo: '팔레트를 6색으로 정리해 안티에일리어싱 잡색을 없앱니다. 로고·아이콘·워드마크에.',
    pixel: '픽셀 격자를 그대로 직각 경로로 딴다. 픽셀아트·아이콘에 (색은 그대로).',
    mono: '밝기로 흑백을 갈라 실루엣만 딴다. 도장·스캔·연필 드로잉에.',
    custom: '직접 조정한 설정입니다. 모드를 다시 누르면 권장값으로 돌아갑니다.'
  };

  var DEFAULTS = {
    preset: 'illustration', strategy: 'native', mode: 'spline', hierarchical: 'auto',
    clustering: 'color', adaptive: true,
    colorPrecision: 8, layerDifference: 8, maxColors: 0, colors: 6,
    speckle: 0, simplify: 0.5, denoise: 0.8, cornerThreshold: 60, lengthThreshold: 1.6,
    supersample: 1, bgMode: 'edges', bgTol: 30,
    maxSide: 1200, digits: 2, cmyk: false, optSvg: true,
    viewMode: 'side', zoom: 'fit', showPaths: false, plainBg: false,
    engine: 'vtracer', aiProvider: 'space', aiUrl: '', aiModel: '',
    aiTemp: 0.1, aiRemoveGray: true
  };

  var S = {
    settings: Object.assign({}, DEFAULTS),
    source: null,        // ImageData
    sourceName: '',
    sampleId: null,
    result: null,
    out: { svg: '', eps: '', ai: '', pdf: '' },
    zoom: 1,
    busy: false,
    timer: null,
    lastRun: 0
  };

  /* AI 모드 상태 — 결과와 진행 상황은 화면 밖으로 내보내지 않는다. */
  var AI = {
    running: false,
    controller: null,
    timer: null,
    started: 0,
    chars: 0,
    key: '',            // 저장하지 않음(메모리만)
    last: null,         // { svg, parsed, lossless, via, ms, modelMs, chars, warnings }
    error: null
  };

  /* ── 테마 · 투명도 설정 ─────────────────────────────── */
  function setTheme(theme) {
    var t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    var btn = $('themeBtn');
    if (btn) {
      btn.setAttribute('aria-label', t === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환');
      btn.setAttribute('aria-pressed', t === 'light' ? 'true' : 'false');
    }
    try { localStorage.setItem('ovs.theme', t); } catch (e) { /* 저장소를 못 쓰는 환경 */ }
  }

  function syncTransparency() {
    var q = window.matchMedia ? window.matchMedia('(prefers-reduced-transparency: reduce)') : null;
    document.documentElement.setAttribute('data-transparency', q && q.matches ? 'reduce' : 'full');
  }

  /* ── 저장/복원 ─────────────────────────────────────── */
  function load() {
    try {
      var raw = localStorage.getItem('ovs.settings.v2');
      if (raw) { Object.assign(S.settings, JSON.parse(raw)); S.hadSaved = true; }
    } catch (e) { /* 저장소를 못 쓰는 환경 */ }
  }
  function save() {
    try { localStorage.setItem('ovs.settings.v2', JSON.stringify(S.settings)); } catch (e) { /* noop */ }
  }

  /* ── UI 헬퍼 ───────────────────────────────────────── */
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, 2200);
  }
  function setStatus(text, kind) {
    var el = $('runState');
    el.textContent = text;
    el.className = 'status' + (kind ? ' is-' + kind : '');
  }
  function progress(on) { $('progress').classList.toggle('is-on', !!on); }
  function kb(n) {
    if (!n) return '–';
    return n < 1024 ? n + ' B' : (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  }
  /** 동적 문구 조각 번역 (영문 모드에서 한글이 남지 않게) */
  function tr(s) {
    var I = window.OneTapI18n;
    return (I && I.t && I.lang === 'en') ? I.t(s) : s;
  }

  /* ── 이미지 로드 ───────────────────────────────────── */
  function imageDataFromSource(img, maxSide) {
    var w = img.width, h = img.height;
    var side = Math.max(w, h);
    var scale = side > maxSide ? maxSide / side : 1;
    var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    var c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, cw, ch);
    return ctx.getImageData(0, 0, cw, ch);
  }

  function acceptImageData(data, name, sampleId) {
    S.source = { width: data.width, height: data.height, data: data.data };
    S.sourceName = name || 'image.png';
    S.sampleId = sampleId || null;
    $('emptyState').style.display = 'none';
    renderOriginal();
    var base = (name || 'image').replace(/\.[a-z0-9]+$/i, '');
    if (!$('fileName').dataset.touched) $('fileName').value = slug(base);
    if (sampleId) {
      var meta = window.VectorSamples.list.filter(function (x) { return x.id === sampleId; })[0];
      if (meta) $('fileName').value = slug(meta.id + '-vector');
    }
    updateFileInfo();
    applyZoom();
    if (isAi()) {
      // AI 모드는 GPU를 쓰는 수동 실행이다. 새 이미지를 넣으면 이전 결과를 지우고 기다린다.
      S.ai = null;
      S.result = null;
      S.out = { svg: '', eps: '', ai: '', pdf: '' };
      AI.last = null;
      var vh = $('vecHolder');
      if (vh) vh.innerHTML = '';
      $('overlayLayer').innerHTML = '';
      clearStats();
      aiStatus(tr('이미지를 넣었습니다. AI로 벡터화를 누르세요.'), '');
      updateFileInfo();
    } else {
      schedule(0);
    }
  }

  function slug(s) {
    return String(s || 'vector').toLowerCase().replace(/[^a-z0-9가-힣\-_]+/g, '-').replace(/^-+|-+$/g, '') || 'vector';
  }

  function loadFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast(tr('이미지 파일이 아닙니다.')); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var data = imageDataFromSource(img, 2400);
        acceptImageData(data, file.name, null);
        toast(file.name + ' ' + tr('불러옴'));
      };
      img.onerror = function () { toast(tr('이미지를 읽지 못했습니다.')); };
      img.src = reader.result;
    };
    reader.onerror = function () { toast(tr('파일을 읽지 못했습니다.')); };
    reader.readAsDataURL(file);
  }

  function loadSample(id, applyPreset) {
    var data = window.VectorSamples.imageData(id, 1000);
    var meta = window.VectorSamples.list.filter(function (x) { return x.id === id; })[0];
    // 샘플을 '직접 고를 때만' 권장 모드를 적용한다 (새로고침 시 설정 보존)
    if (meta && applyPreset !== false) {
      applyPresetSettings(meta.preset || (meta.colors <= 4 ? 'logo' : 'illustration'));
      syncControls();
      save();
    }
    acceptImageData(data, id + '.png', id);
    Array.prototype.forEach.call(document.querySelectorAll('.sample'), function (b) {
      b.classList.toggle('is-on', b.dataset.sample === id);
    });
  }

  /* ── 파이프라인 ────────────────────────────────────── */
  function schedule(delay) {
    clearTimeout(S.timer);
    if (isAi()) return;                 // AI는 버튼으로만 실행한다(GPU·대기열 보호)
    S.timer = setTimeout(run, delay == null ? 200 : delay);
  }

  function run() {
    if (isAi()) return;
    if (!S.source || S.busy) return;
    S.busy = true;
    setStatus('분석 중', 'run');
    progress(true);
    // 상태 표시가 먼저 그려지도록 한 프레임 양보
    requestAnimationFrame(function () {
      setTimeout(doRun, 16);
    });
  }

  function doRun() {
    var t0 = performance.now();
    var st = S.settings;
    var res;
    try {
      var opts = {
        strategy: st.strategy === 'palette' ? 'palette' : 'native',
        clustering: st.clustering === 'bw' ? 'bw' : 'color',
        adaptive: st.adaptive !== false,
        mode: st.mode || 'spline',
        hierarchical: st.hierarchical || 'auto',
        colorPrecision: Number(st.colorPrecision),
        layerDifference: Number(st.layerDifference),
        maxColors: Number(st.maxColors) || 0,
        colors: Number(st.colors) || 6,
        speckle: Number(st.speckle),
        simplify: Number(st.simplify),
        denoise: Number(st.denoise),
        cornerThreshold: Number(st.cornerThreshold),
        lengthThreshold: Number(st.lengthThreshold),
        supersample: st.supersample,
        background: { mode: st.bgMode, tolerance: Number(st.bgTol) },
        minArea: Math.max(1, Number(st.speckle) * 2),
        digits: Number(st.digits),
        maxSide: Number(st.maxSide)
      };
      var P = window.PrecisionVector;
      res = (P && P.ready()) ? P.vectorize(S.source, opts)
        : C.vectorize(S.source, Object.assign({ supersample: 'auto' }, opts));
    } catch (err) {
      S.busy = false; progress(false);
      setStatus('오류');
      toast(tr('변환 중 문제가 생겼습니다.'));
      if (window.console) console.error(err);
      return;
    }

    S.result = res;
    S.out.svg = C.buildSVG(res, { title: 'vector artwork' });
    applySvgOptimize();
    S.out.eps = C.buildEPS(res, { cmyk: st.cmyk, title: 'vector artwork' });
    S.out.pdf = C.buildPDF(res, { cmyk: st.cmyk, title: 'vector artwork' });
    S.out.ai = S.out.pdf;
    S.lastRun = Math.round(performance.now() - t0);

    renderVector();
    renderStats();
    renderPalette();
    renderSizes();
    updateFileInfo();
    S.busy = false;
    progress(false);
    setStatus('완료 · ' + S.lastRun + 'ms', 'done');
    S.runs = (S.runs || 0) + 1;
  }

  /* ── SVG 경량화 (optimize.js) ──────────────────────────
     VTracer 결과는 색 레이어마다 <g><path/></g> 한 덩어리다.
     모양은 건드리지 않고 ① 겹치지 않는 같은 색 path 병합 ② 그룹 래퍼 제거
     ③ 좌표 자릿수 정리 ④ 공백 압축만 한다. 실패하면 원본을 그대로 쓴다. */
  function applySvgOptimize() {
    if (!S.result) return null;
    // AI 원본에 그라데이션·글자·스트로크가 섮여 있으면 재조립하지 않는다(모양 보존 우선)
    if (S.result.engine === 'unlimited-svg' && S.ai && !S.ai.lossless) {
      S.out.svg = S.ai.svg;
      S.optStats = null;
      return null;
    }
    var raw = (S.result.engine === 'unlimited-svg' && S.ai)
      ? SvgImport.buildSvg(S.ai.parsed, { title: 'vector artwork' })
      : C.buildSVG(S.result, { title: 'vector artwork' });
    var O = window.SvgOptimize;
    var note = $('optSvgNote');
    if (!O || S.settings.optSvg === false) {
      S.out.svg = raw;
      S.optStats = null;
      if (note) note.textContent = tr('경량화를 끄면 VTracer 결과를 그대로 내보냅니다.');
      return null;
    }
    var r;
    try {
      r = O.optimize(raw, {
        precision: Math.max(0, Math.min(3, Number(S.settings.digits) || 2)),
        mergeSameFill: true,
        group: true,
        minify: true
      });
    } catch (err) {
      S.out.svg = raw;
      S.optStats = null;
      if (note) note.textContent = tr('경량화를 건너뛰고 원본 SVG로 내보냅니다.');
      return null;
    }
    S.out.svg = r.svg;
    S.optStats = r.stats;
    if (note) {
      var st = r.stats;
      var merged = st.merged ? (' · path ' + st.merged + tr('개 병합')) : '';
      note.innerHTML = st.saved > 0
        ? ('<b>' + kb(st.before) + ' → ' + kb(st.after) + '</b> (' + st.savedPct + '%↓) · ' + tr('레이어') + ' ' + st.layers + tr('개') + merged + '. ' + tr('모양은 그대로입니다.'))
        : (tr('이미 최소 상태입니다') + ' · ' + kb(st.after) + ' · ' + tr('레이어') + ' ' + st.layers + tr('개'));
    }
    return r;
  }

  /* ==========================================================
     AI 엔진 — Unlimited-SVG (GPU 서버 / HF Space)
     ========================================================== */
  function isAi() { return S.settings.engine === 'ai'; }

  function aiStatus(text, kind) {
    var el = $('aiStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'ai-status' + (kind ? ' is-' + kind : '');
  }

  function aiStatusHtml(html, kind) {
    var el = $('aiStatus');
    if (!el) return;
    el.innerHTML = html;
    el.className = 'ai-status' + (kind ? ' is-' + kind : '');
  }

  function clearStats() {
    ['stAnchors', 'stPaths', 'stSize', 'stColors', 'stReduction', 'stTime'].forEach(function (id) {
      var el = $(id);
      if (el) el.textContent = '–';
    });
    var eb = $('engineBadge');
    if (eb) { eb.textContent = tr('AI 대기 중'); eb.className = 'engine-badge'; }
    var pal = $('palette');
    if (pal) pal.innerHTML = '';
    var pal2 = $('palette2');
    if (pal2) pal2.innerHTML = '';
    renderSizes();
  }

  function setEngine(mode, opts) {
    var m = mode === 'ai' ? 'ai' : 'vtracer';
    var o = opts || {};
    S.settings.engine = m;
    if (!o.noSave) save();

    var seg = $('engineSeg');
    if (seg) {
      Array.prototype.forEach.call(seg.querySelectorAll('button'), function (b) {
        var on = b.dataset.engine === m;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
    var vt = $('vtOptions'), ai = $('aiPanel');
    if (vt) vt.hidden = m === 'ai';
    if (ai) ai.hidden = m !== 'ai';
    var nE = $('numExport'), nF = $('numFile');
    if (nE) nE.textContent = m === 'ai' ? '06' : '07';
    if (nF) nF.textContent = m === 'ai' ? '07' : '08';

    var hint = $('engineHint');
    if (hint) {
      hint.textContent = m === 'ai'
        ? tr('이미지는 연결한 GPU 서버로 보내져 레이어 구조로 다시 그려집니다. 6.67GB 모델이라 브라우저 단독 실행은 안 됩니다.')
        : tr('이미지는 브라우저 밖으로 나가지 않고 1초 안에 끝납니다. 모양을 따라 그리는 정밀 변환.');
    }

    if (m === 'ai') {
      clearTimeout(S.timer);
      S.busy = false;
      progress(false);
      if (!o.keepResult) {
        S.ai = null;
        S.result = null;
        S.out = { svg: '', eps: '', ai: '', pdf: '' };
        AI.last = null;
        var vh = $('vecHolder');
        if (vh) vh.innerHTML = '';
        var ov = $('overlayLayer');
        if (ov) ov.innerHTML = '';
        clearStats();
        updateFileInfo();
        applyZoom();
      }
      aiStatus(S.source
        ? tr('이미지가 준비되었습니다. AI로 벡터화를 누르세요.')
        : tr('이미지를 먼저 넣어 주세요.'), '');
      setStatus(tr('AI 대기'));
    } else {
      aiStop(true);
      if (S.source) schedule(0);
      else setStatus('대기');
    }
  }

  /** 이미지 → 모델 입력(2048×2048 회색 패딩, 투명은 흰색 합성) JPEG data URL */
  function aiDataUrl(size) {
    if (!S.source) return null;
    var src = S.source;
    var side = size || 2048;
    try {
      var tmp = document.createElement('canvas');
      tmp.width = src.width; tmp.height = src.height;
      tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(src.data), src.width, src.height), 0, 0);

      var scale = Math.min(side / src.width, side / src.height);
      var w = Math.max(1, Math.round(src.width * scale));
      var h = Math.max(1, Math.round(src.height * scale));
      var x = Math.round((side - w) / 2), y = Math.round((side - h) / 2);

      var c = document.createElement('canvas');
      c.width = side; c.height = side;
      var ctx = c.getContext('2d');
      ctx.fillStyle = 'rgb(127,127,127)';
      ctx.fillRect(0, 0, side, side);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x, y, w, h);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tmp, x, y, w, h);
      return c.toDataURL('image/jpeg', 0.95);
    } catch (e) {
      return null;
    }
  }

  function aiModelUrl() {
    return 'https://huggingface.co/baidu/Unlimited-SVG';
  }

  function aiErrHtml(title, detail) {
    return '<b>' + title + '</b>' + (detail ? '<br>' + detail : '');
  }

  function aiExplain(e, provider) {
    var c = AiEngine.classifyError(e);
    var title = tr('AI 변환 실패'), detail = '';
    if (c.code === 'cors' || c.code === 'unreachable') {
      detail = provider === 'space'
        ? tr('HF Space에 닿지 못했습니다. 네트워크와 Space 상태를 확인하고, 새 탭에서 Space를 열어 직접 변환해 보세요.')
        : tr('브라우저가 이 페이지에서 내 PC 주소(127.0.0.1)로의 직접 호출을 막았거나 CORS가 닫혀 있습니다. ① cloudflared https 주소를 넣거나 ② 이 앱을 http://127.0.0.1:8000 에서 열어 쓰세요. vLLM을 직접 부를 때는 --allowed-origins도 필요합니다.');
    } else if (c.code === 'auth') {
      detail = tr('API 키가 거부되었습니다. 키를 확인하거나 비워 두세요.');
    } else if (c.code === 'timeout') {
      detail = tr('10분 안에 끝나지 않았습니다. 이미지를 줄이거나 temperature를 낮춰 다시 시도하세요.');
    } else if (c.code === 'aborted') {
      title = tr('AI 변환을 멈췄습니다');
    } else if (c.code === 'queue') {
      detail = provider === 'space'
        ? tr('HF Space 대기열·할당량 때문에 멈췄습니다. 로그인 없이 쓰면 하루 2분 안팎입니다. 잠시 뒤 다시 시도하거나 내 서버를 연결하세요.')
        : tr('서버가 요청을 거부했습니다(429). 잠시 뒤 다시 시도하세요.');
    } else if (c.code === 'empty') {
      detail = tr('모델이 빈 응답을 보냈습니다. 모델 이름과 서버 로그를 확인하세요.');
    } else if (c.code === 'bad-svg') {
      detail = tr('응답에 완성된 <svg>가 없습니다. max_tokens 30000과 temperature 0.1로 다시 시도하세요.');
    } else if (c.code === 'http') {
      detail = 'HTTP ' + (e.status || '?') + (e.detail ? ' · ' + String(e.detail).replace(/</g, '&lt;').slice(0, 180) : '');
    } else {
      detail = String(c.message || e).replace(/</g, '&lt;').slice(0, 200);
    }
    return { code: c.code, title: title, detail: detail };
  }

  function aiStop(silent) {
    if (AI.controller) {
      try { AI.controller.abort(); } catch (e) { /* noop */ }
      AI.controller = null;
    }
    clearInterval(AI.timer);
    AI.timer = null;
    if (!silent && AI.running) aiStatus(tr('중지하는 중…'), '');
  }

  async function runAi() {
    if (AI.running) return;
    if (!S.source) { toast(tr('먼저 이미지를 넣어 주세요.')); return; }
    var st = S.settings;
    var provider = st.aiProvider === 'server' ? 'server' : 'space';
    var url = String(st.aiUrl || '').trim();
    if (provider === 'server' && !url) {
      aiStatus(tr('서버 주소를 입력하세요. 예: http://127.0.0.1:10000'), 'bad');
      var f = $('aiUrl');
      if (f) f.focus();
      return;
    }

    var dataUrl = aiDataUrl(2048);
    if (!dataUrl) { toast(tr('이미지를 준비하지 못했습니다.')); return; }

    AI.running = true;
    AI.chars = 0;
    AI.error = null;
    AI.started = Date.now();
    AI.controller = (typeof AbortController === 'function') ? new AbortController() : null;
    var runBtn = $('aiRun'), stopBtn = $('aiStop'), fbBtn = $('aiFallback');
    if (runBtn) runBtn.disabled = true;
    if (stopBtn) stopBtn.hidden = false;
    if (fbBtn) fbBtn.hidden = true;
    setStatus(tr('AI 추론 중'), 'run');
    progress(true);
    aiStatus(tr('AI 생성 중') + ' · 0' + tr('초'), 'run');

    clearInterval(AI.timer);
    AI.timer = setInterval(function () {
      var sec = Math.round((Date.now() - AI.started) / 1000);
      aiStatus(tr('AI 생성 중') + ' · ' + sec + tr('초') + (AI.chars ? ' · ' + AI.chars + tr('자') : ''), 'run');
    }, 500);

    var onProgress = function (p) {
      if (p && p.chars) AI.chars = p.chars;
    };

    try {
      var res = provider === 'space'
        ? await AiEngine.spaceGenerate(dataUrl, { temperature: Number(st.aiTemp), maxTokens: AiEngine.MAX_TOKENS, onProgress: onProgress, signal: AI.controller ? AI.controller.signal : null })
        : await AiEngine.vectorizeServer(url, dataUrl, {
          temperature: Number(st.aiTemp), key: AI.key, model: st.aiModel || AiEngine.MODEL_ID,
          maxTokens: AiEngine.MAX_TOKENS, onProgress: onProgress,
          signal: AI.controller ? AI.controller.signal : null
        });

      var svgText = AiEngine.extractSvg(res.text);
      if (!svgText) {
        var err = new Error('no svg');
        err.code = 'bad-svg';
        throw err;
      }
      var prep = SvgImport.prepare(svgText, { removeGray: st.aiRemoveGray !== false });
      if (!prep.parsed || !prep.parsed.layers.length) {
        var err2 = new Error('no layers');
        err2.code = 'bad-svg';
        throw err2;
      }

      var ms = Date.now() - AI.started;
      var result = SvgImport.toResult(prep.parsed, {
        ms: ms, chars: (res.text || '').length, modelMs: res.elapsed, removedGray: prep.removedGray,
        digits: Number(st.digits)
      });
      var lossless = SvgImport.isLossless(prep.parsed);
      var display = lossless
        ? SvgImport.buildSvg(prep.parsed, { title: 'AI vector artwork' })
        : prep.svg;

      S.result = result;
      S.ai = {
        parsed: prep.parsed, lossless: lossless, svg: display, via: res.via,
        chars: (res.text || '').length, modelMs: res.elapsed, ms: ms,
        removedGray: prep.removedGray, warnings: SvgImport.warningList(prep.parsed)
      };
      AI.last = S.ai;
      S.out.svg = display;
      if (lossless) {
        applySvgOptimize();
        if (S.optStats && S.optStats.saved <= 0) {
          S.out.svg = display;
          S.optStats = { before: display.length, after: display.length, saved: 0, savedPct: 0, layers: result.layers.length, merged: 0 };
          var optNote = $('optSvgNote');
          if (optNote) optNote.innerHTML = tr('이미 최소 상태입니다') + ' · ' + kb(display.length) + ' · ' + tr('레이어') + ' ' + result.layers.length + tr('개');
        }
      } else {
        S.optStats = null;
        var note = $('optSvgNote');
        if (note) note.textContent = tr('AI 원본 구조를 그대로 둡니다(그라데이션·글자·스트로크 보존).');
      }
      S.out.eps = C.buildEPS(result, { cmyk: st.cmyk, title: 'vector artwork' });
      S.out.pdf = C.buildPDF(result, { cmyk: st.cmyk, title: 'vector artwork' });
      S.out.ai = S.out.pdf;

      renderVector();
      renderStats();
      renderPalette();
      renderSizes();
      updateFileInfo();
      applyZoom();

      var secs = (ms / 1000).toFixed(1);
      setStatus(tr('AI 완료') + ' · ' + secs + 's', 'done');
      aiStatusHtml(
        '<b>' + tr('AI 변환 완료') + '</b> · ' + secs + tr('초') + ' · ' +
        (res.text || '').length.toLocaleString() + tr('자') + ' · ' + tr('레이어') + ' ' + result.layers.length + tr('개') +
        (prep.removedGray ? ' · ' + tr('회색 여백 제거') : ''),
        'ok'
      );
    } catch (err) {
      AI.error = err;
      var info = aiExplain(err, provider);
      aiStatusHtml(aiErrHtml(info.title, info.detail), 'bad');
      setStatus(tr(info.code === 'aborted' ? '중지됨' : 'AI 오류'));
      if (fbBtn) fbBtn.hidden = false;
      if (window.console) console.warn('[AI]', err);
    } finally {
      AI.running = false;
      clearInterval(AI.timer);
      AI.timer = null;
      if (AI.controller) AI.controller = null;
      if (runBtn) runBtn.disabled = false;
      if (stopBtn) stopBtn.hidden = true;
      progress(false);
    }
  }

  /** AI 결과의 내보내기만 다시 만든다 — CMYK·좌표 자릿수를 바꿔도 GPU를 다시 부르지 않는다 */
  function rebuildAiExports() {
    if (!S.result) return;
    var st = S.settings;
    var digits = Math.max(0, Math.min(3, Number(st.digits) || 2));
    S.result.stats.digits = digits;
    S.out.eps = C.buildEPS(S.result, { cmyk: st.cmyk, title: 'vector artwork', digits: digits });
    S.out.pdf = C.buildPDF(S.result, { cmyk: st.cmyk, title: 'vector artwork', digits: digits });
    S.out.ai = S.out.pdf;
    if (S.ai && S.ai.lossless) {
      var raw = SvgImport.buildSvg(S.ai.parsed, { title: 'vector artwork' });
      S.out.svg = raw;
      applySvgOptimize();
      if (S.optStats && S.optStats.saved <= 0) {
        S.out.svg = raw;
        S.optStats = { before: raw.length, after: raw.length, saved: 0, savedPct: 0, layers: S.result.layers.length, merged: 0 };
      }
    } else if (S.ai) {
      S.out.svg = S.ai.svg;
    }
    renderVector();
    renderStats();
    renderSizes();
    updateFileInfo();
  }

  /* ── AI 연결 테스트 ─────────────────────────────────── */
  async function aiTest() {
    var st = S.settings;
    var el = $('aiTestState');
    var url = String(st.aiUrl || '').trim();
    if (!url) {
      if (el) { el.className = 'ai-test is-bad'; el.textContent = tr('주소를 입력하세요'); }
      return;
    }
    if (el) { el.className = 'ai-test'; el.textContent = tr('확인 중…'); }
    try {
      var r = await AiEngine.testConnection(url, AI.key);
      if (el) {
        el.className = 'ai-test is-ok';
        el.textContent = tr('연결됨') + ' · ' + (r.models && r.models.length ? r.models[0] : r.via) + ' · ' + r.latency + 'ms';
      }
      if (r.models && r.models.length) {
        var named = r.models.filter(function (m) { return /unlimited[-_ ]?svg/i.test(m); })[0];
        if (!st.aiModel) {
          st.aiModel = named || (r.models.length === 1 ? r.models[0] : '');
          var mi = $('aiModel');
          if (mi) mi.value = st.aiModel;
          save();
        }
      }
    } catch (e) {
      var c = AiEngine.classifyError(e);
      if (el) {
        el.className = 'ai-test is-bad';
        el.textContent = c.code === 'cors' || c.code === 'unreachable'
          ? tr('닿지 않음(보안/주소)')
          : (c.code === 'auth' ? tr('키 거부됨') : tr('실패') + ' · ' + (e.status || c.code));
      }
    }
  }

  /* ── 상태 표시 ─────────────────────────────────────── */

  /* ── 렌더링 ──────────────────────────────────────── */
  function renderOriginal() {
    var cv = $('origCanvas');
    if (!S.source) return;
    cv.width = S.source.width;
    cv.height = S.source.height;
    var ctx = cv.getContext('2d');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(S.source.data), S.source.width, S.source.height), 0, 0);
  }

  /** 같은 SVG를 두 번 넣을 때 id가 겹치지 않게 접두사를 붙인다(참조 url(#id)도 같이). */
  function uniqueIds(svg, prefix) {
    return String(svg || '')
      .replace(/\sid="([^"]+)"/g, function (m, id) { return ' id="' + prefix + '-' + id + '"'; })
      .replace(/url\(#([^\)]+)\)/g, function (m, id) { return 'url(#' + prefix + '-' + id + ')'; });
  }

  function renderVector() {
    var holder = $('vecHolder');
    holder.innerHTML = S.out.svg || '';
    $('overlayLayer').innerHTML = uniqueIds(S.out.svg, 'ov');
    var svg = holder.querySelector('svg');
    if (!svg) return;
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    if (S.settings.showPaths) {
      decorate(svg);
      var ov = $('overlayLayer').querySelector('svg');
      if (ov) decorate(ov);
    }
  }

  /** 노드·조절점 표시 */
  function decorate(svg) {
    var NS = 'http://www.w3.org/2000/svg';
    var w = S.result.width, h = S.result.height;
    // AI 원본 구조(변형·그라데이션)를 그대로 보여 줄 때는 점을 찍지 않고 윤곽만 보여 준다
    var aiPartial = S.result.engine === 'unlimited-svg' && S.ai && !S.ai.lossless;
    var layer = document.createElementNS(NS, 'g');
    layer.setAttribute('pointer-events', 'none');
    var r = Math.max(1.1, Math.min(w, h) / 400);
    Array.prototype.forEach.call(svg.querySelectorAll('path'), function (p, pi) {
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', '#C4B5FD');
      p.setAttribute('stroke-width', String(Math.max(0.5, r * 0.35)));
      p.setAttribute('stroke-opacity', '0.9');
      if (aiPartial) return;
      var d = p.getAttribute('d') || '';
      var tokens = d.match(/[MLCZ]|-?\d*\.?\d+/g) || [];
      var i = 0, cmd = '';
      while (i < tokens.length) {
        var tk = tokens[i];
        if (/^[MLCZ]$/.test(tk)) { cmd = tk; i++; continue; }
        if (cmd === 'M' || cmd === 'L') {
          dot(layer, +tokens[i], +tokens[i + 1], r * 0.9, 'solid');
          i += 2;
        } else if (cmd === 'C') {
          dot(layer, +tokens[i], +tokens[i + 1], r * 0.55, 'hollow');
          dot(layer, +tokens[i + 2], +tokens[i + 3], r * 0.55, 'hollow');
          dot(layer, +tokens[i + 4], +tokens[i + 5], r * 0.9, 'solid');
          i += 6;
        } else i++;
      }
    });
    svg.appendChild(layer);

    function dot(parent, x, y, rr, kind) {
      var c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', String(x));
      c.setAttribute('cy', String(y));
      c.setAttribute('r', String(rr));
      c.setAttribute('fill', kind === 'solid' ? '#34E0C8' : '#06070B');
      c.setAttribute('stroke', kind === 'solid' ? '#34E0C8' : '#C4B5FD');
      c.setAttribute('stroke-width', String(Math.max(0.4, rr * 0.45)));
      parent.appendChild(c);
    }
  }

  function renderStats() {
    var r = S.result;
    if (!r) return;
    var isAiRes = r.engine === 'unlimited-svg';
    $('stAnchors').textContent = r.stats.anchors.toLocaleString();
    $('stPaths').textContent = r.stats.loops.toLocaleString();
    $('stSize').innerHTML = kb(S.out.svg.length) + '';
    var uniq = {};
    for (var ci = 0; ci < r.layers.length; ci++) uniq[r.layers[ci].hex] = 1;
    $('stColors').textContent = Object.keys(uniq).length;
    var lbl = $('stReductionLbl');
    if (lbl) lbl.textContent = isAiRes ? tr('레이어') : tr('노드 감소');
    if (isAiRes) {
      $('stReduction').innerHTML = r.layers.length + '<small>' + tr('개') + '</small>';
    } else {
      var red = r.stats.reduction * 100;
      $('stReduction').innerHTML = (red >= 99.95 ? '99.9' : red.toFixed(1)) + '<small>%</small>';
    }
    $('stTime').innerHTML = r.stats.ms + '<small>ms</small>';
    var eb = $('engineBadge');
    if (eb) {
      if (isAiRes) {
        eb.textContent = 'Unlimited-SVG · ' + tr('AI 레이어') + ' · ' + Object.keys(uniq).length + tr('색') +
          (S.ai && !S.ai.lossless ? ' · ' + tr('원본 구조') : '');
        eb.className = 'engine-badge is-ai';
        eb.title = 'baidu/Unlimited-SVG (MIT) — ' + tr('연결한 GPU 서버에서 실행') + ' · ' + aiModelUrl();
      } else {
        var vt = r.engine === 'vtracer';
        var modeName = tr(r.stats.clustering === 'bw' ? '흑백' : (r.stats.mode === 'pixel' ? '픽셀' : (r.stats.mode === 'polygon' ? '직선' : '곡선')));
        var colorInfo = r.strategy === 'palette'
          ? tr('팔레트') + ' ' + r.stats.maxColors + tr('색')
          : (r.stats.maxColors ? tr('최대') + ' ' + r.stats.maxColors + tr('색') : tr('풀컬러'));
        eb.textContent = vt
          ? 'VTracer WASM · ' + modeName + ' · ' + colorInfo +
            (r.stats.supersample > 1 ? ' · ' + r.stats.supersample + '× ' + tr('슈퍼샘플') : '')
          : (r.fallback === 'vtracer-complex' ? tr('자체 엔진 · 복잡도 자동 전환') : tr('자체 엔진') + (r.supersample > 1 ? ' · ' + r.supersample + '×' : ''));
        eb.className = 'engine-badge' + (vt ? ' is-precise' : '');
        eb.title = vt
          ? 'VTracer ' + (r.engineVersion || '') + ' (MIT OR Apache-2.0) — ' + tr('브라우저 안에서만 실행')
          : tr('내장 베지어 엔진 — 같은 브라우저 안에서 실행');
      }
    }
  }

  function renderSizes() {
    document.querySelectorAll('[data-size]').forEach(function (el) {
      var k = el.dataset.size;
      el.textContent = kb(S.out[k] ? S.out[k].length : 0);
    });
  }

  function renderPalette() {
    if (!S.result) return;
    // 풀컬러 결과는 색이 수천 개 — 면적 큰 순으로 24개만 보여 주고 나머지는 +N
    var byColor = {};
    S.result.layers.forEach(function (L) {
      var e = byColor[L.hex] || (byColor[L.hex] = { hex: L.hex, area: 0, anchors: 0 });
      e.area += L.area; e.anchors += L.anchors;
    });
    var list = Object.keys(byColor).map(function (k) { return byColor[k]; });
    list.sort(function (a, b) { return b.area - a.area; });
    var html = '', shown = Math.min(list.length, 24);
    for (var i = 0; i < shown; i++) {
      html += '<span class="sw" style="background:' + list[i].hex + '" title="' + list[i].hex + ' · ' + list[i].anchors + ' ' + tr('노드') + '"></span>';
    }
    if (list.length > shown) {
      html += '<span class="sw sw-more" title="' + tr('나머지') + ' ' + (list.length - shown) + tr('색') + '">+' + (list.length - shown) + '</span>';
    }
    $('palette').innerHTML = html;
    $('palette2').innerHTML = html;
  }

  function warningLabel(k) {
    var map = {
      gradient: '그라데이션', text: '글자', image: '이미지', stroke: '스트로크', 'stroke-only': '선',
      opacity: '반투명', style: 'CSS', 'nested-svg': '중첩 SVG', clip: '마스크', 'no-fill': '면 없음', use: 'use'
    };
    return map[k] || k;
  }

  function updateFileInfo() {
    var el = $('fileInfo');
    if (!S.source) { el.textContent = '아직 이미지가 없습니다.'; return; }
    var r = S.result;
    var lines = [];
    lines.push('<b>' + (S.sourceName || 'image') + '</b>');
    lines.push(tr('원본') + ' ' + S.source.width + '×' + S.source.height + ' px');
    if (r && r.engine === 'unlimited-svg') {
      lines.push(tr('AI 작업') + ' ' + r.width + '×' + r.height + ' px');
      lines.push(tr('모델') + ' Unlimited-SVG' +
        (r.stats.modelMs ? ' · ' + (r.stats.modelMs / 1000).toFixed(1) + tr('초') : '') +
        (r.stats.chars ? ' · ' + Number(r.stats.chars).toLocaleString() + tr('자') : ''));
      if (S.ai && S.ai.removedGray) lines.push(tr('회색 여백 제거') + ' ' + S.ai.removedGray + tr('개'));
      var uq = {};
      for (var ai = 0; ai < r.layers.length; ai++) uq[r.layers[ai].hex] = 1;
      lines.push(tr('레이어') + ' ' + r.layers.length + tr('개') + ' · ' + tr('색') + ' ' + Object.keys(uq).length);
    } else if (r) {
      lines.push(tr('작업') + ' ' + r.width + '×' + r.height + ' px' + (r.stats.supersample > 1 ? ' · ' + r.stats.supersample + '× ' + tr('슈퍼샘플') : ''));
      if (r.stats.removedBackground) lines.push(tr('배경') + ' ' + r.stats.removedBackground.toLocaleString() + ' px ' + tr('제거'));
      lines.push(r.strategy === 'palette'
        ? (tr('팔레트') + ' ' + r.stats.maxColors + tr('색') + ' · ' + tr('잡티') + ' ' + r.stats.removedSpecks + tr('개 흡수'))
        : (tr('풀컬러') + ' · ' + tr('잡티 필터') + ' ' + r.stats.speckle + ' px' + (r.stats.autoNoise ? tr('(자동)') : '') + ' · ' + tr('잡음 제거') + ' ' + r.stats.denoise));
    }
    el.innerHTML = lines.join('<br>');
    var warn = '';
    if (r && r.engine === 'unlimited-svg') {
      if (S.ai && !S.ai.lossless && S.ai.warnings && S.ai.warnings.length) {
        warn = tr('EPS·PDF는 도형만 담습니다') + ' (' + S.ai.warnings.map(function (k) { return tr(warningLabel(k)); }).join(' · ') + tr('제외') + '). ' + tr('SVG 다운로드는 원본 구조 그대로입니다.');
      }
    } else if (r && S.out.svg.length > 2 * 1024 * 1024) warn = tr('용량이 큽니다 — 색 단계·잡티 제거를 올리거나 작업 해상도를 낮추세요.');
    else if (r && r.stats.anchors > 12000) warn = tr('노드가 많은 편입니다 — 곡선 단순화나 잡음 제거를 올리면 가벼워집니다.');
    else if (r && r.stats.usedColors > 96) warn = r.stats.usedColors + tr('색이 넘습니다. 인쇄용 로고라면 로고 모드가 가볍습니다.');
    var uniq2 = {};
    if (r) for (var ci2 = 0; ci2 < r.layers.length; ci2++) uniq2[r.layers[ci2].hex] = 1;
    $('bgInfo').innerHTML = (r
      ? tr('도형') + ' ' + Object.keys(uniq2).length + tr('색') + ' · ' + tr('패스') + ' ' + r.stats.loops + tr('개') + ' · ' + tr('앵커') + ' ' + r.stats.anchors + tr('개')
      : '') + (warn ? '<br><span style="color:var(--warn)">' + warn + '</span>' : '');
  }

  /* ── 확대·보기 ─────────────────────────────────────── */
  function applyZoom() {
    if (!S.source) return;
    var w = S.result ? S.result.width : S.source.width;
    var h = S.result ? S.result.height : S.source.height;
    var z = S.zoom;
    if (S.settings.zoom === 'fit') {
      var pane = $('paneOrig');
      var availW = pane.clientWidth - 28;
      var availH = pane.clientHeight - 28;
      z = Math.min(availW / w, availH / h);
      z = Math.max(0.05, Math.min(z, 2));
    }
    S.zoom = z;
    // 확대해도 보던 지점을 유지한다
    var ratioX = 0.5, ratioY = 0.5;
    var po = $('paneOrig');
    if (po.scrollWidth > po.clientWidth + 2) ratioX = (po.scrollLeft + po.clientWidth / 2) / po.scrollWidth;
    if (po.scrollHeight > po.clientHeight + 2) ratioY = (po.scrollTop + po.clientHeight / 2) / po.scrollHeight;

    ['zoomOrig', 'zoomVec'].forEach(function (id) {
      var box = $(id);
      box.style.width = Math.round(w * z) + 'px';
      box.style.height = Math.round(h * z) + 'px';
    });
    var cv = $('origCanvas');
    cv.style.width = Math.round(w * z) + 'px';
    cv.style.height = Math.round(h * z) + 'px';

    ['paneOrig', 'paneVec'].forEach(function (id) {
      var p = $(id);
      p.scrollLeft = ratioX * p.scrollWidth - p.clientWidth / 2;
      p.scrollTop = ratioY * p.scrollHeight - p.clientHeight / 2;
    });
  }

  /** 두 패널의 스크롤을 동기화해 같은 지점을 비교하게 */
  function syncScroll() {
    var a = $('paneOrig'), b = $('paneVec');
    function follow(src, dst) {
      src.addEventListener('scroll', function () {
        if (Math.abs(dst.scrollLeft - src.scrollLeft) > 1) dst.scrollLeft = src.scrollLeft;
        if (Math.abs(dst.scrollTop - src.scrollTop) > 1) dst.scrollTop = src.scrollTop;
      }, { passive: true });
    }
    follow(a, b); follow(b, a);
  }

  function setViewMode(mode) {
    S.settings.viewMode = mode;
    save();
    document.querySelectorAll('#viewMode button').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.mode === mode);
    });
    var cmp = $('compare');
    cmp.classList.toggle('is-overlay', mode !== 'side');
    $('paneVec').style.display = (mode === 'side') ? '' : (mode === 'vector' ? '' : 'none');
    $('paneOrig').style.display = (mode === 'vector') ? 'none' : '';
    $('overlayLayer').style.display = (mode === 'overlay') ? 'block' : 'none';
    if (mode === 'overlay') $('paneVec').style.display = 'none';
    applyZoom();
  }

  function setZoom(kind) {
    S.settings.zoom = kind;
    save();
    document.querySelectorAll('#zoomBtns button').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.zoom === kind);
    });
    S.zoom = kind === 'fit' ? S.zoom : Number(kind);
    applyZoom();
  }

  /* ── 내보내기 ──────────────────────────────────────── */
  function download(kind) {
    if (!S.result) { toast(tr('먼저 이미지를 넣어 주세요.')); return; }
    var name = slug($('fileName').value || 'vector');
    var map = {
      svg: { ext: 'svg', mime: 'image/svg+xml;charset=utf-8' },
      eps: { ext: 'eps', mime: 'application/postscript' },
      ai: { ext: 'ai', mime: 'application/pdf' },
      pdf: { ext: 'pdf', mime: 'application/pdf' }
    };
    var m = map[kind];
    if (!m || !S.out[kind]) return;
    if (kind !== 'svg' && S.settings.cmyk !== true) {
      // 값이 바뀌었을 수 있으니 현재 옵션으로 다시 만든다
    }
    var payload = S.out[kind];
    var blob = new Blob([payload], { type: m.mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name + '.' + m.ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    toast(name + '.' + m.ext + ' ' + tr('저장'));
    S.downloads = (S.downloads || []).concat([{ kind: kind, name: name + '.' + m.ext, bytes: blob.size }]);
  }

  /* ── 샘플 썸네일 ───────────────────────────────────── */
  function buildSamples() {
    var wrap = $('samples');
    wrap.innerHTML = '';
    window.VectorSamples.list.forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'sample';
      b.dataset.sample = s.id;
      b.title = s.name + ' · ' + s.note;
      b.setAttribute('aria-label', s.name + ' 샘플 사용');
      var c = window.VectorSamples.draw(s.id, 160);
      c.setAttribute('aria-hidden', 'true');
      var label = document.createElement('span');
      label.textContent = s.name;
      b.appendChild(c);
      b.appendChild(label);
      b.addEventListener('click', function () { loadSample(s.id); });
      wrap.appendChild(b);
    });
  }

  /* ── 설정 위젯 ─────────────────────────────────────── */
  /** 프리셋 적용 (모드 버튼·샘플 선택·초기화) */
  function applyPresetSettings(name) {
    var p = PRESETS[name];
    if (!p) return;
    S.settings.preset = name;
    S.settings.clustering = name === 'mono' ? 'bw' : 'color';
    Object.keys(p).forEach(function (k) { S.settings[k] = p[k]; });
    if (p.strategy === 'palette') { S.settings.colors = p.colors || 6; S.settings.maxColors = 0; }
    else { S.settings.maxColors = p.maxColors || 0; }
  }

  /** 프리셋별 색 수 칩: 팔레트 모드는 팔레트 색 수, 풀컬러는 상한 */
  function renderColorChips() {
    var st = S.settings;
    var wrap = $('colorChips');
    var paletteMode = st.strategy === 'palette';
    var vals = paletteMode ? [2, 4, 6, 8, 12, 16, 24] : [0, 16, 32, 64, 128, 256];
    var label = $('colorChipsLabel');
    if (label) label.textContent = tr(paletteMode ? '팔레트 색 수' : '색 수 상한');
    var on = paletteMode ? Number(st.colors) : Number(st.maxColors);
    var html = '';
    vals.forEach(function (v) {
      var text = tr(v === 0 ? '무제한' : v + '색');
      html += '<button type="button" class="chip' + (v === on ? ' is-on' : '') + '" data-colors="' + v + '">' + text + '</button>';
    });
    wrap.innerHTML = html;
    Array.prototype.forEach.call(wrap.querySelectorAll('.chip'), function (b) {
      b.addEventListener('click', function () {
        var v = Number(b.dataset.colors);
        if (S.settings.strategy === 'palette') S.settings.colors = v;
        else S.settings.maxColors = v;
        markCustom();
        renderColorChips();
        save();
        schedule();
      });
    });
  }

  function markCustom() {
    S.settings.preset = 'custom';
    document.querySelectorAll('#presetSeg button').forEach(function (x) { x.classList.toggle('is-on', false); });
    var hint = $('presetHint');
    if (hint) hint.textContent = tr(PRESET_HINT.custom);
  }

  function syncControls() {
    var st = S.settings;
    $('bgMode').value = st.bgMode;
    $('bgTol').value = st.bgTol;
    $('bgTolVal').textContent = st.bgTol;
    if ($('speckle')) {
      $('speckle').value = st.speckle;
      $('speckleVal').textContent = st.speckle;
    }
    $('simplify').value = st.simplify;
    $('simplifyVal').textContent = Number(st.simplify).toFixed(1);
    if ($('denoise')) {
      $('denoise').value = st.denoise;
      $('denoiseVal').textContent = Number(st.denoise).toFixed(1);
    }
    if ($('colorPrecision')) {
      $('colorPrecision').value = st.colorPrecision;
      $('cpVal').textContent = st.colorPrecision;
    }
    if ($('layerDiff')) {
      $('layerDiff').value = st.layerDifference;
      $('ldVal').textContent = st.layerDifference;
    }
    if ($('corner')) {
      $('corner').value = st.cornerThreshold;
      $('cornerVal').textContent = st.cornerThreshold + '°';
    }
    if ($('lengthTh')) {
      $('lengthTh').value = st.lengthThreshold;
      $('lengthVal').textContent = Number(st.lengthThreshold).toFixed(1);
    }
    if ($('adaptive')) $('adaptive').checked = st.adaptive !== false;
    document.querySelectorAll('#presetSeg button').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.preset === st.preset);
    });
    var hint = $('presetHint');
    if (hint) hint.textContent = tr(PRESET_HINT[st.preset] || PRESET_HINT.custom);
    document.querySelectorAll('#pathMode button').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.mode === st.mode);
    });
    $('maxSide').value = String(st.maxSide);
    $('cmyk').checked = !!st.cmyk;
    if ($('optSvg')) $('optSvg').checked = st.optSvg !== false;
    $('showPaths').checked = !!st.showPaths;
    $('plainBg').checked = !!st.plainBg;
    renderColorChips();
    // 팔레트 모드에서는 색 정밀도·색 단계가 VTracer 팔레트에 고정된다
    var cpBlock = $('cpBlock');
    if (cpBlock) cpBlock.style.display = st.strategy === 'palette' ? 'none' : '';
    document.querySelectorAll('#digitSeg button').forEach(function (b) {
      b.classList.toggle('is-on', Number(b.dataset.digits) === Number(st.digits));
    });
    document.querySelectorAll('#viewMode button').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.mode === st.viewMode);
    });
    document.querySelectorAll('#zoomBtns button').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.zoom === String(st.zoom));
    });
    document.querySelectorAll('.pane').forEach(function (p) {
      p.classList.toggle('is-plain', !!st.plainBg);
    });
    setViewMode(st.viewMode);
    syncAiControls();
  }

  function syncAiProvider() {
    var server = S.settings.aiProvider === 'server';
    var sp = $('aiSpaceBox'), sv = $('aiServerBox');
    if (sp) sp.hidden = server;
    if (sv) sv.hidden = !server;
    Array.prototype.forEach.call(document.querySelectorAll('#aiProvider button'), function (b) {
      b.classList.toggle('is-on', (b.dataset.provider === 'server') === server);
    });
  }

  function syncAiControls() {
    var st = S.settings;
    if ($('aiUrl')) $('aiUrl').value = st.aiUrl || '';
    if ($('aiModel')) $('aiModel').value = st.aiModel || '';
    if ($('aiTemp')) $('aiTemp').value = String(st.aiTemp == null ? 0.1 : st.aiTemp);
    if ($('aiTempVal')) $('aiTempVal').textContent = Number(st.aiTemp == null ? 0.1 : st.aiTemp).toFixed(2).replace(/0$/, '').replace(/\.$/, '');
    Array.prototype.forEach.call(document.querySelectorAll('#aiTempPresets .chip'), function (c) {
      c.classList.toggle('is-on', Math.abs(Number(c.dataset.temp) - Number(st.aiTemp)) < 0.001);
    });
    if ($('aiRemoveGray')) $('aiRemoveGray').checked = st.aiRemoveGray !== false;
    syncAiProvider();
  }

  function legacyCopy(text, done) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      if (done) done();
    } catch (e) { /* noop */ }
  }

  function bind() {
    // 탭
    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () {
        document.querySelectorAll('.tab').forEach(function (x) {
          x.classList.toggle('is-on', x === t);
          x.setAttribute('aria-selected', x === t ? 'true' : 'false');
        });
        document.querySelectorAll('.view').forEach(function (v) {
          v.classList.toggle('is-on', v.id === 'view-' + t.dataset.tab);
        });
        if (t.dataset.tab === 'studio') applyZoom();
      });
    });

    // 테마 — 기본은 다크 글래스, 라이트는 선택 옵션
    $('themeBtn').addEventListener('click', function () {
      var dark = document.documentElement.getAttribute('data-theme') !== 'light';
      setTheme(dark ? 'light' : 'dark');
    });

    // 업로드
    var drop = $('drop');
    drop.addEventListener('click', function () { $('fileInput').click(); });
    drop.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click(); }
    });
    $('fileInput').addEventListener('change', function (e) {
      loadFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('is-over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('is-over'); });
    });
    drop.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      loadFile(f);
    });
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) {
      if (e.target.closest && e.target.closest('#drop')) return;
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadFile(f);
    });

    // 배경
    $('bgMode').addEventListener('change', function (e) { S.settings.bgMode = e.target.value; save(); schedule(); });
    $('bgTol').addEventListener('input', function (e) {
      S.settings.bgTol = Number(e.target.value); $('bgTolVal').textContent = e.target.value; save(); schedule();
    });

    // 잡티·정밀도
    $('speckle').addEventListener('input', function (e) {
      markCustom();
      S.settings.speckle = Number(e.target.value);
      $('speckleVal').textContent = e.target.value;
      save(); schedule();
    });
    $('denoise').addEventListener('input', function (e) {
      markCustom();
      S.settings.denoise = Number(e.target.value);
      $('denoiseVal').textContent = Number(e.target.value).toFixed(1);
      save(); schedule();
    });
    $('colorPrecision').addEventListener('input', function (e) {
      markCustom();
      S.settings.colorPrecision = Number(e.target.value);
      $('cpVal').textContent = e.target.value;
      save(); schedule();
    });
    $('layerDiff').addEventListener('input', function (e) {
      markCustom();
      S.settings.layerDifference = Number(e.target.value);
      $('ldVal').textContent = e.target.value;
      save(); schedule();
    });
    $('corner').addEventListener('input', function (e) {
      markCustom();
      S.settings.cornerThreshold = Number(e.target.value);
      $('cornerVal').textContent = e.target.value + '°';
      save(); schedule();
    });
    $('lengthTh').addEventListener('input', function (e) {
      markCustom();
      S.settings.lengthThreshold = Number(e.target.value);
      $('lengthVal').textContent = Number(e.target.value).toFixed(1);
      save(); schedule();
    });
    $('adaptive').addEventListener('change', function (e) {
      S.settings.adaptive = e.target.checked; save(); schedule();
    });
    document.querySelectorAll('#pathMode button').forEach(function (b) {
      b.addEventListener('click', function () {
        markCustom();
        S.settings.mode = b.dataset.mode;
        document.querySelectorAll('#pathMode button').forEach(function (x) { x.classList.toggle('is-on', x === b); });
        save(); schedule(0);
      });
    });
    document.querySelectorAll('#presetSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = PRESETS[b.dataset.preset];
        if (!p) return;
        applyPresetSettings(b.dataset.preset);
        save(); syncControls(); schedule(0);
      });
    });
    $('simplify').addEventListener('input', function (e) {
      markCustom();
      S.settings.simplify = Number(e.target.value);
      $('simplifyVal').textContent = Number(e.target.value).toFixed(1);
      $('simplifyHint').innerHTML = Number(e.target.value) < 0.7
        ? '지금은 <em>초정밀</em> — 노드가 많고 용량이 큽니다.'
        : (Number(e.target.value) > 1.8
          ? '지금은 <em>경량</em> — 매끈하지만 작은 굴곡이 사라집니다.'
          : '정밀도와 용량의 균형 구간입니다.');
      save(); schedule();
    });
    $('maxSide').addEventListener('change', function (e) { S.settings.maxSide = Number(e.target.value); save(); schedule(); });

    // 보기
    document.querySelectorAll('#viewMode button').forEach(function (b) {
      b.addEventListener('click', function () { setViewMode(b.dataset.mode); });
    });
    document.querySelectorAll('#zoomBtns button').forEach(function (b) {
      b.addEventListener('click', function () { setZoom(b.dataset.zoom); });
    });
    $('showPaths').addEventListener('change', function (e) {
      S.settings.showPaths = e.target.checked; save(); renderVector();
    });
    $('plainBg').addEventListener('change', function (e) {
      S.settings.plainBg = e.target.checked; save();
      document.querySelectorAll('.pane').forEach(function (p) { p.classList.toggle('is-plain', e.target.checked); });
    });

    // 내보내기
    document.querySelectorAll('.fmt').forEach(function (b) {
      b.addEventListener('click', function () { download(b.dataset.fmt); });
    });
    $('quickSvg').addEventListener('click', function () { download('svg'); });
    $('fileName').addEventListener('input', function (e) { e.target.dataset.touched = '1'; });
    document.querySelectorAll('#digitSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.settings.digits = Number(b.dataset.digits);
        document.querySelectorAll('#digitSeg button').forEach(function (x) { x.classList.toggle('is-on', x === b); });
        save();
        if (isAi() && S.result) { rebuildAiExports(); return; }
        schedule();
      });
    });
    $('cmyk').addEventListener('change', function (e) {
      S.settings.cmyk = e.target.checked; save();
      if (isAi() && S.result) { rebuildAiExports(); return; }
      schedule(0);
    });
    var optBox = $('optSvg');
    if (optBox) {
      optBox.addEventListener('change', function (e) {
        S.settings.optSvg = e.target.checked; save();
        if (applySvgOptimize()) { renderVector(); renderStats(); renderSizes(); }
        else { renderVector(); renderStats(); renderSizes(); }
      });
    }

    // 엔진 전환
    Array.prototype.forEach.call(document.querySelectorAll('#engineSeg button'), function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.engine === S.settings.engine) return;
        var prev = S.settings.engine;
        setEngine(b.dataset.engine);
        toast(tr(b.dataset.engine === 'ai' ? 'AI 엔진으로 전환했습니다.' : 'VTracer 엔진으로 전환했습니다.'));
        void prev;
      });
    });

    // AI 연결 방식
    Array.prototype.forEach.call(document.querySelectorAll('#aiProvider button'), function (b) {
      b.addEventListener('click', function () {
        S.settings.aiProvider = b.dataset.provider === 'server' ? 'server' : 'space';
        save();
        syncAiProvider();
      });
    });
    var aiUrl = $('aiUrl');
    if (aiUrl) aiUrl.addEventListener('input', function (e) { S.settings.aiUrl = e.target.value.trim(); save(); });
    var aiModelInput = $('aiModel');
    if (aiModelInput) aiModelInput.addEventListener('input', function (e) { S.settings.aiModel = e.target.value.trim(); save(); });
    var aiKey = $('aiKey');
    if (aiKey) aiKey.addEventListener('input', function (e) { AI.key = e.target.value.trim(); });
    var aiTestBtn = $('aiTest');
    if (aiTestBtn) aiTestBtn.addEventListener('click', aiTest);

    var aiTemp = $('aiTemp');
    if (aiTemp) {
      aiTemp.addEventListener('input', function (e) {
        S.settings.aiTemp = Number(e.target.value);
        $('aiTempVal').textContent = S.settings.aiTemp.toFixed(2).replace(/0$/, '').replace(/\.$/, '');
        Array.prototype.forEach.call(document.querySelectorAll('#aiTempPresets .chip'), function (c) {
          c.classList.toggle('is-on', Math.abs(Number(c.dataset.temp) - S.settings.aiTemp) < 0.001);
        });
        save();
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll('#aiTempPresets .chip'), function (c) {
      c.addEventListener('click', function () {
        S.settings.aiTemp = Number(c.dataset.temp);
        save();
        syncAiControls();
      });
    });
    var aiGray = $('aiRemoveGray');
    if (aiGray) aiGray.addEventListener('change', function (e) { S.settings.aiRemoveGray = e.target.checked; save(); });

    var aiRunBtn = $('aiRun');
    if (aiRunBtn) aiRunBtn.addEventListener('click', runAi);
    var aiStopBtn = $('aiStop');
    if (aiStopBtn) aiStopBtn.addEventListener('click', function () { aiStop(false); });
    var aiFb = $('aiFallback');
    if (aiFb) {
      aiFb.addEventListener('click', function () {
        setEngine('vtracer');
        toast(tr('VTracer로 바로 변환합니다.'));
      });
    }
    var openSpace = $('openSpace');
    if (openSpace) {
      openSpace.addEventListener('click', function () {
        try { window.open(AiEngine.SPACE_PAGE, '_blank', 'noopener'); } catch (e) { /* noop */ }
      });
    }
    var trySpace = $('trySpace');
    if (trySpace) {
      trySpace.addEventListener('click', function () { S.settings.aiProvider = 'space'; save(); syncAiProvider(); runAi(); });
    }

    // 명령어 복사
    Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (btn) {
      btn.addEventListener('click', function () {
        var pre = $(btn.dataset.copy);
        if (!pre) return;
        var text = pre.textContent;
        var done = function () {
          btn.textContent = tr('복사됨');
          btn.classList.add('is-done');
          setTimeout(function () { btn.textContent = tr('복사'); btn.classList.remove('is-done'); }, 1600);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, function () { legacyCopy(text, done); });
        } else legacyCopy(text, done);
      });
    });

    // 리사이즈
    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(applyZoom, 120);
    });
  }

  /* ── 언어 전환 — 동적으로 만든 문구를 다시 그린다 ───── */
  document.addEventListener('onetap:langchange', function () {
    if (!S.result) return;
    try {
      applySvgOptimize();
      renderStats();
      renderPalette();
      renderSizes();
      updateFileInfo();
      syncControls();
    } catch (e) { /* noop */ }
  });

  /* ── 시작 ──────────────────────────────────────────── */
  function init() {
    var th = 'dark';
    try { th = localStorage.getItem('ovs.theme') === 'light' ? 'light' : 'dark'; } catch (e) { /* noop */ }
    setTheme(th);
    syncTransparency();
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-reduced-transparency: reduce)');
      if (mq.addEventListener) mq.addEventListener('change', syncTransparency);
      else if (mq.addListener) mq.addListener(syncTransparency);
    }
    load();
    buildSamples();
    bind();
    syncScroll();
    syncControls();
    renderOriginal();
    setEngine(S.settings.engine, { noSave: true, keepResult: true });
    // 첫 화면: 엠블럼 샘플로 바로 결과를 보여 준다 (저장된 설정은 유지)
    loadSample('emblem', false);
    // 정밀 엔진(VTracer WASM)은 900KB 라서 첫 페인트 뒤에 조용히 불러온다
    if (window.PrecisionVector) {
      window.PrecisionVector.load().then(function (api) {
        if (api && S.source) schedule(0);
        var eb = $('engineBadge');
        if (eb && !api) { eb.textContent = '자체 엔진 (정밀 엔진 로드 실패)'; }
      });
    }
  }

  window.__studio = {
    get state() { return S; },
    get result() { return S.result; },
    get runs() { return S.runs || 0; },
    get zoom() { return S.zoom; },
    get mode() { return S.settings.engine; },
    runNow: function () { clearTimeout(S.timer); run(); },
    loadSample: loadSample,
    setSource: function (data, name) { acceptImageData(data, name, null); },
    download: download,
    settings: function () { return S.settings; },
    engine: function () { return S.result ? S.result.engine : null; },
    preset: function (name) {
      if (!PRESETS[name]) return;
      applyPresetSettings(name);
      save(); syncControls(); schedule(0);
    },
    setEngine: function (mode) { setEngine(mode); },
    runAI: function () { return runAi(); },
    aiTest: function () { return aiTest(); },
    aiState: function () {
      return { running: AI.running, error: AI.error ? (AI.error.code || AI.error.message) : null, last: AI.last };
    },
    aiStatus: function () { return ($('aiStatus') || {}).textContent || ''; },
    ready: true
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
