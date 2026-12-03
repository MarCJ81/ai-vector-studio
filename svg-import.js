/* ============================================================
   svg-import.js · AI가 뽑은 SVG를 이 앱의 결과물로 받아들이는 어댑터
   ------------------------------------------------------------
   Unlimited-SVG 같은 이미지→SVG 모델은 <g><path d=.../></g> 대신
   자유로운 SVG(변형·도형·그라데이션·글자)를 돌려준다. 기존 뷰어·통계·
   EPS/PDF 내보내기는 "면색이 있는 레이어 + M/L/C/Z 경로"를 기대하므로,
   여기서 SVG를 읽어 그 형식으로 바꾼다.

   원칙
   - 지원하지 않는 요소(그라데이션·글자·이미지·스트로크)를 만나면
     조용히 버리지 않고 warnings 에 남긴다. 앱은 그때 원본 SVG를 보여 주고
     EPS/PDF 가 부분적임을 사용자에게 알린다.
   - 회색 (127,127,127) 여백은 모델 입력용 패딩이다. 화면에 남지 않도록
     전체를 덮는 회색 사각형을 지우고 내용 경계로 viewBox 를 자른다.
   - 브라우저·node 공용 (DOM 의존 없음). 테스트는 node test.js 에서 돈다.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SvgImport = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.0.0';

  /* ==========================================================
     0 · 공통 유틸
     ========================================================== */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function round(v, d) {
    var p = Math.pow(10, d == null ? 2 : d);
    var n = Math.round(v * p) / p;
    if (Object.is(n, -0)) n = 0;
    return n;
  }
  function num(v, fallback) {
    var n = parseFloat(v);
    return isFinite(n) ? n : (fallback == null ? 0 : fallback);
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function stripUnits(v) {
    return num(String(v == null ? '' : v).replace(/px$/i, ''));
  }

  /* ==========================================================
     1 · 색
     ========================================================== */
  var NAMED = {
    black: '#000000', white: '#FFFFFF', red: '#FF0000', lime: '#00FF00', green: '#008000',
    blue: '#0000FF', yellow: '#FFFF00', cyan: '#00FFFF', aqua: '#00FFFF', magenta: '#FF00FF',
    fuchsia: '#FF00FF', silver: '#C0C0C0', gray: '#808080', grey: '#808080', maroon: '#800000',
    olive: '#808000', purple: '#800080', teal: '#008080', navy: '#000080', orange: '#FFA500',
    pink: '#FFC0CB', brown: '#A52A2A', gold: '#FFD700', beige: '#F5F5DC', ivory: '#FFFFF0',
    khaki: '#F0E68C', salmon: '#FA8072', coral: '#FF7F50', tomato: '#FF6347', tan: '#D2B48C'
  };

  function toHex6(r, g, b) {
    function h(v) {
      var n = clamp(Math.round(v), 0, 255).toString(16).toUpperCase();
      return n.length < 2 ? '0' + n : n;
    }
    return '#' + h(r) + h(g) + h(b);
  }

  /** '#rgb' '#rrggbb' '#rrggbbaa' rgb() rgba() 이름 → {hex,color,rgbAlpha} */
  function parseColor(v) {
    if (v == null) return null;
    var s = String(v).trim().toLowerCase();
    if (!s) return null;
    if (s === 'none' || s === 'transparent') return { none: true };
    if (s.indexOf('url(') === 0) return { url: true };
    if (s === 'currentcolor' || s === 'inherit') return { current: true };
    if (s.charAt(0) === '#') {
      var h = s.slice(1);
      if (h.length === 3 || h.length === 4) {
        h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
      }
      if (!/^[0-9a-f]{6}/.test(h)) return null;
      var hex = '#' + h.slice(0, 6).toUpperCase();
      return { hex: hex, color: [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)] };
    }
    var m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      var parts = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
      if (parts.length >= 3) {
        var alpha = parts.length > 3 ? parts[3] : 1;
        return { hex: toHex6(parts[0], parts[1], parts[2]), color: [parts[0], parts[1], parts[2]], alpha: alpha };
      }
      return null;
    }
    if (NAMED[s]) {
      var nHex = NAMED[s];
      return { hex: nHex, color: [parseInt(nHex.slice(1, 3), 16), parseInt(nHex.slice(3, 5), 16), parseInt(nHex.slice(5, 7), 16)] };
    }
    return null;
  }

  function isGray(hex) {
    var c = parseColor(hex);
    if (!c || !c.color) return false;
    var r = c.color[0], g = c.color[1], b = c.color[2];
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    return (max - min) <= 10 && r >= 100 && r <= 160;
  }

  /* ==========================================================
     2 · 행렬
     ========================================================== */
  function identity() { return [1, 0, 0, 1, 0, 0]; }
  function mul(A, B) {
    return [
      A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
      A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
      A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]
    ];
  }
  function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }

  function parseTransform(str) {
    var m = identity();
    if (!str) return m;
    var re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    var mm;
    while ((mm = re.exec(String(str)))) {
      var v = (mm[2] || '').split(/[\s,]+/).filter(Boolean).map(Number);
      var t = identity();
      var kind = mm[1];
      if (kind === 'matrix' && v.length >= 6) t = v.slice(0, 6);
      else if (kind === 'translate') t = [1, 0, 0, 1, v[0] || 0, v[1] || 0];
      else if (kind === 'scale') t = [v[0] == null ? 1 : v[0], 0, 0, v[1] == null ? (v[0] == null ? 1 : v[0]) : v[1], 0, 0];
      else if (kind === 'rotate') {
        var a = (v[0] || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        if (v.length >= 3) {
          t = mul([1, 0, 0, 1, v[1], v[2]], mul([c, s, -s, c, 0, 0], [1, 0, 0, 1, -v[1], -v[2]]));
        } else t = [c, s, -s, c, 0, 0];
      } else if (kind === 'skewX') t = [1, 0, Math.tan((v[0] || 0) * Math.PI / 180), 1, 0, 0];
      else if (kind === 'skewY') t = [1, Math.tan((v[0] || 0) * Math.PI / 180), 0, 1, 0, 0];
      m = mul(m, t);
    }
    return m;
  }

  /* ==========================================================
     3 · 경로 해석 — 모든 명령을 절대 M/L/C/Z 로
     ========================================================== */
  function tokenizePath(d) {
    var re = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?)/g;
    var out = [], m;
    while ((m = re.exec(String(d || '')))) out.push(m[1] || parseFloat(m[2]));
    return out;
  }

  /** @returns [{c:'M'|'L'|'C'|'Z', x,y,x1,y1,x2,y2}] */
  function pathSegments(d) {
    var t = tokenizePath(d), i = 0, cmd = null;
    var x = 0, y = 0, sx = 0, sy = 0;
    var lcx = null, lcy = null;   // 직전 3차 제어점 2
    var lqx = null, lqy = null;   // 직전 2차 제어점
    var segs = [];
    function isCmd(v) { return typeof v === 'string'; }
    function next() { return t[i++]; }

    while (i < t.length) {
      if (isCmd(t[i])) { cmd = t[i++]; }
      else if (!cmd) { i++; continue; }
      if (!cmd) break;
      var up = cmd.toUpperCase();
      var rel = cmd !== up;

      if (up === 'Z') {
        segs.push({ c: 'Z' });
        x = sx; y = sy; lcx = lcy = lqx = lqy = null;
        cmd = null;
        continue;
      }

      if (up === 'M') {
        var mx = num(next()), my = num(next());
        if (rel) { mx += x; my += y; }
        x = mx; y = my; sx = x; sy = y;
        segs.push({ c: 'M', x: x, y: y });
        lcx = lcy = lqx = lqy = null;
        cmd = rel ? 'l' : 'L';
        continue;
      }

      if (up === 'L') {
        var lx = num(next()), ly = num(next());
        if (rel) { lx += x; ly += y; }
        x = lx; y = ly;
        segs.push({ c: 'L', x: x, y: y });
        lcx = lcy = lqx = lqy = null;
        continue;
      }

      if (up === 'H') {
        var hx = num(next());
        if (rel) hx += x;
        x = hx;
        segs.push({ c: 'L', x: x, y: y });
        lcx = lcy = lqx = lqy = null;
        continue;
      }

      if (up === 'V') {
        var vy = num(next());
        if (rel) vy += y;
        y = vy;
        segs.push({ c: 'L', x: x, y: y });
        lcx = lcy = lqx = lqy = null;
        continue;
      }

      if (up === 'C') {
        var c1x = num(next()), c1y = num(next()), c2x = num(next()), c2y = num(next()), ex = num(next()), ey = num(next());
        if (rel) { c1x += x; c1y += y; c2x += x; c2y += y; ex += x; ey += y; }
        segs.push({ c: 'C', x1: c1x, y1: c1y, x2: c2x, y2: c2y, x: ex, y: ey });
        lcx = c2x; lcy = c2y; lqx = lqy = null;
        x = ex; y = ey;
        continue;
      }

      if (up === 'S') {
        var s2x = num(next()), s2y = num(next()), sx2 = num(next()), sy2 = num(next());
        if (rel) { s2x += x; s2y += y; sx2 += x; sy2 += y; }
        var rc1x = lcx == null ? x : 2 * x - lcx;
        var rc1y = lcy == null ? y : 2 * y - lcy;
        segs.push({ c: 'C', x1: rc1x, y1: rc1y, x2: s2x, y2: s2y, x: sx2, y: sy2 });
        lcx = s2x; lcy = s2y; lqx = lqy = null;
        x = sx2; y = sy2;
        continue;
      }

      if (up === 'Q') {
        var qx = num(next()), qy = num(next()), qex = num(next()), qey = num(next());
        if (rel) { qx += x; qy += y; qex += x; qey += y; }
        segs.push({
          c: 'C',
          x1: x + (2 / 3) * (qx - x), y1: y + (2 / 3) * (qy - y),
          x2: qex + (2 / 3) * (qx - qex), y2: qey + (2 / 3) * (qy - qey),
          x: qex, y: qey
        });
        lqx = qx; lqy = qy; lcx = lcy = null;
        x = qex; y = qey;
        continue;
      }

      if (up === 'T') {
        var tex = num(next()), tey = num(next());
        if (rel) { tex += x; tey += y; }
        var tqx = lqx == null ? x : 2 * x - lqx;
        var tqy = lqy == null ? y : 2 * y - lqy;
        segs.push({
          c: 'C',
          x1: x + (2 / 3) * (tqx - x), y1: y + (2 / 3) * (tqy - y),
          x2: tex + (2 / 3) * (tqx - tex), y2: tey + (2 / 3) * (tqy - tey),
          x: tex, y: tey
        });
        lqx = tqx; lqy = tqy; lcx = lcy = null;
        x = tex; y = tey;
        continue;
      }

      if (up === 'A') {
        var rx = num(next()), ry = num(next()), rot = num(next());
        var large = num(next()) ? 1 : 0, sweep = num(next()) ? 1 : 0;
        var ax = num(next()), ay = num(next());
        if (rel) { ax += x; ay += y; }
        var curves = arcToCubic(x, y, rx, ry, rot, large, sweep, ax, ay);
        for (var ci = 0; ci < curves.length; ci++) segs.push(curves[ci]);
        x = ax; y = ay;
        lcx = lcy = lqx = lqy = null;
        continue;
      }

      // 해석할 수 없는 명령 — 숫자 한 개를 건너뛰어 무한 루프를 막는다
      i++;
    }
    return segs;
  }

  /** SVG 호 A → 3차 베지어(≤90°씩). 끝점이 같으면 빈 배열. */
  function arcToCubic(x1, y1, rx, ry, phiDeg, largeArc, sweep, x2, y2) {
    if (x1 === x2 && y1 === y2) return [];
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (!rx || !ry) return [{ c: 'L', x: x2, y: y2 }];
    var phi = phiDeg * Math.PI / 180;
    var cosP = Math.cos(phi), sinP = Math.sin(phi);
    var dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    var x1p = cosP * dx + sinP * dy;
    var y1p = -sinP * dx + cosP * dy;
    var lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lambda > 1) {
      var s = Math.sqrt(lambda);
      rx *= s; ry *= s;
    }
    var sign = (largeArc !== sweep) ? 1 : -1;
    var coef = sign * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p) /
      (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
    var cxp = coef * (rx * y1p / ry);
    var cyp = coef * (-ry * x1p / rx);
    var cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
    var cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
    function angle(ux, uy, vx, vy) {
      var dot = ux * vx + uy * vy;
      var len = Math.sqrt(ux * ux + uy * uy) * Math.sqrt(vx * vx + vy * vy);
      var a = Math.acos(clamp(len ? dot / len : 1, -1, 1));
      return (ux * vy - uy * vx < 0) ? -a : a;
    }
    var ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry;
    var vx = (-x1p - cxp) / rx, vy = (-y1p - cyp) / ry;
    var theta1 = angle(1, 0, ux, uy);
    var delta = angle(ux, uy, vx, vy);
    if (!sweep && delta > 0) delta -= 2 * Math.PI;
    else if (sweep && delta < 0) delta += 2 * Math.PI;
    var n = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
    var step = delta / n;
    var k = 4 / 3 * Math.tan(step / 4);
    var out = [];
    var t0 = theta1;
    var px = x1, py = y1;
    for (var i = 0; i < n; i++) {
      var t1 = t0 + step;
      var cos0 = Math.cos(t0), sin0 = Math.sin(t0);
      var cos1 = Math.cos(t1), sin1 = Math.sin(t1);
      var e0x = cx + rx * cosP * cos0 - ry * sinP * sin0;
      var e0y = cy + rx * sinP * cos0 + ry * cosP * sin0;
      var e1x = cx + rx * cosP * cos1 - ry * sinP * sin1;
      var e1y = cy + rx * sinP * cos1 + ry * cosP * sin1;
      var d0x = -rx * cosP * sin0 - ry * sinP * cos0;
      var d0y = -rx * sinP * sin0 + ry * cosP * cos0;
      var d1x = -rx * cosP * sin1 - ry * sinP * cos1;
      var d1y = -rx * sinP * sin1 + ry * cosP * cos1;
      out.push({
        c: 'C',
        x1: e0x + k * d0x, y1: e0y + k * d0y,
        x2: e1x - k * d1x, y2: e1y - k * d1y,
        x: e1x, y: e1y
      });
      t0 = t1;
    }
    return out;
  }

  function transformSegments(segs, m) {
    if (!m || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0)) return segs;
    return segs.map(function (s) {
      if (s.c === 'Z') return s;
      var p = apply(m, s.x, s.y);
      var o = { c: s.c, x: p[0], y: p[1] };
      if (s.c === 'C') {
        var a = apply(m, s.x1, s.y1), b = apply(m, s.x2, s.y2);
        o.x1 = a[0]; o.y1 = a[1]; o.x2 = b[0]; o.y2 = b[1];
      }
      return o;
    });
  }

  function segmentsToD(segs, digits) {
    var d = 1;
    var out = [];
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (s.c === 'M') out.push('M' + round(s.x, d) + ' ' + round(s.y, d));
      else if (s.c === 'L') out.push('L' + round(s.x, d) + ' ' + round(s.y, d));
      else if (s.c === 'C') out.push('C' + round(s.x1, d) + ' ' + round(s.y1, d) + ' ' + round(s.x2, d) + ' ' + round(s.y2, d) + ' ' + round(s.x, d) + ' ' + round(s.y, d));
      else if (s.c === 'Z') out.push('Z');
    }
    return out.join('');
  }

  /** 경로 문자열 → 절대 M/L/C/Z 문자열 (기존 EPS/PDF 내보내기가 읽는 형식) */
  function normalizePath(d, digits) {
    return segmentsToD(pathSegments(d), digits);
  }

  /* ==========================================================
     4 · 도형 → 경로
     ========================================================== */
  var KAPPA = 0.5522847498307936;

  function rectSegs(x, y, w, h, rx, ry) {
    if (w <= 0 || h <= 0) return [];
    rx = Math.min(Math.abs(rx || 0), w / 2);
    ry = Math.min(Math.abs(ry || 0), h / 2);
    if (!rx && !ry) {
      return [{ c: 'M', x: x, y: y }, { c: 'L', x: x + w, y: y }, { c: 'L', x: x + w, y: y + h },
        { c: 'L', x: x, y: y + h }, { c: 'Z' }];
    }
    if (!rx) rx = ry;
    if (!ry) ry = rx;
    var kx = rx * KAPPA, ky = ry * KAPPA;
    return [
      { c: 'M', x: x + rx, y: y },
      { c: 'L', x: x + w - rx, y: y },
      { c: 'C', x1: x + w - rx + kx, y1: y, x2: x + w, y2: y + ry - ky, x: x + w, y: y + ry },
      { c: 'L', x: x + w, y: y + h - ry },
      { c: 'C', x1: x + w, y1: y + h - ry + ky, x2: x + w - rx + kx, y2: y + h, x: x + w - rx, y: y + h },
      { c: 'L', x: x + rx, y: y + h },
      { c: 'C', x1: x + rx - kx, y1: y + h, x2: x, y2: y + h - ry + ky, x: x, y: y + h - ry },
      { c: 'L', x: x, y: y + ry },
      { c: 'C', x1: x, y1: y + ry - ky, x2: x + rx - kx, y2: y, x: x + rx, y: y },
      { c: 'Z' }
    ];
  }

  function ellipseSegs(cx, cy, rx, ry) {
    if (rx <= 0 || ry <= 0) return [];
    var kx = rx * KAPPA, ky = ry * KAPPA;
    return [
      { c: 'M', x: cx + rx, y: cy },
      { c: 'C', x1: cx + rx, y1: cy + ky, x2: cx + kx, y2: cy + ry, x: cx, y: cy + ry },
      { c: 'C', x1: cx - kx, y1: cy + ry, x2: cx - rx, y2: cy + ky, x: cx - rx, y: cy },
      { c: 'C', x1: cx - rx, y1: cy - ky, x2: cx - kx, y2: cy - ry, x: cx, y: cy - ry },
      { c: 'C', x1: cx + kx, y1: cy - ry, x2: cx + rx, y2: cy - ky, x: cx + rx, y: cy },
      { c: 'Z' }
    ];
  }

  function pointsSegs(points, close) {
    var nums = String(points || '').match(/[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g);
    if (!nums || nums.length < 4) return [];
    var segs = [{ c: 'M', x: +nums[0], y: +nums[1] }];
    for (var i = 2; i + 1 < nums.length; i += 2) segs.push({ c: 'L', x: +nums[i], y: +nums[i + 1] });
    if (close) segs.push({ c: 'Z' });
    return segs;
  }

  /* ==========================================================
     5 · 정확한 경계 상자
     ========================================================== */
  function cubicAt(p0, p1, p2, p3, t) {
    var mt = 1 - t;
    return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
  }
  function cubicExtrema(p0, p1, p2, p3) {
    var a = -p0 + 3 * p1 - 3 * p2 + p3;
    var b = 2 * (p0 - 2 * p1 + p2);
    var c = p1 - p0;
    var ts = [];
    if (Math.abs(a) < 1e-9) {
      if (Math.abs(b) > 1e-9) ts.push(-c / b);
    } else {
      var disc = b * b - 4 * a * c;
      if (disc >= 0) {
        var sq = Math.sqrt(disc);
        ts.push((-b + sq) / (2 * a), (-b - sq) / (2 * a));
      }
    }
    return ts.filter(function (t) { return t > 0 && t < 1; });
  }

  function segsBBox(segs) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    function add(x, y) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (s.c === 'Z') continue;
      add(s.x, s.y);
      if (s.c === 'C') {
        add(s.x1, s.y1);
        add(s.x2, s.y2);
        var start = i > 0 ? segs[i - 1] : null;
        if (start && start.c !== 'Z') {
          var p0x = start.x, p0y = start.y;
          var exX = cubicExtrema(p0x, s.x1, s.x2, s.x), exY = cubicExtrema(p0y, s.y1, s.y2, s.y);
          for (var k = 0; k < exX.length; k++) add(cubicAt(p0x, s.x1, s.x2, s.x, exX[k]), cubicAt(p0y, s.y1, s.y2, s.y, exX[k]));
          for (var k2 = 0; k2 < exY.length; k2++) add(cubicAt(p0x, s.x1, s.x2, s.x, exY[k2]), cubicAt(p0y, s.y1, s.y2, s.y, exY[k2]));
        }
      }
    }
    if (!isFinite(minX)) return null;
    return { x: minX, y: minY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) };
  }

  /* ==========================================================
     6 · SVG 스캔
     ========================================================== */
  var SHAPES = { path: 1, rect: 1, circle: 1, ellipse: 1, polygon: 1, polyline: 1, line: 1 };
  var SKIP_TAGS = {
    defs: 1, clipPath: 1, mask: 1, pattern: 1, marker: 1, symbol: 1, style: 1, script: 1,
    title: 1, desc: 1, metadata: 1, linearGradient: 1, radialGradient: 1, filter: 1,
    text: 1, tspan: 1, textPath: 1, image: 1, foreignObject: 1, use: 1, switch: 1, view: 1
  };

  function parseAttrs(src) {
    var out = {};
    var re = /([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    var m;
    while ((m = re.exec(String(src || '')))) {
      var name = m[1];
      var value = m[3] != null ? m[3] : (m[4] != null ? m[4] : (m[5] != null ? m[5] : ''));
      out[name] = value;
    }
    return out;
  }

  function parseStyle(str) {
    var out = {};
    String(str || '').split(';').forEach(function (pair) {
      var i = pair.indexOf(':');
      if (i < 0) return;
      out[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
    });
    return out;
  }

  function attrOrStyle(attrs, style, name) {
    if (style && style[name] != null) return style[name];
    return attrs[name];
  }

  function parseViewBox(attrs) {
    var vb = String(attrs.viewBox || '').match(/[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g);
    if (vb && vb.length >= 4) {
      return { x: num(vb[0]), y: num(vb[1]), w: num(vb[2]), h: num(vb[3]) };
    }
    var w = stripUnits(attrs.width), h = stripUnits(attrs.height);
    if (w > 0 && h > 0) return { x: 0, y: 0, w: w, h: h };
    return null;
  }

  /**
   * SVG 문자열 → 구조 해석.
   * @returns {root, viewBox, layers, warnings, elements, sourceLayers}
   */
  function analyze(svg) {
    var src = String(svg || '');
    var layers = [];
    var warnings = {};
    var elements = [];
    var rootAttrs = null;
    var stack = [];
    var skipStack = [];
    var strokeMax = 0;

    function warn(k) { warnings[k] = (warnings[k] || 0) + 1; }

    var re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
    var m;
    while ((m = re.exec(src))) {
      if (m[0].charAt(0) === '<' && (m[0].slice(0, 4) === '<!--' || m[0].slice(0, 9) === '<![CDATA[')) continue;
      var closing = m[1] === '/';
      var rawTag = m[2] || '';
      var tag = rawTag.indexOf(':') >= 0 ? rawTag.split(':').pop() : rawTag;
      var attrs = parseAttrs(m[3] || '');
      var selfClose = m[4] === '/';
      var start = m.index;
      var end = re.lastIndex;

      if (tag === 'svg' && !closing) {
        if (!rootAttrs) {
          rootAttrs = attrs;
          stack.push({ tag: 'svg', m: identity(), fill: parseColor('#000000'), rule: null, opacity: 1, color: '#000000' });
          if (selfClose) stack.pop();
        } else {
          warn('nested-svg');
          if (!selfClose) skipStack.push(tag);
        }
        continue;
      }

      if (closing) {
        if (skipStack.length) {
          var skipIdx = skipStack.lastIndexOf(tag);
          if (skipIdx >= 0) skipStack.length = skipIdx;
          continue;
        }
        // 스택에서 가장 가까운 같은 태그를 찾아 그 위까지 pop
        for (var si = stack.length - 1; si >= 1; si--) {
          if (stack[si].tag === tag) { stack.length = si; break; }
        }
        continue;
      }

      if (skipStack.length) {
        if (!selfClose) skipStack.push(tag);
        continue;
      }

      var parent = stack[stack.length - 1] || { m: identity(), fill: parseColor('#000000'), rule: null, opacity: 1, color: '#000000' };
      var style = attrs.style ? parseStyle(attrs.style) : null;

      if (SKIP_TAGS[tag]) {
        if (tag === 'style') warn('style');
        if (tag === 'text' || tag === 'tspan' || tag === 'textPath') warn('text');
        if (tag === 'image') warn('image');
        if (tag === 'use') warn('use');
        if (tag === 'filter' || tag === 'clipPath' || tag === 'mask') warn('clip');
        if (!selfClose) skipStack.push(tag);
        continue;
      }

      var localM = parseTransform(attrs.transform || '');
      var gm = mul(parent.m, localM);
      var fillRaw = attrOrStyle(attrs, style, 'fill');
      var fill = fillRaw == null ? parent.fill : parseColor(fillRaw);
      if (fill && fill.current) fill = parseColor(parent.color) || { hex: '#000000', color: [0, 0, 0] };
      var ruleRaw = attrOrStyle(attrs, style, 'fill-rule');
      var rule = ruleRaw || parent.rule || 'nonzero';
      var opRaw = attrOrStyle(attrs, style, 'opacity');
      var fillOpRaw = attrOrStyle(attrs, style, 'fill-opacity');
      var opacity = parent.opacity * (opRaw == null ? 1 : clamp(num(opRaw, 1), 0, 1));
      var fillOpacity = fillOpRaw == null ? 1 : clamp(num(fillOpRaw, 1), 0, 1);
      var colorRaw = attrOrStyle(attrs, style, 'color');
      var color = colorRaw ? (parseColor(colorRaw) && parseColor(colorRaw).hex) || parent.color : parent.color;
      var display = attrOrStyle(attrs, style, 'display');
      var visibility = attrOrStyle(attrs, style, 'visibility');

      var entry = { tag: tag, m: gm, fill: fill, rule: rule, opacity: opacity, color: color };
      stack.push(entry);

      if (SHAPES[tag]) {
        if (display === 'none' || visibility === 'hidden' || opacity === 0) {
          if (!selfClose) { /* leaf anyway */ }
        } else {
          var segs = null;
          if (tag === 'path') segs = pathSegments(attrs.d || '');
          else if (tag === 'rect') segs = rectSegs(num(attrs.x), num(attrs.y), num(attrs.width), num(attrs.height), num(attrs.rx), num(attrs.ry));
          else if (tag === 'circle') {
            var cr = num(attrs.r);
            segs = ellipseSegs(num(attrs.cx), num(attrs.cy), cr, cr);
          } else if (tag === 'ellipse') segs = ellipseSegs(num(attrs.cx), num(attrs.cy), num(attrs.rx), num(attrs.ry));
          else if (tag === 'polygon') segs = pointsSegs(attrs.points, true);
          else if (tag === 'polyline') segs = pointsSegs(attrs.points, false);
          else if (tag === 'line') segs = pointsSegs([attrs.x1, attrs.y1, attrs.x2, attrs.y2].join(' '), false);

          var stroke = attrOrStyle(attrs, style, 'stroke');
          var strokeWidth = num(attrOrStyle(attrs, style, 'stroke-width'), 1);
          if (stroke && stroke !== 'none') {
            warn('stroke');
            if (!isNaN(strokeWidth)) strokeMax = Math.max(strokeMax, strokeWidth);
          }

          var fillKnown = fill && !fill.none;
          if (fill && fill.url) warn('gradient');
          else if (fill && fill.none && stroke && stroke !== 'none') warn('stroke-only');
          else if (fillKnown && segs && segs.length) {
            if (fillOpacity < 0.99 || opacity < 0.99) warn('opacity');
            var ts = transformSegments(segs, gm);
            var d = segmentsToD(ts);
            var box = segsBBox(ts);
            var anchors = 0, loops = 0;
            for (var qi = 0; qi < ts.length; qi++) {
              if (ts[qi].c === 'M') { anchors += 1; loops += 1; }
              else if (ts[qi].c === 'L') anchors += 1;
              else if (ts[qi].c === 'C') anchors += 3;
            }
            if (!box || box.w <= 0 || box.h <= 0) {
              if (tag === 'line') warn('stroke-only');
            } else {
              layers.push({
                hex: fill.hex,
                color: fill.color,
                d: d,
                rule: rule,
                area: box.w * box.h,
                bbox: box,
                anchors: anchors,
                loops: loops,
                tag: tag,
                el: { start: start, end: end, tag: tag, attrs: attrs, selfClose: selfClose }
              });
              elements.push({ tag: tag, attrs: attrs, start: start, end: end });
            }
          } else if (!fill || fill.none) {
            if (!stroke || stroke === 'none') warn('no-fill');
          }
        }
      }

      if (!selfClose) {
        // 자식 없는 닫는 태그가 뒤따르므로 그대로 push 유지
      } else {
        stack.pop();
      }
    }

    var viewBox = rootAttrs ? parseViewBox(rootAttrs) : null;
    if (!viewBox) {
      var union = null;
      for (var li = 0; li < layers.length; li++) {
        var b = layers[li].bbox;
        union = union ? {
          x: Math.min(union.x, b.x), y: Math.min(union.y, b.y),
          w: Math.max(union.x + union.w, b.x + b.w) - Math.min(union.x, b.x),
          h: Math.max(union.y + union.h, b.y + b.h) - Math.min(union.y, b.y)
        } : { x: b.x, y: b.y, w: b.w, h: b.h };
      }
      viewBox = union || { x: 0, y: 0, w: 100, h: 100 };
    }

    return {
      rootAttrs: rootAttrs || {},
      viewBox: viewBox,
      layers: layers,
      warnings: warnings,
      elements: elements,
      strokeMax: strokeMax
    };
  }

  /* ==========================================================
     7 · 정리(살균) · 회색 여백 제거 · 경계 자르기
     ========================================================== */
  function sanitize(svg) {
    var s = String(svg || '');
    s = s.replace(/<\?xml[\s\S]*?\?>/gi, '');
    s = s.replace(/<!DOCTYPE[\s\S]*?>/gi, '');
    s = s.replace(/<!--[\s\S]*?-->/g, '');
    s = s.replace(/<script\b[\s\S]*?<\/script>/gi, '');
    s = s.replace(/<script\b[^>]*\/>/gi, '');
    s = s.replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '');
    s = s.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');
    s = s.replace(/\s(?:xlink:)?href\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');
    s = s.replace(/@import[^;]+;/gi, '');
    var open = s.match(/<svg\b[^>]*>/i);
    if (!open) return s;
    var tag = open[0];
    if (!/\sxmlns\s*=/.test(tag)) tag = tag.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    if (!/\sxmlns:xlink\s*=/.test(tag)) tag = tag.replace(/<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
    return s.slice(0, open.index) + tag + s.slice(open.index + open[0].length);
  }

  function setSvgAttr(tag, name, value) {
    var re = new RegExp('\\s' + name + '\\s*=\\s*("[^"]*"|\'[^\']*\')');
    if (re.test(tag)) return tag.replace(re, ' ' + name + '="' + value + '"');
    return tag.replace(/<svg\b/i, '<svg ' + name + '="' + value + '"');
  }

  function rewriteRoot(svg, box) {
    var open = String(svg).match(/<svg\b[^>]*>/i);
    if (!open) return svg;
    var tag = open[0];
    var w = Math.max(1, Math.round(box.w * 100) / 100);
    var h = Math.max(1, Math.round(box.h * 100) / 100);
    tag = setSvgAttr(tag, 'viewBox', round(box.x, 2) + ' ' + round(box.y, 2) + ' ' + w + ' ' + h);
    tag = setSvgAttr(tag, 'width', w);
    tag = setSvgAttr(tag, 'height', h);
    return svg.slice(0, open.index) + tag + svg.slice(open.index + open[0].length);
  }

  function unionBox(list) {
    var u = null;
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      u = u ? {
        x: Math.min(u.x, b.x), y: Math.min(u.y, b.y),
        w: Math.max(u.x + u.w, b.x + b.w) - Math.min(u.x, b.x),
        h: Math.max(u.y + u.h, b.y + b.h) - Math.min(u.y, b.y)
      } : { x: b.x, y: b.y, w: b.w, h: b.h };
    }
    return u;
  }

  /** 전체를 덮는 회색 사각형(모델 입력 패딩)인가 */
  function isPaddingRect(layer, viewBox) {
    if (!layer || layer.tag !== 'rect' || !viewBox) return false;
    if (!isGray(layer.hex)) return false;
    var b = layer.bbox;
    if (!b) return false;
    var coversW = b.w >= viewBox.w * 0.95;
    var coversH = b.h >= viewBox.h * 0.95;
    return coversW && coversH;
  }

  /**
   * AI SVG → 앱이 쓰는 결과로 가공.
   * @param svg 원본 SVG 문자열
   * @param opts {removeGray:boolean, pad:number}
   * @returns {svg, parsed, box, removedGray, cropped}
   */
  function prepare(svg, opts) {
    var o = opts || {};
    var clean = sanitize(svg);
    var p = analyze(clean);
    if (!p.layers.length) {
      return { svg: clean, parsed: p, box: null, removedGray: 0, cropped: false };
    }

    var removed = 0;
    var work = clean;
    if (o.removeGray !== false) {
      // 전체를 덮는 회색 사각형 = 입력 패딩. 여러 개면 모두 제거(뒤에서부터).
      var victims = p.layers.filter(function (L) { return isPaddingRect(L, p.viewBox); });
      if (victims.length) {
        victims.sort(function (a, b) { return b.el.start - a.el.start; });
        for (var i = 0; i < victims.length; i++) {
          work = work.slice(0, victims[i].el.start) + work.slice(victims[i].el.end);
          removed++;
        }
        var again = analyze(work);
        if (again.layers.length) { p = again; } else { work = clean; p = analyze(clean); removed = 0; }
      }
    }

    var box = unionBox(p.layers.map(function (L) { return L.bbox; }).filter(Boolean));
    if (!box) return { svg: work, parsed: p, box: null, removedGray: removed, cropped: false };

    var pad = (o.pad == null ? 0.5 : o.pad) + (p.strokeMax || 0) / 2;
    box = { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
    if (!(box.w > 0) || !(box.h > 0)) return { svg: work, parsed: p, box: null, removedGray: removed, cropped: false };

    var out = rewriteRoot(work, box);
    var p2 = analyze(out);
    return {
      svg: out,
      parsed: p2.layers.length ? p2 : p,
      box: box,
      removedGray: removed,
      cropped: true
    };
  }

  /* ==========================================================
     8 · 앱 결과(result) 만들기
     ========================================================== */
  function buildSvg(parsed, opts) {
    var o = opts || {};
    var w = Math.max(1, Math.round((o.width || parsed.viewBox.w) * 100) / 100);
    var h = Math.max(1, Math.round((o.height || parsed.viewBox.h) * 100) / 100);
    var vb = o.viewBox || parsed.viewBox;
    var out = ['<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h +
      '" viewBox="' + round(vb.x, 2) + ' ' + round(vb.y, 2) + ' ' + round(vb.w, 2) + ' ' + round(vb.h, 2) +
      '" role="img" aria-label="' + esc(o.title || 'AI vector artwork') + '">'];
    out.push('<title>' + esc(o.title || 'AI vector artwork') + '</title>');
    for (var i = 0; i < parsed.layers.length; i++) {
      var L = parsed.layers[i];
      out.push('<g id="a' + (i + 1) + '" fill="' + L.hex + '" fill-rule="' + (L.rule || 'evenodd') + '"><path d="' + L.d + '"/></g>');
    }
    out.push('</svg>');
    return out.join('\n');
  }

  /** @returns 기존 뷰어/통계/내보내기가 읽는 result 객체 */
  function toResult(parsed, extra) {
    var x = extra || {};
    var anchors = 0, loops = 0, colors = {};
    var layers = parsed.layers.map(function (L) {
      anchors += L.anchors;
      loops += L.loops;
      colors[L.hex] = 1;
      return { hex: L.hex, color: L.color, d: L.d, rule: L.rule, area: L.area, anchors: L.anchors };
    });
    layers.sort(function (a, b) { return b.area - a.area; });
    var colorCount = Object.keys(colors).length;
    return {
      engine: 'unlimited-svg',
      width: parsed.viewBox.w,
      height: parsed.viewBox.h,
      sourceWidth: parsed.viewBox.w,
      sourceHeight: parsed.viewBox.h,
      layers: layers,
      strategy: 'ai',
      fallback: null,
      stats: {
        anchors: anchors,
        loops: loops,
        rawPoints: anchors,
        reduction: 0,
        ms: x.ms || 0,
        clustering: 'ai',
        mode: 'ai',
        maxColors: colorCount,
        usedColors: colorCount,
        supersample: 1,
        digits: x.digits || 2,
        speckle: 0,
        denoise: 0,
        removedSpecks: 0,
        removedBackground: 0,
        autoNoise: false,
        warnings: parsed.warnings,
        chars: x.chars || 0,
        modelMs: x.modelMs || 0,
        removedGray: x.removedGray || 0
      }
    };
  }

  /** AI SVG가 기존 파이프라인으로 손실 없이 옮겨지는가 */
  function isLossless(parsed) {
    var w = parsed.warnings || {};
    return !(w.gradient || w.text || w.image || w.use || w.stroke || w['stroke-only'] ||
      w.opacity || w.style || w['nested-svg'] || w.clip || w['no-fill']);
  }

  function warningList(parsed) {
    var out = [];
    var w = parsed.warnings || {};
    for (var k in w) if (Object.prototype.hasOwnProperty.call(w, k)) out.push(k);
    return out;
  }

  return {
    VERSION: VERSION,
    parseColor: parseColor,
    isGray: isGray,
    parseTransform: parseTransform,
    pathSegments: pathSegments,
    normalizePath: normalizePath,
    segmentsToD: segmentsToD,
    segsBBox: segsBBox,
    analyze: analyze,
    sanitize: sanitize,
    prepare: prepare,
    buildSvg: buildSvg,
    toResult: toResult,
    isLossless: isLossless,
    warningList: warningList
  };
});
