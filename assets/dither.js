/*!
 * duodither core — duotone + dithering/halftone em JavaScript puro.
 *
 * Port fiel do pipeline de duodither.py (Pillow/numpy):
 *   grayscale ITU-R 601-2 -> autocontrast(cutoff=1) -> contraste -> brilho ->
 *   gamma -> bayer | halftone | floyd-steinberg -> 2 cores.
 *
 * Sem dependências. Funciona como <script> (window.DuoDither) e via require().
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DuoDither = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Paletas (mesmas do script)
   * ------------------------------------------------------------------ */

  var GM_BG = { hard: '#1d2021', medium: '#282828', soft: '#32302f' };
  var GM_LIGHT_BG = { hard: '#f9f5d7', medium: '#fbf1c7', soft: '#f2e5bc' };
  var GM_ACCENT = {
    fg: '#d4be98', red: '#ea6962', orange: '#e78a4e', yellow: '#d8a657',
    green: '#a9b665', aqua: '#89b482', blue: '#7daea3', purple: '#d3869b'
  };
  var GM_LIGHT_ACCENT = {
    fg: '#654735', red: '#c14a4a', orange: '#c35e0a', yellow: '#b47109',
    green: '#6c782e', aqua: '#4c7a5d', blue: '#45707a', purple: '#945e80'
  };
  var DEFAULT_DARK = '#1b2330';
  var DEFAULT_LIGHT = '#d8ccaa';

  var DEFAULTS = {
    method: 'bayer',        // bayer | halftone | fs
    palette: 'default',     // default | gruvbox-material | gruvbox-material-light
    variant: 'medium',      // hard | medium | soft
    accent: 'fg',           // fg | red | orange | yellow | green | aqua | blue | purple
    dark: null,             // sobrescreve a paleta
    light: null,
    bayerOrder: 3,          // 2**N pixels
    cell: 6,
    angle: 45,
    pixel: 1,
    width: 0,               // 0 = tamanho original
    contrast: 1,
    brightness: 1,
    gamma: 1,
    invert: false
  };

  /* ------------------------------------------------------------------ *
   * Utilidades
   * ------------------------------------------------------------------ */

  function clampByte(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v;
  }

  function hexToRgb(hex) {
    if (typeof hex !== 'string') throw new Error('cor inválida: ' + hex);
    var s = hex.trim().replace(/^#/, '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (!/^[0-9a-fA-F]{6}$/.test(s)) throw new Error('cor inválida: ' + hex);
    return [
      parseInt(s.slice(0, 2), 16),
      parseInt(s.slice(2, 4), 16),
      parseInt(s.slice(4, 6), 16)
    ];
  }

  function rgbToHex(rgb) {
    return '#' + rgb.map(function (v) {
      var h = clampByte(Math.round(v)).toString(16);
      return h.length === 1 ? '0' + h : h;
    }).join('');
  }

  function normalizeOptions(options) {
    var o = {};
    var k;
    for (k in DEFAULTS) if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) o[k] = DEFAULTS[k];
    if (options) for (k in options) if (Object.prototype.hasOwnProperty.call(options, k) && options[k] !== undefined) o[k] = options[k];
    o.pixel = Math.max(1, Math.round(Number(o.pixel) || 1));
    o.bayerOrder = Math.max(1, Math.round(Number(o.bayerOrder) || 1));
    o.cell = Number(o.cell) > 0 ? Number(o.cell) : 6;
    o.angle = Number(o.angle) || 0;
    o.width = Math.max(0, Math.round(Number(o.width) || 0));
    o.contrast = Number(o.contrast) || 1;
    o.brightness = Number(o.brightness) || 1;
    o.gamma = Number(o.gamma) || 1;
    o.invert = !!o.invert;
    return o;
  }

  /** Resolve (dark, light) a partir de palette/variant/accent e overrides. */
  function resolveColors(options) {
    var o = normalizeOptions(options);
    var dark = DEFAULT_DARK;
    var light = DEFAULT_LIGHT;
    if (o.palette === 'gruvbox-material') {
      dark = GM_BG[o.variant] || GM_BG.medium;
      light = GM_ACCENT[o.accent] || GM_ACCENT.fg;
    } else if (o.palette === 'gruvbox-material-light') {
      dark = GM_LIGHT_ACCENT[o.accent] || GM_LIGHT_ACCENT.fg;
      light = GM_LIGHT_BG[o.variant] || GM_LIGHT_BG.medium;
    }
    if (o.dark) dark = o.dark;
    if (o.light) light = o.light;
    return { dark: dark, light: light };
  }

  /* ------------------------------------------------------------------ *
   * Matriz de Bayer
   * ------------------------------------------------------------------ */

  /** Matriz de Bayer de lado 2**order, normalizada em (0,1). */
  function bayerMatrix(order) {
    var n = Math.max(1, Math.round(order) || 1);
    var side = 2;
    var m = [0, 2, 3, 1]; // 2x2 inicial
    for (var k = 1; k < n; k++) {
      var next = new Int32Array(side * 2 * side * 2);
      var ns = side * 2;
      for (var y = 0; y < side; y++) {
        for (var x = 0; x < side; x++) {
          var v = 4 * m[y * side + x];
          next[y * ns + x] = v;
          next[y * ns + (x + side)] = v + 2;
          next[(y + side) * ns + x] = v + 3;
          next[(y + side) * ns + (x + side)] = v + 1;
        }
      }
      m = next;
      side = ns;
    }
    var total = side * side;
    var values = new Float64Array(total);
    for (var i = 0; i < total; i++) values[i] = (m[i] + 0.5) / total;
    return { size: side, values: values };
  }

  /* ------------------------------------------------------------------ *
   * Ajustes tonais (equivalentes a Pillow)
   * ------------------------------------------------------------------ */

  /** RGB(A) -> L, com a mesma fórmula inteira do Pillow (L24). */
  function grayscale(data, width, height) {
    var n = width * height;
    var out = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      var j = i * 4;
      out[i] = (data[j] * 19595 + data[j + 1] * 38470 + data[j + 2] * 7471 + 0x8000) >> 16;
    }
    return out;
  }

  /** ImageOps.autocontrast(cutoff=1) */
  function autocontrast(L, cutoff) {
    var n = L.length;
    var hist = new Float64Array(256);
    var i, lo, hi, cut, scale, offset;
    for (i = 0; i < n; i++) hist[L[i]]++;

    if (cutoff) {
      cut = Math.floor(n * cutoff / 100);
      for (lo = 0; lo < 256; lo++) {
        if (cut > hist[lo]) { cut -= hist[lo]; hist[lo] = 0; }
        else { hist[lo] -= cut; cut = 0; }
        if (cut <= 0) break;
      }
      cut = Math.floor(n * cutoff / 100);
      for (hi = 255; hi >= 0; hi--) {
        if (cut > hist[hi]) { cut -= hist[hi]; hist[hi] = 0; }
        else { hist[hi] -= cut; cut = 0; }
        if (cut <= 0) break;
      }
    }

    for (lo = 0; lo < 256; lo++) if (hist[lo]) break;
    for (hi = 255; hi >= 0; hi--) if (hist[hi]) break;

    var out = new Uint8Array(n);
    if (hi <= lo) {
      for (i = 0; i < n; i++) out[i] = L[i];
      return out;
    }
    scale = 255 / (hi - lo);
    offset = -lo * scale;
    var lut = new Uint8Array(256);
    for (i = 0; i < 256; i++) {
      var v = Math.trunc(i * scale + offset);
      lut[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    for (i = 0; i < n; i++) out[i] = lut[L[i]];
    return out;
  }

  /** ImageEnhance.Contrast (blend com cinza médio, trunc como no C do Pillow). */
  function applyContrast(L, factor) {
    if (factor === 1) return L;
    var n = L.length;
    var sum = 0;
    var i;
    for (i = 0; i < n; i++) sum += L[i];
    var mean = Math.trunc(sum / n + 0.5);
    var out = new Uint8Array(n);
    for (i = 0; i < n; i++) out[i] = clampByte(Math.trunc(mean * (1 - factor) + L[i] * factor));
    return out;
  }

  /** ImageEnhance.Brightness (degenerate = preto). */
  function applyBrightness(L, factor) {
    if (factor === 1) return L;
    var n = L.length;
    var out = new Uint8Array(n);
    for (var i = 0; i < n; i++) out[i] = clampByte(Math.trunc(L[i] * factor));
    return out;
  }

  /** LUT de gamma como no script: int(255 * (i/255) ** (1/gamma)). */
  function gammaLut(gamma) {
    var lut = new Uint8Array(256);
    for (var i = 0; i < 256; i++) lut[i] = clampByte(Math.trunc(255 * Math.pow(i / 255, 1 / gamma)));
    return lut;
  }

  /** Tabela float equivalente a a ** (1/gamma) para a em 0..255. */
  function gammaTable(gamma) {
    var t = new Float64Array(256);
    for (var i = 0; i < 256; i++) t[i] = Math.pow(i / 255, 1 / gamma);
    return t;
  }

  function applyLut(L, lut) {
    var n = L.length;
    var out = new Uint8Array(n);
    for (var i = 0; i < n; i++) out[i] = lut[L[i]];
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Dithering
   * ------------------------------------------------------------------ */

  function ditherBayer(L, width, height, order, gamma) {
    var b = bayerMatrix(order);
    var t = b.values;
    var side = b.size;
    var mask = new Uint8Array(width * height);
    var g = gamma && gamma !== 1 ? gammaTable(gamma) : null;
    var i = 0;
    for (var y = 0; y < height; y++) {
      var row = (y % side) * side;
      for (var x = 0; x < width; x++, i++) {
        var a = g ? g[L[i]] : L[i] / 255;
        mask[i] = a > t[row + (x % side)] ? 1 : 0;
      }
    }
    return mask;
  }

  /**
   * Tela de pontos rotacionada, como no script:
   *   u = x*cos(a) + y*sin(a),  v = -x*sin(a) + y*cos(a)
   *   t = (cos(u*k) + cos(v*k)) / 4 + 0.5
   * Expandido em tabelas de seno/cosseno (sem chamar cos por pixel).
   */
  function ditherHalftone(L, width, height, cell, angle, gamma) {
    var mask = new Uint8Array(width * height);
    var ang = (angle || 0) * Math.PI / 180;
    var k = 2 * Math.PI / cell;
    var X = Math.cos(ang) * k;   // acompanha x em u e y em v
    var Y = Math.sin(ang) * k;   // acompanha y em u e x em v
    var lim = Math.max(width, height);
    var CX = new Float64Array(lim);
    var SX = new Float64Array(lim);
    var CY = new Float64Array(lim);
    var SY = new Float64Array(lim);
    var x, y, i;
    for (i = 0; i < lim; i++) {
      CX[i] = Math.cos(X * i);
      SX[i] = Math.sin(X * i);
      CY[i] = Math.cos(Y * i);
      SY[i] = Math.sin(Y * i);
    }
    var g = gamma && gamma !== 1 ? gammaTable(gamma) : null;
    i = 0;
    for (y = 0; y < height; y++) {
      var cY = CY[y], sY = SY[y];
      var cXy = CX[y], sXy = SX[y];
      for (x = 0; x < width; x++, i++) {
        var a = g ? g[L[i]] : L[i] / 255;
        // cos(X*x + Y*y) = CX[x]*CY[y] - SX[x]*SY[y]
        // cos(X*y - Y*x) = CX[y]*CY[x] + SX[y]*SY[x]
        var t = 0.5 + 0.25 * (CX[x] * cY - SX[x] * sY + cXy * CY[x] + sXy * SY[x]);
        mask[i] = a > t ? 1 : 0;
      }
    }
    return mask;
  }

  /**
   * Floyd-Steinberg exato do Pillow (tobilevel em Convert.c):
   * aritmética inteira, divisão truncada e limiar estrito em 128.
   */
  function ditherFloydSteinberg(L, width, height) {
    var mask = new Uint8Array(width * height);
    var errors = new Int32Array(width + 1);
    var i = 0;
    for (var y = 0; y < height; y++) {
      var l = 0, l0 = 0, l1 = 0;
      for (var x = 0; x < width; x++, i++) {
        var v = l + errors[x + 1];
        var q = Math.trunc(v / 16);
        l = L[i] + q;
        if (l < 0) l = 0; else if (l > 255) l = 255;
        var px = l > 128 ? 255 : 0;
        mask[i] = px ? 1 : 0;
        l -= px;
        var l2 = l;
        var d2 = l + l;
        l += d2;
        errors[x] = l + l0;
        l += d2;
        l0 = l + l1;
        l1 = l2;
        l += d2;
      }
      errors[width] = l0;
    }
    return mask;
  }

  /* ------------------------------------------------------------------ *
   * Redimensionamento Lanczos-3 (mesmas convenções do Resample.c)
   * ------------------------------------------------------------------ */

  function lanczos(x) {
    if (x <= -3 || x >= 3) return 0;
    if (x === 0) return 1;
    var px = Math.PI * x;
    var px3 = Math.PI * x / 3;
    return (Math.sin(px) / px) * (Math.sin(px3) / px3);
  }

  /* Pillow usa coeficientes em ponto fixo de 22 bits; replicamos para que o
   * resultado seja bit a bit igual ao Image.resize(..., LANCZOS). */
  var PRECISION_BITS = 22;
  var ONE = 1 << PRECISION_BITS;
  var HALF = ONE >> 1;

  function precomputeCoeffs(inSize, outSize) {
    var scale = inSize / outSize;
    var filterscale = scale < 1 ? 1 : scale;
    var support = 3 * filterscale;
    var inv = 1 / filterscale;
    var bounds = new Int32Array(outSize * 2);
    var coeffs = new Array(outSize);
    for (var xx = 0; xx < outSize; xx++) {
      var center = (xx + 0.5) * scale;
      var xmin = Math.trunc(center - support + 0.5);
      if (xmin < 0) xmin = 0;
      var xmax = Math.trunc(center + support + 0.5);
      if (xmax > inSize) xmax = inSize;
      var ks = xmax - xmin;
      if (ks < 1) ks = 1;
      var k = new Int32Array(ks);
      var fk = new Float64Array(ks);
      var ww = 0;
      var i;
      for (i = 0; i < ks; i++) {
        var w = lanczos((i + xmin - center + 0.5) * inv);
        fk[i] = w;
        ww += w;
      }
      if (ww !== 0) for (i = 0; i < ks; i++) fk[i] /= ww;
      for (i = 0; i < ks; i++) {
        k[i] = fk[i] < 0 ? Math.trunc(-0.5 + fk[i] * ONE) : Math.trunc(0.5 + fk[i] * ONE);
      }
      bounds[xx * 2] = xmin;
      bounds[xx * 2 + 1] = ks;
      coeffs[xx] = k;
    }
    return { bounds: bounds, coeffs: coeffs };
  }

  function clip8Fixed(v) {
    var q = Math.floor(v / ONE);
    return q < 0 ? 0 : q > 255 ? 255 : q;
  }

  /** Redimensiona RGBA com Lanczos-3, igual ao Pillow (canais RGB + alpha). */
  function resizeLanczos(data, width, height, nw, nh) {
    if (nw === width && nh === height) return data;

    // passe horizontal -> intermediário de 8 bits
    var mid = new Uint8Array(nw * height * 4);
    var c = precomputeCoeffs(width, nw);
    var x, y, i, ch;
    for (y = 0; y < height; y++) {
      var inRow = y * width * 4;
      var midRow = y * nw * 4;
      for (x = 0; x < nw; x++) {
        var xmin = c.bounds[x * 2];
        var ks = c.bounds[x * 2 + 1];
        var k = c.coeffs[x];
        for (ch = 0; ch < 4; ch++) {
          var acc = HALF;
          for (i = 0; i < ks; i++) acc += data[inRow + (xmin + i) * 4 + ch] * k[i];
          mid[midRow + x * 4 + ch] = clip8Fixed(acc);
        }
      }
    }

    // passe vertical
    var out = new Uint8ClampedArray(nw * nh * 4);
    var cv = precomputeCoeffs(height, nh);
    for (y = 0; y < nh; y++) {
      var ymin = cv.bounds[y * 2];
      var ks2 = cv.bounds[y * 2 + 1];
      var k2 = cv.coeffs[y];
      for (x = 0; x < nw; x++) {
        for (ch = 0; ch < 4; ch++) {
          var acc2 = HALF;
          for (i = 0; i < ks2; i++) acc2 += mid[((ymin + i) * nw + x) * 4 + ch] * k2[i];
          out[(y * nw + x) * 4 + ch] = clip8Fixed(acc2);
        }
      }
    }
    return out;
  }

  function upscaleNearest(data, width, height, nw, nh) {
    if (nw === width && nh === height) return data;
    var out = new Uint8ClampedArray(nw * nh * 4);
    var sx = new Int32Array(nw);
    var sy = new Int32Array(nh);
    var x, y;
    for (x = 0; x < nw; x++) sx[x] = Math.min(width - 1, Math.floor((x + 0.5) * width / nw));
    for (y = 0; y < nh; y++) sy[y] = Math.min(height - 1, Math.floor((y + 0.5) * height / nh));
    for (y = 0; y < nh; y++) {
      var src = sy[y] * width;
      var dst = y * nw;
      for (x = 0; x < nw; x++) {
        var s = (src + sx[x]) * 4;
        var d = (dst + x) * 4;
        out[d] = data[s];
        out[d + 1] = data[s + 1];
        out[d + 2] = data[s + 2];
        out[d + 3] = data[s + 3];
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Pipeline
   * ------------------------------------------------------------------ */

  /**
   * @param {{data: Uint8ClampedArray|Uint8Array, width: number, height: number}} src RGBA
   * @param {object} options
   * @returns {{data: Uint8ClampedArray, width: number, height: number}}
   */
  function process(src, options) {
    var o = normalizeOptions(options);
    var data = src.data;
    var width = src.width | 0;
    var height = src.height | 0;
    if (!width || !height) throw new Error('imagem vazia');

    // 1. --width
    if (o.width > 0 && o.width !== width) {
      var nh0 = Math.round(height * o.width / width) || 1;
      data = resizeLanczos(data, width, height, o.width, nh0);
      width = o.width;
      height = nh0;
    }
    var outW = width;
    var outH = height;

    // 2. --pixel: trabalha em resolução menor e amplia no fim
    if (o.pixel > 1) {
      var pw = Math.max(1, Math.floor(width / o.pixel));
      var ph = Math.max(1, Math.floor(height / o.pixel));
      data = resizeLanczos(data, width, height, pw, ph);
      width = pw;
      height = ph;
    }

    // 3. tom
    var L = grayscale(data, width, height);
    L = autocontrast(L, 1);
    L = applyContrast(L, o.contrast);
    L = applyBrightness(L, o.brightness);

    // 4. dithering
    var mask;
    if (o.method === 'fs') {
      if (o.gamma !== 1) L = applyLut(L, gammaLut(o.gamma));
      mask = ditherFloydSteinberg(L, width, height);
    } else if (o.method === 'halftone') {
      mask = ditherHalftone(L, width, height, o.cell, o.angle, o.gamma);
    } else {
      mask = ditherBayer(L, width, height, o.bayerOrder, o.gamma);
    }

    // 5. duas cores
    var colors = resolveColors(o);
    var dark = hexToRgb(colors.dark);
    var light = hexToRgb(colors.light);
    var n = width * height;
    var rgb = new Uint8ClampedArray(n * 4);
    var inv = o.invert ? 1 : 0;
    for (var i = 0; i < n; i++) {
      var c = (mask[i] ^ inv) ? light : dark;
      var j = i * 4;
      rgb[j] = c[0];
      rgb[j + 1] = c[1];
      rgb[j + 2] = c[2];
      rgb[j + 3] = 255;
    }

    // 6. amplia com NEAREST
    if (o.pixel > 1) {
      rgb = upscaleNearest(rgb, width, height, outW, outH);
      width = outW;
      height = outH;
    }

    return { data: rgb, width: width, height: height, colors: colors };
  }

  /* ------------------------------------------------------------------ *
   * Comando equivalente do CLI
   * ------------------------------------------------------------------ */

  function num(v, digits) {
    var d = digits === undefined ? 2 : digits;
    var s = Number(v).toFixed(d).replace(/0+$/, '').replace(/\.$/, '');
    return s === '' || s === '-' ? '0' : s;
  }

  function cliCommand(options, input, output) {
    var o = normalizeOptions(options);
    var parts = ['duodither.py', input || 'foto.png', output || 'saida.png'];
    if (o.method !== 'bayer') parts.push('--method', o.method);
    if (o.palette !== 'default') {
      parts.push('--palette', o.palette);
      if (o.variant !== 'medium') parts.push('--variant', o.variant);
      if (o.accent !== 'fg') parts.push('--accent', o.accent);
    }
    if (o.dark) parts.push('--dark', o.dark);
    if (o.light) parts.push('--light', o.light);
    if (o.method === 'bayer' && o.bayerOrder !== 3) parts.push('--bayer-order', String(o.bayerOrder));
    if (o.method === 'halftone') {
      if (o.cell !== 6) parts.push('--cell', num(o.cell, 1));
      if (o.angle !== 45) parts.push('--angle', num(o.angle, 1));
    }
    if (o.pixel !== 1) parts.push('--pixel', String(o.pixel));
    if (o.width > 0) parts.push('--width', String(o.width));
    if (o.contrast !== 1) parts.push('--contrast', num(o.contrast, 2));
    if (o.brightness !== 1) parts.push('--brightness', num(o.brightness, 2));
    if (o.gamma !== 1) parts.push('--gamma', num(o.gamma, 2));
    if (o.invert) parts.push('--invert');
    return parts.join(' ');
  }

  return {
    DEFAULTS: DEFAULTS,
    GM_BG: GM_BG,
    GM_LIGHT_BG: GM_LIGHT_BG,
    GM_ACCENT: GM_ACCENT,
    GM_LIGHT_ACCENT: GM_LIGHT_ACCENT,
    DEFAULT_DARK: DEFAULT_DARK,
    DEFAULT_LIGHT: DEFAULT_LIGHT,
    hexToRgb: hexToRgb,
    rgbToHex: rgbToHex,
    normalizeOptions: normalizeOptions,
    resolveColors: resolveColors,
    bayerMatrix: bayerMatrix,
    grayscale: grayscale,
    autocontrast: autocontrast,
    applyContrast: applyContrast,
    applyBrightness: applyBrightness,
    gammaLut: gammaLut,
    ditherBayer: ditherBayer,
    ditherHalftone: ditherHalftone,
    ditherFloydSteinberg: ditherFloydSteinberg,
    resizeLanczos: resizeLanczos,
    upscaleNearest: upscaleNearest,
    process: process,
    cliCommand: cliCommand
  };
});
