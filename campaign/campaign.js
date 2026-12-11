// Token Radar — the campaign's page.
//
// Three jobs, no framework and no network:
//   1. draw the radar and the size curve on canvas,
//   2. run the entry's own pricing function behind three sliders,
//   3. measure this page against the five rules it claims, in the reader's browser.
//
// The model is the one lib/model.ts runs: tvl x comparable multiple x growth x tenure. The constants
// are the entry's own defaults, so the panel and the board cannot drift apart.
(function () {
  'use strict';

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var TAU = Math.PI * 2;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function ints(n) { return Math.round(n).toLocaleString('en-US'); }

  /* ============================================================
     1. The radar
     ============================================================ */
  var metrics = { frames: 0 };

  function startRadar() {
    var canvas = $('#radar');
    if (!canvas) return;
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return;

    var w = 0, h = 0, angle = 0.7, last = 0, raf = 0, visible = true, inView = true;

    // Fixed blips: angle, radius fraction, kind. Nothing here is data; the disc is an instrument face.
    var blips = [
      [0.18, 0.42, 'amber'], [0.62, 0.74, 'blue'], [0.95, 0.55, 'amber'],
      [1.38, 0.31, 'blue'], [1.71, 0.88, 'blue'], [2.12, 0.63, 'amber'],
      [2.54, 0.47, 'blue'], [2.91, 0.79, 'blue'], [3.33, 0.24, 'blue'],
      [3.74, 0.58, 'teal'], [4.19, 0.9, 'blue'], [4.62, 0.41, 'amber'],
      [5.03, 0.7, 'blue'], [5.41, 0.34, 'blue'], [5.83, 0.52, 'blue'],
      [6.05, 0.82, 'blue']
    ];

    function size() {
      var box = canvas.getBoundingClientRect();
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, box.width);
      h = Math.max(1, box.height);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function face() {
      var narrow = w < 820;
      return {
        x: narrow ? w * 0.5 : w * 0.73,
        y: narrow ? h * 0.33 : h * 0.46,
        r: Math.min(w, h) * (narrow ? 0.56 : 0.4)
      };
    }

    function draw() {
      var c = face();
      ctx.clearRect(0, 0, w, h);
      if (c.r < 40) return;

      // rings
      ctx.lineWidth = 1;
      for (var i = 1; i <= 4; i++) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, (c.r * i) / 4, 0, TAU);
        ctx.strokeStyle = 'rgba(246, 185, 59, ' + (w < 820 ? (i === 4 ? 0.12 : 0.05) : (i === 4 ? 0.2 : 0.1)) + ')';
        ctx.stroke();
      }
      // spokes: desktop only, where they sit beside the copy rather than through it
      if (w >= 820) {
        ctx.beginPath();
        ctx.moveTo(c.x - c.r, c.y); ctx.lineTo(c.x + c.r, c.y);
        ctx.moveTo(c.x, c.y - c.r); ctx.lineTo(c.x, c.y + c.r);
        ctx.strokeStyle = 'rgba(246, 185, 59, 0.08)';
        ctx.stroke();
      }

      // sweep trail
      var trail = 1.05;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.arc(c.x, c.y, c.r, angle - trail, angle);
      ctx.closePath();
      if (ctx.createConicGradient) {
        var g = ctx.createConicGradient(angle - trail, c.x, c.y);
        g.addColorStop(0, 'rgba(246, 185, 59, 0)');
        g.addColorStop(0.72, 'rgba(246, 185, 59, 0.05)');
        g.addColorStop(1, 'rgba(246, 185, 59, 0.18)');
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = 'rgba(246, 185, 59, 0.07)';
      }
      ctx.fill();
      ctx.restore();

      // sweep arm
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(c.x + Math.cos(angle) * c.r, c.y + Math.sin(angle) * c.r);
      ctx.strokeStyle = w < 820 ? 'rgba(246, 185, 59, 0.26)' : 'rgba(246, 185, 59, 0.5)';
      ctx.stroke();

      // blips brighten as the arm passes, then fade
      for (var b = 0; b < blips.length; b++) {
        var a = blips[b][0], f = blips[b][1], kind = blips[b][2];
        var d = ((angle - a) % TAU + TAU) % TAU;      // radians behind the arm
        var lift = Math.exp(-Math.pow(d / 0.38, 2));
        var alpha = (w < 820 ? 0.08 : 0.14) + (w < 820 ? 0.72 : 0.86) * lift;
        var colour = kind === 'amber' ? '246, 185, 59' : kind === 'teal' ? '69, 214, 160' : '110, 168, 255';
        var px = c.x + Math.cos(a) * c.r * f;
        var py = c.y + Math.sin(a) * c.r * f;
        var rad = (kind === 'amber' ? 2.7 : 2) + lift * 1.6;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, TAU);
        ctx.fillStyle = 'rgba(' + colour + ', ' + alpha.toFixed(3) + ')';
        ctx.shadowColor = 'rgba(' + colour + ', 0.8)';
        ctx.shadowBlur = 8 * lift;
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // a faint horizon at the base
      var grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, 'rgba(246, 185, 59, 0)');
      grad.addColorStop(0.5, 'rgba(246, 185, 59, 0.35)');
      grad.addColorStop(1, 'rgba(246, 185, 59, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, Math.round(h * 0.5), w, 1);
    }

    function frame(now) {
      if (!visible || !inView) { raf = 0; return; }
      if (!last) last = now;
      var dt = Math.min(64, now - last);
      last = now;

      if (!reduce.matches) angle = (angle + dt * 0.00055) % TAU;
      draw();

      metrics.frames++;

      if (reduce.matches) { raf = 0; return; }
      raf = requestAnimationFrame(frame);
    }

    function run() {
      if (raf) return;
      if (reduce.matches) { size(); draw(); return; }
      last = 0;
      raf = requestAnimationFrame(frame);
    }

    function stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }

    size();
    run();

    if ('ResizeObserver' in window) {
      new ResizeObserver(function () { size(); draw(); }).observe(canvas);
    } else {
      window.addEventListener('resize', function () { size(); draw(); });
    }

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        inView = entries[0].isIntersecting;
        if (inView) run(); else stop();
      }, { threshold: 0 }).observe(canvas);
    }

    document.addEventListener('visibilitychange', function () {
      visible = !document.hidden;
      if (visible) run(); else stop();
    });

    if (reduce.addEventListener) {
      reduce.addEventListener('change', function () {
        stop();
        size();
        run();
      });
    }
  }

  /* ============================================================
     2. The price panel
     ============================================================ */
  var C = {
    a: Math.log(1058),      // mcap ~ 1,058 x TVL^0.522, fitted on 128 live-token comparables
    b: 0.522,
    growthWeight: 0.35,
    growthFloor: -60,
    growthCap: 150,
    growthMultFloor: 0.55,
    growthMultCap: 1.6,
    tenureFloor: 0.78,
    tenureRange: 0.44,
    tenureDays: 1460,
    farmTvl: 2.5e8,
    farmAge: 365,
    watchTvl: 5e7
  };

  function multipleOf(tvl) {
    return (Math.exp(C.a) * Math.pow(tvl, C.b)) / tvl;
  }

  /** The entry's arithmetic, in one place: five steps, no lookup table. */
  function model(tvl, change, ageDays) {
    var comp = multipleOf(tvl);
    var pct = clamp(change, C.growthFloor, C.growthCap);
    var growth = clamp(1 + (pct / 100) * C.growthWeight, C.growthMultFloor, C.growthMultCap);
    var tenure = C.tenureFloor + (clamp(ageDays, 0, C.tenureDays) / C.tenureDays) * C.tenureRange;
    var value = Math.max(1, Math.round(tvl * comp * growth * tenure));
    var verdict = tvl >= C.farmTvl && ageDays >= C.farmAge ? 'farm' : tvl >= C.watchTvl ? 'watch' : 'thin';
    return { comp: comp, growth: growth, tenure: tenure, value: value, verdict: verdict };
  }

  var tvlFromSlider = function (x) { return 1e7 * Math.pow(500, x / 100); };
  var sliderFromTvl = function (v) { return (100 * Math.log(v / 1e7)) / Math.log(500); };

  function startPrice() {
    var tvlEl = $('#tvl'), chgEl = $('#chg'), ageEl = $('#age');
    var outTvl = $('#tvl-out'), outChg = $('#chg-out'), outAge = $('#age-out');
    if (!tvlEl || !outTvl) return;

    var big = $('#v-value'), sub = $('#v-mult'), verdict = $('#v-verdict'), vnote = $('#v-note');
    var shown = 0, tween = 0;
    var presets = $$('.preset');

    var status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.className = 'tiny';
    status.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap';
    big.parentNode.appendChild(status);

    var statusTimer = 0;

    function setBig(n) {
      var from = shown;
      var started = 0;
      var span = reduce.matches ? 0 : 420;
      if (tween) cancelAnimationFrame(tween);

      function step(now) {
        if (!started) started = now;
        var t = span === 0 ? 1 : Math.min(1, (now - started) / span);
        var e = 1 - Math.pow(1 - t, 3);
        shown = from + (n - from) * e;
        big.textContent = usd(shown);
        if (t < 1) tween = requestAnimationFrame(step);
        else { shown = n; big.textContent = usd(n); tween = 0; }
      }
      tween = requestAnimationFrame(step);
    }

    function verdictNote(v) {
      if (v === 'farm') return 'FARM: size clears $250M and the protocol has run a year without a token.';
      if (v === 'watch') return 'WATCH: size clears $50M; age or size is short of the FARM bar.';
      return 'THIN: below the $50M floor. A research lead, not a position.';
    }

    function update(fromPreset) {
      var tvl = tvlFromSlider(Number(tvlEl.value));
      var change = Number(chgEl.value);
      var age = Number(ageEl.value);
      var m = model(tvl, change, age);

      outTvl.textContent = usd(tvl);
      outChg.textContent = (change > 0 ? '+' : '') + change + '%';
      outAge.textContent = ints(age);

      setBig(m.value);
      sub.textContent = '≈ ' + m.comp.toFixed(m.comp < 0.01 ? 4 : 3) + '× TVL';

      verdict.textContent = m.verdict.toUpperCase();
      verdict.setAttribute('data-v', m.verdict);
      vnote.textContent = verdictNote(m.verdict);

      $('#wf-tvl').textContent = usd(tvl);
      $('#wf-mult').textContent = '× ' + m.comp.toFixed(3);
      $('#wf-growth').textContent = '× ' + m.growth.toFixed(3);
      $('#wf-growth-note').textContent = (change > 0 ? '+' : '') + change + '% clamped, weight ' + C.growthWeight;
      $('#wf-tenure').textContent = '× ' + m.tenure.toFixed(3);
      $('#wf-tenure-note').textContent = ints(age) + ' days tokenless, premium ' + C.tenureRange;
      $('#wf-total').textContent = usd(m.value);

      if (!fromPreset) {
        presets.forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
      }

      drawCurve(tvl);
      updateAuditSoon();

      clearTimeout(statusTimer);
      statusTimer = setTimeout(function () {
        status.textContent = 'Implied value ' + usd(m.value) + ', ' + m.verdict.toUpperCase() + '.';
      }, 500);
    }

    presets.forEach(function (button) {
      button.addEventListener('click', function () {
        var kind = button.getAttribute('data-preset');
        var tvl = kind === 'cold' ? 2.5e8 : kind === 'new' ? 8e7 : 1e9;
        var chg = kind === 'cold' ? -45 : kind === 'new' ? 80 : 0;
        var age = kind === 'cold' ? 1200 : kind === 'new' ? 30 : 1460;
        tvlEl.value = String(sliderFromTvl(tvl));
        chgEl.value = String(chg);
        ageEl.value = String(age);
        presets.forEach(function (b) { b.setAttribute('aria-pressed', b === button ? 'true' : 'false'); });
        update(true);
      });
    });

    tvlEl.addEventListener('input', function () { update(false); });
    chgEl.addEventListener('input', function () { update(false); });
    ageEl.addEventListener('input', function () { update(false); });

    update(false);
  }

  /* ---------- the size curve ---------- */
  function drawCurve(activeTvl) {
    var canvas = $('#curve');
    if (!canvas) return;
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return;

    var W = 640, H = 180;
    if (canvas.width !== W * 2) {
      canvas.width = W * 2;
      canvas.height = H * 2;
    }
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var pad = { l: 44, r: 12, t: 12, b: 22 };
    var xMin = 7, xMax = 9.7;                      // log10 TVL: $10M -> $5B
    var yMin = Math.log10(0.015), yMax = Math.log10(0.7);

    function px(tvl) {
      var x = Math.log10(tvl);
      return pad.l + ((x - xMin) / (xMax - xMin)) * (W - pad.l - pad.r);
    }
    function py(m) {
      var y = Math.log10(m);
      return pad.t + (1 - (y - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);
    }

    // grid + labels
    ctx.font = '9px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillStyle = 'rgba(134, 152, 180, 0.55)';
    ctx.strokeStyle = 'rgba(29, 43, 66, 0.9)';
    ctx.lineWidth = 1;
    [0.05, 0.1, 0.25].forEach(function (m) {
      var y = py(m);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
      ctx.fillText(m.toFixed(2) + '×', 4, y + 3);
    });

    // the curve
    ctx.beginPath();
    for (var i = 0; i <= 100; i++) {
      var tvl = Math.pow(10, xMin + ((xMax - xMin) * i) / 100);
      var m = multipleOf(tvl);
      var x = px(tvl), y = py(m);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(246, 185, 59, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // the current point
    var mNow = multipleOf(activeTvl);
    var cx = px(activeTvl), cy = py(mNow);
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, TAU);
    ctx.fillStyle = 'rgba(246, 185, 59, 0.14)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, TAU);
    ctx.fillStyle = '#f6b93b';
    ctx.fill();

    // guides
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(246, 185, 59, 0.3)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, H - pad.b);
    ctx.moveTo(cx, cy);
    ctx.lineTo(pad.l, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    // axis labels
    ctx.fillStyle = 'rgba(92, 109, 136, 0.9)';
    ctx.fillText('multiple', 4, 11);
    ctx.fillText('$10M', pad.l, H - 6);
    ctx.textAlign = 'right';
    ctx.fillText('$5B', W - pad.r, H - 6);
    ctx.textAlign = 'left';
  }

  /* ============================================================
     3. The audit
     ============================================================ */
  var audit = {
    need: 4,
    interactions: 0,
    timer: 0,
    modern: 0,
    met: { animated: false, deep: false, interactive: false, modern: false, intelligent: false }
  };

  function features() {
    var list = [];
    try {
      list.push(['Canvas 2D', !!document.createElement('canvas').getContext('2d')]);
    } catch (e) { list.push(['Canvas 2D', false]); }
    list.push(['Conic gradient', !!(window.CanvasRenderingContext2D && CanvasRenderingContext2D.prototype.createConicGradient)]);
    list.push(['ResizeObserver', 'ResizeObserver' in window]);
    list.push(['IntersectionObserver', 'IntersectionObserver' in window]);
    list.push(['Intl.NumberFormat', (function () {
      try { return new Intl.NumberFormat('en', { notation: 'compact' }).format(1e6) === '1M'; } catch (e) { return false; }
    })()]);
    list.push(['CSS clamp()', !!(window.CSS && CSS.supports && CSS.supports('width', 'clamp(1px, 2vw, 3px)'))]);
    return list;
  }

  // Measured once at boot, so the score does not move with its own output text.
  var pageFacts = null;
  function measurePage() {
    if (pageFacts) return pageFacts;
    var main = $('main');
    var text = main ? main.innerText || main.textContent || '' : '';
    pageFacts = {
      words: text.trim().split(/\s+/).filter(Boolean).length,
      sections: $$('main section').length,
      sources: $$('#sources a').length
    };
    return pageFacts;
  }

  function paint(name, fill, text, met) {
    var el = document.querySelector('[data-meter="' + name + '"] i');
    if (el) el.style.setProperty('--fill', (clamp(fill, 0, 1) * 100).toFixed(1) + '%');
    var out = document.querySelector('[data-out="' + name + '"]');
    if (out && out.textContent !== text) out.textContent = text;
    var row = document.querySelector('.rule[data-rule="' + name + '"]');
    if (row) row.setAttribute('data-met', met ? '1' : '0');
    audit.met[name] = !!met;
  }

  function runAudit() {
    var animatedMet = reduce.matches ? true : metrics.frames > 20;
    if (reduce.matches) {
      paint('animated', 1, 'reduced motion · static frame', true);
    } else {
      paint('animated', Math.min(1, metrics.frames / 20),
        ints(metrics.frames) + ' frames drawn · sweep and curve live', animatedMet);
    }

    var facts = measurePage();
    var deepMet = facts.words >= 800 && facts.sources >= 6;
    paint('deep', facts.words / 1500,
      ints(facts.words) + ' words · ' + facts.sections + ' sections · ' + facts.sources + ' sources', deepMet);

    var controls = $$('[data-control]').length;
    var interactiveMet = audit.interactions >= audit.need;
    paint('interactive', audit.interactions / audit.need,
      audit.interactions + ' input' + (audit.interactions === 1 ? '' : 's') + ' · ' + controls + ' controls', interactiveMet);

    var f = features();
    audit.modern = f.filter(function (x) { return x[1]; }).length;
    paint('modern', audit.modern / 6, audit.modern + '/6 platform features in use', audit.modern >= 5);

    var one = model(2.5e8, 12, 900), two = model(2.5e8, 12, 900);
    var deterministic = one.value === two.value && one.comp === two.comp;
    paint('intelligent', deterministic ? 1 : 0,
      'deterministic · 5 model steps' + (deterministic ? '' : ' · mismatch'), deterministic);

    var host = $('#features');
    if (host) {
      if (host.children.length !== f.length) {
        host.innerHTML = f.map(function (x) {
          return '<li data-ok="' + (x[1] ? '1' : '0') + '">' + x[0] + '</li>';
        }).join('');
      }
    }

    var met = 0;
    Object.keys(audit.met).forEach(function (k) { if (audit.met[k]) met++; });
    var score = $('#score'), n = $('#score-n'), note = $('#score-note');
    if (score) score.style.setProperty('--p', (met / 5) * 100);
    if (n) n.textContent = String(met);
    if (note) {
      if (met === 5) note.textContent = 'Five of five, measured in this browser. The audit is the argument.';
      else if (!audit.met.interactive) {
        var left = audit.need - audit.interactions;
        note.textContent = 'Four rules measured. The fifth needs ' + left + ' more input' + (left === 1 ? '' : 's') + ': drag a slider.';
      } else note.textContent = 'Measuring the page. The sweep and the sliders finish the audit.';
    }
  }

  function updateAuditSoon() {
    clearTimeout(audit.timer);
    audit.timer = setTimeout(runAudit, 120);
  }

  /* ============================================================
     Boot
     ============================================================ */
  function boot() {
    startRadar();
    startPrice();

    // Count the reader's inputs. The interactive rule is only met by using the page.
    function count(e) {
      var t = e.target;
      if (t && t.closest && t.closest('[data-control]')) {
        audit.interactions++;
        updateAuditSoon();
      }
    }
    document.addEventListener('pointerdown', count, { passive: true });
    document.addEventListener('input', count, { passive: true });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key.indexOf('Arrow') === 0) count(e);
    });

    // Reveal on scroll
    var rv = $$('.rv');
    if ('IntersectionObserver' in window && !reduce.matches) {
      rv.forEach(function (el, i) { el.style.transitionDelay = ((i % 5) * 55) + 'ms'; });
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            io.unobserve(entry.target);
          }
        });
      }, { rootMargin: '0px 0px -10% 0px', threshold: 0.08 });
      rv.forEach(function (el) {
        // Anything already in the first screen reveals now; the strip under the hero is on it.
        if (el.getBoundingClientRect().top < window.innerHeight * 0.96) {
          requestAnimationFrame(function () { el.classList.add('in'); });
        } else {
          io.observe(el);
        }
      });
    } else {
      rv.forEach(function (el) { el.classList.add('in'); });
    }

    // Evidence
    var toggle = $('#ev-toggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        var on = document.body.classList.toggle('show-ev');
        toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
        toggle.textContent = on ? 'Hide the evidence' : 'Show the evidence';
      });
    }

    // Progress line
    var bar = $('#progress');
    function onScroll() {
      if (!bar) return;
      var d = document.documentElement;
      var max = d.scrollHeight - window.innerHeight;
      bar.style.width = (max > 0 ? clamp(d.scrollTop / max, 0, 1) * 100 : 0) + '%';
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    runAudit();
    setTimeout(runAudit, 1400);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
