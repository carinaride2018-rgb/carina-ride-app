/*
 * LimoRelay website widget: a "Book a ride" button and a message form on a
 * limo company's own website. On the company's site, add before </body>:
 *   <script src="https://limorelay.com/widget.js" data-company="<company slug>" async></script>
 * Optional: data-text="Book now", data-color="#000000", data-message="off", data-reviews="off".
 * The company's Google rating shows at the bottom left, or inside an element
 * with data-limorelay="reviews" if the page has one.
 * To show the booking form inside the page instead of a button, also add
 *   <div id="limorelay-booking"></div>  where the form should go.
 */
(function () {
  'use strict';
  if (window.__lrWidget) return;
  window.__lrWidget = true;
  var me = document.currentScript;
  if (!me) return;
  var slug = me.getAttribute('data-company') || '';
  if (!slug) return;
  var base = new URL(me.src, location.href).origin;
  var color = me.getAttribute('data-color') || '#111111';
  var label = me.getAttribute('data-text') || 'Book a ride';
  var withMsg = me.getAttribute('data-message') !== 'off';
  // Pass along where the visitor came from, so the company's Reports can show it.
  var from = (function () {
    var q = new URLSearchParams(location.search), out = new URLSearchParams();
    ['utm_source', 'utm_medium', 'utm_campaign', 'gclid', 'gbraid', 'wbraid', 'fbclid'].forEach(function (k) { if (q.get(k)) out.set('lr_' + k, q.get(k).slice(0, 100)); });
    var ref = ''; try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { ref = ''; }
    if (ref && ref !== location.hostname) out.set('lr_ref', ref);
    out.set('lr_site', location.hostname);
    return out.toString();
  })();
  var src = function (what) { return base + '/embed?' + from + '#' + what + '.' + encodeURIComponent(slug); };

  var css = '.lrw-btn{position:fixed;right:18px;bottom:18px;z-index:2147482990;padding:13px 20px;border:0;border-radius:999px;background:' + color + ';color:#fff;font:600 15px/1 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;cursor:pointer;box-shadow:0 8px 22px rgba(0,0,0,.28)}' +
    '.lrw-ov{position:fixed;inset:0;z-index:2147482999;background:rgba(0,0,0,.5);display:none;align-items:center;justify-content:center;padding:12px}' +
    '.lrw-ov.on{display:flex}' +
    '.lrw-box{position:relative;width:720px;max-width:100%;height:92vh;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 18px 50px rgba(0,0,0,.35);display:flex;flex-direction:column}' +
    '.lrw-tabs{display:flex;gap:6px;padding:10px 48px 10px 12px;border-bottom:1px solid #e3e3e3;font:600 14px system-ui,-apple-system,"Segoe UI",Arial,sans-serif}' +
    '.lrw-tabs button{border:1px solid #d5d5d5;background:#fff;color:#222;border-radius:999px;padding:7px 14px;cursor:pointer;font:inherit}' +
    '.lrw-tabs button[aria-pressed="true"]{background:' + color + ';border-color:' + color + ';color:#fff}' +
    '.lrw-x{position:absolute;right:8px;top:6px;border:0;background:none;font-size:28px;line-height:1;cursor:pointer;color:#333;padding:4px 10px}' +
    '.lrw-box iframe{flex:1;width:100%;border:0}' +
    '.lrw-inline{width:100%;border:0;min-height:640px}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  // Inline form where the site put <div id="limorelay-booking">.
  var spot = document.getElementById('limorelay-booking');
  if (spot) {
    var fr = document.createElement('iframe');
    fr.className = 'lrw-inline'; fr.src = src('book'); fr.title = 'Book a ride'; fr.setAttribute('loading', 'lazy');
    spot.appendChild(fr);
    window.addEventListener('message', function (e) {
      if (e.origin !== base || !e.data || e.data.lrHeight == null || e.source !== fr.contentWindow) return;
      fr.style.height = Math.max(480, Math.min(4000, Number(e.data.lrHeight) || 0) + 20) + 'px';
    });
    if (!withMsg) return;
  }

  var ov = document.createElement('div'); ov.className = 'lrw-ov';
  ov.innerHTML = '<div class="lrw-box" role="dialog" aria-modal="true" aria-label="' + label.replace(/"/g, '') + '"><div class="lrw-tabs"><button type="button" data-w="book" aria-pressed="true">Book a ride</button>' +
    (withMsg ? '<button type="button" data-w="message" aria-pressed="false">Send us a message</button>' : '') +
    '</div><button type="button" class="lrw-x" aria-label="Close">&times;</button><iframe title="Booking"></iframe></div>';
  document.body.appendChild(ov);
  var frame = ov.querySelector('iframe');
  function show(what) {
    var want = src(what);
    if (frame.getAttribute('src') !== want) frame.setAttribute('src', want);
    Array.prototype.forEach.call(ov.querySelectorAll('[data-w]'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-w') === what ? 'true' : 'false'); });
    ov.classList.add('on');
  }
  Array.prototype.forEach.call(ov.querySelectorAll('[data-w]'), function (b) { b.onclick = function () { show(b.getAttribute('data-w')); }; });
  ov.querySelector('.lrw-x').onclick = function () { ov.classList.remove('on'); };
  ov.addEventListener('mousedown', function (e) { if (e.target === ov) ov.classList.remove('on'); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') ov.classList.remove('on'); });
  if (spot && !withMsg) return;
  var btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'lrw-btn'; btn.textContent = spot ? 'Send us a message' : label;
  btn.onclick = function () { show(spot ? 'message' : 'book'); };
  document.body.appendChild(btn);
  // Google rating: number, five yellow stars and review count.
  if (me.getAttribute('data-reviews') !== 'off' && window.fetch) {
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
  }

  // Links on the site with data-limorelay="book" or "message" open the widget too.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('[data-limorelay]');
    if (!a || a.getAttribute('data-limorelay') === 'reviews') return;
    e.preventDefault(); show(a.getAttribute('data-limorelay') === 'message' ? 'message' : 'book');
  });
})();
