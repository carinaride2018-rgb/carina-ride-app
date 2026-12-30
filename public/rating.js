/*
 * Google rating box (number, five yellow stars, review count) for a limo
 * company's own website. Loaded by widget.js and chat.js. Shows at the bottom
 * left, or inside an element with data-limorelay="reviews" if the page has one.
 */
(function () {
  'use strict';
  if (window.__lrRating) return;
  window.__lrRating = true;
  var me = document.currentScript;
  if (!me || !window.fetch) return;
  var slug = me.getAttribute('data-company') || '';
  if (!slug) return;
  var base = new URL(me.src, location.href).origin;
  fetch(base + '/rating/' + encodeURIComponent(slug) + '.json').then(function (r) { return r.json(); }).then(function (r) {
    if (!r || r.rating == null) return;
    var css2 = '.lrw-rate{display:inline-flex;align-items:center;gap:12px;padding:12px 18px;background:#fff;color:#202124;border:1px solid #dadce0;border-radius:14px;text-decoration:none;font:400 15px/1.2 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.18)}' +
      '.lrw-rate.lrw-fixed{position:fixed;left:18px;bottom:18px;z-index:2147482990}' +
      '.lrw-g{flex:none;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;font:700 24px/1 Arial,sans-serif;color:#fff;background:conic-gradient(#ea4335 0 25%,#fbbc05 0 50%,#34a853 0 75%,#4285f4 0)}' +
      '.lrw-rt{display:flex;align-items:center;gap:8px}.lrw-n{font-size:30px;font-weight:700;line-height:1}' +
      '.lrw-st{position:relative;display:inline-block;font-size:26px;line-height:1;letter-spacing:2px;white-space:nowrap}.lrw-off{color:#dadce0}.lrw-on{position:absolute;left:0;top:0;overflow:hidden;color:#fbbc04}' +
      '.lrw-c{font-size:14px;color:#3c4043}' +
      '@media(max-width:600px){.lrw-rate.lrw-fixed{left:10px;bottom:12px;padding:8px 12px;gap:8px}.lrw-fixed .lrw-g{width:30px;height:30px;font-size:18px}.lrw-fixed .lrw-n{font-size:22px}.lrw-fixed .lrw-st{font-size:18px;letter-spacing:1px}.lrw-fixed .lrw-c{font-size:12px}}';
    var st2 = document.createElement('style'); st2.textContent = css2; document.head.appendChild(st2);
    var n = Number(r.rating).toFixed(1), pct = Math.max(0, Math.min(100, r.rating / 5 * 100));
    var box = document.createElement(r.url ? 'a' : 'div');
    box.className = 'lrw-rate';
    if (r.url) { box.href = r.url; box.target = '_blank'; box.rel = 'noopener'; }
    box.innerHTML = '<span class="lrw-g" aria-hidden="true">G</span><span><span class="lrw-rt"><span class="lrw-n">' + n + '</span><span class="lrw-st" role="img" aria-label="' + n + ' out of 5 stars"><span class="lrw-off">\u2605\u2605\u2605\u2605\u2605</span><span class="lrw-on" style="width:' + pct + '%">\u2605\u2605\u2605\u2605\u2605</span></span></span><span class="lrw-c">' + Number(r.count || 0).toLocaleString() + ' Google reviews</span></span>';
    var spot2 = document.querySelector('[data-limorelay="reviews"]');
    if (spot2) spot2.appendChild(box); else { box.className += ' lrw-fixed'; document.body.appendChild(box); }
  }).catch(function () {});
})();
