/* duodither — interface */
(function () {
  'use strict';

  var D = window.DuoDither;
  var $ = function (id) { return document.getElementById(id); };

  var STORE_KEY = 'duodither.opts.v1';
  var MAX_SOURCE = 4096;    // maior lado aceito da imagem de entrada

  var HINTS = {
    bayer: 'Grade ordenada — o padrão clássico de 1 bit.',
    halftone: 'Retícula de pontos rotacionada, como impressão offset.',
    fs: 'Difusão de erro de Floyd–Steinberg — granulação orgânica.'
  };

  var opts = Object.assign({}, D.DEFAULTS, loadStored());
  var source = null;        // { canvas, name, w, h }
  var preview = null;       // { data, w, h, scale } — cache na escala atual
  var full = null;          // { data, w, h }
  var rafId = 0;
  var busy = false;
  var again = false;

  var out = $('out');
  var orig = $('orig');
  var outCtx = out.getContext('2d');
  var origCtx = orig.getContext('2d');

  /* ---------------------------------------------------------------- estado */

  function loadStored() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) { return {}; }
  }

  function saveStored() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(opts)); } catch (e) { /* modo privado */ }
  }

  function fmt(v, digits) {
    return Number(v).toFixed(digits === undefined ? 2 : digits);
  }

  /* ----------------------------------------------------------------- sync */

  function syncUI() {
    document.body.dataset.method = opts.method;
    document.body.dataset.palette = opts.palette;

    document.querySelectorAll('[data-method]').forEach(function (b) {
      var on = b.dataset.method === opts.method;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    document.querySelectorAll('[data-variant]').forEach(function (b) {
      var on = b.dataset.variant === opts.variant;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });

    $('palette').value = opts.palette;
    $('bayerOrder').value = String(opts.bayerOrder);
    $('methodHint').textContent = HINTS[opts.method] || '';

    setRange('cell', opts.cell, 1);
    setRange('angle', opts.angle, 0);
    setRange('pixel', opts.pixel, 0);
    setRange('contrast', opts.contrast, 2);
    setRange('brightness', opts.brightness, 2);
    setRange('gamma', opts.gamma, 2);

    $('width').value = opts.width ? String(opts.width) : '';
    $('invert').checked = !!opts.invert;

    var rc = D.resolveColors(opts);
    setColor('dark', opts.dark || rc.dark);
    setColor('light', opts.light || rc.light);
    $('colorsReset').hidden = !(opts.dark || opts.light);

    paintSwatches(rc);
    $('cli').textContent = D.cliCommand(opts, fileName() || 'foto.png', 'saida.png');
  }

  function setRange(id, value, digits) {
    var el = $(id);
    el.value = String(value);
    var label = $(id + 'Out');
    if (label) label.textContent = fmt(value, digits);
  }

  function setColor(kind, hex) {
    var colorEl = kind === 'dark' ? $('darkColor') : $('lightColor');
    var hexEl = kind === 'dark' ? $('darkHex') : $('lightHex');
    colorEl.value = hex;
    hexEl.value = hex;
  }

  function paintSwatches(rc) {
    var accents = opts.palette === 'gruvbox-material-light' ? D.GM_LIGHT_ACCENT : D.GM_ACCENT;
    document.querySelectorAll('.swatch').forEach(function (b) {
      var key = b.dataset.accent;
      b.style.background = accents[key] || accents.fg;
      b.classList.toggle('is-on', key === opts.accent);
      b.setAttribute('aria-checked', key === opts.accent ? 'true' : 'false');
    });
  }

  function fileName() {
    if (!source || !source.name) return '';
    return source.name.replace(/\.[^.]+$/, '').replace(/[^\w.\- ]+/g, '_').trim() || 'foto';
  }

  function changed() {
    saveStored();
    syncUI();
    schedule();
  }

  /* --------------------------------------------------------------- entrada */

  function setSourceCanvas(canvas, name) {
    source = { canvas: canvas, name: name || '', w: canvas.width, h: canvas.height };

    var fc = document.createElement('canvas');
    fc.width = source.w;
    fc.height = source.h;
    var fctx = fc.getContext('2d');
    fctx.drawImage(canvas, 0, 0);
    full = { data: fctx.getImageData(0, 0, source.w, source.h).data, w: source.w, h: source.h };

    preview = null;
    $('dims').textContent = source.w + ' × ' + source.h;
    syncUI();
    schedule();
  }

  function loadFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type) && !/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.name)) {
      toast('Formato não suportado');
      return;
    }
    createImageBitmap(file).then(function (bmp) {
      var w = bmp.width;
      var h = bmp.height;
      var scale = Math.min(1, MAX_SOURCE / Math.max(w, h));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      var ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      setSourceCanvas(c, file.name);
    }).catch(function () {
      toast('Não consegui abrir essa imagem');
    });
  }

  /* --------------------------------------------------------------- exemplo */

  function makeSample() {
    var w = 1300, h = 880;
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var ctx = c.getContext('2d');

    var sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#141c2b');
    sky.addColorStop(0.42, '#3b4a5e');
    sky.addColorStop(0.72, '#b98a5d');
    sky.addColorStop(1, '#e6c489');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // sol baixo, quase na linha do horizonte
    var sun = ctx.createRadialGradient(w * 0.7, h * 0.66, 4, w * 0.7, h * 0.66, 240);
    sun.addColorStop(0, 'rgba(255, 246, 214, 1)');
    sun.addColorStop(0.22, 'rgba(255, 228, 168, 0.85)');
    sun.addColorStop(0.6, 'rgba(240, 178, 110, 0.28)');
    sun.addColorStop(1, 'rgba(220, 150, 90, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    // estrelas na parte alta
    ctx.fillStyle = 'rgba(255, 250, 235, 0.75)';
    for (var i = 0; i < 90; i++) {
      var sx = Math.random() * w;
      var sy = Math.random() * h * 0.42;
      var r = Math.random() * 1.4 + 0.3;
      ctx.globalAlpha = 0.25 + Math.random() * 0.6;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, 6.284);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // serras
    var ridges = [
      { base: 0.62, amp: 0.11, color: '#3a4353', seed: 11 },
      { base: 0.71, amp: 0.09, color: '#262d38', seed: 41 },
      { base: 0.80, amp: 0.07, color: '#171c24', seed: 77 },
      { base: 0.90, amp: 0.05, color: '#0d1015', seed: 91 }
    ];
    ridges.forEach(function (rg) {
      ctx.beginPath();
      ctx.moveTo(0, h);
      var steps = 26;
      for (var s = 0; s <= steps; s++) {
        var t = s / steps;
        var x = t * w;
        var n = Math.sin(t * 7.3 + rg.seed) * 0.5 + Math.sin(t * 17.1 + rg.seed * 2) * 0.28 +
                Math.sin(t * 3.1 + rg.seed * 0.7) * 0.22;
        var y = h * rg.base - n * h * rg.amp;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = rg.color;
      ctx.fill();
    });

    // grão
    var img = ctx.getImageData(0, 0, w, h);
    var d = img.data;
    for (var p = 0; p < d.length; p += 4) {
      var n2 = (Math.random() - 0.5) * 13;
      d[p] += n2;
      d[p + 1] += n2;
      d[p + 2] += n2;
    }
    ctx.putImageData(img, 0, 0);

    // vinheta
    var vg = ctx.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, h * 0.95);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);

    return c;
  }

  function loadSample() {
    setSourceCanvas(makeSample(), 'exemplo.png');
  }

  /* --------------------------------------------------------------- render */

  function schedule() {
    if (rafId) return;
    rafId = requestAnimationFrame(function () {
      rafId = 0;
      run();
    });
  }

  function run() {
    if (!source) return;
    if (busy) { again = true; return; }
    busy = true;

    var dims = outDims();
    var wrap = $('canvasWrap').getBoundingClientRect();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var boxW = Math.max(120, wrap.width - 26);
    var boxH = Math.max(120, wrap.height - 26);
    var scale = Math.min(1, (boxW * dpr) / dims.w, (boxH * dpr) / dims.h);

    var src = previewSource(scale);
    var o = Object.assign({}, opts);
    if (o.width) o.width = Math.max(1, Math.round(o.width * src.scale));

    var t0 = performance.now();
    var res;
    try {
      res = D.process({ data: src.data, width: src.w, height: src.h }, o);
    } catch (err) {
      busy = false;
      toast('Erro ao processar: ' + err.message);
      return;
    }
    var ms = performance.now() - t0;

    out.width = res.width;
    out.height = res.height;
    out.style.width = (res.width / dpr) + 'px';
    out.style.height = (res.height / dpr) + 'px';
    outCtx.putImageData(new ImageData(res.data, res.width, res.height), 0, 0);

    orig.width = res.width;
    orig.height = res.height;
    orig.style.width = out.style.width;
    orig.style.height = out.style.height;
    origCtx.imageSmoothingEnabled = true;
    origCtx.imageSmoothingQuality = 'high';
    origCtx.drawImage(source.canvas, 0, 0, res.width, res.height);

    $('dims').textContent = dims.w + ' × ' + dims.h;
    $('timing').textContent = ms < 1 ? '<1 ms' : Math.round(ms) + ' ms';

    busy = false;
    if (again) { again = false; schedule(); }
  }

  /** Buffer de origem na escala exata do palco (cache por tamanho). */
  function previewSource(scale) {
    var pw = Math.max(1, Math.round(source.w * scale));
    var ph = Math.max(1, Math.round(source.h * scale));
    if (preview && preview.w === pw && preview.h === ph) return preview;

    var c = document.createElement('canvas');
    c.width = pw;
    c.height = ph;
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source.canvas, 0, 0, pw, ph);

    preview = { data: ctx.getImageData(0, 0, pw, ph).data, w: pw, h: ph, scale: pw / source.w };
    return preview;
  }

  function outDims() {
    if (!source) return { w: 0, h: 0 };
    if (!opts.width) return { w: source.w, h: source.h };
    return { w: opts.width, h: Math.round(source.h * opts.width / source.w) };
  }

  /* -------------------------------------------------------------- download */

  function download() {
    if (!source || !full) return;
    var btn = $('download');
    btn.disabled = true;
    var label = btn.textContent;
    btn.textContent = 'Gerando…';

    setTimeout(function () {
      try {
        var res = D.process({ data: full.data, width: full.w, height: full.h }, opts);
        var c = document.createElement('canvas');
        c.width = res.width;
        c.height = res.height;
        c.getContext('2d').putImageData(new ImageData(res.data, res.width, res.height), 0, 0);
        c.toBlob(function (blob) {
          if (!blob) { toast('Falha ao gerar o PNG'); return; }
          var a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = (fileName() || 'imagem') + '-dither.png';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
          toast('PNG ' + res.width + ' × ' + res.height + ' salvo');
        }, 'image/png');
      } catch (err) {
        toast('Erro ao gerar o PNG: ' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    }, 30);
  }

  /* ------------------------------------------------------------------ cli */

  function copyCli() {
    var text = $('cli').textContent;
    var done = function () { toast('Comando copiado'); };
    var fail = function () { toast('Não foi possível copiar'); };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }

    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      ok ? done() : fail();
    }
  }

  /* ---------------------------------------------------------------- toast */

  var toastTimer = 0;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2200);
  }

  /* --------------------------------------------------------------- eventos */

  function on(id, type, fn) {
    var el = $(id);
    if (el) el.addEventListener(type, fn);
  }

  document.querySelectorAll('[data-method]').forEach(function (b) {
    b.addEventListener('click', function () {
      opts.method = b.dataset.method;
      changed();
    });
  });

  document.querySelectorAll('[data-variant]').forEach(function (b) {
    b.addEventListener('click', function () {
      opts.variant = b.dataset.variant;
      changed();
    });
  });

  document.querySelectorAll('.swatch').forEach(function (b) {
    b.addEventListener('click', function () {
      opts.accent = b.dataset.accent;
      changed();
    });
  });

  on('palette', 'change', function () {
    opts.palette = this.value;
    changed();
  });

  on('bayerOrder', 'change', function () {
    opts.bayerOrder = parseInt(this.value, 10);
    changed();
  });

  bindRange('cell', 'cell', 1);
  bindRange('angle', 'angle', 0);
  bindRange('pixel', 'pixel', 0);
  bindRange('contrast', 'contrast', 2);
  bindRange('brightness', 'brightness', 2);
  bindRange('gamma', 'gamma', 2);

  function bindRange(id, key, digits) {
    var el = $(id);
    if (!el) return;
    el.addEventListener('input', function () {
      opts[key] = parseFloat(el.value);
      var label = $(id + 'Out');
      if (label) label.textContent = fmt(opts[key], digits);
      saveStored();
      $('cli').textContent = D.cliCommand(opts, fileName() || 'foto.png', 'saida.png');
      schedule();
    });
  }

  on('width', 'input', function () {
    var v = parseInt(this.value, 10);
    opts.width = isFinite(v) && v > 0 ? v : 0;
    saveStored();
    $('cli').textContent = D.cliCommand(opts, fileName() || 'foto.png', 'saida.png');
    schedule();
  });

  on('invert', 'change', function () {
    opts.invert = this.checked;
    changed();
  });

  ['dark', 'light'].forEach(function (kind) {
    var colorEl = $(kind + 'Color');
    var hexEl = $(kind + 'Hex');

    colorEl.addEventListener('input', function () {
      setCustom(kind, colorEl.value);
    });

    hexEl.addEventListener('input', function () {
      var v = hexEl.value.trim();
      if (/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) {
        var hex = D.rgbToHex(D.hexToRgb(v));
        setCustom(kind, hex);
        hexEl.value = hex;
      }
    });

    hexEl.addEventListener('blur', function () {
      var rc = D.resolveColors(opts);
      hexEl.value = (kind === 'dark' ? opts.dark : opts.light) || rc[kind];
    });
  });

  function setCustom(kind, hex) {
    opts[kind] = hex;
    syncUI();
    saveStored();
    schedule();
  }

  on('colorsReset', 'click', function () {
    opts.dark = null;
    opts.light = null;
    changed();
  });

  on('reset', 'click', function () {
    opts = Object.assign({}, D.DEFAULTS);
    changed();
    toast('Padrões restaurados');
  });

  // comparar
  var stage = $('stage');
  var cmp = $('compare');
  ['pointerdown', 'pointerenter'].forEach(function (t) {
    cmp.addEventListener(t, function (e) {
      if (e.type === 'pointerenter' && e.buttons !== 1) return;
      stage.classList.add('comparing');
    });
  });
  ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach(function (t) {
    cmp.addEventListener(t, function () { stage.classList.remove('comparing'); });
  });
  window.addEventListener('pointerup', function () { stage.classList.remove('comparing'); });
  cmp.addEventListener('keydown', function (e) {
    if (e.key === ' ' || e.key === 'Enter') stage.classList.add('comparing');
  });
  cmp.addEventListener('keyup', function () { stage.classList.remove('comparing'); });

  // o preview acompanha o tamanho do palco
  var resizeTimer = 0;
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { preview = null; schedule(); }, 120);
    }).observe($('canvasWrap'));
  } else {
    window.addEventListener('resize', function () { preview = null; schedule(); });
  }

  // o link do topo abre a seção "sobre"
  var aboutLink = document.querySelector('a[href="#sobre"]');
  if (aboutLink) {
    aboutLink.addEventListener('click', function () { $('sobre').open = true; });
  }

  // arquivo
  on('pick', 'click', function () { $('file').click(); });
  on('sample', 'click', loadSample);
  on('file', 'change', function () {
    if (this.files && this.files[0]) loadFile(this.files[0]);
    this.value = '';
  });
  on('download', 'click', download);
  on('copyCli', 'click', copyCli);

  // arrastar e soltar
  var dragDepth = 0;
  ['dragenter', 'dragover'].forEach(function (t) {
    window.addEventListener(t, function (e) {
      if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') === -1) return;
      e.preventDefault();
      if (t === 'dragenter') dragDepth++;
      $('dropzone').hidden = false;
    });
  });
  ['dragleave', 'drop'].forEach(function (t) {
    window.addEventListener(t, function (e) {
      if (t === 'dragleave') { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth > 0) return; }
      e.preventDefault();
      dragDepth = 0;
      $('dropzone').hidden = true;
      if (t === 'drop' && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        loadFile(e.dataTransfer.files[0]);
      }
    });
  });

  // colar do clipboard
  window.addEventListener('paste', function (e) {
    var items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (var i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image/') === 0) {
        var f = items[i].getAsFile();
        if (f) { loadFile(f); e.preventDefault(); }
        return;
      }
    }
  });

  // atalhos
  window.addEventListener('keydown', function (e) {
    if (e.target.matches('input, select, textarea')) return;
    if (e.key === 'd' || e.key === 'D') download();
    if (e.key === 'e' || e.key === 'E') loadSample();
  });

  // redimensionar a janela: o preview acompanha pelo CSS, nada a fazer
  /* ---------------------------------------------------------------- start */

  syncUI();
  loadSample();
})();
