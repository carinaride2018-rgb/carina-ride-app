/*
 * Livery web app: customer booking, driver app, dispatch board, owner admin.
 * Plain JavaScript, no build step. Talks to the server at /api/<method>, or,
 * when window.LIMO_DEMO is set, runs core.js in the browser with
 * localStorage so the whole thing works as a self-contained demo.
 */
(function () {
  'use strict';

  const PLATFORM = 'LimoRelay';
  const DEFAULT_TITLE = document.title;
  // Customer pages show the company's name in the browser tab, not LimoRelay.
  const brandTitle = (co, what) => { if (co && co.name) document.title = `${what} | ${co.name}`; };
  // Welcome videos for business travellers, shown in the Business box of a company's booking page.
  const BIZ_VIDEOS = { 'carina-ride': 'media/business/carina-ride' };
  // The demo build inlines the logo files; the live site loads them from icons/.
  const LOGO = window.LIMO_LOGOS || { light: 'icons/logo-light.svg', dark: 'icons/logo-dark.svg' };
  const DEMO = !!window.LIMO_DEMO;
  // Where this visitor came from, kept for the visit: the ad click words in the
  // address (utm_*, gclid, fbclid) and the website that sent them. The widget
  // passes its website's words as lr_* in the frame address.
  // A friend's invite link (?ref=CODE): kept on this device until the rider joins.
  const refStore = {
    get() { try { const x = JSON.parse(localStorage.getItem('lr-ref') || 'null'); return x && Date.now() - x.at < 60 * 864e5 ? x.code : ''; } catch (e) { return ''; } },
    clear() { try { localStorage.removeItem('lr-ref'); } catch (e) { /* storage blocked */ } },
  };
  try { const rc = new URLSearchParams(location.search).get('ref'); if (rc && /^[A-Za-z0-9]{4,12}$/.test(rc)) localStorage.setItem('lr-ref', JSON.stringify({ code: rc.toUpperCase(), at: Date.now() })); } catch (e) { /* storage blocked */ }
  function visitSrc() {
    try {
      const q = new URLSearchParams(location.search), fromPage = q.get('lr_site') || '';
      const old = tabStore.get('lr-src'); if (old && !fromPage) return JSON.parse(old);
      const embed = document.documentElement.dataset.embed === '1' || location.pathname === '/embed';
      const host = (u) => { try { const h = new URL(u).hostname; return h && h !== location.hostname ? h : ''; } catch (e) { return ''; } };
      const pick = (k) => q.get('lr_' + k) || q.get(k) || '';
      const src = { utm: pick('utm_source'), medium: pick('utm_medium'), campaign: pick('utm_campaign'), gclid: !!(pick('gclid') || pick('gbraid') || pick('wbraid')), fbclid: !!pick('fbclid'),
        ref: embed || fromPage ? (q.get('lr_ref') || '') : host(document.referrer), site: embed ? (fromPage || host(document.referrer)) : fromPage, page: q.get('lr_page') || '', widget: embed };
      tabStore.set('lr-src', JSON.stringify(src));
      return src;
    } catch (e) { return null; }
  }
  // Inside another website's frame (the booking widget, served at /embed).
  const EMBED = document.documentElement.dataset.embed === '1' || location.pathname === '/embed';
  if (EMBED) {
    document.documentElement.classList.add('embed');
    // Tell the website how tall the page is, so an inline frame can fit it.
    const tell = () => { const a = document.getElementById('app'); const h = a ? Math.ceil(a.getBoundingClientRect().height) : document.body.scrollHeight; try { parent.postMessage({ lrHeight: h }, '*'); } catch (e) { /* no parent */ } };
    if (window.ResizeObserver) { const ro = new ResizeObserver(tell); ro.observe(document.body); const a = document.getElementById('app'); if (a) ro.observe(a); } setInterval(tell, 1500);
  }
  // Card pages (Stripe) can't open inside a frame: in the widget they open in a new tab.
  function payGo(url) {
    if (!EMBED) { location.href = url; return new Promise(() => {}); }
    const w = window.open(url, '_blank', 'noopener');
    if (!w) {
      const m = openModal({ title: 'One more step', body: `<p>Open the secure card page to finish.</p><p><a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">Open the card page</a></p>` });
      $$('a', m).forEach((a) => { a.onclick = () => setTimeout(closeModal, 300); });
    }
    return Promise.resolve();
  }
  const C = window.LimoCore;

  // ---- Small helpers --------------------------------------------------------
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money0 = (n) => '$' + Math.round(Number(n || 0)).toLocaleString('en-US');
  // Times show and are typed in the company's own time zone, so someone booking
  // a Seattle ride from New York types and sees Seattle time. TZ stays unset
  // when the browser is already in that zone (nothing changes for local people).
  let BROWSER_TZ = ''; try { BROWSER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* old browser */ }
  let TZ;
  const setTz = (co) => { const tz = co && !co.house ? co.timezone : ''; TZ = tz && tz !== BROWSER_TZ ? tz : undefined; };
  const tzParts = (d) => { const o = {}; for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)) o[x.type] = x.value; return o; };
  // "2026-11-04T15:00" typed on a form -> that moment in the company's zone.
  const atLocal = (s) => {
    if (!TZ || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(s || ''))) return new Date(s);
    const [y, mo, d, h, mi] = String(s).match(/\d+/g).map(Number);
    const want = Date.UTC(y, mo - 1, d, h, mi);
    let t = want;
    for (let i = 0; i < 2; i++) { const p = tzParts(new Date(t)); t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute); }
    return new Date(t);
  };
  const tzLabel = () => { if (!TZ) return ''; for (const n of ['longGeneric', 'long']) { try { return new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: n }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName').value; } catch (e) { /* try the next */ } } return ''; };
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: TZ });
  const minsLeft = (iso) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60000));
  const fmtYMD = (ymd) => new Date(String(ymd).slice(0, 10) + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  // Upcoming or past? A ride stays "upcoming" until UPCOMING_GRACE_H hours after
  // its pickup time, or 24 hours when the driver is on the way, has arrived or has
  // the passenger on board. After that it is a past ride, even if nobody marked
  // it completed.
  const UPCOMING_GRACE_H = 6;
  const stillUpcoming = (t) => new Date(t.pickupAt).getTime() >= Date.now() - (['en_route', 'arrived', 'on_board'].includes(t.status) ? 24 : UPCOMING_GRACE_H) * 3600e3;
  const fmtDate = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: TZ });
  const fmtDT = (iso) => `${fmtDate(iso)}, ${fmtTime(iso)}`;
  // "2026-10-19", "2026-10-21" -> "Mon, Oct 19 – Wed, Oct 21" (local calendar days)
  const fmtDay = (d) => new Date(d + 'T12:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const fmtDays = (from, to) => (to && to !== from ? `${fmtDay(from)} – ${fmtDay(to)}` : fmtDay(from));
  const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  // Chauffeur photo: the picture when there is one, otherwise their initials.
  const face = (name, photo, cls = '') => photo ? `<img class="face ${cls}" src="${esc(photo)}" alt="">` : `<span class="face ${cls}">${esc(initials(name))}</span>`;
  const carLine = (v) => v ? [v.color, v.year, v.name].filter(Boolean).join(' ') : '';
  // What a passenger sees once a chauffeur is set: face, name, car and plate.
  const chauffeurCard = (d, v, note = '') => `<div class="chauffeur">${face(d.name, d.photo)}<div class="stack" style="gap:2px"><span class="small muted">Your chauffeur${d.partner ? ` · ${esc(d.partner)}` : ''}</span><b>${esc(d.name)}</b>${v ? `<span class="small">${esc(carLine(v))}${v.plate ? ` · <span class="mono">${esc(v.plate)}</span>` : ''}</span>` : ''}${note ? `<span class="small muted">${note}</span>` : ''}</div></div>`;
  // Drawn side views of each vehicle type, used until the company adds a photo.
  const CAR_ART = {
    Sedan: { body: 'M10 62L14 50Q16 46 24 45L58 42L78 28Q82 25 90 25L128 25Q136 25 142 31L154 43L182 47Q192 49 192 57L192 64Q192 68 186 68L14 68Q10 68 10 62Z', win: ['M80 42L88 31Q90 29 94 29L110 29L110 42Z', 'M115 29L128 29Q133 29 137 33L146 42L115 42Z'], wheels: [50, 152], r: 13 },
    SUV: { body: 'M10 64L10 44Q10 38 18 37L40 36L52 18Q54 15 60 15L140 15Q146 15 150 20L164 36L184 39Q192 40 192 48L192 64Q192 68 186 68L16 68Q10 68 10 64Z', win: ['M56 20L86 20L86 35L46 35Z', 'M90 20L118 20L118 35L90 35Z', 'M122 20L142 20Q146 20 149 24L157 35L122 35Z'], wheels: [48, 156], r: 14 },
    'Business Van': { body: 'M10 66L10 14Q10 8 18 8L142 8Q150 8 154 14L168 36L186 40Q192 42 192 50L192 64Q192 68 186 68L14 68Q10 68 10 66Z', win: ['M22 16H52V34H22Z', 'M58 16H88V34H58Z', 'M94 16H124V34H94Z', 'M130 14L144 14Q148 14 151 19L161 34L130 34Z'], wheels: [46, 158], r: 13 },
    'Sprinter Van': { body: 'M8 66L8 10Q8 4 16 4L150 4Q158 4 162 10L176 34L188 38Q194 40 194 48L194 64Q194 68 188 68L12 68Q8 68 8 66Z', win: ['M18 12H44V32H18Z', 'M50 12H76V32H50Z', 'M82 12H108V32H82Z', 'M114 12H140V32H114Z', 'M146 10L154 10Q158 10 161 15L170 32L146 32Z'], wheels: [44, 164], r: 13 },
    'Mini Bus': { body: 'M6 66L6 12Q6 6 14 6L184 6Q194 6 194 16L194 64Q194 68 188 68L10 68Q6 68 6 66Z', win: ['M14 14H38V34H14Z', 'M44 14H68V34H44Z', 'M74 14H98V34H74Z', 'M104 14H128V34H104Z', 'M134 14H158V34H134Z', 'M172 12H190V40H172Z'], wheels: [40, 160], r: 13 },
  };
  function carArt(type) {
    const a = CAR_ART[type] || CAR_ART.Sedan;
    return `<svg class="carart" viewBox="0 0 200 90" role="img" aria-label="${esc(type)}"><ellipse cx="100" cy="82" rx="92" ry="4" fill="rgba(0,0,0,.12)"/><path d="${a.body}" fill="#1f2430"/>${a.win.map((w) => `<path d="${w}" fill="#a9bccf"/>`).join('')}<path d="M16 54H188" stroke="var(--brand)" stroke-width="3"/>${a.wheels.map((x) => `<circle cx="${x}" cy="68" r="${a.r}" fill="#111"/><circle cx="${x}" cy="68" r="${Math.round(a.r / 2.2)}" fill="#9aa3ad"/>`).join('')}</svg>`;
  }
  // A vehicle's picture: the company's photo, or the drawing of its type.
  const carPic = (type, photo) => `<span class="vpic">${photo ? `<img src="${esc(photo)}" alt="${esc(type)}">` : carArt(type)}</span>`;
  // A chosen picture, cropped (square unless a width and height are given) and
  // shrunk in the browser so only a small JPEG is sent and stored.
  function photoFrom(file, w = 240, h = w) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) return reject(new Error('Choose a photo (JPEG or PNG).'));
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const iw = img.naturalWidth, ih = img.naturalHeight, k = Math.min(iw / w, ih / h), sw = w * k, sh = h * k, c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, w, h);
        URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file couldn\'t be read as a photo.')); };
      img.src = url;
    });
  }
  // A logo keeps its shape and transparency: fitted inside w x h, saved as PNG
  // (JPEG on white if the PNG is too big to store).
  function logoFrom(file, w = 480, h = 240, max = 190000) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) return reject(new Error('Choose a picture (PNG or JPEG).'));
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const k = Math.min(1, w / img.naturalWidth, h / img.naturalHeight), cw = Math.max(1, Math.round(img.naturalWidth * k)), ch = Math.max(1, Math.round(img.naturalHeight * k));
        const c = document.createElement('canvas'); c.width = cw; c.height = ch;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, cw, ch);
        let out = c.toDataURL('image/png');
        if (out.length > max) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); out = c.toDataURL('image/jpeg', 0.9); }
        URL.revokeObjectURL(url); resolve(out);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file couldn\'t be read as a picture.')); };
      img.src = url;
    });
  }
  // Pickup and drop-off must be a street address or a named place, not just a city.
  const ADDR_MSG = 'Enter the full street address or a place name with its city (like a hotel or airport), not just the city.';
  function checkAddr(input, required) {
    const fld = input && input.closest('.field'); if (!fld) return true;
    const v = input.value.trim();
    const good = (!v && !required) || (!!v && C.exactAddress(v));
    fld.classList.toggle('bad', !good);
    let m = $('.ferr', fld);
    if (!good && v) { if (!m) { m = document.createElement('span'); m.className = 'ferr small'; fld.appendChild(m); } m.textContent = ADDR_MSG; } else if (m) m.remove();
    return good;
  }
  // 2063199196 shows as (206) 319-9196; anything else stays as typed.
  const fmtPhone = (p) => { const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(p || ''); };
  const coLogo = (co, cls) => co && co.logo ? `<img class="${cls}" src="${esc(co.logo)}" alt="${esc(co.name)} logo">` : '';
  // Photo picker block used by the driver app and the office.
  const photoField = (name, photo, id) => `<div class="photofield">${face(name, photo, 'lg')}<div class="stack" style="gap:6px"><span class="small muted">Passengers see this photo with the car and plate once the trip is theirs.</span><div class="row"><label class="btn sm"><input type="file" id="${id}" accept="image/jpeg,image/png,image/webp" hidden>${photo ? 'Change photo' : 'Add photo'}</label>${photo ? `<button class="btn sm" type="button" id="${id}-rm">Remove</button>` : ''}</div></div></div>`;
  function wirePhoto(host, id, save) {
    const f = $('#' + id, host), rm = $('#' + id + '-rm', host);
    if (f) f.onchange = async () => { try { await save(await photoFrom(f.files[0])); toast('Photo saved.'); } catch (e) { toast(e.message, true); } };
    if (rm) rm.onclick = async () => { try { await save(''); toast('Photo removed.'); } catch (e) { toast(e.message, true); } };
  }
  const pill = (t) => `<span class="pill s-${t.status}">${esc(t.statusLabel || C.STATUS_LABELS[t.status])}</span>`;
  // Card on file: what the card has done or will do for this trip.
  // The ride when they land: fare, chauffeur gratuity and total, once the drop-off there is entered.
  const landPrice = (lp, ask) => lp.price == null ? `<p class="small faint" style="margin:0">${esc(ask)}</p>`
    : `<div class="qline"><span>Ride fare${lp.estimate ? ' (estimate)' : ''}</span><span class="num">${money(lp.fare)}</span></div>${lp.gratuity ? `<div class="qline"><span>Chauffeur gratuity</span><span class="num">${money(lp.gratuity)}</span></div>` : ''}<div class="qline qsum"><span><b>Total</b></span><span class="num"><b>${money(lp.price)}</b></span></div>`;
  const cardName = (k) => !k ? '' : k.last4 ? `${k.brand || 'Card'} ending ${k.last4}` : `${k.brand || 'Card'}${k.label ? ` (${k.label})` : ''}`;
  const cardPill = (t) => { const p = t.pay; if (!p) return ''; if (p.failed) return '<span class="pill s-cancelled">Card declined</span>'; if (t.status === 'cancelled') return p.paid > 0 ? `<span class="pill paid">Fee ${esc(money(p.paid))} charged</span>` : ''; if (p.needsCard) return '<span class="pill unpaid">Needs a card</span>'; if (t.payment.status === 'paid') return '<span class="pill paid">Paid · card</span>'; if (p.fareCharged) return `<span class="pill unpaid">${esc(money(p.balance))} extras due</span>`; return '<span class="pill s-accepted">Card on file</span>'; };
  function cardLine(t, who) {
    const p = t.pay; if (!p) return '';
    const card = cardName(t.card), when = fmtDT(p.chargeAt), you = who === 'customer';
    if (p.failed) return `${you ? 'Your card' : card || 'The card'}${you && t.card ? ` ending ${esc(t.card.last4)}` : ''} was declined for ${money(p.failed.amount)}.${you ? ' Please add another card.' : ' The passenger was texted a link to add another card.'}`;
    if (t.status === 'cancelled') return p.paid > 0 ? `${money(p.paid)} fee charged to ${esc(card)}${p.charges.some((x) => x.kind === 'refund' && x.status === 'paid') ? ', the rest refunded' : ''}.` : p.charges.some((x) => x.kind === 'refund') ? `Refunded in full to ${esc(card)}.` : '';
    if (p.needsCard) return `${you ? 'Add a card for this ride.' : 'No card on file yet.'} Nothing is charged until ${esc(when)}.`;
    if (p.pending) return `Charging ${esc(card)} now.`;
    if (t.payment.status === 'paid') return `${money(p.paid)} charged to ${esc(card)}.`;
    if (p.fareCharged) return `${money(p.paid)} charged to ${esc(card)}. ${t.status === 'completed' ? `Extras of ${money(p.balance)} go on the card shortly.` : `${money(p.balance)} more (changes or extras) goes on the card after the ride.`}`;
    return p.chargeWhen === 'booking' ? `${esc(card)} on file. The fare is charged now, extras like waiting time or added stops after the ride.` : `${esc(card)} on file. The fare is charged ${esc(when)}${p.chargeHours ? ` (${p.chargeHours} hours before pickup)` : ''}, extras like waiting time or added stops after the ride.`;
  }
  // The office's view of a card-on-file trip: state, every charge and refund, and what it can do.
  function cardBox(t) {
    const p = t.pay, open = !['completed', 'cancelled'].includes(t.status);
    const lbl = { fare: 'Fare', extra: 'Extras', fee: 'Fee', refund: 'Refund' };
    const what = p.balance < -0.004 ? `Refund ${money(-p.balance)}` : p.failed ? `Try ${money(p.balance)} again` : t.status === 'cancelled' ? `Charge ${money(p.balance)} fee` : p.fareCharged ? `Charge ${money(p.balance)} extras now` : `Charge ${money(p.balance)} now`;
    const canCharge = !p.pending && ((p.balance > 0.004 && t.card) || p.balance < -0.004);
    return `<div class="stack" style="gap:6px"><div class="spread"><span>${cardPill(t)}</span>${t.card ? `<span class="small muted">${esc(cardName(t.card))}</span>` : ''}</div>
      <p class="small ${p.failed ? 'err-text' : 'muted'}" style="margin:0">${cardLine(t, 'staff')}</p>
      ${p.charges.length ? `<ul class="paylist">${p.charges.map((x) => `<li><span>${esc(fmtDT(x.at))} · ${lbl[x.kind] || x.kind}${x.status === 'failed' ? ` · <span class="err-text">${esc(x.error || 'failed')}</span>${x.retired ? ' (replaced)' : ''}` : x.status === 'pending' ? ' · going through' : ''}</span><span class="num">${x.kind === 'refund' ? '−' : ''}${money(x.amount)}</span></li>`).join('')}</ul>` : ''}
      <div class="row">${canCharge ? `<button class="btn sm" type="button" id="te-charge">${what}</button>` : ''}${(open || p.failed) && (p.needsCard || p.failed || open) ? `<button class="btn sm" type="button" id="te-cardlink">${p.needsCard || p.failed ? 'Text card link' : 'Text link to change card'}</button>` : ''}
        ${t.payment.status !== 'paid' && t.status !== 'cancelled' ? '<button class="btn sm" type="button" data-pay="cash">Paid in cash</button>' : ''}</div></div>`;
  }
  const payPill = (t) => t.pay ? cardPill(t) : t.status === 'cancelled' ? '' : t.payment.status !== 'paid' && t.invoice && t.invoice.status === 'open' ? (t.invoice.sentAt ? `<span class="pill s-accepted">Invoice sent</span>` : '<span class="pill unpaid">Invoice not sent</span>') : t.payment.status !== 'paid' && t.payment.method === 'account' ? '<span class="pill s-accepted">On account</span>' : t.payment.status !== 'paid' && t.payment.method === 'cash' ? '<span class="pill unpaid">Cash due to office</span>' : t.payment.status !== 'paid' && t.payment.method === 'invoice' ? '<span class="pill unpaid">On invoice</span>' : t.payment.status !== 'paid' && t.payment.deposit ? `<span class="pill s-assigned">Deposit ${esc(money(t.payment.deposit))} paid</span>` : `<span class="pill ${t.payment.status}">${t.payment.status === 'paid' ? 'Paid' + (t.payment.method ? ' · ' + esc(t.payment.method) : '') : 'Unpaid'}</span>`;
  const toLocalInput = (d) => { if (TZ) { const p = tzParts(d); return `${p.year}-${p.month}-${p.day}T${String(+p.hour % 24).padStart(2, '0')}:${p.minute}`; } const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); };
  const defaultPickup = () => { const d = new Date(Date.now() + 3 * 3600e3); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); return toLocalInput(d); };
  const mapsLink = (addr) => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(addr);
  // For the driver, ahead of time: one address on the map, and the whole ride
  // from pickup to drop-off with its stops (Dawit 2026-11-28).
  const mapsShow = (addr) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
  const mapsRoute = (t) => 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(t.pickup) + '&destination=' + encodeURIComponent(t.dropoff) + ((t.stopList || []).length ? '&waypoints=' + encodeURIComponent(t.stopList.join('|')) : '') + '&travelmode=driving';
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } },
  };
  // Not kept signed in: the sign-in lives only until this browser tab or window closes.
  const tabStore = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { /* storage blocked */ } },
  };
  visitSrc(); // remember where this visit started, before the address changes

  // ---- Backend --------------------------------------------------------------
  let core = null;
  if (DEMO) {
    const KEY = 'livery-demo-db-v2';
    // Bump DEMO_DATA when the sample data changes (new demo logins, new seed
    // rows): visitors who saved an older copy get the fresh sample data.
    const DEMO_DATA = '44';
    if (store.get('livery-demo-data') !== DEMO_DATA) { store.set(KEY, null); store.set('livery-session', null); store.set('livery-demo-data', DEMO_DATA); }
    const mem = { db: null };
    const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    core = C.createCore({
      reloadEachCall: true,
      load() { try { const s = localStorage.getItem(KEY); if (s) return JSON.parse(s); } catch (e) { /* fall back */ } return mem.db ? JSON.parse(mem.db) : null; },
      save(db) { mem.db = db ? JSON.stringify(db) : null; store.set(KEY, mem.db); },
      async hash(pw, salt) {
        try {
          const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pw));
          return hex(new Uint8Array(buf));
        } catch (e) {
          let h = 5381; const s = salt + ':' + pw; for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
          return 'f' + (h >>> 0).toString(16);
        }
      },
      randomId(n) { const a = new Uint8Array(n || 16); crypto.getRandomValues(a); return hex(a); },
    });
  }

  let session = null;
  try { session = JSON.parse(store.get('livery-session') || tabStore.get('livery-session') || 'null'); } catch (e) { session = null; }
  if (EMBED) session = null; // the widget always books as a guest
  let seenInit = false, feedBusy = false, pushSynced = '';
  const setSession = (s) => {
    session = s; seenInit = false; pushSynced = '';
    // Remember whose screen this was, so signing out lands on that company's own sign-in page.
    if (s && s.user && s.company && s.company.slug && s.user.role !== 'owner') store.set('livery-last', JSON.stringify({ slug: s.company.slug, kind: s.user.role === 'customer' ? 'login' : 'team' }));
    const keep = !s || s.remember !== false;
    store.set('livery-session', s && keep ? JSON.stringify(s) : null);
    tabStore.set('livery-session', s && !keep ? JSON.stringify(s) : null);
  };

  // Bookings and leads carry where the visitor came from (Reports, Lead sources).
  const SRC_METHODS = new Set(['customer.book', 'public.guestBook', 'public.saveDraft', 'public.requestQuote', 'public.eventBook', 'public.webMessage']);
  async function api(method, args) {
    const token = session && session.token;
    if (SRC_METHODS.has(method) && (!session || !session.user || session.user.role === 'customer')) { const src = visitSrc(); if (src) args = { ...(args || {}), src }; }
    try {
      if (DEMO) return await core.call(token, method, args || {});
      const res = await fetch('/api/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(args || {}),
      });
      const body = await res.json().catch(() => ({ ok: false, error: 'The server sent an unreadable reply.' }));
      if (!body.ok) { const e = new Error(body.error || 'Something went wrong.'); e.status = res.status; throw e; }
      return body.data;
    } catch (e) {
      if (e.status === 401 && !method.startsWith('auth.')) {
        setSession(null); go(signedOutRoute()); toast('Your session ended. Please sign in again.', true);
      }
      throw e;
    }
  }

  // Card payments and Stripe connection go through the server's /pay/ routes.
  async function payApi(path, args) {
    const token = session && session.token;
    const res = await fetch('/pay/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(args || {}) });
    const body = await res.json().catch(() => ({ ok: false, error: 'The server sent an unreadable reply.' }));
    if (!body.ok) throw new Error(body.error || 'Something went wrong.');
    return body.data;
  }
  // Which outside services are real on this server (texts, email, cards...).
  let liveInfo = null;
  const getLive = async () => { if (!liveInfo) { try { liveInfo = await api('public.info', { host: location.hostname }); } catch (e) { liveInfo = { live: {}, payMode: 'demo' }; } } return liveInfo; };

  let gmaps = null; // the Google script, loaded once
  const loadGoogle = (key) => gmaps || (gmaps = new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly`; sc.async = true; sc.onload = () => ok(); sc.onerror = () => { gmaps = null; no(new Error('Google Maps did not load')); }; document.head.appendChild(sc); }));

  // ---- UI primitives --------------------------------------------------------
  let toastTimer = null;
  const HIST_LABELS = { call: 'Call', special_ok: 'Driver confirmed the special requests', driver_told: 'Driver texted the change', wake_call: 'Wake-up call', wake_ok: 'Driver confirmed awake', wake_alert: 'Office alerted: no answer to wake-up call', late_alert: 'Office alerted: driver not on the way', confirm_resent: 'Confirmation sent again', receipt_sent: 'Receipt emailed', paid: 'Charged', refunded: 'Refunded', card_failed: 'Card declined', card_saved: 'Card saved', card_link: 'Card link sent', no_show: 'No-show', no_show_asked: 'Driver reported a no-show', no_show_declined: 'Dispatch: keep waiting', pickup_moved: 'Pickup moved', flight_cancelled: 'Flight cancelled', declined: 'Declined', edited: 'Edited', unassigned: 'Unassigned', no_answer: 'No answer in time', farm_offered: 'Offered to partner', farm_accepted: 'Partner accepted', farm_declined: 'Partner declined', farm_cancelled: 'Taken back from partner', farm_returned: 'Partner handed it back', farm_expired: 'Partner offer expired', farm_completed: 'Partner completed', auto_farm_none: 'Automatic farm-out stopped', posted: 'Posted to trip board', post_expired: 'Trip board: nobody took it', post_cancelled: 'Taken off the trip board' };
  function toast(text, bad, ms) {
    let el = $('.toast');
    if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = text; el.classList.toggle('bad', !!bad); el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms || 3200);
  }

  let modalEl = null;
  function openModal({ title, body, footer, wide, onClose }) {
    closeModal();
    modalEl = document.createElement('div');
    modalEl.className = 'overlay';
    modalEl.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header><h2>${esc(title)}</h2><button class="x" type="button" aria-label="Close">×</button></header>
      <div class="body">${body}</div>${footer ? `<footer>${footer}</footer>` : ''}</div>`;
    modalEl._onClose = onClose;
    modalEl.addEventListener('mousedown', (e) => { if (e.target === modalEl) closeModal(); });
    $('.x', modalEl).onclick = closeModal;
    document.body.appendChild(modalEl);
    const first = $('input, select, textarea, button.btn', $('.body', modalEl));
    if (first) first.focus();
    return modalEl;
  }
  function closeModal() {
    if (!modalEl) return;
    const cb = modalEl._onClose; modalEl.remove(); modalEl = null;
    if (cb) cb();
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  function showErr(el, e) { if (el) { el.innerHTML = `<div class="err">${esc(e.message || e)}</div>`; } else toast(e.message || String(e), true); }
  function formData(form) {
    const o = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') o[el.name] = el.checked;
      else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
      else o[el.name] = el.value;
    }
    return o;
  }
  async function busy(btn, fn) {
    if (btn) btn.disabled = true;
    try { return await fn(); } finally { if (btn) btn.disabled = false; }
  }

  // ---- Calls and messages through the app (2026-11-19) ----------------------
  // Call: the app rings your own phone first, then connects the other person.
  // Both see the company number, so personal numbers stay private. On a live
  // site without Twilio calling, the button dials the number directly instead.
  const useBridge = async () => { const L = await getLive(); return DEMO || !!L.sample || !!(L.live && L.live.voice); };
  async function appCall(btn, method, args, fallbackTel) {
    if (!(await useBridge())) {
      if (fallbackTel) { location.href = 'tel:' + String(fallbackTel).replace(/[^\d+]/g, ''); return; }
      return toast('Calls are not switched on yet. Please call the office.', true);
    }
    return busy(btn, async () => {
      try {
        const r = await api(method, args);
        toast(r.live ? `Calling your phone (${r.ringing}) now. Answer it and we connect you.` : `Sample site: no real call. On the live site your phone (${r.ringing}) rings first, then we connect you.`, false, 7000);
      } catch (e) { toast(e.message, true); }
    });
  }
  // Messages between passenger and chauffeur on one ride. `call(body)` loads
  // the messages (body null) or sends one. `me` is 'driver' or 'passenger'.
  function mountChat(host, { call, me, other }) {
    host.innerHTML = `<div class="chat"><div class="ib-msgs chat-msgs"><p class="faint small">Loading…</p></div>
      <form class="ib-form chat-form" novalidate><textarea class="input" rows="1" maxlength="500" placeholder="Message ${esc(other)}…" aria-label="Message"></textarea><button class="btn primary" type="submit">Send</button></form>
      <p class="small faint chat-note"></p></div>`;
    const box = $('.chat-msgs', host), f = $('.chat-form', host), ta = $('textarea', f), note = $('.chat-note', host);
    let sig = '', stopped = false;
    const draw = (d) => {
      const s = JSON.stringify(d); if (s === sig) return; sig = s;
      box.innerHTML = d.list.length ? d.list.map((x) => `<div class="bub ${x.from === me ? 'out' : 'in'}"><div class="bt">${esc(x.body)}</div><div class="bm">${x.from === me ? 'You' : esc(x.name || (x.from === 'driver' ? 'Chauffeur' : 'Passenger'))} · ${esc(fmtTime(x.at))}</div></div>`).join('')
        : `<p class="faint small">No messages yet. Write to ${esc(other)} below.</p>`;
      box.scrollTop = box.scrollHeight;
      ta.disabled = !d.open; $('button', f).disabled = !d.open;
      note.textContent = d.open ? `${me === 'driver' ? 'The passenger' : 'Your chauffeur'} also gets it as a text. Your phone number stays private.` : 'Messages are closed for this ride.';
    };
    const load = async () => { if (stopped) return; try { draw(await call(null)); } catch (e) { note.textContent = e.message; } };
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } };
    f.onsubmit = (e) => {
      e.preventDefault();
      if (!ta.value.trim()) return ta.focus();
      busy($('button', f), async () => { try { draw(await call(ta.value)); ta.value = ''; ta.focus(); } catch (err) { toast(err.message, true); } });
    };
    load();
    const timer = setInterval(() => { if (!host.isConnected) { clearInterval(timer); return; } load(); }, 6000);
    return { stop() { stopped = true; clearInterval(timer); }, load };
  }
  function chatModal(title, opts) {
    const m = openModal({ title, body: '<div id="chat-host"></div>' });
    const ch = mountChat($('#chat-host', m), opts);
    m._onClose = () => ch.stop();
  }
  // The office: ring my phone first, then the client. Asks for my number once.
  async function officeCall(btn, args, label) {
    if (!(await useBridge())) { if (args.phone || args.fallback) location.href = 'tel:' + String(args.phone || args.fallback).replace(/[^\d+]/g, ''); return; }
    let me = '';
    try { me = (await api('dispatch.callFrom')).phone || ''; } catch (e) { /* ask below */ }
    const m = openModal({ title: `Call ${label}`, body: `<form id="oc" class="stack" novalidate><p class="small muted">We call your phone first. When you answer, we connect ${esc(label)}. They see the company number, not yours.</p>
      <label class="field"><span>Your phone</span><input name="myPhone" type="tel" value="${esc(me)}" required></label><div id="oc-err"></div></form>`,
      footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="oc-go">Call now</button>' });
    $('[data-close]', m).onclick = closeModal;
    const go = $('#oc-go', m);
    $('#oc', m).onsubmit = (e) => { e.preventDefault(); go.click(); };
    go.onclick = () => busy(go, async () => {
      const { fallback, ...rest } = args;
      try { const r = await api('dispatch.call', { ...rest, myPhone: $('[name=myPhone]', m).value }); closeModal(); toast(r.live ? `Calling your phone (${r.ringing}) now. Answer it and we connect ${label}.` : `Sample site: no real call. On the live site your phone (${r.ringing}) rings first, then ${label}.`, false, 7000); }
      catch (err) { showErr($('#oc-err', m), err); }
    });
  }

  // ---- Shell and routing ----------------------------------------------------
  const app = document.getElementById('app');
  // On a phone, tables show each row as a card. Copy every column heading onto
  // its cells so the card can label each value.
  const labelTables = () => {
    for (const tb of document.querySelectorAll('.tablewrap table:not([data-labeled])')) {
      const heads = [...tb.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      if (!heads.length) continue;
      tb.dataset.labeled = '1';
      for (const tr of tb.querySelectorAll('tbody tr, tfoot tr')) {
        let i = 0;
        for (const td of tr.children) { if (!td.hasAttribute('colspan') && !td.hasAttribute('data-label')) td.setAttribute('data-label', heads[i] || ''); i += +(td.getAttribute('colspan') || 1); }
      }
    }
  };
  let labelQueued = false;
  new MutationObserver(() => { if (!labelQueued) { labelQueued = true; requestAnimationFrame(() => { labelQueued = false; labelTables(); }); } }).observe(document.body, { childList: true, subtree: true });
  let current = null; // { name, refresh, poll }

  const HOME = { customer: 'customer', driver: 'driver', admin: 'dispatch', dispatcher: 'dispatch', owner: 'owner' };
  const DEMO_LOGINS = [
    { key: 'customer', label: 'Customer', email: 'jane@demo.com', who: 'Jane Porter', what: 'Books rides with Carina Ride, pays and follows her trips.' },
    { key: 'business', label: 'Business booker', email: 'owen@northlake.demo', who: 'Owen Park, Northlake Architects', what: 'Books business rides on his company’s account and saves 6% as credit for his own rides.' },
    { key: 'driver', label: 'Driver', email: 'marcus@carina.demo', who: 'Marcus Bell', what: 'Accepts trips and moves them from pickup to drop-off on his phone.' },
    { key: 'dispatch', label: 'Dispatch', email: 'dispatch@carina.demo', who: 'Nadia Hassan, Carina Ride', what: 'Runs the board, assigns drivers and vehicles, takes phone bookings.' },
    { key: 'agent', label: 'Travel agent', email: 'sofia@travel.demo', who: 'Sofia Reyes, Emerald City Travel', what: 'Books rides for her clients, picks who pays, and tracks her commission.' },
    { key: 'partner', label: 'Partner company', email: 'dispatch@pugetsound.demo', who: 'Grace Lin, Puget Sound Executive Cars', what: 'Another company on the network. Takes trips Carina Ride sends over and sends its own.' },
    { key: 'owner', label: 'Platform owner', email: 'owner@demo.com', who: 'You', what: 'Adds limo companies to the platform and bills them monthly.' },
  ];

  function go(route) { if (location.hash.slice(1) === route) render(); else location.hash = route; }
  window.addEventListener('hashchange', render);

  let quickSearch = null; // the office's search box opener, while the office app is showing
  document.addEventListener('keydown', (e) => {
    if (!quickSearch || modalEl || e.altKey) return;
    const typing = /^(input|textarea|select)$/i.test((e.target && e.target.tagName) || '') || (e.target && e.target.isContentEditable);
    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); quickSearch(); }
  });
  function shell({ tabs, active, onTab, wide, narrow, search }) {
    quickSearch = search || null;
    const co = session && session.company;
    setTz(co);
    const brand = co ? co.color : null;
    document.documentElement.style.setProperty('--brand', brand || '#3d4f7c');
    setAppIdentity(co, session && session.user);
    const u = session && session.user;
    // A company's own pages (booking, quotes, customer account) can match its website's dark look.
    const darkCo = !!(co && co.pageStyle === 'dark' && (!u || u.role === 'customer'));
    document.body.classList.toggle('co-dark', darkCo);
    if (darkCo && !document.getElementById('co-dark-fonts')) {
      const l = document.createElement('link'); l.id = 'co-dark-fonts'; l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Inter:wght@400;500;600;700&display=swap';
      document.head.appendChild(l);
    }
    const roleName = u ? ({ customer: 'Customer', driver: 'Driver', admin: 'Company admin', dispatcher: 'Dispatcher', owner: 'Platform owner' }[u.role]) : '';
    const demoKey = u ? (u.role === 'admin' || u.role === 'dispatcher' ? 'dispatch' : (DEMO_LOGINS.find((d) => d.email === u.email) || {}).key || u.role) : '';
    app.innerHTML = `
      <header class="topbar">
        ${co ? `<div class="wordmark">${co.logo ? coLogo(co, 'cologo') : `<span class="seal">${esc(initials(co.name))}</span>`}
          <div>${esc(co.name)}<small>on ${PLATFORM}</small></div></div>` : `<div class="wordmark brandlogo"><img class="logo-l" src="${LOGO.light}" alt="${PLATFORM}" width="160" height="34"><img class="logo-d" src="${LOGO.dark}" alt="${PLATFORM}" width="160" height="34"></div>`}
        <div class="navrow"><nav class="tabs" aria-label="Sections">${(tabs || []).map((t) => `<button type="button" data-tab="${t.key}" aria-current="${t.key === active}">${esc(t.label)}</button>`).join('')}</nav>
          ${tabs && tabs.length > 4 ? `<button type="button" class="tabmore" aria-haspopup="true" aria-expanded="false" hidden>More<span aria-hidden="true"> ▾</span></button>
          <div class="tabmenu" role="menu" hidden>${tabs.map((t) => `<button type="button" role="menuitem" data-go="${t.key}" aria-current="${t.key === active}">${esc(t.label)}</button>`).join('')}</div>` : ''}</div>
        ${u ? `<div class="who">${search ? `<button type="button" class="qsbox" id="qsbox" aria-label="Search trips, people and pages" title="Search (/)"><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M13 13l4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span class="qs-ph">Search</span><kbd>/</kbd></button>` : ''}<span class="whoname" title="${esc(roleName)}">${esc(u.name)}${u.name.toLowerCase().includes(roleName.toLowerCase()) ? '' : `<small>${esc(roleName)}</small>`}</span><button class="btn sm" type="button" id="refreshbtn" title="Get the latest trips and settings">&#x21bb; Refresh</button><button class="btn sm" type="button" id="appbtn">${pwa.standalone ? 'Notifications' : 'Get the app'}</button><button class="btn sm" type="button" id="signout">Sign out</button></div>` : ''}
      </header>
      ${DEMO ? `<div class="demobar"><span class="label">Demo</span>Switch login:
        ${DEMO_LOGINS.map((d) => `<button type="button" data-demo="${d.key}" aria-pressed="${d.key === demoKey}">${esc(d.label)}</button>`).join('')}
        <span class="sp"></span><button type="button" id="demo-reset" title="Restore the sample companies, trips and logins">Reset demo data</button></div>` : ''}
      <main id="view" class="${wide ? 'wide' : ''} ${narrow ? 'narrow' : ''}"></main>
      ${session && session.user ? `<footer class="appfoot">${footLinks()}</footer>` : ''}`;
    $$('.tabs button', app).forEach((b) => { b.onclick = () => onTab && onTab(b.dataset.tab); });
    const ab = $('#appbtn', app); if (ab) ab.onclick = appModal;
    const qs = $('#qsbox', app); if (qs) qs.onclick = () => search();
    const hdr = $('.topbar', app); if (hdr && tabs && tabs.length && tabs.length <= 4) hdr.classList.add('fewtabs');
    if (hdr && tabs && tabs.length > 6) hdr.classList.add('manytabs');
    fitTabs();
    // Fresh data without signing out: update the session, then reload the page.
    const rb = $('#refreshbtn', app);
    if (rb) rb.onclick = async () => { rb.disabled = true; try { const me = await api('auth.me'); setSession({ ...session, user: me.user, company: me.company }); } catch (e) { /* reload anyway */ } location.reload(); };
    const so = $('#signout', app);
    if (so) so.onclick = async () => { try { await api('auth.logout', { pushEndpoint: await pushEndpoint() }); } catch (e) { /* already gone */ } setSession(null); go(signedOutRoute()); };
    if (DEMO) {
      $$('[data-demo]', app).forEach((b) => { b.onclick = () => demoLogin(b.dataset.demo); });
      const r = $('#demo-reset', app);
      r.onclick = () => {
        if (r.dataset.armed) { r.disabled = true; core.reset().then(() => { setSession(null); toast('Demo data restored.'); demoLogin(demoKey || 'dispatch'); }); return; }
        r.dataset.armed = '1'; r.textContent = 'Click again to reset';
        setTimeout(() => { if (r.isConnected) { delete r.dataset.armed; r.textContent = 'Reset demo data'; } }, 4000);
      };
    }
    return $('#view', app);
  }

  // A long tab list scrolls sideways; when it doesn't fit, the edges fade and a
  // More menu lists every section so nothing is hidden off-screen.
  function fitTabs() {
    const nav = $('.topbar .tabs', app), more = $('.tabmore', app), menu = $('.tabmenu', app);
    if (!nav || !more) return;
    const cur = $('button[aria-current="true"]', nav);
    if (cur) nav.scrollLeft = Math.max(0, cur.offsetLeft - nav.clientWidth / 2 + cur.offsetWidth / 2);
    const edges = () => {
      const over = nav.scrollWidth > nav.clientWidth + 2;
      more.hidden = !over;
      nav.classList.toggle('fade-r', over && nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2);
      nav.classList.toggle('fade-l', over && nav.scrollLeft > 2);
    };
    edges();
    nav.onscroll = edges;
    more.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; more.setAttribute('aria-expanded', String(!menu.hidden)); };
    $$('[data-go]', menu).forEach((b) => { b.onclick = () => { closeTabMenu(); const t = $(`button[data-tab="${b.dataset.go}"]`, nav); if (t) t.click(); }; });
    if (!fitTabs.bound) {
      fitTabs.bound = true;
      addEventListener('resize', () => fitTabs());
      document.addEventListener('click', (e) => { const m = $('.tabmenu', app); if (m && !m.hidden && !m.contains(e.target)) closeTabMenu(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTabMenu(); });
    }
  }
  function closeTabMenu() {
    const m = $('.tabmenu', app), b = $('.tabmore', app);
    if (m) m.hidden = true; if (b) b.setAttribute('aria-expanded', 'false');
  }

  // Ride calendar: month and week views of every ride, shared by dispatch (all
  // rides, filter by driver) and the driver app (their own rides). load(from, to)
  // returns trips with pickups in [from, to); open(trip) shows one.
  function rideCalendar(host, { load, open, drivers, key }) {
    const saved = store.get(key) || '';
    const st = { view: saved === 'week' ? 'week' : 'month', at: new Date(), driver: '', cancelled: false };
    st.at.setHours(0, 0, 0, 0);
    const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const monday = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
    const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
    const shortPlace = (s) => (s || '').split(',')[0];
    let seq = 0;
    const range = () => {
      if (st.view === 'week') { const from = monday(st.at); return { from, to: addDays(from, 7) }; }
      const first = new Date(st.at.getFullYear(), st.at.getMonth(), 1);
      const from = monday(first);
      const days = new Date(st.at.getFullYear(), st.at.getMonth() + 1, 0).getDate();
      const rows = Math.ceil((((first.getDay() + 6) % 7) + days) / 7);
      return { from, to: addDays(from, rows * 7) };
    };
    const title = (r) => st.view === 'month'
      ? st.at.toLocaleDateString([], { month: 'long', year: 'numeric' })
      : `${r.from.toLocaleDateString([], { month: 'short', day: 'numeric' })} – ${addDays(r.to, -1).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
    async function draw() {
      const r = range(), my = ++seq;
      host.innerHTML = `<div class="calbar">
          <div class="row"><button class="btn sm" type="button" data-cal="prev" aria-label="Previous">‹</button><button class="btn sm" type="button" data-cal="today">Today</button><button class="btn sm" type="button" data-cal="next" aria-label="Next">›</button>
            <h2 class="caltitle">${esc(title(r))}</h2></div>
          <div class="row">
            ${drivers ? `<select class="input" style="width:auto" id="cal-driver"><option value="">All drivers</option><option value="none" ${st.driver === 'none' ? 'selected' : ''}>Unassigned</option>${drivers.map((d) => `<option value="${d.id}" ${st.driver === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>` : ''}
            <label class="check small"><input type="checkbox" id="cal-cx" ${st.cancelled ? 'checked' : ''}> <span>Show cancelled</span></label>
            <div class="seg">${[['month', 'Month'], ['week', 'Week']].map(([k, l]) => `<button type="button" data-view="${k}" aria-pressed="${st.view === k}">${l}</button>`).join('')}</div>
          </div></div>
        <div id="cal-body"><p class="faint">Loading…</p></div>`;
      $$('[data-cal]', host).forEach((b) => { b.onclick = () => {
        const k = b.dataset.cal;
        if (k === 'today') { st.at = new Date(); st.at.setHours(0, 0, 0, 0); }
        else if (st.view === 'week') st.at = addDays(st.at, k === 'next' ? 7 : -7);
        else st.at = new Date(st.at.getFullYear(), st.at.getMonth() + (k === 'next' ? 1 : -1), 1);
        draw();
      }; });
      $$('[data-view]', host).forEach((b) => { b.onclick = () => { st.view = b.dataset.view; store.set(key, st.view); draw(); }; });
      const ds = $('#cal-driver', host); if (ds) ds.onchange = (e) => { st.driver = e.target.value; draw(); };
      $('#cal-cx', host).onchange = (e) => { st.cancelled = e.target.checked; draw(); };
      let trips;
      try { trips = await load(r.from.toISOString(), r.to.toISOString()); } catch (e) { if (my === seq) showErr($('#cal-body', host), e); return; }
      if (my !== seq) return;
      trips = trips.filter((t) => (st.cancelled || t.status !== 'cancelled')
        && (!st.driver || (st.driver === 'none' ? !t.driver : t.driver && t.driver.id === st.driver)))
        .sort((x, y) => x.pickupAt.localeCompare(y.pickupAt));
      const byDay = {};
      for (const t of trips) (byDay[dayKey(new Date(t.pickupAt))] = byDay[dayKey(new Date(t.pickupAt))] || []).push(t);
      const today = dayKey(new Date());
      const live = trips.filter((t) => t.status !== 'cancelled');
      const soon = Date.now() - 3600e3, open2 = live.filter((t) => !t.driver && t.status !== 'completed' && new Date(t.pickupAt).getTime() >= soon).length;
      const sumLine = `<p class="small muted calsum">${live.length} ride${live.length === 1 ? '' : 's'} · ${money0(live.reduce((s, t) => s + (t.price ? t.price.total : 0), 0))}${drivers && open2 ? ` · <span class="warntext">${open2} without a driver</span>` : ''}</p>`;
      const chip = (t) => `<button type="button" class="calchip s-${t.status}" data-trip="${t.id}" title="${esc(`${fmtTime(t.pickupAt)} ${t.passengerName || ''}, ${shortPlace(t.pickup)}${t.dropoff ? ' to ' + shortPlace(t.dropoff) : ''}`)}"><b>${esc(fmtTime(t.pickupAt))}</b> ${esc(t.passengerName || t.ref)}</button>`;
      let html = '';
      if (st.view === 'month') {
        const heads = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="calhead">${d}</div>`).join('');
        const cells = [];
        for (let d = new Date(r.from); d < r.to; d = addDays(d, 1)) {
          const k = dayKey(d), list = byDay[k] || [], out = d.getMonth() !== st.at.getMonth();
          cells.push(`<div class="calcell${out ? ' out' : ''}${k === today ? ' today' : ''}">
            <button type="button" class="calday" data-day="${k}" aria-label="${esc(d.toDateString())}, ${list.length} rides">${d.getDate()}${list.length ? `<span class="calcount">${list.length}</span>` : ''}</button>
            <div class="calchips">${list.slice(0, 3).map(chip).join('')}${list.length > 3 ? `<button type="button" class="calmore" data-day="${k}">+${list.length - 3} more</button>` : ''}</div></div>`);
        }
        html = `<div class="calmonth">${heads}${cells.join('')}</div>`;
      } else {
        const cols = [];
        for (let d = new Date(r.from); d < r.to; d = addDays(d, 1)) {
          const k = dayKey(d), list = byDay[k] || [];
          cols.push(`<div class="calcol${k === today ? ' today' : ''}"><div class="calcolhead"><b>${esc(d.toLocaleDateString([], { weekday: 'short' }))} ${d.getDate()}</b><span class="small faint">${list.length ? `${list.length} ride${list.length === 1 ? '' : 's'}` : 'No rides'}</span></div>
            ${list.map((t) => `<button type="button" class="calcard s-${t.status}" data-trip="${t.id}"><span class="spread"><b>${esc(fmtTime(t.pickupAt))}</b><span class="small">${esc(t.statusLabel || C.STATUS_LABELS[t.status])}</span></span>
              <span class="calname">${esc(t.passengerName || t.ref)}</span>
              <span class="small">${esc(shortPlace(t.pickup))}${t.dropoff ? ` → ${esc(shortPlace(t.dropoff))}` : ` · ${t.hours} h`}</span>
              ${drivers ? `<span class="small">${t.driver ? esc(t.driver.name) : '<span class="warntext">Unassigned</span>'} · ${esc(t.vehicle ? t.vehicle.name : t.vehicleType)}</span>` : `<span class="small">${esc(t.ref)}</span>`}</button>`).join('')}</div>`);
        }
        html = `<div class="calweek">${cols.join('')}</div>`;
      }
      $('#cal-body', host).innerHTML = sumLine + html;
      const byId = Object.fromEntries(trips.map((t) => [t.id, t]));
      $$('[data-trip]', host).forEach((b) => { b.onclick = () => open(byId[b.dataset.trip], draw); });
      $$('[data-day]', host).forEach((b) => { b.onclick = () => { const [y, m, dd] = b.dataset.day.split('-').map(Number); st.at = new Date(y, m - 1, dd); st.view = 'week'; store.set(key, 'week'); draw(); }; });
    }
    draw();
    return { refresh: draw };
  }

  // Privacy policy and account links. The policy page lives on the real site.
  const privacyLink = () => (DEMO ? '<span class="faint">Privacy Policy (on your live site)</span>' : '<a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a>');
  // The text-message consent box (optional, never ticked for them). Twilio A2P
  // asks for all four disclosures right next to it: what, how often, rates, STOP/HELP.
  const smsConsentText = (name, agent) => `<b>${agent ? 'My client agrees' : 'Yes, I agree'} to receive SMS text messages from ${esc(name || 'us')}</b> about ${agent ? 'their' : 'my'} ride: booking confirmations, reminders and driver updates. Message frequency varies. Msg &amp; data rates may apply. Reply STOP to cancel, HELP for help. Consent is not required to book. See our ${privacyLink()} and ${termsLink()}.`;
  const smsConsent = (id, name, opts = {}) => `<label class="check smsok"><input type="checkbox" id="${id}" name="smsOk"${opts.checked ? ' checked' : ''}> <span>${smsConsentText(name, opts.agent)}</span></label>`;
  const termsLink = () => (DEMO ? '<span class="faint">Terms (on your live site)</span>' : '<a href="terms.html" target="_blank" rel="noopener">Terms &amp; Conditions</a>');
  const footLinks = () => `<p class="small footlinks"><a href="#account">My account</a> · ${privacyLink()}</p>`;
  // iPhone app: Apple doesn't allow buying the software itself in the app, so the
  // text packs and the membership screen show no price, card form or Pay button there.
  const IOS_APP = !!(window.LiveryNative && window.LiveryNative.platform === 'ios');

  // ---- Payment lock: only the master login, after entering the payment PIN ---
  // Draws the lock into el and resolves true once payments are open.
  // The PIN box can sit inside another form, so it is a div: Enter and the button both run go.
  function onPinGo(el, go) {
    $('[data-pingo]', el).onclick = go;
    $$('[data-pinform] input', el).forEach((i) => { i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }; });
  }
  async function payLocked(el, title, reopen) {
    let st;
    try { st = await api('company.payLock'); } catch (e) { el.innerHTML = `<h2>${esc(title)}</h2>`; showErr(el, e); return false; }
    if (st.unlocked) return true;
    const lockHead = `<h2>${esc(title)} <span class="pill off" style="vertical-align:middle">🔒 Locked</span></h2>`;
    if (!st.isMaster) { el.innerHTML = `${lockHead}<p class="small muted">Only the master login${st.masterName ? ` (${esc(st.masterName)})` : ''} can open payment settings.</p>`; return false; }
    const pinIn = (id, label) => `<label class="field" style="max-width:220px"><span>${label}</span><input id="${id}" class="mono" type="password" inputmode="numeric" autocomplete="off" maxlength="6" pattern="[0-9]*"></label>`;
    if (!st.pinSet) {
      el.innerHTML = `${lockHead}<p class="small muted">You are the master login. Choose a payment PIN of 4 to 6 digits. You'll enter it each time you open payment settings.</p>
        <div class="stack" data-pinform><div class="row">${pinIn('pl-new', 'New PIN')}${pinIn('pl-new2', 'Type it again')}</div>
        <div class="row"><button class="btn primary" type="button" data-pingo>Set PIN and open</button></div><div data-pinerr></div></div>`;
      onPinGo(el, () => busy($('[data-pingo]', el), async () => {
        try {
          if ($('#pl-new', el).value !== $('#pl-new2', el).value) throw new Error("The two PINs don't match.");
          await api('company.setPayPin', { pin: $('#pl-new', el).value }); toast('Payment PIN set.'); reopen();
        } catch (err) { showErr($('[data-pinerr]', el), err); }
      }));
      return false;
    }
    el.innerHTML = `${lockHead}<p class="small muted">Enter your payment PIN to open this. It stays open for 15 minutes.</p>
      <div class="stack" data-pinform><div class="row">${pinIn('pl-pin', 'Payment PIN')}</div>
      <div class="row"><button class="btn primary" type="button" data-pingo>Unlock</button></div><div data-pinerr>${st.lockedUntil ? '<div class="err">Too many wrong PINs. Try again in a few minutes.</div>' : ''}</div>
      <p class="small faint">Forgot it? <button class="linkbtn" type="button" data-pinforgot>Reset it with your password</button></p></div>`;
    onPinGo(el, () => busy($('[data-pingo]', el), async () => {
      try { await api('company.unlockPayments', { pin: $('#pl-pin', el).value }); reopen(); } catch (err) { showErr($('[data-pinerr]', el), err); }
    }));
    $('[data-pinforgot]', el).onclick = () => forgotPinModal(reopen);
    return false;
  }
  // Change PIN (needs the current one).
  function changePinModal(done) {
    const pinIn = (id, label) => `<label class="field"><span>${label}</span><input id="${id}" class="mono" type="password" inputmode="numeric" autocomplete="off" maxlength="6"></label>`;
    const m = openModal({ title: 'Change payment PIN', body: `<form class="stack" id="cp-form" novalidate>${pinIn('cp-cur', 'Current PIN')}<div class="grid2">${pinIn('cp-new', 'New PIN (4 to 6 digits)')}${pinIn('cp-new2', 'Type it again')}</div><div id="cp-err"></div></form>`, footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="cp-go">Change PIN</button>' });
    $('[data-close]', m).onclick = closeModal;
    $('#cp-go', m).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        if ($('#cp-new', m).value !== $('#cp-new2', m).value) throw new Error("The two new PINs don't match.");
        await api('company.setPayPin', { current: $('#cp-cur', m).value, pin: $('#cp-new', m).value }); closeModal(); toast('Payment PIN changed.'); if (done) done();
      } catch (err) { showErr($('#cp-err', m), err); }
    });
  }
  // Forgot the PIN: the master types their login password and picks a new one.
  function forgotPinModal(done) {
    const pinIn = (id, label) => `<label class="field"><span>${label}</span><input id="${id}" class="mono" type="password" inputmode="numeric" autocomplete="off" maxlength="6"></label>`;
    const m = openModal({ title: 'Reset payment PIN', body: `<form class="stack" id="fp-form" novalidate><label class="field"><span>Your login password</span><input id="fp-pass" type="password" autocomplete="current-password"></label><div class="grid2">${pinIn('fp-new', 'New PIN (4 to 6 digits)')}${pinIn('fp-new2', 'Type it again')}</div><div id="fp-err"></div></form>`, footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="fp-go">Reset PIN</button>' });
    $('[data-close]', m).onclick = closeModal;
    $('#fp-go', m).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        if ($('#fp-new', m).value !== $('#fp-new2', m).value) throw new Error("The two new PINs don't match.");
        await api('company.setPayPin', { password: $('#fp-pass', m).value, pin: $('#fp-new', m).value }); closeModal(); toast('Payment PIN reset.'); if (done) done();
      } catch (err) { showErr($('#fp-err', m), err); }
    });
  }
  const lockNowBtn = (id) => `<button class="btn sm" type="button" id="${id}">🔒 Lock</button>`;

  // ---- The company's own LimoRelay membership: plan, card and invoices -------
  async function drawMembership(el) {
    if (!(await payLocked(el, 'LimoRelay membership', () => drawMembership(el)))) return;
    let mb;
    try { mb = await api('company.membership'); } catch (e) { el.innerHTML = '<h2>LimoRelay membership</h2>'; return showErr(el, e); }
    const price = !(mb.monthlyFee > 0) ? 'no monthly fee' : mb.billing === 'yearly' ? `${money(mb.yearlyFee)} a year` : `${money(mb.monthlyFee)} a month`;
    const open = mb.invoices.filter((i) => i.status === 'open');
    const invStatus = (i) => i.status === 'paid' ? `<span class="pill paid">Paid</span>${i.paidBy ? `<div class="small faint">${esc(i.paidBy)}</div>` : ''}`
      : i.charge && i.charge.status === 'pending' ? '<span class="pill s-assigned">Charging card</span>'
      : i.charge && i.charge.status === 'failed' ? `<span class="pill s-cancelled">Card declined</span><div class="small faint">${esc(i.charge.error)}</div>` : '<span class="pill unpaid">Due</span>';
    el.innerHTML = `<div class="spread"><h2>LimoRelay membership</h2>${lockNowBtn('mb-lock')}</div>
      <dl class="kv"><dt>Plan</dt><dd>${esc(mb.planLabel)}${IOS_APP ? '' : `, ${price}`}${mb.priceLockedUntil && !IOS_APP ? `<div class="small faint">Price locked until ${esc(fmtYMD(mb.priceLockedUntil))}</div>` : ''}</dd>
        <dt>Status</dt><dd>${open.length ? `<b>${open.length} invoice${open.length === 1 ? '' : 's'} due</b>` : 'Paid up'}</dd>
        <dt>Card</dt><dd id="mb-card">${mb.card ? `${esc(mb.card.brand)} ending ${esc(mb.card.last4)}${mb.card.exp ? ` · exp ${esc(mb.card.exp)}` : ''}` : '<span class="faint">No card yet</span>'}</dd></dl>
      <p class="small muted" id="mb-note">${IOS_APP ? 'Membership billing is not available in the iPhone app.' : `${PLATFORM} is free. You pay only for the texts you send, billed on the 1st for the month before. ${mb.card ? 'Each invoice is charged to this card automatically.' : 'Add a card and each invoice is paid automatically.'}`}</p>
      ${IOS_APP ? '' : mb.cardsOn ? `<div class="row"><button class="btn ${mb.card ? '' : 'brand'}" type="button" id="mb-addcard">${mb.card ? 'Change card' : 'Add a card'}</button></div>` : '<p class="small faint">Online card payment for memberships isn\'t switched on yet. We\'ll email your invoices.</p>'}
      ${mb.invoices.length ? `<div class="tablewrap"><table><thead><tr><th>Invoice</th><th>For</th><th class="r">Amount</th><th>Status</th><th></th></tr></thead><tbody>
        ${mb.invoices.map((i) => `<tr><td class="mono small">${esc(i.number)}</td><td class="small">${i.items.map((x) => esc(x.label)).join('<br>')}</td><td class="r num">${money(i.total)}</td><td>${invStatus(i)}</td>
          <td>${i.status === 'open' && mb.cardsOn && !IOS_APP && !(i.charge && i.charge.status === 'pending') ? `<button class="btn sm brand" type="button" data-payinv="${i.id}">Pay ${money(i.total)}</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : ''}`;
    $('#mb-lock', el).onclick = async () => { try { await api('company.lockPayments'); } catch (e) { /* already locked */ } drawMembership(el); };
    const stripe = mb.payMode === 'stripe';
    const cardForm = (note) => `<form id="mb-form" class="stack" novalidate>
      <label class="field"><span>Card number</span><input id="mb-num" class="mono" value="4242 4242 4242 4242" inputmode="numeric"></label>
      <div class="grid2"><label class="field"><span>Expiry</span><input id="mb-exp" class="mono" value="12/30"></label><label class="field"><span>CVC</span><input id="mb-cvc" class="mono" value="123"></label></div>
      <p class="note">${note}</p><div id="mb-err"></div></form>`;
    const addBtn = $('#mb-addcard', el);
    if (addBtn) addBtn.onclick = () => busy(addBtn, async () => {
      if (stripe) { try { const r = await payApi('checkout', { kind: 'plancard' }); await payGo(r.url); } catch (err) { toast(err.message, true); } return; }
      const m = openModal({ title: 'Card for your membership', body: cardForm('Demo: no card is charged. A card ending 0341 shows a decline.'), footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn brand" type="button" id="mb-save">Save card</button>' });
      $('[data-close]', m).onclick = closeModal;
      $('#mb-save', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { await api('company.saveBillingCard', { number: $('#mb-num', m).value, exp: $('#mb-exp', m).value }); closeModal(); toast('Card saved. Invoices are now paid automatically.'); drawMembership(el); } catch (err) { showErr($('#mb-err', m), err); }
      });
    });
    $$('[data-payinv]', el).forEach((b) => { b.onclick = () => busy(b, async () => {
      const inv = mb.invoices.find((i) => i.id === b.dataset.payinv);
      if (stripe) { try { const r = await payApi('checkout', { kind: 'invoice', id: inv.id }); await payGo(r.url); } catch (err) { toast(err.message, true); } return; }
      const m = openModal({ title: `Pay ${inv.number}`, body: `<div class="spread"><span class="muted">LimoRelay membership</span><b class="num" style="font-size:22px">${money(inv.total)}</b></div>${cardForm('Demo: no card is charged.')}`, footer: `<button class="btn" type="button" data-close>Not now</button><button class="btn brand" type="button" id="mb-pay">Pay ${money(inv.total)}</button>` });
      $('[data-close]', m).onclick = closeModal;
      $('#mb-pay', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { await api('company.payInvoice', { id: inv.id, number: $('#mb-num', m).value, exp: $('#mb-exp', m).value }); closeModal(); toast(`${inv.number} paid. Thank you.`); drawMembership(el); } catch (err) { showErr($('#mb-err', m), err); }
      });
    }); });
  }

  // ---- My account (also the web address the app stores ask for) -------------
  function viewAccount() {
    current = null;
    const u = session.user, co = session.company;
    const v = shell({ narrow: true });
    const roleName = { customer: 'Customer', driver: 'Chauffeur', admin: 'Company admin', dispatcher: 'Dispatcher', owner: 'Platform owner' }[u.role] || u.role;
    v.innerHTML = `<div class="stack">
      <div><h1>My account</h1></div>
      <section class="panel"><dl class="kv"><dt>Name</dt><dd>${esc(u.name)}</dd><dt>Email</dt><dd>${esc(u.email)}</dd>${u.phone ? `<dt>Mobile</dt><dd>${esc(u.phone)}</dd>` : ''}<dt>Account</dt><dd>${esc(roleName)}${co ? ` · ${esc(co.name)}` : ''}</dd></dl></section>
      <section class="panel stack"><h2>Your privacy</h2><p class="small muted">What we keep and why is in the ${privacyLink()}. To change your name or number, ${u.role === 'customer' ? `call ${esc((co && co.name) || 'the company')}` : 'ask your office'}.</p></section>
      ${u.role === 'admin' ? '<section class="panel stack" id="acct-plan"><h2>LimoRelay membership</h2><p class="small faint">Loading…</p></section>' : ''}
      ${['owner', 'admin'].includes(u.role) ? `<section class="panel stack"><h2>Sign-in email</h2><p class="small muted">You sign in with ${esc(u.email)}.${u.role === 'owner' ? ' Join requests are emailed there too.' : ''}</p><div><button class="btn" type="button" id="acct-email">Change sign-in email</button></div></section>` : ''}
      ${u.role === 'owner' ? '' : `<section class="panel stack danger-zone"><h2>Delete my account</h2>
        <p class="small muted">${u.role === 'customer' ? 'This removes your login, saved card and contact details. Past rides stay on the company\'s books for tax records, with your name removed. You can\'t undo this.' : 'This switches off your login and removes your name, contact details and photo. Past trips and pay records stay on the company\'s books without your name. You can\'t undo this.'}</p>
        <button class="btn danger" type="button" id="acct-del">Delete my account</button></section>`}
      <a class="btn backdash" href="#${HOME[u.role]}">&larr; Back</a>
    </div>`;
    if (u.role === 'admin') drawMembership($('#acct-plan', v));
    const em = $('#acct-email', v);
    if (em) em.onclick = () => {
      const m = openModal({
        title: 'Change sign-in email',
        body: `<form id="em-form" class="stack" novalidate>
          <label class="field"><span>New email</span><input id="em-email" name="email" type="email" autocomplete="email" placeholder="info@limorelay.com"></label>
          <label class="field"><span>Your current password</span><input id="em-pass" name="password" type="password" autocomplete="current-password"></label><div id="em-err"></div></form>`,
        footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn brand" type="button" id="em-go">Change email</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      $('#em-go', m).onclick = (e) => busy(e.currentTarget, async () => {
        try {
          const r = await api('auth.changeEmail', { email: $('#em-email', m).value, password: $('#em-pass', m).value });
          setSession({ ...session, user: r.user });
          closeModal(); toast(`You now sign in with ${r.user.email}.`); viewAccount();
        } catch (x) { showErr($('#em-err', m), x); }
      });
    };
    const del = $('#acct-del', v);
    if (del) del.onclick = () => deleteAccountModal(u);
  }

  // A customer asks the office to set up business rides (billed to their
  // company on a monthly invoice). The office approves it in Customers.
  function bizSetupModal(done) {
    const u = session.user;
    const m = openModal({
      title: 'Set up business rides',
      body: `<form id="bz" class="stack" novalidate><p class="muted">Business rides go on your company's monthly invoice instead of your own card. Send your company details and ${esc(session.company.name)} sets it up. We'll email you when it's ready.</p>
        <label class="field"><span>Company name</span><input id="bz-co" name="company" autocomplete="organization"></label>
        <div class="grid2"><label class="field"><span>Email for invoices</span><input id="bz-email" name="billingEmail" type="email" value="${esc(u.email || '')}"></label>
          <label class="field"><span>Company phone <span class="faint">(optional)</span></span><input id="bz-phone" name="phone" type="tel"></label></div>
        <label class="field"><span>Tax ID / EIN <span class="faint">(optional)</span></span><input id="bz-tax" name="taxId" placeholder="12-3456789" autocomplete="off"><span class="hint">Shown on your invoices.</span></label>
        <label class="field"><span>Note <span class="faint">(optional)</span></span><input id="bz-note" name="note" placeholder="For example: who approves invoices, PO numbers"></label><div id="bz-err"></div></form>`,
      footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="bz-go">Send request</button>',
    });
    $('[data-close]', m).onclick = closeModal;
    const send = (e) => busy($('#bz-go', m), async () => {
      if (e) e.preventDefault();
      try {
        const r = await api('customer.bizRequest', formData($('#bz', m)));
        setSession({ ...session, user: r.user });
        closeModal(); toast(`Sent. ${session.company.name} will email you when business rides are ready.`);
        if (done) done();
      } catch (err) { showErr($('#bz-err', m), err); }
    });
    $('#bz-go', m).onclick = () => send(); $('#bz', m).onsubmit = send;
    $('#bz-co', m).focus();
  }
  // Business side of the Personal / Business switch when there's no company account yet.
  const bizWaitText = (r) => `Waiting for ${esc(session.company.name)} to approve business rides for <b>${esc(r.company)}</b>. We'll email you when it's ready.`;
  const bizSetupBox = (id) => { const r = session.user.bizRequest; return `<div class="panel stack bizsetup" id="${id}">${r && r.status === 'pending' ? `<p class="muted small" style="margin:0">${bizWaitText(r)}</p>` : `<div class="spread"><div class="stack" style="gap:2px"><b>Book rides for work?</b><span class="small muted">${r && r.status === 'declined' ? `${esc(session.company.name)} couldn't set up business rides for ${esc(r.company)}. You can send a new request.` : 'Have them billed to your company on a monthly invoice, not your own card.'}</span></div><button class="btn brand sm" type="button" data-bizsetup>Set up business rides</button></div>`}</div>`; };
  function deleteAccountModal(u) {
    const m = openModal({
      title: 'Delete your account?',
      body: `<form id="del-form" class="stack" novalidate><p>${esc(u.email)} will be deleted and you will be signed out. This can't be undone.</p>
        <label class="field"><span>Enter your password to confirm</span><input id="del-pass" name="password" type="password" autocomplete="current-password"></label><div id="del-err"></div></form>`,
      footer: '<button class="btn" type="button" data-close>Keep my account</button><button class="btn danger" type="button" id="del-go">Delete my account</button>',
    });
    $('[data-close]', m).onclick = closeModal;
    // Asked twice (Dawit 2026-11-03): the password first, then "Are you sure?".
    let pass = '';
    $('#del-go', m).onclick = () => {
      pass = $('#del-pass', m).value;
      if (!pass) { showErr($('#del-err', m), new Error('Enter your password to confirm.')); return; }
      $('.body', m).innerHTML = `<div class="stack" id="del-sure"><p style="font-size:18px;margin:0"><b>Are you sure you want to delete your account?</b></p><p class="muted" style="margin:0">${esc(u.email)} and your saved details will be deleted. This can't be undone.</p><div id="del-err"></div></div>`;
      $('footer', m).innerHTML = '<button class="btn" type="button" id="del-no">No, keep my account</button><button class="btn danger" type="button" id="del-yes">Yes, delete my account</button>';
      $('#del-no', m).onclick = closeModal;
      $('#del-yes', m).onclick = (e) => del(e);
    };
    const del = (e) => busy(e.currentTarget, async () => {
      try {
        const ep = await pushEndpoint();
        await api('auth.deleteAccount', { password: pass });
        if (NATIVE && ep) { /* the server already dropped this phone's notifications */ }
        closeModal(); setSession(null); go(signedOutRoute()); toast('Your account is deleted.');
      } catch (err) { showErr($('#del-err', m), err); }
    });
  }

  async function demoLogin(key) {
    const d = DEMO_LOGINS.find((x) => x.key === key);
    try {
      let res;
      try { res = await api('auth.login', { email: d.email, password: 'demo1234' }); } catch (e) {
        // Sample data saved by an older version may lack this login: restore it once.
        if (!DEMO) throw e;
        await core.reset(); toast('Sample data refreshed.');
        res = await api('auth.login', { email: d.email, password: 'demo1234' });
      }
      setSession(res); go(HOME[res.user.role]);
    } catch (e) { toast(e.message, true); }
  }

  function render() {
    closeModal();
    const route = location.hash.slice(1) || '';
    // booking.limorelay.com opens straight on the nationwide booking page.
    // A company's own booking address (for example book.carinaride.com) opens its booking page.
    if (route === '' && !/(^|\.)limorelay\.com$|^localhost$|^127\./i.test(location.hostname) && !/^booking\./i.test(location.hostname)) {
      getLive().then((i) => { if (i.domainSlug) { history.replaceState(null, '', '#book.' + i.domainSlug); viewBook(i.domainSlug); } else render2(); });
      return;
    }
    if (route === '' && /^booking\./i.test(location.hostname)) {
      getLive().then((i) => { if (i.houseSlug) { history.replaceState(null, '', '#book.' + i.houseSlug); viewBook(i.houseSlug); } else if (!session) viewSignin(); else render2(); });
      return;
    }
    return render2();
  }
  function render2() {
    let route = location.hash.slice(1) || '';
    if (EMBED && !/^(book|request|quote|message)\./.test(route)) { history.replaceState(null, '', '#book.' + (route.split('.')[1] || '')); route = location.hash.slice(1); }
    if (route.startsWith('message.')) return viewWebMessage(route.slice(8));
    document.title = DEFAULT_TITLE;
    if (route.startsWith('unsub.')) {
      // "Unsubscribe" from a marketing email.
      const tok = route.slice(6), v = shell({ narrow: true });
      const show = (r) => {
        v.innerHTML = `<div class="panel stack"><h2>${r.off ? 'You are unsubscribed' : 'You are subscribed again'}</h2><p class="muted">${r.test ? 'This is the test link. In a real email, this page unsubscribes the customer.' : r.off ? `${esc(r.company || 'We')} will not send you marketing emails any more. You still get emails about rides you book.` : `${esc(r.company || 'We')} can send you seasonal offers again.`}</p>${r.test ? '' : `<div><button class="btn" type="button" id="un-undo">${r.off ? 'I clicked by mistake: keep me subscribed' : 'Unsubscribe'}</button></div>`}</div>`;
        const b = $('#un-undo', v); if (b) b.onclick = () => api('public.unsubscribe', { token: tok, undo: r.off }).then(show).catch((e) => toast(e.message, true));
      };
      api('public.unsubscribe', { token: tok }).then((r) => show(r.test ? { ...r, off: true } : r)).catch((e) => { v.innerHTML = `<div class="panel stack"><h2>Link not valid</h2><p class="muted">${esc(e.message)}</p></div>`; });
      return;
    }
    if (route.startsWith('return.')) {
      // "Book your return trip" from a confirmation email.
      api('public.returnInfo', { token: route.slice(7) }).then((r) => { returnPrefill = { slug: r.slug, data: r.prefill, from: r.from, booked: r.booked }; viewBook(r.slug); })
        .catch((e) => { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Return link unavailable</h2><p class="muted">${esc(e.message)}</p></div>`; });
      return;
    }
    if (route.startsWith('book.')) return viewBook(route.slice(5));
    if (route.startsWith('track.')) return viewTrack(route.slice(6));
    if (route.startsWith('review.')) return viewReview(route.slice(7));
    if (route.startsWith('card.')) return viewCard(route.slice(5));
    if (route.startsWith('acard.')) return viewAcctCard(route.slice(6));
    if (route.startsWith('inv.')) return viewInvoicePay(route.slice(4));
    if (route.startsWith('terms.')) return viewTerms(route.slice(6));
    if (route.startsWith('sms.')) return viewSms(route.slice(4));
    if (route.startsWith('affsend.')) return viewAffSend(route.slice(8));
    if (route.startsWith('affin.')) return viewAffIn(route.slice(6));
    if (route.startsWith('aff.')) return viewAff(route.slice(4));
    if (route.startsWith('affdrv.')) return viewAff(route.slice(7));
    if (route.startsWith('request.')) return viewRequest(route.slice(8));
    if (route.startsWith('quote.')) return viewQuote(route.slice(6));
    if (route.startsWith('agent.')) return viewAgentSignup(route.slice(6));
    if (route.startsWith('team.')) return viewTeamAuth(route.slice(5));
    if (route.startsWith('login.')) return viewCustomerAuth(route.slice(6), 'signin');
    if (route.startsWith('signup.')) return viewCustomerAuth(route.slice(7), 'signup');
    if (route.startsWith('setpw.')) return viewSetPassword(route.slice(6));
    if (!session) return viewSignin();
    if (!seenInit) { watchFeed(); syncPush(); }
    if (route === 'account') return session.user.role === 'customer' ? viewCustomer('profile') : viewAccount();
    const home = HOME[session.user.role];
    if (route === 'signin' || route === '' || route !== home) {
      if (route !== home) { history.replaceState(null, '', '#' + home); }
    }
    ({ customer: viewCustomer, driver: viewDriver, dispatch: viewDispatch, owner: viewOwner })[home]();
  }

  // ---- Phone app: install, offline, notifications ---------------------------
  // Inside the App Store or Google Play app, native.js provides the phone's own
  // notifications; in a browser NATIVE is null and Web Push is used.
  const NATIVE = window.LiveryNative || null;
  const pwa = {
    deferred: null,
    standalone: !!NATIVE || (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true,
    ios: /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
    canPush: !!NATIVE || 'Notification' in window,
    reg: null,
    nativePerm: 'default',
  };
  if (NATIVE) {
    NATIVE.permission().then((p) => { pwa.nativePerm = p; syncPush(); }).catch(() => {});
    NATIVE.onOpen((hash) => { if (hash) { const h = hash.replace(/^#/, ''); if (location.hash.slice(1) === h) render(); else location.hash = h; } });
    NATIVE.onShow((n) => showNote({ key: 'native-' + Date.now(), title: n.title, body: n.body, hash: n.hash }));
  } else if (!DEMO && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').then((r) => { pwa.reg = r; syncPush(); }).catch(() => { /* app still works without it */ });
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); pwa.deferred = e; });
  window.addEventListener('appinstalled', () => { pwa.deferred = null; toast('App installed. Open it from your home screen.'); });
  // The installed app is named after the limo company; drivers and staff open on their own screen.
  function setAppIdentity(co, u) {
    const link = document.getElementById('manifest');
    if (link && co && co.slug) link.href = `manifest.webmanifest?c=${encodeURIComponent(co.slug)}${u && u.role !== 'customer' ? '&r=' + (u.role === 'driver' ? 'driver' : 'staff') : ''}`;
    const meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.content = '#ffffff';
  }
  const noteKey = () => session && session.user ? 'livery-notify-' + session.user.id : '';
  const notesOn = () => !!noteKey() && store.get(noteKey()) === '1';
  const permission = () => (NATIVE ? pwa.nativePerm : pwa.canPush ? Notification.permission : 'unsupported');
  function appModal() {
    const p = permission();
    const install = pwa.standalone ? '<p>You are using the installed app.</p>'
      : DEMO ? '<p class="muted">This preview can\'t be installed. On your live site, people get an <b>Install</b> button here (Android and computers) or the steps below (iPhone).</p>'
      : pwa.deferred ? '<p>Put the app on your home screen. It opens full screen, like any other app.</p><button class="btn primary" type="button" id="pwa-install">Install app</button>'
      : pwa.ios ? ''
      : '<p class="muted">Open your browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>';
    const iosSteps = !pwa.standalone && (pwa.ios || DEMO) ? `<ol class="steps-list"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (the square with an arrow).</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open the app from your home screen and turn on notifications.</li></ol>` : '';
    const what = { customer: 'when your chauffeur is confirmed, on the way and arrived, and if your pickup moves', driver: 'for new trips to accept, pickup changes and cancellations', admin: 'for new bookings, trips that need a driver, cancellations and partner offers', dispatcher: 'for new bookings, trips that need a driver, cancellations and partner offers' }[session.user.role] || 'about your trips';
    const m = openModal({
      title: pwa.standalone ? 'Notifications' : 'Get the app',
      body: `<div class="stack">
        ${pwa.standalone ? '' : `<div class="stack"><h3 style="margin:0">Install on your phone</h3>${install}${iosSteps}</div>`}
        <div class="stack"><h3 style="margin:0">Notifications</h3><p class="small muted">Get a notification ${what}.</p>
          <label class="switch"><input type="checkbox" id="pwa-notes" ${notesOn() ? 'checked' : ''}><span>Notify me on this device</span></label>
          <p class="small faint" id="pwa-note-state">${p === 'unsupported' || DEMO ? 'Here, alerts show inside the app while it is open. The installed app shows them as phone notifications.' : p === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.' : pwa.ios && !pwa.standalone ? 'On iPhone, notifications work after you add the app to your home screen.' : ''}</p>
          <button class="btn sm" type="button" id="pwa-test">Send a test notification</button></div>
      </div>`,
      footer: `<a class="btn" href="#account" data-acct>My account</a><button class="btn" type="button" data-close>Done</button>`,
    });
    $('[data-close]', m).onclick = closeModal;
    $('[data-acct]', m).onclick = () => closeModal();
    const ib = $('#pwa-install', m);
    if (ib) ib.onclick = async () => { const d = pwa.deferred; if (!d) return; d.prompt(); const r = await d.userChoice.catch(() => null); pwa.deferred = null; if (r && r.outcome === 'accepted') closeModal(); };
    $('#pwa-notes', m).onchange = async (e) => {
      if (e.target.checked) {
        if (NATIVE && pwa.nativePerm !== 'granted') { try { pwa.nativePerm = await NATIVE.askPermission(); } catch (err) { /* not allowed */ } }
        else if (pwa.canPush && !DEMO && !NATIVE && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (err) { /* older browsers */ } }
        store.set(noteKey(), '1'); seenInit = false; watchFeed();
        const closed = await syncPush();
        toast(permission() !== 'granted' ? 'Alerts on. You will see them in the app while it is open.' : closed ? 'Notifications on, even when the app is closed.' : 'Notifications on.');
      } else { store.set(noteKey(), '0'); syncPush(); toast('Notifications off.'); }
    };
    $('#pwa-test', m).onclick = () => showNote({ key: 'test-' + Date.now(), title: session.company ? session.company.name : PLATFORM, body: 'Notifications are working on this device.', hash: '' }, true);
  }
  function showNote(n, force) {
    // In the store apps the phone shows notifications itself; on screen we use the banner.
    const sys = !DEMO && !NATIVE && permission() === 'granted' && (document.visibilityState === 'hidden' || force);
    if (sys) {
      const opts = { body: n.body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: n.key, data: { hash: n.hash } };
      if (pwa.reg && pwa.reg.showNotification) { pwa.reg.showNotification(n.title, opts); return; }
      try { const x = new Notification(n.title, opts); x.onclick = () => { window.focus(); if (n.hash) location.hash = n.hash.slice(1); x.close(); }; return; } catch (e) { /* fall through to the banner */ }
    }
    let el = $('.notebanner');
    if (!el) { el = document.createElement('button'); el.type = 'button'; el.className = 'notebanner'; document.body.appendChild(el); }
    el.innerHTML = `<b>${esc(n.title)}</b><span>${esc(n.body)}</span>`;
    el.hidden = false; el.onclick = () => { el.hidden = true; if (n.hash) { const h = n.hash.slice(1); if (location.hash.slice(1) === h) render(); else location.hash = h; } };
    clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 8000);
  }
  // Checks for news every 15 seconds (browsers slow this down when the app is in the background).
  // The first check after sign-in only records what's already there, so old events don't pop up.
  async function watchFeed() {
    if (!notesOn() || feedBusy || !session) return;
    feedBusy = true;
    try {
      const items = await api('notify.feed');
      const k = 'livery-seen-' + session.user.id;
      let seen = []; try { seen = JSON.parse(store.get(k) || '[]'); } catch (e) { seen = []; }
      const fresh = items.filter((n) => !seen.includes(n.key));
      if (seenInit) fresh.slice(0, 3).reverse().forEach((n) => showNote(n));
      seenInit = true;
      store.set(k, JSON.stringify([...fresh.map((n) => n.key), ...seen].slice(0, 300)));
    } catch (e) { /* signed out or offline; try again next time */ }
    feedBusy = false;
  }
  setInterval(watchFeed, 15000);
  // Web Push: lets the server reach this phone while the app is closed.
  // Returns true when this device is subscribed.
  const keyBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const sameKey = (buf, bytes) => { const a = buf ? new Uint8Array(buf) : null; return !!a && a.length === bytes.length && a.every((x, i) => x === bytes[i]); };
  async function syncPush() {
    if (NATIVE) {
      if (!session || permission() !== 'granted') return false;
      try {
        const ep = await NATIVE.pushEndpoint();
        if (!ep) return false;
        if (!notesOn()) { await api('push.unsubscribe', { endpoint: ep }).catch(() => {}); pushSynced = ''; return false; }
        const mark = session.user.id + ' ' + ep;
        if (pushSynced !== mark) { await api('push.subscribe', { native: ep }); pushSynced = mark; }
        return true;
      } catch (e) { return false; }
    }
    if (DEMO || !session || !pwa.reg || !pwa.reg.pushManager || permission() !== 'granted') return false;
    try {
      const info = await getLive();
      if (!info.pushKey) return false;
      let sub = await pwa.reg.pushManager.getSubscription();
      if (!notesOn()) {
        if (sub) { await api('push.unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
        pushSynced = '';
        return false;
      }
      const key = keyBytes(info.pushKey);
      // A subscription made for an older server key can't be used any more.
      if (sub && sub.options && sub.options.applicationServerKey && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
      if (!sub) sub = await pwa.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const mark = session.user.id + ' ' + sub.endpoint;
      if (pushSynced !== mark) { await api('push.subscribe', { subscription: sub.toJSON() }); pushSynced = mark; }
      return true;
    } catch (e) { return false; /* browser said no, or offline; the in-app alerts still work */ }
  }
  async function pushEndpoint() {
    if (NATIVE) { try { return await NATIVE.pushEndpoint(); } catch (e) { return ''; } }
    try { const sub = pwa.reg && pwa.reg.pushManager && await pwa.reg.pushManager.getSubscription(); return sub ? sub.endpoint : ''; } catch (e) { return ''; }
  }

  // Live refresh: views re-fetch every few seconds unless the person is typing.
  setInterval(() => {
    if (!current || !current.poll || modalEl || document.hidden) return;
    const a = document.activeElement;
    if (a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && $('#view') && $('#view').contains(a)) return;
    current.refresh(true);
  }, 5000);

  // ---- Live tracking map ------------------------------------------------------
  // Draws the route from where the driver set off to the pickup, with the car's
  // current spot. A schematic until Google Maps is connected; same data then.
  function trackMap(live, label) {
    if (!live) return '';
    const W = 600, H = 220, pad = 44;
    const gps = live.source === 'gps';
    const pts = [live.to, live.pos].concat(gps ? [] : [live.from, live.ctrl]);
    const k = Math.cos(live.to.lat * Math.PI / 180);
    const xs = pts.map((p) => p.lng * k), ys = pts.map((p) => p.lat);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const span = Math.max((maxX - minX) / (W - 2 * pad), (maxY - minY) / (H - 2 * pad), 1e-6);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const P = (p) => [W / 2 + (p.lng * k - cx) / span, H / 2 - (p.lat - cy) / span].map((n) => Math.round(n * 10) / 10);
    const [tx, ty] = P(live.to), [px, py] = P(live.pos);
    let route = '';
    if (gps || live.arrived) route = `<line x1="${px}" y1="${py}" x2="${tx}" y2="${ty}" class="tm-route" />`;
    else { const [fx, fy] = P(live.from), [qx, qy] = P(live.ctrl); route = `<path d="M${fx} ${fy} Q${qx} ${qy} ${tx} ${ty}" class="tm-route" /><circle cx="${fx}" cy="${fy}" r="4" class="tm-start" />`; }
    return `<div class="trackmap" role="img" aria-label="${esc(live.arrived ? 'Chauffeur has arrived at the pickup' : `Chauffeur about ${live.etaMin} minutes away`)}">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        ${route}
        <g transform="translate(${tx} ${ty})"><path d="M0 0C-7-9-10-13-10-18a10 10 0 0 1 20 0c0 5-3 9-10 18z" class="tm-pin" /><circle cy="-18" r="3.5" class="tm-pinhole" /></g>
        ${live.arrived ? '' : `<g transform="translate(${px} ${py})"><circle r="16" class="tm-pulse" /><circle r="8" class="tm-car" /></g>`}
      </svg>
      ${trackLine(live, label)}
    </div>`;
  }
  const trackLine = (live, label) => {
    const ago = Math.max(0, Math.round((Date.now() - new Date(live.updatedAt).getTime()) / 1000));
    return `<div class="tm-info"><b>${live.arrived ? 'Arrived at the pickup' : `About ${live.etaMin} min away`}</b><span class="small muted">${live.arrived ? esc(label || '') : `${live.milesLeft} mi to ${esc(label || 'pickup')}`}</span>
        <span class="small faint">${live.arrived ? '' : live.source === 'gps' ? `Live GPS · updated ${ago < 60 ? ago + ' s' : Math.round(ago / 60) + ' min'} ago` : 'Waiting for the chauffeur’s GPS. Showing an estimate.'}</span></div>`;
  };
  // The Google map version: the map goes in the slot, the same info line below.
  const trackInfo = (live, label, slot) => `<div class="trackmap" role="img" aria-label="${esc(live.arrived ? 'Chauffeur has arrived at the pickup' : `Chauffeur about ${live.etaMin} minutes away`)}">${slot}${trackLine(live, label)}</div>`;

  // ---- Passenger tracking page (#track.<token>) ------------------------------
  async function viewTrack(token) {
    const load = async () => {
      let d;
      try { d = await api('public.track', { token }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Tracking unavailable</h2><p class="muted">${esc(e.message)}</p></div>`; current = null; return; }
      const keep = session; session = { company: d.company, user: null }; brandTitle(d.company, 'Track your ride');
      const v = $('#view') && $('#view').dataset.track === token ? $('#view') : shell({ narrow: true });
      session = keep; v.dataset.track = token;
      const done = ['on_board', 'completed', 'cancelled'].includes(d.status);
      v.innerHTML = `<div class="stack">
        <div class="spread"><div><h1 style="font-size:24px">${d.live && !d.live.arrived ? 'Your car is on the way' : d.status === 'arrived' ? 'Your car is here' : esc(d.statusLabel)}</h1><p class="muted small">${esc(d.company.name)} · ${esc(d.ref)}</p></div>${pill(d)}</div>
        ${d.live ? (tg.on ? trackInfo(d.live, d.pickup, '<div class="tm-slot"></div>') : trackMap(d.live, d.pickup)) : `<div class="panel muted">${done ? (d.status === 'cancelled' ? 'This trip was cancelled.' : 'Your chauffeur has picked you up. Enjoy the ride.') : 'Tracking starts when your chauffeur sets off.'}</div>`}
        ${d.driver ? `<div class="panel">${chauffeurCard(d.driver, d.vehicle)}</div>` : ''}
        <div class="panel"><dl class="kv">${!d.driver && d.vehicle ? `<dt>Vehicle</dt><dd>${esc(carLine(d.vehicle))}</dd>${d.vehicle.plate ? `<dt>Plate</dt><dd class="mono">${esc(d.vehicle.plate)}</dd>` : ''}` : ''}
          <dt>Pickup</dt><dd>${esc(d.pickup)}</dd><dt>Time</dt><dd>${esc(fmtDT(d.pickupAt))}</dd></dl></div>
        ${d.canCall || (d.driver && d.driver.phone) ? `<button class="btn primary" type="button" id="tk-call">Call your chauffeur</button>` : ''}
        ${d.chat ? `<div class="panel stack" style="gap:8px"><b>Message your chauffeur</b><div class="tk-chat-slot"></div></div>` : ''}
        ${d.company.phone ? `<a class="btn" href="tel:${esc(d.company.phone.replace(/[^\d+]/g, ''))}">Call ${esc(d.company.name)}</a>` : ''}
      </div>`;
      const kc = $('#tk-call', v); if (kc) kc.onclick = () => (d.canCall ? appCall(kc, 'public.trackCall', { token }, d.driver && d.driver.phone) : (location.href = 'tel:' + d.driver.phone.replace(/[^\d+]/g, '')));
      // The message box lives outside the page refresh, so typing isn't lost.
      const cs = $('.tk-chat-slot', v);
      if (cs) { if (!tk.chat) { tk.chatEl = document.createElement('div'); tk.chat = mountChat(tk.chatEl, { me: 'passenger', other: 'your chauffeur', call: (body) => api('public.trackChat', { token, body }) }); } cs.appendChild(tk.chatEl); }

      return d;
    };
    // With a Google Maps key the passenger gets a real street map: the car at
    // the driver's live GPS spot and the pickup pin. The map survives refreshes.
    const tg = { on: false }, tk = {};
    const info = await getLive();
    if (!DEMO && info.mapsKey) { try { await loadGoogle(info.mapsKey); tg.on = true; } catch (e) { tg.on = false; } }
    const paint = (d) => {
      const slot = d && d.live && tg.on && $('#view .tm-slot');
      if (!slot) return;
      const g = window.google.maps, L = d.live, showCar = !L.arrived && L.source === 'gps';
      if (!tg.map) {
        tg.div = document.createElement('div'); tg.div.className = 'tm-google';
        tg.map = new g.Map(tg.div, { center: L.to, zoom: 13, mapTypeControl: false, streetViewControl: false, fullscreenControl: false });
        tg.pin = new g.Marker({ map: tg.map, title: 'Pickup' });
        tg.car = new g.Marker({ map: null, title: 'Your chauffeur', icon: { path: g.SymbolPath.CIRCLE, scale: 10, fillColor: '#1a73e8', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3 } });
        tg.fit = true;
      }
      slot.appendChild(tg.div);
      tg.pin.setPosition(L.to);
      tg.car.setMap(showCar ? tg.map : null);
      if (showCar) tg.car.setPosition(L.pos);
      const seen = tg.map.getBounds();
      if (tg.fit || (showCar && seen && !seen.contains(L.pos))) {
        if (showCar) { const bd = new g.LatLngBounds(); bd.extend(L.to); bd.extend(L.pos); tg.map.fitBounds(bd, 50); } else { tg.map.setCenter(L.to); tg.map.setZoom(15); }
        tg.fit = false;
      }
    };
    const refresh = async () => { const d = await load(); paint(d); };
    current = { poll: true, refresh };
    await refresh();
  }

  // ---- Passenger review page (#review.<token>) ------------------------------
  async function viewReview(token) {
    current = null;
    let d;
    try { d = await api('public.review', { token }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Review link not found</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    const keep = session; session = { company: d.company, user: null }; brandTitle(d.company, 'Rate your ride');
    const v = shell({ narrow: true });
    session = keep;
    const thanks = (n) => `<div class="panel stack" style="text-align:center"><span class="stars" style="font-size:32px">${stars(n)}</span><h2>Thank you${d.passengerName ? ', ' + esc(d.passengerName) : ''}!</h2><p class="muted">Your feedback goes straight to the ${esc(d.company.name)} team.</p></div>`;
    v.innerHTML = `<div class="stack">
      <div><h1 style="font-size:24px">How was your ride?</h1><p class="muted small">${esc(d.company.name)} · ${esc(d.ref)} · ${esc(fmtDT(d.pickupAt))}</p></div>
      <div class="panel small"><dl class="kv"><dt>From</dt><dd>${esc(d.pickup)}</dd>${d.dropoff ? `<dt>To</dt><dd>${esc(d.dropoff)}</dd>` : ''}${d.driver ? `<dt>Chauffeur</dt><dd>${esc(d.driver.name)}</dd>` : ''}</dl></div>
      ${d.sites && d.sites.length ? `<div class="panel stack" style="text-align:center;gap:10px"><b>Leave a public review</b><span class="small muted">Choose one. It takes about a minute and helps ${esc(d.company.name)} a lot.</span><div class="stack" style="gap:8px">${d.sites.map((x) => `<a class="btn primary big" href="${esc(x.url)}" target="_blank" rel="noopener">Review on ${esc(x.name)}</a>`).join('')}</div></div>${d.private === false ? '' : '<p class="small muted" style="text-align:center;margin:0">Or tell us privately:</p>'}` : ''}
      <div id="rv">${d.private === false ? `<div class="panel stack" style="text-align:center"><h2>Thank you${d.passengerName ? ', ' + esc(d.passengerName) : ''}!</h2><p class="muted">Thank you for riding with ${esc(d.company.name)}. We hope to see you again soon.</p></div>` : d.rating ? thanks(d.rating.stars) : `<form class="panel stack" id="rv-form" novalidate>
        <span class="label">Tap the stars</span>
        <div class="stars rate big" id="rv-stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-n="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}</div>
        <label class="field"><span>Anything to tell us? (optional)</span><textarea name="comment" maxlength="400" placeholder="${d.driver ? `What did ${esc(d.driver.name)} do well?` : 'Your comments'}"></textarea></label>
        <div id="rv-err"></div>
        <button class="btn primary big" type="submit">Send review</button></form>`}</div>
    </div>`;
    const f = $('#rv-form', v);
    if (!f) return;
    let picked = 0;
    const paint = () => $$('#rv-stars button', v).forEach((b) => b.classList.toggle('on', +b.dataset.n <= picked));
    $$('#rv-stars button', v).forEach((b) => { b.onclick = () => { picked = +b.dataset.n; paint(); }; });
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!picked) return showErr($('#rv-err', v), new Error('Tap 1 to 5 stars first.'));
      await busy($('button[type=submit]', f), async () => {
        try { await api('public.rate', { token, stars: picked, comment: f.comment.value }); $('#rv', v).innerHTML = thanks(picked); } catch (err) { showErr($('#rv-err', v), err); }
      });
    };
  }

  // ---- Card link (#card.<token>) ---------------------------------------------
  // The passenger adds or replaces the card for one ride, no login needed.
  // A company's terms and conditions, linked from its confirmation emails:
  // its own booking terms, then its cancellation, waiting and no-show rules.
  async function viewTerms(slug) {
    current = null;
    let info;
    try { info = await api('public.company', { slug }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Page unavailable</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    const keep = session; session = { company: info.company, user: null };
    const v = shell({ narrow: true });
    session = keep;
    const p = info.policy || {}, fee = (pct) => pct >= 100 ? 'the full fare' : `${pct}% of the fare`;
    const rules = [
      p.editHours ? `You can change your booking online until ${p.editHours} hours before pickup. After that, call us.` : '',
      p.cancelHours ? `Free cancellation until ${p.cancelHours} hours before pickup${p.cancelFeePct ? `; after that, cancelling costs ${fee(p.cancelFeePct)}` : ''}.` : (p.cancelFeePct ? `Cancelling costs ${fee(p.cancelFeePct)}.` : 'Rides can be cancelled free of charge.'),
      `Free waiting time: ${p.waitAirport} minutes after the flight lands for airport pickups, ${p.waitOther} minutes for other pickups. Waiting after that is charged at the posted rate.`,
      p.noShowFeePct ? `If the passenger doesn't show up, ${fee(p.noShowFeePct)} is charged.` : '',
      'Payment goes to the company, never to the chauffeur.',
    ].filter(Boolean);
    v.innerHTML = `<div class="stack">
      <div><h1 style="font-size:24px">${esc(info.company.name)} Terms and Conditions</h1><p class="muted small">For rides booked with ${esc(info.company.name)}${info.company.phone ? ` · ${esc(info.company.phone)}` : ''}${info.company.email ? ` · ${esc(info.company.email)}` : ''}</p></div>
      ${info.terms ? `<div class="panel"><h2>Booking terms</h2><div class="small" style="white-space:pre-line">${esc(info.terms)}</div></div>` : ''}
      <div class="panel"><h2>Cancellation, waiting and no-shows</h2><ul class="small" style="margin:0;padding-left:18px">${rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>
      <p class="small muted">Booking and text messages are handled by LimoRelay: see the <a href="terms.html" target="_blank" rel="noopener">LimoRelay Terms &amp; Conditions</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</p>
      <div><a class="btn" href="#book.${esc(info.company.slug)}">Book a ride</a></div>
    </div>`;
  }
  // Public page that shows (and takes) the ride-text opt-in, for customers and
  // for Twilio's A2P campaign review. The same box is on every booking form.
  // ---- Outside affiliate pages (no login) -----------------------------------
  // For companies not on LimoRelay (for example ones on Limo Anywhere).
  // #aff.<token>: answer a trip we sent them, add the chauffeur, press status.
  // #affsend.<key>: send us a trip. #affin.<token>: status of a trip they sent.
  const pubShell = (company, what, key) => {
    const old = $('#view'); if (key && old && old.dataset.pub === key) return old;
    const keep = session; session = { company, user: null }; brandTitle(company, what); const v = shell({ narrow: true }); session = keep;
    if (key) v.dataset.pub = key; return v;
  };
  const badLink = (title, e) => { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>${esc(title)}</h2><p class="muted">${esc(e.message)}</p></div>`; current = null; };
  // "Label: value" lines -> a tidy list.
  const sheetKv = (text) => `<dl class="kv afsheet">${String(text || '').split('\n').filter((l) => l.trim()).map((l) => { const i = l.indexOf(': '); if (i <= 0) return `<dt></dt><dd>${esc(l)}</dd>`;
    const k = l.slice(0, i), val = l.slice(i + 2);
    // Addresses open in the maps app with one tap (Dawit 2026-12-13).
    if (/^(Pickup Address|Destination|Stop \d+)$/.test(k)) { const m = val.match(/^(.*?)( \(wait \d+ min\))?$/); return `<dt>${esc(k)}</dt><dd><a class="addr" href="${esc(mapsShow(m[1]))}" target="_blank" rel="noopener" title="Open in Maps">${esc(m[1])}<span class="addr-go">Map</span></a>${esc(m[2] || '')}</dd>`; }
    return `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`; }).join('')}</dl>`;
  const mapA = (x) => `<a class="addr" href="${esc(mapsShow(x))}" target="_blank" rel="noopener" title="Open in Maps">${esc(x)}<span class="addr-go">Map</span></a>`;
  const AFF_NEXT = { en_route: 'On the way', arrived: 'Arrived at pickup', on_board: 'Passenger in car', completed: 'Trip done' };

  async function viewAff(token) {
    current = null;
    // Live GPS from the chauffeur's phone browser, with their permission. It runs
    // from On the way until Trip done, only while this page stays open.
    const g = { watch: null, lastSent: 0, sentAt: null, lock: null, denied: false };
    const gpsLine = () => { const el = $('#af-gpsline'); if (!el) return; el.innerHTML = g.watch != null ? `<span class="gpsdot on"></span> Location on${g.sentAt ? ` · sent ${esc(fmtTime(g.sentAt))}` : ' · waiting for GPS'}` : `<span class="gpsdot"></span> Location off${g.denied ? '. It is blocked: allow location for this site in the phone settings, then press Turn on location.' : ''}`; const b = $('#af-gpson'); if (b) b.hidden = g.watch != null; };
    const stopGps = () => {
      if (g.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(g.watch);
      g.watch = null; clearInterval(g.beat); clearTimeout(g.timer); g.timer = null; if (g.lock) { g.lock.release().catch(() => {}); g.lock = null; } gpsLine();
    };
    const startGps = () => {
      if (g.watch != null) return;
      if (!navigator.geolocation) { toast('This phone cannot share its location.', true); return; }
      g.denied = false;
      // Newest fix goes out at most every 15 s, and again each minute while parked.
      const send = () => {
        g.timer = null;
        const c = g.latest; if (!c || g.watch == null) return;
        g.lastSent = Date.now();
        api('public.affLocation', { token, lat: c.latitude, lng: c.longitude, accuracy: c.accuracy })
          .then((r) => { if (r && r.stop) stopGps(); else { g.sentAt = new Date().toISOString(); gpsLine(); } }).catch(() => {});
      };
      g.beat = setInterval(() => { if (Date.now() - g.lastSent > 55000) send(); }, 15000);
      g.watch = navigator.geolocation.watchPosition((p) => {
        g.latest = p.coords;
        const wait = 15000 - (Date.now() - g.lastSent);
        if (wait <= 0) send(); else if (!g.timer) g.timer = setTimeout(send, wait);
      }, (e) => { if (!e || e.code !== 1) return; /* no fix yet: keep waiting */ g.denied = true; stopGps(); toast('Location is blocked on this phone.', true); }, { enableHighAccuracy: true, maximumAge: 10000 });
      // Keep the screen on so the browser keeps sending.
      try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { g.lock = l; }).catch(() => {}); } catch (e) { /* not supported */ }
      gpsLine();
    };
    document.addEventListener('visibilitychange', () => { if (!document.hidden && g.watch != null && navigator.wakeLock && !g.lock) navigator.wakeLock.request('screen').then((l) => { g.lock = l; }).catch(() => {}); });
    let last = '', autoTried = false;
    const load = async (msg, silent) => {
      let d;
      try { d = await api('public.affTrip', { token }); } catch (e) { if (silent) return; stopGps(); return badLink('Trip link not working', e); }
      const sig = JSON.stringify(d); if (silent && sig === last) return; last = sig;
      const drv = d.driverView;
      const v = pubShell(d.company, drv ? `Chauffeur · ${d.ref}` : `Trip ${d.ref}`, 'aff.' + token);
      const co = d.company.name, st = d.offerStatus, ch = d.chauffeur || {};
      const live = st === 'accepted';
      const head = live ? (d.tripLabel || 'Accepted') : d.offerLabel;
      const gpsPhase = live && (d.gpsWanted || d.next === 'en_route');
      const statusPanel = `<div class="panel stack"><h2>Trip status</h2>
            <p>Now: <b>${esc(d.tripLabel)}</b></p>
            ${!ch.name ? '<p class="small muted">Add the chauffeur first.</p>' : d.next ? `<div><button class="btn primary big" type="button" id="af-next" data-st="${esc(d.next)}">${esc(AFF_NEXT[d.next] || d.next)}</button></div>` : ''}
            ${d.tripStatus === 'arrived' ? (d.noShowAsk ? `<p class="small">No-show sent to ${esc(co)}. Please keep waiting until they confirm.</p>` : '<div><button class="btn danger" type="button" id="af-ns">Passenger is a no-show</button></div>') : ''}
            ${ch.name && gpsPhase ? `<div class="gpsbox stack"><b>Live location</b>
              <span class="small">${d.next === 'en_route' ? 'When you press On the way, your phone asks to share its location. Please allow it. ' : ''}${esc(co)} and the passenger see the car on a map from On the way until Trip done. Keep this page open on the chauffeur's phone; it stops when the trip is done or the page is closed.</span>
              <span class="small" id="af-gpsline"></span>
              ${d.gpsWanted ? '<div><button class="btn sm" type="button" id="af-gpson">Turn on location</button></div>' : ''}</div>` : ''}
          </div>`;
      const chForm = `<div class="panel stack"><h2>Chauffeur and vehicle</h2><p class="small muted">We send these to our passenger.</p>
          <form id="af-ch" class="stack" novalidate>
            <div class="grid2"><label class="field"><span>Chauffeur name</span><input name="name" value="${esc(ch.name || '')}"></label>
              <label class="field"><span>Chauffeur mobile</span><input name="phone" type="tel" value="${esc(ch.phone || '')}"></label></div>
            <div class="grid3"><label class="field"><span>Vehicle</span><input name="vehicle" placeholder="Black Cadillac Escalade" value="${esc(ch.vehicle || '')}"></label>
              <label class="field"><span>License plate</span><input name="plate" value="${esc(ch.plate || '')}"></label>
              <label class="field"><span>Color</span><input name="color" value="${esc(ch.color || '')}"></label></div>
            <div id="af-cherr"></div>
            <div><button class="btn ${ch.name ? '' : 'primary'}" type="submit">${ch.name ? 'Update chauffeur' : 'Save chauffeur'}</button></div></form></div>`;
      const drvLink = live && ch.name && !drv && st === 'accepted' && d.tripStatus !== 'completed' ? `<div class="panel stack"><h2>Chauffeur's own link</h2>
          <p class="small muted">Text the chauffeur a link for their phone. They press On the way, Arrived and Done there and share their live location. No login.</p>
          <div class="row"><input class="input grow" id="af-dphone" type="tel" value="${esc(ch.phone || '')}" placeholder="Chauffeur mobile"><button class="btn primary" type="button" id="af-dsend">Text the link</button></div>
          ${d.driverLink ? `<div class="row"><input class="input grow mono small" id="af-dlink" readonly value="${esc(d.driverLink)}"><button class="btn sm" type="button" id="af-dcopy">Copy</button></div>` : ''}</div>` : '';
      v.innerHTML = `<div class="stack affpage">
        <div class="spread"><div><h1 style="font-size:24px">${drv ? `Chauffeur page · ${esc(d.ref)}` : `Trip ${esc(d.ref)} from ${esc(co)}`}</h1><p class="muted small">${drv ? `${esc(co)} · ` : ''}${[d.company.phone, drv ? '' : d.company.email].filter(Boolean).map(esc).join(' · ')}</p></div><span class="pill ${st === 'offered' ? 's-assigned' : live ? 's-en_route' : st === 'completed' ? 's-completed' : 's-cancelled'}">${esc(head)}</span></div>
        ${msg ? `<div class="note">${esc(msg)}</div>` : ''}
        ${!drv && d.changeAt && !d.gotItAt && (live || st === 'offered') ? `<div class="warnbox stack"><b>${esc(co)} changed this trip</b><span>Check the details below, then press Got it.</span><div><button class="btn primary" type="button" id="af-got">Got it</button></div></div>` : ''}
        ${drv && live ? statusPanel : ''}
        ${d.sheet ? `<div class="panel">${sheetKv(d.sheet)}${d.note ? `<div class="note" style="margin-top:10px">“${esc(d.note)}”</div>` : ''}</div>` : ''}
        ${st === 'offered' && !drv ? `<div class="panel stack"><h2>Can you cover this trip?</h2>
          <p class="small muted">Please answer by ${esc(d.answerByText || fmtDT(d.answerBy))}. You are paid <b>${money(d.rate)}</b>.</p>
          <label class="field"><span>Your confirmation number <span class="faint">(optional)</span></span><input id="af-conf" maxlength="40" autocomplete="off"></label>
          <div><button class="btn primary big" type="button" id="af-yes">Accept trip</button></div>
          <div class="row"><input class="input grow" id="af-reason" placeholder="Reason if you decline (optional)"><button class="btn" type="button" id="af-no">Decline</button></div></div>` : ''}
        ${live && !drv ? (ch.name ? statusPanel + drvLink + chForm : chForm + statusPanel) : ''}
        ${d.canExtras && !drv ? `<div class="panel stack"><h2>Extra charges</h2>
          ${d.extras && d.extras.approved ? `<p class="small">Approved by ${esc(co)}: ${money(d.extras.amount)}.</p>` : `<p class="small muted">${d.extras ? `Sent: ${money(d.extras.amount)}. ${esc(co)} will approve it.` : 'Extra wait, tolls or parking, if any.'}</p>
          <form id="af-x" class="stack" novalidate><div class="grid3">
            <label class="field"><span>Extra wait (min)</span><input name="waitMin" type="number" min="0" value="${d.extras ? d.extras.waitMin : 0}"></label>
            <label class="field"><span>Tolls ($)</span><input name="tolls" type="number" min="0" step="0.01" value="${d.extras ? d.extras.tolls : 0}"></label>
            <label class="field"><span>Parking ($)</span><input name="parking" type="number" min="0" step="0.01" value="${d.extras ? d.extras.parking : 0}"></label></div>
            <label class="field"><span>Note</span><input name="note" maxlength="300" value="${esc(d.extras ? d.extras.note : '')}"></label>
            <div id="af-xerr"></div><div><button class="btn" type="submit">${d.extras ? 'Update extras' : 'Send extras'}</button></div></form>`}</div>` : ''}
        ${st === 'completed' && (drv || !d.canExtras) ? '<div class="panel muted">Trip completed. Thank you.</div>' : ''}
        ${['declined', 'expired', 'cancelled'].includes(st) ? `<div class="panel muted">${st === 'declined' ? 'You declined this trip.' : st === 'expired' ? 'The answer time passed, so the trip went back to ' + esc(co) + '.' : esc(co) + ' cancelled this trip. You do not need to cover it.'}</div>` : ''}
        ${d.company.phone ? `<a class="btn" href="tel:${esc(d.company.phone.replace(/[^\d+]/g, ''))}">Call ${esc(co)}</a>` : ''}
      </div>`;
      const act = (btn, method, args, okMsg, errEl) => busy(btn, async () => {
        try { await api(method, { token, ...args }); load(okMsg); } catch (e) { if (errEl) showErr(errEl, e); else toast(e.message, true); }
      });
      const yes = $('#af-yes', v); if (yes) yes.onclick = () => act(yes, 'public.affAnswer', { accept: true, confirmNo: $('#af-conf', v).value }, 'Accepted. Add the chauffeur below.');
      const no = $('#af-no', v); if (no) no.onclick = () => { if (!no.dataset.armed) { no.dataset.armed = '1'; no.textContent = 'Click again to decline'; return; } act(no, 'public.affAnswer', { accept: false, reason: $('#af-reason', v).value }, 'Declined. Thank you for answering.'); };
      const got = $('#af-got', v); if (got) got.onclick = () => act(got, 'public.affGotIt', {}, `Thanks. ${co} can see you have the change.`);
      const chf = $('#af-ch', v); if (chf) chf.onsubmit = (e) => { e.preventDefault(); act($('button[type=submit]', chf), 'public.affChauffeur', formData(chf), 'Chauffeur saved. We told our passenger.', $('#af-cherr', v)); };
      const nx = $('#af-next', v); if (nx) nx.onclick = () => {
        if (nx.dataset.st === 'en_route') startGps(); // asks the phone for permission on this tap
        act(nx, 'public.affStatus', { status: nx.dataset.st }, `${AFF_NEXT[nx.dataset.st]}: saved.`);
      };
      const ns = $('#af-ns', v); if (ns) ns.onclick = () => { if (!ns.dataset.armed) { ns.dataset.armed = '1'; ns.textContent = 'Click again to report a no-show'; return; } act(ns, 'public.affNoShow', {}, `Sent to ${co}. Keep waiting until they confirm.`); };
      const xf = $('#af-x', v); if (xf) xf.onsubmit = (e) => { e.preventDefault(); act($('button[type=submit]', xf), 'public.affExtras', formData(xf), `Extras sent to ${co}.`, $('#af-xerr', v)); };
      const gon = $('#af-gpson', v); if (gon) gon.onclick = startGps;
      const ds = $('#af-dsend', v); if (ds) ds.onclick = () => act(ds, 'public.affDriverLink', { phone: $('#af-dphone', v).value }, 'Link texted to the chauffeur.');
      const dc = $('#af-dcopy', v); if (dc) dc.onclick = async () => { const inp = $('#af-dlink', v); try { await navigator.clipboard.writeText(inp.value); toast('Link copied.'); } catch (e) { inp.select(); toast('Press Ctrl+C or ⌘C to copy.'); } };
      if (!d.gpsWanted) { if (g.watch != null) stopGps(); }
      else if (g.watch == null && !autoTried && navigator.permissions) {
        // Page reopened mid-trip: carry on sharing if the phone already allowed it.
        autoTried = true;
        navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted') startGps(); }).catch(() => {});
      }
      gpsLine();
      current = { poll: true, refresh: () => load('', true) };
    };
    load();
  }

  async function viewAffSend(key) {
    current = null;
    let info;
    try { info = await api('public.affSendInfo', { key }); } catch (e) { return badLink('Link not working', e); }
    const co = info.company.name;
    const keep = session; session = { company: info.company, user: null }; brandTitle(info.company, `Send a trip to ${co}`); const v = shell({}); session = keep;
    const draw = () => {
      v.innerHTML = `<div class="stack">
        <div><h1 style="font-size:24px">Send a trip to ${esc(co)}</h1><p class="muted small">For ${esc(info.affiliate)}. No login needed. Keep this link private.</p></div>
        <div class="panel"><label class="field"><span>Your reference number <span class="faint">(optional)</span></span><input id="as-ref" maxlength="40" autocomplete="off" placeholder="Your confirmation number for this trip"></label>
          <p class="small muted" style="margin:6px 0 0">The price shown is ${esc(co)}'s rate. It is billed to your account. We confirm each trip by email.</p></div>
        <div id="as-form" class="affsend"></div></div>`;
      bookingForm($('#as-form', v), {
        info: { rates: info.rates, addons: info.addons, vehicleTypes: info.vehicleTypes, company: info.company }, mode: 'dispatch', submitLabel: 'Send trip', payNote: `Billed to ${info.affiliate}'s account with ${co}.`,
        quoteFn: (b) => api('public.quote', { slug: info.slug, booking: b }),
        onSubmit: async (b) => {
          const r = await api('public.affSend', { key, booking: b, theirRef: $('#as-ref', v).value });
          v.innerHTML = `<div class="stack"><div class="panel stack"><h2>Thank you. ${esc(co)} received ${r.trips.length === 1 ? 'your trip' : r.trips.length + ' trips'}.</h2>
            <p class="small muted">We confirm by email. You can follow each trip here:</p>
            <ul class="stack" style="padding-left:18px;margin:0">${r.trips.map((t) => `<li><b class="mono">${esc(t.ref)}</b> · ${esc(fmtDT(t.pickupAt))} · ${esc(t.pickup)} · ${money(t.total)}<br><a href="${esc(t.statusLink)}">Trip status page</a></li>`).join('')}</ul>
            <div><button class="btn" type="button" id="as-again">Send another trip</button></div></div></div>`;
          $('#as-again', v).onclick = draw;
          window.scrollTo(0, 0);
        },
      });
    };
    draw();
  }

  async function viewAffIn(token) {
    current = null;
    let last = '';
    const load = async (silent) => {
      let d;
      try { d = await api('public.affInTrip', { token }); } catch (e) { if (!silent) badLink('Trip link not working', e); return; }
      const sig = JSON.stringify(d); if (silent && sig === last) return; last = sig;
      const v = pubShell(d.company, `Trip ${d.ref}`, 'affin.' + token);
      v.innerHTML = `<div class="stack">
        <div class="spread"><div><h1 style="font-size:24px">${esc(d.state)}</h1><p class="muted small">${esc(d.company.name)} · our ref ${esc(d.ref)}${d.theirRef ? ` · your ref ${esc(d.theirRef)}` : ''}</p></div><span class="pill s-${d.pending ? 'assigned' : esc(d.status)}">${esc(d.state)}</span></div>
        <div class="panel"><dl class="kv"><dt>Passenger</dt><dd>${esc(d.passengerName || '')}</dd><dt>Pickup</dt><dd>${esc(fmtDT(d.pickupAt))}<br>${mapA(d.pickup)}</dd>${d.dropoff ? `<dt>Drop-off</dt><dd>${mapA(d.dropoff)}</dd>` : ''}<dt>Price</dt><dd>${money(d.total)}</dd></dl></div>
        ${d.driver || d.vehicle ? `<div class="panel"><dl class="kv">${d.driver ? `<dt>Chauffeur</dt><dd>${esc(d.driver.name)}${d.driver.phone ? ` · <a href="tel:${esc(d.driver.phone.replace(/[^\d+]/g, ''))}">${esc(d.driver.phone)}</a>` : ''}</dd>` : ''}${d.vehicle ? `<dt>Vehicle</dt><dd>${esc([d.vehicle.color, d.vehicle.name].filter(Boolean).join(' '))}${d.vehicle.plate ? ` · <span class="mono">${esc(d.vehicle.plate)}</span>` : ''}</dd>` : ''}</dl></div>` : ''}
        ${d.track ? `<a class="btn primary" href="${esc(d.track)}">Live map</a>` : ''}
        ${d.company.phone ? `<a class="btn" href="tel:${esc(d.company.phone.replace(/[^\d+]/g, ''))}">Call ${esc(d.company.name)}</a>` : ''}
      </div>`;
      current = { poll: true, refresh: () => load(true) };
    };
    load();
  }

  async function viewSms(slug) {
    current = null;
    let info;
    try { info = await api('public.company', { slug }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Page unavailable</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    const keep = session; session = { company: info.company, user: null };
    const v = shell({ narrow: true });
    session = keep;
    const n = info.company.name;
    v.innerHTML = `<div class="stack">
      <div><h1 style="font-size:24px">Ride text messages from ${esc(n)}</h1><p class="muted small">${info.company.phone ? esc(info.company.phone) + ' · ' : ''}${info.company.email ? esc(info.company.email) : ''}</p></div>
      <div class="panel stack"><p>When you book a ride on our <a href="#book.${esc(slug)}">booking page</a>, you can choose to get text messages about your ride. The box is next to the mobile number and is never ticked for you. You can also sign up here.</p>
        <form id="so" class="stack" novalidate>
          <div class="grid2"><label class="field"><span>Your name</span><input name="name" autocomplete="name"></label>
            <label class="field"><span>Mobile</span><input name="phone" type="tel" autocomplete="tel" placeholder="(206) 555-0100"></label></div>
          ${smsConsent('so-sms', n)}
          <div id="so-err"></div>
          <div><button class="btn brand" type="submit">Sign up for ride texts</button></div>
        </form></div>
      <div class="panel stack"><h2>What we send</h2><ul class="small" style="margin:0;padding-left:18px">
        <li>Booking confirmations and changes</li><li>A reminder before pickup</li><li>Your chauffeur's name, car and live updates (on the way, about 10 minutes away, arrived)</li><li>Replies to your questions about a ride</li></ul>
        <p class="small muted">No marketing messages. Message frequency varies with your bookings. Msg &amp; data rates may apply. Reply STOP to cancel, HELP for help. Consent is not required to book. See our ${privacyLink()} and ${termsLink()}.</p></div>
    </div>`;
    $('#so', v).onsubmit = (e) => {
      e.preventDefault();
      const f = formData(e.target);
      busy($('button[type=submit]', e.target), async () => {
        try { await api('public.smsOptIn', { slug, name: f.name, phone: f.phone, smsOk: !!f.smsOk }); $('#so', v).outerHTML = `<p class="ok"><b>Thank you.</b> You'll get texts from ${esc(n)} about your rides. Reply STOP any time to cancel.</p>`; }
        catch (err) { showErr($('#so-err', v), err); }
      });
    };
  }
  // "Send us a message" from the website widget: lands in the office Inbox and on the Leads board.
  async function viewWebMessage(slug) {
    current = null;
    let info;
    try { info = await api('public.company', { slug }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Page unavailable</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    const keep = session; session = { company: info.company, user: null };
    const v = shell({ narrow: true });
    session = keep;
    document.documentElement.style.setProperty('--brand', info.company.color);
    const n = info.company.name;
    v.innerHTML = `<div class="stack"><div><h1 style="font-size:22px">Send ${esc(n)} a message</h1><p class="muted small">Questions about a ride, a price or an event. We answer by text or email.</p></div>
      <form id="wm" class="panel stack" novalidate>
        <label class="field"><span>Your name</span><input name="name" autocomplete="name"></label>
        <div class="grid2"><label class="field"><span>Mobile</span><input name="phone" type="tel" autocomplete="tel" placeholder="(206) 555-0100"></label>
          <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email"></label></div>
        <label class="field"><span>Message</span><textarea name="message" rows="4" maxlength="1000"></textarea></label>
        ${smsConsent('wm-sms', n)}
        <div id="wm-err"></div>
        <div><button class="btn brand" type="submit">Send message</button></div></form></div>`;
    $('#wm', v).onsubmit = (e) => {
      e.preventDefault();
      const f = formData(e.target);
      busy($('button[type=submit]', e.target), async () => {
        try { await api('public.webMessage', { slug, name: f.name, phone: f.phone, email: f.email, message: f.message, smsOk: !!f.smsOk }); $('#wm', v).outerHTML = `<div class="panel"><p class="ok"><b>Thank you, we got your message.</b> ${esc(n)} will get back to you soon${info.company.phone ? `. In a hurry? Call <a href="tel:${esc(info.company.phone)}">${esc(fmtPhone(info.company.phone))}</a>` : ''}.</p></div>`; }
        catch (err) { showErr($('#wm-err', v), err); }
      });
    };
  }
  async function viewCard(token) {
    current = null;
    let d;
    try { d = await api('public.cardInfo', { token }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Card link not found</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    const keep = session; session = { company: d.company, user: null }; brandTitle(d.company, 'Add your card');
    const v = shell({ narrow: true });
    session = keep;
    document.documentElement.style.setProperty('--brand', d.company.color);
    const draw = (msg) => {
      const stripe = d.company.payMode === 'stripe';
      const state = d.failed ? `<div class="note warn">Your card ending ${esc(d.card ? d.card.last4 : '')} was declined for ${money(d.failed.amount)}. Add another card and we'll try again straight away.</div>`
        : d.closed ? `<div class="note">This ride is closed${d.paid > 0 ? `. ${money(d.paid)} was charged to ${esc(cardName(d.card))}` : ''}.</div>`
        : d.card ? `<div class="note ok">${esc(cardName(d.card))} is on file for this ride. ${d.fareCharged ? `${money(d.paid)} has been charged.` : `The fare is charged ${esc(fmtDT(d.chargeAt))}.`}</div>` : '';
      v.innerHTML = `<div class="stack">
        <div><h1 style="font-size:24px">${d.card && !d.failed ? 'Your card for this ride' : 'Add a card for your ride'}</h1><p class="muted small">${esc(d.company.name)} · ${esc(d.ref)} · ${esc(fmtDT(d.pickupAt))}</p></div>
        ${msg ? `<div class="note ok">${esc(msg)}</div>` : ''}
        <div class="panel small"><dl class="kv"><dt>Passenger</dt><dd>${esc(d.passengerName || '')}</dd><dt>From</dt><dd>${esc(d.pickup)}</dd>${d.dropoff ? `<dt>To</dt><dd>${esc(d.dropoff)}</dd>` : ''}<dt>Ride</dt><dd>${esc(d.service)}, ${esc(d.vehicleType)}</dd><dt>Fare</dt><dd class="num">${money(d.total)}</dd></dl></div>
        ${state}
        ${d.closed ? '' : `<form class="panel stack" id="cd-form" novalidate>
          <p class="small muted">${d.fareCharged ? 'The fare is already paid.' : d.chargeWhen === 'booking' ? `The ${money(d.balance > 0 ? d.balance : d.total)} fare is charged as soon as you save the card.` : new Date(d.chargeAt).getTime() <= Date.now() ? `Pickup is less than ${d.chargeHours} hours away, so the ${money(d.balance > 0 ? d.balance : d.total)} fare is charged as soon as you save the card.` : `Nothing is charged now. The fare goes on this card ${d.chargeHours} hours before pickup (${esc(fmtDT(d.chargeAt))}).`} Extras like waiting time, an added stop or a new destination go on the same card after the ride.</p>
          ${stripe ? '<p class="small muted">You\'ll enter your card on a secure payment page, then come straight back here.</p>' : `
          <label class="field"><span>Card number</span><input name="number" class="mono" inputmode="numeric" autocomplete="cc-number" value="4242 4242 4242 4242"></label>
          <label class="field"><span>Expiry (MM/YY)</span><input name="exp" class="mono" autocomplete="cc-exp" value="12/30"></label>
          ${d.company.payMode === 'demo' ? '<p class="small faint">Demo: no real card is charged; a card ending 0341 shows a decline.</p>' : ''}`}
          <div id="cd-err"></div>
          <button class="btn brand big" type="submit">${d.card ? 'Save new card' : 'Save card'}</button></form>`}
      </div>`;
      const f = $('#cd-form', v);
      if (!f) return;
      f.onsubmit = async (e) => {
        e.preventDefault();
        await busy($('button[type=submit]', f), async () => {
          try {
            if (stripe) { const r = await payApi('checkout', { kind: 'card', token }); await payGo(r.url); }
            d = await api('public.saveCard', { token, card: formData(f) });
            draw(d.failed ? '' : `Card saved.${d.fareCharged ? ` ${money(d.paid)} charged.` : ''}`);
          } catch (err) { showErr($('#cd-err', v), err); }
        });
      };
    };
    draw('');
  }

  // A company account's backup card: the billing contact adds it from this link.
  async function viewAcctCard(token) {
    current = null;
    let d;
    try { d = await api('public.acctCardInfo', { token }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Card link not found</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    const keep = session; session = { company: d.company, user: null }; brandTitle(d.company, 'Backup card');
    const v = shell({ narrow: true });
    session = keep;
    document.documentElement.style.setProperty('--brand', d.company.color);
    const draw = (msg) => {
      const stripe = d.company.payMode === 'stripe';
      v.innerHTML = `<div class="stack">
        <div><h1 style="font-size:24px">Backup card for ${esc(d.account)}</h1><p class="muted small">${esc(d.company.name)}</p></div>
        ${msg ? `<div class="note ok">${esc(msg)}</div>` : ''}
        ${d.card ? `<div class="note ok">${esc(cardName(d.card))} is on file.</div>` : ''}
        <form class="panel stack" id="ac-form" novalidate>
          <p class="small muted">Nothing is charged now. You still get your invoices as usual. ${esc(d.company.name)} only uses this card if an invoice goes unpaid.</p>
          ${stripe ? '<p class="small muted">You\'ll enter the card on a secure payment page, then come straight back here.</p>' : `
          <label class="field"><span>Card number</span><input name="number" class="mono" inputmode="numeric" autocomplete="cc-number" value="4242 4242 4242 4242"></label>
          <label class="field"><span>Expiry (MM/YY)</span><input name="exp" class="mono" autocomplete="cc-exp" value="12/30"></label>
          ${d.company.payMode === 'demo' ? '<p class="small faint">Demo: no real card is charged; a card ending 0341 shows a decline.</p>' : ''}`}
          <div id="ac-err"></div>
          <button class="btn brand big" type="submit">${d.card ? 'Save new card' : 'Save card'}</button></form></div>`;
      const f = $('#ac-form', v);
      f.onsubmit = async (e) => {
        e.preventDefault();
        await busy($('button[type=submit]', f), async () => {
          try {
            if (stripe) { const r = await payApi('checkout', { kind: 'acctcard', token }); await payGo(r.url); }
            d = await api('public.saveAcctCard', { token, card: formData(f) });
            draw('Card saved. Thank you.');
          } catch (err) { showErr($('#ac-err', v), err); }
        });
      };
    };
    draw('');
  }

  // An invoice the customer pays online from the emailed link (#inv.<token>).
  async function viewInvoicePay(token) {
    current = null;
    let d;
    try { d = await api('public.invoicePay', { token }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Invoice link not found</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    const keep = session; session = { company: d.company, user: null }; brandTitle(d.company, 'Invoice');
    const v = shell({ narrow: true });
    session = keep;
    document.documentElement.style.setProperty('--brand', d.company.color);
    const draw = (msg) => {
      const i = d.invoice, stripe = d.company.payMode === 'stripe';
      v.innerHTML = `<div class="stack">
        ${d.company.logo ? `<img src="${esc(d.company.logo)}" alt="${esc(d.company.name)}" style="max-width:180px;max-height:90px;object-fit:contain">` : ''}
        <div><h1 style="font-size:24px">Invoice ${esc(i.number)}</h1><p class="muted small">${esc(d.company.name)}${i.billTo ? ` · for ${esc(i.billTo)}` : ''}</p></div>
        ${msg ? `<div class="note ok">${esc(msg)}</div>` : ''}
        ${i.extra ? `<p class="small" style="margin:0">This invoice is for ${esc(i.what || 'extra charges')} on your completed ride. It is separate from the fare you booked.${i.note ? ` ${esc(i.note)}` : ''}</p>` : ''}
        ${i.status === 'paid' && i.extra ? '<div class="note ok"><b>Paid. Thank you.</b></div>' : i.status === 'paid' ? `<div class="note ok"><b>Paid. Thank you.</b> All ${i.lines.length} reservation${i.lines.length === 1 ? ' is' : 's are'} paid.</div>` : ''}
        <div class="panel stack" style="gap:0">${i.lines.map((l) => `<div class="spread" style="padding:10px 0;border-bottom:1px solid var(--line);gap:12px;align-items:flex-start"><div><b class="mono">${esc(l.ref)}</b> <span class="small muted">${esc(l.date)}</span><div class="small">${esc(l.route)}</div><div class="small faint">${esc(l.passenger)} · ${esc(l.vehicle)}</div></div><b class="num nowrap">${money(l.amount)}</b></div>`).join('')}
          <div class="spread" style="padding:12px 0 0"><b>Total</b><b class="num" style="font-size:20px">${money(i.total)}</b></div></div>
        ${i.status === 'open' ? d.canPay ? `<form class="panel stack" id="ip-form" novalidate>
          ${i.extra ? '' : '<div class="note warn" style="background:#d32f2f;color:#fff;border-color:#d32f2f"><b>Your booking is not valid until payment is submitted.</b></div>'}
          ${stripe ? '<p class="small muted">You\'ll pay on a secure payment page, then come straight back here.</p>' : `
          <label class="field"><span>Card number</span><input name="number" class="mono" inputmode="numeric" autocomplete="cc-number" value="4242 4242 4242 4242"></label>
          <label class="field"><span>Expiry (MM/YY)</span><input name="exp" class="mono" autocomplete="cc-exp" value="12/30"></label>
          ${d.company.payMode === 'demo' ? '<p class="small faint">Demo: no real card is charged; a card ending 0341 shows a decline.</p>' : ''}`}
          <div id="ip-err"></div>
          <button class="btn brand big" type="submit">Pay ${money(i.total)}</button></form>` : `<div class="note">To pay this invoice, call ${esc(d.company.name)}${d.company.phone ? ` at ${esc(d.company.phone)}` : ''}.</div>` : ''}
      </div>`;
      const f = $('#ip-form', v);
      if (!f) return;
      f.onsubmit = async (e) => {
        e.preventDefault();
        await busy($('button[type=submit]', f), async () => {
          try {
            if (stripe) { const r = await payApi('checkout', { kind: 'cinv', token }); await payGo(r.url); }
            d = await api('public.payInvoice', { token, card: formData(f) });
            draw('Payment received. Thank you.');
          } catch (err) { showErr($('#ip-err', v), err); }
        });
      };
    };
    draw('');
  }

  // ---- Sign-in --------------------------------------------------------------
  // Home page: what a limo company sees before signing in. Sign-in sits in
  // the hero so drivers and staff are one tap from their screens.
  const LP_FEATURES = [
    ['Online booking page', 'Your own branded page for transfers and hourly rides, with instant quotes, flight numbers, extra stops, child seats and meet & greet.'],
    ['Live dispatch board', 'Every ride for the day by chauffeur, with drag-and-drop assigning, alerts for anything unassigned and a live map of your cars.'],
    ['Driver app', 'Chauffeurs accept trips, see the passenger and flight, move each ride from on the way to drop-off and share GPS with dispatch.'],
    ['Passenger updates', 'Automatic confirmation, 24-hour reminder, "your chauffeur is on the way" with live tracking, and a review request after the ride.'],
    ['Card on file payments', 'The card is charged when the customer books (or a set time before pickup, your choice). Waiting time, extra stops and other extras go on the same card after the ride. Cash to the office is optional.'],
    ['Flight tracking', 'Airport pickups follow the flight. Delays move the pickup time and the chauffeur is told.'],
    ['Farm-out network', 'Send rides you can’t cover to trusted partner companies and take theirs, with balances settled in one place. You earn a commission on every ride you send.'],
    ['Corporate accounts and travel agents', 'Company accounts with monthly invoices, PO numbers and bookers, plus a travel agent login with commission tracking.'],
    ['Reports and team access', 'Sales, drivers, vehicles and customers at a glance, QuickBooks export, and access levels for every dispatcher.'],
  ];
  const KEEP_PCT = 100 - ((C.DEFAULT_AUTOFARM && C.DEFAULT_AUTOFARM.ratePct) || 87.5);
  // The outcomes for an operator, in plain words (the features list says how).
  const LP_BENEFITS = [
    ['Never turn a client away', 'When your cars are booked, a partner covers the ride. Your client gets picked up, still books through you, and comes back to you next time.'],
    ['Extra income without extra cars', `Every ride you send to a partner earns you a commission (${KEEP_PCT}% of the fare by default), and partners send rides your way on slow days.`],
    ['More bookings, day and night', 'Clients book and get a price on your own page at any hour, even while you sleep or drive. Bookings land on your dispatch board.'],
    ['Get paid on time, every time', 'The card is charged when the client books. Waiting time and extra stops go on the same card after the ride. No chasing payments.'],
    ['Fewer phone calls', 'Passengers get their confirmation, a reminder, the chauffeur’s name and a live tracking link automatically, and can text back when they need you.'],
    ['Fewer missed pickups', 'Airport pickups follow the flight, delays move the pickup time, and you’re alerted when a ride has no driver or a chauffeur hasn’t set off.'],
    ['Look like a big company', 'Your name, logo and colors on the booking page, every text and email, and the phone app your clients install.'],
    ['Less time on paperwork', 'Corporate invoices, travel agent commissions, driver pay and reports are worked out for you, with a QuickBooks export.'],
    ['Partners in other cities', 'Your clients travel. With member companies in other cities, you can book their pickup wherever they land and keep them as your client.'],
  ];
  const CONTACT_EMAIL = C.PLATFORM_EMAIL || 'info@limorelay.com';
  const mailLink = (cls = '') => `<a${cls ? ` class="${cls}"` : ''} href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`;
  const LP_FAQ = [
    ['Is it really free?', 'Yes. There is no monthly fee, no setup fee and no contract. You pay only for the texts you send.'],
    ['How do texts work?', `Each text costs $${C.TEXT_PRICE}. On the 1st of each month you get one bill for the texts you sent the month before. Emails are always free.`],
    ['Do my drivers and passengers need to download anything?', 'No. Everything works in the phone’s browser and can be added to the home screen like an app.'],
    ['Can you set it up for me?', `Yes. For $${C.SETUP_HELP_PRICE} one time, we load your cars, rates and customers. It's optional.`],
    ['Can I bring my existing rides?', 'Yes. Upcoming rides can be imported from a spreadsheet, so you can switch without losing bookings.'],
  ];
  // Where a signed-out person goes: their company's branded sign-in page if we know it.
  function signedOutRoute() {
    let last = null; try { last = JSON.parse(store.get('livery-last') || 'null'); } catch (e) { last = null; }
    return last && last.slug && /^(team|login)$/.test(last.kind) ? `${last.kind}.${last.slug}` : 'signin';
  }

  async function viewSignin() {
    let myTz = 'America/Los_Angeles'; try { myTz = Intl.DateTimeFormat().resolvedOptions().timeZone || myTz; } catch (e) { /* default */ }
    current = null;
    const v = shell({});
    let companies = [], sample = true;
    try { [companies, { sample }] = await Promise.all([api('public.companies'), api('public.info')]); } catch (e) { /* listing optional */ }
    const plan = (title, blurb, items, featured) => `<div class="lp-plan${featured ? ' featured' : ''}">
        ${featured ? '<span class="lp-flag">For every company</span>' : ''}
        <h3>${esc(title)}</h3><p class="small muted">${blurb}</p>
        <div class="lp-price"><b>$0</b><span>/month</span></div>
        <p class="small faint">Texts: $${C.TEXT_PRICE} each, only what you send</p>
        <ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>
        <button class="btn ${featured ? 'brand' : ''}" type="button" data-scroll="lp-trial">Join free</button></div>`;
    v.innerHTML = `<div class="lp">
      <section class="signin lp-hero">
        <div class="stack" style="gap:18px">
          <span class="label">From one limo operator to another</span>
          <h1>Let’s help each other grow.</h1>
          <p class="lede">We run Carina Ride, a chauffeur company in Seattle, and built ${PLATFORM} to run our own rides. Now we’re inviting operators in every city to join us: send each other the rides we can’t cover, look after each other’s clients when they travel, and share the tools that keep our own company running.</p>
          <div class="row"><button class="btn brand lp-cta" type="button" data-scroll="lp-trial">Join us for free</button><button class="btn lp-cta" type="button" data-scroll="lp-help">How it works</button></div>
          <ul class="lp-ticks small"><li>Free, no monthly fee and no card needed</li><li>Partners in other cities for your clients</li><li>Booking, dispatch, driver and passenger apps included</li></ul>
        </div>
        <form class="panel stack" id="signin-form" novalidate>
          <h2>Sign in</h2>
          <label class="field"><span>Email</span><input id="si-email" name="email" type="email" autocomplete="username" required></label>
          <label class="field"><span>Password</span><input id="si-password" name="password" type="password" autocomplete="current-password" required></label>
          <label class="check"><input type="checkbox" id="si-remember" checked> <span>Keep me signed in on this device</span></label>
          <p class="small faint" style="margin-top:-6px">Untick on a shared or office computer: you're signed out when the browser closes.</p>
          <div id="si-err"></div>
          <button class="btn primary big" type="submit">Sign in</button>
          <div><button class="linkbtn small" type="button" id="si-forgot">Forgot password?</button></div>
          <p class="small faint">One sign-in for company owners, dispatchers, chauffeurs and customers. Each person lands on their own screen.</p>
        </form>
      </section>
      <figure class="lp-visual"><img src="${esc(LOGO.hero || 'icons/hero.svg')}" alt="LimoRelay dispatch board, passenger phone app and a chauffeured sedan" width="1200" height="640"></figure>
      <section class="lp-sec" id="lp-help">
        <div class="lp-head"><h2>How we help each other</h2><p class="muted">Small operators lose rides every week because the cars are busy or the client is flying somewhere we don’t cover. Together, we don’t have to.</p></div>
        <div class="lp-grid lp-grid3">
          <div class="lp-card"><h3>Your cars are full? A partner drives.</h3><p class="small muted">Send the ride to a trusted company nearby instead of turning your client away. Your client stays yours, and you keep a commission.</p></div>
          <div class="lp-card"><h3>A quiet day? Take their rides.</h3><p class="small muted">Partners send you the rides they can’t cover. Accept the ones that fit, and balances are settled in one place.</p></div>
          <div class="lp-card"><h3>Your clients travel? We’re there.</h3><p class="small muted">When your client lands in another city, a member company picks them up with the same care you would, booked through your own page.</p></div>
        </div>
      </section>
      ${DEMO ? '' : `<section class="lp-sec lp-video" id="lp-video">
        <div class="stack" style="gap:6px"><span class="label">See it in 60 seconds</span><h2>Booking, dispatch, driver and passenger apps in one minute.</h2></div>
        <video controls playsinline preload="none" poster="media/limorelay-promo-poster.jpg" width="1280" height="720"><source src="media/limorelay-promo.mp4" type="video/mp4">Your browser can't play this video. <a href="media/limorelay-promo.mp4">Download it</a>.</video>
      </section>`}
      ${sample ? `<section class="stack lp-sec">
        <span class="label">Try it with sample logins${DEMO ? '' : ' <span class="pwhint">· password demo1234</span>'}</span>
        <div class="roles">${DEMO_LOGINS.map((d) => `<button type="button" class="role" data-demo="${d.key}"><b>${esc(d.label)}</b><span>${esc(d.who)}. ${esc(d.what)}</span><span class="mono">${esc(d.email)}</span></button>`).join('')}</div>
      </section>` : ''}
      ${companies.length && sample ? `<section class="stack lp-sec"><span class="label">Public booking pages</span><div class="row">${companies.map((c) => `<a class="btn" href="#book.${esc(c.slug)}"><span class="seal" style="width:10px;height:10px;border-radius:50%;background:${esc(c.color)}"></span>${esc(c.name)}</a>`).join('')}</div></section>` : ''}
      <section class="lp-sec" id="lp-benefits">
        <div class="lp-head"><h2>What you get out of it</h2><p class="muted">What changes for your company once you join.</p></div>
        <div class="lp-grid lp-grid3">${LP_BENEFITS.map(([t, d]) => `<div class="lp-card lp-benefit"><h3>${esc(t)}</h3><p class="small muted">${esc(d)}</p></div>`).join('')}</div>
      </section>
      <section class="lp-sec" id="lp-features">
        <div class="lp-head"><h2>The tools we run our own company on</h2><p class="muted">Every member gets the same software Carina Ride uses every day, for airport transfers, hourly charters, weddings, corporate travel and group events.</p></div>
        <div class="lp-grid">${LP_FEATURES.map(([t, d]) => `<div class="lp-card"><h3>${esc(t)}</h3><p class="small muted">${esc(d)}</p></div>`).join('')}</div>
      </section>
      <section class="lp-sec">
        <div class="lp-head"><h2>Joining takes a day</h2></div>
        <ol class="lp-steps">
          <li><b>Set up your company</b><span class="small muted">Add your rates, vehicles, logo and colors. We help you import upcoming rides.</span></li>
          <li><b>Add your chauffeurs</b><span class="small muted">Each driver gets their own login and signs in to the driver app on their phone.</span></li>
          <li><b>Share your booking link</b><span class="small muted">Put it on your website, Google profile and emails. Bookings land on your dispatch board.</span></li>
        </ol>
      </section>
      <section class="lp-sec" id="lp-pricing">
        <div class="lp-head"><h2>Free for every company</h2><p class="muted">No monthly fee, no setup fee and no contract. You get the network, the dispatch board, the driver app and the passenger app. You pay only for the texts you send.</p></div>
        <div class="lp-plans">
          ${plan('Free', 'Everything included, for companies of every size.', ['All features', 'Unlimited bookings', 'Unlimited emails', 'No setup fee'], true)}
        </div>
        <p class="small muted" style="margin-top:12px"><b>Want us to set it up for you?</b> For $${C.SETUP_HELP_PRICE} one time, we load your cars, rates and customers. It's optional; most companies do it themselves with the setup guide.</p>
        <p class="small faint" style="margin-top:8px">Each text costs $${C.TEXT_PRICE}, billed on the 1st for the month before. Card fees are billed by your own card service (Stripe, Square, Authorize.net or PayPal); ${PLATFORM} takes no share of your fares.</p>
      </section>
      <section class="lp-sec" id="lp-compare">
        <div class="lp-head"><h2>How we compare</h2><p class="muted">Everything is included, free. No fee per ride.</p></div>
        <div class="lp-cmp-wrap"><table class="lp-cmp"><colgroup><col class="f"><col><col><col></colgroup>
          <thead><tr><th scope="col">Feature</th><th scope="col" class="lp-us">${PLATFORM}</th><th scope="col">Limo Anywhere</th><th scope="col">Limosys</th></tr></thead>
          <tbody><tr><th scope="row">Online booking and dispatch</th><td class="lp-us"><span class="lp-yes" aria-label="Yes">✓</span></td><td><span class="lp-yes" aria-label="Yes">✓</span></td><td><span class="lp-yes" aria-label="Yes">✓</span></td></tr><tr><th scope="row">Driver app</th><td class="lp-us"><span class="lp-yes" aria-label="Yes">✓</span></td><td><span class="lp-yes" aria-label="Yes">✓</span></td><td><span class="lp-yes" aria-label="Yes">✓</span></td></tr><tr><th scope="row">Passenger app</th><td class="lp-us">Included</td><td>$99/month extra on most plans</td><td>Included</td></tr><tr><th scope="row">Monthly price</th><td class="lp-us">Free</td><td>$99 to $549, plus a fee per ride</td><td>Custom quote</td></tr><tr><th scope="row">Fee per ride</th><td class="lp-us">None</td><td>$0.20 to $0.50</td><td>None</td></tr><tr><th scope="row">Setup fee</th><td class="lp-us">None</td><td>$299 to $899</td><td>Not listed</td></tr><tr><th scope="row">Text messages</th><td class="lp-us">$${C.TEXT_PRICE} each, only what you send</td><td>Not listed</td><td>Not listed</td></tr><tr><th scope="row">Affiliate network</th><td class="lp-us">Included, no fee</td><td>$0.25 to $0.75 per ride</td><td>25,000-car network</td></tr><tr><th scope="row">Contract</th><td class="lp-us">None</td><td>Month to month, 30 days notice</td><td>Not listed</td></tr></tbody>
        </table></div>
        <p class="small faint" style="margin-top:12px">From each company’s public website, November 2026. Their prices can change.</p>
      </section>
      <section class="lp-sec lp-trial" id="lp-trial">
        <div class="stack" style="gap:8px"><h2>Join us for free</h2><p class="muted" id="tr-lead">It takes two minutes. You can start right away, with no card needed, and a short setup guide helps you add your cars, prices and first booking. Questions? Email ${mailLink()}.</p></div>
        <form id="tr-form" class="stack" novalidate>
          <div class="grid2"><label class="field"><span>Company name</span><input id="tr-company" name="company" autocomplete="organization"></label><label class="field"><span>Booking link name</span><input id="tr-slug" name="slug" class="mono" autocapitalize="off" placeholder="your-company"><span class="hint" id="tr-slughint">Your booking page will be ${esc(location.host || 'limorelay.com')}/#book.<b class="mono">your-company</b></span></label></div>
          <div class="grid2"><label class="field"><span>Your name</span><input id="tr-name" name="name" autocomplete="name"></label><label class="field"><span>Mobile phone</span><input id="tr-phone" name="phone" type="tel" autocomplete="tel"></label></div>
          <div class="grid2"><label class="field"><span>Email (you sign in with this)</span><input id="tr-email" name="email" type="email" autocomplete="email"></label><label class="field"><span>Choose a password</span><input id="tr-pw" name="password" type="password" autocomplete="new-password" minlength="8"><span class="hint">At least 8 characters.</span></label></div>
          <div class="grid2"><label class="field"><span>City</span><input id="tr-city" name="city"></label><label class="field"><span>Vehicles in your fleet</span><select id="tr-fleet" name="fleet"><option value="">Choose</option><option>1-3</option><option>4-10</option><option>11-25</option><option>26+</option></select></label></div>
          <label class="field"><span>Time zone</span><select id="tr-tz" name="timezone">${[['America/Los_Angeles', 'Pacific'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Chicago', 'Central'], ['America/New_York', 'Eastern'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii']].map(([z, l]) => `<option value="${z}" ${z === myTz ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="field"><span>Tell us about your company</span><textarea id="tr-note" name="note" placeholder="The software you use today, when you want to start"></textarea></label>
          <label class="check"><input type="checkbox" id="tr-help" name="setupHelp" value="1"> <span>Yes, set it up for me: you load my cars, rates and customers ($${C.SETUP_HELP_PRICE} one time, optional)</span></label>
          <label class="check"><input type="checkbox" id="tr-terms" name="terms" value="1"> <span>I agree to the ${termsLink()} and ${privacyLink()}.</span></label>
          <div id="tr-err"></div>
          <div><button class="btn brand" type="submit" id="tr-go">Sign up my company</button></div>
        </form>
      </section>
      <section class="lp-sec">
        <div class="lp-head"><h2>Questions</h2></div>
        <div class="lp-faq">${LP_FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p class="small muted">${esc(a)}</p></details>`).join('')}</div>
        <p class="muted lp-contact">Something else? Email us at ${mailLink()} and we’ll get back to you.</p>
      </section>
      <footer class="lp-foot small"><span>© ${new Date().getFullYear()} ${PLATFORM}. Limo booking and dispatch software.</span><span>${mailLink()} · ${privacyLink()} · ${termsLink()} · <button class="linkbtn" type="button" data-scroll="signin-form">Sign in</button></span></footer>
    </div>`;
    $$('[data-demo]', v).forEach((b) => { b.onclick = () => demoLogin(b.dataset.demo); });
    $$('[data-scroll]', v).forEach((b) => { b.onclick = () => { const t = document.getElementById(b.dataset.scroll); if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'start' }); const f = t.querySelector('input'); if (f) setTimeout(() => f.focus({ preventScroll: true }), 400); } }; });
    $('#signin-form', v).onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      await busy($('button[type=submit]', e.target), async () => {
        try { const remember = $('#si-remember', v).checked; const res = await api('auth.login', { ...f, remember }); setSession({ ...res, remember }); go(HOME[res.user.role]); }
        catch (err) { showErr($('#si-err', v), err); }
      });
    };
    $('#si-forgot', v).onclick = () => forgotModal($('#si-email', v).value);
    let slugEdited = false;
    const slugOf = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    const showSlug = () => { $('#tr-slughint b', v).textContent = slugOf($('#tr-slug', v).value) || 'your-company'; };
    $('#tr-company', v).oninput = () => { if (!slugEdited) { $('#tr-slug', v).value = slugOf($('#tr-company', v).value); showSlug(); if ($('#tr-slug', v).closest('.field.bad')) checkSignup($('#tr-form', v), $('#tr-slug', v)); } };
    $('#tr-slug', v).oninput = () => { slugEdited = true; showSlug(); };
    // When the owner approves sign-ups by hand, say so before they sign up.
    api('public.signupInfo').then((r) => { platAdsLoad(r.ads); const l = $('#tr-lead', v); if (l && !r.instant) l.innerHTML = `It takes two minutes. We welcome every new member personally and email you as soon as you’re approved, within 3 to 7 business days. ${PLATFORM} is free, with no card needed. Questions? Email ${mailLink()}.`; }).catch(() => {});
    // Every field must be filled in correctly; the problems show under each field.
    const SIGNUP_CHECKS = [
      ['company', (x) => x.trim().length >= 2, 'Enter your company name.'],
      ['slug', (x) => slugOf(x).length >= 3, 'At least 3 letters or numbers.'],
      ['name', (x) => x.trim().split(/\s+/).length >= 2, 'Enter your first and last name.'],
      ['phone', (x) => { const d = x.replace(/\D/g, ''); return d.length === 10 || (d.length === 11 && d[0] === '1'); }, 'Enter a 10-digit mobile number.'],
      ['email', (x) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x.trim()), 'Enter a valid email address.'],
      ['password', (x) => x.length >= 8, 'That password is too short.'],
      ['city', (x) => x.trim().length >= 2, 'Enter your city.'],
      ['fleet', (x) => !!x, 'Choose your fleet size.'],
      ['timezone', (x) => !!x, 'Choose your time zone.'],
      ['note', (x) => x.trim().length >= 3, 'Tell us a little about your company.'],
    ];
    const checkSignup = (form, only) => {
      let bad = 0;
      for (const [k, ok, msg] of SIGNUP_CHECKS) {
        const el = form.elements[k]; if (!el || (only && el !== only)) continue;
        const fld = el.closest('.field'), good = ok(el.value || '');
        fld.classList.toggle('bad', !good);
        let m = $('.ferr', fld);
        if (!good) { if (!m) { m = document.createElement('span'); m.className = 'ferr small'; fld.appendChild(m); } m.textContent = msg; bad++; } else if (m) m.remove();
      }
      return bad;
    };
    // A field's red note clears as soon as it's typed right (not on blur, which would shift the Sign up button under the click).
    $('#tr-form', v).addEventListener('input', (e) => { if (e.target.closest('.field.bad')) checkSignup(e.currentTarget, e.target); });
    $('#tr-form', v).onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      const bad = checkSignup(e.target);
      const terms = $('#tr-terms', v).checked;
      if (bad || !terms) { showErr($('#tr-err', v), new Error(bad ? `Please fix the ${bad === 1 ? 'field' : `${bad} fields`} marked in red.` : 'Please agree to the Terms to continue.')); const first = $('.field.bad input, .field.bad select, .field.bad textarea', e.target); if (first) first.focus(); return; }
      $('#tr-err', v).innerHTML = '';
      await busy($('#tr-go', v), async () => {
        try {
          const res = await api('public.companySignup', { ...f, setupHelp: $('#tr-help', v).checked, terms: $('#tr-terms', v).checked, ad: adStored() });
          // Count the sign-up in Google Ads (a company, never a passenger booking).
          await platAdsSignup(res.signupId);
          // Trial started: sign them straight in to the setup guide.
          if (res.started) {
            setSession({ token: res.token, user: res.user, company: res.company, remember: true });
            // render() closes any open window, so the thank-you opens once the Board is up.
            const home = HOME[res.user.role];
            if (location.hash.slice(1) === home) render(); else { location.hash = home; await new Promise((ok) => window.addEventListener('hashchange', () => setTimeout(ok, 0), { once: true })); }
            const m = openModal({ title: 'Thank you for signing up!', body: `<div class="stack"><p><b>Thank you for signing up with LimoRelay.</b> Our service team will reach out to you soon.</p><p class="muted">${PLATFORM} is free. The setup guide on your Board walks you through the first steps.</p></div>`, footer: '<button class="btn primary" type="button" data-close>Get started</button>' });
            $('[data-close]', m).onclick = closeModal;
            return;
          }
          $('#tr-form', v).outerHTML = `<div class="note ok stack" id="tr-done"><b>Thank you for signing up with LimoRelay.</b><span>Our service team will reach out to you soon.</span><span class="small">We’ll email ${esc(f.email)} when ${esc(f.company)} is approved. Then sign in with that email and the password you just chose.</span></div>`;
        } catch (err) { showErr($('#tr-err', v), err); }
      });
    };
  }

  // ---- Booking form (shared by customer, public page and dispatch) ----------
  const FLIGHT_TONE = { cancelled: 's-cancelled', landed: 's-completed', departed: 's-completed', in_air: 's-en_route', scheduled: 's-accepted' };
  function flightPill(f) {
    if (!f) return '';
    const tone = f.status === 'scheduled' && f.delayMin ? 's-assigned' : FLIGHT_TONE[f.status];
    return `<span class="pill ${tone}">${esc(f.label)}${f.delayMin && f.status !== 'cancelled' ? ` +${f.delayMin} min` : ''}</span>`;
  }
  // Flight status for chauffeurs (Dawit 2026-11-28): status, new time, where to wait.
  function driverFlight(t) {
    const f = t.flightInfo;
    if (!t.flight) return '';
    if (!f) return `<div class="drvflight"><div class="spread"><b class="mono">✈ ${esc(t.flight)}</b></div></div>`;
    const arr = f.kind === 'arrival';
    const moved = f.estimated && f.scheduled && f.estimated !== f.scheduled && (f.delayMin || f.earlyMin);
    const when = f.status === 'landed' ? 'Landed' : f.status === 'departed' ? 'Departed' : arr ? 'Lands' : 'Departs';
    const where = [f.terminal ? 'Terminal ' + esc(f.terminal) : '', f.gate ? 'Gate ' + esc(f.gate) : '', f.claim ? 'Bag claim ' + esc(f.claim) : ''].filter(Boolean).join(' · ');
    const mins = f.checkedAt ? Math.max(0, Math.round((Date.now() - new Date(f.checkedAt)) / 60000)) : null;
    const live = f.source !== 'flightaware' || f.airport;
    return `<div class="drvflight ${f.status === 'cancelled' ? 'bad' : f.delayMin ? 'late' : ''}">
      <div class="spread"><b class="mono">✈ ${esc(f.flight || t.flight)}</b>${flightPill(f)}</div>
      ${live ? `<div>${when} <b>${esc(fmtTime(f.estimated))}</b>${moved ? ` <span class="faint">(was ${esc(fmtTime(f.scheduled))})</span>` : ''}${f.earlyMin >= 5 && f.status !== 'cancelled' ? ` <span class="muted">· ${f.earlyMin} min early</span>` : ''}</div>` : ''}
      ${where ? `<div class="small">${where}</div>` : ''}
      ${live && mins != null ? `<div class="small faint">Checked ${mins < 1 ? 'just now' : mins + ' min ago'}</div>` : ''}
    </div>`;
  }
  function flightBox(f, opts) {
    if (!f) return '';
    if (f.error) return `<div class="note">${esc(f.error)}</div>`;
    const arr = f.kind === 'arrival';
    return `<div class="flightbox">
      <div class="spread"><span><b class="mono">${esc(f.flight)}</b> <span class="muted small">${esc(f.airline)}</span></span>${flightPill(f)}</div>
      <dl class="kv small"><dt>${arr ? 'Lands' : 'Departs'}${f.airport ? ' ' + esc(f.airport) : ''}</dt><dd>${f.delayMin ? `<s class="faint">${esc(fmtTime(f.scheduled))}</s> ` : ''}<b>${esc(fmtTime(f.estimated))}</b> ${esc(fmtDate(f.estimated))}</dd>
        <dt>Terminal</dt><dd>${esc(f.terminal || '–')}${f.gate ? ` · gate ${esc(f.gate)}` : ''}${f.claim ? ` · baggage claim ${esc(f.claim)}` : ''}</dd></dl>
      ${opts && opts.note ? `<p class="small faint">${esc(opts.note)}</p>` : ''}</div>`;
  }
  // Customers see the fare as one "Ride fare" line; the office sees how it was worked out.
  // The fare shows as one "Ride fare" line everywhere, office included (Dawit:
  // no "mi at $/mi + base" formula on quotes). Rates are under Rates & brand.
  function quoteLines(q, simple = true) {
    return q.lines.map((l) => `<div class="qline ${l.kind === 'discount' || l.kind === 'credit' ? 'disc' : ''}"><span>${esc(!simple ? l.label : l.kind === 'fare' ? (l.flat ? l.label.replace(/ \(.*\)$/, '') : 'Ride fare') : l.kind === 'override' && /^Custom price/.test(l.label) ? 'Ride fare' : l.stop != null ? l.label.replace(/ \(.*\)$/, '') : l.label)}</span><span class="num">${l.waived ? 'Waived' : l.amount == null ? '' : (l.amount < 0 ? '−' + money(-l.amount) : money(l.amount))}</span></div>`).join('') + flatSave(q);
  }
  // Flat rate cheaper than the normal rates: show the discount (Dawit 2026-12-30).
  function flatSave(q) {
    return q && q.saved > 0 && q.regular ? `<p class="small note ok flatsave">Flat rate discount: regular price <s>${money(q.regular)}</s>, you save <b>${money(q.saved)}</b>.</p>` : '';
  }
  // Address autofill. Suggestions come from places.suggest (simulated today,
  // Google Places later). Picking one fills the field and fires 'input'.
  const AC_ICON = { airport: '✈', recent: '↺', place: '●', street: '⌖' };
  let acSeq = 0;
  // near(): an airport code when the address is in the city the passenger flies to.
  function addressAutocomplete(input, slug, near) {
    if (!input || input.readOnly || input.disabled) return;
    const wrap = input.parentElement; wrap.classList.add('acwrap');
    const list = document.createElement('ul');
    list.className = 'ac'; list.id = 'ac-' + (++acSeq); list.setAttribute('role', 'listbox'); list.hidden = true;
    wrap.appendChild(list);
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id); input.setAttribute('aria-expanded', 'false');
    let items = [], active = -1, timer = null, n = 0;
    const close = () => { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const mark = () => {
      $$('li', list).forEach((li, i) => li.setAttribute('aria-selected', i === active ? 'true' : 'false'));
      if (active >= 0) { input.setAttribute('aria-activedescendant', `${list.id}-${active}`); const el = list.children[active]; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); }
    };
    const pick = (i) => {
      const it = items[i]; if (!it) return;
      input.value = it.address; close();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const render = () => {
      if (!items.length || document.activeElement !== input) return close();
      const q = input.value.trim();
      const head = !q && items.some((x) => x.kind === 'recent') ? '<li class="achead" role="presentation">Recent and airports</li>' : '';
      list.innerHTML = head + items.map((it, i) => `<li id="${list.id}-${i}" role="option" data-i="${i}" aria-selected="false"><span class="acico ac-${it.kind}" aria-hidden="true">${AC_ICON[it.kind] || '●'}</span><span class="actext"><b>${esc(it.label)}</b>${it.sub ? `<span>${esc(it.sub)}</span>` : ''}</span>${it.kind === 'street' ? '<span class="actag">Use this address</span>' : ''}</li>`).join('');
      list.hidden = false; input.setAttribute('aria-expanded', 'true'); active = -1;
      $$('li[data-i]', list).forEach((li) => { li.onmousedown = (e) => { e.preventDefault(); pick(+li.dataset.i); }; });
    };
    const load = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const k = ++n;
        try { const r = await api('places.suggest', { slug, q: input.value, ...(near && near() ? { near: near() } : {}) }); if (k !== n) return; items = r; render(); } catch (e) { close(); }
      }, 120);
    };
    input.addEventListener('input', (e) => { if (e.constructor !== Event) load(); });
    input.addEventListener('focus', load);
    input.addEventListener('blur', () => setTimeout(close, 100));
    input.addEventListener('keydown', (e) => {
      if (list.hidden) { if (e.key === 'ArrowDown') { load(); e.preventDefault(); } return; }
      const opts = items.length;
      if (e.key === 'ArrowDown') { active = (active + 1) % opts; mark(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { active = active <= 0 ? opts - 1 : active - 1; mark(); e.preventDefault(); }
      else if (e.key === 'Enter' && active >= 0) { pick(active); e.preventDefault(); }
      else if (e.key === 'Escape') { close(); e.stopPropagation(); }
      else if (e.key === 'Tab' && active >= 0) pick(active);
    });
  }

  // ---- Event quotes: shared ride editor -----------------------------------
  // One card per ride: when, where, which vehicle and how many. Staff also see
  // a price per vehicle with the suggested price from the normal rates.
  const QPILL = { new: 's-confirmed', sent: 's-assigned', accepted: 's-on_board', declined: 's-cancelled', expired: 'off', cancelled: 'off' };
  const qPill = (q) => `<span class="pill ${QPILL[q.status] || ''}">${esc(q.statusLabel)}</span>`;
  const blankRide = (prev) => {
    const d = prev ? new Date(new Date(prev.pickupAt).getTime() + 2 * 3600e3) : (() => { const x = new Date(Date.now() + 14 * 864e5); x.setHours(17, 0, 0, 0); return x; })();
    return { service: 'transfer', pickupAt: d.toISOString(), pickup: prev ? (prev.dropoff || prev.pickup) : '', dropoff: '', hours: 4, vehicleType: prev ? prev.vehicleType : '', count: prev ? prev.count : 1, passengers: prev ? prev.passengers : 2, notes: '', unitPrice: null };
  };
  function rideEditor(host, opts) {
    // opts: { lines, vehicleTypes:[{type,capacity}], slug, staff, locked, onChange }
    let lines = (opts.lines && opts.lines.length ? opts.lines : [blankRide()]).map((l) => ({ ...l }));
    const vts = opts.vehicleTypes;
    const sug = {};
    let sugTimer = null;
    const total = () => lines.reduce((s, l) => s + (Number(l.unitPrice) || 0) * (Number(l.count) || 0), 0);
    const draw = () => {
      host.innerHTML = lines.map((l, i) => {
        const hourly = l.service === 'hourly';
        const dis = opts.locked ? 'disabled' : '';
        return `<fieldset class="ride" data-i="${i}">
          <div class="spread"><b>Ride ${i + 1}</b>${!opts.locked && lines.length > 1 ? `<button type="button" class="linkbtn" data-rm="${i}">Remove</button>` : ''}</div>
          <div class="grid3">
            <label class="field"><span>Type of ride</span><select data-k="service" ${dis}><option value="transfer" ${!hourly ? 'selected' : ''}>Point to point</option><option value="hourly" ${hourly ? 'selected' : ''}>By the hour</option></select></label>
            <label class="field"><span>Date and pickup time</span><input type="datetime-local" data-k="pickupAt" value="${esc(l.pickupAt ? toLocalInput(new Date(l.pickupAt)) : '')}" ${dis}></label>
            <label class="field"><span>Vehicle</span><select data-k="vehicleType" ${dis}>${vts.map((v) => `<option value="${esc(v.type)}" ${l.vehicleType === v.type ? 'selected' : ''}>${esc(v.type)} (up to ${v.capacity})</option>`).join('')}</select></label>
          </div>
          <div class="grid2">
            <label class="field"><span>Pickup address</span><input data-k="pickup" value="${esc(l.pickup || '')}" autocomplete="off" ${dis}></label>
            ${hourly ? `<label class="field"><span>Hours</span><input type="number" min="1" max="24" data-k="hours" value="${esc(l.hours || 4)}" ${dis}></label>`
              : `<label class="field"><span>Drop-off address</span><input data-k="dropoff" value="${esc(l.dropoff || '')}" autocomplete="off" ${dis}></label>`}
          </div>
          <label class="field" data-flightf ${C.isAirport(l.pickup || '') ? '' : 'hidden'}><span>Flight number (required for airport pickups)</span><input data-k="flight" class="mono" placeholder="AS 331" value="${esc(l.flight || '')}" autocomplete="off" ${dis}></label>
          <div class="grid2">
            <label class="field"><span>How many vehicles</span><input type="number" min="1" max="20" data-k="count" value="${esc(l.count || 1)}" ${dis}></label>
            <label class="field"><span>Passengers in total</span><input type="number" min="1" max="400" data-k="passengers" value="${esc(l.passengers || 1)}" ${dis}></label>
          </div>
          <div class="grid2">
            <label class="field"><span>Note for this ride</span><input data-k="notes" value="${esc(l.notes || '')}" maxlength="200" placeholder="${hourly ? 'Stops, music, drinks' : 'Who rides in this one'}" ${dis}></label>
            <label class="field"><span>Phone for this ride (optional)</span><input type="tel" data-k="phone" value="${esc(l.phone || '')}" maxlength="30" autocomplete="off" placeholder="Who the chauffeur should call" ${dis}></label>
          </div>
          ${opts.staff ? `<div class="ridepay">
            <label class="field"><span>Price per vehicle, all-in</span><input type="number" min="0" step="5" data-k="unitPrice" value="${l.unitPrice == null ? '' : esc(l.unitPrice)}" placeholder="0" ${dis}></label>
            <div class="small"><span class="muted" data-sug="${i}">${sug[i] != null ? `Your rates: ${money(sug[i])}` : ''}</span>${!opts.locked ? ` <button type="button" class="linkbtn" data-use="${i}" ${sug[i] == null ? 'hidden' : ''}>Use this price</button>` : ''}</div>
            <div class="r"><span class="label">Ride total</span><b class="num" data-lt="${i}">${money((Number(l.unitPrice) || 0) * (Number(l.count) || 0))}</b></div>
          </div>${l.warning ? `<div class="warnbox small">${esc(l.warning)}</div>` : ''}` : ''}
        </fieldset>`;
      }).join('') + (opts.locked ? '' : `<button type="button" class="btn" data-add>Add another ride</button>`);
      $$('[data-k]', host).forEach((el) => {
        const i = +el.closest('[data-i]').dataset.i, k = el.dataset.k;
        el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
          const l = lines[i];
          if (k === 'pickupAt') l.pickupAt = el.value ? atLocal(el.value).toISOString() : '';
          else if (k === 'unitPrice') l.unitPrice = el.value === '' ? null : Number(el.value);
          else l[k] = el.value;
          if (k === 'service') { draw(); }
          if (k === 'pickup') { const ff = $('[data-flightf]', el.closest('[data-i]')); if (ff) ff.hidden = !C.isAirport(el.value); }
          if (opts.staff) { const lt = $(`[data-lt="${i}"]`, host); if (lt) lt.textContent = money((Number(l.unitPrice) || 0) * (Number(l.count) || 0)); if (k !== 'unitPrice' && k !== 'notes' && k !== 'phone') suggest(); }
          if (opts.onChange) opts.onChange();
        });
      });
      $$('input[data-k=pickup], input[data-k=dropoff]', host).forEach((el) => addressAutocomplete(el, opts.slug));
      $$('[data-rm]', host).forEach((b) => { b.onclick = () => { lines.splice(+b.dataset.rm, 1); draw(); suggest(); if (opts.onChange) opts.onChange(); }; });
      $$('[data-use]', host).forEach((b) => { b.onclick = () => { const i = +b.dataset.use; lines[i].unitPrice = Math.round(sug[i] / 5) * 5; draw(); if (opts.onChange) opts.onChange(); }; });
      const add = $('[data-add]', host); if (add) add.onclick = () => { lines.push(blankRide(lines[lines.length - 1])); draw(); suggest(); if (opts.onChange) opts.onChange(); };
    };
    // Price one vehicle of each ride with the normal booking rates.
    function suggest() {
      if (!opts.staff) return;
      clearTimeout(sugTimer);
      sugTimer = setTimeout(() => lines.forEach(async (l, i) => {
        const per = Math.max(1, Math.ceil((Number(l.passengers) || 1) / (Number(l.count) || 1)));
        try { const r = await api('dispatch.quote', { booking: { ...l, passengers: per, flight: '' } }); sug[i] = r.total; } catch (e) { sug[i] = null; }
        const el = $(`[data-sug="${i}"]`, host); if (el) el.textContent = sug[i] != null ? `Your rates: ${money(sug[i])}` : '';
        const ub = $(`[data-use="${i}"]`, host); if (ub) ub.hidden = sug[i] == null;
      }), 250);
    }
    draw(); suggest();
    return { get: () => lines.map((l) => ({ ...l, vehicleType: l.vehicleType || (vts[0] && vts[0].type) })), total };
  }

  // ---- Quote request page (#request.<slug>) ---------------------------------
  async function viewRequest(slug) {
    current = null;
    let info;
    try { info = await api('public.company', { slug }); }
    catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Page unavailable</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#signin">Back</a></div>`; return; }
    const signedHere = session && session.user.role === 'customer' && session.user.companyId === info.company.id;
    // The nationwide site reads ride times as each pickup city's local time.
    const withTz = (ls) => { if (!info.company.house) return ls; let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* kept as sent */ } return ls.map((l) => ({ ...l, browserTz: tz })); };
    const keep = session;
    if (!signedHere) session = { company: info.company, user: null };
    const v = shell({});
    session = keep;
    document.documentElement.style.setProperty('--brand', info.company.color);
    const me = signedHere ? session.user : {};
    v.innerHTML = `
      <div class="brandhead">${info.company.logo ? `<div class="bh-logowrap">${coLogo(info.company, 'bh-logo')}</div>` : ''}<div class="stack" style="gap:6px"><h1>Book your event</h1><p>${esc(info.company.name)} · weddings, proms, corporate events and groups</p></div>
        <div class="small" style="opacity:.9">${esc(info.company.phone || '')} · <a href="#book.${esc(slug)}">Book a single ride instead</a></div></div>
      <form id="rq" class="stack" novalidate style="max-width:860px">
        <section class="panel stack"><h2>Your event</h2>
          <div class="grid2"><label class="field"><span>Type of event</span><select name="eventType">${C.EVENT_TYPES.map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
            <label class="field"><span>Event name (optional)</span><input name="eventName" maxlength="100" placeholder="Smith wedding"></label></div>
        </section>
        <section class="panel stack"><h2>Rides</h2><p class="muted small">Add each ride: for example the bridal party to the ceremony, then guests to the reception. Give the total passengers and we'll work out the vehicles.</p><div id="rq-rides" class="stack"></div></section>
        <section class="panel stack" id="rq-price"><h2>Price</h2><div id="rq-lines" class="stack" style="gap:0"><p class="faint small">Add the date, time and addresses to see the price of each ride.</p></div></section>
        <section class="panel stack"><h2>Your details</h2>
          <div class="grid2"><label class="field"><span>Your name</span><input name="name" value="${esc(me.name || '')}" autocomplete="name"></label>
            <label class="field"><span>Mobile</span><input name="phone" type="tel" value="${esc(me.phone || '')}" autocomplete="tel" placeholder="(206) 555-0100"></label></div>
          <div class="grid2"><label class="field"><span>Email</span><input name="email" type="email" value="${esc(me.email || '')}" autocomplete="email"></label>
            <label class="field"><span>Company or school (optional)</span><input name="org" maxlength="80"></label></div>
          ${smsConsent('rq-sms', info.company.name)}
          <label class="field"><span>Anything else we should know?</span><textarea name="notes" maxlength="800" placeholder="Timings, special requests, a particular car"></textarea></label>
        </section>
        <div id="rq-err"></div>
        <div class="row"><button class="btn brand big" type="submit" id="rq-go">Book these rides</button><span class="small muted">Next you check the prices and save a card to book.</span></div>
      </form>`;
    // Each ride is priced at the company's rates as it's filled in, with the total below.
    let priceTimer = null, priceN = 0;
    const reprice = () => { clearTimeout(priceTimer); priceTimer = setTimeout(async () => {
      const n = ++priceN, ls = withTz(rides.get());
      let r; try { r = await api('public.eventPrice', { slug, lines: ls }); } catch (e) { return; }
      if (n !== priceN) return;
      const box = $('#rq-lines', v); if (!box) return;
      const ok = r.lines.filter((x) => !x.error), cars = r.lines.reduce((s2, x) => s2 + x.count, 0);
      box.innerHTML = r.lines.map((x, i) => { const l = ls[i] || {}; const where = l.service === 'hourly' ? `${esc((l.pickup || '').split(',')[0])}, ${l.hours || 4} h` : l.pickup && l.dropoff ? `${esc(l.pickup.split(',')[0])} to ${esc(l.dropoff.split(',')[0])}` : '';
        return `<div class="qline"><span><b>Ride ${i + 1}</b>${where ? `: ${where}` : ''}<br><span class="small muted">${x.count} × ${esc(l.vehicleType || '')}${x.error ? '' : ` at ${money(x.each)} each`}</span>${x.error ? `<br><span class="small faint">${esc(/date|time|pickup|address|drop/i.test(x.error) ? 'Add the date, time and addresses' : x.error)}</span>` : ''}</span><span class="num">${x.error ? '' : money(x.total)}</span></div>`; }).join('')
        + `<div class="qline qsum"><span><b>Total for ${cars} trip${cars === 1 ? '' : 's'}</b>${ok.length < r.lines.length ? '<br><span class="small faint">Rides still missing details are not counted yet</span>' : ''}</span><span class="num"><b>${money(ok.reduce((s2, x) => s2 + x.total, 0))}</b></span></div>`;
    }, 300); };
    const rides = rideEditor($('#rq-rides', v), { vehicleTypes: info.vehicleTypes, slug, onChange: reprice, lines: [{ ...blankRide(), vehicleType: (info.vehicleTypes.find((x) => x.type === 'SUV') || info.vehicleTypes[0] || {}).type }] });
    $('#rq-rides', v).addEventListener('click', (e) => { if (e.target.closest('[data-add],[data-rm]')) reprice(); });
    reprice();
    $('#rq', v).onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      await busy($('button[type=submit]', e.target), async () => {
        try {
          const r = await api('public.eventBook', { slug, eventType: f.eventType, eventName: f.eventName, notes: f.notes, contact: { name: f.name, phone: f.phone, email: f.email, org: f.org, smsOk: !!f.smsOk && !!String(f.phone || '').trim() }, lines: withTz(rides.get()) });
          go('quote.' + r.token);
        } catch (err) { showErr($('#rq-err', v), err); }
      });
    };
  }

  // ---- Customer quote page (#quote.<token>) ---------------------------------
  async function viewQuote(token) {
    current = null;
    let q;
    try { q = await api('public.viewQuote', { token }); } catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Quote not found</h2><p class="muted">${esc(e.message)}</p></div>`; return; }
    const keep = session; session = { company: q.company, user: null }; brandTitle(q.company, 'Your quote');
    const v = shell({ narrow: true });
    session = keep;
    document.documentElement.style.setProperty('--brand', q.company.color);
    const draw = () => {
      const what = [q.eventType, q.eventName].filter(Boolean).join(': ');
      const open = q.status === 'sent';
      const cardOn = q.cards !== false && q.company.cards !== false, stripeCard = cardOn && q.company.payMode === 'stripe';
      const cardHow = q.chargeWhen === 'booking' ? 'No deposit. The rides are charged to your card when you book, and extras like waiting time or an added stop after the ride.' : `No deposit. Nothing is charged now: each ride goes on your card ${q.chargeHours || 24} hours before its pickup, and extras like waiting time or an added stop after the ride.`;
      const cardFields = stripeCard ? `<p class="small muted">${cardHow} You'll save your card on a secure payment page, then come straight back here.</p>`
        : `<div class="grid2"><label class="field"><span>Card number</span><input name="number" class="mono" inputmode="numeric" autocomplete="cc-number" value="4242 4242 4242 4242"></label><label class="field"><span>Expiry (MM/YY)</span><input name="exp" class="mono" autocomplete="cc-exp" value="12/30"></label></div>
          <p class="small muted">${cardHow}${q.company.payMode === 'demo' ? ' Demo: no real card is charged.' : ''}</p>`;
      v.innerHTML = `<div class="stack">
        ${q.company.logo ? `<div class="done-logo">${coLogo(q.company, 'done-logo-img')}</div>` : ''}
        <div class="spread"><div><h1 style="font-size:24px">${q.status === 'accepted' ? 'You’re booked' : q.direct ? 'Check your rides and book' : 'Your quote'}</h1><p class="muted small">${esc(q.company.name)} · ${esc(q.number)}${what ? ' · ' + esc(what) : ''}</p></div>${q.direct && q.status === 'sent' ? '' : qPill(q)}</div>
        ${q.status === 'new' ? `<div class="panel muted">We're pricing your request now. You'll get a text or email with the price.</div>` : `
        <div class="panel stack">
          ${q.lines.map((l, i) => `<div class="qride"><div class="spread"><b>${esc(fmtDT(l.pickupAt))}</b><b class="num">${money(l.lineTotal)}</b></div>
            <div class="small">${esc(l.pickup)}${l.service === 'hourly' ? ` · ${l.hours} hours` : ` to ${esc(l.dropoff)}`}</div>
            <div class="small muted">${l.count} × ${esc(l.vehicleType)} at ${money(l.unitPrice)} each · ${l.passengers} passengers${l.notes ? ' · ' + esc(l.notes) : ''}${l.phone ? ' · ' + esc(l.phone) : ''}</div></div>`).join('')}
          <div class="qline"><span>${q.direct ? (() => { const n = q.lines.reduce((s2, l) => s2 + (l.count || 1), 0); return `Total for ${n} trip${n === 1 ? '' : 's'}, including gratuity and taxes`; })() : 'Total, including gratuity and taxes'}</span><b class="num">${money(q.total)}</b></div>
          ${q.depositPaid ? `<div class="qline"><span>Deposit paid</span><b class="num">${money(q.depositPaid.amount)}</b></div>` : ''}
          ${q.message ? `<div class="note">${esc(q.message)}</div>` : ''}
          ${open && q.validUntil ? `<p class="small muted">This price is held until ${esc(fmtDate(q.validUntil + 'T12:00:00'))}.</p>` : ''}
        </div>`}
        ${q.status === 'accepted' ? `<div class="panel stack"><p>Thank you${q.contact && q.contact.name ? ', ' + esc(q.contact.name.split(' ')[0]) : ''}. ${q.trips.length} vehicle${q.trips.length === 1 ? ' is' : 's are'} booked. We'll send each chauffeur's details on the day.</p><div class="small mono muted">${q.trips.map((t) => esc(t.ref)).join(' · ')}</div>
          ${q.card ? `<p class="small muted">${esc(cardName(q.card))} is on file. ${q.chargeWhen === 'booking' ? 'The rides are charged to it' : `Each ride is charged ${q.chargeHours || 24} hours before its pickup`}.</p>` : ''}</div>
          ${q.needsCard ? `<form class="panel stack" id="qc" novalidate><h2>Add a card for the rides</h2>${cardFields}<div id="qc-err"></div><button class="btn brand big" type="submit">Save card</button></form>` : ''}` : ''}
        ${q.status === 'declined' ? `<div class="panel muted">You turned this quote down. Call us if you'd like a new one.</div>` : ''}
        ${q.status === 'expired' ? `<div class="panel muted">This quote expired on ${esc(fmtDate(q.validUntil + 'T12:00:00'))}. Call us for an updated price.</div>` : ''}
        ${q.status === 'cancelled' ? `<div class="panel muted">This quote was withdrawn. Call us if you still need cars.</div>` : ''}
        ${open ? `<form class="panel stack" id="qa" novalidate><h2>Book it</h2>
          <div class="grid2"><label class="field"><span>Your name</span><input name="name" value="${esc((q.contact && q.contact.name) || '')}" autocomplete="name"></label>
            <label class="field"><span>Mobile</span><input name="phone" type="tel" value="${esc((q.contact && q.contact.phone) || '')}" autocomplete="tel" placeholder="(206) 555-0100"><span class="hint">Your chauffeur texts or calls this number on the day.</span></label></div>
          ${smsConsent('qa-sms', q.company.name, { checked: q.contact && q.contact.smsOk })}
          ${cardOn ? `<span class="label">Card on file</span>${cardFields}` : ''}
          ${q.terms ? `<label class="check small"><input type="checkbox" name="agreeTerms"> <span>I agree to ${esc(q.company.name)}'s <a href="#" id="qa-terms">booking terms</a></span></label>` : ''}
          <div id="qa-err"></div>
          <button class="btn brand big" type="submit">${cardOn ? 'Save card and book' : 'Accept and book'}</button>
          ${q.direct ? '' : '<button class="linkbtn" type="button" id="qa-no">No thanks, decline this quote</button>'}</form>` : ''}
        ${q.company.phone ? `<a class="btn" href="tel:${esc(q.company.phone.replace(/[^\d+]/g, ''))}">Call ${esc(q.company.name)}</a>` : ''}
      </div>`;
      const qc = $('#qc', v);
      if (qc) qc.onsubmit = async (e) => {
        e.preventDefault();
        await busy($('button[type=submit]', qc), async () => {
          try {
            if (stripeCard) { const r = await payApi('checkout', { kind: 'quote', token }); await payGo(r.url); }
            q = await api('public.saveQuoteCard', { token, card: formData(qc) }); draw(); toast('Card saved.');
          } catch (err) { showErr($('#qc-err', v), err); }
        });
      };
      const f = $('#qa', v);
      if (!f) return;
      const qt = $('#qa-terms', v); if (qt) qt.onclick = (e) => { e.preventDefault(); termsModal(q.terms, q.company.name); };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const d = formData(f);
        await busy($('button[type=submit]', f), async () => {
          try {
            if (stripeCard) { if (!String(d.name || '').trim()) throw new Error('Type your name to accept the quote.'); const r = await payApi('checkout', { kind: 'quote', token, name: d.name, phone: d.phone, smsOk: !!d.smsOk, agreeTerms: !!d.agreeTerms }); await payGo(r.url); }
            q = await api('public.acceptQuote', { token, name: d.name, phone: d.phone, smsOk: !!d.smsOk, agreeTerms: !!d.agreeTerms, card: cardOn ? { number: d.number, exp: d.exp } : null }); draw(); window.scrollTo(0, 0);
          } catch (err) { showErr($('#qa-err', v), err); }
        });
      };
      if ($('#qa-no', v)) $('#qa-no', v).onclick = () => {
        const m = openModal({ title: 'Decline this quote', body: `<label class="field"><span>Tell us why (optional)</span><textarea id="qd-why" maxlength="300" placeholder="Found another option, dates changed, over budget"></textarea></label><div id="qd-err"></div>`, footer: '<button class="btn" type="button" data-close>Keep the quote</button><button class="btn danger" type="button" id="qd-go">Decline</button>' });
        $('[data-close]', m).onclick = closeModal;
        $('#qd-go', m).onclick = async () => { try { q = await api('public.declineQuote', { token, reason: $('#qd-why', m).value }); closeModal(); draw(); } catch (err) { showErr($('#qd-err', m), err); } };
      };
    };
    draw();
  }

  // The company's booking terms, read before agreeing. Opens over whatever is on screen.
  function termsModal(text, name) {
    const box = document.createElement('div');
    box.className = 'overlay termsbox';
    box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="Booking terms"><header><h2>${esc(name ? name + ' booking terms' : 'Booking terms')}</h2><button class="x" type="button" aria-label="Close">×</button></header><div class="body"><div class="termstext">${esc(text)}</div></div><footer><button class="btn primary" type="button">Close</button></footer></div>`;
    const close = () => box.remove();
    box.onclick = (e) => { if (e.target === box) close(); };
    $$('button', box).forEach((b) => { b.onclick = close; });
    document.body.appendChild(box);
  }
  function bookingForm(host, opts) {
    if (opts.info && opts.info.company) setTz(opts.info.company);
    // opts: { info: {rates, addons, vehicleTypes}, mode, initial, quoteFn, submitLabel, onSubmit }
    const vt = opts.info.vehicleTypes;
    const ad = opts.info.addons || { childSeat: 20, boosterSeat: 0, meetGreet: 25, extraStop: 20 };
    const seatPrice = (n) => (Number(n) > 0 ? `${money(n)} each` : 'free');
    const dflt = defaultPickup();
    const init = Object.assign({ service: 'transfer', date: dflt.slice(0, 10), time: dflt.slice(11, 16), pickup: '', dropoff: '', hours: opts.info.rates.minHours, passengers: 1, vehicleType: (vt[0] || {}).type, flight: '', notes: '', passengerName: '', passengerPhone: '', passengerEmail: '', smsOk: opts.mode === 'dispatch', childSeats: 0, boosterSeats: 0, meetGreet: false, stops: 0, promoCode: '', accountId: '', poNumber: '', costCenter: '' }, opts.initial || {});
    const accts = opts.accounts || [];
    // opts.biz: the Personal / Business switch for a signed-in customer.
    const biz = opts.biz || null;
    const creditBal = opts.mode === 'customer' ? (opts.credit || 0) : 0;
    if (init.service === 'airport') init.service = 'transfer';
    const pr = init.prefs || {};
    // The office form has no bag limits: it lists up to 30 checked bags and 15 carry-ons.
    const noBagInfo = opts.mode === 'dispatch' || !vt.some((x) => x.bags != null);
    const numOpts = (n, from, sel) => Array.from({ length: n - from + 1 }, (_, i) => `<option value="${i + from}" ${Number(sel) === i + from ? 'selected' : ''}>${i + from}</option>`).join('');
    const state = { bags: 0, carryOns: 0, signName: '', repOn: false, repUntil: '', retOn: false, landOn: false, landDest: '', landDrop: '', retDate: init.date, retTime: '', retFlight: '', prefTemp: pr.temp || '', prefMusic: pr.music || '', prefQuiet: !!pr.quiet, ...init };
    // The customer's saved places: addresses from their past rides, most used first (Dawit 2026-11-08).
    const places = (opts.places || []).slice(0, 6);
    const placeChips = (forId) => places.length ? `<div class="row placechips small" data-for="${forId}"><span class="faint">Your places:</span>${places.map((p, i) => `<button class="chip" type="button" data-place="${i}" title="${esc(p)}">${esc(p.split(',')[0].slice(0, 32))}</button>`).join('')}</div>` : '';
    let stopList = Array.isArray(init.stopList) ? init.stopList.slice() : [];
    // "Add another ride": more transfers booked together, each its own trip.
    let moreList = Array.isArray(init.moreList) ? init.moreList.map((x) => ({ ...x })) : [];
    const defWait = ad.stopWait == null ? 10 : ad.stopWait;
    let stopWaits = stopList.map((x, i) => (Array.isArray(init.stopWaits) && init.stopWaits[i] != null ? init.stopWaits[i] : defWait));
    const pol = opts.info.policy || null;
    // Under "Your details and payment": what happens with payment, matching the company's settings.
    const step2Note = () => {
      const c0 = opts.info.company || (session && session.company) || {};
      if (dispatch) return 'Pick a vehicle and enter the passenger details.';
      if (c0.cards === false) return c0.cash ? `Pick a vehicle and tell us who's riding. You pay ${c0.name || 'the office'} in cash; no card needed.` : "Pick a vehicle and tell us who's riding.";
      const when = pol && pol.chargeWhen === 'before' ? 'Nothing is charged now.' : 'The fare is charged to your card when you book.';
      const hasCard = !!(session && session.user && session.user.card);
      return `Pick a vehicle, tell us who's riding and ${hasCard ? 'check your card' : 'add a card'}${c0.cash ? ' or choose cash' : ''}. ${when}`;
    };
    const dispatch = opts.mode === 'dispatch';
    const agent = opts.mode === 'agent';
    const clients = opts.clients || [];
    if (agent && !state.payBy) state.payBy = 'agent';
    // Passengers and agents book in two steps: the quote (when and where), then
    // the details and payment. The office keeps the one-page form.
    const twoStep = !dispatch;
    let step = twoStep ? 1 : 2;
    host.innerHTML = `
      <div class="booking${twoStep ? ' step1 app' : ''}">
        <form class="panel stack" id="bk-form" novalidate>
          ${twoStep ? `<div class="bkstep-head" id="bk-head1"><span class="stepno">1</span><div><span class="bkstepof">Step 1 of 2</span><h2>Get a quote</h2><p class="small muted">Where and when. You'll see the price before you add any details.</p></div><div class="bkprog" aria-hidden="true"><i class="on"></i><i></i></div></div>` : ''}
          <div class="stack bkstep" id="bk-step1">
          <div class="row segrow"><div class="seg" role="group" aria-label="Type of booking">
            <button type="button" data-service="transfer" aria-pressed="${state.service !== 'hourly'}">Transfer</button>
            <button type="button" data-service="hourly" aria-pressed="${state.service === 'hourly'}">By the hour</button>
          </div><div class="seg" role="group" aria-label="One way or round trip" data-hide="hourly">
            <button type="button" data-trip="one" aria-pressed="${!state.retOn}">One way</button>
            <button type="button" data-trip="round" aria-pressed="${!!state.retOn}">Round trip</button>
          </div><span class="small faint" id="bk-service-hint"></span></div>
          <div class="grid3 whenrow">
            <label class="field"><span>Pickup date</span><input id="bk-date" name="date" type="date" value="${esc(state.date)}" required></label>
            <label class="field"><span>Pickup time${TZ ? ` <small class="faint">(${esc(tzLabel())})</small>` : ''}</span><input id="bk-time" name="time" type="time" step="300" value="${esc(state.time)}" required>${opts.mode !== 'dispatch' && opts.info.minNoticeHours ? `<span class="hint">Book at least ${opts.info.minNoticeHours} hours ahead</span>` : ''}</label>
            <label class="field" data-show="hourly"><span>Hours</span><input id="bk-hours" name="hours" type="number" min="1" max="24" value="${esc(state.hours)}"><span class="hint">Minimum ${opts.info.rates.minHours} hours${(opts.info.rates.hourlyMiles == null ? 20 : opts.info.rates.hourlyMiles) > 0 ? ` · ${opts.info.rates.hourlyMiles == null ? 20 : opts.info.rates.hourlyMiles} miles per hour included` : ''}</span></label>
          </div>
          <div class="routebox"><label class="field rpick"><span>Pickup address</span><input id="bk-pickup" name="pickup" autocomplete="off" placeholder="Hotel, airport or street address" value="${esc(state.pickup)}" required></label>${placeChips('bk-pickup')}
          <div class="stack stops" data-hide="hourly" style="gap:8px"><div id="bk-stops"></div>
            <div><button class="linkbtn" type="button" id="bk-addstop">+ Add a stop on the way</button></div></div>
          <div class="row swaprow" style="justify-content:flex-end;margin:-4px 0"><button class="btn sm" type="button" id="bk-swap" title="Swap pickup and drop-off" aria-label="Swap pickup and drop-off addresses">&#8645; Swap pickup and drop-off</button></div>
          <label class="field rdrop"><span id="bk-drop-label">Drop-off address</span><input id="bk-dropoff" name="dropoff" autocomplete="off" placeholder="Where are you going?" value="${esc(state.dropoff)}"></label>${placeChips('bk-dropoff')}</div>
          <fieldset class="fs flightbox" id="bk-flightf"><legend><span aria-hidden="true">&#9992;</span> Flight information</legend>
            <div class="grid2" id="bk-flightmain">
              <label class="field"><span id="bk-flight-label">Flight number <span class="faint">(required)</span></span><input id="bk-flight" name="flight" class="mono" placeholder="AS 330 or Alaska 330" value="${esc(state.flight)}" autocomplete="off"></label>
              <label class="field" id="bk-ffromf"><span>Arriving from <span class="faint">(optional)</span></span><input id="bk-ffrom" name="flightFrom" placeholder="City, for example Denver" value="${esc(state.flightFrom || '')}" autocomplete="off"></label>
              <label class="field" id="bk-ftof" hidden><span>Flying to <span class="faint">(destination city)</span></span><input id="bk-fto" name="flightTo" placeholder="City, for example Denver" value="${esc(state.flightTo || '')}" autocomplete="off"></label>
            </div>
            <p class="hint" id="bk-flight-hint" style="margin:0">For pickups at the airport, set the pickup time to when the flight lands. We track the flight and move the pickup if it's late.</p>
          </fieldset>
          <div class="stack" data-hide="hourly" style="gap:10px"><input type="checkbox" id="bk-ret" name="retOn" hidden ${state.retOn ? 'checked' : ''}>
            <div class="grid3" id="bk-retf" hidden>
              <label class="field"><span>Return date</span><input id="bk-rdate" name="retDate" type="date" value="${esc(state.retDate)}"></label>
              <label class="field"><span>Return pickup time</span><input id="bk-rtime" name="retTime" type="time" step="300" value="${esc(state.retTime)}"></label>
              <label class="field" id="bk-rflightf"><span>Return flight <span class="faint">(airport pickup)</span></span><input id="bk-rflight" name="retFlight" class="mono" placeholder="AS 330 or Alaska 330" value="${esc(state.retFlight)}" autocomplete="off"></label>
            </div><p class="small faint" id="bk-ret-hint" hidden></p></div>
          <div class="stack morerides" data-hide="hourly" style="gap:10px"><div id="bk-more" class="stack" style="gap:10px"></div>
            <div><button class="linkbtn" type="button" id="bk-addride">+ Add another ride</button> <span class="small faint">Same confirmation, multiple bookings.</span></div></div>
          ${twoStep ? `<div id="bk-err1"></div><div class="bkcta"><button class="btn brand big" type="button" id="bk-next">Get my quote</button></div>` : ''}
          </div>
          ${twoStep ? `<div class="bkstep-sum" id="bk-sum" hidden><div class="stack" style="gap:2px"><span class="label">Your ride</span><span id="bk-sumtext"></span></div><button class="btn sm" type="button" id="bk-back">Change</button></div>
          <div class="bkstep-head" id="bk-head2" hidden><span class="stepno">2</span><div><span class="bkstepof">Step 2 of 2</span><h2>Your details and payment</h2><p class="small muted">${esc(step2Note())}</p></div><div class="bkprog" aria-hidden="true"><i class="on"></i><i class="on"></i></div></div>` : ''}
          <div class="stack bkstep" id="bk-step2"${twoStep ? ' hidden' : ''}>
          <fieldset class="fs landfs" id="bk-land" hidden><legend><label class="switch"><input type="checkbox" id="bk-land-on" name="landOn" ${state.landOn ? 'checked' : ''}><span id="bk-land-title">${dispatch ? 'Add a pickup when they land' : 'Add a ride when you land'}</span></label></legend>
            <p class="small muted" id="bk-land-info"></p>
            <div class="grid2" id="bk-landf" hidden>
              <label class="field"><span>Landing at</span><select id="bk-land-dest" name="landDest"></select></label>
              <label class="field"><span id="bk-land-droplabel">Where to</span><input id="bk-land-drop" name="landDrop" autocomplete="off" placeholder="Hotel or street address" value="${esc(state.landDrop || '')}"></label>
            </div><div id="bk-land-price" class="landprice"></div></fieldset>
          <div class="field"><span>Vehicle</span>
            <div class="vehicles">${vt.map((v) => `<button type="button" class="vcard" data-vehicle="${esc(v.type)}" aria-pressed="${state.vehicleType === v.type}">${carPic(v.type, v.photo)}<b>${esc(v.type)} <em class="vbadge" data-vbadge="${esc(v.type)}" hidden>Suggested</em></b><span class="vnote" data-vnote="${esc(v.type)}" hidden></span><span>${v.capacity} passengers${v.bags != null ? ` · ${v.bags} checked bag${v.bags === 1 ? '' : 's'}${v.carry ? ` · ${v.carry} carry-on${v.carry === 1 ? '' : 's'}` : ''}` : ''}</span>${v.models ? `<span class="vmodel">${esc(v.models)}</span>` : ''}<span class="vprice" data-vprice="${esc(v.type)}"></span></button>`).join('') || '<p class="faint small">No vehicles yet. Add vehicles in the dispatch office first.</p>'}</div>
          </div>
          <div class="grid3 paxrow">
            <label class="field"><span>Passengers</span><select id="bk-pax" name="passengers">${numOpts(Math.max(Number(state.passengers) || 1, ...vt.map((x) => x.capacity || 1), 1, opts.mode === 'dispatch' ? 60 : 1), 1, state.passengers)}</select></label>
            <label class="field"><span>Checked bags</span><select id="bk-bags" name="bags">${numOpts(Math.max(Number(state.bags) || 0, ...vt.map((x) => x.bags || 0), 0, noBagInfo ? 30 : 0), 0, state.bags)}</select></label>
            <label class="field"><span>Carry-ons</span><select id="bk-carry" name="carryOns">${numOpts(Math.max(Number(state.carryOns) || 0, ...vt.map((x) => x.carry || 0), 0, noBagInfo ? 15 : 0), 0, state.carryOns)}</select></label>
          </div>
          <div class="hint" id="bk-bags-hint"></div>
          ${agent ? `<div class="agentbox stack" style="gap:10px"><div class="spread"><b>Your client</b>${clients.length ? `<select class="input" id="bk-client" style="width:auto;min-height:34px" aria-label="Saved clients"><option value="">Saved clients…</option>${clients.map((c, i) => `<option value="${i}">${esc(c.name)}${c.trips ? ` (${c.trips} ride${c.trips === 1 ? '' : 's'})` : ''}</option>`).join('')}</select>` : ''}</div>` : ''}
          <div class="grid2">
            <label class="field"><span>${agent ? "Client's first and last name" : 'Passenger first and last name'}</span><input id="bk-name" name="passengerName" autocomplete="name" value="${esc(state.passengerName)}" required>${dispatch || agent ? '' : '<span class="hint">Booking for someone else? Put their name and mobile.</span>'}</label>
            <label class="field"><span>${agent ? "Client's mobile" : 'Passenger mobile'}</span><input id="bk-phone" name="passengerPhone" type="tel" value="${esc(state.passengerPhone)}" required><span class="hint">The chauffeur texts this number.</span></label>
          </div>
          ${opts.guest ? `<label class="field"><span>Your email</span><input id="bk-gemail" type="email" autocomplete="email" required value="${esc(state.guestEmail || '')}"><span class="hint">Your confirmation goes here. No account needed. <button class="linkbtn" type="button" id="bk-signin">Have an account? Sign in</button></span></label>` : ''}
          ${opts.guest && !biz ? `<div class="field" id="bk-gbizf"><span>This ride is</span><div class="modesw" role="radiogroup" aria-label="Personal or business ride"><button type="button" role="radio" data-gbiz="personal" aria-checked="${state.gbiz !== 'business'}">Personal</button><button type="button" role="radio" data-gbiz="business" aria-checked="${state.gbiz === 'business'}">Business<span class="modesw-co">Travelling for work</span></button><span class="modesw-knob" aria-hidden="true"></span></div>
            <div id="bk-gbiz" class="stack gbiz" style="gap:10px"${state.gbiz === 'business' ? '' : ' hidden'}>
              ${opts.info.bizPct ? `<p class="gbiz-offer"><b>${esc(String(opts.info.bizPct))}% off</b> every ride for business travelers.</p>` : ''}
              ${BIZ_VIDEOS[opts.info.company && opts.info.company.slug] ? `<video class="gbiz-video" controls playsinline muted preload="none" poster="${BIZ_VIDEOS[opts.info.company.slug]}.jpg"><source src="${BIZ_VIDEOS[opts.info.company.slug]}.mp4" type="video/mp4"></video>` : ''}
              <div class="grid2"><label class="field"><span>Company name</span><input id="bk-gbco" autocomplete="organization" value="${esc(state.gbizCo || '')}"></label>
                <label class="field"><span>Email for invoices <span class="faint">(optional)</span></span><input id="bk-gbmail" type="email" placeholder="Same as your email" value="${esc(state.gbizMail || '')}"></label></div>
              <label class="field"><span>PO number or cost center <span class="faint">(optional)</span></span><input id="bk-gbpo" value="${esc(state.gbizPo || '')}"></label>
              <p class="small muted" style="margin:0">Today's ride is paid by card. We'll also ask ${esc((opts.info.company && opts.info.company.name) || 'us')} to open a company account for you, so later rides can go on a monthly invoice.</p>
            </div></div>` : ''}
          <label class="check smsok"><input type="checkbox" id="bk-sms" ${state.smsOk ? 'checked' : ''}> <span>${dispatch ? 'The passenger agreed to get ride texts at this number. Untick if they did not; they then get emails only.' : smsConsentText(opts.info.company && opts.info.company.name, agent)}</span></label>
          ${agent ? `<label class="field"><span>Client's email</span><input id="bk-email" name="passengerEmail" type="email" value="${esc(state.passengerEmail)}" required><span class="hint">Your client gets the confirmation and chauffeur details. You get a copy by email.</span></label>
            <div class="field"><span>Who pays</span><div class="stack" role="radiogroup" style="gap:6px">
              <label class="check"><input type="radio" name="payBy" value="agent" id="bk-payby-agent" ${state.payBy !== 'passenger' ? 'checked' : ''}><span>My card on file</span></label>
              <label class="check"><input type="radio" name="payBy" value="passenger" id="bk-payby-passenger" ${state.payBy === 'passenger' ? 'checked' : ''}><span>My client: text them a link to add their card</span></label></div></div></div>` : ''}
          ${dispatch ? `<label class="field"><span>Passenger email</span><input id="bk-email" name="passengerEmail" type="email" value="${esc(state.passengerEmail)}"><span class="hint">The confirmation goes here. It also links the trip to a customer account and applies their account discount.</span></label>` : ''}
          ${biz ? `<div class="field" id="bk-bizf"><span>This ride is</span><div class="modesw" role="radiogroup" aria-label="Personal or business ride"><button type="button" role="radio" data-bkmode="personal" aria-checked="${!state.accountId}">Personal</button><button type="button" role="radio" data-bkmode="business" aria-checked="${!!state.accountId}">${biz.account && biz.account.kind === 'family' ? 'Family' : 'Business'}${biz.account ? `<span class="modesw-co">${esc(biz.account.name)}</span>` : ''}</button><span class="modesw-knob" aria-hidden="true"></span></div><div id="bk-biznote" class="small muted"></div></div>` : ''}
          ${accts.length ? `<div class="grid3">
            <label class="field" ${biz ? 'hidden' : ''}><span>Bill to</span><select id="bk-acct" name="accountId"><option value="">${dispatch ? 'Passenger pays' : "I'll pay myself"}</option>${accts.map((a) => `<option value="${a.id}" ${state.accountId === a.id ? 'selected' : ''}>${esc(a.name)} (monthly invoice)</option>`).join('')}</select></label>
            <label class="field" data-acct><span id="bk-po-label">PO number</span><input id="bk-po" name="poNumber" value="${esc(state.poNumber)}" autocomplete="off"></label>
            <label class="field" data-acct><span>Cost center <span class="faint">(optional)</span></span><input id="bk-cc" name="costCenter" value="${esc(state.costCenter)}" autocomplete="off"></label>
          </div>` : ''}
          ${dispatch ? `<label class="field custprice" style="max-width:340px"><span>Custom price ($) <span class="faint">(optional, office only)</span></span><input id="bk-custom" name="priceOverride" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Leave blank to use your rates" value="${esc(state.priceOverride == null ? '' : state.priceOverride)}"><span class="hint">The total the passenger pays for this ride, all in. Customers never see this box.</span></label>` : ''}
          ${creditBal > 0 ? `<label class="switch creditsw" id="bk-creditf"><input type="checkbox" id="bk-credit" ${state.useCredit !== false ? 'checked' : ''}><span>Use my ride credit (<b>${money(creditBal)}</b> available) on this ride</span></label>` : ''}
          <div class="field"><span>Extras</span>
            <div class="grid3">
              <label class="field"><span class="small muted">Car seats, infant to 5 years (${seatPrice(ad.childSeat)})</span><select id="bk-child" name="childSeats">${[0, 1, 2, 3].map((n) => `<option value="${n}" ${Number(state.childSeats) === n ? 'selected' : ''}>${n ? n : 'None'}</option>`).join('')}</select></label>
              <label class="field"><span class="small muted">Booster seats, 6 to 8 years (${seatPrice(ad.boosterSeat)})</span><select id="bk-booster" name="boosterSeats">${[0, 1, 2, 3].map((n) => `<option value="${n}" ${Number(state.boosterSeats) === n ? 'selected' : ''}>${n ? n : 'None'}</option>`).join('')}</select></label>
              <label class="switch" style="align-self:end;min-height:40px"><input type="checkbox" id="bk-meet" name="meetGreet" ${state.meetGreet ? 'checked' : ''}><span>Meet &amp; greet: chauffeur waits inside with a name sign (${money(ad.meetGreet)})</span></label>
            </div>
            <label class="field" id="bk-signf" hidden><span>Name on the greeting sign</span><input id="bk-sign" name="signName" maxlength="60" value="${esc(state.signName)}" placeholder="Leave blank to use the passenger name"></label></div>
          <fieldset class="fs repfs"><legend><label class="switch"><input type="checkbox" id="bk-rep" name="repOn" ${state.repOn ? 'checked' : ''}><span>Repeat this ride</span></label></legend>
            <div class="stack" id="bk-repf" style="gap:10px" hidden>
              <div class="field"><span>Every</span><div class="repdays">${C.DAYS.map((k) => `<label class="switch"><input type="checkbox" data-rday="${k}"><span>${k[0].toUpperCase() + k.slice(1, 3)}</span></label>`).join('')}</div></div>
              <label class="field"><span>Last date</span><input id="bk-runtil" name="repUntil" type="date" value="${esc(state.repUntil || '')}"></label>
              <p class="small muted" id="bk-rep-hint"></p></div></fieldset>
          <fieldset class="fs"><legend>Ride preferences <span class="faint small">(optional${dispatch ? '' : ', saved for next time'})</span></legend>
            <div class="grid3">
              <label class="field"><span>Temperature</span><select id="bk-temp" name="prefTemp">${Object.entries(C.TEMPS).map(([k, l]) => `<option value="${k}" ${state.prefTemp === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
              <label class="field"><span>Music</span><select id="bk-music" name="prefMusic">${Object.entries(C.MUSIC).map(([k, l]) => `<option value="${k}" ${state.prefMusic === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
              <label class="switch" style="align-self:end;min-height:40px"><input type="checkbox" id="bk-quiet" name="prefQuiet" ${state.prefQuiet ? 'checked' : ''}><span>Quiet ride, no small talk</span></label>
            </div></fieldset>
          <div class="grid2">
            <label class="field"><span>Promo code</span><input id="bk-promo" name="promoCode" class="mono" value="${esc(state.promoCode)}" autocomplete="off" style="text-transform:uppercase"></label>
            <div></div>
          </div>
          <label class="field"><span>Notes for the chauffeur</span><textarea id="bk-notes" name="notes" placeholder="Accessibility needs, a special occasion, anything else">${esc(state.notes)}</textarea></label>
          <div id="bk-err"></div>
          ${twoStep ? `<div class="bk-stepnav"><button class="btn" type="button" id="bk-prev">&larr; Previous</button><button class="btn brand" type="button" id="bk-tonext">Next: review and pay &rarr;</button></div>
          <div class="bkbar" id="bk-bar" hidden><div class="bkbar-price"><span class="small muted">Total</span><b id="bk-bartotal"></b></div><button class="btn brand" type="button" id="bk-barbtn">Review and pay</button></div>` : ''}
          </div>
        </form>
        <aside class="panel stack quote" id="bk-aside" aria-live="polite"${twoStep ? ' hidden' : ''}>
          <span class="label">Your quote</span>
          <div id="bk-quote"><p class="faint small">Enter pickup and drop-off to see the price.</p></div>
          <div id="bk-flightinfo"></div>
          <div id="bk-card"></div>
          ${!dispatch && opts.info.terms ? `<label class="check small"><input type="checkbox" id="bk-terms"> <span>I agree to ${esc((opts.info.company && opts.info.company.name) || 'the company')}'s <a href="#" id="bk-terms-open">booking terms</a></span></label>` : ''}
          <button class="btn ${dispatch ? 'primary' : 'brand'} big" type="button" id="bk-submit">${esc(opts.submitLabel || 'Book this ride')}</button>
          <div class="small muted stack policy" id="bk-policy" style="gap:4px"></div>
          <p class="small faint" id="bk-mapnote">Distances are estimated for now. They become exact once Google Maps is connected.</p>
        </aside>
      </div>`;
    const form = $('#bk-form', host);
    const bizNote = (business) => {
      const el = $('#bk-biznote', form); if (!el) return;
      const r = session.user && session.user.bizRequest;
      el.innerHTML = biz.account ? (business ? (biz.account.kind === 'family' ? `Goes on the ${esc(biz.account.name)} monthly bill. Nothing goes on your card.` : `Billed to ${esc(biz.account.name)} on the monthly invoice. Nothing goes on your card.`) : 'Paid with your own card.')
        : business ? (r && r.status === 'pending' ? bizWaitText(r) + ' Until then, rides are personal.' : 'Business rides need a company account. <button class="linkbtn" type="button" id="bk-bizsetup">Set up business rides</button>') : '';
      const b = $('#bk-bizsetup', el); if (b) b.onclick = () => bizSetupModal(() => bizNote(true));
    };
    if (biz) {
      const pick = (m) => {
        const business = m === 'business';
        if (business && !biz.account) return bizNote(true);
        $$('[data-bkmode]', form).forEach((x) => x.setAttribute('aria-checked', String(x.dataset.bkmode === m)));
        const sel = $('#bk-acct', form);
        if (sel && biz.account) { sel.value = business ? biz.account.id : ''; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        bizNote(business);
        if (biz.onMode) biz.onMode(m);
      };
      $$('[data-bkmode]', form).forEach((b) => { b.onclick = () => pick(b.dataset.bkmode); });
      bizNote(!!state.accountId);
    }
    // A first-time guest can mark the ride as business travel (see public.guestBook).
    $$('[data-gbiz]', form).forEach((b) => {
      b.onclick = () => {
        state.gbiz = b.dataset.gbiz;
        $$('[data-gbiz]', form).forEach((x) => x.setAttribute('aria-checked', String(x.dataset.gbiz === state.gbiz)));
        const box = $('#bk-gbiz', form); if (box) box.hidden = state.gbiz !== 'business';
        if (state.gbiz === 'business') { const co = $('#bk-gbco', form); if (co && !co.value) co.focus(); }
      };
    });
    let movedFrom = '';
    // The office chose a vehicle by hand: keep it, only show which one we would suggest.
    let pickedByHand = !!(opts.initial && opts.initial.vehicleType) || !!(opts.init && opts.init.vehicleType);
    const sync = () => {
      Object.assign(state, formData(form));
      $$('[data-show]', form).forEach((el) => { el.hidden = el.dataset.show !== state.service; });
      $$('[data-hide]', form).forEach((el) => { el.hidden = el.dataset.hide === state.service; });
      $('#bk-drop-label', form).textContent = state.service === 'hourly' ? 'Drop-off address (optional)' : 'Drop-off address';
      const acc = accts.find((a) => a.id === state.accountId);
      $$('[data-acct]', form).forEach((el) => { el.hidden = !acc; });
      const crf = $('#bk-creditf', form); if (crf) crf.hidden = !!acc;
      const pol = $('#bk-po-label', form); if (pol) pol.innerHTML = acc && acc.requirePo ? 'PO number <span class="faint">(required)</span>' : 'PO number <span class="faint">(optional)</span>';
      const airport = C.isAirport(state.pickup) || C.isAirport(state.dropoff);
      // Only an arrival flight is asked: the box shows for an airport pickup, never for a drop-off.
      if (twoStep) {
        // Flight details are asked on page 2: the arrival flight for an airport
        // pickup, and the return flight when the return picks up at the airport.
        // Rides to the airport ask for the departing flight too (required), and where it goes,
        // so a pickup at the destination can be set up.
        const fIn = C.isAirport(state.pickup), fRet = !!state.retOn && state.service !== 'hourly' && C.isAirport(state.dropoff);
        const fOut = !fIn && state.service !== 'hourly' && C.isAirport(state.dropoff);
        $('#bk-flightmain', form).hidden = !fIn && !fOut; $('#bk-flight-hint', form).hidden = !fIn && !fOut;
        $('#bk-flightf', form).hidden = !fIn && !fOut && !fRet;
        $('#bk-flight-label', form).innerHTML = fOut ? 'Departing flight <span class="faint">(required)</span>' : 'Arriving flight <span class="faint">(required)</span>';
        $('#bk-ffromf', form).hidden = fOut; $('#bk-ftof', form).hidden = !fOut;
        $('#bk-flight-hint', form).textContent = fOut ? 'We plan your drop-off around your flight. Need a ride when you land? Add it below.' : "For pickups at the airport, set the pickup time to when the flight lands. We track the flight and move the pickup if it's late.";
      }
      stopList = $$('[data-stop]', form).map((i) => i.value);
      stopWaits = $$('[data-swait]', form).map((i) => Number(i.value));
      $('#bk-addstop', form).hidden = stopList.length >= C.MAX_STOPS;
      $('#bk-signf', form).hidden = !state.meetGreet;
      $('#bk-retf', form).hidden = !state.retOn;
      $('#bk-repf', form).hidden = !state.repOn;
      if (state.repOn) {
        if (!$$('[data-rday]:checked', form).length && state.date) { const wd = C.DAYS[(new Date(state.date + 'T12:00:00').getDay() + 6) % 7]; const x = $(`[data-rday="${wd}"]`, form); if (x) x.checked = true; }
        if (!state.repUntil && state.date) { const u = new Date(state.date + 'T12:00:00'); u.setDate(u.getDate() + 28); state.repUntil = toLocalInput(u).slice(0, 10); $('#bk-runtil', form).value = state.repUntil; }
        const n = repeatCount();
        $('#bk-rep-hint', form).textContent = n ? `${n + 1} rides in all, the first one plus ${n} more at the same time${state.retOn ? ', each with its return' : ''}. The first ride is charged now and each later one 24 hours before its pickup. You can cancel the rest of the series at any time.` : 'Pick the days and a last date after the first ride.';
      }
      $('#bk-landf', form).hidden = !state.landOn;
      $('#bk-rflightf', form).hidden = !C.isAirport(state.dropoff) || (twoStep && !(state.retOn && state.service !== 'hourly'));
      const rh = $('#bk-ret-hint', form); rh.hidden = !state.retOn; rh.textContent = state.dropoff ? `Picks up at ${state.dropoff.split(',')[0]} and goes back to ${(state.pickup || 'the pickup').split(',')[0]}${stopList.filter(Boolean).length ? ', with the same stops in reverse' : ''}.` : '';
      // Which vehicle suits the trip: the smallest one that takes the passengers and the bags
      // (Dawit 2026-12-02). It is marked "Suggested" on its card for the customer and the office.
      const roomFor = (x) => Number(state.passengers || 1) <= (x.capacity || 0) && (x.bags == null || C.bagFits(x.type, x.bags, x.carry, state.bags, state.carryOns));
      const bySize = vt.slice().sort((a, b) => (a.capacity || 0) - (b.capacity || 0) || (a.bags || 0) - (b.bags || 0));
      const best = bySize.find(roomFor) || null;
      const need = `${Number(state.passengers || 1)} passenger${Number(state.passengers || 1) === 1 ? '' : 's'}${Number(state.bags) || Number(state.carryOns) ? ` and ${(Number(state.bags) || 0) + (Number(state.carryOns) || 0)} bag${(Number(state.bags) || 0) + (Number(state.carryOns) || 0) === 1 ? '' : 's'}` : ''}`;
      // The office: follow the suggestion until someone picks a vehicle by hand.
      if (opts.mode === 'dispatch' && !pickedByHand && best && state.vehicleType !== best.type) {
        state.vehicleType = best.type; $$('[data-vehicle]', form).forEach((x) => x.setAttribute('aria-pressed', x.dataset.vehicle === best.type));
      }
      $$('[data-vbadge]', form).forEach((el) => { el.hidden = !best || el.dataset.vbadge !== best.type; if (!el.hidden) el.title = `The smallest vehicle that takes ${need}`; });
      $$('[data-vnote]', form).forEach((el) => { const x = vt.find((y) => y.type === el.dataset.vnote); const small = x && !roomFor(x); el.hidden = !small; el.textContent = small ? `Too small for ${need}` : ''; el.closest('.vcard').classList.toggle('vsmall', !!small); });
      // Too many passengers or bags for the chosen vehicle: move up to the smallest one that fits.
      const fitsV = (x) => opts.mode === 'dispatch' || roomFor(x);
      let vt0 = vt.find((x) => x.type === state.vehicleType);
      if (vt0 && !fitsV(vt0)) {
        const up = vt.find(fitsV);
        if (up) { movedFrom = vt0.type; state.vehicleType = up.type; vt0 = up; $$('[data-vehicle]', form).forEach((x) => x.setAttribute('aria-pressed', x.dataset.vehicle === up.type)); }
      }
      if (movedFrom) { const was = vt.find((x) => x.type === movedFrom); if (!was || fitsV(was)) movedFrom = ''; }
      const bh = $('#bk-bags-hint', form);
      if (bh) bh.textContent = !vt0 || vt0.bags == null ? '' : opts.mode === 'dispatch' && !roomFor(vt0) ? (best ? `${/^(SUV|[AEIOU])/.test(vt0.type) ? 'An' : 'A'} ${vt0.type} is too small for ${need}. Suggested: ${best.type}. You can still keep the ${vt0.type}.` : `No single vehicle takes ${need}. Book a second vehicle.`) : opts.mode === 'dispatch' && best && best.type === vt0.type && !pickedByHand ? `Suggested for ${need}: ${best.type}.` : movedFrom && movedFrom !== vt0.type ? `We moved you from ${movedFrom} to ${vt0.type}: your passengers and bags need the bigger vehicle.` : !fitsV(vt0) ? 'That is more than one vehicle takes. Book a second vehicle or call us.' : `${/^(SUV|[AEIOU])/.test(vt0.type) ? 'An' : 'A'} ${vt0.type} takes up to ${vt0.bags} checked bag${vt0.bags === 1 ? '' : 's'}${vt0.type === 'Sedan' ? `, or ${Math.max(0, vt0.bags - 1)} checked and ${vt0.carry} carry-ons` : ` and ${vt0.carry} carry-ons`}.`;
      drawPolicy(); drawCard();
    };
    // Later dates the ride repeats on (the server makes the same list).
    function repeatCount() {
      const days = $$('[data-rday]:checked', form).map((x) => x.dataset.rday);
      if (!days.length || !state.date || !state.repUntil || state.repUntil <= state.date) return 0;
      let n = 0; const d = new Date(state.date + 'T12:00:00'), end = new Date(state.repUntil + 'T12:00:00');
      for (d.setDate(d.getDate() + 1); d <= end && n < 400; d.setDate(d.getDate() + 1)) if (days.includes(C.DAYS[(d.getDay() + 6) % 7])) n++;
      return n;
    }
    function drawStops() {
      const box = $('#bk-stops', form);
      const waits = (i) => { const w = stopWaits[i] == null ? defWait : stopWaits[i]; return [...new Set([...C.STOP_WAITS, w])].sort((a, b) => a - b).map((m) => `<option value="${m}" ${m === w ? 'selected' : ''}>${m} min</option>`).join(''); };
      box.innerHTML = stopList.map((x, i) => `<div class="stoprow"><label class="field grow"><span>Stop ${i + 1}</span><input data-stop="${i}" autocomplete="off" placeholder="Address of the stop" value="${esc(x)}"></label><label class="field swait"><span>Wait there</span><select data-swait="${i}" aria-label="Wait at stop ${i + 1}">${waits(i)}</select></label><button class="btn sm" type="button" data-rmstop="${i}" aria-label="Remove stop ${i + 1}">Remove</button></div>`).join('');
      $$('[data-swait]', box).forEach((sel) => { sel.onchange = () => { sync(); requote(); }; });
      $$('[data-stop]', box).forEach((inp) => addressAutocomplete(inp, acSlug));
      $$('[data-rmstop]', box).forEach((b) => { b.onclick = () => { stopList.splice(+b.dataset.rmstop, 1); stopWaits.splice(+b.dataset.rmstop, 1); drawStops(); sync(); requote(); }; });
    }
    function drawMore() {
      const box = $('#bk-more', form);
      box.innerHTML = moreList.map((m, i) => `<div class="moreride stack" style="gap:8px"><div class="spread"><b>Ride ${i + 2}</b><button class="linkbtn small danger" type="button" data-rmride="${i}">Remove</button></div>
        <div class="grid3"><label class="field"><span>Pickup date</span><input type="date" data-mr="${i}" data-k="date" value="${esc(m.date)}"></label>
          <label class="field"><span>Pickup time</span><input type="time" step="300" data-mr="${i}" data-k="time" value="${esc(m.time)}"></label>
          <label class="field"><span>Flight <span class="faint">(airport pickup)</span></span><input class="mono" data-mr="${i}" data-k="flight" placeholder="AS 330 or Alaska 330" autocomplete="off" value="${esc(m.flight)}"></label></div>
        <label class="field"><span>Pickup address</span><input data-mr="${i}" data-k="pickup" autocomplete="off" placeholder="Hotel, pier, airport or street address" value="${esc(m.pickup)}"></label>
        <label class="field"><span>Drop-off address</span><input data-mr="${i}" data-k="dropoff" autocomplete="off" placeholder="Where to?" value="${esc(m.dropoff)}"></label>
        ${dispatch ? `<div class="grid2"><label class="field"><span>Traveler name <span class="faint">(if someone else)</span></span><input data-mr="${i}" data-k="travName" autocomplete="off" placeholder="Same as ride 1" value="${esc(m.travName || '')}"></label>
          <label class="field"><span>Traveler mobile</span><input data-mr="${i}" data-k="travPhone" type="tel" autocomplete="off" placeholder="Same as ride 1" value="${esc(m.travPhone || '')}"></label></div>` : ''}</div>`).join('');
      $$('[data-mr]', box).forEach((inp) => {
        const upd = () => { moreList[+inp.dataset.mr][inp.dataset.k] = inp.value; requote(); };
        inp.addEventListener('input', upd); inp.addEventListener('change', upd);
        if (inp.dataset.k === 'pickup' || inp.dataset.k === 'dropoff') addressAutocomplete(inp, acSlug);
      });
      $$('[data-rmride]', box).forEach((b) => { b.onclick = () => { moreList.splice(+b.dataset.rmride, 1); drawMore(); requote(); }; });
      $('#bk-addride', form).hidden = moreList.length >= 9;
    }
    function drawPolicy() {
      const el = $('#bk-policy', host);
      if (!el || !pol) return;
      const when = state.date && state.time ? atLocal(`${state.date}T${state.time}`) : null;
      const until = when && !isNaN(when) ? new Date(when.getTime() - pol.cancelHours * 3600e3) : null;
      const waits = `Free waiting: ${pol.waitAirport} min after landing at the airport, ${pol.waitOther} min elsewhere${opts.info.rates.waitPerMin ? `, then ${money(opts.info.rates.waitPerMin)}/min` : ''}.${pol.noShowFeePct ? ` A no-show is charged ${pol.noShowFeePct === 100 ? 'the full fare' : pol.noShowFeePct + '% of the fare'}.` : ''}`;
      const fee = pol.cancelFeePct === 100 ? 'the full fare' : pol.cancelFeePct + '% of the fare';
      if (pol.cancelHours && pol.cancelFeePct && until && until.getTime() <= Date.now()) { el.innerHTML = `<div>This pickup is less than ${pol.cancelHours} hours away, so cancelling costs ${fee}.</div><div>${waits}</div>`; return; }
      el.innerHTML = `<div>${pol.cancelHours ? `Free cancellation until ${until ? esc(fmtDT(until.toISOString())) : `${pol.cancelHours} hours before pickup`}${pol.cancelFeePct ? `; after that ${pol.cancelFeePct === 100 ? 'the full fare' : pol.cancelFeePct + '% of the fare'} is charged` : ''}.` : 'Free cancellation until pickup.'}</div><div>${waits}</div>`;
    }
    // Card on file. Nothing is charged at booking: the fare goes on the card
    // chargeHours before pickup and extras after the ride.
    const co = opts.info.company || session.company || {};
    const saved = () => (session && session.user && session.user.role === 'customer' && session.user.card) || null;
    let newCard = false, cardKey = null;
    function drawCard() {
      const el = $('#bk-card', host);
      if (!el) return;
      const key = [state.accountId, newCard, !!saved(), dispatch, state.payBy, state.payCash].join('|');
      if (key === cardKey) return;
      cardKey = key;
      // Cash paid to the office: offered next to card, or on its own when the company takes no cards.
      const cashPick = co.cash && !state.accountId && !dispatch && !(agent && state.payBy === 'passenger');
      if (cashPick && co.cards === false) state.payCash = true;
      const cashNote = `<div class="cardbox"><b class="small">Pay cash to ${esc(co.name || 'the office')}</b><p class="small muted">No card needed now. Pay ${esc(co.name || 'the office')} before your ride; your chauffeur doesn't take payment.</p></div>`;
      if (cashPick && co.cards !== false) {
        el.innerHTML = `<div class="seg" role="group" aria-label="How to pay" style="margin-bottom:8px"><button type="button" data-pay="card" aria-pressed="${!state.payCash}">Pay by card</button><button type="button" data-pay="cash" aria-pressed="${!!state.payCash}">Pay cash</button></div><div id="bk-cardbody"></div>`;
        $$('[data-pay]', el).forEach((b) => { b.onclick = () => { state.payCash = b.dataset.pay === 'cash'; drawCard(); }; });
        if (state.payCash) { $('#bk-cardbody', el).innerHTML = cashNote; return; }
      } else if (cashPick) { el.innerHTML = cashNote; return; }
      const box = $('#bk-cardbody', el) || el;
      if (opts.payNote) { box.innerHTML = `<p class="note small">${esc(opts.payNote)}</p>`; return; }
      if (co.cards === false || state.accountId) { box.innerHTML = ''; return; }
      if (dispatch || (agent && state.payBy === 'passenger')) {
        box.innerHTML = `<p class="note small">Paid by card on file. We text the ${agent ? 'client' : 'passenger'} a link to save their card.</p>`;
        return;
      }
      const hrs = (pol && pol.chargeHours != null ? pol.chargeHours : 24);
      const how = pol && pol.chargeWhen === 'before' ? `Nothing is charged now. The fare goes on your card ${hrs} hours before pickup (right away if pickup is sooner), and extras like waiting time or an added stop after the ride.` : `The fare is charged to your card when you book. Extras like waiting time, an added stop or a new destination go on the same card after the ride${pol && pol.cancelHours ? `, and cancelling at least ${pol.cancelHours} hours before pickup gets a full refund` : ''}.`;
      const k = saved();
      if (k && !newCard) {
        box.innerHTML = `<div class="cardbox"><div class="spread"><span class="small"><b>Card on file</b><br>${esc(cardName(k))}${k.exp ? ` · exp ${esc(k.exp)}` : ''}</span>${co.payMode === 'demo' ? '<button class="linkbtn small" type="button" id="bk-newcard">Use another card</button>' : ''}</div><p class="small muted">${how}</p></div>`;
        const b = $('#bk-newcard', box); if (b) b.onclick = () => { newCard = true; drawCard(); };
      } else if (co.payMode === 'stripe') {
        box.innerHTML = `<div class="cardbox"><b class="small">Card on file</b><p class="small muted">After you book, you'll save your card on a secure payment page. ${how}</p></div>`;
      } else {
        box.innerHTML = `<div class="cardbox stack" style="gap:8px"><b class="small">Card on file</b>
          <label class="field"><span>Card number</span><input id="bk-cardno" class="mono" inputmode="numeric" autocomplete="cc-number" value="${esc(state.cardNo || '4242 4242 4242 4242')}"></label>
          <label class="field"><span>Expiry (MM/YY)</span><input id="bk-cardexp" class="mono" autocomplete="cc-exp" value="${esc(state.cardExp || '12/30')}"></label>
          <p class="small muted">${how}${co.payMode === 'demo' ? ' Demo: no real card is charged; a card ending 0341 shows a decline.' : ''}</p></div>`;
        $('#bk-cardno', box).oninput = (e) => { state.cardNo = e.target.value; };
        $('#bk-cardexp', box).oninput = (e) => { state.cardExp = e.target.value; };
      }
    }
    const setService = (s) => { state.service = s; $$('[data-service]', form).forEach((b) => b.setAttribute('aria-pressed', b.dataset.service === s)); sync(); requote(); };
    $$('[data-service]', form).forEach((b) => { b.onclick = () => setService(b.dataset.service); });
    $$('[data-trip]', form).forEach((b) => { b.onclick = () => {
      const on = b.dataset.trip === 'round'; $('#bk-ret', form).checked = on;
      $$('[data-trip]', form).forEach((x) => x.setAttribute('aria-pressed', x === b));
      sync(); requote(); if (on && !$('#bk-rtime', form).value) $('#bk-rdate', form).focus();
    }; });
    $$('[data-vehicle]', form).forEach((b) => { b.onclick = () => { movedFrom = ''; pickedByHand = true; state.vehicleType = b.dataset.vehicle; $$('[data-vehicle]', form).forEach((x) => x.setAttribute('aria-pressed', x === b)); sync(); requote(); }; });
    let qt = null, qn = 0;
    const booking = () => {
      const { date, time, retOn, retDate, retTime, retFlight, prefTemp, prefMusic, prefQuiet, stops, landOn, landDest, landDrop, repOn, repUntil, ...rest } = state;
      const when = date && time ? atLocal(`${date}T${time}`) : null;
      const rwhen = retOn && retDate && retTime ? atLocal(`${retDate}T${retTime}`) : null;
      const keep = stopList.map((x, i) => i).filter((i) => stopList[i].trim());
      const out = { ...rest, stopList: state.service === 'hourly' ? [] : keep.map((i) => stopList[i]), stopWaits: state.service === 'hourly' ? [] : keep.map((i) => stopWaits[i] == null ? defWait : stopWaits[i]), prefs: { temp: prefTemp, music: prefMusic, quiet: prefQuiet }, pickupAt: when && !isNaN(when) ? when.toISOString() : '' };
      const smsBox = $('#bk-sms', host); if (smsBox) out.smsOk = !!smsBox.checked && !!String(out.passengerPhone || '').trim();
      if (landDest || landOn) out.landing = { on: !!landOn && !$('#bk-land', host).hidden, dest: state.flight === landFlight ? landDest : '', dropoff: landDrop };
      if (repOn) out.repeat = { on: true, days: $$('[data-rday]:checked', host).map((x) => x.dataset.rday), until: repUntil };
      if (retOn && state.service !== 'hourly') { out.returnAt = rwhen && !isNaN(rwhen) ? rwhen.toISOString() : 'missing'; out.returnFlight = retFlight; }
      const mr = state.service === 'hourly' ? [] : moreList.filter((m) => m.pickup.trim() || m.dropoff.trim());
      if (mr.length) out.moreRides = mr.map((m) => { const w = m.date && m.time ? atLocal(`${m.date}T${m.time}`) : null; return { pickupAt: w && !isNaN(w) ? w.toISOString() : '', pickup: m.pickup.trim(), dropoff: m.dropoff.trim(), flight: m.flight.trim(), ...(dispatch && (m.travName || '').trim() ? { passengerName: m.travName.trim(), passengerPhone: (m.travPhone || '').trim() } : {}) }; });
      out.moreList = moreList;
      // The nationwide site reads the times as the pickup city's local time.
      if (opts.info.company && opts.info.company.house) { try { out.browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* server keeps the time as sent */ } }
      delete out.cardNo; delete out.cardExp; delete out.payDriver;
      if (opts.guest) { const ge = $('#bk-gemail', host); out.guestEmail = ge ? ge.value.trim() : ''; }
      if (opts.guest && state.gbiz === 'business') {
        const v = (id) => { const el = $(id, host); return el ? el.value.trim() : ''; };
        state.gbizCo = v('#bk-gbco'); state.gbizMail = v('#bk-gbmail'); state.gbizPo = v('#bk-gbpo');
        out.guestBiz = { company: state.gbizCo, billingEmail: state.gbizMail, po: state.gbizPo };
      }
      if (!agent) delete out.payBy;
      const crb = $('#bk-credit', host); out.useCredit = !!(crb && crb.checked && !out.accountId);
      if ($('#bk-cardno', host) && !(agent && state.payBy === 'passenger')) out.card = { number: state.cardNo || $('#bk-cardno', host).value, exp: state.cardExp || $('#bk-cardexp', host).value };
      return out;
    };
    // What a guest has typed so far goes to the office as an unfinished booking (see public.saveDraft).
    if (opts.onDraft) {
      let dt = null, lastSent = '';
      const push = () => { try { const b = booking(); const sig = JSON.stringify([b.passengerName, b.passengerPhone, b.guestEmail, b.pickup, b.dropoff, b.pickupAt, b.vehicleType]); if (sig === lastSent) return; lastSent = sig; opts.onDraft(b); } catch (e) { /* not ready yet */ } };
      const later = () => { clearTimeout(dt); dt = setTimeout(push, 2500); };
      host.addEventListener('input', later); host.addEventListener('change', later);
    }
    // "Ride when you land": shown once a flight out of an airport is entered.
    let landFlight = null;
    function drawLanding(lp) {
      const fs = $('#bk-land', host);
      landFlight = state.flight;
      fs.hidden = !lp;
      if (!lp) return null;
      const sel = $('#bk-land-dest', host);
      if (!sel.options.length) sel.innerHTML = lp.airports.map((a) => `<option value="${esc(a.code)}">${esc(a.city)}: ${esc(a.name)}</option>`).join('');
      if (sel.value !== lp.dest.code) sel.value = lp.dest.code;
      state.landDest = lp.dest.code;
      const you = dispatch ? 'they' : 'you';
      $('#bk-land-title', host).textContent = `${dispatch ? 'Add a pickup when they land' : 'Add a ride when you land'} in ${lp.dest.city}`;
      $('#bk-land-droplabel', host).textContent = `Where to in ${lp.dest.city}`;
      $('#bk-land-info', host).innerHTML = `Flight ${esc(lp.flight)} lands at ${esc(lp.dest.code)} about <b>${esc(lp.localTime)}</b> ${esc(lp.dest.city)} time${lp.fromFlightData ? '' : `. Check the airport is right; ${you} can change it`}. `
        + (lp.home ? `Our own chauffeur meets ${dispatch ? 'them' : 'you'}.` : lp.partner ? `${esc(lp.partner.name)}, our partner in ${esc(lp.dest.city)}, drives it.` : `We don't have a partner in ${esc(lp.dest.city)} yet, so our office books a local car and confirms the price.`)
        + ` We follow the flight and move the pickup if it lands late.`;
      const pb = $('#bk-land-price', host);
      if (pb) pb.hidden = !state.landOn;
      if (pb) pb.innerHTML = landPrice(lp, dispatch ? 'Enter where to take them to see the price.' : 'Enter where you are going to see the price.');
      return lp;
    }
    // A return trip costs exactly what the first ride costs (the server prices it the same way).
    const sameRet = (q, r) => r && !r.error && q ? { ...r, total: (q.lines || []).some((l) => l.kind === 'override') ? Math.round(((q.total || 0) + (q.credit || 0)) * 100) / 100 : Math.round(((q.subtotal || 0) + (q.gratuity || 0) + (q.tax || 0)) * 100) / 100, lines: q.lines, sameAs: true } : r;
    const returnOf = (b) => ({ ...b, pickup: b.dropoff, dropoff: b.pickup, stopList: (b.stopList || []).slice().reverse(), stopWaits: (b.stopWaits || []).slice().reverse(), pickupAt: b.returnAt, flight: b.returnFlight || '', returnAt: undefined });
    async function requote() {
      clearTimeout(qt);
      qt = setTimeout(async () => {
        const out = $('#bk-quote', host);
        const fbox = $('#bk-flightinfo', host);
        if (!state.pickup || (state.service !== 'hourly' && !state.dropoff)) { out.innerHTML = '<p class="faint small">Enter pickup and drop-off to see the price.</p>'; fbox.innerHTML = ''; return; }
        const n = ++qn;
        try {
          const b = booking();
          const withRet = b.returnAt && b.returnAt !== 'missing';
          const mr = (b.moreRides || []).map((m, i) => ({ ...m, n: i + 2 }));
          const moreQ = (m) => (m.pickup && m.dropoff && m.pickupAt ? opts.quoteFn({ ...b, service: 'transfer', pickup: m.pickup, dropoff: m.dropoff, pickupAt: m.pickupAt, flight: m.flight, stopList: [], stopWaits: [], returnAt: undefined, returnFlight: undefined, landing: undefined, repeat: undefined, moreRides: undefined, moreList: undefined, promoCode: '' }).catch((e) => ({ error: e.message })) : Promise.resolve(null));
          const [q, rq0, ...mq] = await Promise.all([opts.quoteFn(b), withRet ? opts.quoteFn(returnOf(b)).catch(() => null) : null, ...mr.map(moreQ)]);
          const rq = sameRet(q, rq0);
          if (n !== qn) return;
          const lp = drawLanding(q.landing), lpOn = lp && state.landOn;
          const sbtn = $('#bk-submit', host); if (sbtn && !opts.submitLabel) sbtn.textContent = mr.length ? `Book these ${mr.length + 1} rides` : 'Book this ride';
          const moreTot = mq.reduce((s2, x) => s2 + (x && !x.error ? x.total : 0), 0);
          const grand = q.total + (rq ? rq.total : 0) + (lpOn ? lp.price || 0 : 0) + moreTot;
          const bt = $('#bk-bartotal', host); if (bt) bt.textContent = money(grand);
          const landLines = (x) => `<div class="qline"><span>${dispatch ? 'Pickup' : 'Ride'} when ${dispatch ? 'they land' : 'you land'} in ${esc(x.dest.city)}${x.estimate ? ' (estimate)' : ''}</span><span class="num">${x.price == null ? '' : money(x.fare)}</span></div>`
            + (x.price == null ? `<div class="small faint">Enter where to go in ${esc(x.dest.city)} to see this price.</div>` : x.gratuity ? `<div class="qline"><span>Chauffeur gratuity, ride in ${esc(x.dest.city)}</span><span class="num">${money(x.gratuity)}</span></div>` : '');
          // Several rides: each ride's price on its own line, the total at the bottom.
          if (mr.length) {
            const place = (x) => esc(String(x || '').split(',')[0]);
            const n = mr.length + 1 + (rq ? 1 : 0);
            out.innerHTML = `<div class="small muted">${n} rides · ${esc(q.vehicleType)}</div>
              <div class="qline"><span><b>Ride 1</b>: ${place(b.pickup)}${b.dropoff ? ` to ${place(b.dropoff)}` : ''}</span><span class="num">${money(q.total)}</span></div>
              <details class="small"><summary>Ride 1 price details</summary>${quoteLines(q)}</details>
              ${rq ? `<div class="qline"><span><b>Return ride</b></span><span class="num">${money(rq.total)}</span></div>` : ''}
              ${mr.map((m, i) => `<div class="qline"><span><b>Ride ${m.n}</b>${m.pickup && m.dropoff ? `: ${place(m.pickup)} to ${place(m.dropoff)}` : ''}${mq[i] && mq[i].error ? `<br><span class="err small">${esc(mq[i].error)}</span>` : !mq[i] ? '<br><span class="small faint">Add the date, time and both addresses</span>' : ''}</span><span class="num">${mq[i] && !mq[i].error ? money(mq[i].total) : ''}</span></div>`).join('')}
              ${lpOn ? landLines(lp) : ''}
              <div class="qline qsum"><span><b>Total for ${n + (lpOn ? 1 : 0)} rides</b></span><span class="num"><b>${money(grand)}</b></span></div>
              ${q.promoError ? `<div class="err small">${esc(q.promoError)}</div>` : ''}`;
            fbox.innerHTML = flightBox(q.flight, {});
            return;
          }
          const moreHtml = '';
          const was = q.saved > 0 ? grand + q.saved * (rq ? 2 : 1) : 0;
          out.innerHTML = `<div class="total">${was ? `<s class="faint was">${money(was)}</s> ` : ''}${money(grand)}</div>
            <div class="small muted">${esc(C.SERVICES[q.service])} · ${esc(q.vehicleType)}${q.miles ? ` · about ${q.miles} mi, ${q.minutes} min` : ''}${stopList.filter(Boolean).length ? ` · ${stopList.filter(Boolean).length} stop${stopList.filter(Boolean).length > 1 ? 's' : ''}` : ''}</div>
            ${rq ? `<div class="qline"><span>First ride</span><span class="num">${money(q.total)}</span></div><div class="qline"><span>Return ride${rq.miles ? `, about ${rq.miles} mi` : ''}</span><span class="num">${money(rq.total)}</span></div><details class="small"><summary>First ride details</summary>${quoteLines(q)}</details>` : `<div>${quoteLines(q)}</div>`}
            ${moreHtml}
            ${lpOn ? landLines(lp) : ''}
            ${lpOn || rq ? `<div class="qline qsum"><span><b>Total</b></span><span class="num"><b>${money(grand)}</b></span></div>` : ''}
            ${state.repOn && repeatCount() ? `<div class="qline"><span>Repeats ${repeatCount()} more time${repeatCount() === 1 ? '' : 's'} (about ${money(q.total + (rq ? rq.total : 0))} each, charged 24 hours before each ride)</span><span class="num">${money((q.total + (rq ? rq.total : 0)) * repeatCount())}</span></div>` : ''}
            ${(() => { const ac = accts.find((a) => a.id === state.accountId); return ac && ac.reward === 'credit' && ac.pct ? `<p class="small note ok" id="bk-earns">This business ride saves you <b>${money(Math.round(q.subtotal * ac.pct) / 100)}</b> credit (${ac.pct}%) for your own personal rides, once it's done.</p>` : ''; })()}
            ${q.promoError ? `<div class="err small">${esc(q.promoError)}</div>` : ''}`;
          fbox.innerHTML = flightBox(q.flight, { note: q.flight && q.flight.kind === 'arrival' && q.flight.delayMin ? 'This flight is running late today. If it still is on the day, we move your pickup to match.' : '' });
        } catch (e) { out.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
      }, 250);
    }
    const acSlug = (opts.info.company && opts.info.company.slug) || (session && session.company && session.company.slug);
    $$('.placechips [data-place]', host).forEach((b) => { b.onclick = () => { const inp = $('#' + b.closest('.placechips').dataset.for, host); if (!inp) return; inp.value = places[+b.dataset.place]; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }; });
    addressAutocomplete($('#bk-pickup', host), acSlug);
    addressAutocomplete($('#bk-dropoff', host), acSlug);
    addressAutocomplete($('#bk-land-drop', host), acSlug, () => state.landDest);
    const cl = $('#bk-client', form);
    if (cl) cl.onchange = () => { const c = clients[+cl.value]; if (!c) return; $('#bk-name', form).value = c.name; $('#bk-phone', form).value = c.phone; $('#bk-email', form).value = c.email; cl.value = ''; sync(); requote(); };
    $('#bk-addride', form).onclick = () => {
      sync();
      const prev = moreList[moreList.length - 1] || { date: state.date, pickup: state.pickup, dropoff: state.dropoff };
      moreList.push({ date: prev.date || state.date, time: '', pickup: prev.dropoff || '', dropoff: '', flight: '' });
      drawMore(); requote();
      const ins = $$('[data-k="time"]', form); if (ins.length) ins[ins.length - 1].focus();
    };
    drawMore();
    $('#bk-swap', form).onclick = () => {
      const a = $('#bk-pickup', form), b = $('#bk-dropoff', form), t = a.value;
      a.value = b.value; b.value = t;
      [a, b].forEach((i) => i.dispatchEvent(new Event('input', { bubbles: true })));
      [a, b].forEach((i) => i.dispatchEvent(new Event('change', { bubbles: true })));
    };
    $('#bk-addstop', form).onclick = () => { sync(); stopList.push(''); stopWaits.push(defWait); drawStops(); sync(); const ins = $$('[data-stop]', form); if (ins.length) ins[ins.length - 1].focus(); };
    drawStops();
    getLive().then((i) => { const n = $('#bk-mapnote', host); if (n && i.live && i.live.maps) n.remove(); });
    form.addEventListener('input', () => { sync(); requote(); });
    form.addEventListener('change', () => { sync(); requote(); });
    // Red message as soon as a pickup or drop-off is just a city; it clears once fixed.
    for (const [id, req] of [['#bk-pickup', true], ['#bk-dropoff', false]]) {
      const el = $(id, form); if (!el) continue;
      el.addEventListener('change', () => { if (el.value.trim()) checkAddr(el, req); });
      el.addEventListener('input', () => { if (el.closest('.field').classList.contains('bad')) checkAddr(el, req); });
    }
    // Mark the fields an error is about. Each stays red until the customer
    // fills it in; the message goes away once every marked field is fixed.
    const fieldsFor = (msg) => {
      const m = String(msg || '').toLowerCase(), out = [];
      const add = (...ids) => ids.forEach((i) => { const el = $(i, host); if (el && !el.closest('[hidden]') && !out.includes(el)) out.push(el); });
      const ret = /^(return trip|round trip)/.test(m);
      if (ret) { add('#bk-rdate', '#bk-rtime'); if (/flight/.test(m)) add('#bk-rflight'); }
      else {
        if (/date and time|pickup date|pickup time|hours ahead|in the past|too soon/.test(m)) add('#bk-date', '#bk-time');
        if (/pickup address|exact pickup|addresses marked/.test(m)) add('#bk-pickup');
        if (/drop-off address|addresses marked/.test(m)) add('#bk-dropoff');
        if (/flight number/.test(m)) add('#bk-flight');
      }
      if (/passenger name|enter your name/.test(m)) add('#bk-name');
      if (/mobile|phone number/.test(m)) add('#bk-phone');
      if (/for invoices/.test(m)) add('#bk-gbmail'); else if (/email/.test(m)) add('#bk-gemail', '#bk-email');
      if (/company name/.test(m)) add('#bk-gbco');
      if (/promo/.test(m)) add('#bk-promo');
      if (/add a card|card number|card/.test(m) && !/company/.test(m)) add('#bk-cardno', '#bk-cardexp');
      if (/terms/.test(m)) add('#bk-terms');
      if (/po number/.test(m)) add('#bk-po');
      const r = /^ride (\d+):/.exec(m);
      if (r) $$(`[data-mr="${Number(r[1]) - 2}"]`, host).forEach((el) => { if (el.dataset.k !== 'flight' && !el.value.trim()) out.push(el); });
      return out;
    };
    const filled = (el) => (el.type === 'checkbox' ? el.checked : !!String(el.value || '').trim());
    const flagErr = (errEl, e) => {
      showErr(errEl, e);
      const els = fieldsFor(e && e.message ? e.message : e);
      if (!els.length) { errEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
      for (const el of els) {
        const f = el.closest('.field') || el.closest('.check') || el.parentElement;
        f.classList.add('must-fix');
        const check = () => {
          if (!filled(el)) return;
          f.classList.remove('must-fix');
          el.removeEventListener('input', check); el.removeEventListener('change', check);
          if (!$$('.must-fix', host).length) errEl.innerHTML = '';
        };
        el.removeEventListener('input', check); el.addEventListener('input', check); el.addEventListener('change', check);
      }
      els[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(() => { try { els[0].focus({ preventScroll: true }); } catch (x) { /* ignore */ } }, 350);
    };
    form.addEventListener('submit', (e) => e.preventDefault());
    // Every booking needs a first and last name, a mobile and an email (Dawit 2026-11-15).
    // The office can leave them out only on a ride billed to a company account.
    const contactMiss = () => {
      if (dispatch && state.accountId) return '';
      const nm = String(($('#bk-name', host) || {}).value || '').trim().split(/\s+/).filter((w) => /[A-Za-z\u00C0-\u024F]/.test(w));
      if (nm.length < 2) return 'Enter the passenger name, first and last.';
      if (String(($('#bk-phone', host) || {}).value || '').replace(/\D/g, '').length < 10) return 'Enter the passenger mobile number with the area code.';
      const em = $('#bk-gemail', host) || $('#bk-email', host);
      if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em.value.trim())) return em.id === 'bk-gemail' ? 'Enter your email so we can send your confirmation.' : 'Enter the passenger email for the confirmation.';
      return '';
    };
    $('#bk-submit', host).onclick = (e) => busy(e.currentTarget, async () => {
      sync(); $('#bk-err', host).innerHTML = '';
      const b = booking(), tc = $('#bk-terms', host);
      if (tc) b.agreeTerms = tc.checked;
      try { const cm = contactMiss(); if (cm) throw new Error(cm); await opts.onSubmit(b); } catch (err) { flagErr($('#bk-err', host), err); }
    });
    const si = $('#bk-signin', host); if (si && opts.onSignin) si.onclick = () => opts.onSignin(booking());
    // Two steps: check the quote first, then open the rest of the form.
    let vpKey = '';
    // The PO number is asked in step 2, so a required one can't block the quote.
    const quoteOnly = () => { const b = booking(); if (b.accountId && !b.poNumber) b.poNumber = 'quote'; return b; };
    async function priceVehicles() {
      const b = quoteOnly(), key = JSON.stringify([b.service, b.pickup, b.dropoff, b.stopList, b.stopWaits, b.pickupAt, b.hours, b.passengers, b.returnAt]);
      if (key === vpKey) return; vpKey = key;
      await Promise.all(vt.map(async (v) => {
        const el = $(`[data-vprice="${CSS.escape(v.type)}"]`, form); if (!el) return;
        try {
          const one = { ...b, vehicleType: v.type, childSeats: 0, boosterSeats: 0, meetGreet: false, promoCode: '', returnAt: undefined, landing: undefined };
          const ret = b.returnAt && b.returnAt !== 'missing' ? opts.quoteFn(returnOf({ ...one, returnAt: b.returnAt, returnFlight: b.returnFlight })) : null;
          const q = await opts.quoteFn(one), r = sameRet(q, ret ? await ret : null);
          const sv = q.saved > 0 ? q.saved * (r ? 2 : 1) : 0, now = r ? q.total + r.total : q.total;
          if (vpKey === key) el.innerHTML = `${sv ? `<s class="faint was">${money(now + sv)}</s> ` : ''}${money(now)}${r ? ' round trip' : ''}${sv ? `<span class="vsave">Save ${money(sv)}</span>` : ''}`;
        } catch (e) { if (vpKey === key) el.textContent = ''; }
      }));
    }
    function showStep(n) {
      step = n;
      $('#bk-step1', host).hidden = n !== 1; $('#bk-head1', host).hidden = n !== 1;
      $('#bk-step2', host).hidden = n !== 2; $('#bk-head2', host).hidden = n !== 2;
      $('#bk-sum', host).hidden = n !== 2; $('#bk-aside', host).hidden = n !== 2;
      $('.booking', host).classList.toggle('step1', n === 1);
      barOn = n === 2; drawBar();
      sync();
      if (n === 2) {
        const b = booking(), stops = (b.stopList || []).length;
        $('#bk-sumtext', host).innerHTML = `<b>${esc(fmtDT(b.pickupAt))}</b>${b.service === 'hourly' ? ` · ${esc(b.hours)} hours` : ''}<br><span class="small">${esc(b.pickup)}${stops ? ` · ${stops} stop${stops > 1 ? 's' : ''}` : ''}${b.dropoff ? ` to ${esc(b.dropoff)}` : ''}</span>${b.returnAt && b.returnAt !== 'missing' ? `<br><span class="small">Round trip: return ${esc(fmtDT(b.returnAt))}</span>` : ''}${(b.moreRides || []).length ? `<br><span class="small">+ ${b.moreRides.length} more ride${b.moreRides.length > 1 ? 's' : ''}</span>` : ''}`;
        priceVehicles();
      }
      host.style.scrollMarginTop = '90px'; host.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    // Phone: a bar at the bottom of step 2 keeps the price and the next button in reach,
    // until the payment box itself is on the screen.
    let barOn = false, asideSeen = false;
    function drawBar() { const bar = $('#bk-bar', host); if (bar) bar.hidden = !barOn || asideSeen; }
    if (twoStep) {
      if (window.IntersectionObserver) new IntersectionObserver((es) => { asideSeen = es.some((x) => x.isIntersecting); drawBar(); }).observe($('#bk-aside', host));
      $('#bk-barbtn', host).onclick = () => $('#bk-tonext', host).click();
      $('#bk-next', host).onclick = (e) => busy(e.currentTarget, async () => {
        sync(); const err = $('#bk-err1', host); err.innerHTML = ''; $$('.must-fix', host).forEach((f) => f.classList.remove('must-fix'));
        const addrOk = [checkAddr($('#bk-pickup', host), true), checkAddr($('#bk-dropoff', host), state.service !== 'hourly')].every(Boolean);
        const miss = !state.date || !state.time ? 'Choose the pickup date and time.' : !state.pickup.trim() ? 'Enter the pickup address.' : state.service !== 'hourly' && !state.dropoff.trim() ? 'Enter the drop-off address.' : !addrOk ? 'Check the addresses marked in red: we need the exact pickup and drop-off, not just the city.' : '';
        const mi = state.service === 'hourly' ? -1 : moreList.findIndex((m) => !m.date || !m.time || !m.pickup.trim() || !m.dropoff.trim());
        const miss2 = mi >= 0 ? `Ride ${mi + 2}: add the date, time, pickup and drop-off, or remove it.` : '';
        const rw = state.retOn && state.service !== 'hourly' ? (state.retDate && state.retTime ? atLocal(`${state.retDate}T${state.retTime}`) : null) : undefined;
        const miss3 = rw === null ? 'Round trip: add the return date and time.' : rw && rw <= atLocal(`${state.date}T${state.time}`) ? 'Round trip: the return must be after the first pickup.' : '';
        try { if (miss || miss2 || miss3) throw new Error(miss || miss2 || miss3); await opts.quoteFn(quoteOnly()); showStep(2); } catch (x) { flagErr(err, x); }
      });
      $('#bk-back', host).onclick = () => showStep(1);
      // Step 2 navigation: back to the trip details, or on to the price and payment box.
      $('#bk-prev', host).onclick = () => showStep(1);
      $('#bk-tonext', host).onclick = () => {
        sync(); const err = $('#bk-err', host); err.innerHTML = '';
        const ge = $('#bk-gemail', host);
        const miss = C.isAirport(state.pickup) && !String(state.flight || '').trim() ? 'Pickups at the airport need the flight number, for example AS 331, so we can follow the landing.' : state.service !== 'hourly' && C.isAirport(state.dropoff) && !C.isAirport(state.pickup) && !String(state.flight || '').trim() ? 'Rides to the airport need your departing flight number, for example AS 330.' : state.retOn && state.service !== 'hourly' && C.isAirport(state.dropoff) && !String(state.retFlight || '').trim() ? 'Round trip: the return picks up at the airport, so we need the return flight number.' : contactMiss();
        if (miss) { flagErr(err, new Error(miss)); return; }
        const aside = $('#bk-aside', host);
        aside.style.scrollMarginTop = '90px'; aside.scrollIntoView({ block: 'start', behavior: 'smooth' });
        aside.classList.remove('bk-flash'); void aside.offsetWidth; aside.classList.add('bk-flash');
      };
    }
    const to = $('#bk-terms-open', host);
    if (to) to.onclick = (e) => { e.preventDefault(); termsModal(opts.info.terms, (opts.info.company && opts.info.company.name) || ''); };
    if (twoStep) { const ff = $('#bk-flightf', host); $('#bk-step2', host).prepend(ff); ff.append($('#bk-rflightf', host)); }
    sync(); requote();
    return { state };
  }

  // ---- Public booking page --------------------------------------------------
  let returnPrefill = null;
  async function viewBook(slug) {
    current = null;
    const ret = returnPrefill && returnPrefill.slug === slug ? returnPrefill : null; returnPrefill = null;
    let info;
    try { info = await api('public.company', { slug }); }
    catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack" id="bk-missing"><h2>Booking page unavailable</h2><p class="muted">${esc(e.status === 404 ? `There's no booking page at "${slug}". Check the link with the limo company.` : e.message)}</p><a class="btn" href="#signin">Back</a></div>`; return; }
    brandTitle(info.company, 'Book a ride');
    adsLoad(info.company);
    const signedHere = session && session.user.role === 'customer' && session.user.companyId === info.company.id;
    if (signedHere && session.user.agent) return go('customer');
    const keep = session;
    if (!signedHere) session = { company: info.company, user: null };
    const v = shell({});
    session = keep;
    document.documentElement.style.setProperty('--brand', info.company.color);
    // Website chat (the phone agent, in writing): only when the company switched it on.
    if (info.company.chat && !document.getElementById('lr-chat-js')) { const sc = document.createElement('script'); sc.id = 'lr-chat-js'; sc.src = '/chat.js'; sc.dataset.company = info.company.slug; sc.dataset.spa = '1'; sc.dataset.color = info.company.color || '#565252'; document.body.appendChild(sc); }
    v.innerHTML = `
      ${info.company.banner ? `<img class="bh-banner" src="${esc(info.company.banner)}" alt="${esc(info.company.name)}">` : ''}
      <div class="brandhead slim${info.company.banner ? ' withbanner' : ''}">${info.company.banner ? '' : info.company.logo ? `<div class="bh-logowrap">${coLogo(info.company, 'bh-logo')}</div>` : '<div></div>'}
        <div class="bh-phone">${info.company.phone ? `<a href="tel:${esc(info.company.phone)}">${esc(fmtPhone(info.company.phone))}</a>` : ''}${signedHere ? ` · Signed in as ${esc(session.user.name)} · <a href="#customer">My trips</a>` : ''}</div>
        ${signedHere ? '' : `<div class="bh-auth"><a class="btn sm" href="#login.${esc(slug)}">Log in</a><a class="btn sm brand" href="#signup.${esc(slug)}">Sign up</a></div>`}</div>
      ${info.company.aiPhone ? `<a class="aibox" href="tel:${esc(info.company.aiPhone)}"><span class="aibox-tag">AI agent</span><span class="aibox-text">Book, cancel or edit your bookings</span><b class="aibox-num">${esc(fmtPhone(info.company.aiPhone))}</b></a>` : ''}
      ${info.company.gReviews ? `<a class="gbadge" id="bk-greviews" hidden target="_blank" rel="noopener"></a>` : ''}
      ${info.company.house ? `<section class="hero-house"><h1>Unparalleled chauffeur-driven service, nationwide</h1><p>Late-model cars and professional chauffeurs in cities across the US. See the price first. Enter the pickup time in the pickup city's local time.</p></section>` : ''}
      <div class="morelinks"><a class="eventlink" href="#request.${esc(slug)}"><b>Book your event</b><span class="small">Weddings, proms, corporate events and groups</span></a>
      <a class="eventlink" href="${EMBED ? `${location.origin}/` : ``}#agent.${esc(slug)}" id="agent-link"${EMBED ? ` target="_blank" rel="noopener"` : ``}><b>Agent sign-up or login</b><span class="small">Travel agents earn commission on every ride</span></a></div>
      ${ret ? `<div class="note" id="bk-retnote">${ret.booked ? `A return for ${esc(ret.from)} is already booked. You can still book another ride below.` : `Return trip for ${esc(ret.from)}. Your details are filled in, with pickup and drop-off swapped. Choose the date and time.`}</div>` : ''}
      <div id="ref-host"></div><div id="book-host"></div><div id="auth-host"></div>
      ${info.company.house ? `<section class="house-info">
        <h2>Why book with LimoRelay</h2>
        <ul class="house-why"><li><b>Latest-model cars.</b> Clean, well-kept sedans, SUVs and vans from local fleets.</li><li><b>Professional chauffeurs.</b> Trained, licensed local drivers who know their city.</li><li><b>One booking, any city.</b> The same standard of service wherever you land.</li><li><b>Clear pricing.</b> You see the full price before you book.</li></ul>
        <h2>How it works</h2>
        <ol class="house-steps"><li><b>Get a quote.</b> Enter your pickup, drop-off and time. You see the price before you add any details.</li><li><b>We match a local company.</b> A chauffeur company in the pickup city accepts your ride. If one cannot, the next one takes it.</li><li><b>Your chauffeur arrives.</b> You get the driver and car details by text and email, and a live map link on the day.</li></ol>
        <h2>Good to know</h2>
        <dl class="house-faq"><dt>Which cities do you cover?</dt><dd>Any US city where a LimoRelay member company operates. If a city is not covered yet, our dispatch places your ride by hand.</dd>
        <dt>When is my card charged?</dt><dd>You see the full price in your quote. Your card details are saved securely, and extras like waiting time or an added stop are added after the ride.</dd>
        <dt>Can I change or cancel?</dt><dd>Yes. Log in to change a booking online, or call us. Cancellation terms show in your quote.</dd>
        <dt>Planning an event or group trip?</dt><dd>Use "Book your event" above and we will send you a quote.</dd></dl>
        <div class="house-join"><b>Run a chauffeur company?</b> Join the LimoRelay network and receive rides in your city. <a class="btn sm brand" href="/">Become a member company</a></div>
      </section>` : ''}
      <div class="pgbackwrap"><button class="btn backdash" type="button" id="pg-back">&larr; Back</button></div>`;
    // Live Google rating: the number, five yellow stars and the review count. Beside the form on a wide screen.
    const gb = $('#bk-greviews', v);
    if (gb) api('public.reviews', { slug }).then((r) => {
      if (!r || r.rating == null || !gb.isConnected) return;
      gb.innerHTML = `<span class="gb-g" aria-hidden="true">G</span><span class="gb-body"><span class="gb-top"><b class="gb-num">${r.rating.toFixed(1)}</b><span class="gb-stars" role="img" aria-label="${r.rating.toFixed(1)} out of 5 stars"><span class="gb-off">★★★★★</span><span class="gb-on">★★★★★</span></span></span><span class="gb-count">${Number(r.count).toLocaleString()} Google reviews</span></span>`;
      if (r.url) gb.href = r.url; else gb.removeAttribute('href');
      // Fill the stars to the exact rating: 4.9 colours four stars and 90% of the fifth. Measured on the star shape
      // itself, because the blank space around each star would otherwise hide the unfilled part.
      const fillStars = () => {
        const on = $('.gb-on', gb), cs = getComputedStyle(on), rate = Math.max(0, Math.min(5, r.rating));
        const cx = document.createElement('canvas').getContext('2d'); cx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const m = cx.measureText('★'), full = Math.floor(rate), part = rate - full, gap = parseFloat(cs.letterSpacing) || 0;
        const inkL = -m.actualBoundingBoxLeft, inkW = m.actualBoundingBoxRight + m.actualBoundingBoxLeft;
        on.style.width = `${(full * (m.width + gap) + (part > 0 ? inkL + part * inkW : 0)).toFixed(2)}px`;
      };
      // Halfway between the top of the AI agent row and the Transfer / One way switches (the spot the owner marked).
      const place = () => {
        const ref = $('.aibox', v) || $('.morelinks', v); if (!ref) return;
        const top = ref.offsetTop;
        const sw = $('[data-service="transfer"]', v);
        const bottom = sw ? sw.getBoundingClientRect().bottom - v.getBoundingClientRect().top : 0;
        gb.style.top = `${Math.round(top + Math.max(0, (bottom - top - gb.offsetHeight) / 2))}px`;
      };
      gb.hidden = false; fillStars(); place();
      window.addEventListener('resize', () => { fillStars(); place(); });
      const img = $('.bh-banner, .bh-logo', v); if (img && !img.complete) img.addEventListener('load', place);
    }).catch(() => {});
    // The phone app and an installed app have no browser back button: go back a screen, or to the company's staff page.
    $('#pg-back', v).onclick = () => { const staff = session && session.user && session.user.role !== 'customer'; if (history.length > 1) history.back(); else go(staff ? `team.${slug}` : signedHere ? 'customer' : 'signin'); };
    const pending = { booking: null };
    // A new company with no cars yet can't take online bookings.
    if (!info.vehicleTypes.length) {
      const staff = session && session.user && ['admin', 'dispatcher'].includes(session.user.role) && session.user.companyId === info.company.id;
      $('#book-host', v).innerHTML = `<div class="panel stack" id="bk-closed" style="margin-top:20px;max-width:560px"><h2>Online booking opens soon</h2>
        <p class="muted">${esc(info.company.name)} isn't taking online bookings yet.${info.company.phone ? ` To book a ride, call <a href="tel:${esc(info.company.phone)}">${esc(info.company.phone)}</a>.` : ''}</p>
        ${staff ? '<div class="note warn">Only you see this: add at least one car under <b>Fleet</b> (with its type, such as Sedan or SUV) and this page starts taking bookings.</div>' : ''}</div>`;
      return;
    }
    // A signed-in customer gets the Personal / Business switch here too.
    let accounts = [];
    const modeKey = signedHere && `bizmode:${session.user.id}`;
    if (signedHere) { try { accounts = await api('customer.accounts'); } catch (e) { accounts = []; } }
    const picked = (() => { try { return (modeKey && localStorage.getItem(modeKey)) || ''; } catch (e) { return ''; } })();
    const business = !!accounts[0] && picked !== 'personal';
    let credit = 0;
    if (signedHere) { try { credit = (await api('customer.credit')).balance || 0; } catch (e) { credit = 0; } }
    // Invited by a friend: say so, and what the new rider gets.
    const refCode = signedHere ? '' : refStore.get();
    if (refCode) api('public.refInfo', { slug, code: refCode }).then((r) => { const h = $('#ref-host', v); if (r && h && r.amount > 0) h.innerHTML = `<div class="note ok" id="ref-note" style="max-width:680px;margin:12px auto 0"><b>${esc(r.name || 'A friend')} invited you.</b> You get ${money(r.amount)} off your first ride. It comes off the price when you book.</div>`; }).catch(() => {});
    bookingForm($('#book-host', v), {
      info, mode: signedHere ? 'customer' : 'public', accounts, credit,
      biz: signedHere ? { account: accounts[0] || null, onMode: (m) => { try { localStorage.setItem(modeKey, m); } catch (e) {} } } : null,
      initial: Object.assign(signedHere ? { passengerName: session.user.name, passengerPhone: session.user.phone, accountId: business ? accounts[0].id : '' } : {}, ret ? ret.data : {}),
      quoteFn: (b) => api('public.quote', { slug, booking: b }),
      onSubmit: async (b) => {
        if (signedHere) { const t = await api('customer.book', { booking: b }); await afterBook(t, b); toast(bookedMsg(t)); go('customer'); return; }
        // A guest gives an email in the form and books in one step.
        const { guestEmail, ...rest } = b;
        if (!guestEmail) throw new Error('Enter your email so we can send your confirmation.');
        if (rest.guestBiz && !rest.guestBiz.company) throw new Error('Enter your company name, or choose Personal.');
        await guestBook(rest, { name: rest.passengerName, phone: rest.passengerPhone, email: guestEmail });
      },
      guest: !signedHere,
      onSignin: (b) => { const { guestEmail, ...rest } = b; pending.booking = rest; showAuth('signin'); },
      onDraft: signedHere ? null : (b) => {
        let key = ''; try { key = sessionStorage.getItem('lr-draft-' + slug) || ''; } catch (e) { /* storage blocked */ }
        if (!key) { const a = new Uint8Array(12); crypto.getRandomValues(a); key = [...a].map((x) => x.toString(36).padStart(2, '0')).join('').replace(/[^a-z0-9]/gi, '').slice(0, 20); try { sessionStorage.setItem('lr-draft-' + slug, key); } catch (e) { /* storage blocked */ } }
        if (!String(b.passengerName || '').trim() || !(String(b.passengerPhone || '').replace(/\D/g, '').length >= 10 || /@/.test(b.guestEmail || ''))) return;
        api('public.saveDraft', { slug, draftKey: key, name: b.passengerName, phone: b.passengerPhone, email: b.guestEmail, booking: { service: b.service, pickup: b.pickup, dropoff: b.dropoff, pickupAt: b.pickupAt, vehicleType: b.vehicleType, passengers: b.passengers, hours: b.hours, flight: b.flight } }).catch(() => {});
      },
    });
    async function guestBook(booking, who) {
      const t = await api('public.guestBook', { slug, name: who.name, phone: who.phone, email: who.email, booking, ref: refStore.get() });
      refStore.clear();
      await adsBooked(t, info.company);
      if (t.pay && t.pay.needsCard && info.company.payMode === 'stripe') {
        toast(`${bookedMsg(t)} Next, save your card.`);
        const r = await payApi('checkout', { kind: 'card', token: t.cardToken });
        await payGo(r.url);
      }
      return guestDone(t);
    }
    function showAuth(start) {
      const host = $('#auth-host', v);
      let mode = start || 'guest';
      const draw = () => {
        const t = { guest: 'Your details to confirm', signup: 'Create your account to confirm', signin: 'Sign in to confirm' }[mode];
        host.innerHTML = `<div class="panel stack" style="margin-top:20px;max-width:560px">
          <h2>${t}</h2>
          <p class="muted small">${mode === 'guest' ? "No account needed. We'll email your confirmation and a link to set up an account if you'd like one." : 'Your account lets you see your trips, pay and get your receipts.'}</p>
          <form id="au-form" class="stack" novalidate>
            ${mode !== 'signin' ? `<div class="grid2"><label class="field"><span>Full name</span><input id="au-name" name="name" value="${esc(pending.booking.passengerName || '')}"></label><label class="field"><span>Mobile</span><input id="au-phone" name="phone" type="tel" value="${esc(pending.booking.passengerPhone || '')}"></label></div>` : ''}
            <label class="field"><span>Email</span><input id="au-email" name="email" type="email" autocomplete="${mode === 'guest' ? 'email' : 'username'}"></label>
            ${mode !== 'guest' ? `<label class="field"><span>Password</span><input id="au-pass" name="password" type="password" autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}">${mode === 'signup' ? '<span class="hint">At least 8 characters</span>' : ''}</label>` : ''}
            <div id="au-err"></div>
            <div class="row"><button class="btn brand" type="submit">${{ guest: 'Book now', signup: 'Create account and book', signin: 'Sign in and book' }[mode]}</button>
              ${mode !== 'guest' ? '<button class="linkbtn" type="button" data-aumode="guest">Book without an account</button>' : ''}
              ${mode !== 'signin' ? '<button class="linkbtn" type="button" data-aumode="signin">I have an account</button>' : ''}
              ${mode !== 'signup' ? '<button class="linkbtn" type="button" data-aumode="signup">Create an account</button>' : ''}</div>
          </form></div>`;
        $$('[data-aumode]', host).forEach((x) => { x.onclick = () => { mode = x.dataset.aumode; draw(); }; });
        $('#au-form', host).onsubmit = async (e) => {
          e.preventDefault();
          const f = formData(e.target);
          await busy($('button[type=submit]', e.target), async () => {
            try {
              if (mode === 'guest') return await guestBook(pending.booking, f);
              const res = mode === 'signup' ? await api('auth.signup', { ...f, slug, ref: refStore.get() }) : await api('auth.login', { ...f, slug });
              if (res.user.role !== 'customer' || res.user.companyId !== info.company.id) throw new Error(`That login isn't a ${info.company.name} customer account.`);
              setSession(res);
              if (mode === 'signup') refStore.clear();
              const t = await api('customer.book', { booking: { ...pending.booking, ...(res.user.credit > 0 && !pending.booking.accountId ? { useCredit: true } : {}) } });
              await afterBook(t, pending.booking); toast(bookedMsg(t)); go('customer');
            } catch (err) { showErr($('#au-err', host), err); }
          });
        };
        $('input', host).focus();
        host.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      draw();
    }
    // Booked as a guest: a thank-you in place of the form.
    function guestDone(t) {
      $('#book-host', v).hidden = true;
      const host = $('#auth-host', v);
      host.innerHTML = `<div class="panel stack" style="margin-top:20px;max-width:560px" id="guest-done">
        ${info.company.logo ? `<div class="done-logo">${coLogo(info.company, 'done-logo-img')}</div>` : ''}
        <h2>Thank you, your ride${(t.moreTrips || []).length ? 's are' : ' is'} booked</h2>
        <p>Reference number <b class="mono">${esc(t.ref)}</b>${t.returnTrip ? `, return ride <b class="mono">${esc(t.returnTrip.ref)}</b>` : ''}${t.landingTrip ? `, ride when you land <b class="mono">${esc(t.landingTrip.ref)}</b>` : ''}</p>
        <dl class="kv"><dt>Pickup</dt><dd>${esc(fmtDT(t.pickupAt))}<div class="small faint">${esc(t.pickup || '')}</div></dd>${(t.stopList || []).filter(Boolean).map((x, i) => `<dt>Stop ${i + 1}</dt><dd class="small">${esc(x)}</dd>`).join('')}${t.dropoff ? `<dt>Drop-off</dt><dd class="small">${esc(t.dropoff)}</dd>` : ''}${t.price ? `<dt>Total</dt><dd class="num">${money(t.price.total)}</dd>` : ''}</dl>
        ${(t.moreTrips || []).map((x, i) => `<dl class="kv"><dt>Ride ${i + 2}</dt><dd><b class="mono">${esc(x.ref)}</b> · ${esc(fmtDT(x.pickupAt))}<div class="small faint">${esc(x.pickup)} to ${esc(x.dropoff)}</div></dd><dt>Total</dt><dd class="num">${money(x.price.total)}</dd></dl>`).join('')}
        <p class="small muted">We emailed your confirmation to <b>${esc(t.email)}</b>.${t.accountEmail ? ' We also sent a link to set up your account, so you can see and change your rides any time.' : ' Sign in with that email to see your rides.'}</p>
        <div class="row"><a class="btn" href="#book.${esc(slug)}" id="guest-again">Book another ride</a>${info.company.phone ? `<a class="btn" href="tel:${esc(info.company.phone)}">Call ${esc(info.company.name)}</a>` : ''}</div></div>`;
      host.scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('#guest-again', host).onclick = (e) => { e.preventDefault(); viewBook(slug); };
    }
  }

  // ---- Travel agent sign-up ---------------------------------------------------
  // Forgot password: emails a link to choose a new one.
  function forgotModal(email) {
    const m = openModal({
      title: 'Reset your password',
      body: `<form id="fp" class="stack" novalidate><p class="muted">Enter the email you sign in with. We'll email you a link to choose a new password.</p>
        <label class="field"><span>Email</span><input id="fp-email" name="email" type="email" autocomplete="username" value="${esc(email || '')}"></label><div id="fp-err"></div></form>`,
      footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="fp-go">Email me a link</button>',
    });
    $('[data-close]', m).onclick = closeModal;
    const go2 = (e) => busy($('#fp-go', m), async () => {
      if (e) e.preventDefault();
      try {
        await api('public.forgotPassword', { email: $('#fp-email', m).value });
        $('#fp', m).innerHTML = `<div class="note ok" id="fp-done">If an account uses that email, a link to set a new password is on its way. It works for 2 hours. Check your spam folder if it doesn't arrive.</div>`;
        $('#fp-go', m).remove(); $('[data-close]', m).textContent = 'Done';
      } catch (err) { showErr($('#fp-err', m), err); }
    });
    $('#fp-go', m).onclick = () => go2(); $('#fp', m).onsubmit = go2;
  }
  // Set a password from an emailed link (welcome or reset).
  async function viewSetPassword(token) {
    current = null;
    const v = shell({ narrow: true });
    let info;
    try { info = await api('public.loginLink', { token }); } catch (e) {
      v.innerHTML = `<section class="panel stack"><h1>Link expired</h1><p class="muted">${esc(e.message)}</p><div><button class="btn primary" type="button" id="sp-new">Get a new link</button> <a class="btn" href="#signin">Sign in</a></div></section>`;
      $('#sp-new', v).onclick = () => forgotModal('');
      return;
    }
    const welcome = info.purpose === 'welcome';
    v.innerHTML = `<form class="panel stack" id="sp-form" novalidate>
      <h1>${welcome ? `Welcome${info.name ? ', ' + esc(info.name) : ''}` : 'Choose a new password'}</h1>
      <p class="muted">${welcome ? `Set a password for ${info.company ? esc(info.company) + ' on ' : ''}${PLATFORM}. ` : ''}You'll sign in with <b>${esc(info.email)}</b>.</p>
      <label class="field"><span>New password</span><input id="sp-pass" name="password" type="password" autocomplete="new-password" placeholder="At least 8 characters"></label>
      <label class="field"><span>Type it again</span><input id="sp-pass2" type="password" autocomplete="new-password"></label>
      <div id="sp-err"></div>
      <button class="btn primary big" type="submit" id="sp-go">${welcome ? 'Set password and sign in' : 'Save and sign in'}</button></form>`;
    $('#sp-form', v).onsubmit = (e) => { e.preventDefault(); busy($('#sp-go', v), async () => {
      const pw = $('#sp-pass', v).value;
      if (pw !== $('#sp-pass2', v).value) return showErr($('#sp-err', v), 'The two passwords are different.');
      try { const res = await api('public.setPassword', { token, password: pw }); setSession(res); toast('Password saved. You are signed in.'); history.replaceState(null, '', '#' + HOME[res.user.role]); render(); }
      catch (err) { showErr($('#sp-err', v), err); }
    }); };
  }
  async function viewAgentSignup(slug) {
    current = null;
    let info;
    try { info = await api('public.company', { slug }); }
    catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Page unavailable</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#signin">Back</a></div>`; return; }
    const keep = session;
    session = { company: info.company, user: null };
    const v = shell({});
    session = keep;
    // Signed-in office staff get back to their dashboard; everyone else to the booking page.
    const me = session && session.user, back = me && HOME[me.role] && me.role !== 'customer' ? { href: '#' + HOME[me.role], label: 'Back to dashboard' } : { href: '#book.' + slug, label: 'Back to booking page' };
    v.innerHTML = `
      <div class="brandhead">${info.company.logo ? `<div class="bh-logowrap">${coLogo(info.company, 'bh-logo')}</div>` : ''}<div class="stack" style="gap:6px"><h1>${esc(info.company.name)} for travel agents</h1><p>Book chauffeured rides for your clients and earn commission.</p></div></div>
      <div class="panel stack" style="max-width:600px">
        <ul class="small muted" style="margin:0;padding-left:18px"><li>Book for any client: they get the chauffeur's texts, you get a copy.</li><li>Charge your card on file, or text your client a link to pay with their own card.</li><li>Commission on every completed ride, shown month by month.</li><li>Your clients are saved, so the next booking takes seconds.</li></ul>
        <form id="ag-form" class="stack" novalidate>
          <div class="grid2"><label class="field"><span>Your name</span><input id="ag-name" name="name" autocomplete="name"></label><label class="field"><span>Agency or company</span><input id="ag-agency" name="agency" placeholder="Emerald City Travel"></label></div>
          <div class="grid2"><label class="field"><span>Email</span><input id="ag-email" name="email" type="email" autocomplete="username"></label><label class="field"><span>Mobile</span><input id="ag-phone" name="phone" type="tel"></label></div>
          <label class="field"><span>Password</span><input id="ag-pass" name="password" type="password" autocomplete="new-password"><span class="hint">At least 8 characters</span></label>
          <div id="ag-err"></div>
          <div class="row"><button class="btn brand" type="submit" id="ag-go">Create agent account</button><a class="linkbtn" href="#signin">I already have an account</a></div>
        </form></div>
      <div style="max-width:600px;margin-top:18px"><a class="btn backdash" id="ag-back" href="${back.href}">&larr; ${back.label}</a></div>`;
    $('#ag-form', v).onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      await busy($('#ag-go', v), async () => {
        try { const res = await api('auth.signup', { ...f, slug, agent: true }); setSession(res); toast(`Welcome, ${res.user.name.split(' ')[0]}. Book your first client ride.`); go('customer'); }
        catch (err) { showErr($('#ag-err', v), err); }
      });
    };
  }

  // A customer's own Log in / Sign up page for one company (#login.<slug>, #signup.<slug>).
  async function viewCustomerAuth(slug, start) {
    current = null;
    let info;
    try { info = await api('public.company', { slug }); }
    catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Page unavailable</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#signin">Back</a></div>`; return; }
    if (session && session.user && session.user.role === 'customer' && session.user.companyId === info.company.id) return go('customer');
    const keep = session;
    session = { company: info.company, user: null };
    const v = shell({});
    session = keep;
    brandTitle(info.company, start === 'signup' ? 'Sign up' : 'Log in');
    document.documentElement.style.setProperty('--brand', info.company.color);
    let mode = start;
    const draw = () => {
      const up = mode === 'signup';
      v.innerHTML = `
        <div class="brandhead">${info.company.logo ? `<div class="bh-logowrap">${coLogo(info.company, 'bh-logo')}</div>` : ''}<div class="stack" style="gap:6px"><h1>${up ? 'Create your account' : 'Log in'}</h1><p>${up ? `Book faster, see your trips and get your receipts from ${esc(info.company.name)}.` : `Welcome back to ${esc(info.company.name)}.`}</p></div></div>
        <div class="panel stack" style="max-width:520px">
          <form id="ca-form" class="stack" novalidate>
            ${up ? `<div class="grid2"><label class="field"><span>Full name</span><input id="ca-name" name="name" autocomplete="name"></label><label class="field"><span>Mobile</span><input id="ca-phone" name="phone" type="tel" autocomplete="tel"></label></div>` : ''}
            <label class="field"><span>Email</span><input id="ca-email" name="email" type="email" autocomplete="username"></label>
            <label class="field"><span>Password</span><input id="ca-pass" name="password" type="password" autocomplete="${up ? 'new-password' : 'current-password'}">${up ? '<span class="hint">At least 8 characters</span>' : ''}</label>
            <div id="ca-err"></div>
            <div class="row"><button class="btn brand" type="submit" id="ca-go">${up ? 'Create account' : 'Log in'}</button>
              <a class="linkbtn" href="#${up ? 'login' : 'signup'}.${esc(slug)}">${up ? 'I already have an account' : 'Create an account'}</a>
              ${up ? '' : '<button class="linkbtn" type="button" id="ca-forgot">Forgot password?</button>'}</div>
          </form></div>
        <div style="max-width:520px;margin-top:18px"><a class="btn backdash" href="#book.${esc(slug)}">&larr; Back to booking page</a></div>`;
      const cf = $('#ca-forgot', v); if (cf) cf.onclick = () => forgotModal($('#ca-email', v).value);
      $('#ca-form', v).onsubmit = async (e) => {
        e.preventDefault();
        const f = formData(e.target);
        await busy($('#ca-go', v), async () => {
          try { const res = await api(up ? 'auth.signup' : 'auth.login', { ...f, slug, ...(up ? { ref: refStore.get() } : {}) }); if (up) refStore.clear(); setSession(res); toast(`Welcome, ${res.user.name.split(' ')[0]}.${res.user.credit > 0 ? ` You have ${money(res.user.credit)} ride credit for your first ride.` : ''}`); go(HOME[res.user.role] || 'customer'); }
          catch (err) { showErr($('#ca-err', v), err); }
        });
      };
    };
    draw();
  }

  // A company's own sign-in page for its office staff and chauffeurs (#team.<slug>):
  // its logo, colour and name instead of the LimoRelay home page.
  async function viewTeamAuth(slug) {
    current = null;
    let info;
    try { info = await api('public.company', { slug }); }
    catch (e) { const v = shell({}); v.innerHTML = `<div class="panel stack"><h2>Page unavailable</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#signin">Back</a></div>`; return; }
    const co = info.company;
    const here = session && session.user && session.user.companyId === co.id && session.user.role !== 'customer' ? session.user : null;
    const keep = session;
    session = { company: co, user: null };
    const v = shell({});
    session = keep;
    brandTitle(co, 'Team sign in');
    document.documentElement.style.setProperty('--brand', co.color);
    v.innerHTML = `<div class="brandhead">${co.logo ? `<div class="bh-logowrap">${coLogo(co, 'bh-logo')}</div>` : ''}<div class="stack" style="gap:6px"><h1>${esc(co.name)}</h1><p>Sign in for dispatch and chauffeurs.</p></div></div>
      ${here ? `<div class="note ok" style="max-width:520px">You're signed in as ${esc(here.name)}. <a href="#${HOME[here.role]}">Go to your screen</a></div>` : ''}
      <div class="panel stack" style="max-width:520px">
        <form id="ta-form" class="stack" novalidate>
          <label class="field"><span>Email</span><input id="ta-email" name="email" type="email" autocomplete="username" required></label>
          <label class="field"><span>Password</span><input id="ta-pass" name="password" type="password" autocomplete="current-password" required></label>
          <label class="check"><input type="checkbox" id="ta-remember" checked> <span>Keep me signed in on this device</span></label>
          <p class="small faint" style="margin-top:-6px">Untick on a shared or office computer: you're signed out when the browser closes.</p>
          <div id="ta-err"></div>
          <div class="row"><button class="btn brand" type="submit" id="ta-go">Sign in</button>
            <button class="linkbtn" type="button" id="ta-forgot">Forgot password?</button></div>
        </form>
        <p class="small faint">Passengers: <a href="#login.${esc(slug)}">log in here</a> or <a href="#book.${esc(slug)}">book a ride</a>.${co.phone ? ` Questions? Call ${esc(co.phone)}.` : ''}</p>
      </div>`;
    $('#ta-forgot', v).onclick = () => forgotModal($('#ta-email', v).value);
    $('#ta-form', v).onsubmit = async (e) => {
      e.preventDefault();
      const f = formData(e.target);
      await busy($('#ta-go', v), async () => {
        try {
          const remember = $('#ta-remember', v).checked;
          const res = await api('auth.login', { email: f.email, password: f.password, slug, remember });
          setSession({ ...res, remember });
          toast(`Welcome, ${res.user.name.split(' ')[0]}.`);
          go(HOME[res.user.role]);
        } catch (err) { showErr($('#ta-err', v), err); }
      });
    };
  }

  // ---- Customer -------------------------------------------------------------
  const STEP_OF = { confirmed: 0, assigned: 1, accepted: 1, en_route: 2, arrived: 3, on_board: 4, completed: 5 };
  async function viewCustomer(start) {
    let tab = start || 'trips';
    const ui = { trips: null, info: null, accounts: null };
    const AG = session.user.agent;
    // Customers switch between Personal and Business here and on the booking
    // form, without signing out: it sets who pays and which trips show.
    // Every customer sees it; without a company account, Business offers to set one up.
    const modeKey = `bizmode:${session.user.id}`;
    let picked = (() => { try { return localStorage.getItem(modeKey) || ''; } catch (e) { return ''; } })();
    const bizAcct = () => (!AG && ui.accounts && ui.accounts[0]) || null;
    const curMode = () => picked || (bizAcct() ? 'business' : 'personal');
    const setMode = (m) => { picked = m; try { localStorage.setItem(modeKey, m); } catch (e) {} };
    const loadAccounts = async () => { if (!ui.accounts) ui.accounts = await api('customer.accounts'); return ui.accounts; };
    const famAcct = () => bizAcct() && bizAcct().kind === 'family' ? bizAcct() : null;
    const modeSwitch = () => AG ? '' : `<div class="modesw" role="radiogroup" aria-label="Personal or ${famAcct() ? 'family' : 'business'}"><button type="button" role="radio" data-mode="personal" aria-checked="${curMode() === 'personal'}">Personal</button><button type="button" role="radio" data-mode="business" aria-checked="${curMode() === 'business'}">${famAcct() ? 'Family' : 'Business'}${bizAcct() ? `<span class="modesw-co">${esc(bizAcct().name)}</span>` : ''}</button><span class="modesw-knob" aria-hidden="true"></span></div>`;
    const wireMode = (v) => {
      $$('[data-mode]', v).forEach((b) => { b.onclick = () => { if (curMode() === b.dataset.mode) return; setMode(b.dataset.mode); draw(); }; });
      $$('[data-bizsetup]', v).forEach((b) => { b.onclick = () => bizSetupModal(draw); });
    };
    const draw = () => {
      const head = famAcct() && famAcct().head;
      if (tab === 'family' && !head) tab = 'trips';
      const v = shell({ tabs: AG ? [{ key: 'trips', label: 'Bookings' }, { key: 'book', label: 'Book a ride' }, { key: 'commission', label: 'Commission' }, { key: 'profile', label: 'Profile' }] : [{ key: 'trips', label: 'My trips' }, { key: 'book', label: 'Book a ride' }, ...(head ? [{ key: 'family', label: 'Family' }] : []), { key: 'profile', label: 'Profile' }], active: tab, onTab: (t) => { tab = t; if (location.hash === '#account') history.replaceState(null, '', '#customer'); draw(); } });
      if (tab === 'book') drawBook(v); else if (tab === 'family' && head) drawFamily(v); else if (tab === 'commission' && AG) drawCommission(v); else if (tab === 'profile') drawProfile(v); else drawTrips(v);
    };
    // Family account holder: who is on the account, every ride on the bill, and the invoices.
    async function drawFamily(v) {
      current = { poll: false };
      v.innerHTML = '<p class="faint">Loading…</p>';
      let d;
      try { d = await api('customer.family'); } catch (e) { return showErr(v, e); }
      const fa = d.account;
      const stat = (r) => r.status === 'cancelled' ? 'Cancelled' : r.status === 'completed' ? (r.invoice ? `On ${esc(r.invoice)}` : 'Next bill') : 'Upcoming';
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>${esc(fa.name)}</h1><p class="muted">One bill for everyone. ${fa.autoInvoice ? 'It is emailed to you on the 2nd of each month' : 'It is emailed to you'} at ${esc(fa.billingEmail)}. Others on the account see only their own rides.</p></div></div>
        <div class="stack" style="max-width:860px">
        <div class="tiles"><div class="tile"><span class="label">On the next bill</span><b class="num">${money(d.unbilledTotal)}</b><span class="small faint">${d.unbilledCount} ride${d.unbilledCount === 1 ? '' : 's'}</span></div>
          <div class="tile"><span class="label">Unpaid bills</span><b class="num">${money(d.invoices.filter((i) => i.status === 'open').reduce((s2, i) => s2 + i.total, 0))}</b></div></div>
        <section class="panel stack" id="fam-people"><h2>People on the account</h2>
          ${d.members.map((u) => `<div class="spread small"><span><b>${esc(u.name)}</b>${u.head ? ' <span class="pill paid">You, account holder</span>' : ''} · <span class="mono">${esc(u.email)}</span>${u.hasLogin ? '' : ' <span class="faint">(not signed in yet)</span>'}</span>${u.head ? '' : `<button class="linkbtn small danger" type="button" data-famrm="${u.id}">Remove</button>`}</div>`).join('')}
          <form class="row" id="fam-add" novalidate><input class="input grow" name="name" placeholder="Name" style="min-width:110px"><input class="input grow" name="email" type="email" placeholder="Email" style="min-width:150px"><button class="btn sm" type="submit">Add person</button></form>
          <p class="small faint" style="margin:0">We email them a link to set a password. Their rides go on your bill.</p><div id="fam-err"></div></section>
        <section class="panel stack"><h2>Bills</h2>
          ${d.invoices.length ? `<div class="tablewrap"><table><thead><tr><th>Number</th><th>Date</th><th class="r">Rides</th><th class="r">Total</th><th></th></tr></thead><tbody>${d.invoices.map((i) => `<tr><td class="mono">${esc(i.number)}</td><td class="small">${esc(fmtDate(i.issuedAt))}</td><td class="r num">${i.rides}</td><td class="r num">${money(i.total)}</td><td>${i.status === 'paid' ? '<span class="pill paid">Paid</span>' : i.payUrl ? `<a class="btn brand sm" href="${esc(i.payUrl)}">Pay</a>` : `<span class="pill ${i.overdue ? 's-cancelled' : 's-assigned'}">${i.overdue ? 'Overdue' : 'Unpaid'}</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small faint">No bills yet.</p>'}</section>
        <section class="panel stack"><h2>All rides on the bill</h2>
          ${d.rides.length ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Who</th><th>Ride</th><th>Bill</th><th class="r">Amount</th></tr></thead><tbody>${d.rides.map((r) => `<tr><td class="small">${esc(fmtDT(r.pickupAt))}<br><span class="mono faint">${esc(r.ref)}</span></td><td>${esc(r.passenger || r.bookedBy)}${r.bookedBy && r.bookedBy !== r.passenger ? `<br><span class="small faint">Booked by ${esc(r.bookedBy)}</span>` : ''}</td><td class="small">${esc(r.pickup.split(',')[0])} → ${esc(r.dropoff ? r.dropoff.split(',')[0] : `${r.hours} h`)}</td><td class="small">${stat(r)}</td><td class="r num">${money(r.total)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small faint">No rides yet.</p>'}</section>
        </div>`;
      $('#fam-add', v).onsubmit = (e) => { e.preventDefault(); busy($('button', e.target), async () => {
        try { const u = await api('customer.familyMember', formData(e.target)); toast(`${u.name} was added and emailed.`); drawFamily(v); } catch (err) { showErr($('#fam-err', v), err); }
      }); };
      $$('[data-famrm]', v).forEach((b) => { b.onclick = () => {
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to remove'; return; }
        busy(b, async () => { try { await api('customer.familyMember', { remove: b.dataset.famrm }); toast('Removed.'); drawFamily(v); } catch (err) { toast(err.message, true); } });
      }; });
    }
    // Profile: details, ride preferences, card on file, password, account.
    function drawProfile(v) {
      current = { poll: false };
      const u = session.user, co = session.company, pr = u.prefs || {};
      const cardsOk = co.cards !== false, stripe = co.payMode === 'stripe';
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Profile</h1><p class="muted">Your details with ${esc(co.name)}. They fill in your bookings for you.</p></div></div>
        <div class="stack" style="max-width:640px">
        <form class="panel stack" id="pf-form" novalidate><h2>Your details</h2>
          <label class="field"><span>Name</span><input name="name" autocomplete="name" value="${esc(u.name || '')}"></label>
          <div class="grid2"><label class="field"><span>Mobile</span><input name="phone" type="tel" autocomplete="tel" value="${esc(u.phone || '')}"></label>
            <label class="field"><span>Email</span><input name="email" id="pf-email" type="email" autocomplete="email" value="${esc(u.email || '')}"><span class="hint">You sign in with this.</span></label></div>
          <label class="field" id="pf-passwrap" hidden><span>Current password <span class="faint">(needed to change your email)</span></span><input name="password" type="password" autocomplete="current-password"></label>
          ${AG ? `<p class="small muted">Agency: ${esc(AG.agency)}</p>` : `<h3 style="margin:8px 0 0">Ride preferences</h3>
          <div class="grid2"><label class="field"><span>Temperature</span><select name="temp">${Object.entries(C.TEMPS).map(([k, l]) => `<option value="${k}" ${(pr.temp || '') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
            <label class="field"><span>Music</span><select name="music">${Object.entries(C.MUSIC).map(([k, l]) => `<option value="${k}" ${(pr.music || '') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label></div>
          <label class="check"><input type="checkbox" name="quiet" ${pr.quiet ? 'checked' : ''}><span>Quiet ride, no small talk</span></label>
          <label class="field"><span>Name on the chauffeur's sign <span class="faint">(airport meet &amp; greet)</span></span><input name="signName" value="${esc(pr.signName || '')}" placeholder="${esc(u.name || '')}"></label>`}
          <div id="pf-err"></div><div><button class="btn primary" type="submit" id="pf-save">Save details</button></div></form>
        <section class="panel stack" id="pf-pay"><h2>Payment</h2>${cardsOk ? `
          <div id="pf-card"></div>` : `<p class="small muted">${esc(co.name)} doesn't take cards online${co.cash ? '; rides are paid to the office' : ''}.</p>`}</section>
        <form class="panel stack" id="pw-form" novalidate><h2>Password</h2>
          <div class="grid2"><label class="field"><span>Current password</span><input name="current" type="password" autocomplete="current-password"></label>
            <label class="field"><span>New password</span><input name="password" type="password" autocomplete="new-password"><span class="hint">At least 8 characters.</span></label></div>
          <div id="pw-err"></div><div><button class="btn" type="submit">Change password</button></div></form>
        <section class="panel stack"><h2>Your privacy</h2><p class="small muted">What we keep and why is in the ${privacyLink()}.</p>
          <div><button class="btn danger" type="button" id="pf-del">Delete my account</button></div></section>
        </div>`;
      const f = $('#pf-form', v), em = $('#pf-email', v);
      em.oninput = () => { $('#pf-passwrap', v).hidden = em.value.trim().toLowerCase() === u.email; };
      f.onsubmit = (e) => { e.preventDefault(); busy($('#pf-save', v), async () => {
        const d = {}; for (const el of f.elements) if (el.name) d[el.name] = el.type === 'checkbox' ? el.checked : el.value;
        const body = { name: d.name, phone: d.phone, email: d.email, password: d.password };
        if (!AG) body.prefs = { temp: d.temp, music: d.music, quiet: d.quiet, signName: d.signName };
        try { const r = await api('customer.saveProfile', body); setSession({ ...session, user: { ...session.user, ...r.user } }); $('#pf-err', v).innerHTML = ''; toast('Your details are saved.'); drawProfile(v); } catch (x) { showErr($('#pf-err', v), x); }
      }); };
      const pw = $('#pw-form', v);
      pw.onsubmit = (e) => { e.preventDefault(); busy($('button', pw), async () => {
        try { await api('auth.changePassword', { current: pw.current.value, password: pw.password.value }); pw.reset(); $('#pw-err', v).innerHTML = ''; toast('Your password is changed.'); } catch (x) { showErr($('#pw-err', v), x); }
      }); };
      $('#pf-del', v).onclick = () => deleteAccountModal(u);
      const box = $('#pf-card', v);
      if (!box) return;
      const k = session.user.card;
      const drawCardBox = (adding) => {
        if (k && !adding) {
          box.innerHTML = `<div class="cardbox"><div class="spread"><span><b>${esc(cardName(k))}</b>${k.exp ? `<br><span class="small muted">Expires ${esc(k.exp)}</span>` : ''}</span><span class="pill paid">On file</span></div></div>
            <p class="small muted">Your bookings use this card. The fare is charged ${ui.info && ui.info.policy && ui.info.policy.chargeWhen === 'before' ? 'shortly before pickup' : 'when you book'}, and extras like waiting time after the ride. Chauffeurs never take payment.</p>
            <div class="row"><button class="btn" type="button" id="pf-replace">Replace card</button><button class="btn danger" type="button" id="pf-remove">Remove card</button></div>`;
          $('#pf-replace', box).onclick = () => drawCardBox(true);
          const rm = $('#pf-remove', box);
          rm.onclick = () => {
            if (!rm.dataset.armed) { rm.dataset.armed = '1'; rm.textContent = 'Tap again to remove'; setTimeout(() => { if (rm.isConnected) { delete rm.dataset.armed; rm.textContent = 'Remove card'; } }, 5000); return; }
            busy(rm, async () => { try { const r = await api('customer.removeCard', {}); setSession({ ...session, user: { ...session.user, ...r.user, card: null } }); toast('Card removed. Rides already booked keep the card they were booked with.'); drawProfile(v); } catch (x) { toast(x.message, true); } });
          };
          return;
        }
        if (stripe) {
          box.innerHTML = `<p class="small muted">${k ? 'Add a new card to use instead of ' + esc(cardName(k)) + '.' : 'Save a card so booking is one tap.'} You enter it on a secure payment page; nothing is charged now.</p>
            <div class="row"><button class="btn brand" type="button" id="pf-stripe">${k ? 'Add new card' : 'Add a card'}</button>${k ? '<button class="btn" type="button" id="pf-keep">Keep current card</button>' : ''}</div><div id="pf-cerr"></div>`;
          $('#pf-stripe', box).onclick = (e) => busy(e.currentTarget, async () => { try { const r = await payApi('checkout', { kind: 'mycard' }); await payGo(r.url); } catch (x) { showErr($('#pf-cerr', box), x); } });
        } else {
          box.innerHTML = `<form id="pf-cform" class="stack" novalidate><p class="small muted">${k ? 'Enter the new card to use instead of ' + esc(cardName(k)) + '.' : 'Save a card so booking is one tap.'} Nothing is charged now.</p>
            <label class="field"><span>Card number</span><input name="number" class="mono" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242"></label>
            <div class="grid2"><label class="field"><span>Expiry</span><input name="exp" class="mono" placeholder="MM/YY" autocomplete="cc-exp"></label><label class="field"><span>CVC</span><input name="cvc" class="mono" inputmode="numeric" autocomplete="cc-csc"></label></div>
            ${co.payMode === 'demo' ? '<p class="note small">Demo: no card is charged.</p>' : ''}
            <div id="pf-cerr"></div><div class="row"><button class="btn brand" type="submit">Save card</button>${k ? '<button class="btn" type="button" id="pf-keep">Keep current card</button>' : ''}</div></form>`;
          const cf = $('#pf-cform', box);
          cf.onsubmit = (e) => { e.preventDefault(); busy($('button[type=submit]', cf), async () => {
            try { const r = await api('customer.saveCard', { number: cf.number.value, exp: cf.exp.value }); setSession({ ...session, user: { ...session.user, ...r } }); toast('Card saved. Your next bookings use it.'); drawProfile(v); } catch (x) { showErr($('#pf-cerr', box), x); }
          }); };
        }
        const keep = $('#pf-keep', box); if (keep) keep.onclick = () => drawCardBox(false);
      };
      drawCardBox(false);
    }
    // Travel agent: commission by month, paid and owed.
    async function drawCommission(v) {
      current = { poll: false };
      v.innerHTML = '<p class="faint">Loading…</p>';
      let c; try { c = await api('customer.commission'); } catch (e) { return showErr(v, e); }
      const mon = (m) => new Date(m + '-15T12:00:00').toLocaleDateString([], { month: 'long', year: 'numeric' });
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Commission</h1><p class="muted">${esc(AG.agency)} earns ${c.on ? `<b>${c.pct}%</b> of the ride price (before gratuity and tax) on every completed ride you book with ${esc(session.company.name)}` : `no commission at the moment. Call ${esc(session.company.name)} about it`}.</p></div></div>
        <div class="tiles three" style="margin-bottom:16px">
          <div class="tile"><span class="label">Owed to you</span><b class="num">${money(c.owed)}</b><span class="small faint">Completed rides not paid out yet</span></div>
          <div class="tile"><span class="label">Paid to you</span><b class="num">${money(c.paid)}</b></div>
          <div class="tile"><span class="label">Coming up</span><b class="num">${money(c.upcomingEstimate)}</b><span class="small faint">${c.upcoming} upcoming ride${c.upcoming === 1 ? '' : 's'}, once completed</span></div>
        </div>
        <div class="tablewrap"><table id="cm-table"><thead><tr><th>Month</th><th class="r">Completed rides</th><th class="r">Ride sales</th><th class="r">Commission</th><th>Status</th></tr></thead><tbody>
        ${c.months.filter((m) => m.trips).map((m) => `<tr><td>${esc(mon(m.month))}</td><td class="r num">${m.trips}</td><td class="r num">${money(m.sales)}</td><td class="r num">${money(m.commission)}</td><td>${m.owed ? '<span class="pill unpaid">Owed</span>' : '<span class="pill paid">Paid</span>'}</td></tr>`).join('') || '<tr><td colspan="5" class="faint">No completed rides yet.</td></tr>'}
        </tbody></table></div>`;
    }
    async function drawBook(v) {
      current = { poll: false };
      v.innerHTML = '<p class="faint">Loading…</p>';
      let accounts = [];
      let clients = [];
      let credit = 0;
      if (ui.personal) setMode('personal');
      ui.personal = false;
      try { ui.info = ui.info || await api('public.company', { slug: session.company.slug }); accounts = await loadAccounts(); if (AG) clients = await api('customer.clients'); else credit = (await api('customer.credit')).balance; } catch (e) { return showErr(v, e); }
      let places = [];
      try {
        const n = {};
        for (const t of await api('customer.trips')) for (const a of [t.pickup, t.dropoff]) if (a) { const k = a.trim(); n[k] = (n[k] || 0) + 1; }
        places = Object.keys(n).sort((x, y) => n[y] - n[x]).slice(0, 6);
      } catch (e) { /* booking still works without them */ }
      // "Book again" or "Book the way back" from a past ride: same places, vehicle and requests, a new date.
      const ag = ui.again; ui.again = null;
      const again = ag ? { pickup: ag.back ? (ag.t.dropoff || ag.t.pickup) : ag.t.pickup, dropoff: ag.back ? ag.t.pickup : (ag.t.dropoff || ''), service: ag.t.service === 'hourly' ? 'hourly' : 'transfer', hours: ag.t.hours, vehicleType: ag.t.vehicleType, passengers: ag.t.passengers, bags: ag.t.bags || 0, childSeats: ag.t.childSeats || 0, boosterSeats: ag.t.boosterSeats || 0, meetGreet: !!ag.t.meetGreet, notes: ag.t.notes || '', stopList: ag.back ? (ag.t.stopList || []).slice().reverse() : (ag.t.stopList || []).slice(), ...(AG ? { passengerName: ag.t.passengerName || '', passengerPhone: ag.t.passengerPhone || '', passengerEmail: ag.t.passengerEmail || '' } : {}), ...(ag.t.accountId ? { accountId: ag.t.accountId } : {}) } : null;
      const personal = curMode() === 'personal';
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>${ag ? (ag.back ? 'Book the way back' : 'Book again') : 'Book a ride'}</h1>${ag ? `<p class="muted">Same places and vehicle as ${esc(ag.t.ref)}. Choose the new date and time.</p>` : ''}${AG ? `<p class="muted">For a client of ${esc(AG.agency)}. They get the texts from the chauffeur; you get a copy of the confirmation.</p>` : ''}</div></div><div id="bk"></div>`;
      bookingForm($('#bk', v), {
        info: ui.info, mode: AG ? 'agent' : 'customer', accounts, clients, credit,
        biz: AG ? null : { account: bizAcct(), onMode: setMode },
        places,
        initial: again ? Object.assign(AG ? { accountId: accounts[0] ? accounts[0].id : '' } : { passengerName: session.user.name, passengerPhone: session.user.phone, prefs: session.user.prefs || null }, again) : AG ? { accountId: accounts[0] ? accounts[0].id : '' } : { passengerName: session.user.name, passengerPhone: session.user.phone, accountId: accounts[0] && !personal ? accounts[0].id : '', prefs: session.user.prefs || null, signName: (session.user.prefs && session.user.prefs.signName) || '' },
        quoteFn: (b) => api('customer.quote', { booking: b }),
        onSubmit: async (b) => { const t = await api('customer.book', { booking: b }); await afterBook(t, b); if (AG) { toast(bookedMsg(t) + (b.payBy === 'passenger' ? ` We texted ${b.passengerName.split(' ')[0]} a link to add a card.` : '')); tab = 'trips'; draw(); return; } if (b.prefs) setSession({ ...session, user: { ...session.user, prefs: { ...b.prefs, signName: b.signName || '' } } }); toast(bookedMsg(t)); tab = 'trips'; draw(); },
      });
    }
    async function drawTrips(v) {
      let last = '', showAll = false;
      const refresh = async (silent) => {
        let trips, quotes, cr = null;
        try { [trips, quotes, cr] = await Promise.all([api('customer.trips'), api('customer.quotes'), AG ? null : api('customer.credit'), AG ? null : loadAccounts()]); } catch (e) { if (!silent) showErr(v, e); return; }
        const mode = curMode();
        if (!AG) trips = trips.filter((t) => (mode === 'business') === !!t.accountId);
        const setup = !AG && mode === 'business' && !bizAcct();
        const sig = JSON.stringify([trips, quotes, cr, mode, setup && session.user.bizRequest]);
        const openQuotes = quotes.filter((q) => ['new', 'sent'].includes(q.status) || (q.status === 'accepted' && q.trips.some((t) => !['completed', 'cancelled'].includes(t.status))));
        if (sig === last) return; last = sig;
        const isUp = (t) => !['completed', 'cancelled'].includes(t.status) && stillUpcoming(t);
        const upcoming = trips.filter(isUp).reverse();
        const past = trips.filter((t) => !isUp(t));
        v.innerHTML = `
          <div class="pagehead"><div class="stack" style="gap:4px"><h1>${AG ? 'Bookings' : 'My trips'}</h1><p class="muted">Hello ${esc(session.user.name.split(' ')[0])}. ${AG ? `Rides you booked for ${esc(AG.agency)} clients with ${esc(session.company.name)}.` : mode === 'business' ? (famAcct() ? `Your rides on the ${esc(famAcct().name)} bill. Only you see them${famAcct().head ? ' here; the Family tab shows everyone' : ''}.` : bizAcct() ? `Your business rides for ${esc(bizAcct().name)}.` : 'Your business rides.') : `Your personal rides with ${esc(session.company.name)}.`}</p>${modeSwitch()}</div>
            <div class="row"><a class="btn" href="#request.${esc(session.company.slug)}">Book an event</a><button class="btn brand" type="button" id="new-trip">Book a ride</button></div></div>
          ${cr && (cr.balance > 0 || cr.account || cr.log.length || cr.rewards || cr.refer) && !(bizAcct() && mode === 'business' && !cr.balance) ? `<div class="panel creditbox" id="cr-box"><div class="spread"><div class="stack" style="gap:2px"><span class="label">Ride credit</span><b class="num" style="font-size:24px">${money(cr.balance)}</b></div>
              ${cr.balance > 0 ? '<button class="btn sm" type="button" id="cr-book">Use it on a ride</button>' : ''}</div>
            <p class="small muted">${cr.account ? `Every business ride you book for ${esc(cr.account.name)} saves ${cr.account.pct}% as credit. ` : ''}Use it on your own personal rides: it comes off the price when you book.</p>
            ${cr.rewards ? `<div class="stack" id="cr-rewards" style="gap:4px"><div class="spread small"><b>Rewards</b><span>${cr.rewards.toGo === 1 ? 'Your next ride earns' : `${cr.rewards.toGo} more rides to`} ${money(cr.rewards.amount)} credit</span></div>
              <div class="rwbar"><span style="width:${Math.round(((cr.rewards.every - cr.rewards.toGo) / cr.rewards.every) * 100)}%"></span></div>
              <p class="small faint">You get ${money(cr.rewards.amount)} credit after every ${cr.rewards.every} rides.</p></div>` : ''}
            ${cr.refer ? `<div class="stack" id="cr-refer" style="gap:6px"><b class="small">Refer a friend</b>
              <p class="small muted" style="margin:0">${cr.refer.forNew > 0 ? `Your friend gets ${money(cr.refer.forNew)} off their first ride. ` : ''}${cr.refer.forYou > 0 ? `You get ${money(cr.refer.forYou)} credit when they ride.` : ''}</p>
              <div class="row" style="gap:6px;flex-wrap:nowrap"><input class="input mono small" id="cr-link" readonly value="${esc(cr.refer.link)}" style="flex:1;min-width:0"><button class="btn sm" type="button" id="cr-copy">Copy</button>${navigator.share ? '<button class="btn sm brand" type="button" id="cr-share">Share</button>' : ''}</div>
              ${cr.refer.joined ? `<p class="small faint" style="margin:0">${cr.refer.joined} friend${cr.refer.joined === 1 ? '' : 's'} joined, ${cr.refer.rode} took a ride.</p>` : ''}</div>` : ''}
            ${cr.log.length ? `<details class="small"><summary>History</summary>${cr.log.map((x) => `<div class="qline"><span>${esc(fmtDate(x.at))} · ${esc(x.note || x.kind)}</span><span class="num">${x.amount < 0 ? '−' + money(-x.amount) : '+' + money(x.amount)}</span></div>`).join('')}</details>` : ''}</div>` : ''}
          ${setup ? bizSetupBox('biz-setup') : ''}
          <div class="stack">
            ${openQuotes.length ? `<span class="label">Event quotes</span>${openQuotes.map((q) => `<a class="trip quotecard" href="#quote.${esc(q.token)}"><div class="spread"><div class="row"><b>${esc(q.eventName || q.eventType)}</b><span class="mono faint small">${esc(q.number)}</span></div>${qPill(q)}</div>
              <div class="spread small"><span class="muted">${q.eventDate ? esc(fmtDT(q.eventDate)) : ''} · ${((n) => `${n} vehicle${n === 1 ? '' : 's'}`)(q.lines.reduce((s2, l) => s2 + l.count, 0))}</span><span>${q.status === 'sent' ? `<b>${money(q.total)}</b> · Review and book →` : q.status === 'new' ? 'Being priced' : 'View →'}</span></div></a>`).join('')}` : ''}
            <span class="label">Upcoming</span>
            ${upcoming.length ? upcoming.map(tripCard).join('') : '<div class="panel muted">No upcoming rides. Book one when you need it.</div>'}
            <span class="label" style="margin-top:12px">Past</span>
            ${past.length ? `<div class="panel pastlist">${past.slice(0, showAll ? past.length : 5).map(pastRow).join('')}</div>${past.length > 5 && !showAll ? `<button class="btn" type="button" id="past-more">Show all ${past.length} past rides</button>` : ''}` : '<p class="faint small">Nothing yet.</p>'}
          </div>`;
        const more = $('#past-more', v); if (more) more.onclick = () => { showAll = true; last = ''; refresh(); };
        wireMode(v);
        $('#new-trip', v).onclick = () => { tab = 'book'; draw(); };
        const crb = $('#cr-book', v); if (crb) crb.onclick = () => { ui.personal = true; tab = 'book'; draw(); };
        const crc = $('#cr-copy', v); if (crc) crc.onclick = async () => { const i = $('#cr-link', v); try { await navigator.clipboard.writeText(i.value); } catch (e) { i.select(); document.execCommand('copy'); } toast('Link copied. Send it to a friend.'); };
        const crs = $('#cr-share', v); if (crs) crs.onclick = () => navigator.share({ title: session.company.name, text: `Book your ride with ${session.company.name}.${cr.refer.forNew > 0 ? ` You get ${money(cr.refer.forNew)} off your first ride with my link.` : ''}`, url: cr.refer.link }).catch(() => {});
        $$('[data-act]', v).forEach((b) => { b.onclick = () => act(b.dataset.act, trips.find((t) => t.id === b.dataset.id), b); });
      };
      current = { poll: true, refresh };
      v.innerHTML = '<p class="faint">Loading…</p>';
      refresh();
      // A finished ride as one compact row: when, where, price, rating, receipt.
      function pastRow(t) {
        const to = t.dropoff ? t.dropoff.split(',')[0] : `${t.hours} h as directed`;
        const againBtns = `<span class="row small"><button class="linkbtn small" type="button" data-act="again" data-id="${t.id}">Book again</button>${t.dropoff && t.service !== 'hourly' ? `<button class="linkbtn small" type="button" data-act="back" data-id="${t.id}">Book the way back</button>` : ''}</span>`;
        const rate = t.status === 'completed' && t.driver && !t.rating;
        return `<div class="pastrow">
          <div class="pr-main"><div class="row"><b>${esc(fmtDT(t.pickupAt))}</b><span class="faint small">${esc(t.ref)}</span>${t.status !== 'completed' ? pill(t) : ''}</div>
            <div class="small muted">${t.agent ? `${esc(t.passengerName || 'Client')} · ` : ''}${esc(t.pickup.split(',')[0])} → ${esc(to)}${t.commission ? ` · commission ${money(t.commission)}` : ''}</div>
            ${t.rating ? `<span class="stars sm">${stars(t.rating.stars)}</span>` : rate ? `<span class="row small"><span class="muted">Rate ${esc(t.driver.name.split(' ')[0])}:</span><span class="stars rate sm">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-act="rate" data-id="${t.id}" data-stars="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}</span></span>` : ''}
            ${t.pay && t.status === 'cancelled' && cardLine(t, 'customer') ? `<div class="small muted">${cardLine(t, 'customer')}</div>` : ''}${t.noShow ? `<div class="small muted">No-show${t.noShow.fee ? `, fee ${money(t.noShow.fee)}` : ''}</div>` : ''}${t.cancelFee && !t.pay ? `<div class="small muted">Late cancellation fee ${money(t.cancelFee)}</div>` : ''}${againBtns}</div>
          <div class="pr-side"><b class="num">${money(t.price.total)}</b>${t.status === 'completed' || t.payment.status === 'paid' ? `<button class="linkbtn small" type="button" data-act="receipt" data-id="${t.id}">Receipt</button>` : ''}<button class="linkbtn small danger" type="button" data-act="hide" data-id="${t.id}">Delete</button></div></div>`;
      }
      function tripCard(t) {
        const step = STEP_OF[t.status];
        const canCancel = ['confirmed', 'assigned', 'accepted'].includes(t.status);
        const showDriver = t.driver && ['accepted', 'en_route', 'arrived', 'on_board', 'completed'].includes(t.status);
        return `<article class="trip">
          <div class="spread"><div class="row"><b>${esc(fmtDT(t.pickupAt))}</b><span class="mono faint small">${esc(t.ref)}</span></div><div class="row">${pill(t)}${payPill(t)}</div></div>
          ${t.agent ? `<div class="small forline">For <b>${esc(t.passengerName || 'client')}</b>${t.passengerPhone ? ` · ${esc(t.passengerPhone)}` : ''}${t.agent.payBy === 'passenger' ? ' · client pays' : ''}${t.agent.pct ? ` · ${t.agent.pct}% commission` : ''}</div>` : ''}
          ${routeHtml(t)}
          ${t.pair ? `<div class="small muted">${t.pair.kind === 'return' ? `Return trip booked: ${esc(t.pair.ref)}, ${esc(fmtDT(t.pair.pickupAt))}` : `Return of ${esc(t.pair.ref)}`}</div>` : ''}
          ${t.group ? `<div class="small muted">Booked together: ${t.group.filter((g) => g.id !== t.id).map((g) => `${esc(g.ref)}, ${esc(fmtDT(g.pickupAt))}`).join('; ')}</div>` : ''}
          ${t.series ? `<div class="small muted">Repeating ride ${t.series.n} of ${t.series.of}, every ${esc(t.series.days.map((d) => d[0].toUpperCase() + d.slice(1, 3)).join(', '))} until ${esc(fmtDay(t.series.until))}</div>` : ''}
          ${t.landing ? `<div class="small landtag">${t.landing.kind === 'landing' ? `Ride when you land${t.landing.city ? ` in ${esc(t.landing.city)}` : ''}: ${esc(t.landing.ref)}` : `Your ride when you land, after ${esc(t.landing.ref)}`}${t.awayTime ? ` · ${esc(t.awayTime)}` : ''}${t.outOfTown && t.outOfTown.partnerName ? ` · driven by ${esc(t.outOfTown.partnerName)}` : t.outOfTown ? ' · we are booking a local car' : ''}</div>` : ''}
          ${extrasList(t).length ? `<div class="small muted">${esc(extrasList(t).join(' · '))}</div>` : ''}
          ${!['cancelled', 'completed'].includes(t.status) ? `<div><div class="steps">${[0, 1, 2, 3, 4, 5].map((i) => `<div class="${i <= step ? 'on' : ''}"></div>`).join('')}</div>
            <div class="steplabels">${['Booked', 'Chauffeur', 'On the way', 'Arrived', 'On board', 'Done'].map((l, i) => `<span class="${i === step ? 'cur' : ''}">${l}</span>`).join('')}</div></div>` : ''}
          <div class="spread small">
            <span class="muted">${esc(t.serviceLabel)} · ${esc(t.vehicleType)} · ${t.passengers} pax${t.flight ? ' · Flight ' + esc(t.flight) : ''}</span>
            <b class="num" style="font-size:16px">${money(t.price.total)}</b></div>
          ${t.flightInfo && !['completed', 'cancelled'].includes(t.status) ? `<div class="row small">${flightPill(t.flightInfo)}<span class="muted">${t.flightInfo.kind === 'arrival' ? 'Lands' : 'Departs'} ${esc(fmtTime(t.flightInfo.estimated))}${t.flightInfo.terminal ? ' · Terminal ' + esc(t.flightInfo.terminal) : ''}</span></div>` : ''}
          ${t.scheduledPickupAt && t.scheduledPickupAt !== t.pickupAt && !['completed', 'cancelled'].includes(t.status) ? `<div class="note">Your flight time changed, so we moved your pickup from ${esc(fmtTime(t.scheduledPickupAt))} to <b>${esc(fmtTime(t.pickupAt))}</b>. No need to do anything.</div>` : ''}
          ${t.status === 'completed' && t.driver ? (t.rating ? `<div class="small muted">You rated this ride <span class="stars">${'★'.repeat(t.rating.stars)}${'☆'.repeat(5 - t.rating.stars)}</span></div>` : `<div class="row small"><span class="muted">Rate your ride with ${esc(t.driver.name.split(' ')[0])}:</span><span class="stars rate">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-act="rate" data-id="${t.id}" data-stars="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">★</button>`).join('')}</span></div>`) : ''}
          ${t.live ? trackMap(t.live, t.pickup) : ''}
          ${showDriver ? chauffeurCard(t.driver, t.vehicle, t.status === 'en_route' ? 'On the way to you now.' : t.status === 'arrived' ? 'Waiting at your pickup.' : '') : ''}
          ${t.chatOpen && t.driver && t.driverId ? `<div class="grid2"><button class="btn primary sm" type="button" data-act="calldrv" data-id="${t.id}">Call chauffeur</button><button class="btn sm" type="button" data-act="chat" data-id="${t.id}">Message chauffeur${(t.chat || []).filter((x) => x.from === 'driver').length > (t.chatSeenPassengerD || 0) ? ' <span class="badge">New</span>' : ''}</button></div>` : ''}
          <div class="row">
            ${t.account && t.status !== 'cancelled' ? `<span class="small muted">Billed to ${esc(t.account.name)}${t.poNumber ? ' · PO ' + esc(t.poNumber) : ''}</span>` : ''}
            ${t.pay && (t.pay.needsCard || t.pay.failed) && t.status !== 'cancelled' ? (t.agent && t.agent.payBy === 'passenger' ? `<span class="small muted">Waiting for ${esc((t.passengerName || 'your client').split(' ')[0])} to add a card. <a href="#card.${esc(t.cardToken)}">Add it for them</a></span>` : `<a class="btn brand sm" href="#card.${esc(t.cardToken)}">${t.pay.needsCard ? 'Add a card' : 'Update card'}</a>`) : ''}
            ${!t.pay && t.status !== 'cancelled' && t.payment.status !== 'paid' && t.payment.method !== 'invoice' && !t.account && session.company.cards !== false ? `<button class="btn brand sm" type="button" data-act="pay" data-id="${t.id}">Pay ${money(t.price.total - (t.payment.deposit || 0))}${t.payment.deposit ? ' balance' : ''}</button>` : ''}
            ${t.payment.status === 'paid' || t.status === 'completed' ? `<button class="btn sm" type="button" data-act="receipt" data-id="${t.id}">Receipt</button>` : ''}
            ${t.editTerms && t.editTerms.open ? `<button class="btn sm" type="button" data-act="edit" data-id="${t.id}">Change ride</button>` : ''}
            ${canCancel ? `<button class="btn sm danger" type="button" data-act="cancel" data-id="${t.id}">Cancel ride</button>` : ''}
            ${canCancel && t.series && !t.returnOf ? `<button class="btn sm" type="button" data-act="cancelseries" data-id="${t.id}">Cancel this and later rides</button>` : ''}
          </div>
          ${t.pay && cardLine(t, 'customer') ? `<div class="small ${t.pay.failed ? 'err-text' : 'muted'}">${cardLine(t, 'customer')}</div>` : ''}
          ${t.editTerms && t.editTerms.hours ? `<div class="small faint">${t.editTerms.open ? `You can change this ride online until ${esc(fmtDT(t.editTerms.until))}.` : esc(t.editTerms.why)}</div>` : ''}
          ${canCancel && t.cancelTerms ? `<div class="small faint">${t.cancelTerms.fee ? `Free cancellation ended ${esc(fmtDT(t.cancelTerms.freeUntil))}. Cancelling now costs ${money(t.cancelTerms.fee)}.` : `Free cancellation until ${esc(fmtDT(t.cancelTerms.freeUntil))}.`}</div>` : ''}
          ${t.status === 'cancelled' && t.cancelFee ? `<div class="small muted">Late cancellation fee: ${money(t.cancelFee)}</div>` : ''}
          ${t.noShow ? `<div class="small muted">Your chauffeur waited${t.noShow.waitedMin ? ` ${t.noShow.waitedMin} min` : ''} at pickup.${t.noShow.fee ? ` No-show fee: ${money(t.noShow.fee)}.` : ''}${session.company.phone ? ` If this is wrong, call ${esc(session.company.phone)}.` : ''}</div>` : ''}</article>`;
      }
      // Change ride: the customer edits their own booking until the cut-off
      // (policy.editHours before pickup). The new price shows before saving.
      async function editRide(t) {
        try { ui.info = ui.info || await api('public.company', { slug: session.company.slug }); } catch (e) { return toast(e.message, true); }
        const vts = ui.info.vehicleTypes || [], hourly = t.service === 'hourly', ad = ui.info.addons || {};
        const m = openModal({
          title: `Change ${t.ref}`,
          body: `<form id="ed-form" class="stack" novalidate>
            <p class="small muted">Changes are open until ${esc(fmtDT(t.editTerms.until))}. After that, call ${esc(session.company.name)}${session.company.phone ? ` at ${esc(session.company.phone)}` : ''}.</p>
            <label class="field"><span>Pickup date and time</span><input name="pickupAt" type="datetime-local" value="${toLocalInput(new Date(t.pickupAt))}"></label>
            <label class="field"><span>Pickup address</span><input name="pickup" id="ed-pickup" value="${esc(t.pickup)}"></label>
            <div class="field"><span>Type of ride</span><div class="seg" id="ed-svc"><button type="button" data-svc="transfer" aria-pressed="${!hourly}">Transfer</button><button type="button" data-svc="hourly" aria-pressed="${hourly}">By the hour</button></div></div>
            <label class="field" id="ed-hours-box" ${hourly ? '' : 'hidden'}><span>Hours${ui.info.rates.minHours ? ` <span class="faint">(at least ${ui.info.rates.minHours})</span>` : ''}</span><input name="hours" type="number" min="${ui.info.rates.minHours || 1}" max="24" value="${Math.max(t.hours || 0, ui.info.rates.minHours || 1)}"></label>
            <label class="field"><span id="ed-drop-label">${hourly ? 'Drop-off address <span class="faint">(optional)</span>' : 'Drop-off address'}</span><input name="dropoff" id="ed-dropoff" value="${esc(t.dropoff || '')}"></label>
            <label class="field" id="ed-stops-box" ${hourly ? 'hidden' : ''}><span>Stops on the way <span class="faint">(one per line)</span></span><textarea name="stopList" rows="2">${esc((t.stopList || []).join('\n'))}</textarea></label>
            <label class="field"><span>Flight number <span class="faint">(airport pickups)</span></span><input name="flight" value="${esc(t.flight || '')}" placeholder="AS 331"></label>
            <label class="field"><span>Vehicle</span><select name="vehicleType">${vts.map((v) => `<option value="${esc(v.type)}" ${v.type === t.vehicleType ? 'selected' : ''}>${esc(v.type)} · up to ${v.capacity} passengers, ${v.bags} suitcases</option>`).join('')}</select></label>
            <div class="grid2"><label class="field"><span>Passengers</span><input name="passengers" type="number" min="1" max="60" value="${t.passengers}"></label><label class="field"><span>Suitcases</span><input name="bags" type="number" min="0" max="40" value="${t.bags || 0}"></label></div>
            <div class="grid2"><label class="field"><span>Car seats, infant to 5${ad.childSeat ? ` (${money(ad.childSeat)} each)` : ''}</span><input name="childSeats" type="number" min="0" max="3" value="${t.childSeats || 0}"></label><label class="field"><span>Booster seats, 6 to 8${Number(ad.boosterSeat) > 0 ? ` (${money(ad.boosterSeat)} each)` : ' (free)'}</span><input name="boosterSeats" type="number" min="0" max="3" value="${t.boosterSeats || 0}"></label></div><div class="grid2">
              <label class="check" style="align-self:end;padding-bottom:10px"><input type="checkbox" name="meetGreet" ${t.meetGreet ? 'checked' : ''}><span>Meet &amp; greet${ad.meetGreet ? ` (${money(ad.meetGreet)})` : ''}</span></label></div>
            <div class="grid2"><label class="field"><span>${t.agent ? "Client's name" : 'Passenger name'}</span><input name="passengerName" value="${esc(t.passengerName || '')}"></label><label class="field"><span>${t.agent ? "Client's mobile" : 'Passenger mobile'}</span><input name="passengerPhone" type="tel" value="${esc(t.passengerPhone || '')}"></label></div>
            <label class="field"><span>Notes for the chauffeur</span><textarea name="notes" rows="2">${esc(t.notes || '')}</textarea></label>
            <div class="panel" id="ed-price" style="padding:12px 14px"><div class="spread"><span class="muted">Price</span><b class="num">${money(t.price.total)}</b></div></div>
            <div id="ed-err"></div></form>`,
          footer: '<button class="btn" type="button" data-close>Keep as is</button><button class="btn brand" type="button" id="ed-save">Save changes</button>',
        });
        $('[data-close]', m).onclick = closeModal;
        addressAutocomplete($('#ed-pickup', m), session.company.slug);
        const dr = $('#ed-dropoff', m); if (dr) addressAutocomplete(dr, session.company.slug);
        let svc = hourly ? 'hourly' : 'transfer';
        $$('[data-svc]', m).forEach((btn) => { btn.onclick = () => {
          svc = btn.dataset.svc;
          $$('[data-svc]', m).forEach((x) => x.setAttribute('aria-pressed', x.dataset.svc === svc));
          $('#ed-hours-box', m).hidden = svc !== 'hourly';
          $('#ed-stops-box', m).hidden = svc === 'hourly';
          $('#ed-drop-label', m).innerHTML = svc === 'hourly' ? 'Drop-off address <span class="faint">(optional)</span>' : 'Drop-off address';
          check();
        }; });
        const read = () => {
          const f = $('#ed-form', m), b = { service: svc };
          for (const el of f.elements) { if (!el.name) continue; b[el.name] = el.type === 'checkbox' ? el.checked : el.value; }
          if (svc === 'hourly') { delete b.stopList; b.stopWaits = []; b.stopList = []; } else delete b.hours;
          const w = atLocal(b.pickupAt); b.pickupAt = isNaN(w) ? '' : w.toISOString();
          if (typeof b.stopList === 'string') { b.stopList = b.stopList.split('\n').map((x) => x.trim()).filter(Boolean); const old = t.stopList || []; b.stopWaits = b.stopList.map((x) => { const i = old.indexOf(x); return i >= 0 && t.stopWaits ? t.stopWaits[i] : ''; }); }
          return b;
        };
        const box = $('#ed-price', m), err = $('#ed-err', m);
        let n = 0, timer = null;
        const priceLine = (r) => {
          const d = r.diff, card = r.fareCharged;
          const how = Math.abs(d) < 0.01 ? 'Same price.' : d > 0 ? (card ? `${money(d)} more, charged to your card when you save.` : `${money(d)} more.`) : (card ? `${money(-d)} less, refunded to your card when you save.` : `${money(-d)} less.`);
          box.innerHTML = `<div class="spread"><span class="muted">New price</span><b class="num">${money(r.price.total)}</b></div><div class="small muted">${how}</div>`;
        };
        const check = () => { clearTimeout(timer); timer = setTimeout(async () => {
          const my = ++n;
          try { const r = await api('customer.editTrip', { id: t.id, preview: true, booking: read() }); if (my !== n) return; err.innerHTML = ''; priceLine(r); }
          catch (e) { if (my === n) showErr(err, e); }
        }, 400); };
        $('#ed-form', m).addEventListener('input', check);
        $('#ed-form', m).addEventListener('change', check);
        $('#ed-form', m).onsubmit = (e) => e.preventDefault();
        $('#ed-save', m).onclick = (e) => busy(e.currentTarget, async () => {
          try {
            const r = await api('customer.editTrip', { id: t.id, booking: read() });
            closeModal();
            toast(`${t.ref} changed.${Math.abs(r.diff) >= 0.01 ? ` New price ${money(r.trip.price.total)}.` : ''} We sent you a new confirmation.`);
            last = ''; refresh();
          } catch (x) { showErr(err, x); }
        });
      }
      async function act(kind, t, btn) {
        if ((kind === 'again' || kind === 'back') && t) { ui.again = { t, back: kind === 'back' }; tab = 'book'; draw(); window.scrollTo(0, 0); return; }
        if (kind === 'cancel' || kind === 'cancelseries') {
          const series = kind === 'cancelseries', fee = !series && t.cancelTerms && t.cancelTerms.fee;
          const cm = openModal({ title: series ? 'Cancel this and later rides' : `Cancel ride ${t.ref}`,
            body: `<form id="cx-form" class="stack" novalidate>
              ${fee ? `<p class="small">Free cancellation has ended. Cancelling now has a <b>${money(fee)}</b> fee.</p>` : ''}
              <label class="field"><span>Reason for cancelling</span><textarea class="input" name="reason" rows="3" maxlength="300"></textarea></label>
              <div id="cx-err"></div></form>`,
            footer: `<button class="btn" type="button" data-close>Keep my ride</button><button class="btn danger" type="button" id="cx-go">${series ? 'Cancel rides' : 'Cancel ride'}</button>` });
          $('[data-close]', cm).onclick = closeModal;
          $('#cx-form', cm).onsubmit = (e) => e.preventDefault();
          $('#cx-go', cm).onclick = (e) => busy(e.currentTarget, async () => {
            const reason = $('#cx-form [name=reason]', cm).value.trim(), err = $('#cx-err', cm);
            if (!reason) return showErr(err, 'Write the reason for cancelling.');
            try {
              if (series) {
                const go = (acceptFee) => api('customer.cancelSeries', { id: t.id, acceptFee, reason });
                let n;
                try { n = await go(false); } catch (x) { if (x.status === 409 && confirm(x.message + ' Cancel anyway?')) n = await go(true); else if (x.status === 409) return; else throw x; }
                toast(`Cancelled ${n} ride${n === 1 ? '' : 's'} from ${t.ref} on.`);
              } else {
                await api('customer.cancel', { id: t.id, acceptFee: !!fee, reason });
                toast(fee ? `${t.ref} cancelled. Late cancellation fee ${money(fee)}.` : `${t.ref} cancelled.`);
              }
              closeModal(); last = ''; refresh();
            } catch (x) { showErr(err, x); }
          });
        }
        if (kind === 'edit') await editRide(t);
        if (kind === 'hide') {
          if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = 'Tap again to delete'; setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = 'Delete'; } }, 5000); return; }
          await busy(btn, async () => { try { await api('customer.hideTrip', { id: t.id }); toast(`${t.ref} deleted from your list.`); last = ''; refresh(); } catch (e) { toast(e.message, true); } });
        }
        if (kind === 'pay') payModal(t, () => { last = ''; refresh(); });
        if (kind === 'receipt') receiptModal(t);
        if (kind === 'calldrv') await appCall(btn, 'customer.callDriver', { id: t.id }, t.driver && t.driver.phone);
        if (kind === 'chat') chatModal(`Message ${t.driver.name.split(' ')[0]}`, { me: 'passenger', other: t.driver.name.split(' ')[0], call: (body) => api('customer.chat', { id: t.id, body }) });
        if (kind === 'rate') await busy(btn, async () => { try { await api('customer.rate', { id: t.id, stars: +btn.dataset.stars }); toast('Thanks for rating your ride.'); last = ''; refresh(); } catch (e) { toast(e.message, true); } });
      }
    }
    // Load the account first so a family account holder sees the Family tab at once.
    if (AG) draw(); else loadAccounts().then(draw, draw);
  }

  function payModal(t, done) {
    const due = t.price.total - (t.payment.deposit || 0);
    if (session.company.payMode === 'stripe') {
      const m = openModal({
        title: `Pay for ${t.ref}`,
        body: `<div class="spread"><span class="muted">${esc(fmtDT(t.pickupAt))}</span><b class="num" style="font-size:22px">${money(due)}</b></div>
          <p class="note">You'll pay on a secure payment page. The payment goes straight to ${esc(session.company.name)}, then you come back here.</p><div id="pay-err"></div>`,
        footer: `<button class="btn" type="button" data-close>Not now</button><button class="btn brand" type="button" id="pay-go">Pay ${money(due)} by card</button>`,
      });
      $('[data-close]', m).onclick = closeModal;
      $('#pay-go', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { const r = await payApi('checkout', { kind: 'trip', id: t.id }); await payGo(r.url); } catch (err) { showErr($('#pay-err', m), err); }
      });
      return;
    }
    const m = openModal({
      title: `Pay for ${t.ref}`,
      body: `<div class="spread"><span class="muted">${esc(fmtDT(t.pickupAt))}</span><b class="num" style="font-size:22px">${money(t.price.total)}</b></div>
        <form id="pay-form" class="stack" novalidate>
          <label class="field"><span>Card number</span><input id="pay-card" class="mono" value="4242 4242 4242 4242" inputmode="numeric"></label>
          <div class="grid2"><label class="field"><span>Expiry</span><input id="pay-exp" class="mono" value="12 / 30"></label><label class="field"><span>CVC</span><input id="pay-cvc" class="mono" value="123"></label></div>
          <p class="note">This is a demo payment and no card is charged. When Stripe is connected, payments go straight to ${esc(session.company.name)}.</p>
          <div id="pay-err"></div></form>`,
      footer: `<button class="btn" type="button" data-close>Not now</button><button class="btn brand" type="button" id="pay-go">Pay ${money(t.price.total)}</button>`,
    });
    $('[data-close]', m).onclick = closeModal;
    $('#pay-go', m).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        const digits = $('#pay-card', m).value.replace(/\D/g, '');
        if (digits.length < 12) throw new Error('Enter the full card number.');
        await api('customer.pay', { id: t.id, last4: digits.slice(-4) });
        closeModal(); toast('Payment received. Thank you.'); done && done();
      } catch (err) { showErr($('#pay-err', m), err); }
    });
  }

  // method: customer.sendReceipt (My trips) or dispatch.sendReceipt (office trip window).
  function receiptModal(t, method = 'customer.sendReceipt', onClose) {
    const to = t.passengerEmail || (method === 'customer.sendReceipt' && session.user.email) || '';
    const m = openModal({
      title: `Receipt ${t.ref}`, onClose,
      body: `<div class="stack">
        <div class="spread"><b>${esc(session.company.name)}</b><span class="mono small faint">${esc(t.ref)}</span></div>
        <dl class="kv"><dt>Date</dt><dd>${esc(fmtDT(t.pickupAt))}</dd><dt>Passenger</dt><dd>${esc(t.passengerName)}</dd>
          <dt>From</dt><dd>${esc(t.pickup)}</dd>${t.dropoff ? `<dt>To</dt><dd>${esc(t.dropoff)}</dd>` : ''}
          <dt>Vehicle</dt><dd>${esc(t.vehicle ? t.vehicle.name : t.vehicleType)}</dd>${t.driver ? `<dt>Chauffeur</dt><dd>${esc(t.driver.name)}</dd>` : ''}</dl>
        <div>${quoteLines(t.price, true)}
          <div class="qline" style="border-bottom:0;font-weight:700"><span style="color:var(--ink)">Total</span><span class="num">${money(t.price.total)}</span></div></div>
        <p class="small muted">${t.account && t.payment.status !== 'paid' ? `Billed to ${esc(t.account.name)} on the monthly invoice${t.poNumber ? `, PO ${esc(t.poNumber)}` : ''}.` : t.payment.status === 'paid' ? `Paid by ${esc(t.payment.method === 'card_on_file' ? 'card' : t.payment.method)}${t.payment.last4 ? ' ending ' + esc(t.payment.last4) : ''} on ${esc(fmtDT(t.payment.paidAt))}.` : t.payment.method === 'cash' ? 'Cash, paid to the office. Not paid yet.' : 'Not paid yet.'}</p>
        <div id="rc-send" class="rc-send" hidden><label class="field"><span>Email the receipt to</span><input id="rc-email" type="email" autocomplete="email" value="${esc(to)}" placeholder="name@example.com"></label>
          <p class="small faint">Send it again, or type another email to forward it.</p><div id="rc-err"></div></div></div>`,
      footer: '<button class="btn" type="button" id="rc-open">Email receipt</button><button class="btn primary" type="button" id="rc-go" hidden>Send receipt</button><button class="btn" type="button" data-close>Close</button>',
    });
    $('[data-close]', m).onclick = closeModal;
    $('#rc-open', m).onclick = () => { $('#rc-send', m).hidden = false; $('#rc-open', m).hidden = true; $('#rc-go', m).hidden = false; const i = $('#rc-email', m); i.focus(); i.select(); };
    const go = (e) => busy($('#rc-go', m), async () => {
      try { const r = await api(method, { id: t.id, email: $('#rc-email', m).value.trim() }); toast(`Receipt sent to ${r.sent}.`); closeModal(); }
      catch (err) { showErr($('#rc-err', m), err); }
    });
    $('#rc-go', m).onclick = go;
    $('#rc-email', m).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  }

  // ---- Driver ---------------------------------------------------------------
  // Asks before closing a trip as a no-show; the note goes in the trip history.
  function noShowModal(t, method, done) {
    const fee = (t.price && t.price.total) || 0;
    if (method === 'driver.noShow') {
      const m = openModal({
        title: `Passenger didn't show, ${t.ref}`,
        body: `<div class="stack"><p>Dispatch gets your request and confirms the no-show. Keep waiting at the pickup until they do.</p>
          <label class="field"><span>What happened (optional)</span><input id="ns-note" maxlength="200" placeholder="Called twice, no answer"></label><div id="ns-err"></div></div>`,
        footer: '<button class="btn" type="button" data-close>Keep waiting</button><button class="btn danger" type="button" id="ns-go">Send to dispatch</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      $('#ns-go', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { await api(method, { id: t.id, note: $('#ns-note', m).value }); closeModal(); toast('Sent to dispatch. Wait for their answer.'); done(); } catch (err) { showErr($('#ns-err', m), err); }
      });
      return;
    }
    const m = openModal({
      title: `Passenger no-show, ${t.ref}`,
      body: `<div class="stack"><p>${esc(t.passengerName || 'The passenger')} will get a text saying the trip is closed as a no-show${t.wait ? `. You arrived for a ${t.wait.freeMin} min free wait` : ''}.</p>
        <label class="field"><span>What happened (optional)</span><input id="ns-note" maxlength="200" placeholder="Called twice, no answer"></label>
        <p class="small faint">The trip is marked cancelled, and the no-show fee is recorded for the office. Fare was ${money(fee)}.</p><div id="ns-err"></div></div>`,
      footer: '<button class="btn" type="button" data-close>Keep waiting</button><button class="btn danger" type="button" id="ns-go">Mark no-show</button>',
    });
    $('[data-close]', m).onclick = closeModal;
    $('#ns-go', m).onclick = (e) => busy(e.currentTarget, async () => {
      try { const r = await api(method, { id: t.id, note: $('#ns-note', m).value }); closeModal(); toast(`${t.ref} closed as a no-show${r.noShow && r.noShow.fee ? `. Fee ${money(r.noShow.fee)}` : ''}.`); done(); } catch (err) { showErr($('#ns-err', m), err); }
    });
  }
  const hm = (min) => { min = Math.round(min || 0); return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`; };
  // Report or edit an incident. Drivers report; the office can also edit and close.
  function incidentModal(x, opts) {
    const office = !!opts.office, ro = '';
    const K = C.INCIDENT_KINDS;
    const localVal = (iso) => { const d = new Date(iso || Date.now()); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
    const m = openModal({
      title: x.id ? `Incident: ${x.kindLabel}` : 'Report an incident',
      body: `<form class="stack" id="inc-f" novalidate>
        ${x.trip ? `<p class="small muted">Trip ${esc(x.trip.ref)} · ${esc(x.trip.passengerName || '')} · ${esc(fmtDT(x.trip.pickupAt))}</p>` : ''}
        <div class="grid2"><label class="field"><span>What happened</span><select name="kind" ${ro}><option value="">Choose…</option>${Object.entries(K).map(([k, l]) => `<option value="${k}" ${x.kind === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <label class="field"><span>How serious</span><select name="severity">${[['low', 'Minor'], ['medium', 'Moderate'], ['high', 'Serious']].map(([k, l]) => `<option value="${k}" ${(x.severity || 'medium') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
        <div class="grid2"><label class="field"><span>When</span><input type="datetime-local" name="happenedAt" value="${localVal(x.happenedAt)}"></label>
          <label class="field"><span>Where (optional)</span><input name="location" maxlength="200" value="${esc(x.location || '')}"></label></div>
        <label class="field"><span>Details</span><textarea name="description" rows="4" maxlength="2000" placeholder="What happened, who was involved, any damage or injuries">${esc(x.description || '')}</textarea></label>
        ${office ? `<div class="grid2"><label class="field"><span>Trip number (optional)</span><input name="tripRef" value="${esc(x.trip ? x.trip.ref : '')}" placeholder="${esc(session.company.refPrefix || 'CR')}-1234"></label>
            <label class="field"><span>Driver</span><select name="driverId"><option value="">None</option>${(opts.drivers || []).map((d) => `<option value="${d.id}" ${x.driver && x.driver.id === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label></div>
          <label class="field"><span>What was done about it</span><textarea name="resolution" rows="2" maxlength="1000">${esc(x.resolution || '')}</textarea></label>
          <label class="switch"><input type="checkbox" name="closed" ${x.status === 'closed' ? 'checked' : ''}><span>Closed</span></label>
          ${x.reportedBy ? `<p class="small faint">Reported by ${esc(x.reportedBy)} on ${esc(fmtDT(x.createdAt))}${x.closedBy ? ` · closed by ${esc(x.closedBy)}` : ''}</p>` : ''}` : '<p class="small faint">Dispatch sees this right away. If anyone is hurt, call 911 first.</p>'}
        <div id="inc-err"></div></form>`,
      footer: `<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="inc-save">${x.id ? 'Save' : 'Send report'}</button>`,
    });
    $('[data-close]', m).onclick = closeModal;
    $('#inc-save', m).onclick = (e) => busy(e.currentTarget, async () => {
      const f = formData($('#inc-f', m));
      const args = { ...f, happenedAt: f.happenedAt ? new Date(f.happenedAt).toISOString() : '', tripId: x.trip ? x.trip.id : undefined };
      try {
        if (office) await api('dispatch.saveIncident', { ...args, id: x.id, status: $('[name=closed]', m).checked ? 'closed' : 'open' });
        else await api('driver.reportIncident', args);
        closeModal(); toast(office ? 'Incident saved.' : 'Report sent to dispatch.'); opts.done && opts.done();
      } catch (err) { showErr($('#inc-err', m), err); }
    });
  }
  // Printable trip sheets (driver manifests), one page per driver.
  function printSheets(trips, title) {
    const live = trips.filter((t) => t.status !== 'cancelled').sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
    if (!live.length) return toast('No trips to print.');
    const groups = new Map();
    for (const t of live) { const k = t.driver ? t.driver.name : 'Unassigned'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
    const sheet = ([name, list]) => `<section class="sheet"><div class="spread"><div><h2>${esc(name)}</h2><p class="small muted">${esc(session.company.name)} · trip sheet · ${esc(title)}</p></div><b>${list.length} trip${list.length === 1 ? '' : 's'}</b></div>
      <table class="sheettable"><thead><tr><th>Time</th><th>Trip</th><th>Passenger</th><th>Route</th><th>Details</th><th class="r">Fare</th></tr></thead><tbody>
      ${list.map((t) => `<tr><td class="mono" data-l="Time">${esc(fmtTime(t.pickupAt))}</td><td class="mono" data-l="Trip">${esc(t.ref)}<br><span class="small">${esc(t.vehicle ? t.vehicle.name + (t.vehicle.plate ? ' · ' + t.vehicle.plate : '') : t.vehicleType)}</span></td>
        <td data-l="Passenger"><b>${esc(t.passengerName)}</b><br><span class="mono small">${esc(t.passengerPhone || '')}</span>${t.passengers > 1 ? `<br><span class="small">${t.passengers} passengers</span>` : ''}</td>
        <td data-l="Route">${esc(t.pickup)}${(t.stopList || []).map((x) => `<br><span class="small">via ${esc(x)}</span>`).join('')}${t.dropoff ? `<br>→ ${esc(t.dropoff)}` : `<br><span class="small">${t.hours} h by the hour</span>`}</td>
        <td class="small" data-l="Details">${[t.flight ? `Flight ${t.flight}` : '', ...extrasList(t), t.notes || ''].filter(Boolean).map(esc).join('<br>')}</td>
        <td class="r num" data-l="Fare">${t.farmIn ? 'Partner' : t.accountId ? 'Account' : money(t.price.total)}<br><span class="small">${t.payment.status === 'paid' ? 'Paid' : t.farmIn || t.accountId ? '' : t.pay ? 'On card' : 'Unpaid'}</span></td></tr>`).join('')}
      </tbody></table>
      <div class="sheetsign"><span>Start mileage ________</span><span>End mileage ________</span><span>Signature ______________________</span></div></section>`;
    const m = openModal({ title: `Trip sheets · ${title}`, wide: true, body: `<div id="sheet-print">${[...groups].map(sheet).join('')}</div>`, footer: '<button class="btn" type="button" data-close>Close</button><button class="btn primary" type="button" id="sheet-go">Print</button>' });
    $('[data-close]', m).onclick = closeModal;
    $('#sheet-go', m).onclick = () => { document.body.classList.add('printing-sheet'); setTimeout(() => { window.print(); document.body.classList.remove('printing-sheet'); }, 50); };
  }
  // The driver's wait clock after "Arrived": counts down the free waiting
  // (airport and other pickups have their own minutes), then the no-show button opens.
  let waitTick = null;
  function waitTimer(box) {
    clearInterval(waitTick); waitTick = null;
    if (!box) return;
    const from = new Date(box.dataset.from).getTime(), ends = new Date(box.dataset.ends).getTime();
    const free = Math.round((ends - from) / 60e3);
    const clock = $('.wt-clock', box), note = $('.wt-note', box), btn = $('[data-act="noshow"]', box);
    const mmss = (ms) => { const sec = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
    const draw = () => {
      if (!box.isConnected) { clearInterval(waitTick); waitTick = null; return; }
      const n = Date.now();
      if (n < from) { clock.textContent = `${free}:00`; note.textContent = `You're early. The ${free} min wait starts at pickup time, ${fmtTime(new Date(from).toISOString())}.`; btn.disabled = true; box.classList.remove('over'); return; }
      if (n < ends) { clock.textContent = mmss(ends - n); note.textContent = `Free waiting: ${free} min. If the passenger hasn't come by ${fmtTime(new Date(ends).toISOString())}, you can mark a no-show.`; btn.disabled = true; box.classList.remove('over'); return; }
      clock.textContent = '+' + mmss(n - ends); box.classList.add('over');
      // The no-show goes to dispatch first; the driver leaves only once they confirm.
      if (box.dataset.ask) { note.textContent = 'Sent to dispatch. Keep waiting until they confirm the no-show.'; btn.disabled = true; btn.textContent = 'Waiting for dispatch…'; return; }
      note.textContent = box.dataset.no ? `Dispatch says keep waiting${box.dataset.no !== 'yes' ? ': ' + box.dataset.no : ''}. Ask again if the passenger still doesn't come.` : `Free waiting is over (${free} min). Call the passenger, or ask dispatch to confirm a no-show.`;
      btn.disabled = false;
    };
    draw(); waitTick = setInterval(draw, 1000);
  }
  const waitLine = (t) => { if (!t.wait) return ''; const over = new Date(t.wait.endsAt) <= new Date(); return `${over ? 'Free waiting ended' : 'Free waiting until'} <b>${esc(fmtTime(t.wait.endsAt))}</b> (${t.wait.freeMin} min${t.wait.airport ? ' at the airport' : ''})`; };
  const NEXT_LABEL = { accepted: 'Start trip: drive to pickup', en_route: "I've arrived at pickup", arrived: 'Passenger on board', on_board: 'Complete trip' };
  const stars = (n) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
  // The driver's phone shares GPS from "on the way" until drop-off. The passenger only sees it while the car is on the way; dispatch sees it on the live map.
  const gps = { watch: null, tripId: null, last: 0, state: 'idle', latest: null, beat: null, lock: null };
  // Send the newest fix at most every 10 s, and again every 30 s while parked,
  // so dispatch never sees a stale car just because the phone stopped moving.
  function gpsSend() {
    const c = gps.latest; if (!c || !gps.tripId) return;
    gps.last = Date.now();
    api('driver.location', { id: gps.tripId, lat: c.latitude, lng: c.longitude, accuracy: c.accuracy }).catch(() => {});
  }
  function gpsWake() { try { if (gps.tripId && navigator.wakeLock && !gps.lock) navigator.wakeLock.request('screen').then((l) => { gps.lock = l; if (l.addEventListener) l.addEventListener('release', () => { gps.lock = null; }); }).catch(() => {}); } catch (e) { /* not supported */ } }
  function gpsStart() {
    if (gps.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(gps.watch);
    gps.watch = null;
    if (!gps.tripId || !navigator.geolocation) return;
    try {
      gps.watch = navigator.geolocation.watchPosition((p) => {
        gps.latest = p.coords;
        if (gps.state !== 'sharing') { gps.state = 'sharing'; const el = $('#drv-gps'); if (el) el.textContent = GPS_TEXT.sharing; }
        if (Date.now() - gps.last >= 10000) gpsSend();
      }, (e) => { if (e && e.code === 1) { gps.state = 'denied'; const el = $('#drv-gps'); if (el) el.textContent = GPS_TEXT.denied; } }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    } catch (e) { gps.state = 'denied'; }
  }
  function shareLocation(tripId) {
    if (gps.tripId === tripId) return;
    gps.tripId = tripId; gps.last = 0; gps.latest = null;
    clearInterval(gps.beat); gps.beat = null;
    if (gps.lock) { gps.lock.release().catch(() => {}); gps.lock = null; }
    if (!tripId) { if (gps.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(gps.watch); gps.watch = null; gps.state = 'idle'; return; }
    if (!navigator.geolocation) { gps.state = 'unsupported'; return; }
    gps.state = 'asking';
    gpsStart();
    // Heartbeat: resend the last fix while parked. The screen stays on so the browser keeps sending.
    gps.beat = setInterval(() => { if (Date.now() - gps.last > 30000) gpsSend(); }, 10000);
    gpsWake();
  }
  // When the driver comes back to the app (screen unlocked or switched back), restart GPS at once.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && gps.tripId) { gps.last = 0; gpsStart(); gpsWake(); } });
  const GPS_TEXT = {
    asking: 'Allow location so the passenger can follow you live.',
    sharing: 'Sharing your location with the passenger and dispatch. Keep this app open on screen during the trip.',
    denied: 'Location is off on this phone. The passenger sees an estimated position.',
    unsupported: 'This phone can’t share location. The passenger sees an estimated position.',
  };

  // Special requests box for the driver. mode 'tick' adds a box to tick (accepting, starting);
  // mode 'card' adds a Confirm button while the requests are not confirmed yet.
  function specialBox(t, mode) {
    const sp = t && t.special;
    if (!sp || !sp.items.length) return '';
    const list = `<ul>${sp.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    const tail = mode === 'tick' ? `<label class="check"><input type="checkbox" data-spck="${t.id}"> <span>I read these requests and I will do them.</span></label>`
      : sp.pending ? `<button class="btn primary" type="button" data-act="ackspecial" data-id="${t.id}">Confirm special requests</button>`
      : `<span class="small spok">✓ You confirmed these ${esc(fmtDT(sp.ackAt))}.</span>`;
    return `<div class="spbox ${sp.pending || mode === 'tick' ? 'need' : ''}"><b>Special requests${sp.changed ? ' (changed by the office)' : ''}</b>${list}${tail}</div>`;
  }
  // Full details of one of the driver's rides, opened by tapping it (Dawit 2026-11-08).
  function driverTripModal(t) {
    if (!t) return;
    const fare = t.farmIn ? `Billed to ${esc(t.farmIn.fromName)}. Don't collect payment.` : t.pay ? `<span class="num">${money(t.price.total)}</span> · paid by card. Don't take payment.` : `<span class="num">${money(t.price.total)}</span> · the office handles payment. Don't take payment.`;
    const m = openModal({ title: `${t.ref} · ${fmtDT(t.pickupAt)}`, body: `<div class="stack" style="gap:12px">
      <div class="spread"><b style="font-size:18px">${esc(fmtTime(t.pickupAt))} <span class="muted" style="font-weight:500;font-size:14px">${esc(fmtDate(t.pickupAt))}</span></b>${pill(t)}</div>
      ${t.pickupAt !== t.scheduledPickupAt ? `<div class="note small">Pickup moved from ${esc(fmtTime(t.scheduledPickupAt))} to match the flight.</div>` : ''}
      ${routeHtml(t, true)}${driverFlight(t)}
      <dl class="kv"><dt>Passenger</dt><dd>${esc(t.passengerName || '')} · ${t.passengers} pax</dd>
        ${t.passengerPhone ? `<dt>Phone</dt><dd class="mono"><a href="tel:${esc(t.passengerPhone)}">${esc(t.passengerPhone)}</a></dd>` : ''}
        <dt>Vehicle</dt><dd>${esc(t.vehicle ? `${t.vehicle.name}${t.vehicle.plate ? ' · ' + t.vehicle.plate : ''}` : t.vehicleType)}</dd>
        <dt>Service</dt><dd>${esc(t.serviceLabel)}${t.service === 'hourly' ? `, ${t.hours} h` : ''}</dd>
        ${extrasList(t).length ? `<dt>Requests</dt><dd>${esc(extrasList(t).join(' · '))}</dd>` : ''}
        ${t.notes ? `<dt>Notes</dt><dd>${esc(t.notes)}</dd>` : ''}
        ${t.status === 'completed' ? '' : `<dt>Fare</dt><dd>${fare}</dd>`}</dl>
      ${t.special && t.special.items.length ? `<div class="spbox ${t.special.pending ? 'need' : ''}"><b>Special requests${t.special.changed ? ' (changed by the office)' : ''}</b><ul>${t.special.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${t.special.pending ? '<button class="btn primary" type="button" id="dt-ack">Confirm special requests</button>' : t.special.ackAt ? `<span class="small spok">✓ You confirmed these ${esc(fmtDT(t.special.ackAt))}.</span>` : ''}</div>` : ''}
      ${t.dropoff ? `<a class="btn primary" href="${esc(mapsRoute(t))}" target="_blank" rel="noopener">See the whole route: pickup to drop-off</a>` : ''}
      <div class="grid2"><a class="btn" href="${esc(mapsLink(t.pickup))}" target="_blank" rel="noopener">Drive to pickup from here</a>${t.dropoff ? `<a class="btn" href="${esc(mapsLink(t.dropoff))}" target="_blank" rel="noopener">Drive to drop-off from here</a>` : ''}</div>
      <p class="small muted" style="margin:0">Tap an address above to see it on the map.</p>
      ${t.chatOpen && (t.canCall || t.passengerPhone) ? '<div class="grid2"><button class="btn" type="button" id="dtm-call">Call passenger</button><button class="btn" type="button" id="dtm-chat">Message passenger</button></div>' : ''}
      ${['accepted', 'assigned'].includes(t.status) ? '<button class="btn" type="button" id="dtm-sign">Show name sign</button>' : ''}
    </div>` });
    const dc = $('#dtm-call', m); if (dc) dc.onclick = () => appCall(dc, 'driver.call', { id: t.id }, t.passengerPhone);
    const dch = $('#dtm-chat', m); if (dch) dch.onclick = () => { const nm = (t.passengerName || 'passenger').split(' ')[0]; chatModal(`Message ${nm}`, { me: 'driver', other: nm, call: (body) => api('driver.chat', { id: t.id, body }) }); };
    const sg = $('#dtm-sign', m); if (sg) sg.onclick = () => nameSign(t);
    const ak = $('#dt-ack', m); if (ak) ak.onclick = () => busy(ak, async () => { try { await api('driver.ackSpecial', { id: t.id }); closeModal(); toast('Special requests confirmed. The office can see it.'); render(); } catch (err) { toast(err.message, true); } });
  }

  // The driver's own rides on a month or week calendar, in a full-width sheet.
  function driverCalendar() {
    const m = openModal({ title: 'My calendar', wide: true, body: '<div id="dcal"></div><div id="dcal-detail"></div>' });
    rideCalendar($('#dcal', m), {
      key: 'livery-cal-view-' + session.user.id,
      load: async (from, to) => (await api('driver.trips')).trips.filter((t) => t.pickupAt >= from && t.pickupAt < to),
      open: (t) => {
        const el = $('#dcal-detail', m);
        el.innerHTML = `<div class="trip" style="margin-top:14px"><div class="spread"><b>${esc(fmtDT(t.pickupAt))}</b>${pill(t)}</div>${routeHtml(t)}
          <p class="small muted">${esc(t.passengerName || '')} · ${t.passengers} pax · ${esc(t.serviceLabel)} · ${esc(t.vehicle ? t.vehicle.name : t.vehicleType)} · ${esc(t.ref)}${t.flight ? ` · ✈ ${esc(t.flight)}` : ''}</p></div>`;
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      },
    });
  }

  // The next trip stays a short summary until 70 minutes before pickup; then
  // its full details open by themselves. The driver can open it sooner by hand.
  const DRV_OPEN_MIN = 70;
  function viewDriver() {
    const v = shell({ narrow: true });
    let last = '';
    const opened = new Set();
    let allPast = false, drvTab = 'current', drvTrips = [];
    const savePhoto = async (photo) => { const u = await api('driver.setPhoto', { photo }); last = ''; refresh(true); return u; };
    function myPhoto(me) {
      const m = openModal({ title: 'My photo', body: '<div id="mp"></div>' });
      const draw = (photo) => { $('#mp', m).innerHTML = photoField(me.name, photo, 'mp-file'); wirePhoto(m, 'mp-file', async (p) => { const u = await savePhoto(p); draw(u.photo); }); };
      draw(me.photo);
    }
    // "On the way" tells dispatch and the passenger, so a tap alone doesn't do it:
    // the driver confirms first.
    function confirmStart(b) {
      const m = openModal({
        title: 'Start this trip?',
        body: `<p>Press <b>Yes, I'm on the way</b> only when you are leaving for the pickup now. Dispatch and the passenger are told right away, and your location is shared until the trip is done.</p>${(() => { const t = drvTrips.find((x) => x.id === b.dataset.id); return t && t.special && t.special.pending ? specialBox(t, 'tick') + '<p class="error" id="cs-err" hidden>Tick the box to confirm the special requests first.</p>' : ''; })()}`,
        footer: `<button class="btn" type="button" data-close>Not yet</button><button class="btn primary" type="button" id="cs-yes">Yes, I'm on the way</button>`,
      });
      $('[data-close]', m).onclick = closeModal;
      $('#cs-yes', m).onclick = () => {
        const ck = $('[data-spck]', m);
        if (ck && !ck.checked) { $('#cs-err', m).hidden = false; return; }
        closeModal(); b.dataset.sure = '1'; if (ck) b.dataset.sp = '1'; b.click(); delete b.dataset.sure; delete b.dataset.sp;
      };
    }
    async function refresh(silent) {
      let data;
      try { data = await api('driver.trips'); } catch (e) { if (!silent) showErr(v, e); return; }
      const { me, trips, week, stats } = data; const vehicles = data.vehicles || []; drvTrips = trips;
      const waiting = trips.filter((t) => t.status === 'assigned' && stillUpcoming(t));
      const live = trips.find((t) => ['en_route', 'arrived', 'on_board'].includes(t.status)) || trips.find((t) => t.status === 'accepted' && stillUpcoming(t));
      const soon = (t) => new Date(t.pickupAt).getTime() - Date.now() <= DRV_OPEN_MIN * 60000;
      const full = !!live && (live.status !== 'accepted' || soon(live) || opened.has(live.id));
      // Redraw when the trips change or when the next trip reaches 70 minutes.
      const sig = JSON.stringify(data) + '|' + full + '|' + allPast + '|' + drvTab;
      const H = (k) => drvTab === k ? '' : 'hidden'; if (sig === last) return; last = sig;
      const upcoming = trips.filter((t) => t.status === 'accepted' && t !== live && stillUpcoming(t));
      // Accepted rides whose pickup time passed long ago and were never finished.
      const missed = trips.filter((t) => t.status === 'accepted' && !stillUpcoming(t)).reverse();
      const past = trips.filter((t) => t.status === 'completed').reverse();
      const done = allPast ? past : past.slice(0, 5);
      const flightLine = driverFlight;
      v.innerHTML = `
        <div class="stack" style="gap:18px">
          <div class="spread"><div><h1>${esc(me.name.split(' ')[0])}'s trips</h1><p class="muted small">${esc(session.company.name)}</p></div>
            <label class="switch"><input type="checkbox" id="drv-avail" ${me.available ? 'checked' : ''}><span>${me.available ? 'Available' : 'Off duty'}</span></label></div>
          ${me.photo ? '' : `<div class="panel">${photoField(me.name, '', 'drv-photo')}</div>`}
          ${trips.filter((t) => t.wake && t.wake.calls && !t.wake.ok && ['assigned', 'accepted'].includes(t.status)).slice(0, 1).map((t) => `<div class="panel wakebox"><div class="stack" style="gap:2px"><b>Wake-up call</b><span class="small muted">Pickup ${esc(fmtTime(t.pickupAt))} from ${esc(t.pickup.split(',')[0])} (${esc(t.ref)})</span></div><button class="btn primary" type="button" data-act="wake" data-id="${t.id}">I'm awake</button></div>`).join('')}
          <div class="row drv-tabs">${[['current', 'Current job'], ['upcoming', `Upcoming trips${upcoming.length ? ` (${upcoming.length})` : ''}`], ['completed', `Completed trips${past.length ? ` (${past.length})` : ''}`]].map(([k, l]) => `<button class="btn ${drvTab === k ? 'primary' : ''}" type="button" data-act="tab" data-tab="${k}">${l}</button>`).join('')}</div>
          ${waiting.length ? `<div class="stack"><span class="label">Needs your answer</span>${waiting.map((t) => `
            <div class="trip"><div class="spread"><b>${esc(fmtDT(t.pickupAt))}</b><span class="mono small faint">${esc(t.ref)}</span></div>
              ${routeHtml(t, true)}${flightLine(t)}<p class="small muted">${esc(t.serviceLabel)} · ${esc(t.vehicle ? t.vehicle.name : t.vehicleType)} · ${t.passengers} pax${extrasList(t).length ? ' · ' + esc(extrasList(t).join(' · ')) : ''}</p>
              ${specialBox(t, 'tick')}
              ${t.offer ? `<p class="small offertag">Accept within ${minsLeft(t.offer.expiresAt)} min or it goes to another driver.</p>` : ''}
              <div class="grid2"><button class="btn primary" type="button" data-act="accept" data-id="${t.id}">Accept</button><button class="btn" type="button" data-act="decline" data-id="${t.id}">Decline</button></div></div>`).join('')}</div>` : ''}
          ${live && !full ? `<div class="stack" ${H('current')}><span class="label">Next trip</span>
            <div class="trip">
              <div class="spread"><b style="font-size:18px">${esc(fmtTime(live.pickupAt))} <span class="muted" style="font-weight:500;font-size:14px">${esc(fmtDate(live.pickupAt))}</span></b>${pill(live)}</div>
              ${routeHtml(live, true)}${flightLine(live)}${specialBox(live, 'card')}
              <p class="small muted" style="margin:4px 0 8px">Full details open by themselves ${DRV_OPEN_MIN} minutes before pickup.</p>
              <button class="btn primary" type="button" data-act="openfull" data-id="${live.id}">Open trip details</button>
            </div></div>` : ''}
          ${live && full ? `<div class="stack" ${H('current')}><span class="label">${live.status === 'accepted' ? 'Next trip' : 'Current trip'}</span>
            <div class="trip drv-current">
              <div class="spread"><b style="font-size:18px">${esc(fmtTime(live.pickupAt))} <span class="muted" style="font-weight:500;font-size:14px">${esc(fmtDate(live.pickupAt))}</span></b>${pill(live)}</div>
              ${live.pickupAt !== live.scheduledPickupAt ? `<div class="note small">Pickup moved from ${esc(fmtTime(live.scheduledPickupAt))} to match the flight.</div>` : ''}
              ${routeHtml(live, true)}${flightLine(live)}
              ${live.status === 'en_route' ? `<p class="note small gpsnote" id="drv-gps">${esc(GPS_TEXT[gps.tripId === live.id && gps.state !== 'idle' ? gps.state : 'asking'])}</p>` : ''}
              <dl class="kv"><dt>Passenger</dt><dd>${esc(live.passengerName)} · ${live.passengers} pax</dd>
                ${live.passengerPhone ? `<dt>Phone</dt><dd class="mono"><a href="tel:${esc(live.passengerPhone)}">${esc(live.passengerPhone)}</a> · <a href="sms:${esc(live.passengerPhone)}">Text</a></dd>` : ''}
                <dt>Vehicle</dt><dd>${esc(live.vehicle ? `${live.vehicle.name} · ${live.vehicle.plate}` : live.vehicleType)}</dd>
                <dt>Service</dt><dd>${esc(live.serviceLabel)}${live.service === 'hourly' ? `, ${live.hours} h` : ''}</dd>
                ${extrasList(live).length ? `<dt>Requests</dt><dd>${esc(extrasList(live).join(' · '))}</dd>` : ''}
                ${live.notes ? `<dt>Notes</dt><dd>${esc(live.notes)}</dd>` : ''}
                ${live.farmIn ? `<dt>Fare</dt><dd>Billed to ${esc(live.farmIn.fromName)}. Don't collect payment.</dd>` : live.pay ? `<dt>Fare</dt><dd><span class="num">${money(live.price.total)}</span> · paid by card. Don't take payment.</dd>` : `<dt>Fare</dt><dd><span class="num">${money(live.price.total)}</span> · the office handles payment. Don't take payment.</dd>`}</dl>
              ${live.chatOpen && (live.canCall || live.passengerPhone) ? `<div class="grid2 drv-talk"><button class="btn" type="button" data-act="callpax" data-id="${live.id}">Call passenger</button><button class="btn" type="button" data-act="chat" data-id="${live.id}">Message passenger${live.chatNew ? ` <span class="badge">${live.chatNew} new</span>` : ''}</button></div>` : ''}
              ${specialBox(live, 'card')}
              <button class="btn primary drv-next" type="button" data-act="advance" data-st="${live.status}" data-id="${live.id}">${esc(NEXT_LABEL[live.status])}</button>
              <div class="grid2 drv-btns"><a class="btn" href="${esc(mapsLink(live.status === 'on_board' && live.dropoff ? live.dropoff : live.pickup))}" target="_blank" rel="noopener">Navigate to ${live.status === 'on_board' && live.dropoff ? 'drop-off' : 'pickup'}</a>
              ${['accepted', 'en_route', 'arrived'].includes(live.status) ? `<button class="btn" type="button" data-act="sign" data-id="${live.id}">Show name sign</button>` : `<button class="btn" type="button" data-act="incident" data-id="${live.id}">Report an incident</button>`}</div>
              ${live.status === 'arrived' && live.wait ? `<div class="waittimer" data-from="${esc(live.wait.from)}" data-ends="${esc(live.wait.endsAt)}" data-ask="${live.noShowAsk ? 1 : ''}" data-no="${live.noShowNo ? esc(live.noShowNo.note || 'yes') : ''}">
                <div class="stack" style="gap:2px"><span class="label">Waiting time${live.wait.airport ? ' (airport)' : ''}</span><b class="wt-clock num">--:--</b><span class="small wt-note"></span></div>
                <button class="btn danger" type="button" data-act="noshow" data-id="${live.id}" disabled>Passenger didn't show</button></div>` : ''}
              ${['arrived', 'on_board'].includes(live.status) ? `<form class="grid2" id="drv-extras" data-id="${live.id}">
                <label class="field"><span>${live.priceLocked ? 'Wait time to report (min)' : 'Wait time (min)'}</span><input id="ex-wait" name="waitMin" type="number" min="0" value="${live.priceLocked ? (live.driverReport ? live.driverReport.waitMin : 0) : live.waitMin || 0}"></label>
                <button class="btn" type="submit" style="grid-column:1/-1">${live.priceLocked ? 'Send to office' : 'Save extras'}</button></form>` : ''}
              ${['accepted', 'en_route', 'arrived'].includes(live.status) ? `<button class="linkbtn small drv-inc" type="button" data-act="incident" data-id="${live.id}">Report an incident</button>` : ''}
            </div></div>` : ''}
          ${live || waiting.length ? '' : `<div class="panel muted" ${H('current')}>No trips right now. New assignments show up here.</div>`}
          ${vehicles.length ? `<label class="field" ${H('current')}><span>My vehicle</span><select id="drv-veh"><option value="">No usual vehicle</option>${vehicles.map((x) => `<option value="${esc(x.id)}" ${me.vehicleId === x.id ? 'selected' : ''}>${esc(x.name)}${x.plate ? ' · ' + esc(x.plate) : ''} (${esc(x.type)})</option>`).join('')}</select><span class="hint">The car you usually drive. New trips use it when the type fits.</span></label>` : ''}
          <div class="row" ${H('current')}><button class="btn" type="button" data-act="calendar">My calendar</button>${me.photo ? `<button class="btn" type="button" data-act="photo">My photo</button>` : ''}</div>
          ${upcoming.length ? '' : `<div class="panel muted" ${H('upcoming')}>No upcoming trips.</div>`}
          ${upcoming.length ? `<div class="stack" ${H('upcoming')}><span class="label">Coming up</span>${upcoming.map((t) => `<div class="trip click" role="button" tabindex="0" data-open="${t.id}" title="Tap for details"><div class="spread"><b>${esc(fmtDT(t.pickupAt))}</b><span class="mono small faint">${esc(t.ref)} ›</span></div>${routeHtml(t, true)}${flightLine(t)}<p class="small muted" style="margin:4px 0 0">${esc(t.passengerName || '')} · ${t.passengers} pax · ${esc(t.vehicle ? t.vehicle.name : t.vehicleType)} · <span class="linkbtn">Details</span></p>${t.special && t.special.pending ? '<p class="small sptag">Special requests to confirm. Tap to open.</p>' : ''}</div>`).join('')}</div>` : ''}
          <div class="stack" ${H('completed')}><span class="label">This week</span>
            <div class="tiles three">
              <div class="tile"><span class="label">Pay so far</span><b>${money(week.total)}</b><span class="small faint">${week.trips} trips · ${money(week.tips)} tips</span></div>
              <div class="tile"><span class="label">Rating</span><b>${stats.rating == null ? '—' : stats.rating.toFixed(1)}</b><span class="small faint">${stats.ratings} ratings</span></div>
              <div class="tile"><span class="label">On time</span><b>${stats.onTime == null ? '—' : stats.onTime + '%'}</b><span class="small faint">Last 30 days</span></div>
            </div>
            <p class="small faint">Pay is ${me.payType === 'hourly' ? `${money(me.payRate)} per hour` : me.payType === 'perTrip' ? `${money(me.payRate)} per trip` : `${me.payRate}% of the fare`}, plus all tips and tolls back.</p>
          </div>
          ${missed.length ? `<div class="stack" ${H('completed')}><span class="label">Earlier trips not marked completed (${missed.length})</span>${missed.map((t) => `<div class="trip click" role="button" tabindex="0" data-open="${t.id}" title="Tap for details"><div class="spread"><b>${esc(fmtDT(t.pickupAt))}</b><span class="mono small faint">${esc(t.ref)} ›</span></div>${routeHtml(t)}</div>`).join('')}<p class="small faint" style="margin:0">If you drove one of these, tell the office so they can close it.</p></div>` : ''}
          ${done.length ? '' : `<div class="panel muted" ${H('completed')}>No completed trips this month yet.</div>`}
          ${done.length ? `<div class="stack" ${H('completed')}><div class="spread"><span class="label">${allPast ? `Completed this month (${past.length})` : 'Recently completed this month'}</span>${past.length > 5 ? `<button class="btn sm" type="button" data-act="allpast">${allPast ? 'Show fewer' : `Show all ${past.length} trips of this month`}</button>` : ''}</div><div class="tablewrap"><table><tbody>${done.map((t) => `<tr><td class="mono small">${esc(fmtDT(t.pickupAt))}</td><td>${esc(t.passengerName)}${t.rating ? `<br><span class="stars small" title="${t.rating.stars} stars">${stars(t.rating.stars)}</span>` : ''}</td><td class="r num">${money(t.price.total)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
          ${live ? '' : `<div class="row" ${H('current')}><button class="btn sm" type="button" data-act="incident" data-id="">Report an incident</button></div>`}
        </div>`;
      shareLocation(live && ['en_route', 'arrived', 'on_board'].includes(live.status) ? live.id : null);
      const dv = $('#drv-veh', v); if (dv) dv.onchange = async (e) => { try { await api('driver.setVehicle', { vehicleId: e.target.value }); toast('Vehicle saved.'); last = ''; refresh(); } catch (err) { toast(err.message, true); last = ''; refresh(); } };
      $('#drv-avail', v).onchange = async (e) => { try { await api('driver.availability', { available: e.target.checked }); last = ''; refresh(); } catch (err) { toast(err.message, true); } };
      wirePhoto(v, 'drv-photo', savePhoto);
      $$('[data-open]', v).forEach((el) => { const go = () => driverTripModal(trips.find((x) => x.id === el.dataset.open)); el.onclick = (e) => { if (e.target.closest('a')) return; go(); }; el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
      waitTimer($('.waittimer', v));
      $$('[data-act]', v).forEach((b) => { b.onclick = () => b.dataset.act === 'openfull' ? (opened.add(b.dataset.id), last = '', refresh(true))
        : b.dataset.act === 'tab' ? (drvTab = b.dataset.tab, last = '', refresh(true))
        : b.dataset.act === 'allpast' ? (allPast = !allPast, last = '', refresh(true))
        : b.dataset.act === 'advance' && b.dataset.st === 'accepted' && !b.dataset.sure ? confirmStart(b)
        : b.dataset.act === 'callpax' ? (() => { const t = trips.find((x) => x.id === b.dataset.id); appCall(b, 'driver.call', { id: t.id }, t.passengerPhone); })()
        : b.dataset.act === 'chat' ? (() => { const t = trips.find((x) => x.id === b.dataset.id); const nm = (t.passengerName || 'passenger').split(' ')[0]; chatModal(`Message ${nm}`, { me: 'driver', other: nm, call: (body) => api('driver.chat', { id: t.id, body }) }); const mm = modalEl; if (mm) { const prev = mm._onClose; mm._onClose = () => { if (prev) prev(); last = ''; refresh(); }; } })()
        : b.dataset.act === 'calendar' ? driverCalendar() : b.dataset.act === 'photo' ? myPhoto(me) : b.dataset.act === 'sign' ? nameSign(trips.find((x) => x.id === b.dataset.id)) : b.dataset.act === 'incident' ? incidentModal({ trip: (() => { const t = trips.find((x) => x.id === b.dataset.id); return t ? { id: t.id, ref: t.ref, pickupAt: t.pickupAt, passengerName: t.passengerName } : null; })() }, { done: () => {} }) : b.dataset.act === 'noshow' ? noShowModal(trips.find((x) => x.id === b.dataset.id), 'driver.noShow', () => { last = ''; refresh(); }) : busy(b, async () => {
        const id = b.dataset.id;
        try {
          if (b.dataset.act === 'accept') {
            const ck = $(`[data-spck="${id}"]`, v);
            if (ck && !ck.checked) { ck.closest('.spbox').scrollIntoView({ block: 'center', behavior: 'smooth' }); throw new Error('Tick the box to confirm the special requests, then tap Accept.'); }
            await api('driver.respond', { id, accept: true, ackSpecial: !!ck }); toast('Trip accepted. The passenger has been told.');
          }
          if (b.dataset.act === 'ackspecial') { await api('driver.ackSpecial', { id }); toast('Special requests confirmed. The office can see it.'); }
          if (b.dataset.act === 'decline') { await api('driver.respond', { id, accept: false }); toast('Declined. Dispatch will reassign it.'); }
          if (b.dataset.act === 'advance') { const t = await api('driver.advance', { id, ackSpecial: b.dataset.sp === '1' }); toast(t.statusLabel + '.'); }
          if (b.dataset.act === 'wake') { await api('driver.wakeOk', { id }); toast('Thanks. Have a safe drive.'); }
          last = ''; refresh();
        } catch (err) { toast(err.message, true); }
      }); });
      const ex = $('#drv-extras', v);
      if (ex) ex.onsubmit = async (e) => { e.preventDefault(); try { const r = await api('driver.extras', { id: ex.dataset.id, ...formData(ex) }); toast(r.priceLocked ? 'Sent to the office.' : 'Extras saved and fare updated.'); last = ''; refresh(); } catch (err) { toast(err.message, true); } };
    }
    current = { poll: true, refresh };
    v.innerHTML = '<p class="faint">Loading…</p>';
    refresh();
  }
  // A clear mark on every by-the-hour ride, so the office and the driver can get ready (Dawit 2026-12-13).
  const hourlyTag = (t) => (t && t.service === 'hourly' ? `<span class="hrtag">By the hour · ${esc(t.hours)} h</span>` : '');
  // A clear mark on every ride longer than 50 miles, so the office and the driver can get ready (Dawit 2026-12-14).
  const LONG_MILES = 50;
  const longTag = (t) => { const mi = Number(t && t.price && t.price.miles) || 0; return mi > LONG_MILES ? `<span class="hrtag longtag">Long trip · ${Math.round(mi)} mi</span>` : ''; };
  // A clear mark on every ride booked for a billing account (Lifts To, a hotel, a school), so the office and the driver see whose pickup it is (Dawit 2027-01-02).
  const acctTag = (t) => (t && t.account && t.account.name ? `<span class="hrtag accttag">${esc(t.account.name)} pickup</span>` : '');
  const tripTags = (t) => [acctTag(t), hourlyTag(t), longTag(t)].filter(Boolean).join(' ');
  function routeHtml(t, nav) {
    // nav: the driver's screens. Each address opens in the maps app with one tap.
    const A = (x) => nav ? `<a class="addr" href="${esc(mapsShow(x))}" target="_blank" rel="noopener" title="Open in Maps">${esc(x)}<span class="addr-go">Map</span></a>` : esc(x);
    const stops = (t.stopList || []).map((x, i) => `<span class="bar"></span><span></span><i class="mid"></i><div class="small">Stop: ${A(x)}${t.stopWaits && t.stopWaits[i] != null ? ` <span class="muted">· wait ${t.stopWaits[i]} min</span>` : ''}</div>`).join('');
    return `${tripTags(t) ? `<div>${tripTags(t)}</div>` : ''}<div class="route"><i></i><div>${A(t.pickup)}</div>${stops}${t.dropoff ? `<span class="bar"></span><span></span><i class="end"></i><div>${A(t.dropoff)}</div>` : ''}</div>`;
  }
  // Suitcases, extras and ride preferences in one line, for every screen.
  function extrasList(t) {
    const p = t.prefs || {};
    return [
      t.bags ? `${t.bags} checked bag${t.bags > 1 ? 's' : ''}` : '',
      t.carryOns ? `${t.carryOns} carry-on${t.carryOns > 1 ? 's' : ''}` : '',
      t.childSeats ? `${t.childSeats} car seat${t.childSeats > 1 ? 's' : ''} (infant to 5)` : '',
      t.boosterSeats ? `${t.boosterSeats} booster seat${t.boosterSeats > 1 ? 's' : ''} (6 to 8)` : '',
      t.meetGreet ? `Meet & greet, sign “${t.signName || t.passengerName || 'passenger'}”` : '',
      !(t.stopList && t.stopList.length) && t.stops ? `${t.stops} extra stop${t.stops > 1 ? 's' : ''}` : '',
      p.temp ? `${C.TEMPS[p.temp]} cabin` : '', p.music ? C.MUSIC[p.music] : '', p.quiet ? 'Quiet ride' : '',
    ].filter(Boolean);
  }
  // Most common strong color in a logo image (skips white, black, grey and
  // see-through pixels); '' when none is found.
  function logoAccent(img) {
    try {
      const n = 48, cv = document.createElement('canvas'); cv.width = n; cv.height = n;
      const g = cv.getContext('2d'); g.drawImage(img, 0, 0, n, n);
      const d = g.getImageData(0, 0, n, n).data, bins = {};
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], gr = d[i + 1], b = d[i + 2], a = d[i + 3];
        const mx = Math.max(r, gr, b), mn = Math.min(r, gr, b);
        if (a < 200 || mx < 60 || mx - mn < 70) continue;
        const k = (r >> 5) + ',' + (gr >> 5) + ',' + (b >> 5);
        const e = bins[k] || (bins[k] = { n: 0, r: 0, g: 0, b: 0 }); e.n++; e.r += r; e.g += gr; e.b += b;
      }
      const top = Object.values(bins).sort((x, y) => y.n - x.n)[0];
      return top && top.n > 8 ? `rgb(${Math.round(top.r / top.n)},${Math.round(top.g / top.n)},${Math.round(top.b / top.n)})` : '';
    } catch (e) { return ''; }
  }
  // Full-screen greeting sign the chauffeur holds up at arrivals. "Rotate"
  // turns it sideways (wide sign on an upright phone) and back; the name is
  // sized to fill the sign. The choice is remembered on this phone.
  function nameSign(t) {
    if (!t) return;
    const el = document.createElement('div');
    el.className = 'namesign'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Name sign');
    const co = session.company || {};
    const src = co.logo || co.banner || '';
    const brand = src ? `<img class="ns-banner" src="${esc(src)}" alt="${esc(co.name)}">` : `<div class="ns-co">${esc(co.name || '')}</div>`;
    el.innerHTML = `<div class="ns-card"><div class="ns-head">${brand}<div class="ns-rule"></div></div><div class="ns-name">${esc(t.signName || t.passengerName || 'Welcome')}</div></div>
      <div class="ns-bar"><button type="button" class="ns-btn" data-ns="rotate">&#8635; Rotate</button><button type="button" class="ns-btn" data-ns="close">Close</button></div>`;
    el.style.setProperty('--ns-accent', co.color || '#111');
    let side = false; try { side = localStorage.getItem('nsSide') === '1'; } catch (e) {}
    const card = $('.ns-card', el), name = $('.ns-name', el);
    const fit = () => {
      const w = window.innerWidth, h = window.innerHeight - 80; // room for the buttons
      el.classList.toggle('ns-side', side);
      card.style.width = (side ? h : w) + 'px'; card.style.height = (side ? w : h) + 'px';
      const maxW = (side ? h : w) - 48, maxH = (side ? w : h) * 0.55;
      let lo = 20, hi = 400;
      while (hi - lo > 2) { const mid = (lo + hi) >> 1; name.style.fontSize = mid + 'px'; if (name.scrollWidth <= maxW && name.offsetHeight <= maxH) lo = mid; else hi = mid; }
      name.style.fontSize = lo + 'px';
    };
    const close = () => { window.removeEventListener('resize', fit); el.remove(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
    el.onclick = (e) => {
      const b = e.target.closest('[data-ns]'); if (!b) return;
      if (b.dataset.ns === 'close') return close();
      side = !side; try { localStorage.setItem('nsSide', side ? '1' : '0'); } catch (e2) {}
      fit();
    };
    window.addEventListener('resize', fit);
    document.body.appendChild(el);
    fit();
    const img = $('.ns-banner', el);
    // Accent color taken from the logo itself (its strongest color), so the sign matches the brand.
    const tint = () => { const c = logoAccent(img); if (c) el.style.setProperty('--ns-accent', c); fit(); };
    if (img) { if (img.complete) tint(); else img.onload = tint; }
    if (el.requestFullscreen) el.requestFullscreen().then(fit).catch(() => {});
  }
  // After booking: keep the new card on the session, or send the customer to
  // Stripe to save one when the ride still needs it.
  // Google Ads: load the company's tag on its booking page (keeps the ad click
  // id) and count each booking as a conversion with its fare.
  const adsTagOf = (co) => (!DEMO && co && /^AW-\d+\/[\w-]+$/.test(co.adsTag || '') ? co.adsTag : '');
  const adsLoaded = new Set();
  function gtagLoad(aw) {
    window.dataLayer = window.dataLayer || [];
    if (!window.gtag) window.gtag = function () { window.dataLayer.push(arguments); };
    if (adsLoaded.has(aw)) return;
    if (!adsLoaded.size) {
      const sc = document.createElement('script'); sc.async = true; sc.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(aw); document.head.appendChild(sc);
      window.gtag('js', new Date());
    }
    adsLoaded.add(aw);
    window.gtag('config', aw);
  }
  const gaTagOf = (co) => (!DEMO && co && /^G-[A-Z0-9]+$/.test(co.gaTag || '') ? co.gaTag : '');
  function adsLoad(co) {
    const tag = adsTagOf(co), ga = gaTagOf(co);
    if (tag) gtagLoad(tag.split('/')[0]);
    if (ga) gtagLoad(ga);
    return !!(tag || ga);
  }
  // LimoRelay's own Google Ads (the owner sets the ID under Sales). The tag
  // runs on the LimoRelay home page; a company sign-up counts as a conversion.
  let platAds = null;
  const platAdsOk = (a) => !DEMO && a && /^AW-\d+$/.test(a.tagId || '') && /^[\w-]+$/.test(a.label || '');
  function platAdsLoad(a) { if (a) platAds = a; if (!platAdsOk(platAds)) return false; gtagLoad(platAds.tagId); return true; }
  function platAdsSignup(id) {
    if (!platAdsLoad()) return Promise.resolve();
    return new Promise((done) => {
      const end = setTimeout(done, 1200);
      window.gtag('event', 'conversion', { send_to: `${platAds.tagId}/${platAds.label}`, value: 1.0, currency: 'USD', ...(id ? { transaction_id: String(id) } : {}), event_callback: () => { clearTimeout(end); done(); } });
    });
  }
  // The ad click id and utm_ words from the page a visitor lands on, kept
  // 90 days so a sign-up later still shows where they came from.
  const AD_KEY = 'lr_ad';
  function adCapture() {
    let qs; try { qs = new URLSearchParams(location.search); } catch (e) { return false; }
    const ad = {};
    for (const [k, n] of [['gclid', 'gclid'], ['gbraid', 'gbraid'], ['wbraid', 'wbraid'], ['utm_source', 'source'], ['utm_medium', 'medium'], ['utm_campaign', 'campaign'], ['utm_term', 'term'], ['utm_content', 'content']]) { const x = qs.get(k); if (x) ad[n] = x.slice(0, 200); }
    if (!Object.keys(ad).length) return false;
    ad.landing = (location.pathname + location.hash).slice(0, 200); ad.at = new Date().toISOString();
    try { localStorage.setItem(AD_KEY, JSON.stringify(ad)); } catch (e) { /* storage blocked */ }
    return true;
  }
  function adStored() {
    try { const ad = JSON.parse(localStorage.getItem(AD_KEY) || 'null'); if (ad && Date.now() - new Date(ad.at).getTime() < 90 * 864e5) return ad; } catch (e) { /* none */ }
    return null;
  }
  function adsBooked(t, co) {
    if (!t || !adsLoad(co)) return Promise.resolve();
    const all = [t, t.returnTrip, ...(t.moreTrips || [])].filter(Boolean);
    const value = Math.round(all.reduce((n, x) => n + Number((x.price && x.price.total) || 0), 0) * 100) / 100;
    // Google Analytics: the same booking as a purchase. Only the fare and the
    // booking number are sent, never the customer's details.
    const ga = gaTagOf(co), ref = String(t.ref || t.id || '');
    if (ga) window.gtag('event', 'purchase', { send_to: ga, value, currency: 'USD', transaction_id: ref, items: all.map((x) => ({ item_id: String(x.vehicleType || 'ride'), item_name: String(x.vehicleType || 'Ride'), price: Number((x.price && x.price.total) || 0), quantity: 1 })), transport_type: 'beacon' });
    if (!adsTagOf(co)) return new Promise((done) => setTimeout(done, 400));
    return new Promise((done) => {
      const end = setTimeout(done, 1200); // never hold the customer up for long
      window.gtag('event', 'conversion', { send_to: adsTagOf(co), value, currency: 'USD', transaction_id: String(t.ref || t.id || ''), transport_type: 'beacon', event_callback: () => { clearTimeout(end); done(); } });
    });
  }
  async function afterBook(t, b) {
    if (session && session.user && session.user.role === 'customer' && !session.user.agent && session.company) {
      let co = session.company;
      if (!('adsTag' in co)) { try { co = (await api('public.company', { slug: co.slug })).company || co; } catch (e) { /* keep going */ } }
      await adsBooked(t, co);
    }
    if (t.card && b && b.card && session && session.user) setSession({ ...session, user: { ...session.user, card: t.card } });
    if (t.pay && t.pay.needsCard && session.company && session.company.payMode === 'stripe') {
      toast(`${bookedMsg(t)} Next, save your card.`);
      const r = await payApi('checkout', { kind: 'card', token: t.cardToken });
      await payGo(r.url);
    }
  }
  const bookedMsg = (t) => (t.returnTrip ? `Booked ${t.ref} and the return ${t.returnTrip.ref}.` : `Booked. Reference ${t.ref}.`) + ((t.moreTrips || []).length ? ` Also booked: ${t.moreTrips.map((x) => x.ref).join(', ')}.` : '') + (t.landingTrip ? ` Your ride when you land is ${t.landingTrip.ref}.` : '') + (t.repeats ? ` It repeats ${t.repeats} more time${t.repeats === 1 ? '' : 's'}.` : '');

  // ---- Dispatch -------------------------------------------------------------
  const todayStr = () => toLocalInput(new Date()).slice(0, 10);
  function docState(d) {
    if (!d) return { cls: 'off', label: 'Not set', days: null };
    const days = Math.floor((new Date(d + 'T12:00:00').getTime() - Date.now()) / 86400000);
    if (days < 0) return { cls: 's-cancelled', label: 'Expired', days };
    if (days <= 30) return { cls: 's-assigned', label: `${days} day${days === 1 ? '' : 's'} left`, days };
    return { cls: 's-on_board', label: new Date(d + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }), days };
  }
  const docPill = (label, d) => { const s = docState(d); return `<span class="pill ${s.cls}" title="${esc(label)}">${esc(label)}: ${esc(s.label)}</span>`; };
  const pct = (n) => n == null ? '—' : n + '%';

  let inboxTimer = null;
  // Saves a file to the viewer's computer (also used by the owner's Company list).
  async function saveFile(name, text, type) {
    // Inside the hosted demo the page can't download directly; ask the viewer through the host.
    const dl = window.claude && window.claude.use ? await window.claude.use('downloads').catch(() => null) : null;
    if (dl) {
      try { await dl.save({ filename: name, data: text }); return true; } catch (e) { if (e && e.code === 'declined') return false; }
    }
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  }
  // Spreadsheet readers, shared by the trip import and the owner's Sales import.
  function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',' || ch === '\t') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
      else cell += ch;
    }
    row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
    return rows;
  }
  // Excel .xlsx without a library: it's a zip of XML files. Reads the first
  // sheet; date and time cells (Excel day numbers) become 2026-10-25 / 14:30.
  async function readXlsx(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder();
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("This doesn't look like an Excel .xlsx file. Save it as .xlsx or CSV and try again.");
    const files = {};
    let p = dv.getUint32(eocd + 16, true);
    for (let n = dv.getUint16(eocd + 10, true); n > 0; n--) {
      const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      files[dec.decode(u8.subarray(p + 46, p + 46 + nl))] = { method, size, off };
      p += 46 + nl + xl + cl;
    }
    const read = async (name) => {
      const f = files[name]; if (!f) return '';
      const start = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true);
      const data = u8.subarray(start, start + f.size);
      if (f.method === 0) return dec.decode(data);
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser can\'t open .xlsx files. Save the sheet as CSV and try again.');
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
    const shared = [...xml(await read('xl/sharedStrings.xml') || '<sst/>').getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join(''));
    const sheetName = files['xl/worksheets/sheet1.xml'] ? 'xl/worksheets/sheet1.xml' : Object.keys(files).filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort()[0];
    if (!sheetName) throw new Error('No sheet found in this Excel file.');
    const doc = xml(await read(sheetName));
    const grid = [];
    for (const row of doc.getElementsByTagName('row')) {
      const out = [];
      for (const c of row.getElementsByTagName('c')) {
        const ref = c.getAttribute('r') || '', letters = (ref.match(/^[A-Z]+/) || [''])[0];
        const col = letters ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : out.length;
        const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
        let val = t === 's' ? shared[+(v && v.textContent)] || '' : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map((x) => x.textContent).join('') : v ? v.textContent : '';
        out[col] = { val, num: !t || t === 'n' ? Number(val) : NaN };
      }
      grid.push(out);
    }
    return grid;
  }
  const STAFF_ROLES = ['admin', 'dispatcher'];
  function viewDispatch() {
    const isAdmin = session.user.role === 'admin';
    // What this office login may do (admins: everything). The server checks too.
    const P = isAdmin ? new Proxy({}, { get: () => true }) : (session.user.perms || {});
    const tabs = [
      { key: 'board', label: 'Board' }, { key: 'inbox', label: 'Inbox' }, { key: 'phone', label: 'Phone agent' }, { key: 'trips', label: 'Trips' }, { key: 'calendar', label: 'Calendar' }, { key: 'quotes', label: 'Quotes' }, { key: 'leads', label: 'Leads' }, { key: 'flights', label: 'Flights' },
      { key: 'drivers', label: 'Drivers' }, { key: 'fleet', label: 'Fleet' }, { key: 'incidents', label: 'Incidents' }, { key: 'customers', label: 'Customers' }, ...(P.customers ? [{ key: 'invoices', label: 'Invoices' }] : []), ...(P.reports ? [{ key: 'reports', label: 'Reports' }, { key: 'money', label: 'Money' }] : []),
      { key: 'network', label: 'Network' }, { key: 'pricing', label: 'Pricing' }, { key: 'messages', label: 'Texts & emails' }, ...(isAdmin ? [{ key: 'marketing', label: 'Marketing' }] : []),
      { key: 'settings', label: 'Rates & brand' }, ...(isAdmin ? [{ key: 'team', label: 'Team' }] : []),
    ];
    const tabKey = 'livery-dispatch-tab-' + session.user.id;
    let tab = store.get(tabKey) || 'board';
    if (!tabs.some((t) => t.key === tab)) tab = 'board';
    let day = new Date(); day.setHours(0, 0, 0, 0);
    let inboxOpen = null; // the open conversation: { key } or { tripId }
    clearInterval(inboxTimer);
    inboxTimer = setInterval(() => { if (!document.hidden && session && session.user && STAFF_ROLES.includes(session.user.role) && $('[data-tab="inbox"]', app) && tab !== 'inbox') inboxBadge(); }, 20000);
    const go2 = (t) => { tab = t; store.set(tabKey, t); draw(); };
    const draw = () => {
      const v = shell({ tabs, active: tab, onTab: go2, wide: tab === 'board', search: openSearch });
      if (tab !== 'inbox') inboxBadge();
      ({ board: drawBoard, inbox: drawInbox, phone: drawPhone, trips: drawTrips, calendar: drawCalendar, quotes: drawQuotes, leads: drawLeads, flights: drawFlights, drivers: drawDrivers, fleet: drawFleet, incidents: drawIncidents, customers: drawCustomers, invoices: drawInvoices, reports: drawReports, money: drawMoney, network: drawNetwork, pricing: drawPricing, messages: drawMessages, marketing: drawMarketing, settings: drawSettings, team: drawTeam })[tab](v);
    };
    // Quick search --------------------------------------------------------------
    // One box for trips (ref, passenger, phone, address, flight), customers,
    // drivers, cars, company accounts and the pages and settings of this app.
    let pendingCust = null, pendingMk = null;
    function jumpTo(t, find) {
      closeModal(); go2(t);
      if (!find) return;
      const until = Date.now() + 5000;
      (function look() {
        const el = $$('#view h1, #view h2, #view h3, #view .field > span, #view .switch > span').find((x) => x.textContent.trim().toLowerCase() === find.toLowerCase());
        if (!el) { if (Date.now() < until) setTimeout(look, 120); return; }
        const box = el.closest('.panel, .field') || el;
        box.scrollIntoView({ block: 'center', behavior: 'smooth' });
        box.classList.remove('qs-flash'); void box.offsetWidth; box.classList.add('qs-flash');
      })();
    }
    function searchPages() {
      const has = (k) => tabs.some((t) => t.key === k);
      const out = tabs.map((t) => ({ label: t.label, where: 'Page', kw: { board: 'dispatch today live map', inbox: 'texts replies sms', phone: 'calls voice ai assistant answering', trips: 'bookings rides', calendar: 'week month', quotes: 'events estimates', flights: 'airport arrivals landing', fleet: 'vehicles cars', incidents: 'damage complaints', reports: 'sales revenue', network: 'partners farm out affiliates', pricing: 'surge night weekend holiday', messages: 'templates sms email', settings: 'rates brand settings', team: 'staff dispatchers users access' }[t.key] || '', go: () => jumpTo(t.key) }));
      const sub = (tabKey, label, kw, set) => { if (has(tabKey)) out.push({ label, where: (tabs.find((t) => t.key === tabKey) || {}).label, kw, go: () => { set(); jumpTo(tabKey); } }); };
      sub('drivers', 'Auto-dispatch', 'wake-up calls auto assign on the way', () => { driverSub = 'auto'; });
      if (P.pay) sub('drivers', 'Driver pay', 'payroll payouts', () => { driverSub = 'pay'; });
      sub('customers', 'Travel agents', 'commission bookers', () => { custSub = 'agents'; });
      sub('customers', 'Company accounts', 'business corporate net 30', () => { custSub = 'accounts'; });
      if (P.customers) sub('invoices', 'Invoices', 'billing monthly paid unpaid', () => {});
      for (const [k, l, kw] of [['board', 'Trip board', 'post city'], ['partners', 'Find operators', 'directory map companies'], ['messages', 'Network messages', 'partner chat'], ['balances', 'Network balances', 'owe settle'], ['auto', 'Auto farm-out', 'partners automatic'], ['settings', 'Network settings', 'cities airports coverage']]) sub('network', l, kw, () => { netState.sub = k; });
      const sec = (tabKey, label, kw) => { if (has(tabKey)) out.push({ label, where: (tabs.find((t) => t.key === tabKey) || {}).label, kw, go: () => jumpTo(tabKey, label) }); };
      for (const [l, kw] of [['Brand', 'color name'], ['Logo', 'upload picture'], ['Your booking page', 'link website book'], ['Rates', 'base fare per mile hourly'], ['Rates by vehicle', 'base fare per mile hourly minimum'], ['Cancellation, waiting and no-shows', 'cancel fee wait time'], ['Booking terms', 'policy terms'], ['How customers pay', 'cash card office payment'], ['Card payments', 'stripe card']]) sec('settings', l, kw);
      for (const [l, kw] of [['Automatic adjustments', 'night weekend surge'], ['Busy dates', 'holiday events'], ['Add-ons', 'extras car seat'], ['Promo codes', 'discount coupon']]) sec('pricing', l, kw);
      sec('messages', 'Messages to passengers', 'confirmation reminder templates');
      if (isAdmin) sec('team', 'Master login', 'payment pin');
      return out;
    }
    function openSearch(mode) {
      const bookMode = mode === 'book';
      const m = openModal({ title: bookMode ? 'Book a ride for a customer' : 'Search', body: `<div class="qs"><input class="input" id="qs-in" type="search" autocomplete="off" placeholder="${bookMode ? 'Customer name, phone or email' : 'Trip number, name, phone, address, car or page'}" aria-label="Search">
        <div class="qs-res" id="qs-res" role="listbox"><p class="small faint">Type a trip number, passenger, phone number, driver, car or page name.</p></div></div>` });
      m.classList.add('qs-overlay');
      const inp = $('#qs-in', m), res = $('#qs-res', m);
      const pages = searchPages();
      let seq = 0, timer = null, items = [], act = 0;
      const group = (title, rows) => rows.length ? `<div class="qs-g"><div class="qs-gt">${title}</div>${rows.join('')}</div>` : '';
      const row = (i, main, sub2, tag) => `<button type="button" class="qs-item" role="option" data-i="${i}"><span class="qs-main">${main}</span>${tag || ''}${sub2 ? `<span class="qs-sub">${sub2}</span>` : ''}</button>`;
      function show(q, d) {
        if (bookMode && d) d = { trips: [], customers: d.customers, drivers: [], vehicles: [], accounts: [] };
        items = []; const add = (fn) => { items.push(fn); return items.length - 1; };
        const words = q.toLowerCase().split(/\s+/).filter(Boolean);
        const pg = words.length && !bookMode ? pages.filter((p) => { const h = `${p.label} ${p.where} ${p.kw}`.toLowerCase(); return words.every((w) => h.includes(w)); }).slice(0, 6) : [];
        const G = [
          group('Trips', (d ? d.trips : []).map((t) => row(add(() => { closeModal(); tripModal(t.id, () => current && current.refresh && current.refresh(true)); }), `<b>${esc(t.ref)}</b> · ${esc(t.passengerName || '')}`, `${esc(fmtDT(t.pickupAt))} · ${esc(t.pickup)}${t.dropoff ? ' → ' + esc(t.dropoff) : ''}`, `<span class="pill s-${esc(t.status)}">${esc(t.statusLabel)}</span>`))),
          group('Customers', (d ? d.customers : []).map((c) => row(add(() => { if (P.bookings) { closeModal(); newBookingModal(() => { current && current.refresh && current.refresh(true); }, c); } else { pendingCust = c.id; custSub = 'people'; jumpTo('customers'); } }), esc(c.name), [c.agent ? 'Travel agent' : '', c.phone, c.email].filter(Boolean).map(esc).join(' · '), P.bookings ? '<span class="pill paid">Book a ride</span>' : ''))),
          group('Drivers', (d ? d.drivers : []).map((x) => row(add(async () => { closeModal(); let veh = []; try { veh = await api('dispatch.vehicles'); } catch (e) { /* the modal still opens */ } driverModal(x.id, veh, () => tab === 'drivers' && draw()); }), esc(x.name), esc(x.phone)))),
          group('Cars', (d ? d.vehicles : []).map((x) => row(add(() => { closeModal(); vehicleModal(x.id, () => tab === 'fleet' && draw()); }), esc(x.name), [x.type, x.plate].filter(Boolean).map(esc).join(' · ')))),
          group('Company accounts', (d ? d.accounts : []).map((x) => row(add(() => { closeModal(); accountModal(x.id, () => tab === 'customers' && draw()); }), esc(x.name), ''))),
          group('Pages and settings', pg.map((p) => row(add(p.go), esc(p.label), p.where === 'Page' ? '' : esc(p.where)))),
        ];
        const html = G.join('');
        res.innerHTML = html || (q ? `<p class="small faint">${d ? `Nothing matches “${esc(q)}”.` : 'Searching…'}</p>` : res.innerHTML);
        act = 0; mark();
        $$('.qs-item', res).forEach((b) => { b.onclick = () => items[+b.dataset.i](); b.onmousemove = () => { if (act !== +b.dataset.i) { act = +b.dataset.i; mark(); } }; });
      }
      function mark() { $$('.qs-item', res).forEach((b) => b.setAttribute('aria-selected', String(+b.dataset.i === act))); const a = $(`.qs-item[data-i="${act}"]`, res); if (a) a.scrollIntoView({ block: 'nearest' }); }
      inp.oninput = () => {
        const q = inp.value.trim(); clearTimeout(timer);
        if (!q) { res.innerHTML = '<p class="small faint">Type a trip number, name, phone number, car or page name.</p>'; items = []; return; }
        show(q, null);
        const my = ++seq;
        timer = setTimeout(async () => { let d; try { d = await api('dispatch.search', { q }); } catch (e) { return; } if (my === seq) show(q, d); }, 160);
      };
      inp.onkeydown = (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { act = (act + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; mark(); } }
        else if (e.key === 'Enter') { e.preventDefault(); if (items[act]) items[act](); }
      };
      inp.focus();
    }
    // A ride from A to B that has no return yet (a caller asks to book the way back).
    const canReturn = (t) => t.service !== 'hourly' && !!t.dropoff && !t.returnOf && !(t.pair && t.pair.kind === 'return') && !t.farmIn && t.status !== 'cancelled';
    const warnToast = (r, okText) => {
      if (r.warnings && r.warnings.length) toast(`${okText} Check: ${r.warnings.join(' ')}`, true, 7000);
      else toast(okText);
    };

    // Inbox -------------------------------------------------------------------
    // Texts passengers and drivers send back, and the office's answers.
    async function drawInbox(v) {
      let last = '', lastTh = '', openSig = '';
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Inbox</h1><p class="muted" id="ib-sub">Replies to your texts land here. Answer them and the passenger gets a text from ${esc(session.company.name)}.</p></div></div>
        <div class="inbox${inboxOpen ? ' open' : ''}" id="ib"><div class="panel ib-list" id="ib-list"><p class="faint">Loading…</p></div><div class="panel ib-thread" id="ib-thread"><p class="faint ib-pick">Pick a conversation to read it and reply.</p></div></div>`;
      const ib = $('#ib', v);
      const who = (c) => esc(c.name || c.phone || 'Unknown number');
      async function refresh(silent) {
        let d;
        try { d = await api('dispatch.inbox'); } catch (e) { if (!silent) showErr($('#ib-list', v), e); return; }
        const sig = JSON.stringify(d);
        if (sig !== last) {
          last = sig;
          if (!d.live) $('#ib-sub', v).textContent = DEMO ? 'Replies to your texts land here. In this demo, two sample conversations show how it works.' : 'Replies to your texts land here once Twilio is connected and its incoming-text webhook is set.';
          $('#ib-list', v).innerHTML = d.conversations.length ? d.conversations.map((c) => `<button type="button" class="ib-conv${c.unread ? ' unread' : ''}" data-key="${esc(c.key)}" aria-current="${!!(inboxOpen && inboxOpen.key === c.key)}">
              <span class="spread"><b>${who(c)}</b><span class="small faint nowrap">${esc(fmtDT(c.last.at))}</span></span>
              <span class="small muted">${c.who ? esc(c.who) : ''}${c.trip ? `${c.who ? ' · ' : ''}${esc(c.trip.ref)}, ${esc(fmtDT(c.trip.pickupAt))}` : ''}</span>
              <span class="ib-last small">${c.last.dir === 'out' ? 'You: ' : ''}${esc(c.last.body)}</span>${c.unread ? `<span class="pill s-assigned count">${c.unread} new</span>` : ''}</button>`).join('')
            : '<p class="faint">No texts yet. When a passenger or driver answers one of your texts, it shows up here.</p>';
          $$('[data-key]', $('#ib-list', v)).forEach((b) => { b.onclick = () => { inboxOpen = { key: b.dataset.key }; lastTh = ''; openThread(); }; });
          inboxBadge(d.unread);
        }
        if (inboxOpen) await openThread(silent);
      }
      async function openThread(silent) {
        const box = $('#ib-thread', v);
        let th;
        try { th = await api('dispatch.inboxThread', inboxOpen); } catch (e) { if (!silent) showErr(box, e); return; }
        ib.classList.add('open');
        $$('[data-key]', $('#ib-list', v)).forEach((b) => b.setAttribute('aria-current', String(b.dataset.key === th.key)));
        const sig = JSON.stringify(th); if (sig === lastTh) return; lastTh = sig;
        const head = `${esc(th.key)}|${inboxOpen.tripId || ''}`;
        const blocked = !P.bookings ? "Your access level can't send texts. Ask your company admin." : th.optedOut ? 'They texted STOP, so texts to this number are off until they text START. Call or email them instead.' : th.noConsent ? "This passenger didn't agree to texts when they booked. Call or email them instead." : !th.phone ? 'This message came with no phone number, so there is no number to text. Use the email or details in the message.' : '';
        if (head !== openSig || !$('#ib-form', box)) {
          openSig = head;
          box.innerHTML = `<div class="ib-head"><button class="btn sm ib-back" type="button" id="ib-back" aria-label="All conversations">‹</button>
              <div class="grow"><b>${who(th)}</b>${th.who ? ` <span class="pill">${esc(th.who)}</span>` : ''}
              <div class="small muted">${th.phone ? `<a href="tel:${esc(th.phone)}">${esc(th.phone)}</a>` : ''}${th.trip ? ` · <button type="button" class="linkbtn" id="ib-trip">${esc(th.trip.ref)}, ${esc(fmtDT(th.trip.pickupAt))}</button>` : ''}</div></div>${th.phone ? '<button class="btn sm primary" type="button" id="ib-call">Call</button>' : ''}${P.bookings && !inboxOpen.tripId ? '<button class="btn sm danger" type="button" id="ib-del">Delete</button>' : ''}</div>
            <div class="ib-msgs" id="ib-msgs"></div>
            <form class="ib-form" id="ib-form" novalidate><textarea class="input" id="ib-text" rows="2" maxlength="560" placeholder="Type a reply…" aria-label="Reply" ${blocked ? 'disabled' : ''}></textarea><button class="btn primary" type="submit" ${blocked ? 'disabled' : ''}>Send</button></form>
            <p class="small faint" id="ib-note"></p>`;
          $('#ib-back', box).onclick = () => { inboxOpen = null; ib.classList.remove('open'); openSig = ''; lastTh = ''; box.innerHTML = '<p class="faint ib-pick">Pick a conversation to read it and reply.</p>'; last = ''; refresh(); };
          const ibc = $('#ib-call', box); if (ibc) ibc.onclick = () => officeCall(ibc, { phone: th.phone, name: th.name || '' }, th.name ? th.name.split(' ')[0] : th.phone);
          const tb = $('#ib-trip', box); if (tb) tb.onclick = () => tripModal(th.trip.id, () => { lastTh = ''; refresh(); });
          const del = $('#ib-del', box);
          if (del) del.onclick = () => {
            if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = 'Click again to delete'; setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = 'Delete'; } }, 4000); return; }
            busy(del, async () => {
              try {
                await api('dispatch.inboxDelete', { key: th.key });
                inboxOpen = null; ib.classList.remove('open'); openSig = ''; lastTh = ''; last = '';
                box.innerHTML = '<p class="faint ib-pick">Pick a conversation to read it and reply.</p>';
                toast('Conversation deleted.'); refresh();
              } catch (err) { toast(err.message, true); }
            });
          };
          const f = $('#ib-form', box), ta = $('#ib-text', box);
          ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } };
          f.onsubmit = (e) => {
            e.preventDefault();
            if (!ta.value.trim()) return ta.focus();
            busy($('button[type=submit]', f), async () => {
              try { await api('dispatch.inboxSend', { ...inboxOpen, body: ta.value }); ta.value = ''; last = ''; lastTh = ''; await refresh(); ta.focus(); } catch (err) { toast(err.message, true); }
            });
          };
        }
        $('#ib-note', box).textContent = blocked || `Sent as a text that starts with “${session.company.name}:”. Enter sends; Shift+Enter starts a new line.`;
        const msgs = $('#ib-msgs', box);
        msgs.innerHTML = th.items.length ? th.items.map((x) => `<div class="bub ${x.dir}${x.auto ? ' auto' : ''}"><div class="bt">${esc(x.body)}</div>
            <div class="bm">${x.auto ? 'Automatic text · ' : x.by ? `${esc(x.by)} · ` : ''}${esc(fmtDT(x.at))}${x.dir === 'out' && x.delivery ? deliveryTag(x) : ''}</div>
            ${x.stop ? `<div class="bstop small">They texted ${esc(x.body.trim().toUpperCase())}, which turns texts to this number off.${/cancel/i.test(x.body) ? ' If they meant to cancel the ride, call them.' : ''}</div>` : ''}</div>`).join('')
          : '<p class="faint">No texts with this number yet. Write the first one below.</p>';
        msgs.scrollTop = msgs.scrollHeight;
        inboxBadge();
      }
      current = { poll: true, refresh };
      refresh();
    }
    // The unread count on the Inbox tab.
    async function inboxBadge(n) {
      if (n == null) { try { n = (await api('dispatch.inboxCount')).unread; } catch (e) { return; } }
      for (const b of $$('[data-tab="inbox"], [data-go="inbox"]', app)) b.textContent = n ? `Inbox (${n})` : 'Inbox';
    }

    // Board ------------------------------------------------------------------
    // Setup guide for a company that just joined (admins only). Each step
    // ticks itself off from what the company has done.
    const SETUP_HINT = {
      cars: ['Name, type and seats of each car.', 'Add a car'],
      rates: ['Base fare, per mile and hourly for each car.', 'Set prices'],
      logo: ['Shown on your booking page, the booking confirmation and every email.', 'Add logo'],
      drivers: ['Each driver gets their own app login.', 'Add a driver'],
      payments: ['Connect Stripe, Square, Authorize.net or PayPal so passengers pay by card, or take cash to the office.', 'Set up payments'],
      booking: ['Book a ride yourself to see how it works.', 'New booking'],
      share: ['Put it on your website and Google profile.', 'Copy link'],
    };
    async function drawSetup(box, redraw) {
      if (!isAdmin || !box) return;
      let g;
      try { g = await api('dispatch.setup'); } catch (e) { return; }
      // Until the company has a driver there is nothing on the live map yet.
      const drv = g.steps.find((x) => x.key === 'drivers');
      const mapEl = $('#bd-map'); if (mapEl) mapEl.hidden = g.house || (g.show && !drv.done);
      if (!g.show) { box.innerHTML = ''; return; }
      const all = g.done === g.steps.length;
      const link = DEMO ? `#book.${session.company.slug}` : g.house ? 'https://booking.limorelay.com' : `${location.origin}/book/${session.company.slug}`;
      const sig = JSON.stringify(g); if (box.dataset.sig === sig) return; box.dataset.sig = sig;
      box.innerHTML = `<section class="panel setupguide"><div class="spread"><div class="stack" style="gap:2px"><h2>${all ? 'You’re all set' : 'Get set up'}</h2>
          <p class="small muted" style="margin:0">${all ? 'Your booking page is ready for customers.' : g.house ? `${g.done} of ${g.steps.length} done. Member companies drive the rides, so there are no cars or drivers to add.` : `${g.done} of ${g.steps.length} done. Each step ticks itself off.`}</p></div>
          <button class="linkbtn small" type="button" id="su-hide">Hide guide</button></div>
        <div class="su-bar" aria-hidden="true"><span style="width:${Math.round(g.done / g.steps.length * 100)}%"></span></div>
        <ol class="su-steps">${g.steps.map((x) => { const h = SETUP_HINT[x.key]; return `<li class="${x.done ? 'done' : ''}"><span class="su-tick" aria-hidden="true">${x.done ? '✓' : ''}</span>
          <div class="grow"><b>${esc(x.label)}</b>${x.done ? '<span class="sr">, done</span>' : ''}<span class="small muted">${x.key === 'share' ? `<span class="mono">${esc(link)}</span>` : esc(h[0])}</span></div>
          ${x.done && x.key !== 'share' ? '' : `<button class="btn sm${x.done ? '' : ' primary'}" type="button" data-su="${x.key}">${esc(h[1])}</button>`}</li>`; }).join('')}</ol></section>`;
      $('#su-hide', box).onclick = async () => { try { await api('dispatch.setupMark', { what: 'hide' }); box.innerHTML = ''; const me = $('#bd-map'); if (me) me.hidden = false; } catch (e) { toast(e.message, true); } };
      const again = () => { box.dataset.sig = ''; drawSetup(box, redraw); };
      $$('[data-su]', box).forEach((b) => { b.onclick = async () => {
        const k = b.dataset.su;
        if (k === 'cars') { tab = 'fleet'; store.set(tabKey, 'fleet'); draw(); vehicleModal(null, () => draw()); }
        else if (k === 'rates') jumpTo('settings', 'Rates by vehicle');
        else if (k === 'logo') jumpTo('settings', 'Logo');
        else if (k === 'drivers') { let veh = []; try { veh = await api('dispatch.vehicles'); } catch (e) { /* optional */ } driverModal(null, veh, again); }
        else if (k === 'payments') jumpTo('settings', 'How customers pay');
        else if (k === 'booking') newBookingModal(() => { again(); redraw && redraw(); });
        else if (k === 'share') {
          try { await navigator.clipboard.writeText(link); toast('Booking link copied.'); } catch (e) { toast(`Your booking link: ${link}`, false, 8000); }
          try { await api('dispatch.setupMark', { what: 'shared' }); } catch (e) { /* the copy still worked */ }
          again();
        }
      }; });
    }
    let mapTimer = null;
    function drawBoard(v0) {
      v0.innerHTML = '<div id="bd-setup"></div><div id="bd-map"></div><div id="bd-main"><p class="faint">Loading…</p></div>';
      drawSetup($('#bd-setup', v0), () => { last = ''; refresh(); });
      const v = $('#bd-main', v0);
      let last = '';
      const fmap = fleetMap($('#bd-map', v0), (id) => tripModal(id, () => { last = ''; refresh(); }));
      async function refresh(silent) {
        fmap.update();
        const to = new Date(day.getTime()); to.setDate(to.getDate() + 1);
        let b;
        try { b = await api('dispatch.board', { from: day.toISOString(), to: to.toISOString() }); } catch (e) { if (!silent) showErr(v, e); return; }
        const sig = JSON.stringify(b); if (sig === last) return; last = sig;
        const live = b.trips.filter((t) => t.status !== 'cancelled');
        const unassigned = live.filter((t) => t.status === 'confirmed' && !t.farmout);
        const withPartners = live.filter((t) => t.farmout);
        const inProgress = live.filter((t) => ['en_route', 'arrived', 'on_board'].includes(t.status));
        const booked = live.reduce((s, t) => s + t.price.total, 0);
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const isToday = today.getTime() === day.getTime();
        const serious = b.alerts.filter((a) => a.level !== 'info');
        const alertsOpen = store.get('livery-alerts-open') !== '0';
        v.innerHTML = `
          <div class="boardbar">
            <div class="row"><button class="btn sm" type="button" id="d-prev" aria-label="Previous day">‹</button>
              <input class="input" style="width:auto;min-height:34px;padding:4px 8px" type="date" id="d-day" value="${toLocalInput(day).slice(0, 10)}">
              <button class="btn sm" type="button" id="d-next" aria-label="Next day">›</button>
              ${isToday ? '' : '<button class="btn sm" type="button" id="d-today">Today</button>'}</div>
            <h2 style="margin-right:auto">${isToday ? 'Today' : esc(fmtDate(day.toISOString()))}</h2>
            <div class="row small">
              <span class="pill count">${live.length} trips</span>
              <span class="pill ${unassigned.length ? 's-assigned' : ''}">${unassigned.length} unassigned</span>
              <span class="pill s-en_route">${inProgress.length} in progress</span>
              ${P.reports ? `<span class="pill paid">${money0(booked)} booked</span>` : ''}
              ${b.unassignedLater ? `<span class="pill">${b.unassignedLater} unassigned on later days</span>` : ''}
              <button class="btn sm" type="button" id="d-print">Print trip sheets</button>
            </div>
            ${P.bookings ? '<div class="row" style="gap:8px"><button class="btn" type="button" id="d-find">&#128269; Book for a customer</button><button class="btn primary" type="button" id="d-new">New booking</button></div>' : ''}
          </div>
          ${serious.length ? `<details class="alerts" id="d-alerts" ${alertsOpen ? 'open' : ''}><summary><b>${serious.length} thing${serious.length === 1 ? '' : 's'} need${serious.length === 1 ? 's' : ''} attention</b> <span class="small faint">dispatch, flights, fleet, drivers and partners</span></summary>
            <ul>${serious.map((a) => `<li class="al-${a.level}"><span class="pill ${a.level === 'bad' ? 's-cancelled' : 's-assigned'}">${a.area === 'flights' ? 'Flight' : a.area === 'fleet' ? 'Fleet' : a.area === 'network' ? 'Network' : a.area === 'dispatch' ? 'Dispatch' : a.area === 'billing' ? 'Billing' : a.area === 'quotes' ? 'Quotes' : a.area === 'inbox' ? 'Texts' : a.area === 'customers' ? 'Customers' : a.area === 'leads' ? 'Leads' : 'Driver'}</span>
              ${a.tripId ? `<button type="button" class="linkbtn" data-trip="${a.tripId}">${esc(a.text)}</button>` : `<button type="button" class="linkbtn" data-goto="${a.area}">${esc(a.text)}</button>`}</li>`).join('')}</ul></details>` : ''}
          <div class="board">
            <section class="lane unassigned" data-driver="">
              <div class="lanehead"><div class="grow"><h3>Unassigned</h3><p class="small faint">Drag a trip onto a driver</p></div><span class="pill count">${unassigned.length}</span></div>
              ${unassigned.map(cardHtml).join('') || '<p class="empty">Every trip has a driver.</p>'}
            </section>
            <div class="lanes">${withPartners.length ? `<section class="lane partners">
              <div class="lanehead"><div class="grow"><h3>With partners</h3><p class="small faint">Covered by other companies</p></div><span class="pill count">${withPartners.length}</span></div>
              ${withPartners.map(cardHtml).join('')}</section>` : ''}${b.drivers.map((d) => {
              const mine = b.trips.filter((t) => t.driverId === d.id && t.status !== 'cancelled');
              const veh = b.vehicles.find((x) => x.id === d.vehicleId);
              return `<section class="lane" data-driver="${d.id}">
                <div class="lanehead"><span class="avatar ${d.available ? 'on' : ''}">${esc(initials(d.name))}</span>
                  <div class="grow"><h3>${esc(d.name)}</h3><p class="small faint">${d.available ? 'Available' : 'Off duty'}${veh ? ' · ' + esc(veh.name) : ''}</p></div><span class="pill count">${mine.length}</span></div>
                ${mine.map(cardHtml).join('') || '<p class="empty">No trips</p>'}
              </section>`;
            }).join('') || '<div class="panel muted">No drivers yet. Add them in the Drivers tab.</div>'}</div>
          </div>
          ${b.trips.some((t) => t.status === 'cancelled') ? `<p class="small faint" style="margin-top:12px">${b.trips.filter((t) => t.status === 'cancelled').length} cancelled trip(s) on this day are hidden. See the Trips tab.</p>` : ''}`;
        $('#d-prev', v).onclick = () => { day.setDate(day.getDate() - 1); last = ''; refresh(); };
        $('#d-print', v).onclick = () => printSheets(b.trips, isToday ? `Today, ${fmtDate(day.toISOString())}` : fmtDate(day.toISOString()));
        $('#d-next', v).onclick = () => { day.setDate(day.getDate() + 1); last = ''; refresh(); };
        const tb = $('#d-today', v); if (tb) tb.onclick = () => { day = new Date(); day.setHours(0, 0, 0, 0); last = ''; refresh(); };
        $('#d-day', v).onchange = (e) => { if (!e.target.value) return; const [y, mo, dd] = e.target.value.split('-').map(Number); day = new Date(y, mo - 1, dd); last = ''; refresh(); };
        if ($('#d-new', v)) $('#d-new', v).onclick = () => newBookingModal(() => { last = ''; refresh(); });
        if ($('#d-find', v)) $('#d-find', v).onclick = () => openSearch('book');
        const al = $('#d-alerts', v); if (al) al.ontoggle = () => store.set('livery-alerts-open', al.open ? '1' : '0');
        $$('[data-trip]', v).forEach((b2) => { b2.onclick = () => tripModal(b2.dataset.trip, () => { last = ''; refresh(); }); });
        $$('[data-goto]', v).forEach((b2) => { b2.onclick = () => { if (b2.dataset.goto === 'billing') { custSub = 'accounts'; go2('customers'); } else if (b2.dataset.goto === 'customers') { custSub = 'people'; custF.show = 'due'; go2('customers'); } else go2(b2.dataset.goto); }; });
        $$('.card', v).forEach((c) => {
          c.onclick = () => tripModal(c.dataset.id, () => { last = ''; refresh(); });
          c.onkeydown = (e) => { if (e.key === 'Enter') c.click(); };
          c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', c.dataset.id); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
          c.addEventListener('dragend', () => c.classList.remove('dragging'));
        });
        $$('.lane', v).forEach((lane) => {
          lane.addEventListener('dragover', (e) => { e.preventDefault(); lane.classList.add('over'); });
          lane.addEventListener('dragleave', (e) => { if (!lane.contains(e.relatedTarget)) lane.classList.remove('over'); });
          lane.addEventListener('drop', async (e) => {
            e.preventDefault(); lane.classList.remove('over');
            const id = e.dataTransfer.getData('text/plain');
            const t = b.trips.find((x) => x.id === id);
            if (lane.dataset.driver === undefined) return;
            if (!t || (t.driverId || '') === lane.dataset.driver) return;
            try {
              const r = await api('dispatch.assign', { id, driverId: lane.dataset.driver || null });
              if (r.driver) warnToast(r, `${r.ref} sent to ${r.driver.name}${r.vehicle ? ' in the ' + r.vehicle.name : ''}.`);
              else toast(`${r.ref} unassigned.`);
            } catch (err) { toast(err.message, true); }
            last = ''; refresh();
          });
        });
      }
      current = { poll: true, refresh };
      refresh();
      // The live map has its own 10 s timer, so it keeps moving while someone types or has a trip open.
      clearInterval(mapTimer);
      mapTimer = setInterval(() => { if (document.hidden) return; if (!document.body.contains(v0)) { clearInterval(mapTimer); return; } fmap.update(); }, 10000);
    }

    // Live map ---------------------------------------------------------------
    // Google Maps when the site has a browser key; otherwise a built-in map
    // drawn from the same positions, with towns and airports for orientation.
    const MAP_STATE = { en_route: 'On the way', arrived: 'At pickup', on_board: 'On board', free: 'Free', off: 'Off duty' };
    function fleetMap(host, openTrip) {
      const openKey = 'livery-map-open';
      let data = null, busyMap = false, lastAt = 0, gm = null;
      const isOpen = () => store.get(openKey) !== '0';
      const line = (c) => c.state === 'en_route' ? `On the way to ${c.trip.place}${c.etaMin ? ` · ${c.etaMin} min` : ''}`
        : c.state === 'arrived' ? `Waiting at ${c.trip.place}` : c.state === 'on_board' ? `${c.trip.passengerName || 'Passenger'} on board${c.to ? ` · ${c.etaMin} min to drop-off` : ''}`
        : c.state === 'free' ? `Free · ${c.where}` : `Off duty · ${c.where}`;
      const initials = (n) => n.split(' ').map((w) => w[0]).join('').slice(0, 2);
      function svgMap(d) {
        const hw = host.clientWidth || 1000; // draw at real pixel size so labels stay readable on phones
        const pts = [...d.cars.map((c) => c.pos), ...d.cars.filter((c) => c.to).map((c) => c.to), ...d.pickups.map((p) => p.pos)];
        if (!pts.length) pts.push(d.center);
        const k = Math.cos(d.center.lat * Math.PI / 180);
        let minX = Math.min(...pts.map((p) => p.lng * k)), maxX = Math.max(...pts.map((p) => p.lng * k)), minY = Math.min(...pts.map((p) => p.lat)), maxY = Math.max(...pts.map((p) => p.lat));
        const minSpan = 0.12; // about 8 miles
        if (maxX - minX < minSpan) { const m = (minX + maxX) / 2; minX = m - minSpan / 2; maxX = m + minSpan / 2; }
        if (maxY - minY < minSpan * 0.6) { const m = (minY + maxY) / 2; minY = m - minSpan * 0.3; maxY = m + minSpan * 0.3; }
        const W = Math.max(300, hw > 760 ? hw - 312 : hw - 36), H = hw > 760 ? 460 : Math.round(W * 0.85), pad = W < 600 ? 30 : 48;
        const span = Math.max((maxX - minX) / (W - 2 * pad), (maxY - minY) / (H - 2 * pad));
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
        const P = (p) => [W / 2 + (p.lng * k - cx) / span, H / 2 - (p.lat - cy) / span].map((n) => Math.round(n));
        const inside = ([x, y]) => x > 10 && x < W - 10 && y > 10 && y < H - 10;
        // Skip a label that would sit on top of a car, a pin or another label.
        const taken = [...d.cars.map((c) => P(c.pos)).map(([x, y]) => [x - 16, y - 16, x + 16, y + 16]), ...d.pickups.map((p) => P(p.pos)).map(([x, y]) => [x - 10, y - 20, x + 10, y + 2])];
        const free = (r) => { if (taken.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) return false; taken.push(r); return true; };
        const pinLabel = new Set(d.pickups.filter((p) => { const [x, y] = P(p.pos); return free([x - 26, y - 37, x + 26, y - 23]); }).map((p) => p.id));
        const marks = d.landmarks.map((l) => [l, P(l)]).filter(([l, xy]) => inside(xy)).map(([l, [x, y]]) => [l, [x, y], x + 10 + l.name.length * 6.5 < W && free([x + 6, y - 7, x + 10 + l.name.length * 6.5, y + 7])]);
        const mile = 1 / 69 / span; // pixels per mile
        const bar = [1, 2, 5, 10, 20].find((m) => m * mile > 70) || 20;
        const routes = d.cars.filter((c) => c.to && ['en_route', 'on_board'].includes(c.state)).map((c) => { const [a, b] = P(c.pos), [x, y] = P(c.to); return `<line x1="${a}" y1="${b}" x2="${x}" y2="${y}" class="fm-route ${c.state}" />`; }).join('');
        const pins = d.pickups.map((p) => { const [x, y] = P(p.pos); return `<g class="fm-pin ${p.unassigned ? 'open' : ''}" data-trip="${p.id}" transform="translate(${x} ${y})"><title>${esc(`${fmtTime(p.pickupAt)} ${p.ref} ${p.passengerName}${p.driver ? ' · ' + p.driver : ' · needs a driver'}`)}</title><path d="M0 0C-6-8-9-11-9-16a9 9 0 0 1 18 0c0 5-3 8-9 16z" />${pinLabel.has(p.id) ? `<text y="-26" text-anchor="middle">${esc(fmtTime(p.pickupAt))}</text>` : ''}</g>`; }).join('');
        const cars = d.cars.map((c) => { const [x, y] = P(c.pos); return `<g class="fm-car ${c.state}" ${c.trip ? `data-trip="${c.trip.id}"` : ''} transform="translate(${x} ${y})"><title>${esc(`${c.name}: ${line(c)}${c.source === 'gps' ? ' (live GPS)' : ' (estimated)'}`)}</title>${c.source === 'gps' && c.state !== 'off' ? '<circle r="20" class="fm-halo" />' : ''}<circle r="13" /><text y="4" text-anchor="middle">${esc(initials(c.name))}</text></g>`; }).join('');
        return `<svg viewBox="0 0 ${W} ${H}" class="fm-svg" role="img" aria-label="Map of ${d.cars.length} cars and ${d.pickups.length} upcoming pickups">
          <rect width="${W}" height="${H}" class="fm-bg" />
          ${marks.map(([l, [x, y], label]) => `<g class="fm-mark"><rect x="${x - 3}" y="${y - 3}" width="6" height="6" />${label ? `<text x="${x + 8}" y="${y + 4}">${esc(l.name)}</text>` : `<title>${esc(l.name)}</title>`}</g>`).join('')}
          ${routes}${pins}${cars}
          <g class="fm-scale" transform="translate(${Math.round(W - pad - bar * mile)} ${H - 18})"><line x1="0" y1="0" x2="${Math.round(bar * mile)}" y2="0" /><text x="${Math.round(bar * mile / 2)}" y="-6" text-anchor="middle">${bar} mi</text></g>
        </svg>`;
      }
      const COLORS = { en_route: '#2a5db0', arrived: '#9a5b00', on_board: '#1f7a4d', free: '#545a66', off: '#a0a5ae' };
      function googleMap(d, el) {
        const g = window.google.maps;
        if (!gm || !el.contains(gm.div)) {
          gm = { div: document.createElement('div'), markers: new Map(), lines: new Map() };
          gm.div.className = 'fm-google'; el.innerHTML = ''; el.appendChild(gm.div);
          gm.map = new g.Map(gm.div, { center: d.center, zoom: 10, mapTypeControl: false, streetViewControl: false, fullscreenControl: true });
          gm.fit = true;
        }
        const seen = new Set();
        const put = (key, pos, o) => { seen.add(key); let mk = gm.markers.get(key); if (!mk) { mk = new g.Marker({ map: gm.map }); gm.markers.set(key, mk); } if (mk._l) g.event.removeListener(mk._l); mk._l = o.trip ? mk.addListener('click', () => openTrip(o.trip)) : null; mk.setPosition(pos); mk.setTitle(o.title); mk.setLabel(o.label); mk.setIcon(o.icon); };
        for (const c of d.cars) put('car:' + c.id, c.pos, { trip: c.trip && c.trip.id, title: `${c.name}: ${line(c)}`, label: { text: initials(c.name), color: '#fff', fontSize: '11px', fontWeight: '700' }, icon: { path: g.SymbolPath.CIRCLE, scale: 13, fillColor: COLORS[c.state], fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } });
        for (const p of d.pickups) put('pick:' + p.id, p.pos, { trip: p.id, title: `${fmtTime(p.pickupAt)} ${p.ref} ${p.passengerName}`, label: null, icon: { path: 'M0 0C-6-8-9-11-9-16a9 9 0 0 1 18 0c0 5-3 8-9 16z', scale: 1, fillColor: p.unassigned ? '#b3261e' : '#ffffff', fillOpacity: 1, strokeColor: p.unassigned ? '#ffffff' : '#545a66', strokeWeight: 1.5, anchor: new g.Point(0, 0) } });
        for (const [key, mk] of gm.markers) if (!seen.has(key)) { mk.setMap(null); gm.markers.delete(key); }
        const keep = new Set();
        for (const c of d.cars.filter((x) => x.to && ['en_route', 'on_board'].includes(x.state))) { keep.add(c.id); let pl = gm.lines.get(c.id); if (!pl) { pl = new g.Polyline({ map: gm.map, strokeOpacity: 0.7, strokeWeight: 3 }); gm.lines.set(c.id, pl); } pl.setOptions({ strokeColor: COLORS[c.state] }); pl.setPath([c.pos, c.to]); }
        for (const [key, pl] of gm.lines) if (!keep.has(key)) { pl.setMap(null); gm.lines.delete(key); }
        if (gm.fit && (d.cars.length || d.pickups.length)) { const bd = new g.LatLngBounds(); [...d.cars.map((c) => c.pos), ...d.pickups.map((p) => p.pos)].forEach((p) => bd.extend(p)); gm.map.fitBounds(bd, 40); gm.fit = false; }
      }
      function draw() {
        if (!data) return;
        const d = data, open = isOpen();
        const counts = Object.keys(MAP_STATE).map((k) => [k, d.cars.filter((c) => c.state === k).length]).filter(([, n]) => n);
        const unassigned = d.pickups.filter((p) => p.unassigned).length;
        if (!host.querySelector('.fleetmap')) host.innerHTML = '<section class="panel fleetmap"></section>';
        const box = host.querySelector('.fleetmap');
        const keepGoogle = open && gm && box.querySelector('.fm-google');
        const head = `<div class="fm-head"><h2>Live map</h2><span class="small muted fm-legend">${counts.map(([k, n]) => `<span><i class="fm-dot ${k}"></i>${n} ${MAP_STATE[k].toLowerCase()}</span>`).join('')}${d.pickups.length ? `<span>${d.pickups.length} pickup${d.pickups.length === 1 ? '' : 's'} in the next 6 hours${unassigned ? `, <b>${unassigned} need${unassigned === 1 ? 's' : ''} a driver</b>` : ''}</span>` : ''}</span><span class="small faint fm-upd">Updated ${esc(fmtTime(new Date(lastAt || Date.now()).toISOString()))}</span><button class="btn sm" type="button" id="fm-toggle">${open ? 'Hide map' : 'Show map'}</button></div>`;
        const order = Object.keys(MAP_STATE);
        const list = `<ul class="fm-list">${d.cars.slice().sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)).map((c) => `<li ${c.trip ? `data-trip="${c.trip.id}" class="click"` : ''}><i class="fm-dot ${c.state}"></i><div><b>${esc(c.name)}</b>${c.vehicle ? ` <span class="small faint">${esc(c.vehicle.name)}</span>` : ''}<br><span class="small muted">${esc(line(c))}</span>${c.next ? `<br><span class="small faint">Next: ${esc(fmtTime(c.next.pickupAt))} ${esc(c.next.ref)}</span>` : ''}</div></li>`).join('')}</ul>`;
        if (!open) { box.innerHTML = head; gm = null; }
        else if (keepGoogle) { box.querySelector('.fm-head').outerHTML = head; box.querySelector('.fm-side').innerHTML = list; googleMap(d, box.querySelector('.fm-canvas')); }
        else {
          box.innerHTML = `${head}<div class="fm-body"><div class="fm-canvas">${d.useGoogle ? '<p class="faint small">Loading Google Maps…</p>' : svgMap(d)}</div><div class="fm-side">${list}</div></div>
            <p class="small faint">Cars show live GPS when the driver's phone shares it, otherwise an estimate. ${d.useGoogle ? '' : 'Street maps appear once a Google Maps browser key is added. '}Tap a car or pin to open the trip.</p>`;
          if (d.useGoogle) loadGoogle(d.mapsKey).then(() => googleMap(data, box.querySelector('.fm-canvas'))).catch(() => { data.useGoogle = false; gm = null; box.innerHTML = ''; draw(); });
        }
        $('#fm-toggle', box).onclick = () => { store.set(openKey, open ? '0' : '1'); gm = null; box.innerHTML = ''; draw(); };
        $$('[data-trip]', box).forEach((el) => { el.onclick = () => openTrip(el.dataset.trip); });
      }
      async function update() {
        if (busyMap || Date.now() - lastAt < 4000) return;
        busyMap = true; lastAt = Date.now();
        try {
          const [d, info] = await Promise.all([api('dispatch.fleetMap', {}), getLive()]);
          d.mapsKey = !DEMO && info.mapsKey ? info.mapsKey : '';
          d.useGoogle = !!d.mapsKey && !(data && data.useGoogle === false);
          const changed = !data || JSON.stringify([d.cars, d.pickups]) !== JSON.stringify([data.cars, data.pickups]);
          data = d;
          if (changed || !host.querySelector('.fleetmap')) draw();
          else { const u = host.querySelector('.fm-upd'); if (u) u.textContent = 'Updated ' + fmtTime(new Date(lastAt).toISOString()); }
        } catch (e) { /* the board still works without the map */ }
        busyMap = false;
      }
      return { update };
    }
    function cardHtml(t) {
      const movable = !['on_board', 'completed', 'cancelled'].includes(t.status) && !t.farmout;
      const f = t.flightInfo;
      return `<article class="card ${t.status === 'completed' ? 'done' : ''}" data-id="${t.id}" tabindex="0" ${movable ? 'draggable="true"' : ''}>
        <div class="spread"><span class="t">${esc(fmtTime(t.pickupAt))}${t.pickupAt !== t.scheduledPickupAt ? ' <span class="small faint" title="Moved to match the flight">moved</span>' : ''}</span>${pill(t)}</div>
        <div class="spread"><b>${esc(t.passengerName || 'Passenger')}</b><span class="mono small faint">${esc(t.ref)}</span></div>
        ${tripTags(t) ? `<div>${tripTags(t)}</div>` : ''}<div class="addr">${esc(t.pickup)}</div>
        ${t.dropoff ? `<div class="addr">→ ${esc(t.dropoff)}</div>` : `<div class="addr">${t.hours} h as directed</div>`}
        ${f ? `<div class="row small"><span class="mono">✈ ${esc(f.flight)}</span>${flightPill(f)}</div>` : ''}
        ${t.live && !t.live.arrived ? `<div class="small eta">● ${t.live.etaMin} min to pickup · ${t.live.milesLeft} mi</div>` : ''}
        ${t.farmout ? `<div class="partnertag small">${t.farmout.status === 'offered' ? 'Offered to' : 'With'} ${esc(t.farmout.toName)}${t.driver ? ' · ' + esc(t.driver.name) : ''}</div>` : ''}
        ${t.farmIn ? `<div class="partnertag in small">From ${esc(t.farmIn.fromName)}</div>` : ''}
        ${t.affIn ? `<div class="partnertag in small">From ${esc(t.affIn.name)}${t.affIn.pending ? ' · accept or decline' : ''}</div>` : ''}
        ${t.account ? `<div class="small accttag">Bill to ${esc(t.account.name)}</div>` : ''}
        ${t.status === 'assigned' && t.offer ? `<div class="small offertag">Waiting to accept · ${minsLeft(t.offer.expiresAt)} min left</div>` : ''}
        ${t.status === 'confirmed' && t.needsDriver && !t.farmout ? `<div class="small needtag">Needs a driver: ${esc(t.needsDriver.why)}</div>` : ''}
        <div class="spread small"><span class="muted">${esc(t.vehicle ? t.vehicle.name : t.vehicleType)} · ${t.passengers} pax</span><span class="num">${money0(t.price.total)}${t.payment.status === 'paid' ? ' ✓' : ''}</span></div>
      </article>`;
    }

    async function bookingInfo() {
      const [s, vehicles, accounts] = await Promise.all([api('dispatch.settings'), api('dispatch.vehicles'), api('dispatch.accounts')]);
      const caps = {}; vehicles.filter((x) => x.status === 'active').forEach((x) => { caps[x.type] = Math.max(caps[x.type] || 0, x.capacity); });
      return { rates: s.rates, addons: s.addons, vehicleTypes: C.typesBySize(vehicles).filter((t) => caps[t]).map((t) => { const ct = (s.carTypes || []).find((x) => x.type === t) || {}; return { type: t, capacity: caps[t], bags: ct.bags, carry: ct.carry, photo: ct.photo || '' }; }), accounts: accounts.filter((a) => a.active) };
    }
    // Office New booking. A customer picker at the top copies everything from
    // the customer's latest ride into the form (Dawit 2026-12-20); the office
    // then sets the pickup, date, time and flight.
    async function newBookingModal(done, cust) {
      let info;
      try { info = await bookingInfo(); } catch (e) { return toast(e.message, true); }
      const m = openModal({ title: 'New booking', wide: true, body: `<div class="custpick" id="nb-pick">
          <label class="field" style="margin:0"><span>Customer <span class="faint">(optional: pick one to copy their details)</span></span>
          <input class="input" id="nb-cust" type="search" autocomplete="off" placeholder="Type a name, phone or email" aria-label="Find a customer" aria-controls="nb-list"></label>
          <div class="custpick-list" id="nb-list" role="listbox" hidden></div>
          <div class="custpick-note small" id="nb-note" hidden></div></div><div id="nb"></div>` });
      const inp = $('#nb-cust', m), list = $('#nb-list', m), note = $('#nb-note', m);
      const fromPick = (c) => {
        const l = c.last || {};
        const has = (t) => t && info.vehicleTypes.some((x) => x.type === t);
        return { passengerName: c.name || '', passengerPhone: c.phone || '', passengerEmail: c.email || '', accountId: l.accountId || c.accountId || '',
          ...(c.last ? { service: l.service, hours: l.hours || info.rates.minHours, pickup: l.pickup, dropoff: l.dropoff, stopList: l.stopList || [], stopWaits: l.stopWaits || [], passengers: l.passengers || 1, bags: l.bags || 0, carryOns: l.carryOns || 0,
            vehicleType: has(l.vehicleType) ? l.vehicleType : undefined, childSeats: l.childSeats || 0, boosterSeats: l.boosterSeats || 0, meetGreet: !!l.meetGreet, signName: l.signName || '', notes: l.notes || '', prefs: l.prefs || null,
            poNumber: l.poNumber || '', costCenter: l.costCenter || '', smsOk: l.smsOk !== false } : {}) };
      };
      const draw = (initial) => bookingForm($('#nb', m), {
        info, mode: 'dispatch', submitLabel: 'Create booking', accounts: info.accounts, initial,
        quoteFn: (b) => api('dispatch.quote', { booking: b }),
        onSubmit: async (b) => { const t = await api('dispatch.createTrip', { booking: b }); closeModal(); toast((t.driver ? `${t.ref} created and sent to ${t.driver.name}. Waiting for them to accept.` : `${t.ref} created. Assign a driver next.`) + (t.returnTrip ? ` Return trip ${t.returnTrip.ref} created too.` : '') + ((t.moreTrips || []).length ? ` Also created: ${t.moreTrips.map((x) => x.ref).join(', ')}.` : '') + (t.landingTrip ? ` Landing pickup ${t.landingTrip.ref} ${t.landingTrip.farmout ? `sent to ${t.landingTrip.farmout.toName}` : 'needs a local company'}.` : '')); done && done(); },
      });
      const pick = (c) => {
        list.hidden = true; inp.value = c.name || '';
        draw(fromPick(c));
        note.hidden = false;
        note.innerHTML = c.last ? `Copied from ${esc((c.name || '').split(' ')[0])}'s last ride <b>${esc(c.last.ref)}</b> (${esc(fmtDT(c.last.pickupAt))}). <b>Check the pickup, date, time and flight.</b> <button class="linkbtn" type="button" id="nb-clear">Start blank</button>`
          : `Name, phone and email copied. No past rides to copy. <button class="linkbtn" type="button" id="nb-clear">Start blank</button>`;
        $('#nb-clear', note).onclick = () => { inp.value = ''; note.hidden = true; draw(undefined); inp.focus(); };
        const d = $('#bk-date', m); if (d) { d.focus(); d.scrollIntoView({ block: 'center' }); }
      };
      let rows = [], act = 0, seq = 0, timer = null;
      const mark = () => $$('.custpick-item', list).forEach((b) => b.setAttribute('aria-selected', String(+b.dataset.i === act)));
      const show = (r, q) => {
        rows = r; act = 0;
        list.hidden = false;
        list.innerHTML = r.length ? r.map((c, i) => `<button type="button" class="custpick-item" role="option" data-i="${i}"><span class="spread"><b>${esc(c.name)}</b><span class="small faint">${c.rides ? `${c.rides} ride${c.rides === 1 ? '' : 's'}` : 'No rides yet'}</span></span>
            <span class="small muted">${[c.agent ? 'Travel agent' : '', c.phone, c.email].filter(Boolean).map(esc).join(' · ')}</span>
            ${c.last ? `<span class="small faint">Last: ${esc(fmtDT(c.last.pickupAt))} · ${esc(c.last.pickup)}${c.last.dropoff ? ' → ' + esc(c.last.dropoff) : ''}</span>` : ''}</button>`).join('')
          : `<p class="small faint" style="margin:8px">${q ? `No customer matches “${esc(q)}”. Type the details in the form below.` : 'No customers yet.'}</p>`;
        mark();
        $$('.custpick-item', list).forEach((b) => { b.onmousedown = (e) => e.preventDefault(); b.onclick = () => pick(rows[+b.dataset.i]); });
      };
      const look = () => { clearTimeout(timer); const q = inp.value.trim(); const my = ++seq;
        timer = setTimeout(async () => { let r; try { r = await api('dispatch.customerPick', { q }); } catch (e) { return; } if (my === seq && document.activeElement === inp) show(r, q); }, 150); };
      inp.oninput = look; inp.onfocus = look;
      inp.onblur = () => setTimeout(() => { list.hidden = true; }, 150);
      inp.onkeydown = (e) => {
        if (list.hidden) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) { act = (act + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; mark(); } }
        else if (e.key === 'Enter') { e.preventDefault(); if (rows[act]) pick(rows[act]); }
        else if (e.key === 'Escape') { e.stopPropagation(); list.hidden = true; }
      };
      if (cust) {
        // From "Book for a customer": copy their latest ride too.
        let full = null;
        try { full = (await api('dispatch.customerPick', { id: cust.id }))[0]; } catch (e) { /* fall back to what search gave */ }
        pick(full || { ...cust, last: null });
      } else draw(undefined);
    }

    // Return trip: everything from the first booking, pickup and drop-off
    // swapped; the office sets the date and time (and flight from an airport).
    function returnModal(t, done) {
      const air = C.isAirport(t.dropoff);
      // A return that goes to the airport can book the pickup where they land.
      const toAir = !air && C.isAirport(t.pickup);
      // The day after the ride, or today when the ride was a while ago.
      const d0 = new Date(Math.max(new Date(t.pickupAt).getTime() + 86400e3, Date.now()));
      const day = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
      const m2 = openModal({
        title: `Return trip for ${t.ref}`,
        body: `<form id="rt-form" class="stack" novalidate>
          <dl class="kv small"><dt>From</dt><dd>${esc(t.dropoff)}</dd><dt>To</dt><dd>${esc(t.pickup)}</dd><dt>Passenger</dt><dd>${esc(t.passengerName || '')}${t.passengerPhone ? ' · ' + esc(t.passengerPhone) : ''}</dd>
            <dt>Vehicle</dt><dd>${esc(t.vehicleType)} · ${t.passengers} passenger${t.passengers === 1 ? '' : 's'}${t.bags ? ` · ${t.bags} suitcase${t.bags === 1 ? '' : 's'}` : ''}</dd></dl>
          <p class="small muted" style="margin:0">Everything else is copied from ${esc(t.ref)}: extras, notes, billing and card.</p>
          <div class="grid2"><label class="field"><span>Return date</span><input id="rt-date" type="date" value="${day}"></label>
            <label class="field"><span>Pickup time</span><input id="rt-time" type="time" step="300" value=""></label></div>
          <label class="field"><span>Flight number ${air ? '(required: the return starts at the airport)' : toAir ? '<span class="faint">(their flight out, for a pickup where they land)</span>' : '<span class="faint">(optional)</span>'}</span><input id="rt-flight" class="mono" placeholder="AS 330 or Alaska 330" autocomplete="off"></label>
          ${toAir ? `<fieldset class="fs landfs" id="rt-land" hidden><legend><label class="switch"><input type="checkbox" id="rt-land-on"><span id="rt-land-title">Add a pickup when they land</span></label></legend>
            <p class="small muted" id="rt-land-info"></p>
            <div class="grid2" id="rt-landf" hidden>
              <label class="field"><span>Landing at</span><select id="rt-land-dest"></select></label>
              <label class="field"><span id="rt-land-droplabel">Where to</span><input id="rt-land-drop" autocomplete="off" placeholder="Hotel or street address"></label>
            </div><div id="rt-land-price" class="landprice" hidden></div></fieldset>` : ''}
          <div id="rt-err"></div></form>`,
        footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="rt-go">Book return trip</button>',
      });
      $('[data-close]', m2).onclick = closeModal;
      const go = (e) => busy($('#rt-go', m2), async () => {
        if (e) e.preventDefault();
        const date = $('#rt-date', m2).value, time = $('#rt-time', m2).value;
        if (!date || !time) return showErr($('#rt-err', m2), 'Choose the return date and pickup time.');
        const landOn = toAir && !$('#rt-land', m2).hidden && $('#rt-land-on', m2).checked;
        try { const r = await api('dispatch.addReturn', { id: t.id, pickupAt: atLocal(`${date}T${time}`).toISOString(), flight: $('#rt-flight', m2).value, ...(landOn ? { landing: { on: true, dest: $('#rt-land-dest', m2).value, dropoff: $('#rt-land-drop', m2).value } } : {}) }); closeModal(); done(r); }
        catch (err) { showErr($('#rt-err', m2), err); }
      });
      $('#rt-go', m2).onclick = () => go(); $('#rt-form', m2).onsubmit = go;
      if (toAir) {
        // Same offer as on a new booking: when the flight out is known, show
        // where it lands and the price of a pickup there.
        let lt = null, ln = 0;
        const sel = $('#rt-land-dest', m2);
        const look = () => { clearTimeout(lt); lt = setTimeout(async () => {
          const date = $('#rt-date', m2).value, time = $('#rt-time', m2).value, flight = $('#rt-flight', m2).value.trim();
          const k = ++ln;
          let lp = null;
          if (date && time && flight) {
            try { lp = (await api('dispatch.quote', { booking: { service: 'transfer', pickup: t.dropoff, dropoff: t.pickup, pickupAt: atLocal(`${date}T${time}`).toISOString(), flight, vehicleType: t.vehicleType, passengers: t.passengers, landing: { dest: sel.value, dropoff: $('#rt-land-drop', m2).value } } })).landing; } catch (e) { lp = null; }
          }
          if (k !== ln) return;
          $('#rt-land', m2).hidden = !lp;
          if (!lp) return;
          if (!sel.options.length) sel.innerHTML = lp.airports.map((a) => `<option value="${esc(a.code)}">${esc(a.city)}: ${esc(a.name)}</option>`).join('');
          sel.value = lp.dest.code;
          $('#rt-land-title', m2).textContent = `Add a pickup when they land in ${lp.dest.city}`;
          $('#rt-land-droplabel', m2).textContent = `Where to in ${lp.dest.city}`;
          $('#rt-land-info', m2).innerHTML = `Flight ${esc(lp.flight)} lands at ${esc(lp.dest.code)} about <b>${esc(lp.localTime)}</b> ${esc(lp.dest.city)} time${lp.fromFlightData ? '' : '. Check the airport is right; they can change it'}. `
            + (lp.home ? 'Our own chauffeur meets them.' : lp.partner ? `${esc(lp.partner.name)}, our partner in ${esc(lp.dest.city)}, drives it.` : `We don't have a partner in ${esc(lp.dest.city)} yet, so our office books a local car and confirms the price.`)
            + ' We follow the flight and move the pickup if it lands late.';
          $('#rt-land-price', m2).innerHTML = landPrice(lp, 'Enter where to take them to see the price.');
        }, 350); };
        ['#rt-date', '#rt-time', '#rt-flight', '#rt-land-drop'].forEach((x) => { if (!$(x, m2)) return; $(x, m2).addEventListener('input', look); $(x, m2).addEventListener('change', look); });
        sel.onchange = look;
        $('#rt-land-on', m2).onchange = (e) => { $('#rt-landf', m2).hidden = !e.target.checked; $('#rt-land-price', m2).hidden = !e.target.checked; if (e.target.checked) $('#rt-land-drop', m2).focus(); };
        addressAutocomplete($('#rt-land-drop', m2), session.company.slug, () => sel.value);
      }
      $('#rt-time', m2).focus();
    }
    async function tripModal(id, done) {
      let t, drivers, vehicles, accounts;
      try { [t, drivers, vehicles, accounts] = await Promise.all([api('dispatch.trip', { id }), api('dispatch.drivers'), api('dispatch.vehicles'), api('dispatch.accounts')]); } catch (e) { return toast(e.message, true); }
      const closed = ['completed', 'cancelled'].includes(t.status);
      const lock = '';
      const billLock = t.invoiceId || t.farmIn ? 'disabled' : '';
      const noAssign = t.status === 'on_board';
      const f = t.flightInfo;
      const canApply = f && f.suggestedPickup && f.suggestedPickup !== t.pickupAt && !noAssign && !closed;
      const fo = t.farmout && !t.farmout.done ? t.farmout : null;
      const canFarm = !t.farmout && !t.farmIn && !t.affIn && ['confirmed', 'assigned'].includes(t.status) && !(t.netPost && ['open', 'closed'].includes(t.netPost.status));
      const priceLock = t.farmIn ? 'disabled' : '';
      const canSuggest = ['confirmed', 'assigned'].includes(t.status) && (!t.farmout || t.farmout.done);
      const m = openModal({
        title: `${t.ref} · ${t.passengerName || 'Passenger'}`, wide: true, onClose: done,
        body: `<div class="tripedit">
          <form id="te-form" class="stack" novalidate>
            <div class="grid2">
              <label class="field"><span>Type</span><select id="te-service" name="service" ${lock}><option value="transfer" ${t.service !== 'hourly' ? 'selected' : ''}>Transfer</option><option value="hourly" ${t.service === 'hourly' ? 'selected' : ''}>By the hour</option></select></label>
              <label class="field"><span>Pickup time</span><input id="te-when" name="pickupAt" type="datetime-local" value="${toLocalInput(new Date(t.pickupAt))}" ${lock}></label>
            </div>
            <label class="field"><span>Pickup</span><input id="te-pickup" name="pickup" autocomplete="off" value="${esc(t.pickup)}" ${lock}></label>
            <div id="te-svcprice" hidden></div>
            <label class="field"><span id="te-drop-label">${t.service === 'hourly' ? 'Drop-off (optional)' : 'Drop-off'}</span><input id="te-dropoff" name="dropoff" autocomplete="off" value="${esc(t.dropoff)}" ${lock}></label>
            <div class="grid3">
              <label class="field"><span>Vehicle type</span><select id="te-vtype" name="vehicleType" ${lock}>${C.typesBySize(vehicles).map((x) => `<option ${t.vehicleType === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
              <label class="field"><span>Passengers</span><input id="te-pax" name="passengers" type="number" min="1" value="${t.passengers}" ${lock}></label>
              <label class="field" id="te-hours-box" ${t.service === 'hourly' ? '' : 'hidden'}><span>Hours (by the hour)</span><input id="te-hours" name="hours" type="number" min="1" value="${t.hours}" ${lock}></label>
            </div>
            <div class="grid3">
              <label class="field"><span>Passenger</span><input id="te-name" name="passengerName" value="${esc(t.passengerName)}" ${lock}></label>
              <label class="field"><span>Phone</span><input id="te-phone" name="passengerPhone" value="${esc(t.passengerPhone)}" ${lock}></label>
              <label class="field"><span>Flight</span><input id="te-flight" name="flight" class="mono" value="${esc(t.flight)}" ${lock}></label>
            </div>
            <label class="field"><span>Passenger email</span><input id="te-email" name="passengerEmail" type="email" autocomplete="off" value="${esc(t.passengerEmail || '')}" placeholder="name@example.com" ${lock}><span class="hint">Confirmations, reminders and receipts for this reservation go here. To send the confirmation to someone else too, use Resend confirmation.</span></label>
            <div class="grid3">
              <label class="field"><span>Car seats (infant to 5)</span><input id="te-child" name="childSeats" type="number" min="0" max="3" value="${t.childSeats || 0}" ${lock}></label>
              <label class="field"><span>Booster seats (6 to 8)</span><input id="te-booster" name="boosterSeats" type="number" min="0" max="3" value="${t.boosterSeats || 0}" ${lock}></label>
              <label class="field"><span>Suitcases</span><input id="te-bags" name="bags" type="number" min="0" max="40" value="${t.bags || 0}" ${lock}></label>
              <label class="switch" style="align-self:end;min-height:40px"><input type="checkbox" id="te-meet" name="meetGreet" ${t.meetGreet ? 'checked' : ''} ${lock}><span>Meet &amp; greet</span></label>
            </div>
            <div class="grid3">
              <label class="field"><span>Stops on the way, one per line</span><textarea id="te-stops" name="stopList" rows="2" ${lock} placeholder="${t.stops && !(t.stopList || []).length ? `${t.stops} stop(s), no address yet` : 'None'}">${esc((t.stopList || []).join('\n'))}</textarea></label>
              <label class="field"><span>Wait at each stop, minutes</span><input id="te-swaits" name="stopWaits" value="${esc((t.stopWaits || []).join(', '))}" placeholder="For example 15, 10" ${lock}></label>
              <label class="field"><span>Name on greeting sign</span><input id="te-sign" name="signName" maxlength="60" value="${esc(t.signName || '')}" placeholder="${esc(t.passengerName || '')}" ${lock}></label>
            </div>
            ${t.prefs && (t.prefs.temp || t.prefs.music || t.prefs.quiet) ? `<p class="small muted">Passenger preferences: ${esc([t.prefs.temp ? C.TEMPS[t.prefs.temp] + ' cabin' : '', t.prefs.music ? C.MUSIC[t.prefs.music] : '', t.prefs.quiet ? 'Quiet ride' : ''].filter(Boolean).join(' · '))}</p>` : ''}
            ${t.pair ? `<p class="small muted">${t.pair.kind === 'return' ? `Return trip: ${esc(t.pair.ref)} on ${esc(fmtDT(t.pair.pickupAt))}` : `This is the return of ${esc(t.pair.ref)}`}</p>` : ''}
            ${t.group ? `<p class="small muted">Booked together: ${t.group.filter((g) => g.id !== t.id).map((g) => `<button class="linkbtn small" type="button" data-grp="${g.id}">${esc(g.ref)}</button> ${esc(fmtDT(g.pickupAt))}`).join(' · ')}</p>` : ''}
            ${t.landing ? `<p class="small landtag">${t.landing.kind === 'landing' ? `Pickup when they land${t.landing.city ? ` in ${esc(t.landing.city)}` : ''}: ${esc(t.landing.ref)}` : `Pickup when they land, after ${esc(t.landing.ref)}`}${t.awayTime ? `, ${esc(t.awayTime)}` : ''}.${t.outOfTown ? (t.farmout ? ` With ${esc(t.farmout.toName)}.` : ` Out of town: send it to a partner in ${esc(t.outOfTown.city)} or book a local company, then mark it done.`) : ''}</p>` : ''}
            ${t.cancelFee ? `<p class="small muted">Cancelled late by the customer. Fee: ${money(t.cancelFee)}</p>` : ''}
            ${t.noShow ? `<p class="small muted">No-show, marked by ${esc(t.noShow.by)}${t.noShow.waitedMin ? ` after waiting ${t.noShow.waitedMin} min` : ''}.${t.noShow.fee ? ` Fee: ${money(t.noShow.fee)}${t.payment.status === 'paid' ? ' (fare already paid)' : ', not collected yet'}.` : ''}${t.noShow.note ? ` ${esc(t.noShow.note)}` : ''}</p>` : ''}
            ${t.wait ? `<p class="small muted">Driver at pickup. ${waitLine(t)}.</p>` : ''}
            ${t.priceLocked ? `<p class="small muted">Paid. Price is locked. Only changes you make here add charges.</p>` : ''}
            ${t.driverReport ? `<p class="small warnbox">Chauffeur ${esc(t.driverReport.by || '')} reported ${t.driverReport.waitMin} min wait. Not charged. To charge it, enter it in Wait below.</p>` : ''}
            ${t.termsAgreed ? `<p class="small faint">${esc(t.termsAgreed.by || 'Customer')} agreed to the booking terms on ${esc(fmtDT(t.termsAgreed.at))}.</p>` : ''}
            <div class="grid3">
              <label class="field"><span>Miles (override)</span><input id="te-miles" name="milesOverride" type="number" min="0" step="0.1" placeholder="${t.price.miles}" value="${t.milesOverride == null ? '' : t.milesOverride}" ${lock}></label>
              <label class="field"><span>Wait (min)</span><input id="te-wait" name="waitMin" type="number" min="0" value="${t.waitMin || 0}" ${lock}></label>
              <label class="field"><span>Tolls ($)</span><input id="te-tolls" name="tolls" type="number" min="0" step="0.01" value="${t.tolls || 0}" ${lock}></label>
            </div>
            <fieldset class="fs"><legend>Adjust the price</legend>
              <div class="grid3">
                <label class="field"><span>Add or take off ($)</span><input id="te-adj" name="adjAmount" type="number" step="0.01" placeholder="-20 or 35" ${priceLock} value="${t.adjustment ? t.adjustment.amount : ''}"></label>
                <label class="field" style="grid-column:span 2"><span>Reason</span><input id="te-adjr" name="adjReason" ${priceLock} placeholder="Goodwill credit, extra luggage…" value="${esc(t.adjustment ? t.adjustment.reason : '')}"></label>
              </div>
              <label class="switch"><input type="checkbox" id="te-waive" name="waiveExtras" ${t.waiveExtras ? 'checked' : ''} ${priceLock}><span>Waive extra charges on this reservation <span class="faint">(late night, weekend, holiday, busy time and pickup place fees)</span></span></label>
              <label class="field custprice"><span>Custom price ($)</span><input id="te-price" name="priceOverride" type="number" min="0" step="0.01" placeholder="Leave blank to use your rates" ${priceLock} value="${t.priceOverride == null ? '' : t.priceOverride}"></label>
              <label class="field custprice"><span>Gratuity inside the custom price (%) <span class="faint">(optional)</span></span><input id="te-pgrat" name="customGratPct" type="number" min="0" max="100" step="0.5" placeholder="0" ${priceLock} value="${t.customGratPct == null ? '' : t.customGratPct}"><span class="hint">Example: custom price 148.35 with 15 here shows Ride $129.00 and Gratuity $19.35. A custom price has no late night or other extra charges.</span></label>
              ${t.farmIn ? `<p class="small muted">The price was agreed with ${esc(t.farmIn.fromName)} when you accepted the trip.</p>` : ''}
            </fieldset>
            ${accounts.length ? `<div class="grid3">
              <label class="field"><span>Bill to</span><select id="te-acct" name="accountId" ${billLock}><option value="">Passenger pays</option>${accounts.filter((a) => a.active || a.id === t.accountId).map((a) => `<option value="${a.id}" ${t.accountId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
              <label class="field"><span>PO number</span><input id="te-po" name="poNumber" value="${esc(t.poNumber || '')}" ${billLock}></label>
              <label class="field"><span>Cost center</span><input id="te-cc" name="costCenter" value="${esc(t.costCenter || '')}" ${billLock}></label>
            </div>` : ''}
            <label class="field"><span>Notes</span><textarea id="te-notes" name="notes">${esc(t.notes)}</textarea></label>
            <div id="te-err"></div>
            <div class="row"><button class="btn primary" type="submit">Save changes</button>${!closed && !t.invoiceId && P.bookings ? '<button class="btn forcebtn" type="button" id="te-force" title="Save now and skip the address, flight and seat checks">Force save</button>' : ''}<span class="small faint">Booked ${t.agent ? `by ${esc(t.agent.name)} (${esc(t.agent.agency)}, travel agent${t.agent.pct ? `, ${t.agent.pct}% commission` : ''}${t.agent.payBy === 'passenger' ? ', client pays' : ''})` : esc(t.source === 'phone' ? 'by phone' : 'online')} ${esc(fmtDT(t.createdAt))}</span></div>
          </form>
          <div class="side">
            ${canReturn(t) ? '<button class="btn retbtn" type="button" id="te-return">↩ Add return trip</button>' : ''}
            ${t.warnings && t.warnings.length ? `<div class="warnbox"><b>Check before the trip</b><ul>${t.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
            ${t.farmout && t.farmout.outside ? (() => { const o = t.affOffer || {}; const x = o.extras; return `<div class="sidebox partnerbox"><div class="spread"><span class="label">${fo && fo.status === 'offered' ? 'Offered to outside affiliate' : 'Outside affiliate'}</span>${pill(t)}</div>
              <b>${esc(t.farmout.toName)}</b>
              <dl class="kv small"><dt>You pay them</dt><dd class="num">${money(t.farmout.rate)}</dd><dt>You keep</dt><dd class="num">${money(t.price.total - t.farmout.rate)}</dd>
                ${o.confirmNo ? `<dt>Their conf #</dt><dd class="mono">${esc(o.confirmNo)}</dd>` : ''}
                ${fo && fo.status === 'offered' && o.answerBy ? `<dt>Answer by</dt><dd>${esc(fmtDT(o.answerBy))}</dd>` : ''}
                ${t.driver ? `<dt>Chauffeur</dt><dd>${esc(t.driver.name)}${t.driver.phone ? ` · <span class="mono">${esc(t.driver.phone)}</span>` : ''}</dd>` : ''}
                ${t.vehicle ? `<dt>Vehicle</dt><dd>${esc(t.vehicle.name)}${t.vehicle.plate ? ' · ' + esc(t.vehicle.plate) : ''}</dd>` : ''}
                ${['en_route', 'arrived', 'on_board'].includes(t.status) ? `<dt>Live GPS</dt><dd>${o.gps ? (() => { const m = Math.round((Date.now() - new Date(o.gps.at).getTime()) / 60000); return m < 3 ? `<span class="gpsdot on"></span>On · ${m < 1 ? 'just now' : m + ' min ago'}` : `<span class="gpsdot"></span>Last seen ${m} min ago`; })() : '<span class="gpsdot"></span>Not shared yet'}</dd>` : ''}</dl>
              ${['en_route', 'arrived', 'on_board'].includes(t.status) && o.gps ? '<p class="small muted">See the car on the Board map.</p>' : ''}
              ${o.changeAt && fo ? `<p class="small ${o.gotItAt ? 'muted' : 'needtag'}">${o.gotItAt ? 'They saw your last change.' : 'We emailed them your change. Waiting for them to press Got it.'}</p>` : ''}
              ${x && !x.approved && !x.declined ? `<div class="warnbox stack" style="margin:8px 0"><b>Extras from them: ${money(x.amount)}</b><span>${esc([x.waitMin ? x.waitMin + ' min extra wait' : '', x.tolls ? 'tolls ' + money(x.tolls) : '', x.parking ? 'parking ' + money(x.parking) : ''].filter(Boolean).join(', '))}${x.note ? '. ' + esc(x.note) : ''}</span>
                <div class="row"><button class="btn sm primary" type="button" id="te-xok">Approve</button><button class="btn sm" type="button" id="te-xno">Don't approve</button></div><span class="small">Approve adds it to the customer's fare.</span></div>` : x && x.approved ? `<p class="small muted">Extras approved: ${money(x.amount)}</p>` : ''}
              <p class="small muted">${fo && fo.status === 'offered' ? 'We emailed them the trip with a link to accept.' : t.farmout.done ? 'Completed by them.' : 'They press the status buttons on their trip page. Your passenger gets your usual texts.'}</p>
              <div class="row">${fo ? '<button class="btn sm" type="button" id="te-takeback">Take it back</button>' : ''}${o.link ? `<button class="btn sm" type="button" id="te-afflink" data-link="${esc(o.link)}">Copy their trip link</button>` : ''}</div>
            </div>`; })() : ''}
            ${t.affIn ? `<div class="sidebox partnerbox in"><span class="label">From an outside affiliate</span><b>${esc(t.affIn.name)}</b>
              <dl class="kv small">${t.affIn.theirRef ? `<dt>Their ref</dt><dd class="mono">${esc(t.affIn.theirRef)}</dd>` : ''}<dt>Billed to</dt><dd>${esc(t.account ? t.account.name : t.affIn.name)}</dd></dl>
              ${t.affIn.pending ? `<p class="small needtag">Waiting for you to accept.</p><div class="row"><button class="btn sm primary" type="button" id="te-ainok">Accept trip</button></div>
                <div class="row"><input class="input grow" id="te-ainreason" placeholder="Reason if you decline (optional)"><button class="btn sm danger" type="button" id="te-ainno">Decline</button></div>`
                : t.affIn.declined ? '<p class="small muted">You declined this trip.</p>' : `<p class="small muted">${esc(t.affIn.name)} gets an email at each step.${t.affIn.passengerMsgs ? ' The passenger gets your usual texts.' : ' No texts go to the passenger.'} Your driver should not collect payment.</p>`}
            </div>` : ''}
            ${t.farmout && !t.farmout.outside ? `<div class="sidebox partnerbox"><div class="spread"><span class="label">${fo && fo.status === 'offered' ? 'Offered to partner' : 'Partner company'}</span>${pill(t)}</div>
              <b>${esc(t.farmout.toName)}</b>
              <dl class="kv small"><dt>You pay them</dt><dd class="num">${money(t.farmout.rate)}</dd><dt>You keep</dt><dd class="num">${money(t.price.total - t.farmout.rate)}</dd>
                ${t.driver ? `<dt>Chauffeur</dt><dd>${esc(t.driver.name)}${t.driver.phone ? ` · <span class="mono">${esc(t.driver.phone)}</span>` : ''}</dd>` : ''}
                ${t.vehicle ? `<dt>Vehicle</dt><dd>${esc(t.vehicle.name)}${t.vehicle.plate ? ' · ' + esc(t.vehicle.plate) : ''}</dd>` : ''}
                ${t.affiliate ? `<dt>Their ref</dt><dd class="mono">${esc(t.affiliate.ref)}</dd>` : ''}</dl>
              <p class="small muted">${fo && fo.status === 'offered' ? 'Waiting for them to accept. You will see it here and on the board.' : t.farmout.done ? 'Completed by the partner.' : 'They dispatch it. Status, chauffeur and vehicle update here, and your passenger gets texts from you.'}</p>
              <div class="row">${fo ? '<button class="btn sm" type="button" id="te-takeback">Take it back</button>' : ''}<button class="btn sm" type="button" id="te-msgpartner" data-partner="${t.farmout.toCompanyId}">Message them</button></div>
            </div>` : ''}
            ${t.farmIn ? `<div class="sidebox partnerbox in"><span class="label">From a partner</span><b>${esc(t.farmIn.fromName)}</b>
              <dl class="kv small"><dt>Their ref</dt><dd class="mono">${esc(t.farmIn.fromRef)}</dd><dt>They pay you</dt><dd class="num">${money(t.price.total)}</dd>${t.farmIn.fromPhone ? `<dt>Office</dt><dd class="mono">${esc(t.farmIn.fromPhone)}</dd>` : ''}</dl>
              <p class="small muted">Texts to the passenger come from ${esc(t.farmIn.fromName)}. Your driver should not collect payment.</p>
              ${!noAssign ? `<div class="row"><input class="input grow" id="te-hbreason" placeholder="Reason (optional)"><button class="btn sm danger" type="button" id="te-handback">Hand it back</button></div>` : ''}
              <button class="btn sm" type="button" id="te-msgpartner" data-partner="${t.farmIn.fromCompanyId}">Message them</button>
            </div>` : ''}
            ${t.noShowAsk && t.status === 'arrived' ? `<div class="sidebox nsask stack"><b>No-show to confirm</b><p class="small">${esc(t.noShowAsk.by)} waited ${t.noShowAsk.waitedMin} min and can't find ${esc(t.passengerName || 'the passenger')}.${t.noShowAsk.note ? ` “${esc(t.noShowAsk.note)}”` : ''}</p>
              <div class="row"><button class="btn sm danger" type="button" id="te-nsyes">Confirm no-show</button><button class="btn sm" type="button" id="te-nsno">Keep waiting</button></div></div>` : ''}
            ${!t.farmout || t.farmout.done ? `<div class="sidebox"><div class="spread"><span class="label">Status</span>${pill(t)}</div>${t.status === 'cancelled' && t.cancel ? `<p class="small" style="margin:0"><b>Cancelled by:</b> ${esc(t.cancel.who)}${t.cancel.by && t.cancel.by !== t.cancel.who && !t.cancel.staff ? ` (${esc(t.cancel.by)})` : ''}<br><b>Reason:</b> ${esc(t.cancel.reason || '-')}<br><span class="faint">${esc(fmtDT(t.cancel.at))}${t.cancel.staff && t.cancel.by ? ` · entered by ${esc(t.cancel.by)}` : ''}</span></p>` : ''}
              ${t.status === 'assigned' && t.offer && t.driver ? `<p class="small offertag">Waiting for ${esc(t.driver.name)} to accept · ${minsLeft(t.offer.expiresAt)} min left</p>` : ''}
              ${t.special && t.special.items.length ? `<div class="spbox ${t.special.pending ? 'need' : ''}"><b>Special requests</b><ul>${t.special.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><span class="small ${t.special.ackAt ? 'spok' : ''}">${t.special.ackAt ? `✓ Confirmed by ${esc(t.special.ackBy || 'the driver')}, ${esc(fmtDT(t.special.ackAt))}` : t.driver ? `Not confirmed by ${esc(t.driver.name)} yet${t.special.changed ? ' after the change' : ''}.` : 'No driver yet. The driver must confirm these.'}</span></div>` : ''}
              ${t.status === 'confirmed' && t.needsDriver ? `<p class="small needtag">Needs a driver: ${esc(t.needsDriver.why)}</p>` : ''}
              ${canSuggest ? '<div id="te-suggest" class="suggest"><p class="small faint">Finding the best drivers…</p></div>' : ''}
              <label class="field"><span>Driver</span><select id="te-driver" ${noAssign ? 'disabled' : ''}><option value="">Unassigned</option>${drivers.filter((d) => d.active).map((d) => `<option value="${d.id}" ${t.driverId === d.id ? 'selected' : ''}>${esc(d.name)}${d.available ? '' : ' (off duty)'}</option>`).join('')}</select></label>
              <label class="field"><span>Vehicle</span><select id="te-vehicle" ${noAssign ? 'disabled' : ''}><option value="">Best free vehicle</option>${vehicles.filter((x) => x.status !== 'retired').map((x) => `<option value="${x.id}" ${t.vehicleId === x.id ? 'selected' : ''}>${esc(x.name)} · ${esc(x.type)} · ${x.capacity} seats${x.status === 'maintenance' ? ' (in the shop)' : ''}</option>`).join('')}</select></label>
              ${noAssign ? '' : '<button class="btn primary" type="button" id="te-assign">Save assignment</button>'}
              <label class="field"><span>Change status by hand</span><select id="te-status">${Object.entries(C.STATUS_LABELS).map(([k, l]) => `<option value="${k}" ${t.status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
              <button class="btn primary" type="button" id="te-setstatus" style="font-weight:800;width:100%">Update status</button>
              ${['accepted', 'en_route', 'arrived'].includes(t.status) && !t.farmout ? '<button class="btn sm danger" type="button" id="te-noshow">Passenger no-show</button>' : ''}
              <button class="btn sm" type="button" id="te-sheet">Print trip sheet</button>
              ${t.status !== 'cancelled' ? '<button class="btn sm" type="button" id="te-confirm">Resend confirmation</button>' : ''}
              ${t.status === 'completed' || t.payment.status === 'paid' ? '<button class="btn sm" type="button" id="te-receipt">Receipt</button>' : ''}
              ${t.status === 'completed' && !t.farmIn && !t.affIn ? '<button class="btn sm" type="button" id="te-extra">Invoice extra charges / gratuity</button>' : ''}
              ${(t.extraInvoices || []).map((x) => `<div class="spread small"><span>${esc(x.what)} <button type="button" class="linkbtn" data-xinv="${esc(x.id)}">${esc(x.number)}</button></span><span class="num">${money(x.total)} · ${x.status === 'paid' ? 'Paid' : 'Not paid'}</span></div>`).join('')}
              ${t.driver && t.driver.phone && t.driverId ? '<div class="grid2"><button class="btn sm" type="button" id="te-calldrv">Call driver</button><button class="btn sm" type="button" id="te-textdrv">Text driver</button></div>' : ''}
              ${t.passengerPhone ? '<div class="grid2"><button class="btn sm" type="button" id="te-callpax">Call passenger</button><button class="btn sm" type="button" id="te-text">Text passenger</button></div>' : ''}
              ${(t.chat || []).length ? '<button class="btn sm" type="button" id="te-chat">Passenger and driver messages (' + t.chat.length + ')</button>' : ''}
              ${canFarm ? '<button class="btn sm" type="button" id="te-farm">Send to a partner company</button><button class="btn sm" type="button" id="te-affsend">Send to an outside affiliate</button><button class="btn sm" type="button" id="te-post">Post to city board</button>' : ''}
              ${t.netPost && ['open', 'closed'].includes(t.netPost.status) ? `<p class="small muted" style="margin:0">On the ${esc(t.netPost.label)} trip board${t.netPost.status === 'closed' ? ': prices are in, choose one' : ''}. <button class="linkbtn small" type="button" id="te-board">Open trip board</button></p>` : ''}
            </div>` : ''}
            ${t.live ? `<div class="sidebox"><span class="label">Live tracking</span><div id="te-live">${trackMap(t.live, t.pickup)}</div>${t.trackToken ? `<p class="small faint">Passenger link: <span class="mono">#track.${esc(t.trackToken)}</span></p>` : ''}</div>` : ''}
            ${f ? `<div class="sidebox"><span class="label">Flight</span>${flightBox(f)}
              ${t.pickupAt !== t.scheduledPickupAt ? `<p class="small muted">Pickup moved from ${esc(fmtTime(t.scheduledPickupAt))} to ${esc(fmtTime(t.pickupAt))}.</p>` : ''}
              ${canApply ? `<button class="btn sm" type="button" id="te-applyflight">Move pickup to ${esc(fmtTime(f.suggestedPickup))}</button>` : ''}</div>` : ''}
            <div class="sidebox"><div class="spread"><span class="label">Price</span><b class="num" style="font-size:20px">${money(t.price.total)}</b></div>
              <div class="small">${quoteLines(t.price)}</div>
              ${t.pay ? cardBox(t) : ''}
              <div class="spread" ${t.pay ? 'hidden' : ''}><span>${payPill(t)}</span>
                ${t.account && t.status !== 'cancelled' ? `<span class="small muted">${t.account.invoice ? `On invoice <button type="button" class="linkbtn" id="te-inv">${esc(t.account.invoice.number)}</button> (${t.account.invoice.status === 'open' ? (t.account.invoice.sentAt ? `sent ${esc(new Date(t.account.invoice.sentAt).toLocaleDateString())}${t.account.invoice.sentTo ? ' to ' + esc(t.account.invoice.sentTo) : ''}` : 'not sent yet') : esc(t.account.invoice.status)})` : t.status === 'completed' ? `Goes on the next ${esc(t.account.name)} invoice` : `Billed to ${esc(t.account.name)}`}</span>` : t.status === 'cancelled' ? '' : t.invoice && t.invoice.status === 'open' ? `<span class="small muted">Invoice <b>${esc(t.invoice.number)}</b> ${t.invoice.sentAt ? `sent ${esc(new Date(t.invoice.sentAt).toLocaleDateString())}${t.invoice.sentTo ? ' to ' + esc(t.invoice.sentTo) : ''}` : 'not sent yet'}</span>` : t.status === 'cancelled' ? '' : t.payment.status === 'paid' ? '<button class="btn sm" type="button" data-pay="unpaid">Mark unpaid</button>' : `<div class="row"><button class="btn sm" type="button" data-pay="card">Card</button><button class="btn sm" type="button" data-pay="cash">Cash</button><button class="btn sm" type="button" data-pay="invoice">Invoice</button></div>`}</div>
            </div>
            <div class="sidebox"><span class="label">History</span><ul class="timeline">${t.history.slice().reverse().map((h) => `<li><span class="mono">${esc(fmtDT(h.at))}</span><span>${esc(C.STATUS_LABELS[h.status] || HIST_LABELS[h.status] || h.status)}${h.by ? ' · ' + esc(h.by) : ''}${h.note ? ' · ' + esc(h.note) : ''}</span></li>`).join('')}</ul></div>
            ${t.rating ? `<div class="sidebox"><span class="label">Customer rating</span><span class="stars">${stars(t.rating.stars)}</span>${t.rating.comment ? `<p class="small">${esc(t.rating.comment)}</p>` : ''}</div>` : ''}
            ${!closed ? `<div class="sidebox" id="te-cxbox"><span class="label">Cancel this trip</span>
              <label class="field"><span>Who is cancelling?</span><select id="te-cxwho" class="input"><option value="">Choose</option>${(C.CANCEL_WHO || []).map((w) => `<option>${esc(w)}</option>`).join('')}</select></label>
              <label class="field"><span>Reason for cancelling</span><textarea id="te-cxwhy" class="input" rows="2" maxlength="300"></textarea></label>
              ${t.pay && t.cancelTerms && t.cancelTerms.fee ? `<label class="check small"><input type="checkbox" id="te-keepfee"> <span>Keep the ${money(t.cancelTerms.fee)} late-cancellation fee (free cancellation ended ${esc(fmtDT(t.cancelTerms.freeUntil))}). Otherwise the card is refunded in full.</span></label>` : ''}
              <div id="te-cxerr"></div>
              <button class="btn danger" type="button" id="te-cancel">Cancel this trip</button></div>` : ''}
            ${t.series ? `<div class="sidebox"><span class="label">Repeating ride</span><p class="small">Ride ${t.series.n} of ${t.series.of}, every ${esc(t.series.days.map((d) => d[0].toUpperCase() + d.slice(1, 3)).join(', '))} until ${esc(fmtDay(t.series.until))}.</p>${!closed ? '<button class="btn sm" type="button" id="te-cancelseries">Cancel this and all later rides</button>' : ''}</div>` : ''}
          </div></div>`,
      });
      const reopen = () => { m._onClose = null; closeModal(); tripModal(id, done); };
      if (t.live) {
        const timer = setInterval(async () => {
          const box = $('#te-live', m);
          if (!box || !m.isConnected) return clearInterval(timer);
          try { const x = await api('dispatch.trip', { id }); box.innerHTML = x.live ? trackMap(x.live, x.pickup) : '<p class="small muted">Tracking ended.</p>'; } catch (e) { clearInterval(timer); }
        }, 5000);
      }
      addressAutocomplete($('#te-pickup', m), session.company.slug);
      addressAutocomplete($('#te-dropoff', m), session.company.slug);
      let force = false;
      const fb = $('#te-force', m);
      if (fb) fb.onclick = () => {
        if (!confirm('Force save this ride now?\n\nThis skips the address, flight and seat checks. The driver gets a text with the change.')) return;
        force = true; $('#te-form', m).requestSubmit();
      };
      // The patch the form would save; also used for the price preview.
      const tePatch = (form) => {
        const fd = formData(form);
        const { adjAmount, adjReason, ...f2 } = fd;
        f2.adjustment = { amount: adjAmount, reason: adjReason };
        if (f2.pickupAt) f2.pickupAt = atLocal(f2.pickupAt).toISOString();
        // Older trips only have a stop count; keep it until stops are typed in.
        if (!String(f2.stopList || '').trim() && t.stops && !(t.stopList || []).length) { delete f2.stopList; delete f2.stopWaits; }
        // An invoiced trip keeps its price and account; time, places and passenger can still change.
        if (t.invoiceId) { for (const k of ['priceOverride', 'customGratPct', 'adjustment', 'waitMin', 'tolls', 'milesOverride', 'accountId', 'waiveExtras']) delete f2[k]; }
        return f2;
      };
      // Transfer <-> By the hour: show the new price before saving, and offer to
      // charge or refund the difference on a paid card.
      const sp = $('#te-svcprice', m);
      let spN = 0, spTimer = null, spCard = true;
      const svcPreview = () => { clearTimeout(spTimer); spTimer = setTimeout(async () => {
        const form = $('#te-form', m), my = ++spN;
        const svc = $('#te-service', m).value, hrs = Number($('#te-hours', m).value) || 0;
        if (svc === t.service && (svc !== 'hourly' || hrs === t.hours)) { sp.hidden = true; sp.innerHTML = ''; return; }
        if (svc !== 'hourly' && !$('#te-dropoff', m).value.trim()) { sp.hidden = false; sp.innerHTML = '<p class="small warnbox">Enter the drop-off to see the transfer price.</p>'; return; }
        try {
          const r = await api('dispatch.previewTrip', { id, patch: tePatch(form) });
          if (my !== spN) return;
          const d = r.diff, same = Math.abs(d) < 0.01;
          sp.hidden = false;
          sp.innerHTML = `<div class="panel" style="padding:10px 14px"><div class="spread"><span class="muted">${svc === 'hourly' ? `By the hour, ${esc(hrs)} h` : 'Transfer'}: new price</span><b class="num">${money(r.price.total)}</b></div>
            <div class="small muted">Now ${money(r.now)}. ${same ? 'Same price.' : d > 0 ? `${money(d)} more.` : `${money(-d)} less.`}</div>
            ${r.fareCharged && !same ? `<label class="check small" style="margin-top:6px"><input type="checkbox" id="te-settle" ${spCard ? 'checked' : ''}> <span>${d > 0 ? `Charge the ${money(d)} difference to the card on file when I save` : `Refund the ${money(-d)} difference to the card when I save`}</span></label>` : ''}</div>`;
          const cb = $('#te-settle', sp); if (cb) cb.onchange = () => { spCard = cb.checked; };
        } catch (err) { if (my === spN) { sp.hidden = false; sp.innerHTML = `<p class="small bad">${esc(err.message)}</p>`; } }
      }, 350); };
      $('#te-service', m).addEventListener('change', (e) => {
        const h = e.target.value === 'hourly';
        $('#te-hours-box', m).hidden = !h;
        $('#te-drop-label', m).textContent = h ? 'Drop-off (optional)' : 'Drop-off';
        if (h && !(Number($('#te-hours', m).value) > 0)) $('#te-hours', m).value = (ui.info && ui.info.rates && ui.info.rates.minHours) || 3;
      });
      ['#te-service', '#te-hours', '#te-dropoff', '#te-pickup', '#te-vtype'].forEach((sel) => { const el = $(sel, m); if (el) { el.addEventListener('change', svcPreview); el.addEventListener('input', svcPreview); } });
      $('#te-form', m).onsubmit = async (e) => {
        e.preventDefault();
        const useForce = force; force = false;
        const f2 = tePatch(e.target);
        await busy($('button[type=submit]', e.target), async () => {
          try { const r = await api('dispatch.updateTrip', { id, patch: f2, force: useForce, settleCard: spCard }); toast(`${useForce ? 'Force saved' : 'Trip saved'}. Total ${money(r.price.total)}.`); reopen(); } catch (err) { showErr($('#te-err', m), err); }
        });
      };
      const as = $('#te-assign', m);
      if (as) as.onclick = () => busy(as, async () => {
        try { const r = await api('dispatch.assign', { id, driverId: $('#te-driver', m).value || null, vehicleId: $('#te-vehicle', m).value || null }); r.driver ? warnToast(r, `Assigned to ${r.driver.name}.`) : toast('Unassigned.'); reopen(); } catch (err) { toast(err.message, true); }
      });
      const sg = $('#te-suggest', m);
      if (sg) api('dispatch.suggest', { id }).then((list) => {
        const top = list.slice(0, 4);
        const anyOk = top.some((r) => r.ok);
        sg.innerHTML = `<div class="spread"><span class="label">Best drivers for this trip</span>${anyOk ? '<button class="btn sm primary" type="button" id="te-auto">Auto-assign</button>' : ''}</div>
          ${anyOk ? '' : '<p class="small needtag">Nobody is free for this trip. Clear a conflict below or send it to a partner company.</p>'}
          ${top.map((r, i) => `<div class="sg ${r.ok ? '' : 'no'}"><div class="grow"><b>${i + 1}. ${esc(r.name)}</b>${t.driverId === r.driverId ? ' <span class="pill s-assigned">current</span>' : ''}
            <div class="small muted">${r.miles} mi away (${esc(r.from)}) · about ${r.minutes} min${r.vehicle ? ' · ' + esc(r.vehicle) : ''}</div>
            ${r.warnings.length ? `<div class="small ${r.ok ? 'faint' : 'bad'}">${r.warnings.map(esc).join(' ')}</div>` : ''}</div>
            ${r.ok && t.driverId !== r.driverId ? `<button class="btn sm" type="button" data-pick="${r.driverId}" data-veh="${r.vehicleId || ''}">Assign</button>` : ''}</div>`).join('') || '<p class="small faint">No drivers yet.</p>'}`;
        $$('[data-pick]', sg).forEach((b) => { b.onclick = () => busy(b, async () => {
          try { const r = await api('dispatch.assign', { id, driverId: b.dataset.pick, vehicleId: b.dataset.veh || null }); warnToast(r, `Sent to ${r.driver.name}.`); reopen(); } catch (err) { toast(err.message, true); }
        }); });
        const au = $('#te-auto', sg);
        if (au) au.onclick = () => busy(au, async () => {
          try { const r = await api('dispatch.autoAssign', { id }); toast(`Sent to ${r.driver.name}, ${r.picked.miles} mi away. Waiting for them to accept.`); reopen(); } catch (err) { toast(err.message, true); }
        });
      }).catch(() => { sg.innerHTML = ''; });
      const ti = $('#te-inv', m); if (ti) ti.onclick = () => invoiceModal(t.account.invoice.id, reopen);
      const ap = $('#te-applyflight', m);
      if (ap) ap.onclick = () => busy(ap, async () => { try { await api('dispatch.applyFlight', { id }); toast('Pickup moved. Driver and passenger told.'); reopen(); } catch (err) { toast(err.message, true); } });
      const tf = $('#te-farm', m); if (tf) tf.onclick = () => { m._onClose = null; closeModal(); farmModal(t, () => tripModal(id, done)); };
      const tas = $('#te-affsend', m); if (tas) tas.onclick = () => { m._onClose = null; closeModal(); affOfferModal(t, () => tripModal(id, done)); };
      const tal = $('#te-afflink', m); if (tal) tal.onclick = async () => { try { await navigator.clipboard.writeText(tal.dataset.link); toast('Their trip link is copied.'); } catch (e) { toast(`Their trip link: ${tal.dataset.link}`, false, 9000); } };
      [['#te-xok', true], ['#te-xno', false]].forEach(([sel, ok]) => { const b = $(sel, m); if (b) b.onclick = () => busy(b, async () => { try { await api('aff.approveExtras', { id: t.farmout.id, approve: ok }); toast(ok ? 'Extras approved and added to the fare.' : 'Extras not approved.'); reopen(); } catch (err) { toast(err.message, true); } }); });
      const aok = $('#te-ainok', m); if (aok) aok.onclick = () => busy(aok, async () => { try { await api('aff.inAnswer', { id, accept: true }); toast(`Accepted. We emailed ${t.affIn.name} your confirmation. Assign a driver.`); reopen(); } catch (err) { toast(err.message, true); } });
      const ano = $('#te-ainno', m); if (ano) ano.onclick = () => {
        if (!ano.dataset.armed) { ano.dataset.armed = '1'; ano.textContent = 'Click again to decline'; return; }
        busy(ano, async () => { try { await api('aff.inAnswer', { id, accept: false, reason: $('#te-ainreason', m).value }); toast(`Declined. We told ${t.affIn.name}.`); closeModal(); } catch (err) { toast(err.message, true); } });
      };
      const tp = $('#te-post', m); if (tp) tp.onclick = () => { m._onClose = null; closeModal(); postModal(t, () => tripModal(id, done)); };
      const tbd = $('#te-board', m); if (tbd) tbd.onclick = () => { netState.sub = 'board'; m._onClose = null; closeModal(); go2('network'); };
      const tb = $('#te-takeback', m); if (tb) tb.onclick = () => {
        if (!tb.dataset.armed) { tb.dataset.armed = '1'; tb.textContent = 'Click again to take it back'; return; }
        busy(tb, async () => { try { await api(t.farmout.outside ? 'aff.takeBack' : 'network.cancelOffer', { id: t.farmout.id }); toast(`${t.ref} is back with you. Assign a driver.${t.farmout.outside ? ` We told ${t.farmout.toName}.` : ''}`); reopen(); } catch (err) { toast(err.message, true); } });
      };
      const hb = $('#te-handback', m); if (hb) hb.onclick = () => {
        if (!hb.dataset.armed) { hb.dataset.armed = '1'; hb.textContent = 'Click again to hand back'; return; }
        busy(hb, async () => { try { await api('network.handBack', { tripId: id, reason: $('#te-hbreason', m).value }); toast(`Handed back to ${t.farmIn.fromName}.`); closeModal(); } catch (err) { toast(err.message, true); } });
      };
      const tx = $('#te-text', m); if (tx) tx.onclick = () => { inboxOpen = { tripId: t.id }; m._onClose = null; closeModal(); go2('inbox'); };
      const tdc = $('#te-calldrv', m); if (tdc) tdc.onclick = () => { m._onClose = null; officeCall(tdc, { driverTrip: t.id, fallback: t.driver.phone }, t.driver.name.split(' ')[0]); };
      const tdt = $('#te-textdrv', m); if (tdt) tdt.onclick = () => { inboxOpen = { key: t.driver.phone }; m._onClose = null; closeModal(); go2('inbox'); };
      const tpc = $('#te-callpax', m); if (tpc) tpc.onclick = () => { m._onClose = null; officeCall(tpc, { tripId: t.id, fallback: t.passengerPhone }, (t.passengerName || 'the passenger').split(' ')[0]); };
      const tch = $('#te-chat', m); if (tch) tch.onclick = () => openModal({ title: `${t.ref} · passenger and driver`, body: `<div class="ib-msgs">${t.chat.map((x) => `<div class="bub ${x.from === 'driver' ? 'out' : 'in'}"><div class="bt">${esc(x.body)}</div><div class="bm">${x.from === 'driver' ? 'Driver' : 'Passenger'} ${esc(x.name || '')} · ${esc(fmtDT(x.at))}</div></div>`).join('')}</div>`, onClose: () => tripModal(id, done) });
      const mp = $('#te-msgpartner', m); if (mp) mp.onclick = () => { netState.sub = 'messages'; netState.partner = mp.dataset.partner; m._onClose = null; closeModal(); go2('network'); };
      // Resend confirmation: to the passenger, to another person, or both.
      const rc = $('#te-confirm', m); if (rc) rc.onclick = () => {
        const canText = !!t.passengerPhone && t.smsOk !== false;
        m._onClose = null;
        const cm2 = openModal({ title: `Send confirmation ${t.ref}`, onClose: () => tripModal(id, done),
          body: `<form id="cf-form" class="stack" novalidate>
            <label class="check"><input type="checkbox" name="toPassenger" ${t.passengerEmail || canText ? 'checked' : 'disabled'}><span>Passenger: ${esc([t.passengerEmail, canText ? t.passengerPhone : ''].filter(Boolean).join(' and ') || 'no email or mobile on this reservation')}</span></label>
            <label class="field"><span>Also email the confirmation to (optional)</span><input name="also" type="text" inputmode="email" autocomplete="off" placeholder="assistant@example.com"><span class="hint">Another person, for example an assistant or the person who pays. For more than one, put a comma between the emails. The passenger's email on the reservation stays the same.</span></label>
            ${t.passengerPhone ? `<label class="check"><input type="checkbox" name="textIt"><span>The customer asked for it by text: text it to ${esc(t.passengerPhone)}${t.smsOk === false ? '<br><span class="hint">This passenger did not tick the texts box. Tick this only when they asked you for a text. It sends this one text.</span>' : ''}</span></label>` : ''}
            <div id="cf-err"></div></form>`,
          footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="cf-go">Send confirmation</button>' });
        $('[data-close]', cm2).onclick = closeModal;
        $('#cf-go', cm2).onclick = (e) => busy(e.currentTarget, async () => {
          const fd = formData($('#cf-form', cm2));
          try { const r = await api('dispatch.resendConfirmation', { id, toPassenger: !!fd.toPassenger, also: fd.also, textIt: !!fd.textIt }); toast(`Confirmation sent to ${r.sent.join(' and ')}.`); closeModal(); } catch (err) { showErr($('#cf-err', cm2), err); }
        });
      };
      $$('[data-grp]', m).forEach((b) => { b.onclick = () => { m._onClose = null; closeModal(); tripModal(b.dataset.grp, done); }; });
      const xb = $('#te-extra', m); if (xb) xb.onclick = () => { m._onClose = null; closeModal(); extraInvoiceModal(t, () => tripModal(id, done)); };
      $$('[data-xinv]', m).forEach((b) => { b.onclick = () => { m._onClose = null; closeModal(); invoiceModal(b.dataset.xinv, () => tripModal(id, done)); }; });
      const rcb = $('#te-receipt', m); if (rcb) rcb.onclick = () => { m._onClose = null; receiptModal(t, 'dispatch.sendReceipt', () => tripModal(id, done)); };
      const rt = $('#te-return', m); if (rt) rt.onclick = () => returnModal(t, (r) => { m._onClose = null; closeModal(); toast(`Return trip ${r.ref} booked. We sent ${r.passengerName || 'the passenger'} a confirmation.${r.landingTrip ? ` The pickup where they land is ${r.landingTrip.ref}.` : ''}`); tripModal(r.id, done); });
      const shb = $('#te-sheet', m); if (shb) shb.onclick = () => printSheets([t], `${t.ref}, ${fmtDate(t.pickupAt)}`);
      const nsb = $('#te-noshow', m); if (nsb) nsb.onclick = () => noShowModal(t, 'dispatch.noShow', reopen);
      const nsy = $('#te-nsyes', m); if (nsy) nsy.onclick = () => noShowModal(t, 'dispatch.noShow', reopen);
      const nsn = $('#te-nsno', m); if (nsn) nsn.onclick = () => busy(nsn, async () => { try { await api('dispatch.noShowNo', { id: t.id }); toast(`Told the driver to keep waiting on ${t.ref}.`); reopen(); } catch (err) { toast(err.message, true); } });
      const ss = $('#te-setstatus', m); if (ss) ss.onclick = (e) => $('#te-status', m).value === 'cancelled' && t.status !== 'cancelled' && $('#te-cxbox', m) ? (toast('Fill in who is cancelling and the reason, then press Cancel this trip.'), $('#te-cxbox', m).scrollIntoView({ block: 'center' }), $('#te-cxwho', m).focus()) : busy(e.currentTarget, async () => {
        try { await api('dispatch.setStatus', { id, status: $('#te-status', m).value }); toast('Status updated.'); reopen(); } catch (err) { toast(err.message, true); }
      });
      const cc = $('#te-charge', m); if (cc) cc.onclick = (e) => busy(e.currentTarget, async () => {
        try { const r = await api('dispatch.chargeCard', { id }); const p = r.pay; toast(p.failed ? `The card was declined: ${p.failed.error}.` : p.pending ? 'Charging the card now.' : 'Card updated.', !!p.failed); reopen(); } catch (err) { toast(err.message, true); }
      });
      const cl = $('#te-cardlink', m); if (cl) cl.onclick = (e) => busy(e.currentTarget, async () => {
        try { await api('dispatch.sendCardLink', { id }); toast('Card link sent to the passenger.'); reopen(); } catch (err) { toast(err.message, true); }
      });
      $$('[data-pay]', m).forEach((b) => { b.onclick = () => busy(b, async () => {
        try { await api('dispatch.markPaid', b.dataset.pay === 'unpaid' ? { id, unpaid: true } : { id, method: b.dataset.pay }); toast('Payment updated.'); reopen(); } catch (err) { toast(err.message, true); }
      }); });
      // Who is cancelling and why: both needed before a cancel goes through.
      const cxRead = () => {
        const who = ($('#te-cxwho', m) || {}).value || '', reason = (($('#te-cxwhy', m) || {}).value || '').trim(), err = $('#te-cxerr', m);
        const bad = !who ? 'Choose who is cancelling.' : !reason ? 'Write the reason for cancelling.' : '';
        if (bad) { showErr(err, bad); $('#te-cxbox', m).scrollIntoView({ block: 'center' }); ($(!who ? '#te-cxwho' : '#te-cxwhy', m) || {}).focus?.(); return null; }
        if (err) err.innerHTML = '';
        return { cancelBy: who, reason, keepFee: !!($('#te-keepfee', m) || {}).checked };
      };
      const cs = $('#te-cancelseries', m);
      if (cs) cs.onclick = () => {
        const r = cxRead(); if (!r) return;
        if (!cs.dataset.armed) { cs.dataset.armed = '1'; cs.textContent = 'Click again to cancel the rest of the series'; return; }
        busy(cs, async () => { try { const n = await api('dispatch.cancelSeries', { id, ...r }); toast(`Cancelled ${n} ride${n === 1 ? '' : 's'}. The passenger has been told.`); closeModal(); } catch (err) { toast(err.message, true); } });
      };
      const cx = $('#te-cancel', m);
      if (cx) cx.onclick = () => {
        const r = cxRead(); if (!r) return;
        if (!cx.dataset.armed) { cx.dataset.armed = '1'; cx.textContent = 'Click again to cancel the trip'; return; }
        busy(cx, async () => { try { await api('dispatch.setStatus', { id, status: 'cancelled', ...r }); toast(`${t.ref} cancelled. The passenger has been told.`); closeModal(); } catch (err) { toast(err.message, true); } });
      };
    }

    // Network: send trips to partner companies -------------------------------
    async function farmModal(t, back) {
      let partners;
      try { partners = await api('network.partnersFor', { tripId: t.id }); } catch (e) { return toast(e.message, true); }
      const suggested = Math.round(t.price.total * ((C.DEFAULT_AUTOFARM && C.DEFAULT_AUTOFARM.ratePct) || 87.5)) / 100;
      const m = openModal({
        title: `Send ${t.ref} to a partner`, onClose: back,
        body: partners.length ? `<form id="fm" class="stack" novalidate>
          <p class="small muted">${esc(fmtDT(t.pickupAt))} · ${esc(t.vehicleType)} · ${t.passengers} pax · ${esc(t.pickup)}${t.dropoff ? ' → ' + esc(t.dropoff) : ''}</p>
          <div class="field"><span>Partner company</span><div class="stack" style="gap:8px">${partners.map((p, i) => `<label class="partnerpick"><input type="radio" name="toCompanyId" value="${p.id}" ${i === 0 ? 'checked' : ''}>
            <span class="grow"><b>${esc(p.name)}</b><span class="small muted">${esc(p.areas || p.region)}</span>
              <span class="small faint">${p.vehicleTypes.map((v) => `${v.count} ${esc(v.type)}`).join(', ') || 'No vehicles listed'}${p.acceptRate != null ? ` · accepts ${p.acceptRate}% of offers` : ''}</span></span>
            ${p.fits ? '<span class="pill s-on_board">Has a ' + esc(t.vehicleType) + '</span>' : '<span class="pill off">No ' + esc(t.vehicleType) + '</span>'}</label>`).join('')}</div></div>
          <div class="grid2"><label class="field"><span>You pay them ($)</span><input id="fm-rate" name="rate" type="number" min="1" step="1" value="${suggested}"><span class="hint" id="fm-keep"></span></label>
            <div class="field"><span>Customer pays you</span><b class="num" style="font-size:20px;padding-top:6px">${money(t.price.total)}</b></div></div>
          <label class="field"><span>Note for them</span><textarea id="fm-note" name="note" placeholder="Why you're sending it, passenger preferences, sign name…"></textarea></label>
          <p class="note small">Your passenger keeps dealing with you. The partner sees the trip, passenger name and phone, but not the customer's email or your price.</p>
          <div id="fm-err"></div></form>` : '<p class="muted">No other companies have joined the network yet.</p>',
        footer: partners.length ? '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="fm-send">Send offer</button>' : '<button class="btn" type="button" data-close>Close</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      if (!partners.length) return;
      const keep = () => { const r = +$('#fm-rate', m).value || 0; $('#fm-keep', m).textContent = `You keep ${money(t.price.total - r)} (${t.price.total ? Math.round((t.price.total - r) / t.price.total * 100) : 0}%).`; };
      $('#fm-rate', m).oninput = keep; keep();
      $('#fm-send', m).onclick = (e) => busy(e.currentTarget, async () => {
        try {
          const f = formData($('#fm', m));
          const r = await api('network.offer', { tripId: t.id, ...f });
          toast(`${t.ref} offered to ${r.partnerName}. You'll see their answer on the board.`);
          closeModal();
        } catch (err) { showErr($('#fm-err', m), err); }
      });
    }

    // Outside affiliates: companies not on the platform (Limo Anywhere and others).
    async function netOutside(host, d, redraw) {
      let a;
      try { a = await api('aff.list'); } catch (e) { return showErr(host, e); }
      const st = (r) => `<span class="pill ${({ offered: 's-assigned', accepted: 's-en_route', completed: 's-completed', declined: 's-cancelled', expired: 'off', cancelled: 'off' })[r.status] || ''}">${esc(r.statusLabel)}</span>`;
      host.innerHTML = `
        <div class="spread" style="margin-bottom:10px;align-items:flex-start"><p class="small muted" style="margin:0;max-width:680px">Companies not on ${esc(PLATFORM)}, for example ones on Limo Anywhere. Send them a trip from the trip window: they get an email with a link to accept, add the chauffeur and press On the way, Arrived and Done. They send you trips with their own private link. No login for them.</p>
          ${P.bookings ? '<button class="btn primary" type="button" id="oa-add">Add affiliate</button>' : ''}</div>
        ${a.affiliates.length ? `<div class="tablewrap"><table><thead><tr><th>Company</th><th>Dispatch</th><th>Areas</th><th class="r">Pay</th><th class="r">Sent</th><th class="r">Received</th><th class="r">You owe</th><th></th></tr></thead><tbody>
          ${a.affiliates.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="small faint">${esc(x.software || '')}</div></td>
            <td class="small">${esc(x.email)}${x.phone ? `<div class="mono">${esc(x.phone)}</div>` : ''}</td><td class="small">${esc(x.cities || '')}</td>
            <td class="r num">${x.payPct}%</td><td class="r num">${x.sent}</td><td class="r num">${x.received}</td>
            <td class="r num">${money(x.owed)}${x.owed > 0 && P.pay !== false ? `<div><button class="linkbtn small" type="button" data-settle="${x.id}">Mark paid</button></div>` : ''}</td>
            <td class="r"><div class="row" style="justify-content:flex-end;gap:6px;flex-wrap:nowrap"><button class="btn sm" type="button" data-sendlink="${x.id}">Email their link</button><button class="btn sm" type="button" data-copylink="${esc(x.sendLink)}">Copy link</button><button class="btn sm" type="button" data-edit="${x.id}">Edit</button></div></td></tr>`).join('')}</tbody></table></div>`
          : '<div class="panel muted">No outside affiliates yet. Add one with their company name and dispatch email.</div>'}
        <span class="label" style="display:block;margin-top:22px">Trips you sent them</span>
        ${a.offers.length ? `<div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Pickup</th><th>Trip</th><th>Affiliate</th><th>Status</th><th>Chauffeur</th><th class="r">You pay</th><th></th></tr></thead><tbody>
          ${a.offers.map((r) => `<tr><td class="mono small">${r.pickupAt ? esc(fmtDT(r.pickupAt)) : ''}</td><td class="mono small">${esc(r.ref)}</td>
            <td>${esc(r.toName)}${r.confirmNo ? `<div class="mono small faint">Their # ${esc(r.confirmNo)}</div>` : ''}</td>
            <td>${st(r)}${r.status === 'accepted' && r.tripStatus ? `<div class="small faint">${esc(C.STATUS_LABELS[r.tripStatus] || '')}</div>` : ''}${r.status === 'offered' && r.answerBy ? `<div class="small faint">Answer by ${esc(fmtTime(r.answerBy))}</div>` : ''}${r.reason ? `<div class="small faint">${esc(r.reason)}</div>` : ''}${r.changeAt && !r.gotItAt && r.status === 'accepted' ? '<div class="small needtag">Change not seen yet</div>' : ''}${r.extras && !r.extras.approved && !r.extras.declined ? `<div class="small needtag">Extras ${money(r.extras.amount)} to approve</div>` : ''}</td>
            <td class="small">${r.chauffeur ? `${esc(r.chauffeur.name)}<div class="faint">${esc(r.chauffeur.vehicle || '')}${r.chauffeur.plate ? ' · ' + esc(r.chauffeur.plate) : ''}</div>` : '—'}</td>
            <td class="r num">${money(r.rate)}${r.settledAt ? '<div class="small faint">Paid</div>' : ''}</td><td class="r"><button class="linkbtn small" type="button" data-open="${r.tripId}">Open</button></td></tr>`).join('')}</tbody></table></div>`
          : '<p class="faint small" style="margin-top:8px">None yet. Open a trip and choose "Send to an outside affiliate".</p>'}
        <span class="label" style="display:block;margin-top:22px">Trips they sent you</span>
        ${a.incoming.length ? `<div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Pickup</th><th>From</th><th>Your trip</th><th>Status</th><th class="r">They pay you</th><th></th></tr></thead><tbody>
          ${a.incoming.map((r) => `<tr><td class="mono small">${esc(fmtDT(r.pickupAt))}</td><td>${esc(r.from)}${r.theirRef ? `<div class="mono small faint">Their # ${esc(r.theirRef)}</div>` : ''}</td>
            <td class="mono small">${esc(r.ref)}</td><td>${r.pending ? '<span class="pill s-assigned">Waiting for you</span>' : r.declined ? '<span class="pill s-cancelled">Declined</span>' : `<span class="pill s-${esc(r.status)}">${esc(C.STATUS_LABELS[r.status] || r.status)}</span>`}</td>
            <td class="r num">${money(r.total)}</td><td class="r">${r.pending && P.bookings ? `<button class="btn sm primary" type="button" data-inok="${r.id}">Accept</button> ` : ''}<button class="linkbtn small" type="button" data-open="${r.id}">Open</button></td></tr>`).join('')}</tbody></table></div>`
          : '<p class="faint small" style="margin-top:8px">None yet. Email them their link so they can send you trips.</p>'}`;
      const add = $('#oa-add', host); if (add) add.onclick = () => affModal(null, redraw);
      $$('[data-edit]', host).forEach((b) => { b.onclick = () => affModal(a.affiliates.find((x) => x.id === b.dataset.edit), redraw); });
      $$('[data-copylink]', host).forEach((b) => { b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copylink); toast('Their send-a-trip link is copied.'); } catch (e) { toast(`Their link: ${b.dataset.copylink}`, false, 9000); } }; });
      $$('[data-sendlink]', host).forEach((b) => { b.onclick = () => busy(b, async () => { try { await api('aff.sendLink', { id: b.dataset.sendlink }); toast('Emailed them their send-a-trip link.'); } catch (e) { toast(e.message, true); } }); });
      $$('[data-settle]', host).forEach((b) => { b.onclick = () => {
        if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Click again: paid in full'; return; }
        busy(b, async () => { try { const r = await api('aff.settle', { affId: b.dataset.settle }); toast(`Marked ${r.settled} trip${r.settled === 1 ? '' : 's'} as paid.`); redraw(); } catch (e) { toast(e.message, true); } });
      }; });
      $$('[data-inok]', host).forEach((b) => { b.onclick = () => busy(b, async () => { try { const t = await api('aff.inAnswer', { id: b.dataset.inok, accept: true }); toast(`Accepted ${t.ref}. We emailed them your confirmation.`); redraw(); } catch (e) { toast(e.message, true); } }); });
      $$('[data-open]', host).forEach((b) => { b.onclick = () => tripModal(b.dataset.open, redraw); });
    }
    function affModal(x, done) {
      const m = openModal({
        title: x ? `Edit ${x.name}` : 'Add an outside affiliate',
        body: `<form id="oa" class="stack" novalidate>
          <div class="grid2"><label class="field"><span>Company name</span><input name="name" maxlength="80" value="${esc(x ? x.name : '')}"></label>
            <label class="field"><span>Their dispatch software</span><input name="software" maxlength="40" list="oa-sw" value="${esc(x ? x.software : 'Limo Anywhere')}"><datalist id="oa-sw"><option>Limo Anywhere</option><option>Santa Cruz</option><option>Livery Coach</option><option>Moovs</option><option>Other</option></datalist></label></div>
          <div class="grid2"><label class="field"><span>Dispatch email</span><input name="email" type="email" maxlength="120" value="${esc(x ? x.email : '')}"><span class="hint">Trips are sent here.</span></label>
            <label class="field"><span>Dispatch phone <span class="faint">(optional)</span></span><input name="phone" type="tel" maxlength="30" value="${esc(x ? x.phone : '')}"><span class="hint">Gets a text with each trip.</span></label></div>
          <div class="grid2"><label class="field"><span>Cities or areas</span><input name="cities" maxlength="200" placeholder="Portland, Vancouver WA" value="${esc(x ? x.cities : '')}"></label>
            <label class="field"><span>Usual pay (% of your fare)</span><input name="payPct" type="number" min="1" max="100" step="0.5" value="${x ? x.payPct : 80}"></label></div>
          <label class="switch"><input type="checkbox" name="passengerMsgs" ${x && x.passengerMsgs ? 'checked' : ''}><span>On trips they send us, text their passenger too (off: only they get updates)</span></label>
          <label class="field"><span>Notes</span><textarea name="notes" maxlength="400">${esc(x ? x.notes : '')}</textarea></label>
          ${x ? `<div class="field"><span>Their send-a-trip link</span><div class="row"><input class="input grow mono small" id="oa-link" readonly value="${esc(x.sendLink)}"><button class="btn sm" type="button" id="oa-copy">Copy</button><button class="btn sm" type="button" id="oa-reset">New link</button></div><span class="hint">New link: the old one stops working.</span></div>` : ''}
          <div id="oa-err"></div></form>`,
        footer: `${x ? '<button class="btn danger" type="button" id="oa-del" style="margin-right:auto">Remove</button>' : ''}<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="oa-save">${x ? 'Save' : 'Add affiliate'}</button>`,
      });
      $('[data-close]', m).onclick = closeModal;
      $('#oa-save', m).onclick = (e) => busy(e.currentTarget, async () => {
        try {
          const f = formData($('#oa', m)); f.passengerMsgs = !!$('[name=passengerMsgs]', m).checked;
          const r = await api('aff.save', { ...f, id: x ? x.id : undefined });
          closeModal(); toast(x ? 'Saved.' : `${r.name} added. Email them their link so they can send you trips.`); done && done();
        } catch (err) { showErr($('#oa-err', m), err); }
      });
      const cp = $('#oa-copy', m); if (cp) cp.onclick = async () => { const inp = $('#oa-link', m); try { await navigator.clipboard.writeText(inp.value); toast('Link copied.'); } catch (e) { inp.select(); toast('Press Ctrl+C or ⌘C to copy.'); } };
      const rs = $('#oa-reset', m); if (rs) rs.onclick = () => {
        if (!rs.dataset.armed) { rs.dataset.armed = '1'; rs.textContent = 'Click again: old link stops'; return; }
        busy(rs, async () => { try { const r = await api('aff.resetKey', { id: x.id }); $('#oa-link', m).value = r.sendLink; x.sendLink = r.sendLink; rs.textContent = 'New link made'; toast('New link made. Send it to them again.'); } catch (e) { toast(e.message, true); } });
      };
      const dl = $('#oa-del', m); if (dl) dl.onclick = () => {
        if (!confirm(`Remove ${x.name}? Their send-a-trip link stops working.`)) return;
        busy(dl, async () => { try { await api('aff.remove', { id: x.id }); closeModal(); toast(`${x.name} removed.`); done && done(); } catch (err) { showErr($('#oa-err', m), err); } });
      };
    }
    // Trip window > Send to an outside affiliate.
    async function affOfferModal(t, back) {
      let a;
      try { a = await api('aff.list'); } catch (e) { return toast(e.message, true); }
      const list = a.affiliates;
      const m = openModal({
        title: `Send ${t.ref} to an outside affiliate`, onClose: back,
        body: list.length ? `<form id="ao" class="stack" novalidate>
          <p class="small muted">${esc(fmtDT(t.pickupAt))} · ${esc(t.vehicleType)} · ${t.passengers} pax · ${esc(t.pickup)}${t.dropoff ? ' → ' + esc(t.dropoff) : ''}</p>
          <label class="field"><span>Affiliate</span><select name="affId" id="ao-aff">${list.map((x) => `<option value="${x.id}" data-pct="${x.payPct}">${esc(x.name)}${x.cities ? ' · ' + esc(x.cities) : ''}</option>`).join('')}</select></label>
          <div class="grid3"><label class="field"><span>You pay them ($)</span><input id="ao-rate" name="rate" type="number" min="1" step="1"><span class="hint" id="ao-keep"></span></label>
            <div class="field"><span>Customer pays you</span><b class="num" style="font-size:20px;padding-top:6px">${money(t.price.total)}</b></div>
            <label class="field"><span>They must answer within</span><select name="answerMin"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60" selected>1 hour</option><option value="120">2 hours</option><option value="240">4 hours</option><option value="720">12 hours</option></select></label></div>
          <label class="field"><span>Note for them</span><textarea name="note" maxlength="300" placeholder="Sign name, passenger preferences, anything they should know"></textarea></label>
          <p class="note small">We email ${list.length === 1 ? 'them' : 'the affiliate'} the trip sheet (and text it when texting is on) with a link to accept. They see the passenger name and phone and what you pay them, not your price or the customer's email. Your passenger keeps getting your texts.</p>
          <div id="ao-err"></div></form>` : '<p class="muted">Add an outside affiliate first in Network > Outside affiliates.</p>',
        footer: list.length ? '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="ao-send">Send trip</button>' : '<button class="btn" type="button" data-close>Close</button><button class="btn primary" type="button" id="ao-go">Add one</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      const g = $('#ao-go', m); if (g) g.onclick = () => { m._onClose = null; closeModal(); netState.sub = 'outside'; go2('network'); };
      if (!list.length) return;
      const rate = $('#ao-rate', m), sel = $('#ao-aff', m);
      const setRate = () => { rate.value = Math.round(t.price.total * (+sel.selectedOptions[0].dataset.pct || 80)) / 100; keep(); };
      const keep = () => { const r = +rate.value || 0; $('#ao-keep', m).textContent = `You keep ${money(t.price.total - r)}.`; };
      sel.onchange = setRate; rate.oninput = keep; setRate();
      $('#ao-send', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { const r = await api('aff.offer', { tripId: t.id, ...formData($('#ao', m)) }); toast(`${t.ref} sent to ${r.toName}. You'll see their answer here and on the board.`); closeModal(); }
        catch (err) { showErr($('#ao-err', m), err); }
      });
    }

    const netState = { sub: 'trips', partner: null };
    async function drawNetwork(v) {
      let last = '';
      const refresh = async (silent) => {
        let d;
        try { d = await api('network.overview'); } catch (e) { if (!silent) showErr(v, e); return; }
        if (netState.sub === 'messages' && silent) return; // don't disturb typing
        const sig = JSON.stringify(d) + netState.sub; if (sig === last) return; last = sig;
        const subs = [['trips', `Trips${d.waiting ? ` (${d.waiting})` : ''}`], ['board', `Trip board${d.boardOpen ? ` (${d.boardOpen})` : ''}`], ['partners', 'Find operators'], ['outside', 'Outside affiliates'], ['messages', `Messages${d.unreadTotal ? ` (${d.unreadTotal})` : ''}`], ['balances', 'Balances'], ['auto', `Auto farm-out${d.auto.on ? ' · on' : ''}`], ...(isAdmin ? [['settings', 'Settings']] : [])];
        v.innerHTML = `<div class="subtabs">${subs.map(([k, l]) => `<button type="button" data-sub="${k}" aria-pressed="${netState.sub === k}">${l}</button>`).join('')}</div>
          <div class="pagehead"><div class="stack" style="gap:4px"><h1>Network</h1><p class="muted">Companies on ${esc(PLATFORM)} send each other trips they can't cover. You keep the customer; the partner does the driving for an agreed amount.</p></div></div>
          ${d.me.joined ? '' : `<div class="warnbox" style="margin-bottom:16px"><b>You're not in the network yet.</b> Other companies can't see you or send you trips. ${isAdmin ? '<button class="btn sm" type="button" id="nw-join" style="margin-left:8px">Join the network</button>' : 'Ask your company admin to join.'}</div>`}
          <div id="nw"></div>`;
        $$('[data-sub]', v).forEach((b) => { b.onclick = () => { netState.sub = b.dataset.sub; last = ''; refresh(); }; });
        const j = $('#nw-join', v); if (j) j.onclick = () => busy(j, async () => { try { await api('network.saveSettings', { joined: true }); toast('You joined the network.'); last = ''; refresh(); } catch (e) { toast(e.message, true); } });
        const host = $('#nw', v);
        ({ trips: netTrips, board: netBoard, partners: netFind, outside: netOutside, messages: netMessages, balances: netBalances, auto: netAuto, settings: netSettings })[netState.sub](host, d, () => { last = ''; refresh(); });
      };
      current = { poll: true, refresh };
      v.innerHTML = '<p class="faint">Loading…</p>';
      refresh();
    }
    const farmPill = (r) => `<span class="pill ${({ offered: 's-assigned', accepted: 's-en_route', completed: 's-completed', declined: 's-cancelled', returned: 's-cancelled', cancelled: 'off', expired: 'off' })[r.status] || ''}">${esc(r.statusLabel)}</span>`;
    const tripLine = (x) => x ? `${esc(fmtDT(x.pickupAt))} · ${esc(x.vehicleType)} · ${x.passengers} pax` : '';
    function netTrips(host, d, redraw) {
      const waiting = d.incoming.filter((r) => r.status === 'offered');
      const inRest = d.incoming.filter((r) => r.status !== 'offered');
      host.innerHTML = `
        ${waiting.length ? `<span class="label">Waiting for your answer</span><div class="stack" style="margin:8px 0 22px">${waiting.map((r) => `<article class="trip offer">
          <div class="spread"><b>${esc(r.partnerName)} offers you a trip</b><b class="num" style="font-size:20px">${money(r.rate)}</b></div>
          <div class="small muted">${tripLine(r.trip)} · ${esc(r.trip.serviceLabel)}${r.trip.service === 'hourly' ? `, ${r.trip.hours} h` : ''}</div>
          <div class="route"><i></i><div>${esc(r.trip.pickup)}</div>${r.trip.dropoff ? `<span class="bar"></span><span></span><i class="end"></i><div>${esc(r.trip.dropoff)}</div>` : ''}</div>
          <div class="small">${r.trip.flight ? `Flight <span class="mono">${esc(r.trip.flight)}</span> · ` : ''}Passenger ${esc(r.trip.passengerName || '')}${r.trip.meetGreet ? ' · Meet & greet' : ''}${r.trip.childSeats ? ` · ${r.trip.childSeats} car seat(s)` : ''}${r.trip.boosterSeats ? ` · ${r.trip.boosterSeats} booster seat(s)` : ''}</div>
          ${r.note ? `<div class="note">“${esc(r.note)}”</div>` : ''}
          <div class="row"><button class="btn primary" type="button" data-accept="${r.id}">Accept for ${money(r.rate)}</button>
            <input class="input grow" style="min-width:160px" data-reason="${r.id}" placeholder="Reason if you decline (optional)"><button class="btn" type="button" data-decline="${r.id}">Decline</button></div>
        </article>`).join('')}</div>` : ''}
        <span class="label">Trips you sent</span>${(() => { const done = d.sent.filter((r) => ['accepted', 'completed'].includes(r.status) && r.margin > 0); const tot = done.reduce((x, r) => x + r.margin, 0); return done.length ? `<p class="small" id="net-comm" style="margin:4px 0 0">Your commission on ${done.length} trip${done.length === 1 ? '' : 's'} sent: <b>${money(tot)}</b></p>` : ''; })()}
        ${d.sent.length ? `<div class="tablewrap" style="margin:8px 0 22px"><table><thead><tr><th>Pickup</th><th>Trip</th><th>Partner</th><th>Status</th><th>Chauffeur</th><th class="r">You pay</th><th class="r">You keep</th><th></th></tr></thead><tbody>
          ${d.sent.map((r) => `<tr><td class="mono small">${r.trip ? esc(fmtDT(r.trip.pickupAt)) : ''}</td><td><span class="mono small">${esc(r.ref)}</span><div class="small">${esc(r.trip ? r.trip.passengerName : '')}</div></td>
            <td>${esc(r.partnerName)}${r.auto ? ' <span class="pill count">Auto</span>' : ''}${r.childRef ? `<div class="mono small faint">${esc(r.childRef)}</div>` : ''}</td>
            <td>${farmPill(r)}${r.status === 'accepted' && r.trip ? `<div class="small faint">${esc(C.STATUS_LABELS[r.trip.status] || '')}</div>` : ''}${r.reason ? `<div class="small faint">${esc(r.reason)}</div>` : ''}</td>
            <td class="small">${r.affiliate && r.affiliate.driver ? `${esc(r.affiliate.driver.name)}${r.affiliate.vehicle ? `<div class="faint">${esc(r.affiliate.vehicle.name)} · ${esc(r.affiliate.vehicle.plate)}</div>` : ''}` : '—'}</td>
            <td class="r num">${money(r.rate)}</td><td class="r num ${r.margin < 0 ? 'bad' : ''}">${r.margin == null ? '' : money(r.margin)}</td>
            <td class="r"><button class="linkbtn small" type="button" data-open="${r.tripId}">Open</button></td></tr>`).join('')}</tbody></table></div>`
          : '<p class="faint small" style="margin:8px 0 22px">Nothing sent yet. Open a trip on the board and choose "Send to a partner company".</p>'}
        <span class="label">Trips you took from partners</span>
        ${inRest.length ? `<div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Pickup</th><th>From</th><th>Your trip</th><th>Status</th><th class="r">They pay you</th><th></th></tr></thead><tbody>
          ${inRest.map((r) => `<tr><td class="mono small">${r.trip ? esc(fmtDT(r.trip.pickupAt)) : ''}</td><td>${esc(r.partnerName)}<div class="mono small faint">${esc(r.ref)}</div></td>
            <td class="mono small">${esc(r.childRef || '—')}</td><td>${farmPill(r)}${r.status === 'accepted' && r.trip && r.trip.status ? `<div class="small faint">${esc(C.STATUS_LABELS[r.trip.status] || '')}</div>` : ''}</td>
            <td class="r num">${money(r.rate)}</td><td class="r">${r.tripId ? `<button class="linkbtn small" type="button" data-open="${r.tripId}">Open</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
          : '<p class="faint small" style="margin-top:8px">None yet.</p>'}`;
      $$('[data-accept]', host).forEach((b) => { b.onclick = () => busy(b, async () => {
        try { const r = await api('network.respond', { id: b.dataset.accept, accept: true }); toast(`Accepted. It's on your board as ${r.childRef}. Assign a driver.`); redraw(); } catch (e) { toast(e.message, true); }
      }); });
      $$('[data-decline]', host).forEach((b) => { b.onclick = () => busy(b, async () => {
        try { await api('network.respond', { id: b.dataset.decline, accept: false, reason: $(`[data-reason="${b.dataset.decline}"]`, host).value }); toast('Declined. They have been told.'); redraw(); } catch (e) { toast(e.message, true); }
      }); });
      $$('[data-open]', host).forEach((b) => { b.onclick = () => tripModal(b.dataset.open, redraw); });
    }
    // Find operators: members by city or airport, with a map and a profile.
    const US_OUTLINE = [[-124.7,48.4],[-123,49],[-95,49],[-89.6,48],[-84.8,46.5],[-82.4,45.3],[-82.5,42],[-79,43.3],[-76.5,44.2],[-75,45],[-71.5,45],[-69.2,47.4],[-67.8,47.1],[-67,44.8],[-70.2,43.6],[-70.6,41.6],[-74,40.6],[-75.5,38.5],[-76,36.9],[-75.5,35.2],[-77.8,34],[-81,32],[-81.4,30.4],[-80.1,27],[-80.4,25.2],[-81.8,26.1],[-82.7,28.3],[-84.3,30],[-86.5,30.4],[-89.6,30.2],[-91.5,29.3],[-94,29.6],[-97.2,27.8],[-97.4,26],[-99.2,26.9],[-101.4,29.8],[-103.3,29],[-104.7,30.1],[-106.5,31.8],[-108.2,31.3],[-111.1,31.3],[-114.8,32.5],[-117.1,32.5],[-118.5,34],[-120.6,34.6],[-121.9,36.6],[-122.5,37.8],[-123.8,39.8],[-124.2,42],[-124.1,46.2]];
    function usMap(pins) {
      const W = 600, H = 340, x = (lng) => ((lng + 125) / 59) * W, y = (lat) => ((50 - lat) / 26) * H;
      const groups = {};
      for (const p of pins) if (p.at) { const k = `${Math.round(x(p.at.lng))},${Math.round(y(p.at.lat))}`; (groups[k] = groups[k] || []).push(p); }
      return `<svg class="usmap" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of member companies"><path d="M${US_OUTLINE.map(([a, b]) => `${x(a).toFixed(1)},${y(b).toFixed(1)}`).join('L')}Z" class="usland"/>
        ${Object.entries(groups).map(([k, ps]) => { const [cx, cy] = k.split(',').map(Number); const me = ps.some((p) => p.me); return `<g class="uspin ${me ? 'me' : ''}"><circle cx="${cx}" cy="${cy}" r="${me ? 6 : 7}"/><text x="${cx + 10}" y="${cy + 4}">${esc(me ? 'You' : ps.length > 1 ? `${ps.length} companies` : ps[0].name)}</text></g>`; }).join('')}</svg>`;
    }
    const placeChips = (p) => [...(p.airports || []).map((k) => `<span class="pill count mono">${esc(typeof k === 'string' ? k : k.code)}</span>`), ...(p.cities || []).map((c) => `<span class="pill">${esc(c)}</span>`)].join(' ');
    const netFindState = { q: '', vehicleType: '', passengers: 1, map: false };
    async function netFind(host, d) {
      const s = netFindState;
      host.innerHTML = `<form class="row findbar" id="nf-form" style="margin-bottom:14px;align-items:flex-end;flex-wrap:wrap">
          <label class="field grow" style="margin:0;min-width:200px"><span>City or airport</span><input id="nf-q" class="input" value="${esc(s.q)}" placeholder="Seattle, WA or SEA" autocomplete="off"></label>
          <label class="field" style="margin:0"><span>Vehicle</span><select id="nf-type"><option value="">Any</option>${C.VEHICLE_TYPES.map((t) => `<option ${s.vehicleType === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
          <label class="field" style="margin:0;width:110px"><span>Passengers</span><input id="nf-pax" type="number" min="1" max="60" value="${s.passengers}"></label>
          <button class="btn primary" type="submit">Search</button>
          <div class="seg" role="group" aria-label="View"><button type="button" data-view="list" aria-pressed="${!s.map}">List</button><button type="button" data-view="map" aria-pressed="${s.map}">Map</button></div></form>
        <div id="nf-out"><p class="faint">Loading…</p></div>`;
      const out = $('#nf-out', host);
      const run = async () => {
        let r; try { r = await api('network.directory', { q: s.q, vehicleType: s.vehicleType, passengers: s.passengers }); } catch (e) { return showErr(out, e); }
        const head = `<p class="small muted" style="margin:0 0 10px">${r.results.length} compan${r.results.length === 1 ? 'y' : 'ies'}${r.place ? ` serving <b>${esc(r.place.label)}</b>` : ' on the network'}${s.vehicleType ? ` with ${/^(SUV|[AEIOU])/.test(s.vehicleType) ? 'an' : 'a'} ${esc(s.vehicleType)} for ${s.passengers}` : ''}.</p>`;
        out.innerHTML = head + (s.map ? `<div class="panel" style="padding:8px">${usMap([...r.results, { me: true, at: r.me.at, name: r.me.name }])}</div>` : '')
          + (r.results.length ? `<div class="partners" style="margin-top:12px">${r.results.map((p) => `<article class="panel partner">
            <div class="row">${p.logo ? `<img class="plogo" src="${esc(p.logo)}" alt="">` : `<span class="avatar" style="background:${esc(p.color || '#555')};color:#fff">${esc(initials(p.name))}</span>`}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${esc((p.cities || [])[0] || p.region)}</div></div>${s.vehicleType && p.fits ? `<span class="pill s-on_board">Fits ${s.passengers}</span>` : ''}</div>
            <div class="row small" style="gap:4px;flex-wrap:wrap">${placeChips(p)}</div>
            <div class="row small">${p.vehicleTypes.map((v) => `<span class="pill count">${v.count} ${esc(v.type)}${v.count > 1 ? 's' : ''}</span>`).join('') || '<span class="faint">No vehicles listed</span>'}</div>
            <dl class="kv small"><dt>Network trips done</dt><dd>${p.tripsDone}</dd>${p.acceptRate != null ? `<dt>Accepts</dt><dd>${p.acceptRate}% of offers</dd>` : ''}<dt>With you</dt><dd>${p.sentToThem + p.gotFromThem} trip${p.sentToThem + p.gotFromThem === 1 ? '' : 's'}</dd></dl>
            <div class="row"><button class="btn sm" type="button" data-prof="${p.id}">View profile</button><button class="btn sm" type="button" data-msg="${p.id}">Message${d.unread[p.id] ? ` (${d.unread[p.id]})` : ''}</button></div></article>`).join('')}</div>`
          : `<div class="panel muted" style="margin-top:12px">${r.place ? `No member lists ${esc(r.place.label)} yet. Try a nearby city or the airport code.` : 'No other companies have joined the network yet.'}</div>`);
        $$('[data-msg]', out).forEach((b) => { b.onclick = () => { netState.sub = 'messages'; netState.partner = b.dataset.msg; drawNetwork($('#view')); }; });
        $$('[data-prof]', out).forEach((b) => { b.onclick = () => profileModal(b.dataset.prof); });
      };
      $('#nf-form', host).onsubmit = (e) => { e.preventDefault(); s.q = $('#nf-q', host).value.trim(); s.vehicleType = $('#nf-type', host).value; s.passengers = Math.max(1, +$('#nf-pax', host).value || 1); run(); };
      $$('[data-view]', host).forEach((b) => { b.onclick = () => { s.map = b.dataset.view === 'map'; $$('[data-view]', host).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); run(); }; });
      run();
    }
    async function profileModal(cid) {
      let p; try { p = await api('network.profile', { id: cid }); } catch (e) { return toast(e.message, true); }
      const m = openModal({
        title: p.name, wide: true,
        body: `<div class="stack">
          <div class="row" style="gap:14px">${p.logo ? `<img class="plogo big" src="${esc(p.logo)}" alt="">` : `<span class="avatar big" style="background:${esc(p.color || '#555')};color:#fff">${esc(initials(p.name))}</span>`}
            <div class="stack grow" style="gap:2px">${p.about ? `<p style="margin:0">${esc(p.about)}</p>` : ''}<span class="small muted mono">${esc(p.phone || '')}${p.email ? ' · ' + esc(p.email) : ''}</span></div></div>
          <div class="tiles"><div class="tile"><span class="label">Network trips done</span><b class="num">${p.tripsDone}</b></div><div class="tile"><span class="label">Accepts</span><b class="num">${p.acceptRate != null ? p.acceptRate + '%' : '—'}</b><span class="small faint">of offers</span></div>
            <div class="tile"><span class="label">With you</span><b class="num">${p.sentToThem + p.gotFromThem}</b><span class="small faint">${p.sentToThem} sent, ${p.gotFromThem} received</span></div><div class="tile"><span class="label">Drivers</span><b class="num">${p.drivers}</b>${p.memberSince ? `<span class="small faint">Member since ${esc(fmtDate(p.memberSince))}</span>` : ''}</div></div>
          <div><span class="label">Serves</span><div class="row small" style="gap:4px;flex-wrap:wrap;margin-top:6px">${placeChips(p)}</div></div>
          <div><span class="label">Fleet</span><div class="pfleet">${p.fleet.map((v) => `<figure>${v.photo ? `<img src="${esc(v.photo)}" alt="${esc(v.name)}">` : '<div class="nophoto">No photo</div>'}<figcaption><b>${esc(v.name)}</b><span class="small muted">${esc(v.type)} · ${v.capacity} seats${v.year ? ' · ' + v.year : ''}</span></figcaption></figure>`).join('') || '<p class="faint small">No vehicles listed.</p>'}</div></div></div>`,
        footer: '<button class="btn" type="button" data-close>Close</button><button class="btn primary" type="button" id="pf-msg">Message</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      $('#pf-msg', m).onclick = () => { closeModal(); netState.sub = 'messages'; netState.partner = cid; drawNetwork($('#view')); };
    }
    // Trip board: open trips posted in my cities, and my own posts.
    async function netBoard(host, d, redraw) {
      let b; try { b = await api('network.board'); } catch (e) { return showErr(host, e); }
      const postPill = (p) => `<span class="pill ${({ open: 's-assigned', closed: 's-assigned', taken: 's-completed', awarded: 's-completed', expired: 'off', cancelled: 'off' })[p.status] || ''}">${esc(p.statusLabel)}</span>`;
      const tripBits = (p) => `<div class="small muted">${tripLine(p.trip)} · ${esc(p.trip.serviceLabel)}${p.trip.service === 'hourly' ? `, ${p.trip.hours} h` : ''}${p.trip.bags ? ` · ${p.trip.bags} bags` : ''}</div>
          <div class="route"><i></i><div>${esc(p.trip.pickup)}</div>${p.trip.dropoff ? `<span class="bar"></span><span></span><i class="end"></i><div>${esc(p.trip.dropoff)}</div>` : ''}</div>
          ${p.trip.flight || p.trip.meetGreet || p.trip.childSeats || p.trip.boosterSeats ? `<div class="small">${p.trip.flight ? `Flight <span class="mono">${esc(p.trip.flight)}</span>` : ''}${p.trip.meetGreet ? ' · Meet & greet' : ''}${p.trip.childSeats ? ` · ${p.trip.childSeats} car seat(s)` : ''}${p.trip.boosterSeats ? ` · ${p.trip.boosterSeats} booster seat(s)` : ''}</div>` : ''}
          ${p.note ? `<div class="note">“${esc(p.note)}”</div>` : ''}`;
      const live = (p) => ['open', 'closed'].includes(p.status);
      host.innerHTML = `<p class="muted small" style="margin-top:0">Trips posted by members for ${esc([...b.airports, ...b.cities].join(', ') || 'your cities')}. Change your cities under Settings.</p>
        <span class="label">Open trips in your cities</span>
        ${b.open.length ? `<div class="stack" style="margin:8px 0 22px">${b.open.map((p) => `<article class="trip offer ${live(p) ? '' : 'faded'}">
          <div class="spread"><div class="stack" style="gap:2px"><b>${esc(p.from)} · ${esc(p.place.label)}</b><span class="small faint">${live(p) ? `Closes ${esc(fmtDT(p.expiresAt))}` : ''}</span></div>${p.mode === 'take' ? `<b class="num" style="font-size:20px">${money(p.rate)}</b>` : '<span class="pill">Send your price</span>'}</div>
          ${tripBits(p)}
          ${p.status !== 'open' ? `<div class="row">${postPill(p)}${p.takenBy && p.takenBy.id === undefined ? '' : ''}${p.myBid ? `<span class="small muted">Your price ${money(p.myBid.price)}</span>` : ''}</div>`
            : p.mode === 'take' ? `<div class="row"><button class="btn primary" type="button" data-take="${p.id}">Take it for ${money(p.rate)}</button></div>`
            : `<div class="row"><input class="input num-in" type="number" min="1" step="1" data-price="${p.id}" placeholder="Your price" value="${p.myBid ? p.myBid.price : ''}" style="width:120px"><input class="input grow" data-bnote="${p.id}" placeholder="Note (optional)" value="${p.myBid ? esc(p.myBid.note || '') : ''}"><button class="btn primary" type="button" data-bid="${p.id}">${p.myBid ? 'Update price' : 'Send price'}</button></div>${p.myBid ? `<p class="small muted" style="margin:0">You sent ${money(p.myBid.price)}. ${p.bidCount > 1 ? `${p.bidCount - 1} other compan${p.bidCount === 2 ? 'y' : 'ies'} sent a price.` : ''}</p>` : ''}`}
        </article>`).join('')}</div>` : '<p class="faint small" style="margin:8px 0 22px">No open trips in your cities right now. You get a notification when one is posted.</p>'}
        <span class="label">Your posts</span>
        ${b.mine.length ? `<div class="stack" style="margin-top:8px">${b.mine.map((p) => `<article class="panel stack" style="gap:8px">
          <div class="spread"><div class="stack" style="gap:2px"><b><span class="mono">${esc(p.ref)}</span> · ${esc(p.place.label)}</b><span class="small faint">${p.mode === 'take' ? `First to take it, ${money(p.rate)}` : 'Members send a price'} · sent to ${p.sentTo} compan${p.sentTo === 1 ? 'y' : 'ies'}${live(p) ? ` · closes ${esc(fmtDT(p.expiresAt))}` : ''}</span></div>${postPill(p)}</div>
          <div class="small muted">${tripLine(p.trip)} · ${esc(p.trip.passengerName || '')} · you charge ${money(p.trip.price)}</div>
          ${p.takenBy ? `<p class="small" style="margin:0"><b>${esc(p.takenBy.name)}</b> has it for ${money(p.takenBy.rate)}.</p>` : ''}
          ${p.mode === 'bid' && p.bids.length ? `<div class="tablewrap"><table><thead><tr><th>Company</th><th class="r">Price</th><th class="r">You keep</th><th>Note</th><th></th></tr></thead><tbody>${p.bids.slice().sort((x, y) => x.price - y.price).map((x) => `<tr><td><b>${esc(x.name)}</b><div class="small faint">${x.tripsDone} network trips${x.acceptRate != null ? ` · accepts ${x.acceptRate}%` : ''}</div></td><td class="r num">${money(x.price)}</td><td class="r num ${p.trip.price - x.price < 0 ? 'bad' : ''}">${money(p.trip.price - x.price)}</td><td class="small">${esc(x.note || '')}</td>
            <td class="r">${live(p) ? `<button class="btn sm primary" type="button" data-pick="${p.id}" data-co="${x.companyId}">Choose</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : p.mode === 'bid' && live(p) ? '<p class="small faint" style="margin:0">No prices yet.</p>' : ''}
          <div class="row">${p.tripId ? `<button class="linkbtn small" type="button" data-open="${p.tripId}">Open trip</button>` : ''}${live(p) ? `<button class="linkbtn small danger" type="button" data-unpost="${p.id}">Take the post down</button>` : ''}</div></article>`).join('')}</div>`
          : '<p class="faint small" style="margin-top:8px">Nothing posted. Open a trip and choose "Post to city board" to offer it to every member in that city.</p>'}`;
      $$('[data-take]', host).forEach((x) => { x.onclick = () => busy(x, async () => { try { const r = await api('network.take', { id: x.dataset.take }); toast(`It's yours. It's on your board as ${r.childRef}. Assign a driver.`); redraw(); } catch (e) { toast(e.message, true); redraw(); } }); });
      $$('[data-bid]', host).forEach((x) => { x.onclick = () => busy(x, async () => { try { await api('network.bid', { id: x.dataset.bid, price: $(`[data-price="${x.dataset.bid}"]`, host).value, note: $(`[data-bnote="${x.dataset.bid}"]`, host).value }); toast('Price sent. You hear back if they choose you.'); redraw(); } catch (e) { toast(e.message, true); } }); });
      $$('[data-pick]', host).forEach((x) => { x.onclick = () => busy(x, async () => { try { const r = await api('network.pickBid', { id: x.dataset.pick, companyId: x.dataset.co }); toast(`${r.takenBy.name} has ${r.ref} for ${money(r.takenBy.rate)}.`); redraw(); } catch (e) { toast(e.message, true); } }); });
      $$('[data-unpost]', host).forEach((x) => { x.onclick = () => { if (x.dataset.sure !== '1') { x.dataset.sure = '1'; x.textContent = 'Tap again to take it down'; return; } busy(x, async () => { try { await api('network.cancelPost', { id: x.dataset.unpost }); toast('Taken down.'); redraw(); } catch (e) { toast(e.message, true); } }); }; });
      $$('[data-open]', host).forEach((x) => { x.onclick = () => tripModal(x.dataset.open, redraw); });
    }
    // Post a trip to every member serving its pickup city.
    async function postModal(t, back) {
      let pf; try { pf = await api('network.placeFor', { tripId: t.id }); } catch (e) { return toast(e.message, true); }
      const suggested = Math.round(t.price.total * pf.ratePct) / 100;
      const m = openModal({
        title: `Post ${t.ref} to a city trip board`, onClose: back,
        body: `<form id="pm" class="stack" novalidate>
          <p class="small muted" style="margin:0">${esc(fmtDT(t.pickupAt))} · ${esc(t.vehicleType)} · ${t.passengers} pax · ${esc(t.pickup)}${t.dropoff ? ' → ' + esc(t.dropoff) : ''}</p>
          <label class="field"><span>City or airport</span><div class="row"><input id="pm-q" class="input grow" value="${esc(pf.place ? (pf.place.airport || pf.place.city) : '')}" autocomplete="off"><button class="btn sm" type="button" id="pm-check">Check</button></div><span class="hint" id="pm-who"></span></label>
          <div class="field"><span>How</span><div class="stack" role="radiogroup" style="gap:6px">
            <label class="check"><input type="radio" name="mode" value="take" checked><span>First company to take it gets a set amount</span></label>
            <label class="check"><input type="radio" name="mode" value="bid"><span>Members send a price, and I choose</span></label></div></div>
          <div class="grid2"><label class="field" id="pm-ratef"><span>You pay ($)</span><input id="pm-rate" type="number" min="1" step="1" value="${suggested}"><span class="hint" id="pm-keep"></span></label>
            <label class="field"><span>Post closes</span><select id="pm-close">${[[1, '1 hour before pickup'], [2, '2 hours before pickup'], [6, '6 hours before pickup'], [24, '1 day before pickup']].map(([h, l]) => `<option value="${h}" ${h === 2 ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
          <label class="field"><span>Note for them</span><textarea id="pm-note" placeholder="Passenger preferences, sign name, anything special"></textarea></label>
          <p class="note small">Members see the trip, but not your passenger's name, contact or your price until one of them has it. If nobody takes it, the trip is flagged for you.</p>
          <div id="pm-err"></div></form>`,
        footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="pm-go">Post trip</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      const an = /^(SUV|[AEIOU])/.test(t.vehicleType) ? 'an' : 'a';
      const who = (r) => { $('#pm-who', m).textContent = r.count ? `${r.count} compan${r.count === 1 ? 'y' : 'ies'} with ${an} ${t.vehicleType} serve${r.count === 1 ? 's' : ''} ${r.place.label}: ${r.names.join(', ')}.` : `No member with ${an} ${t.vehicleType} serves ${r.place ? r.place.label : 'that place'} yet.`; };
      who(pf);
      $('#pm-check', m).onclick = async () => { try { who(await api('network.placeFor', { tripId: t.id, q: $('#pm-q', m).value })); } catch (e) { showErr($('#pm-err', m), e); } };
      const keep = () => { const r = +$('#pm-rate', m).value || 0; $('#pm-keep', m).textContent = `You keep ${money(t.price.total - r)} of ${money(t.price.total)}.`; };
      $('#pm-rate', m).oninput = keep; keep();
      $$('[name=mode]', m).forEach((r) => { r.onchange = () => { $('#pm-ratef', m).hidden = $('[name=mode]:checked', m).value === 'bid'; }; });
      $('#pm-go', m).onclick = (e) => busy(e.currentTarget, async () => {
        try {
          const r = await api('network.post', { tripId: t.id, q: $('#pm-q', m).value, mode: $('[name=mode]:checked', m).value, rate: $('#pm-rate', m).value, closeHours: $('#pm-close', m).value, note: $('#pm-note', m).value });
          toast(`${t.ref} posted to ${r.sentTo} compan${r.sentTo === 1 ? 'y' : 'ies'} in ${r.place.label}.`);
          closeModal();
        } catch (err) { showErr($('#pm-err', m), err); }
      });
    }
    function netPartners(host, d) {
      host.innerHTML = d.members.length ? `<div class="partners">${d.members.map((p) => `<article class="panel partner">
        <div class="row"><span class="avatar" style="background:${esc(p.color || '#555')};color:#fff">${esc(initials(p.name))}</span><div class="grow"><b>${esc(p.name)}</b><div class="small muted">${esc(p.region)}</div></div></div>
        ${p.areas ? `<div class="small"><span class="faint">Covers</span> ${esc(p.areas)}</div>` : ''}
        ${p.about ? `<p class="small muted" style="margin:0">${esc(p.about)}</p>` : ''}
        <div class="row small">${p.vehicleTypes.map((v) => `<span class="pill count">${v.count} ${esc(v.type)}${v.count > 1 ? 's' : ''}</span>`).join('') || '<span class="faint">No vehicles listed</span>'}</div>
        <dl class="kv small"><dt>Drivers</dt><dd>${p.drivers}</dd><dt>You sent them</dt><dd>${p.sentToThem} trip${p.sentToThem === 1 ? '' : 's'}</dd><dt>They sent you</dt><dd>${p.gotFromThem} trip${p.gotFromThem === 1 ? '' : 's'}</dd>${p.acceptRate != null ? `<dt>Accepts</dt><dd>${p.acceptRate}% of offers</dd>` : ''}
          <dt>Office</dt><dd class="mono">${esc(p.phone || '')}</dd></dl>
        <div class="row"><button class="btn sm" type="button" data-msg="${p.id}">Message${d.unread[p.id] ? ` (${d.unread[p.id]})` : ''}</button></div>
      </article>`).join('')}</div>` : '<div class="panel muted">No other companies have joined the network yet.</div>';
      $$('[data-msg]', host).forEach((b) => { b.onclick = () => { netState.sub = 'messages'; netState.partner = b.dataset.msg; drawNetwork($('#view')); }; });
    }
    async function netMessages(host, d) {
      const partner = netState.partner || (d.members[0] && d.members[0].id);
      host.innerHTML = `<div class="chat">
        <nav class="chatlist">${d.members.map((p) => `<button type="button" data-p="${p.id}" aria-pressed="${p.id === partner}"><b>${esc(p.name)}</b>${d.unread[p.id] && p.id !== partner ? `<span class="pill count">${d.unread[p.id]}</span>` : ''}</button>`).join('') || '<p class="faint small">No partners yet.</p>'}</nav>
        <section class="chatpane" id="nw-chat">${partner ? '<p class="faint">Loading…</p>' : ''}</section></div>`;
      $$('[data-p]', host).forEach((b) => { b.onclick = () => { netState.partner = b.dataset.p; netMessages(host, d); }; });
      if (!partner) return;
      const pane = $('#nw-chat', host);
      const load = async () => {
        let th; try { th = await api('network.thread', { companyId: partner }); } catch (e) { return showErr(pane, e); }
        pane.innerHTML = `<div class="chathead"><b>${esc(th.partner.name)}</b><span class="small faint mono">${esc(th.partner.phone || '')}</span></div>
          <div class="msgs" id="nw-msgs">${th.messages.map((x) => x.system ? `<div class="sysmsg small">${esc(x.text)} <span class="faint">${esc(fmtDT(x.at))}</span></div>`
            : `<div class="bubble ${x.mine ? 'mine' : ''}"><div>${esc(x.text)}</div><span class="small faint">${esc(x.by)} · ${esc(fmtDT(x.at))}</span></div>`).join('') || '<p class="faint small">No messages yet.</p>'}</div>
          <form class="row" id="nw-send"><input class="input grow" id="nw-text" placeholder="Message ${esc(th.partner.name)}" autocomplete="off"><button class="btn primary" type="submit">Send</button></form>`;
        const ms = $('#nw-msgs', pane); ms.scrollTop = ms.scrollHeight;
        $('#nw-send', pane).onsubmit = async (e) => {
          e.preventDefault();
          const text = $('#nw-text', pane).value.trim(); if (!text) return;
          try { await api('network.send', { companyId: partner, text }); await load(); $('#nw-text', pane).focus(); } catch (err) { toast(err.message, true); }
        };
      };
      load();
    }
    function netBalances(host, d, redraw) {
      const done = d.sent.concat(d.incoming).filter((r) => r.status === 'completed');
      host.innerHTML = `<p class="muted small" style="margin-top:0">Money between you and partners for completed trips. Settle up however you agree (bank transfer, monthly invoice), then mark the trips settled.</p>
        ${d.balances.length ? `<div class="tablewrap" style="margin-bottom:22px"><table><thead><tr><th>Partner</th><th class="r">Trips</th><th class="r">You owe them</th><th class="r">They owe you</th><th class="r">Net</th></tr></thead><tbody>
          ${d.balances.map((b) => `<tr><td><b>${esc(b.partnerName)}</b></td><td class="r">${b.trips}</td><td class="r num">${money(b.youOwe)}</td><td class="r num">${money(b.owedToYou)}</td><td class="r num"><b>${b.net >= 0 ? money(b.net) + ' to you' : money(-b.net) + ' to them'}</b></td></tr>`).join('')}</tbody></table></div>`
          : '<div class="panel muted" style="margin-bottom:22px">All settled. Nothing owed either way.</div>'}
        <span class="label">Completed partner trips</span>
        ${done.length ? `<div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Done</th><th>Trip</th><th>Partner</th><th>Direction</th><th class="r">Amount</th><th></th></tr></thead><tbody>
          ${done.map((r) => `<tr><td class="mono small">${esc(fmtDate(r.completedAt || r.updatedAt))}</td><td class="mono small">${esc(r.ref)}</td><td>${esc(r.partnerName)}</td><td class="small">${r.direction === 'sent' ? 'You owe them' : 'They owe you'}</td><td class="r num">${money(r.rate)}</td>
            <td class="r">${r.settledAt ? `<span class="pill paid">Settled ${esc(fmtDate(r.settledAt))}</span> <button class="linkbtn small" type="button" data-unsettle="${r.id}">Undo</button>` : `<button class="btn sm" type="button" data-settle="${r.id}">Mark settled</button>`}</td></tr>`).join('')}</tbody></table></div>`
          : '<p class="faint small" style="margin-top:8px">None yet.</p>'}`;
      $$('[data-settle]', host).forEach((b) => { b.onclick = () => busy(b, async () => { try { await api('network.settle', { id: b.dataset.settle }); toast('Marked settled.'); redraw(); } catch (e) { toast(e.message, true); } }); });
      $$('[data-unsettle]', host).forEach((b) => { b.onclick = async () => { try { await api('network.settle', { id: b.dataset.unsettle, undo: true }); redraw(); } catch (e) { toast(e.message, true); } }; });
    }
    // Automatic farm-out rules: when to send, what to pay, and partners in order.
    function netAuto(host, d, redraw) {
      const a = d.auto, ro = isAdmin ? '' : 'disabled';
      let order = [...a.order, ...d.members.map((m) => m.id).filter((x) => !a.order.includes(x))];
      const picked = new Set(a.order);
      const byId = Object.fromEntries(d.members.map((m) => [m.id, m]));
      const auto = d.sent.filter((r) => r.auto).slice(0, 8);
      host.innerHTML = `<div class="autofarm">
        <form class="panel stack" id="af-form">
          <div class="spread"><div class="stack" style="gap:2px"><h2 style="margin:0;font-size:18px">Send trips to partners automatically</h2>
            <p class="small muted" style="margin:0">When none of your own cars is free, the trip goes to your first partner. If they decline or don't answer in time, it goes to the next one. You keep the customer and the price.</p></div>
            <label class="switch"><input type="checkbox" name="on" id="af-on" ${a.on ? 'checked' : ''} ${ro}><span>${a.on ? 'On' : 'Off'}</span></label></div>
          ${d.me.joined ? '' : '<div class="note warn">Join the network first, under Settings.</div>'}
          <fieldset class="fs"><legend>When to send a trip</legend>
            <label class="check"><input type="checkbox" name="noDriver" ${a.noDriver ? 'checked' : ''} ${ro}> <span>Auto-dispatch can't find a free driver with a suitable car</span></label>
            <div class="row"><label class="check"><input type="checkbox" id="af-lc" ${a.lastCallHours ? 'checked' : ''} ${ro}> <span>Any trip still without a driver</span></label>
              <input class="input num-in" type="number" name="lastCallHours" min="1" max="48" value="${a.lastCallHours || 2}" ${ro}><span class="small">hours before pickup</span></div>
          </fieldset>
          <fieldset class="fs"><legend>Offer</legend>
            <div class="row"><span>Pay the partner</span><input class="input num-in" type="number" name="ratePct" min="10" max="100" step="0.5" value="${a.ratePct}" ${ro}><span>% of the fare</span></div>
            <p class="small muted" style="margin:0">You keep the rest as your commission (${+(100 - a.ratePct).toFixed(1)}% now). This also applies to pickups your clients book for when they land in another city.</p>
            <div class="row"><span>Wait</span><input class="input num-in" type="number" name="answerMin" min="5" max="240" value="${a.answerMin}" ${ro}><span>minutes for an answer, then try the next partner</span></div>
            <label class="check"><input type="checkbox" name="postToBoard" id="af-board" ${a.postToBoard ? 'checked' : ''} ${ro}> <span>When no partner on my list takes it, post it to the city trip board (first to take it, same amount)</span></label>
          </fieldset>
          <fieldset class="fs"><legend>Partners, in order</legend>
            ${d.members.length ? `<ol class="aflist" id="af-list"></ol><p class="small faint" style="margin:0">Only partners with a car that seats everyone get the offer. A bigger car counts; a mini bus only when one was booked.</p>` : '<p class="small muted" style="margin:0">No other companies are in the network yet.</p>'}
          </fieldset>
          ${isAdmin ? '<div><button class="btn primary" type="submit">Save rules</button></div>' : '<p class="small muted">Only a company admin can change these rules.</p>'}
        </form>
        <div class="stack"><span class="label">Sent automatically</span>
          ${auto.length ? `<div class="tablewrap"><table><thead><tr><th>Trip</th><th>Partner</th><th>Status</th><th class="r">You pay</th></tr></thead><tbody>${auto.map((r) => `<tr><td><b>${esc(r.ref)}</b><div class="small muted">${r.trip ? esc(fmtDT(r.trip.pickupAt)) : ''}</div></td><td>${esc(r.partnerName)}</td><td>${farmPill(r)}</td><td class="r num">${money(r.rate)}</td></tr>`).join('')}</tbody></table></div>`
            : `<p class="small faint">${a.on ? 'Nothing yet. Trips appear here when they go out.' : 'Nothing yet.'}</p>`}
        </div></div>`;
      const drawList = () => {
        const el = $('#af-list', host); if (!el) return;
        el.innerHTML = order.map((pid, i) => { const m = byId[pid]; if (!m) return ''; return `<li class="${picked.has(pid) ? '' : 'off'}">
          <label class="check"><input type="checkbox" data-pick="${pid}" ${picked.has(pid) ? 'checked' : ''} ${ro}> <span><b>${esc(m.name)}</b><span class="small muted"> · ${esc(m.region)} · ${esc(m.vehicleTypes.map((v) => v.type).join(', ') || 'no cars listed')}${m.acceptRate != null ? ` · accepts ${m.acceptRate}%` : ''}</span></span></label>
          <span class="row" style="gap:4px"><button class="btn sm" type="button" data-up="${i}" ${i === 0 || ro ? 'disabled' : ''} aria-label="Move up">↑</button><button class="btn sm" type="button" data-down="${i}" ${i === order.length - 1 || ro ? 'disabled' : ''} aria-label="Move down">↓</button></span></li>`; }).join('');
        $$('[data-pick]', el).forEach((c) => { c.onchange = () => { if (c.checked) picked.add(c.dataset.pick); else picked.delete(c.dataset.pick); drawList(); }; });
        $$('[data-up]', el).forEach((b) => { b.onclick = () => { const i = +b.dataset.up; [order[i - 1], order[i]] = [order[i], order[i - 1]]; drawList(); }; });
        $$('[data-down]', el).forEach((b) => { b.onclick = () => { const i = +b.dataset.down; [order[i + 1], order[i]] = [order[i], order[i + 1]]; drawList(); }; });
      };
      drawList();
      const f = $('#af-form', host);
      $('#af-on', host).onchange = (e) => { e.target.nextElementSibling.textContent = e.target.checked ? 'On' : 'Off'; };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const x = formData(f);
        try {
          await api('network.saveAuto', { on: !!$('#af-on', f).checked, noDriver: !!f.noDriver.checked, lastCallHours: $('#af-lc', f).checked ? +x.lastCallHours : 0, ratePct: +x.ratePct, answerMin: +x.answerMin, postToBoard: !!$('#af-board', f).checked, partners: order.filter((pid) => picked.has(pid)) });
          toast($('#af-on', f).checked ? 'Rules saved. Automatic farm-out is on.' : 'Rules saved. Automatic farm-out is off.');
          redraw();
        } catch (err) { toast(err.message, true); }
      };
    }
    function netSettings(host, d, redraw) {
      host.innerHTML = `<form class="panel stack" id="nw-set" style="max-width:640px">
        <label class="switch"><input type="checkbox" name="joined" ${d.me.joined ? 'checked' : ''}><span>Listed in the network. Other companies can see you and send you trips.</span></label>
        <label class="field"><span>Cities you serve</span><textarea name="cities" rows="3" placeholder="Seattle, WA&#10;Bellevue, WA">${esc((d.me.cities || []).join('\n'))}</textarea><span class="hint">One per line, city and state. Members find you by these, and trips posted for these cities reach you.</span></label>
        <label class="field"><span>Airports you serve</span><input class="input mono" name="airports" value="${esc((d.me.airports || []).join(', '))}" placeholder="SEA, BFI, PAE"><span class="hint">Airport codes, separated by commas.</span></label>
        <label class="field"><span>Coverage notes <span class="faint">(optional)</span></span><input class="input" name="areas" value="${esc(d.me.areas || '')}" placeholder="Counties, ski resorts, cruise terminals"></label>
        <label class="field"><span>About your company</span><textarea name="about" placeholder="Fleet, specialties, languages, how to reach your dispatch after hours">${esc(d.me.about || '')}</textarea></label>
        <div><button class="btn primary" type="submit">Save</button></div></form>`;
      $('#nw-set', host).onsubmit = async (e) => { e.preventDefault(); try { await api('network.saveSettings', formData(e.target)); toast('Network settings saved.'); redraw(); } catch (err) { toast(err.message, true); } };
    }

    // Trips ------------------------------------------------------------------
    function drawTrips(v) {
      const f = { q: '', status: '' };
      v.innerHTML = `<div class="pagehead"><div class="row" style="gap:12px;align-items:baseline"><h1>Trips</h1><span class="tcount" id="t-count"></span></div><div class="row"><button class="btn" type="button" id="t-bin">&#128465; Deleted trips</button><button class="btn" type="button" id="t-import">Import from a spreadsheet</button><button class="btn primary" type="button" id="t-new">New booking</button></div></div>
        <div class="row" style="margin-bottom:14px"><input class="input" style="max-width:320px" id="t-q" type="search" placeholder="Search name, reference, address, flight">
          <div class="seg" id="t-when">${[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'All']].map(([k, l]) => `<button type="button" data-when="${k}" aria-pressed="${k === 'upcoming'}">${l}</button>`).join('')}</div>
          <button class="btn donebtn" type="button" data-when="completed" id="t-done" aria-pressed="false">&#10003; Completed trips</button>
          <select class="input" style="width:auto" id="t-status"><option value="">All statuses</option><option value="active">In progress</option>${Object.entries(C.STATUS_LABELS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
          <button class="btn sm" type="button" id="t-closepast">Complete past rides</button>
          <button class="btn sm" type="button" id="t-delall" hidden>Delete all cancelled</button></div>
        <div class="note row" id="t-selbar" hidden style="margin-bottom:12px;justify-content:space-between;flex-wrap:wrap;gap:8px"><span id="t-seltext"></span><span class="row" style="gap:8px"><button class="btn sm" type="button" id="t-selclear">Clear</button><button class="btn primary sm" type="button" id="t-mkinv">Make one invoice</button></span></div>
        <div id="t-list"></div>`;
      let last = '';
      // Reservations ticked for one invoice (kept while the list refreshes).
      const sel = new Map();
      const invOk = (t) => t.status !== 'cancelled' && t.payment.status !== 'paid' && t.payment.method !== 'invoice' && !(t.account && t.account.invoice);
      const selBar = () => {
        const b = $('#t-selbar', v); b.hidden = !sel.size;
        const tot = [...sel.values()].reduce((n, t) => n + t.price.total, 0);
        $('#t-seltext', v).innerHTML = `<b>${sel.size}</b> reservation${sel.size === 1 ? '' : 's'} ticked · <b>${money(tot)}</b>`;
      };
      $('#t-selclear', v).onclick = () => { sel.clear(); selBar(); $$('[data-sel]', v).forEach((x) => { x.checked = false; }); };
      $('#t-mkinv', v).onclick = () => {
        const list = [...sel.values()].sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)), first = list[0];
        const m = openModal({ title: 'Make one invoice', body: `<form id="gi" class="stack" novalidate>
          <div class="tablewrap"><table><tbody>${list.map((t) => `<tr><td class="mono small">${esc(t.ref)}</td><td class="small nowrap">${esc(fmtDT(t.pickupAt))}</td><td class="small">${esc(t.passengerName)}</td><td class="r num">${money(t.price.total)}</td></tr>`).join('')}
            <tr><td colspan="3" class="r"><b>Total</b></td><td class="r num"><b>${money(list.reduce((n, t) => n + t.price.total, 0))}</b></td></tr></tbody></table></div>
          <div class="grid2"><label class="field"><span>Bill to</span><input name="name" value="${esc((first.account && first.account.name) || first.passengerName || '')}"></label>
            <label class="field"><span>Email</span><input name="email" type="email" value="${esc(first.passengerEmail || '')}"></label></div>
          <label class="field"><span>Payment due</span><select name="terms" class="input"><option value="0">On receipt</option><option value="15">Net 15</option><option value="30">Net 30</option></select></label>
          <label class="switch"><input type="checkbox" name="send" checked><span>Email it now with a Pay now link</span></label>
          <p class="small faint">When the invoice is paid, online or marked paid by you, every reservation on it changes to Paid.</p>
          <div id="gi-err"></div></form>`,
          footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="gi-go">Make invoice</button>' });
        $('[data-close]', m).onclick = closeModal;
        $('#gi-go', m).onclick = (e) => busy(e.currentTarget, async () => {
          const fd = formData($('#gi', m));
          try {
            const inv = await api('dispatch.groupInvoice', { ids: list.map((t) => t.id), name: fd.name, email: fd.email, terms: Number(fd.terms), send: !!$('#gi [name=send]', m).checked });
            closeModal(); sel.clear(); selBar();
            toast(`${inv.number} made for ${money(inv.total)}${inv.sentTo ? `, emailed to ${inv.sentTo}` : ''}.`);
            last = ''; refresh();
            invoiceModal(inv.id, () => { last = ''; refresh(); });
          } catch (err) { showErr($('#gi-err', m), err); }
        });
      };
      // Today, this week (Monday to Sunday) and this month ask for that date range.
      const rangeOf = (k) => {
        const a = new Date(); a.setHours(0, 0, 0, 0);
        if (k === 'week') a.setDate(a.getDate() - ((a.getDay() + 6) % 7));
        if (k === 'month') a.setDate(1);
        const b = new Date(a);
        if (k === 'today') b.setDate(b.getDate() + 1); else if (k === 'week') b.setDate(b.getDate() + 7); else b.setMonth(b.getMonth() + 1);
        return { from: a.toISOString(), to: b.toISOString() };
      };
      async function refresh(silent) {
        let trips;
        const inRange = ['today', 'week', 'month'].includes(when);
        const doneView = when === 'completed';
        try { trips = await api('dispatch.trips', inRange ? { ...f, ...rangeOf(when) } : doneView ? { ...f, status: 'completed' } : f); } catch (e) { if (!silent) showErr($('#t-list', v), e); return; }
        const sig = JSON.stringify(trips) + when + shown; if (sig === last) return; last = sig;
        // Upcoming (soonest first) by default; past trips newest first. A search or
        // status filter looks through everything.
        const open = (t) => !['completed', 'cancelled'].includes(t.status);
        const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
        const w = doneView ? 'completed' : inRange ? 'range' : f.q || f.status ? 'all' : when;
        // Completed trips live in their own basket (Completed trips button); the
        // day, week, month, upcoming and past lists leave them out.
        if (['range', 'upcoming', 'past'].includes(w)) trips = trips.filter((t) => t.status !== 'completed');
        if (w === 'completed') trips.sort((x, y) => y.pickupAt.localeCompare(x.pickupAt));
        if (w === 'range') trips.sort((x, y) => x.pickupAt.localeCompare(y.pickupAt));
        const all = trips.length;
        const cancelledCount = trips.filter((t) => t.status === 'cancelled').length;
        // Rides whose pickup time has passed but that nobody completed or cancelled: they are past rides, listed under Past.
        const stale = trips.filter((t) => open(t) && !stillUpcoming(t)).length;
        if (w === 'upcoming') trips = trips.filter(stillUpcoming).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt));
        else if (w === 'past') trips = trips.filter((t) => !stillUpcoming(t)).sort((x, y) => y.pickupAt.localeCompare(x.pickupAt));
        const more = trips.length - shown;
        // Reservation count for what is on screen (the chosen dates, filter or search).
        const cap = !inRange && all >= 300 && w !== 'upcoming' && trips.length >= 300 ? '+' : '';
        const label = { range: { today: 'today', week: 'this week', month: 'this month' }[when], upcoming: 'upcoming', past: 'past', completed: f.q ? 'completed found' : 'completed', all: f.q || f.status ? 'found' : 'in total' }[w];
        $('#t-count', v).innerHTML = `<b>${trips.length}${cap}</b> reservation${trips.length === 1 ? '' : 's'} ${esc(label)}`;
        // One heading per pickup day, so the list reads day by day.
        const dayCount = new Map();
        for (const t of trips) { const k = fmtDate(t.pickupAt); dayCount.set(k, (dayCount.get(k) || 0) + 1); }
        const todayKey = fmtDate(new Date().toISOString());
        let dayPrev = '';
        const dayHead = (t) => { const k = fmtDate(t.pickupAt); if (k === dayPrev) return ''; dayPrev = k; const n = dayCount.get(k); return `<tr class="dayrow"><td colspan="10"><b>${esc(k)}${k === todayKey ? ' · Today' : ''}</b> <span class="faint">${n} trip${n === 1 ? '' : 's'}</span></td></tr>`; };
        trips = trips.slice(0, shown);
        $('#t-list', v).innerHTML = trips.length ? `<div class="tablewrap"><table><thead><tr><th title="Tick reservations to put on one invoice"></th><th>Pickup</th><th>Ref</th><th>Passenger</th><th>Route</th><th>Vehicle</th><th>Driver</th><th>Status</th><th class="r">Total</th><th></th></tr></thead><tbody>
          ${trips.map((t) => `${dayHead(t)}<tr class="click" data-id="${t.id}"><td>${invOk(t) ? `<input type="checkbox" data-sel="${t.id}" aria-label="Put ${esc(t.ref)} on an invoice" ${sel.has(t.id) ? 'checked' : ''}>` : ''}</td><td class="mono small" style="white-space:nowrap">${esc(fmtDT(t.pickupAt))}</td><td class="mono small">${esc(t.ref)}</td><td>${esc(t.passengerName)}</td>
            <td class="small" style="min-width:220px">${tripTags(t) ? `${tripTags(t)}<br>` : ''}${esc(t.pickup)}${t.dropoff ? `<br><span class="faint">→ ${esc(t.dropoff)}</span>` : ''}${t.flight ? `<br><span class="mono faint">✈ ${esc(t.flight)}</span>` : ''}</td><td class="small">${esc(t.vehicle ? t.vehicle.name : t.vehicleType)}</td>
            <td class="small">${t.driver ? esc(t.driver.name) : '<span class="warntext">Unassigned</span>'}</td><td>${pill(t)}${t.status === 'cancelled' && t.cancel ? `<div class="small faint" title="${esc(t.cancel.reason || '')}">By ${esc(t.cancel.who)}${t.cancel.reason ? `: ${esc(t.cancel.reason.length > 60 ? t.cancel.reason.slice(0, 58) + '…' : t.cancel.reason)}` : ''}</div>` : ''}</td><td class="r num">${money(t.price.total)}<br>${payPill(t)}</td><td>${canReturn(t) ? `<button class="btn sm nowrap" type="button" data-ret="${t.id}" title="Book the ride back for ${esc(t.passengerName)}">↩ Return</button>` : ''}<button class="btn sm nowrap" type="button" data-del="${t.id}" title="Delete ${esc(t.ref)}">Delete</button></td></tr>`).join('')}
          </tbody></table></div>${more > 0 ? `<div class="row" style="justify-content:center;margin-top:12px"><button class="btn" type="button" id="t-more">Show ${Math.min(more, 50)} more</button></div>` : ''}` : `<div class="panel muted">${w === 'completed' ? 'No completed trips.' : w === 'range' ? `No trips ${{ today: 'today', week: 'this week', month: 'this month' }[when]}.` : all && w !== 'all' ? `No ${w} trips. <button type="button" class="linkbtn" data-when="all">See all trips</button>` : 'No trips match.'}</div>`;
        if (w === 'upcoming' && stale) $('#t-list', v).insertAdjacentHTML('afterbegin', `<div class="note warn" id="t-stale" style="margin-bottom:12px"><b>${stale}</b> earlier ride${stale === 1 ? ' is' : 's are'} not completed or cancelled. ${stale === 1 ? 'It is' : 'They are'} under <button class="linkbtn" type="button" data-when="past">Past</button>.</div>`);
        $$('tr[data-id]', v).forEach((r) => { r.onclick = () => tripModal(r.dataset.id, () => { last = ''; refresh(); }); });
        $$('[data-sel]', v).forEach((x) => { x.onclick = (e) => e.stopPropagation(); x.onchange = () => { const t = trips.find((y) => y.id === x.dataset.sel); if (x.checked) sel.set(t.id, t); else sel.delete(t.id); selBar(); }; });
        selBar();
        $$('[data-ret]', v).forEach((b) => { b.onclick = (e) => {
          e.stopPropagation();
          returnModal(trips.find((x) => x.id === b.dataset.ret), (r) => { closeModal(); toast(`Return trip ${r.ref} booked. We sent ${r.passengerName || 'the passenger'} a confirmation.${r.landingTrip ? ` The pickup where they land is ${r.landingTrip.ref}.` : ''}`); last = ''; refresh(); tripModal(r.id, () => { last = ''; refresh(); }); });
        }; });
        // Any trip can be deleted, after asking twice (reports keep it).
        const delTrips = async (args, msg) => {
          if (!confirm(msg)) return;
          if (!confirm('Are you sure? It goes to Deleted trips, where you can restore it for 14 days. After that it is deleted for good.')) return;
          try { const r = await api('dispatch.deleteTrips', args); toast(`Deleted ${r.deleted} trip${r.deleted === 1 ? '' : 's'}.`); last = ''; refresh(); } catch (e) { toast(e.message, true); }
        };
        $$('[data-del]', v).forEach((b) => { b.onclick = (e) => { e.stopPropagation(); const t = trips.find((x) => x.id === b.dataset.del); delTrips({ ids: [t.id] }, `Delete trip ${t.ref} for ${t.passengerName}?` + (['completed', 'cancelled'].includes(t.status) ? '' : ' This ride is not finished: it will be cancelled with no fee, the card refunded if it was charged, and it comes off the driver\'s app. The passenger is not messaged.')); }; });
        const nCancelled = cancelledCount;
        const da = $('#t-delall', v); da.hidden = !nCancelled;
        da.onclick = () => delTrips({ all: true }, 'Delete all cancelled trips? They disappear from the trips list.');
        const cp = $('#t-closepast', v);
        if (cp) cp.onclick = async () => {
          let info, drivers;
          try { [info, drivers] = await Promise.all([api('dispatch.closePast', { dry: true }), api('dispatch.drivers')]); } catch (e) { toast(e.message, true); return; }
          if (!info.count) { toast('No past rides are open. Every ride before now is completed or cancelled.'); return; }
          const m = openModal({ title: 'Complete past rides', body: `
            <p><strong>${info.count}</strong> ride${info.count === 1 ? '' : 's'} with a pickup time more than 2 hours ago ${info.count === 1 ? 'is' : 'are'} still open.</p>
            <p class="small muted">They move to Completed trips. Nothing is sent: no text to the driver, no receipt, no review request, and no card is charged.${info.skipped ? ` ${info.skipped} ride${info.skipped === 1 ? ' is' : 's are'} with a partner and stay${info.skipped === 1 ? 's' : ''} as ${info.skipped === 1 ? 'it is' : 'they are'}.` : ''}</p>
            <form id="cp-form" class="stack"><fieldset><legend>Who drove? Rides are shared evenly, in date order</legend>
              ${drivers.map((d) => `<label class="check"><input type="checkbox" name="d" value="${esc(d.id)}"><span>${esc(d.name)}${d.active === false ? ' (not active)' : ''}</span></label>`).join('')}</fieldset>
              <label class="check"><input type="checkbox" name="keep" checked><span>Keep the driver on rides that already have one</span></label></form>`,
            footer: '<button class="btn" type="button" id="cp-cancel">Cancel</button><button class="btn primary" type="button" id="cp-go">Complete them</button>' });
          $('#cp-cancel', m).onclick = closeModal;
          $('#cp-go', m).onclick = async () => {
            const f = $('#cp-form', m); const ids = $$('[name=d]:checked', f).map((x) => x.value);
            if (!ids.length) { toast('Choose at least one driver.', true); return; }
            try { const r = await api('dispatch.closePast', { driverIds: ids, keepAssigned: f.elements.keep.checked }); closeModal(); toast(`Completed ${r.closed} ride${r.closed === 1 ? '' : 's'}: ${Object.entries(r.perDriver).map(([n, c]) => `${n} ${c}`).join(', ')}.`); last = ''; refresh(); } catch (e) { toast(e.message, true); }
          };
        };
        const mb = $('#t-more', v); if (mb) mb.onclick = () => { shown += 50; refresh(); };
        $$('#t-list [data-when]', v).forEach((b) => { b.onclick = () => setWhen(b.dataset.when); });
      }
      // Deleted trips: kept 14 days with Restore, then deleted for good.
      $('#t-bin', v).onclick = async () => {
        let list;
        try { list = await api('dispatch.deletedTrips'); } catch (e) { toast(e.message, true); return; }
        const m = openModal({ title: 'Deleted trips', wide: true, onClose: () => { last = ''; refresh(); }, body: `<p class="small muted" style="margin-top:0">Deleted trips stay here for 14 days, then they are deleted for good.</p>
          ${list.length ? `<div class="tablewrap"><table><thead><tr><th>Pickup</th><th>Ref</th><th>Passenger</th><th>Route</th><th>Status</th><th class="r">Total</th><th>Deleted for good</th><th></th></tr></thead><tbody>
          ${list.map((t) => `<tr><td class="mono small" style="white-space:nowrap">${esc(fmtDT(t.pickupAt))}</td><td class="mono small">${esc(t.ref)}</td><td>${esc(t.passengerName)}</td><td class="small">${esc(t.pickup)}${t.dropoff ? `<br><span class="faint">→ ${esc(t.dropoff)}</span>` : ''}</td><td class="small">${esc(C.STATUS_LABELS[t.status] || t.status)}</td><td class="r num">${money(t.total)}</td><td class="small nowrap">${esc(fmtDate(t.goneAt))}</td><td><button class="btn sm nowrap" type="button" data-restore="${t.id}">Restore</button></td></tr>`).join('')}
          </tbody></table></div>` : '<div class="panel muted">No deleted trips.</div>'}` });
        $$('[data-restore]', m).forEach((b) => { b.onclick = async () => {
          try { await api('dispatch.restoreTrips', { ids: [b.dataset.restore] }); toast('Trip restored. It is back in the trips list.'); b.closest('tr').remove(); } catch (e) { toast(e.message, true); }
        }; });
      };
      let when = 'upcoming', shown = 50;
      const setWhen = (k) => { when = k; shown = 50; $$('#t-when button, #t-done', v).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.when === k))); refresh(); };
      $$('#t-when button, #t-done', v).forEach((b) => { b.onclick = () => setWhen(b.dataset.when); });
      let st = null;
      $('#t-q', v).oninput = (e) => { f.q = e.target.value; clearTimeout(st); st = setTimeout(() => { last = ''; refresh(); }, 200); };
      $('#t-status', v).onchange = (e) => { f.status = e.target.value; last = ''; refresh(); };
      $('#t-new', v).onclick = () => newBookingModal(() => { last = ''; refresh(); });
      $('#t-import', v).onclick = () => importModal(() => { last = ''; refresh(); });
      current = { poll: true, refresh };
      refresh();
    }

    // Calendar -----------------------------------------------------------------
    async function drawCalendar(v) {
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Calendar</h1><p class="muted">Every ride by day. Tap a ride to open it, or a day to see that week.</p></div><div class="row"><button class="btn primary" type="button" id="cal-new">New booking</button></div></div><div id="cal-host"></div>`;
      let drivers = [];
      try { drivers = await api('dispatch.drivers'); } catch (e) { /* filter is optional */ }
      const cal = rideCalendar($('#cal-host', v), {
        key: 'livery-cal-view-' + session.user.id,
        drivers: drivers.map((d) => ({ id: d.id, name: d.name })),
        load: (from, to) => api('dispatch.trips', { from, to }),
        open: (t, redraw) => tripModal(t.id, redraw),
      });
      $('#cal-new', v).onclick = () => newBookingModal(() => cal.refresh());
      current = { poll: true, refresh: (silent) => { if (!silent) cal.refresh(); } };
    }

    // Trip import: a CSV saved from Excel or Google Sheets, checked row by row before anything is saved.
    const IMPORT_COLS = [['date', 'Date'], ['time', 'Time'], ['passengerName', 'Passenger'], ['passengerPhone', 'Phone'], ['passengerEmail', 'Email'], ['pickup', 'Pickup'], ['dropoff', 'Drop-off'], ['vehicleType', 'Vehicle type'], ['passengers', 'Passengers'], ['service', 'Service'], ['hours', 'Hours'], ['flight', 'Flight'], ['account', 'Company account'], ['poNumber', 'PO number'], ['price', 'Price'], ['notes', 'Notes'], ['driver', 'Driver'], ['payment', 'Payment'], ['extRef', 'Old reference']];
    // Excel day number -> '2026-10-25' and/or '14:30'.
    const xlDate = (n) => { const d = new Date(Math.round((n - 25569) * 864e5)); return d.toISOString().slice(0, 10); };
    const xlTime = (n) => { const m = Math.round((n % 1) * 1440) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
    const IMPORT_ALIAS = { pickupdate: 'date', day: 'date', tripdate: 'date', servicedate: 'date', ridedate: 'date', reservationdate: 'date', pudate: 'date', datetime: 'date', pickupdatetime: 'date', pickupdateandtime: 'date', dateandtime: 'date', dateofservice: 'date', when: 'date',
      pickuptime: 'time', putime: 'time', ridetime: 'time', starttime: 'time', triptime: 'time',
      name: 'passengerName', passengername: 'passengerName', customer: 'passengerName', customername: 'passengerName', client: 'passengerName', clientname: 'passengerName', guest: 'passengerName', guestname: 'passengerName', rider: 'passengerName', leadpassenger: 'passengerName', fullname: 'passengerName', contact: 'passengerName',
      mobile: 'passengerPhone', phonenumber: 'passengerPhone', cell: 'passengerPhone', cellphone: 'passengerPhone', mobilenumber: 'passengerPhone', telephone: 'passengerPhone', tel: 'passengerPhone', contactnumber: 'passengerPhone', passengerphone: 'passengerPhone', customerphone: 'passengerPhone',
      emailaddress: 'passengerEmail', mail: 'passengerEmail', passengeremail: 'passengerEmail', customeremail: 'passengerEmail',
      from: 'pickup', pickupaddress: 'pickup', pickuplocation: 'pickup', pu: 'pickup', puaddress: 'pickup', origin: 'pickup', start: 'pickup', startaddress: 'pickup', pickuppoint: 'pickup',
      to: 'dropoff', dropoffaddress: 'dropoff', dropofflocation: 'dropoff', dropof: 'dropoff', do: 'dropoff', doaddress: 'dropoff', destination: 'dropoff', dest: 'dropoff', end: 'dropoff', endaddress: 'dropoff', drop: 'dropoff',
      vehicle: 'vehicleType', car: 'vehicleType', cartype: 'vehicleType', vehicletype: 'vehicleType', vehicleclass: 'vehicleType', class: 'vehicleType', model: 'vehicleType', carclass: 'vehicleType',
      pax: 'passengers', passengercount: 'passengers', ofpassengers: 'passengers', numberofpassengers: 'passengers', people: 'passengers', guests: 'passengers', persons: 'passengers', count: 'passengers',
      flightnumber: 'flight', flightno: 'flight', airlineflight: 'flight', airline: 'flight',
      servicetype: 'service', type: 'service', triptype: 'service', ridetype: 'service', duration: 'hours', hoursbooked: 'hours',
      account: 'account', company: 'account', corporateaccount: 'account', billto: 'account', po: 'poNumber', ponumber: 'poNumber', purchaseorder: 'poNumber',
      fare: 'price', total: 'price', amount: 'price', rate: 'price', cost: 'price', totalprice: 'price', quote: 'price', charge: 'price', totalfare: 'price',
      note: 'notes', comments: 'notes', comment: 'notes', instructions: 'notes', specialinstructions: 'notes', specialrequests: 'notes', remarks: 'notes', memo: 'notes', tripnotes: 'notes' };
    // Turns a sheet (header row + one trip per row) into trips, reading the
    // column names loosely. Returns { rows, used, ignored }.
    function importGrid(grid) {
      grid = grid.filter((r) => r && r.some((x) => x && String(typeof x === 'object' ? x.val : x).trim()));
      if (grid.length < 2) throw new Error('The file needs a header row and at least one trip.');
      const cell = (x) => (x && typeof x === 'object' ? x : { val: x == null ? '' : String(x), num: NaN });
      const norm = (h) => String(h).toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
      const keyOf = (h) => { const n = norm(h); if (!n) return null; const hit = IMPORT_COLS.find(([k, l]) => norm(l) === n || norm(k) === n); return hit ? hit[0] : IMPORT_ALIAS[n] || null; };
      const head = [...grid[0]].map((x) => cell(x).val.trim());
      const keys = []; const seen = new Set();
      head.forEach((h, i) => { const k = keyOf(h); keys[i] = k && !seen.has(k) ? k : null; if (k) seen.add(k); });
      if (!seen.has('date') || !seen.has('pickup')) throw new Error(`Couldn't find the ${!seen.has('date') ? 'date' : 'pickup address'} column. Name it "Date" or "Pickup" (or start from the template). Columns found: ${head.filter(Boolean).join(', ') || 'none'}.`);
      const rows = grid.slice(1).map((r) => {
        const o = {};
        keys.forEach((k, i) => {
          if (!k) return;
          const c = cell(r[i]);
          let v = c.val.trim();
          if (!isNaN(c.num) && v !== '') {
            if (k === 'date' && c.num > 20000) { v = xlDate(c.num); if (c.num % 1) o.time = o.time || xlTime(c.num); }
            else if (k === 'time' && c.num < 1) v = xlTime(c.num);
          }
          if (v !== '') o[k] = v;
        });
        return o;
      }).filter((o) => Object.keys(o).length);
      return { rows, used: head.map((h, i) => keys[i] ? [h, IMPORT_COLS.find(([k]) => k === keys[i])[1]] : null).filter(Boolean), ignored: head.filter((h, i) => h && !keys[i]) };
    }
    async function importFile(file) {
      if (/\.xls$/i.test(file.name)) throw new Error('Old Excel .xls files can\'t be read. In Excel, choose File > Save As > Excel Workbook (.xlsx) or CSV, then try again.');
      if (/\.xlsx$/i.test(file.name) || /spreadsheetml/.test(file.type)) return importGrid(await readXlsx(await file.arrayBuffer()));
      return importGrid(parseCsv((await file.text()).replace(/^\ufeff/, '')));
    }
    function importModal(done) {
      let rows = null;
      const norm2 = (x) => String(x).toLowerCase().replace(/[^a-z]/g, '');
      const m = openModal({
        title: 'Import trips', wide: true,
        body: `<div class="stack"><p class="small muted">Choose an Excel (.xlsx) or CSV file with one trip per row and a header row. Your own column names are fine: we match Date, Time, Passenger, Phone, Email, Pickup, Drop-off, Vehicle, Passengers, Flight, Price and Notes, and common names like Customer, From, To or Fare. Times are ${esc(session.company.name)}'s local time. We check every row first and save nothing until all rows are right.</p>
          <div class="row"><label class="btn sm primary"><input type="file" id="im-file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.xls" hidden>Choose Excel or CSV file</label><button class="btn sm" type="button" id="im-tpl">Download the template</button><span class="small faint" id="im-name"></span></div>
          <div id="im-cols"></div>
          <label class="switch"><input type="checkbox" id="im-past"><span>These rides are already done. Save them as completed trips.</span></label>
          <p class="small muted" id="im-pastnote" hidden style="margin:0">Past rides need a Driver column with the name of one of your drivers. They are saved as completed and paid. No message is sent and no card is charged. A ride that is already in LimoRelay is skipped.</p>
          <label class="switch" id="im-confirmrow"><input type="checkbox" id="im-confirm"><span>Send each passenger the booking confirmation</span></label>
          <div id="im-out"></div></div>`,
        footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="im-go" disabled>Import</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      $('#im-tpl', m).onclick = async () => {
        const d = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
        const sample = [IMPORT_COLS.map((c) => c[1]), [d, '14:30', 'Jordan Smith', '(206) 555-0100', 'jordan@example.com', 'Seattle-Tacoma International Airport (SEA)', '1201 3rd Ave, Seattle', 'Sedan', '1', 'Airport transfer', '', 'AS 330', '', '', '', 'Meet at baggage claim'], [d, '6:00 PM', 'Casey Lee', '(206) 555-0101', '', 'Space Needle, Seattle', '', 'SUV', '4', 'By the hour', '3', '', '', '', '450.00', '']];
        await saveFile('trip-import-template.csv', sample.map((r) => r.map((x) => /[",]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x).join(',')).join('\r\n'), 'text/csv');
      };
      const past = () => $('#im-past', m).checked;
      $('#im-past', m).onchange = () => { $('#im-pastnote', m).hidden = !past(); $('#im-confirmrow', m).hidden = past(); if (past()) $('#im-confirm', m).checked = false; if (rows) { rows = null; $('#im-go', m).disabled = true; $('#im-out', m).innerHTML = '<p class="small">Choose the file again.</p>'; } };
      const show = (res, saved) => {
        const sk = res.skipped ? ` ${res.skipped} already in LimoRelay, skipped.` : '';
        $('#im-out', m).innerHTML = `<p class="${res.bad ? 'needtag' : 'small'}">${saved ? `Imported ${res.saved} trips.${sk}` : res.bad ? `${res.bad} of ${res.rows.length} rows need fixing. Fix them in the spreadsheet and choose the file again.` : res.skipped ? `${res.rows.length - res.skipped} rows are ready.${sk}` : res.bad ? `${res.bad} of ${res.rows.length} rows need fixing. Fix them in the spreadsheet and choose the file again.` : `All ${res.rows.length} rows are ready.`}</p>
          <div class="tablewrap"><table><thead><tr><th>Row</th><th>Passenger</th><th>Pickup</th><th>Result</th></tr></thead><tbody>${res.rows.map((r) => `<tr><td class="mono small">${r.row + 1}</td><td>${esc(r.passengerName || '')}</td><td class="small">${r.ok ? `${esc(fmtDT(r.pickupAt))}<br><span class="faint">${esc(r.pickup)}</span>` : ''}</td><td class="small">${r.ok ? (r.skip ? `<span class="faint">${esc(r.note)}</span>` : r.ref ? `<span class="mono">${esc(r.ref)}</span>` : `${esc(r.vehicleType)} · ${money(r.total)}`) : `<span class="err-text">${esc(r.error)}</span>`}</td></tr>`).join('')}</tbody></table></div>`;
      };
      $('#im-file', m).onchange = async (e) => {
        const file = e.target.files[0]; if (!file) return;
        $('#im-name', m).textContent = file.name;
        $('#im-cols', m).innerHTML = '';
        try {
          const g = await importFile(file); rows = g.rows;
          $('#im-cols', m).innerHTML = `<p class="small"><b>Columns used:</b> ${g.used.map(([h, l]) => norm2(h) === norm2(l) ? esc(l) : `${esc(h)} → ${esc(l)}`).join(', ')}${g.ignored.length ? `<br><span class="faint">Not used: ${esc(g.ignored.join(', '))}</span>` : ''}</p>`;
          if (rows.length > 500) throw new Error(`The file has ${rows.length} trips. Import up to 500 at a time.`);
          const res = await api('dispatch.importTrips', { rows, check: true, completed: past() }); show(res); $('#im-go', m).disabled = !!res.bad;
        }
        catch (err) { rows = null; $('#im-go', m).disabled = true; $('#im-out', m).innerHTML = `<p class="err-text">${esc(err.message)}</p>`; }
        e.target.value = '';
      };
      $('#im-go', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { const res = await api('dispatch.importTrips', { rows, confirm: !past() && $('#im-confirm', m).checked, completed: past() }); show(res, true); $('#im-go', m).disabled = true; toast(`Imported ${res.saved} trips.`); done(); }
        catch (err) { $('#im-out', m).insertAdjacentHTML('afterbegin', `<p class="err-text">${esc(err.message)}</p>`); }
      });
    }

    // Flights ----------------------------------------------------------------
    // Seasonal email marketing: ready-made emails for each season. The owner
    // reviews, sends a test and presses Send; nothing goes out by itself.
    function drawMarketing(v) {
      const day = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      const today = () => new Date().toISOString().slice(0, 10);
      async function refresh() {
        let d;
        try { d = await api('marketing.overview'); } catch (e) { return showErr(v, e); }
        const drafts = d.campaigns.filter((x) => x.status === 'draft'), done = d.campaigns.filter((x) => x.status !== 'draft');
        const due = (sn) => sn.sendOn <= today();
        v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Marketing</h1>
            <p class="muted">Ready-made emails for each season. You check the text, send a test to yourself, then send it to your customers. Nothing goes out until you press Send.</p></div>
            <div class="row"><button class="btn" type="button" id="mk-newsms">Write a text</button><button class="btn" type="button" id="mk-review">Ask for Google reviews</button><button class="btn primary" type="button" id="mk-new">Write my own email</button></div></div>
          <div class="tiles" style="margin-bottom:16px">
            <div class="tile"><span class="label">Customers with email</span><b>${d.audience.all}</b></div>
            <div class="tile"><span class="label">Booked in the last 12 months</span><b>${d.audience.recent}</b></div>
            <div class="tile"><span class="label">Not booked in 90 days</span><b>${d.audience.lapsed}</b></div>
            <div class="tile"><span class="label">Unsubscribed</span><b>${d.audience.unsubscribed}</b></div>
          </div>
          <form class="panel stack" id="mk-addr" style="margin-bottom:16px;gap:8px">
            <label class="field"><span>Business mailing address</span><input name="address" value="${esc(d.address)}" placeholder="Street, city, state and ZIP"><span class="hint">Shown at the bottom of every marketing email. US law requires it, together with the unsubscribe link we add for you.</span></label>
            <div><button class="btn sm" type="submit">Save address</button></div></form>
          ${drafts.length ? `<h2 style="margin:18px 0 8px">Drafts</h2><div class="stack">${drafts.map((x) => `<div class="panel spread"><div class="stack" style="gap:2px"><b>${esc(x.name)}</b><span class="small muted">${esc(x.subject)}</span></div><div class="row"><button class="btn sm primary" type="button" data-edit="${x.id}">Open</button><button class="btn sm" type="button" data-del="${x.id}">Delete</button></div></div>`).join('')}</div>` : ''}
          <h2 style="margin:18px 0 8px">Automations</h2>
          <p class="small muted" style="margin:0 0 8px">Emails that go out by themselves when something happens. Switch on the ones you want and change the words if you like.</p>
          <div class="stack" id="mk-auto"><div class="panel faint small">Loading…</div></div>
          <h2 style="margin:18px 0 8px">Seasons</h2>
          <div class="mkgrid">${d.seasons.map((sn) => `<div class="panel stack mkcard${due(sn) ? ' due' : ''}" style="gap:6px">
              <div class="spread"><b>${esc(sn.name)}</b>${due(sn) ? '<span class="pill unpaid">Send now</span>' : ''}</div>
              <span class="small muted">Event: ${esc(day(sn.eventDate))}</span>
              <span class="small muted">Best day to send: ${esc(day(sn.sendOn))}</span>
              <span class="small faint">${sn.lastSent ? `Last sent ${esc(fmtDate(sn.lastSent))}` : 'Not sent yet'}</span>
              <div><button class="btn sm" type="button" data-season="${sn.key}">Prepare email</button></div></div>`).join('')}</div>
          <h2 style="margin:22px 0 8px">Sent</h2>
          ${done.length ? `<div class="tablewrap"><table><thead><tr><th>Campaign</th><th>Subject</th><th>Sent</th><th>Emails</th><th></th></tr></thead><tbody>${done.map((x) => `<tr><td><b>${esc(x.name)}</b>${x.channel === 'sms' ? ' <span class="pill off">Text</span>' : ''}</td><td class="small">${esc(x.channel === 'sms' ? x.body.slice(0, 80) : x.subject)}</td><td class="small">${x.status === 'sending' ? '<span class="pill unpaid">Sending</span>' : esc(fmtDT(x.sentAt || x.createdAt))}</td><td class="num">${x.sent} of ${x.total}</td><td>${x.status === 'sending' ? `<button class="btn sm" type="button" data-stop="${x.id}">Stop</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="panel muted">No campaign sent yet.</div>'}`;
        $('#mk-addr', v).onsubmit = async (e) => { e.preventDefault(); try { await api('marketing.settings', formData(e.target)); toast('Address saved.'); refresh(); } catch (err) { toast(err.message, true); } };
        $('#mk-newsms', v).onclick = () => editor(d, { seasonKey: 'custom', name: 'Text message', channel: 'sms', subject: '', body: 'Hi {first}, ', audience: 'all' });
        $('#mk-review', v).onclick = () => {
          if (!d.reviewUrl) return toast('Add your Google review link first: Texts & emails, Messages to passengers.', true);
          editor(d, { seasonKey: 'custom', name: 'Google review request', subject: `How was your ride with ${session.company.name}?`, body: `Hi {first},\n\nThank you for riding with {company} this past month.\n\n${/^carina ride/i.test(session.company.name) ? 'We are a small local company, and your' : 'Your'} Google review helps other travelers find us. Could you take a minute to leave one?\n\n${d.reviewUrl}\n\nThank you,\n${session.company.name} Team`, audience: '30d' });
        };
        $('#mk-new', v).onclick = () => editor(d, { seasonKey: 'custom', name: 'Custom email', subject: '', body: `Hi {first},\n\n\n\n${session.company.name}`, audience: 'all' });
        $$('[data-season]', v).forEach((b) => { b.onclick = () => { const sn = d.seasons.find((k) => k.key === b.dataset.season); editor(d, { seasonKey: sn.key, name: sn.name, subject: sn.subject, body: sn.body, audience: 'all' }); }; });
        $$('[data-edit]', v).forEach((b) => { b.onclick = () => editor(d, d.campaigns.find((k) => k.id === b.dataset.edit)); });
        $$('[data-del]', v).forEach((b) => { b.onclick = async () => { try { await api('marketing.remove', { id: b.dataset.del }); toast('Draft deleted.'); refresh(); } catch (err) { toast(err.message, true); } }; });
        $$('[data-stop]', v).forEach((b) => { b.onclick = async () => { try { await api('marketing.remove', { id: b.dataset.stop }); toast('Stopped. No more emails go out for this campaign.'); refresh(); } catch (err) { toast(err.message, true); } }; });
        drawAutos($('#mk-auto', v));
        if (pendingMk) { const pm = pendingMk, aud = pendingMk.audience; pendingMk = null; editor(d, { seasonKey: 'custom', name: aud === 'lapsed' ? 'We miss you' : aud.startsWith('list:') ? `Email to ${pm.listName || 'saved list'}` : `Email to ${aud.slice(4)} customers`, subject: aud === 'lapsed' ? `We miss you at ${session.company.name}` : `News from ${session.company.name}`, body: aud === 'lapsed' ? `Hi {first},\n\nIt has been a while since your last ride with us. We would love to drive you again.\n\nBook your next ride online or call us at {phone}.\n\n${session.company.name}` : `Hi {first},\n\n\n\n${session.company.name}`, audience: aud }); }
        if (done.some((x) => x.status === 'sending')) setTimeout(() => { if (document.body.contains(v) && $('#mk-addr', v)) refresh(); }, 15000);
      }
      async function drawAutos(box) {
        let a;
        try { a = await api('dispatch.automations'); } catch (e) { return showErr(box, e); }
        const unitTxt = { h: 'hours', m: 'minutes', d: 'days' };
        box.innerHTML = a.rules.map((r) => `<div class="panel spread" style="gap:12px;flex-wrap:wrap"><div class="stack" style="gap:2px;flex:1;min-width:220px"><b>${esc(r.name)}</b>
            <span class="small muted">${r.unit ? `${r.delay} ${unitTxt[r.unit]} ${esc(r.when.replace(/^(hours|minutes|days) /, ''))}` : esc(r.when)} · “${esc(r.subject.replace(/\{company\}/g, session.company.name).replace(/\{quote\}/g, 'Q-0001'))}”</span>
            <span class="small faint">${r.sent30} sent in the last 30 days${r.marketing ? ' · marketing email: unsubscribe link and your address are added' : ''}</span></div>
            <div class="row" style="gap:10px"><button class="btn sm" type="button" data-aedit="${r.key}">Edit</button><label class="switch"><input type="checkbox" data-aon="${r.key}" ${r.on ? 'checked' : ''}><span>${r.on ? 'On' : 'Off'}</span></label></div></div>`).join('');
        $$('[data-aon]', box).forEach((el) => { el.onchange = async () => { try { await api('dispatch.saveAutomation', { key: el.dataset.aon, on: el.checked }); toast(el.checked ? 'Switched on.' : 'Switched off.'); drawAutos(box); } catch (err) { el.checked = !el.checked; toast(err.message, true); } }; });
        $$('[data-aedit]', box).forEach((b) => { b.onclick = () => {
          const r = a.rules.find((x) => x.key === b.dataset.aedit);
          const m = openModal({ title: r.name, wide: true, body: `<form id="au-f" class="stack" novalidate>
              ${r.unit ? `<label class="field"><span>Send after (${unitTxt[r.unit]})</span><input name="delay" type="number" min="1" value="${r.delay}"><span class="hint">${esc(r.when)}</span></label>` : ''}
              <label class="field"><span>Subject</span><input name="subject" maxlength="140" value="${esc(r.subject)}"></label>
              <label class="field"><span>Email text</span><textarea name="body" rows="10">${esc(r.body)}</textarea><span class="hint">{first} = first name, {company} = your company, {phone} = your phone, {link} = booking or quote link${r.key.startsWith('quote') ? ', {quote} = quote number' : ''}${r.key === 'unfinished' ? ', {ride} = the ride they started' : ''}.</span></label>
              <div id="au-err"></div></form>`,
            footer: '<button class="btn" type="button" id="au-reset">Use the original words</button><button class="btn" type="button" id="au-test">Send a test to me</button><span class="grow"></span><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="au-save">Save</button>' });
          $('[data-close]', m).onclick = closeModal;
          const f = $('#au-f', m);
          $('#au-reset', m).onclick = () => { f.subject.value = r.defSubject; f.body.value = r.defBody; };
          $('#au-save', m).onclick = (e) => busy(e.currentTarget, async () => { try { await api('dispatch.saveAutomation', { key: r.key, ...formData(f) }); closeModal(); toast('Saved.'); drawAutos(box); } catch (err) { showErr($('#au-err', m), err); } });
          $('#au-test', m).onclick = (e) => busy(e.currentTarget, async () => { try { await api('dispatch.saveAutomation', { key: r.key, ...formData(f) }); const t = await api('dispatch.testAutomation', { key: r.key }); toast(`Test sent to ${t.to}.`); } catch (err) { showErr($('#au-err', m), err); } });
        }; });
      }
      function editor(d, c) {
        let cid = c.id || null;
        const sms = c.channel === 'sms';
        const S = d.sms || { all: 0, recent: 0, lapsed: 0, tags: {}, price: 0.05 };
        const aud = sms
          ? [['all', `All customers who agreed to texts (${S.all})`], ['30d', `Agreed to texts and rode in the last 30 days (${S.rode30 || 0})`], ['12m', `Agreed to texts and booked in the last 12 months (${S.recent})`], ['lapsed', `Agreed to texts, not booked in 90 days (${S.lapsed})`], ...(d.tags || []).map((t) => ['tag:' + t.tag, `Tagged ${t.tag}, agreed to texts (${S.tags[t.tag] || 0})`]), ...(d.lists || []).map((l) => ['list:' + l.id, `List ${l.name}, agreed to texts (${l.sms})`])]
          : [['all', `All customers with an email (${d.audience.all})`], ['30d', `Rode in the last 30 days (${d.audience.rode30})`], ['12m', `Customers who booked in the last 12 months (${d.audience.recent})`], ['lapsed', `Customers not booked in 90 days (${d.audience.lapsed})`], ...(d.tags || []).map((t) => ['tag:' + t.tag, `Customers tagged ${t.tag} (${t.count})`]), ...(d.lists || []).map((l) => ['list:' + l.id, `List ${l.name} (${l.count})`])];
        const m = openModal({ title: sms ? (c.name || 'Text message') : c.name, wide: true, body: `<form id="mk-form" class="stack" novalidate>
            <input type="hidden" name="channel" value="${sms ? 'sms' : 'email'}">
            ${sms ? `<div class="note small">Texts go only to customers who ticked the text messages box when they booked, and never to anyone who texted STOP. "${esc(session.company.name)}:" goes at the start and "Reply STOP to opt out." at the end. Each text costs $${Number(S.price).toFixed(2)}.</div>
            <label class="field"><span>Text</span><textarea name="body" rows="4" maxlength="300" id="mk-smsbody">${esc(c.body)}</textarea><span class="hint"><span id="mk-len"></span> {first} = first name, {link} = your booking page.</span></label>`
            : `<label class="field"><span>Subject</span><input name="subject" maxlength="120" value="${esc(c.subject)}"></label>
            <label class="field"><span>Email text</span><textarea name="body" rows="12">${esc(c.body)}</textarea><span class="hint">{first} becomes the customer's first name. {company} becomes your company name. A "Book a ride" button, your address and the unsubscribe link are added for you.</span></label>`}
            <label class="field"><span>Send to</span><select name="audience">${aud.map(([k, l]) => `<option value="${esc(k)}" ${(c.audience || 'all') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
            <div id="mk-err"></div></form>`,
          footer: `<button class="btn" type="button" id="mk-save">Save draft</button><button class="btn" type="button" id="mk-test">${sms ? 'Send a test text to me' : 'Send a test to me'}</button><button class="btn primary" type="button" id="mk-send">${sms ? 'Text customers' : 'Send to customers'}</button>` });
        const sb = $('#mk-smsbody', m);
        if (sb) { const len = () => { const n = session.company.name.length + 2 + sb.value.length + 23; $('#mk-len', m).textContent = `About ${n} characters${n > 160 ? ` (${Math.ceil(n / 153)} texts each)` : ''}.`; }; sb.oninput = len; len(); }
        const save = async () => { const f = formData($('#mk-form', m)); const r = await api('marketing.save', { ...f, id: cid, seasonKey: c.seasonKey, name: c.name }); cid = r.id; return r; };
        const run = (btn, fn) => busy(btn, async () => { $('#mk-err', m).innerHTML = ''; try { await fn(); } catch (err) { showErr($('#mk-err', m), err); } });
        $('#mk-save', m).onclick = (e) => run(e.currentTarget, async () => { await save(); toast('Draft saved.'); closeModal(); refresh(); });
        $('#mk-test', m).onclick = (e) => run(e.currentTarget, async () => { await save(); const r = await api('marketing.test', { id: cid }); toast(sms ? `Test text sent to ${r.to}.` : `Test sent to ${r.to}. Check your inbox.`); });
        $('#mk-send', m).onclick = (e) => run(e.currentTarget, async () => {
          const r = await save();
          if (!r.count) throw new Error('No customers to send to.');
          const box = $('#mk-err', m);
          box.innerHTML = `<div class="note stack" style="gap:8px"><b>${sms ? `Text ${r.count} customer${r.count === 1 ? '' : 's'}? About $${(r.count * Number(S.price)).toFixed(2)}.` : `Send "${esc(r.subject)}" to ${r.count} customer${r.count === 1 ? '' : 's'}?`}</b><span class="small">This cannot be undone. ${sms ? 'Texts' : 'Emails'} go out over the next few minutes.</span><div class="row"><button class="btn primary" type="button" id="mk-yes">Yes, send to ${r.count}</button><button class="btn" type="button" id="mk-no">Not yet</button></div></div>`;
          $('#mk-no', box).onclick = () => { box.innerHTML = ''; };
          $('#mk-yes', box).onclick = (ev) => busy(ev.currentTarget, async () => { try { await api('marketing.send', { id: cid, expect: r.count }); closeModal(); toast(`Sending to ${r.count} customers.`); refresh(); } catch (err) { showErr(box, err); } });
        });
      }
      refresh();
    }
    function drawFlights(v) {
      let last = '';
      async function refresh(silent, force) {
        let d;
        try { d = await api('dispatch.flights', { force: !!force }); } catch (e) { if (!silent) showErr(v, e); return; }
        if (force && d.moved.length) toast(`Pickup moved for ${d.moved.join(', ')}. Drivers and passengers told.`);
        else if (force) toast('All flights checked.');
        const sig = JSON.stringify(d); if (sig === last) return; last = sig;
        const s = d.settings;
        const late = d.trips.filter((t) => t.flightInfo && t.flightInfo.delayMin && t.flightInfo.status !== 'landed').length;
        v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Flights</h1>
            <p class="muted">Every trip with a flight number in the next two days. The system checks them every few minutes${s.lastRun ? `, last at ${esc(fmtTime(s.lastRun))}` : ''}.</p></div>
            <button class="btn primary" type="button" id="fl-check">Check all flights now</button></div>
          <div class="tiles" style="margin-bottom:16px">
            <div class="tile"><span class="label">Flights tracked</span><b>${d.trips.length}</b></div>
            <div class="tile"><span class="label">Running late</span><b>${late}</b></div>
            <div class="tile"><span class="label">Pickups moved</span><b>${d.trips.filter((t) => t.pickupAt !== t.scheduledPickupAt).length}</b></div>
          </div>
          <form class="panel row" id="fl-set" style="margin-bottom:16px;gap:18px">
            <label class="switch"><input type="checkbox" id="fl-auto" name="autoAdjust" ${s.autoAdjust ? 'checked' : ''} ${isAdmin ? '' : 'disabled'}><span>Move pickup times automatically when an arriving flight is late</span></label>
            <label class="row small">Only when late by at least <input class="input" style="width:80px" type="number" id="fl-min" name="minDelay" min="0" max="180" value="${s.minDelay}" ${isAdmin ? '' : 'disabled'}> min</label>
            ${isAdmin ? '<button class="btn sm" type="submit">Save</button>' : '<span class="small faint">Only the company admin can change this.</span>'}
          </form>
          ${d.trips.length ? `<div class="tablewrap"><table><thead><tr><th>Pickup</th><th>Trip</th><th>Flight</th><th>Status</th><th>Scheduled</th><th>Now expected</th><th>Terminal</th><th>Driver</th><th></th></tr></thead><tbody>
          ${d.trips.map((t) => { const f = t.flightInfo || {}; const apply = f.suggestedPickup && f.suggestedPickup !== t.pickupAt && ['confirmed', 'assigned', 'accepted', 'en_route'].includes(t.status);
            return `<tr class="click" data-id="${t.id}"><td class="mono small" style="white-space:nowrap">${esc(fmtDT(t.pickupAt))}${t.pickupAt !== t.scheduledPickupAt ? `<br><span class="faint">was ${esc(fmtTime(t.scheduledPickupAt))}</span>` : ''}</td>
              <td><span class="mono small">${esc(t.ref)}</span><br>${esc(t.passengerName)}</td>
              <td><b class="mono">${esc(t.flight)}</b><br><span class="small faint">${esc(f.airline || '')} · ${f.kind === 'departure' ? 'departing' : 'arriving'}${f.airport ? ' ' + esc(f.airport) : ''}</span></td>
              <td>${flightPill(f)}</td><td class="mono small">${f.scheduled ? esc(fmtTime(f.scheduled)) : ''}</td><td class="mono small"><b>${f.estimated ? esc(fmtTime(f.estimated)) : ''}</b></td>
              <td class="small">${esc(f.terminal || '')}${f.claim ? ` · claim ${f.claim}` : ''}</td><td class="small">${t.driver ? esc(t.driver.name) : '<span class="warntext">Unassigned</span>'}</td>
              <td>${apply ? `<button class="btn sm" type="button" data-apply="${t.id}">Move pickup</button>` : ''}</td></tr>`; }).join('')}
          </tbody></table></div>` : '<div class="panel muted">No upcoming trips have a flight number.</div>'}
          <p class="small faint" style="margin-top:10px">Flight times are simulated in this version. Connecting FlightAware gives live times, gates and delays.</p>`;
        $('#fl-check', v).onclick = (e) => busy(e.currentTarget, () => { last = ''; return refresh(false, true); });
        $('#fl-set', v).onsubmit = async (e) => { e.preventDefault(); try { await api('dispatch.saveFlightSettings', formData(e.target)); toast('Flight settings saved.'); last = ''; refresh(); } catch (err) { toast(err.message, true); } };
        $$('tr[data-id]', v).forEach((r) => { r.onclick = (e) => { if (e.target.closest('[data-apply]')) return; tripModal(r.dataset.id, () => { last = ''; refresh(); }); }; });
        $$('[data-apply]', v).forEach((b) => { b.onclick = () => busy(b, async () => { try { await api('dispatch.applyFlight', { id: b.dataset.apply }); toast('Pickup moved. Driver and passenger told.'); last = ''; refresh(); } catch (err) { toast(err.message, true); } }); });
      }
      current = { poll: true, refresh };
      v.innerHTML = '<p class="faint">Loading…</p>';
      refresh();
    }

    // Phone agent --------------------------------------------------------------
    // The AI that answers the company phone: its settings and every call it took.
    const CALL_OUTCOME = { booked: 'Booked a ride', changed: 'Changed a ride', cancelled: 'Cancelled a ride', message: 'Message for the office', transferred: 'Sent to the office', answered: 'Answered questions', 'hung up': 'Hung up', missed: 'Missed (office did not answer)' };
    function drawPhone(v) {
      let last = '';
      async function refresh(silent) {
        let d;
        try { d = await api('dispatch.phoneAgent'); } catch (e) { if (!silent) showErr(v, e); return; }
        const sig = JSON.stringify(d); if (sig === last) return; last = sig;
        const s = d.settings, dis = isAdmin ? '' : 'disabled';
        v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Phone agent</h1>
            <p class="muted">An AI assistant answers your phone in a natural voice. It gives prices from your rates, books, changes and cancels rides, and tells callers where their chauffeur is. Customized tours go to your office. Messages it takes land in the Inbox.</p></div>
            <span class="pill ${s.on && d.live ? 's-completed' : 's-cancelled'}">${s.on && d.live ? 'Answering calls' : s.on ? 'On, waiting for the server key' : 'Off'}</span></div>
          <form class="panel stack" id="pa-set" style="margin-bottom:16px;gap:12px">
            <label class="switch"><input type="checkbox" name="on" ${s.on ? 'checked' : ''} ${dis}><span>Answer calls with the phone agent</span></label>
            <div class="row" style="gap:12px;flex-wrap:wrap">
              <label class="stack small" style="flex:1;min-width:200px">Phone number it answers (your Twilio number)<input class="input" name="number" value="${esc(s.number)}" placeholder="(206) 555-0100" ${dis}></label>
              <label class="stack small" style="flex:1;min-width:200px">Send calls to this number when a person is needed<input class="input" name="transferTo" value="${esc(s.transferTo)}" placeholder="${esc(session.company.phone || '(206) 555-0147')}" ${dis}></label>
            </div>
            <label class="stack small">Greeting (leave blank for the standard one)<input class="input" name="greeting" maxlength="300" value="${esc(s.greeting)}" placeholder="Thank you for calling ${esc(session.company.name)}. This is the virtual assistant. How can I help you today?" ${dis}></label>
            <label class="stack small">What the agent should know (areas you serve, special rules, answers to common questions)<textarea class="input" name="notes" rows="5" maxlength="3000" placeholder="We serve Seattle, Bellevue and all three airports. Wine tours and sightseeing are planned with the office." ${dis}>${esc(s.notes)}</textarea></label>
            <label class="stack small">More things your callers say (one per line). The agent already knows the suggestions below.<textarea class="input" name="phrases" rows="3" maxlength="2000" placeholder="Can you pick us up at the Westin?&#10;Do you go to Snoqualmie Casino?" ${dis}>${esc(s.phrases || '')}</textarea></label>
            <label class="switch"><input type="checkbox" name="fastVoice" ${s.fastVoice ? 'checked' : ''} ${dis}><span>Fast voice: answers in under a second, sounds more natural, and stops talking when the caller talks (Twilio charges about 7 cents a minute extra)</span></label><span class="small faint">Before you switch it on: in Twilio, go to Voice, Settings, Privacy &amp; Security and accept the AI features terms. If the fast voice fails on a call, that call carries on with the standard voice.</span>
            <label class="switch"><input type="checkbox" name="canCancel" ${s.canCancel ? 'checked' : ''} ${dis}><span>Let the agent cancel rides (late cancellations keep your fee)</span></label>
            <label class="switch"><input type="checkbox" name="onPage" ${s.onPage !== false ? 'checked' : ''} ${dis}><span>Show the agent's number at the top of your booking page (while the agent is on)</span></label>
            <label class="switch"><input type="checkbox" name="chat" ${s.chat ? 'checked' : ''} ${dis}><span>Website chat: the agent answers questions and gives prices in a chat box on your booking page and your website</span></label>
            <label class="switch"><input type="checkbox" name="chatBook" ${s.chatBook ? 'checked' : ''} ${dis}><span>Let the chat book rides (it asks for name, mobile and flight, confirms the price, then texts the card link)</span></label><span class="small faint">The chat never changes or cancels rides. Without booking switched on, it sends visitors to your booking page. Messages it takes land in the Inbox, and chats show under Recent calls. For your own website, add this line before &lt;/body&gt;: <span class="mono">&lt;script src="${esc((session.company.domain ? 'https://' + session.company.domain : location.origin))}/chat.js" data-company="${esc(session.company.slug)}" async&gt;&lt;/script&gt;</span></span>
            ${isAdmin ? '<div><button class="btn primary sm" type="submit">Save</button></div>' : '<span class="small faint">Only the company admin can change this.</span>'}
          </form>
          <details class="panel" style="margin-bottom:16px"><summary><b>What callers can say</b> <span class="small muted">(${(d.phrases || []).reduce((n, g) => n + g.phrases.length, 0)} suggestions the agent understands)</span></summary>
            <div class="stack" style="gap:12px;margin-top:12px">${(d.phrases || []).map((g) => `<div><b class="small">${esc(g.group)}</b>
              <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">${g.phrases.map((x) => `<span class="pill">${esc(x)}</span>`).join('')}</div></div>`).join('')}</div>
          </details>
          <h2 style="margin:0 0 8px">Recent calls</h2>
          ${d.calls.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>Caller</th><th>What happened</th><th>Rides</th><th>Length</th></tr></thead><tbody>
            ${d.calls.map((c) => `<tr class="click" data-call="${esc(c.id)}"><td class="mono small" style="white-space:nowrap">${esc(fmtDT(c.at))}</td><td>${esc(c.callerName || '')}<br><span class="small faint mono">${esc(c.from || 'Hidden number')}</span></td>
              <td>${esc(CALL_OUTCOME[c.outcome] || (c.endedAt ? 'Answered questions' : 'On the line now'))}</td><td class="mono small">${esc((c.refs || []).join(', '))}</td><td class="small">${c.seconds ? `${Math.floor(c.seconds / 60)}:${String(c.seconds % 60).padStart(2, '0')}` : ''}</td></tr>`).join('')}
          </tbody></table></div>` : '<div class="panel muted">No calls yet. Once the agent is on, every call shows here with what was said.</div>'}`;
        $('#pa-set', v).onsubmit = async (e) => { e.preventDefault(); try { await api('dispatch.savePhoneAgent', { settings: formData(e.target) }); toast('Phone agent saved.'); last = ''; refresh(); } catch (err) { toast(err.message, true); } };
        $$('tr[data-call]', v).forEach((r) => { r.onclick = async () => {
          let c; try { c = await api('dispatch.callDetail', { id: r.dataset.call }); } catch (err) { toast(err.message, true); return; }
          openModal({ title: `Call from ${c.callerName || c.from || 'a hidden number'}`, wide: true,
            body: `<p class="small muted">${esc(fmtDT(c.at))} · ${esc(CALL_OUTCOME[c.outcome] || 'Answered questions')}${(c.refs || []).length ? ` · ${esc(c.refs.join(', '))}` : ''}</p>
              <div class="stack" style="gap:8px">${(c.transcript || []).map((x) => x.who === 'system' ? `<div class="small" style="color:var(--danger,#b42318)"><b>Problem</b> ${esc(x.text)}</div>` : `<div><b class="small">${x.who === 'agent' ? 'Agent' : 'Caller'}</b><div>${esc(x.text)}</div></div>`).join('') || '<p class="faint">Nothing was said.</p>'}</div>` });
        }; });
        drawMissed();
      }
      // Missed-call text back: a caller the office could not pick up gets one text.
      async function drawMissed() {
        let mt; try { mt = await api('dispatch.missedText'); } catch (e) { return; }
        const pg = $('#pa-set', v); if (!pg || $('#mt-set', v)) return;
        const box = document.createElement('form'); box.className = 'panel stack'; box.id = 'mt-set'; box.style.cssText = 'margin-bottom:16px;gap:10px';
        box.innerHTML = `<h2 style="margin:0">Missed-call text back</h2>
          <p class="small muted" style="margin:0">When someone calls your LimoRelay number${mt.number ? ` (${esc(fmtPhone(mt.number))})` : ''} and the office does not pick up, or they hang up before anyone talks, they get one text right away. Replies land in your Inbox. To catch calls to your own business line too, set that line to forward unanswered calls to your LimoRelay number (ask your phone company for "forward on no answer"). ${mt.sent30} sent in the last 30 days.</p>
          <label class="switch"><input type="checkbox" name="on" ${mt.on ? 'checked' : ''} ${isAdmin ? '' : 'disabled'}><span>Text callers we miss</span></label>
          <label class="field"><span>Text</span><textarea name="body" rows="2" maxlength="300" ${isAdmin ? '' : 'disabled'}>${esc(mt.body)}</textarea><span class="hint">"${esc(session.company.name)}:" goes first and "Reply STOP to opt out." last. {link} = your booking page. Each text costs 5 cents.</span></label>
          ${isAdmin ? '<div><button class="btn sm primary" type="submit">Save</button></div>' : ''}`;
        pg.after(box);
        box.onsubmit = async (e) => { e.preventDefault(); try { await api('dispatch.saveMissedText', formData(box)); toast('Saved.'); } catch (err) { toast(err.message, true); } };
      }
      current = { poll: true, refresh };
      v.innerHTML = '<p class="faint">Loading…</p>';
      refresh();
    }

    // Drivers ----------------------------------------------------------------
    let driverSub = 'list';
    function drawDrivers(v) {
      current = { poll: false };
      v.innerHTML = `<div class="subtabs">${[['list', 'Drivers'], ['auto', 'Auto-dispatch'], ...(P.pay ? [['pay', 'Driver pay']] : [])].map(([k, l]) => `<button type="button" data-sub="${k}" aria-pressed="${driverSub === k}">${l}</button>`).join('')}</div><div id="dv"></div>`;
      $$('[data-sub]', v).forEach((b) => { b.onclick = () => { driverSub = b.dataset.sub; drawDrivers(v); }; });
      const host = $('#dv', v);
      ({ list: driverList, auto: autoDispatchView, pay: driverPayView })[driverSub](host, () => drawDrivers(v));
    }
    async function driverList(host, redraw) {
      let drivers, vehicles;
      try { [drivers, vehicles] = await Promise.all([api('dispatch.drivers'), api('dispatch.vehicles')]); } catch (e) { return showErr(host, e); }
      host.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Drivers</h1><p class="muted">Each driver signs in to the driver app with their own email and password. Open a driver for their documents, pay and reviews.</p></div><button class="btn primary" type="button" id="dr-add">Add driver</button></div>
        <div class="tablewrap"><table><thead><tr><th>Driver</th><th>Usual vehicle</th><th>Today</th><th class="r">Rating</th><th class="r">Accepts</th><th class="r">On time</th><th class="r">Trips (30 days)</th><th>Documents</th></tr></thead><tbody>
        ${drivers.map((d) => `<tr class="click" data-id="${d.id}"><td><div class="row" style="gap:10px;flex-wrap:nowrap">${face(d.name, d.photo, 'sm')}<div><b>${esc(d.name)}</b><br><span class="mono small faint">${esc(d.phone)}</span></div></div></td>
          <td class="small">${esc((vehicles.find((x) => x.id === d.vehicleId) || {}).name || '—')}</td>
          <td>${!d.active ? '<span class="pill off">Login disabled</span>'  : d.available ? '<span class="pill s-on_board">Available</span>' : '<span class="pill off">Off duty</span>'}</td>
          <td class="r num">${d.rating == null ? '—' : `<span class="stars">★</span> ${d.rating.toFixed(1)}`}</td><td class="r num">${pct(d.acceptance)}</td><td class="r num">${pct(d.onTime)}</td><td class="r num">${d.completed30}</td>
          <td><div class="row" style="gap:4px">${docPill('License', d.licenseExp)}${docPill('Permit', d.permitExp)}</div></td></tr>`).join('') || '<tr><td colspan="8" class="faint">No drivers yet.</td></tr>'}
        </tbody></table></div>`;
      $('#dr-add', host).onclick = () => driverModal(null, vehicles, redraw);
      $$('tr[data-id]', host).forEach((r) => { r.onclick = () => driverModal(r.dataset.id, vehicles, redraw); });
    }
    async function driverModal(id, vehicles, done) {
      let data = { driver: { name: '', email: '', phone: '', active: true, payType: 'percent', payRate: 35 }, stats: null, recent: [] };
      if (id) { try { data = await api('dispatch.driver', { id }); } catch (e) { return toast(e.message, true); } }
      const d = data.driver, s = data.stats;
      const m = openModal({
        title: id ? d.name : 'Add driver', wide: true, onClose: done,
        body: `${s ? `<div class="tiles">
            <div class="tile"><span class="label">Rating</span><b>${s.rating == null ? '—' : s.rating.toFixed(1)}</b><span class="small faint">${s.ratings} ratings</span></div>
            <div class="tile"><span class="label">Accepts trips</span><b>${pct(s.acceptance)}</b></div>
            <div class="tile"><span class="label">On time</span><b>${pct(s.onTime)}</b></div>
            <div class="tile"><span class="label">Last 30 days</span><b>${s.completed30} trips</b><span class="small faint">${money0(s.revenue30)} billed</span></div></div>` : ''}
          ${id ? `<div id="dm-photo">${photoField(d.name, d.photo, 'dm-photofile')}</div>` : ''}
          ${id && d.phone ? `<div class="row"><button class="btn primary sm" type="button" id="dm-call">Call ${esc(d.name.split(' ')[0])}</button><button class="btn sm" type="button" id="dm-text">Text ${esc(d.name.split(' ')[0])}</button></div>` : ''}
          <form id="dm" class="stack" novalidate>
            <h3>Contact and login</h3>
            <div class="grid3"><label class="field"><span>Full name</span><input id="dm-name" name="name" value="${esc(d.name)}"></label>
              <label class="field"><span>Mobile</span><input id="dm-phone" name="phone" type="tel" value="${esc(d.phone)}"></label>
              <label class="field"><span>Email (sign-in)</span><input id="dm-email" name="email" type="email" value="${esc(d.email)}"></label></div>
            <div class="grid3"><label class="field"><span>${id ? 'New password' : 'Password'}</span><input id="dm-pass" name="password" type="text" autocomplete="new-password" placeholder="${id ? 'Leave blank to keep' : 'At least 8 characters'}"></label>
              <label class="switch" style="align-self:end;min-height:40px"><input type="checkbox" id="dm-active" name="active" ${d.active === false ? '' : 'checked'}><span>Login enabled</span></label></div>
            <h3>Pay</h3>
            <div class="grid3"><label class="field"><span>Paid by</span><select id="dm-paytype" name="payType">${Object.entries(C.PAY_TYPES).map(([k, l]) => `<option value="${k}" ${d.payType === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
              <label class="field"><span>Rate</span><input id="dm-payrate" name="payRate" type="number" min="0" step="0.5" value="${d.payRate}"><span class="hint">Percent, or dollars per hour or trip. Tips and tolls always go to the driver.</span></label>
              <label class="field"><span>Hire date</span><input id="dm-hire" name="hireDate" type="date" value="${esc(d.hireDate || '')}"></label></div>
            <label class="field"><span>Notes</span><textarea id="dm-notes" name="notes">${esc(d.notes || '')}</textarea></label>
            <div id="dm-err"></div>
            <div class="row"><button class="btn primary" type="submit">${id ? 'Save driver' : 'Add driver'}</button>${id ? `<button class="btn" type="button" id="dm-login">${d.active === false ? 'Reactivate and email login' : 'Email login link'}</button><button class="btn" type="button" id="dm-del">Delete driver</button>` : ''}</div>
            ${id ? `<p class="small muted" style="margin:0">${d.active === false ? 'This login is turned off. The button turns it back on and emails a link to choose a new password.' : 'Emails a link to choose a new password, for a driver who forgot it or is setting up a new phone.'}</p>` : ''}
          </form>
          ${id ? `
            ${s.reviews.length ? `<div class="stack"><h3>Recent reviews</h3>${s.reviews.map((r) => `<div class="qline"><span><span class="stars">${stars(r.stars)}</span> ${esc(r.comment)}</span><span class="mono small faint">${esc(r.ref)}</span></div>`).join('')}</div>` : ''}
            ${data.recent.length ? `<div class="stack"><h3>Recent trips</h3><div class="tablewrap"><table><tbody>${data.recent.map((t) => `<tr><td class="mono small">${esc(fmtDT(t.pickupAt))}</td><td class="mono small">${esc(t.ref)}</td><td class="small">${esc(t.passengerName)}</td><td>${pill(t)}</td><td class="r num">${money(t.price.total)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}` : ''}`,
      });
      const reopen = () => { m._onClose = null; closeModal(); driverModal(id, vehicles, done); };
      const drawPhoto = (photo) => { const h = $('#dm-photo', m); if (!h) return; h.innerHTML = photoField(d.name, photo, 'dm-photofile'); wirePhoto(h, 'dm-photofile', async (p) => { const r = await api('dispatch.setDriverPhoto', { id, photo: p }); drawPhoto(r.photo); }); };
      if (id) drawPhoto(d.photo);
      const db1 = $('#dm-del', m); if (db1) db1.onclick = () => {
        if (!confirm(`Delete ${d.name}?\n\nThis removes the driver and their login. It cannot be undone. A driver with trips on record cannot be deleted: turn off "Login enabled" instead.`)) return;
        busy(db1, async () => { try { await api('dispatch.deleteDriver', { id }); toast(`${d.name} deleted.`); closeModal(); done && done(); } catch (err) { showErr($('#dm-err', m), err); } });
      };
      const dmc = $('#dm-call', m); if (dmc) dmc.onclick = () => { m._onClose = null; officeCall(dmc, { driverId: id, fallback: d.phone }, d.name.split(' ')[0]); };
      const dmt = $('#dm-text', m); if (dmt) dmt.onclick = () => { inboxOpen = { key: d.phone }; m._onClose = null; closeModal(); go2('inbox'); };
      const lb = $('#dm-login', m); if (lb) lb.onclick = () => busy(lb, async () => {
        try {
          const r = await api('dispatch.sendDriverLogin', { id });
          if (r.link) {
            const mm = openModal({ title: 'Login link', body: `<div class="stack"><div class="note warn">Email isn't switched on yet, so nothing was emailed${r.reactivated ? '. The login is turned on again' : ''}. Send this link to ${esc(d.name)} yourself. It works for 7 days.</div><div class="row"><input class="input grow mono small" readonly id="dl-link" value="${esc(r.link)}"><button class="btn sm" type="button" id="dl-copy">Copy</button></div></div>`, footer: '<button class="btn" type="button" data-close>Done</button>' });
            $('[data-close]', mm).onclick = () => { mm._onClose = null; closeModal(); driverModal(id, vehicles, done); };
            $('#dl-copy', mm).onclick = async () => { const inp = $('#dl-link', mm); try { await navigator.clipboard.writeText(inp.value); toast('Link copied.'); } catch (e) { inp.select(); toast('Press Ctrl+C or ⌘C to copy.'); } };
            return;
          }
          toast(`${r.reactivated ? 'Login turned back on. ' : ''}Login email sent to ${r.sent}.`); reopen();
        } catch (err) { showErr($('#dm-err', m), err); }
      });
      $('#dm', m).onsubmit = async (e) => {
        e.preventDefault();
        const f = formData(e.target);
        await busy($('button[type=submit]', e.target), async () => {
          try { const r = await api('dispatch.saveDriver', { ...f, id }); toast(id ? 'Driver saved.' : `${r.name} added. They can sign in now.`); if (id) reopen(); else closeModal(); } catch (err) { showErr($('#dm-err', m), err); }
        });
      };
    }
    let payPeriod = null;
    function periodFor(kind) {
      const n = new Date(); n.setHours(12, 0, 0, 0);
      const monday = new Date(n); monday.setDate(n.getDate() - ((n.getDay() + 6) % 7));
      const iso = (d) => toLocalInput(d).slice(0, 10);
      if (kind === 'last') { const a = new Date(monday); a.setDate(a.getDate() - 7); const b = new Date(monday); b.setDate(b.getDate() - 1); return { from: iso(a), to: iso(b), kind }; }
      if (kind === 'month') { const a = new Date(n.getFullYear(), n.getMonth(), 1, 12); return { from: iso(a), to: iso(n), kind }; }
      if (kind === 'lastmonth') { const a = new Date(n.getFullYear(), n.getMonth() - 1, 1, 12), b = new Date(n.getFullYear(), n.getMonth(), 0, 12); return { from: iso(a), to: iso(b), kind }; }
      if (kind === 'year') return { from: `${n.getFullYear()}-01-01`, to: iso(n), kind };
      if (kind === 'lastyear') return { from: `${n.getFullYear() - 1}-01-01`, to: `${n.getFullYear() - 1}-12-31`, kind };
      const b = new Date(monday); b.setDate(b.getDate() + 6);
      return { from: iso(monday), to: iso(b), kind: 'week' };
    }
    async function driverPayView(host, redraw) {
      payPeriod = payPeriod || periodFor('week');
      let rows;
      try { rows = await api('dispatch.payroll', payPeriod); } catch (e) { return showErr(host, e); }
      const tot = rows.reduce((a, r) => ({ trips: a.trips + r.trips, hours: a.hours + Number(r.hours || 0), fares: a.fares + r.fares, base: a.base + r.base, tips: a.tips + r.tips, reimbursed: a.reimbursed + r.reimbursed, total: a.total + r.total }), { trips: 0, hours: 0, fares: 0, base: 0, tips: 0, reimbursed: 0, total: 0 });
      host.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Driver pay</h1><p class="muted">Pay for completed trips in the period, worked out from each driver's pay setting. Tips and tolls go to the driver in full.</p></div></div>
        <div class="row" style="margin-bottom:14px;flex-wrap:wrap"><div class="seg pp-seg">${[['week', 'This week'], ['last', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year'], ['lastyear', 'Last year']].map(([k, l]) => `<button type="button" data-per="${k}" aria-pressed="${payPeriod.kind === k}">${l}</button>`).join('')}</div>
          <input class="input" style="width:auto" type="date" id="pp-from" value="${payPeriod.from}"><span class="small">to</span><input class="input" style="width:auto" type="date" id="pp-to" value="${payPeriod.to}">
          <button class="btn sm" type="button" id="pp-csv">Download spreadsheet</button></div>
        <p class="small muted" style="margin:-6px 0 10px">Click a driver to see their pay month by month for the year.</p>
        <div class="tablewrap"><table><thead><tr><th>Driver</th><th>Paid by</th><th class="r">Trips</th><th class="r">Hours</th><th class="r">Fares</th><th class="r">Base pay</th><th class="r">Tips</th><th class="r">Tolls back</th><th class="r">Total pay</th><th class="r">Payout</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td><button class="linkbtn" type="button" data-months="${r.driverId}"><b>${esc(r.name)}</b></button></td><td class="small">${r.payType === 'percent' ? `${r.payRate}% of fare` : r.payType === 'hourly' ? `${money(r.payRate)}/hr` : `${money(r.payRate)}/trip`}</td>
          <td class="r num">${r.trips}</td><td class="r num">${Number(r.hours || 0).toFixed(1)}</td><td class="r num">${money(r.fares)}</td><td class="r num">${money(r.base)}</td><td class="r num">${money(r.tips)}</td><td class="r num">${money(r.reimbursed)}</td><td class="r num"><b>${money(r.total)}</b></td>
          <td class="r">${r.paidAt ? `<span class="pill paid">Paid ${esc(fmtDate(r.paidAt))}</span> <button class="linkbtn small" type="button" data-unpay="${r.driverId}">Undo</button>` : r.total > 0 ? `<button class="btn sm" type="button" data-pay="${r.driverId}" data-amt="${r.total}">Mark paid</button>` : ''}</td></tr>`).join('')}
        <tr><td><b>Total</b></td><td></td><td class="r num"><b>${tot.trips}</b></td><td class="r num"><b>${tot.hours.toFixed(1)}</b></td><td class="r num"><b>${money(tot.fares)}</b></td><td class="r num"><b>${money(tot.base)}</b></td><td class="r num"><b>${money(tot.tips)}</b></td><td class="r num"><b>${money(tot.reimbursed)}</b></td><td class="r num"><b>${money(tot.total)}</b></td><td></td></tr>
        </tbody></table></div>`;
      $$('[data-per]', host).forEach((b) => { b.onclick = () => { payPeriod = periodFor(b.dataset.per); redraw(); }; });
      const dates = () => { const f = $('#pp-from', host).value, t = $('#pp-to', host).value; if (f && t) { payPeriod = { from: f, to: t, kind: 'custom' }; redraw(); } };
      $('#pp-from', host).onchange = dates; $('#pp-to', host).onchange = dates;
      const payType = (r) => (r.payType === 'percent' ? `${r.payRate}% of fare` : r.payType === 'hourly' ? `${money(r.payRate)}/hr` : `${money(r.payRate)}/trip`);
      const csvRow = (label, k, v, r) => ({ [label]: k, ...(r ? { 'Paid by': payType(r) } : {}), Trips: v.trips, Hours: Number(v.hours || 0).toFixed(1), Fares: v.fares.toFixed(2), 'Base pay': v.base.toFixed(2), Tips: v.tips.toFixed(2), 'Tolls back': v.reimbursed.toFixed(2), 'Total pay': v.total.toFixed(2) });
      $('#pp-csv', host).onclick = () => saveFile(`${session.company.slug}-driver-pay-${payPeriod.from}-to-${payPeriod.to}.csv`,
        rowsCsv([...rows.map((r) => csvRow('Driver', r.name, r, r)), { ...csvRow('Driver', 'Total', tot), 'Paid by': '' }]), 'text/csv');
      $$('[data-months]', host).forEach((b) => { b.onclick = () => payMonths(b.dataset.months, Number(payPeriod.to.slice(0, 4))); });
      async function payMonths(driverId, year) {
        let d;
        try { d = await api('dispatch.payrollMonths', { driverId, year }); } catch (e) { return toast(e.message, true); }
        const name = (k) => new Date(k + '-15T12:00:00').toLocaleDateString('en-US', { month: 'long' });
        const line = (label, v, strong) => `<tr><td>${strong ? `<b>${label}</b>` : label}</td><td class="r num">${v.trips}</td><td class="r num">${Number(v.hours || 0).toFixed(1)}</td><td class="r num">${money(v.fares)}</td><td class="r num">${money(v.base)}</td><td class="r num">${money(v.tips)}</td><td class="r num">${money(v.reimbursed)}</td><td class="r num">${strong ? `<b>${money(v.total)}</b>` : money(v.total)}</td></tr>`;
        const m = openModal({ title: `${d.name}: pay in ${d.year}`, wide: true,
          body: `<div class="stack"><div class="spread"><span class="small muted">Paid by ${esc(payType(d))}. Completed trips by pickup date.</span>
            <span class="row" style="gap:6px"><button class="btn sm" type="button" data-yr="${d.year - 1}">← ${d.year - 1}</button>${d.year < new Date().getFullYear() ? `<button class="btn sm" type="button" data-yr="${d.year + 1}">${d.year + 1} →</button>` : ''}</span></div>
            <div class="tablewrap"><table><thead><tr><th>Month</th><th class="r">Trips</th><th class="r">Hours</th><th class="r">Fares</th><th class="r">Base pay</th><th class="r">Tips</th><th class="r">Tolls back</th><th class="r">Total pay</th></tr></thead><tbody>
            ${d.months.map((x) => line(name(x.month), x)).join('')}${line(`Year ${d.year}`, d.total, true)}</tbody></table></div></div>`,
          footer: '<button class="btn" type="button" id="pm-csv">Download spreadsheet</button><button class="btn" type="button" data-close>Close</button>' });
        $('[data-close]', m).onclick = closeModal;
        $$('[data-yr]', m).forEach((b) => { b.onclick = () => payMonths(driverId, Number(b.dataset.yr)); });
        $('#pm-csv', m).onclick = () => saveFile(`${session.company.slug}-${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-pay-${d.year}.csv`,
          rowsCsv([...d.months.map((x) => csvRow('Month', name(x.month), x)), csvRow('Month', `Year ${d.year}`, d.total)]), 'text/csv');
      }
      $$('[data-pay]', host).forEach((b) => { b.onclick = () => busy(b, async () => { try { await api('dispatch.markPayout', { driverId: b.dataset.pay, from: payPeriod.from, to: payPeriod.to, amount: b.dataset.amt }); toast('Marked paid.'); redraw(); } catch (e) { toast(e.message, true); } }); });
      $$('[data-unpay]', host).forEach((b) => { b.onclick = async () => { try { await api('dispatch.markPayout', { driverId: b.dataset.unpay, from: payPeriod.from, to: payPeriod.to, undo: true }); redraw(); } catch (e) { toast(e.message, true); } }; });
    }
    async function autoDispatchView(host, redraw) {
      let r;
      try { r = await api('dispatch.rules'); } catch (e) { return showErr(host, e); }
      const ro = isAdmin ? '' : 'disabled';
      host.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Auto-dispatch</h1><p class="muted">How trips get to drivers. Dispatch can always assign or move a trip by hand.</p></div></div>
        <form id="ad-form" class="stack" style="max-width:640px" novalidate>
          <fieldset class="fs"><legend>Auto-assign</legend>
            <label class="switch"><input type="checkbox" name="autoAssign" ${r.autoAssign ? 'checked' : ''} ${ro}><span>Send new trips to the best driver automatically</span></label>
            <p class="small muted">Picks the closest free driver with a car of the booked type. It skips drivers who are off duty, already busy, with expired papers or a car that's in the shop.</p>
            <label class="field"><span>Start auto-assigning this many hours before pickup</span><input class="input" type="number" name="horizonHours" min="1" max="168" value="${r.horizonHours}" ${ro}></label>
          </fieldset>
          <fieldset class="fs"><legend>Online booking</legend>
            <label class="field"><span>Customers must book at least this many hours before pickup (0 = no limit)</span><input class="input" type="number" name="minNoticeHours" min="0" max="72" value="${r.minNoticeHours}" ${ro}><span class="hint">Applies to the booking page, the customer app and quote requests. Dispatch can still book a sooner pickup.</span></label>
          </fieldset>
          <fieldset class="fs"><legend>Driver must accept</legend>
            <label class="field"><span>Minutes a driver has to accept a trip</span><input class="input" type="number" name="acceptMin" min="2" max="240" value="${r.acceptMin}" ${ro}></label>
            <label class="field"><span>If the driver declines or doesn't answer in time</span><select name="onNoAnswer" ${ro}>
              <option value="next" ${r.onNoAnswer === 'next' ? 'selected' : ''}>Offer it to the next best driver</option>
              <option value="office" ${r.onNoAnswer === 'office' ? 'selected' : ''}>Send it back to dispatch with an alert</option></select></label>
          </fieldset>
          <fieldset class="fs"><legend>Pickup reminders</legend>
            <label class="switch"><input type="checkbox" name="remindEvening" ${r.remindEvening ? 'checked' : ''} ${ro}><span>Text the driver the evening before</span></label>
            <label class="field"><span>Send the evening text from (hour, 24-hour clock)</span><input class="input" type="number" name="eveningHour" min="12" max="23" value="${r.eveningHour}" ${ro}></label>
            <label class="field"><span>Text the driver this many minutes before pickup (0 = off)</span><input class="input" type="number" name="remindBeforeMin" min="0" max="720" value="${r.remindBeforeMin}" ${ro}></label>
            <label class="field"><span>Alert dispatch if the driver hasn't tapped "On the way" this many minutes before pickup (0 = off)</span><input class="input" type="number" name="lateStartMin" min="0" max="240" value="${r.lateStartMin}" ${ro}></label>
            <label class="field"><span>Email and notify the office if the driver hasn't tapped "On the way": first alert, minutes before pickup (0 = off)</span><input class="input" type="number" name="lateAlert1" min="0" max="240" value="${r.lateAlert1}" ${ro}></label>
            <label class="field"><span>Second alert, minutes before pickup (0 = off)</span><input class="input" type="number" name="lateAlert2" min="0" max="240" value="${r.lateAlert2}" ${ro}></label>
          </fieldset>
          <fieldset class="fs"><legend>Wake-up calls</legend>
            <label class="switch"><input type="checkbox" name="wakeCall" ${r.wakeCall ? 'checked' : ''} ${ro}><span>Phone the driver before early pickups</span></label>
            <p class="small muted">The driver's phone rings and a voice reads the pickup time and address. They press 1, or tap "I'm awake" in the driver app. No answer: we call once more, then email and notify the office. Calls go through Twilio from your texting number (about 2 cents a call).</p>
            <div class="grid3"><label class="field"><span>Call this many minutes before pickup</span><input class="input" type="number" name="wakeMin" min="15" max="300" value="${r.wakeMin}" ${ro}></label>
              <label class="field"><span>For pickups before (hour, 24-hour clock; 24 = every ride)</span><input class="input" type="number" name="wakeBeforeHour" min="1" max="24" value="${r.wakeBeforeHour}" ${ro}></label>
              <label class="field"><span>Call again after (minutes)</span><input class="input" type="number" name="wakeRetryMin" min="3" max="60" value="${r.wakeRetryMin}" ${ro}></label></div>
          </fieldset>
          <div id="ad-err"></div>
          ${isAdmin ? '<div><button class="btn primary" type="submit">Save</button></div>' : '<p class="small faint">Only a company admin can change these.</p>'}
        </form>`;
      const f = $('#ad-form', host);
      f.onsubmit = async (e) => {
        e.preventDefault();
        const rules = { ...formData(f), autoAssign: f.autoAssign.checked, remindEvening: f.remindEvening.checked, wakeCall: f.wakeCall.checked };
        await busy($('button[type=submit]', f), async () => {
          try { await api('dispatch.saveRules', { rules }); toast('Auto-dispatch saved.'); redraw(); } catch (err) { showErr($('#ad-err', host), err); }
        });
      };
    }

    function personModal({ title, person, method, extra, done, role, collect, setup }) {
      const p = person || {};
      const m = openModal({
        title,
        body: `<form id="pm-form" class="stack" novalidate>
          <div class="grid2"><label class="field"><span>Full name</span><input id="pm-name" name="name" value="${esc(p.name)}"></label>
            <label class="field"><span>Mobile</span><input id="pm-phone" name="phone" type="tel" value="${esc(p.phone)}"></label></div>
          <label class="field"><span>Email (used to sign in)</span><input id="pm-email" name="email" type="email" value="${esc(p.email)}"></label>
          <label class="field"><span>${person ? 'New password' : 'Password'}</span><input id="pm-pass" name="password" type="text" autocomplete="new-password" placeholder="${person ? 'Leave blank to keep the current one' : 'At least 8 characters'}"></label>
          ${extra || ''}
          <label class="switch"><input type="checkbox" id="pm-active" name="active" ${p.active === false ? '' : 'checked'}><span>Login enabled</span></label>
          <div id="pm-err"></div></form>`,
        footer: `<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="pm-save">Save</button>`,
      });
      $('[data-close]', m).onclick = closeModal;
      if (setup) setup(m);
      $('#pm-save', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { await api(method, { ...formData($('#pm-form', m)), id: p.id, role, ...(collect ? collect(m) : {}) }); closeModal(); toast('Saved.'); done(); } catch (err) { showErr($('#pm-err', m), err); }
      });
    }

    // Fleet ------------------------------------------------------------------
    // Incidents --------------------------------------------------------------
    let incFilter = 'open';
    async function drawIncidents(v) {
      current = { poll: false };
      let list, drivers;
      try { [list, drivers] = await Promise.all([api('dispatch.incidents', { status: incFilter }), api('dispatch.drivers')]); } catch (e) { return showErr(v, e); }
      const sev = { low: ['Minor', ''], medium: ['Moderate', 's-assigned'], high: ['Serious', 's-cancelled'] };
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Incidents</h1><p class="muted">Accidents, vehicle damage, injuries, complaints and lost items. Drivers report them from the driver app.</p></div><button class="btn primary" type="button" id="inc-new">Log an incident</button></div>
        <div class="seg" role="group" style="margin-bottom:14px">${[['open', 'Open'], ['closed', 'Closed'], ['all', 'All']].map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${incFilter === k}">${l}</button>`).join('')}</div>
        ${list.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>What</th><th>Details</th><th>Trip</th><th>Driver and car</th><th>Status</th></tr></thead><tbody>
          ${list.map((x) => `<tr class="click" data-id="${x.id}"><td class="mono small" style="white-space:nowrap">${esc(fmtDT(x.happenedAt))}</td><td><b>${esc(x.kindLabel)}</b><br><span class="pill ${sev[x.severity][1]}">${sev[x.severity][0]}</span></td>
            <td class="small" style="min-width:240px">${esc(x.description.length > 140 ? x.description.slice(0, 140) + '…' : x.description)}${x.resolution ? `<br><span class="faint">Done: ${esc(x.resolution)}</span>` : ''}</td>
            <td class="mono small">${x.trip ? esc(x.trip.ref) : '—'}</td><td class="small">${x.driver ? esc(x.driver.name) : '—'}${x.vehicle ? `<br><span class="faint">${esc(x.vehicle.name)} · ${esc(x.vehicle.plate || '')}</span>` : ''}</td>
            <td>${x.status === 'closed' ? '<span class="pill off">Closed</span>' : '<span class="pill s-assigned">Open</span>'}</td></tr>`).join('')}
        </tbody></table></div>` : `<div class="panel muted">${incFilter === 'open' ? 'No open incidents.' : 'No incidents yet.'}</div>`}`;
      $$('[data-f]', v).forEach((b) => { b.onclick = () => { incFilter = b.dataset.f; drawIncidents(v); }; });
      const done = () => drawIncidents(v);
      $('#inc-new', v).onclick = () => incidentModal({}, { office: true, drivers, done });
      $$('tr[data-id]', v).forEach((r) => { r.onclick = () => incidentModal(list.find((x) => x.id === r.dataset.id), { office: true, drivers, done }); });
    }

    async function drawFleet(v) {
      current = { poll: false };
      let vehicles, alerts;
      try { [vehicles, alerts] = await Promise.all([api('dispatch.vehicles'), api('dispatch.alerts')]); } catch (e) { return showErr(v, e); }
      const fleetAlerts = alerts.filter((a) => a.area === 'fleet' && a.level !== 'info');
      const worstDoc = (x) => { const s = [x.registrationExp, x.insuranceExp, x.inspectionExp].map(docState); return s.find((d) => d.cls === 's-cancelled') ? 's-cancelled' : s.find((d) => d.cls === 's-assigned') ? 's-assigned' : s.find((d) => d.cls === 'off') ? 'off' : 's-on_board'; };
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Fleet</h1><p class="muted">Vehicles and their documents. Cars in the shop can't be booked or assigned.</p></div><button class="btn primary" type="button" id="vh-add">Add vehicle</button></div>
        <div class="tiles" style="margin-bottom:16px">
          <div class="tile"><span class="label">In service</span><b>${vehicles.filter((x) => x.status === 'active').length}</b></div>
          <div class="tile"><span class="label">In the shop</span><b>${vehicles.filter((x) => x.status === 'maintenance').length}</b></div>
          <div class="tile"><span class="label">Need attention</span><b>${fleetAlerts.length}</b></div>
          <div class="tile"><span class="label">Billed this month</span><b>${money0(vehicles.reduce((s, x) => s + x.revenueMonth, 0))}</b></div>
        </div>
        ${fleetAlerts.length ? `<div class="warnbox" style="margin-bottom:16px"><ul>${fleetAlerts.map((a) => `<li>${esc(a.text)}</li>`).join('')}</ul></div>` : ''}
        <div class="tablewrap"><table><thead><tr><th>Vehicle</th><th>Type</th><th>Status</th><th>Documents</th><th class="r">Trips this month</th><th class="r">Billed this month</th></tr></thead><tbody>
        ${vehicles.map((x) => `<tr class="click" data-id="${x.id}"><td><b>${esc(x.name)}</b><br><span class="mono small faint">${esc(x.plate)}${x.year ? ' · ' + x.year : ''}</span></td>
          <td class="small">${esc(x.type)} · ${x.capacity} seats</td>
          <td><span class="pill ${x.status === 'active' ? 's-on_board' : x.status === 'maintenance' ? 's-assigned' : 'off'}">${esc(C.VEHICLE_STATUS[x.status])}</span></td>
          <td><span class="pill ${worstDoc(x)}">${worstDoc(x) === 's-cancelled' ? 'Expired' : worstDoc(x) === 's-assigned' ? 'Expiring' : worstDoc(x) === 'off' ? 'Missing dates' : 'Up to date'}</span></td>
          <td class="r num">${x.tripsMonth}</td><td class="r num">${money0(x.revenueMonth)}</td></tr>`).join('') || '<tr><td colspan="6" class="faint">No vehicles yet.</td></tr>'}
        </tbody></table></div>`;
      $('#vh-add', v).onclick = () => vehicleModal(null, () => drawFleet(v));
      $$('tr[data-id]', v).forEach((r) => { r.onclick = () => vehicleModal(r.dataset.id, () => drawFleet(v)); });
    }
    // note: a confirmation shown at the top of the form after a save.
    async function vehicleModal(id, done, note) {
      let data = { vehicle: { type: 'Sedan', capacity: 3, status: 'active' }, log: [], upcoming: [] };
      if (id) { try { data = await api('dispatch.vehicle', { id }); } catch (e) { return toast(e.message, true); } }
      const p = data.vehicle;
      const m = openModal({
        title: id ? p.name : 'Add vehicle', wide: true, onClose: done,
        body: `${id ? `<div class="tiles">
            <div class="tile"><span class="label">This month</span><b>${p.tripsMonth} trips</b><span class="small faint">${money0(p.revenueMonth)} billed</span></div></div>` : ''}
          <form id="vf" class="stack" novalidate>
            ${note ? `<div class="note ok" id="vf-saved" role="status"><b>✓ ${esc(note)}</b></div>` : ''}
            <div class="vphoto">${carPic(p.type, p.photo)}<div class="stack" style="gap:6px"><span class="small muted">${id ? `Customers see this picture with the ${esc(p.type)} on your booking page. A side or three-quarter view works best; it's cropped wide.` : 'Save the vehicle first, then add its photo. Until then customers see this drawing.'}</span>
              ${id ? `<div class="row"><label class="btn sm"><input type="file" id="vf-photo" accept="image/*" hidden>${p.photo ? 'Change photo' : 'Add photo'}</label>${p.photo ? '<button class="btn sm" type="button" id="vf-photo-rm">Remove photo</button>' : ''}</div>` : ''}</div></div>
            <div class="grid3"><label class="field" style="grid-column:span 2"><span>Name</span><input id="vf-name" name="name" placeholder="Lincoln Navigator" value="${esc(p.name)}"></label>
              <label class="field"><span>Status</span><select id="vf-status" name="status">${Object.entries(C.VEHICLE_STATUS).map(([k, l]) => `<option value="${k}" ${p.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
            <div class="grid3"><label class="field"><span>Type</span><select id="vf-type" name="type">${C.VEHICLE_TYPES.map((t) => `<option ${p.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
              <label class="field"><span>Seats</span><input id="vf-cap" name="capacity" type="number" min="1" max="60" value="${p.capacity}"></label>
              <label class="field"><span>Plate</span><input id="vf-plate" name="plate" class="mono" value="${esc(p.plate)}"></label></div>
            <div class="grid3"><label class="field"><span>Year</span><input id="vf-year" name="year" type="number" min="1980" max="2100" value="${p.year || ''}"></label>
              <label class="field"><span>Color</span><input id="vf-color" name="color" value="${esc(p.color)}"></label>
              <label class="field"><span>VIN</span><input id="vf-vin" name="vin" class="mono" value="${esc(p.vin || '')}"></label></div>
            <div class="grid3"><label class="field"><span>Registration expires</span><input id="vf-reg" name="registrationExp" type="date" value="${esc(p.registrationExp || '')}"></label>
              <label class="field"><span>Insurance expires</span><input id="vf-ins" name="insuranceExp" type="date" value="${esc(p.insuranceExp || '')}"></label>
              <label class="field"><span>Inspection due</span><input id="vf-insp" name="inspectionExp" type="date" value="${esc(p.inspectionExp || '')}"></label></div>
            <div id="vf-err"></div>
            <div><button class="btn primary" type="submit">${id ? 'Save vehicle' : 'Add vehicle'}</button></div>
          </form>
            ${id && data.upcoming.length ? `<div class="stack"><h3>Booked trips</h3><div class="tablewrap"><table><tbody>${data.upcoming.map((t) => `<tr><td class="mono small">${esc(fmtDT(t.pickupAt))}</td><td class="mono small">${esc(t.ref)}</td><td class="small">${esc(t.passengerName)}</td><td class="small">${t.driver ? esc(t.driver.name) : ''}</td><td>${pill(t)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`,
      });
      const reopen = (msg) => { m._onClose = null; closeModal(); vehicleModal(id, done, msg); };
      const setPhoto = async (photo) => { try { await api('dispatch.setVehiclePhoto', { id, photo }); const msg = photo ? 'Photo saved. Customers see it on your booking page.' : 'Photo removed.'; toast(msg); reopen(msg); } catch (err) { toast(err.message, true); } };
      const vfp = $('#vf-photo', m); if (vfp) vfp.onchange = async () => { try { await setPhoto(await photoFrom(vfp.files[0], 480, 270)); } catch (err) { toast(err.message, true); } };
      const vfr = $('#vf-photo-rm', m); if (vfr) vfr.onclick = () => setPhoto('');
      $('#vf', m).onsubmit = async (e) => {
        e.preventDefault();
        await busy($('button[type=submit]', e.target), async () => {
          try {
            const f = formData(e.target);
            await api('dispatch.saveVehicle', { ...f, id });
            // Say exactly what changed, so the office knows the update went through.
            const name = f.name || p.name || 'Vehicle', st = C.VEHICLE_STATUS[f.status] || '';
            const msg = !id ? `${name} added. Status: ${st}.`
              : f.status !== p.status ? `${name} updated. Status changed from ${C.VEHICLE_STATUS[p.status]} to ${st}.`
              : `${name} updated. Status: ${st}.`;
            toast(msg, false, 5000);
            if (id) reopen(msg); else closeModal();
          } catch (err) { showErr($('#vf-err', m), err); }
        });
      };
    }

    // Quotes -----------------------------------------------------------------
    let quoteFilter = 'open';
    // Leads board: people who might book, in columns New, Quoted, Booked, Lost.
    // Drag a card to move it, or open it and choose the stage.
    const OPP_LABEL = { new: 'New', quoted: 'Quoted', booked: 'Booked', lost: 'Lost' };
    async function drawLeads(v) {
      current = { poll: true, refresh: (silent) => { if (!silent && !modalEl) drawLeads(v); } };
      let d, fu = { email: [], call: [] };
      try { [d, fu] = await Promise.all([api('dispatch.opps'), api('dispatch.followUps').catch(() => fu)]); } catch (e) { return showErr(v, e); }
      const mailedAt = (o) => { const a = o.auto || {}; const t = ['followUp', 'unfinished2', 'unfinished'].map((k) => a[k]).filter((x) => x && !isNaN(new Date(x))).sort().pop(); return t || ''; };
      const sum = (st) => d.list.filter((o) => o.stage === st).reduce((s, o) => s + (o.value || 0), 0);
      const card = (o) => `<div class="lcard" draggable="true" data-opp="${o.id}" tabindex="0"><div class="spread"><b>${esc(o.name)}</b>${o.value ? `<span class="num small">${money(o.value)}</span>` : ''}</div>
          ${o.what ? `<div class="small muted">${esc(o.what)}</div>` : ''}
          <div class="small faint">${esc(o.source || '')}${o.channel && o.channel !== 'Booking link' ? ` · ${esc(o.channel)}` : ''} · ${esc(fmtDate(o.updatedAt || o.createdAt))}</div>
          ${['new', 'quoted'].includes(o.stage) && mailedAt(o) ? `<div class="small muted">Follow-up emailed ${esc(fmtDate(mailedAt(o)))}</div>` : ''}${o.stage === 'lost' && o.lostReason ? `<div class="small muted">${esc(o.lostReason)}</div>` : ''}</div>`;
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Leads</h1><p class="muted">Everyone who might book: quote requests, people who started a booking online but did not finish, and leads you add. Drag a card to move it.</p></div>
          <div class="row" style="gap:8px;flex-wrap:wrap">${fu.email.length || fu.call.length ? `<button class="btn" type="button" id="ld-fu">Follow up (${fu.email.length + fu.call.length})</button>` : ''}<button class="btn primary" type="button" id="ld-add">Add a lead</button></div></div>
        <p class="small faint" style="margin:-6px 0 12px">When a ride date passes and the person did not book, the lead moves to Lost by itself. When they book, it moves to Booked.</p>
        <div class="lboard">${d.stages.map((st) => { const cs = d.list.filter((o) => o.stage === st); return `<section class="lcol" data-col="${st}"><header class="spread"><b>${OPP_LABEL[st]} <span class="faint">${cs.length}</span></b><span class="small num muted">${money(sum(st))}</span></header>
          <div class="lcards">${cs.map(card).join('') || '<p class="small faint" style="margin:8px 4px">None</p>'}</div></section>`; }).join('')}</div>`;
      $('#ld-add', v).onclick = () => oppModal(null);
      const fuBtn = $('#ld-fu', v);
      if (fuBtn) fuBtn.onclick = () => {
        const row = (o, box) => `<li class="row" style="gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--line)">${box ? `<input type="checkbox" data-fu="${o.id}" checked aria-label="Email ${esc(o.name)}" style="margin-top:4px">` : ''}<div class="stack small" style="gap:2px"><b>${esc(o.name)}${o.value ? ` · ${money(o.value)}` : ''}</b><span class="muted">${esc(o.ride)}</span><span class="faint">${box ? esc(o.email) : `<a href="tel:${esc(String(o.phone).replace(/[^\d+]/g, ''))}">${esc(fmtPhone(o.phone))}</a> · no email, call them`}${o.last ? ` · last emailed ${esc(fmtDate(o.last))}` : ''}</span></div></li>`;
        const m = openModal({ title: 'Follow up with open leads', wide: true, body: `<p class="small muted">These people started a booking and their ride date is still ahead.${fu.email.length ? ' Each person you tick gets your "Finish your booking" email with a link to book. You can change the wording in Marketing > Automations.' : ''}</p>
            ${fu.email.length ? `<h3 style="margin:12px 0 4px">Email (${fu.email.length})</h3><ul style="list-style:none;margin:0;padding:0">${fu.email.map((o) => row(o, true)).join('')}</ul>` : ''}
            ${fu.call.length ? `<h3 style="margin:16px 0 4px">Call (${fu.call.length})</h3><ul style="list-style:none;margin:0;padding:0">${fu.call.map((o) => row(o, false)).join('')}</ul>` : ''}`,
          footer: `<span class="grow"></span><button class="btn" type="button" data-close>Close</button>${fu.email.length ? '<button class="btn primary" type="button" id="fu-send">Send emails</button>' : ''}` });
        $('[data-close]', m).onclick = closeModal;
        const sb = $('#fu-send', m);
        if (sb) sb.onclick = (e) => busy(e.currentTarget, async () => {
          const ids = $$('[data-fu]', m).filter((b) => b.checked).map((b) => b.dataset.fu);
          if (!ids.length) return toast('Tick at least one person.', true);
          try { const r = await api('dispatch.sendFollowUps', { ids }); closeModal(); toast(`${r.sent} follow-up email${r.sent === 1 ? '' : 's'} sent.`); drawLeads(v); } catch (err) { toast(err.message, true); }
        });
      };
      $$('[data-opp]', v).forEach((el) => {
        el.onclick = () => oppModal(d.list.find((o) => o.id === el.dataset.opp));
        el.onkeydown = (e) => { if (e.key === 'Enter') el.click(); };
        el.ondragstart = (e) => { e.dataTransfer.setData('text/plain', el.dataset.opp); el.classList.add('dragging'); };
        el.ondragend = () => el.classList.remove('dragging');
      });
      $$('[data-col]', v).forEach((col) => {
        col.ondragover = (e) => { e.preventDefault(); col.classList.add('over'); };
        col.ondragleave = () => col.classList.remove('over');
        col.ondrop = async (e) => {
          e.preventDefault(); col.classList.remove('over');
          const oid = e.dataTransfer.getData('text/plain'), o = d.list.find((x) => x.id === oid);
          if (!o || o.stage === col.dataset.col) return;
          let reason = '';
          if (col.dataset.col === 'lost') { reason = prompt('Why was it lost? (optional)', '') ; if (reason === null) return; }
          try { await api('dispatch.oppStage', { id: oid, stage: col.dataset.col, reason }); drawLeads(v); } catch (err) { toast(err.message, true); }
        };
      });
      function oppModal(o) {
        const isNew = !o; o = o || { name: '', phone: '', email: '', what: '', value: '', stage: 'new', notes: [] };
        const notesHtml = (list) => (list || []).map((n) => `<li class="small stack" style="gap:2px;padding:8px 0;border-top:1px solid var(--line)"><span class="faint">${esc(fmtDT(n.at))} · ${esc(n.by || '')}${n.kind === 'stage' || n.by === 'System' ? '' : ` · <button class="linkbtn" type="button" data-rmon="${n.id}">Remove</button>`}</span><div style="white-space:pre-wrap">${esc(n.text)}</div></li>`).join('') || '<li class="small faint">Nothing logged yet.</li>';
        const r = o.ride;
        const m = openModal({ title: isNew ? 'Add a lead' : o.name, wide: true, body: `<form id="of" class="stack" novalidate>
            <div class="grid2"><label class="field"><span>Name</span><input name="name" value="${esc(o.name)}" maxlength="80"></label>
              <label class="field"><span>Stage</span><select name="stage">${d.stages.map((st) => `<option value="${st}" ${o.stage === st ? 'selected' : ''}>${OPP_LABEL[st]}</option>`).join('')}</select></label></div>
            <div class="grid2"><label class="field"><span>Mobile</span><input name="phone" type="tel" value="${esc(o.phone)}"></label>
              <label class="field"><span>Email</span><input name="email" type="email" value="${esc(o.email)}"></label></div>
            <div class="grid2"><label class="field"><span>What they want</span><input name="what" value="${esc(o.what)}" maxlength="200" placeholder="SUV to SEA on Friday"></label>
              <label class="field"><span>Value ($)</span><input name="value" type="number" min="0" step="1" value="${esc(o.value || '')}" ${o.quoteId ? 'disabled' : ''}></label></div>
            ${isNew ? '<label class="field"><span>Notes</span><textarea name="note" rows="2"></textarea></label>' : ''}
            ${r ? `<div class="note small">Started online: ${esc([r.vehicleType, r.pickupAt && fmtDT(r.pickupAt), r.pickup, r.dropoff && 'to ' + r.dropoff, r.passengers && r.passengers + ' passengers', r.flight && 'flight ' + r.flight].filter(Boolean).join(' · '))}</div>` : ''}
            ${o.lostReason ? `<div class="note small">Lost: ${esc(o.lostReason)}</div>` : ''}
            <div class="row" style="gap:8px;flex-wrap:wrap">${o.phone ? `<a class="btn sm" href="tel:${esc(String(o.phone).replace(/[^\d+]/g, ''))}">Call ${esc(fmtPhone(o.phone))}</a>` : ''}${o.email ? `<a class="btn sm" href="mailto:${esc(o.email)}">Email</a>` : ''}
              ${o.quoteId ? '<button class="btn sm" type="button" id="of-quote">Open quote</button>' : ''}${o.tripId ? '<button class="btn sm" type="button" id="of-trip">Open trip</button>' : ''}${!isNew && fu.email.some((x) => x.id === o.id) ? '<button class="btn sm" type="button" id="of-fu">Send follow-up email</button>' : ''}${!isNew && P.bookings && !['booked'].includes(o.stage) ? '<button class="btn sm primary" type="button" id="of-book">Book a ride for them</button>' : ''}</div>
            <div id="of-err"></div></form>
          ${isNew ? '' : `<section class="stack" style="margin-top:16px;gap:8px"><h3 style="margin:0">Notes</h3>
            <div class="row" style="gap:8px;align-items:flex-start;flex-wrap:wrap"><select class="input" id="on-kind" style="width:auto"><option value="call">Call</option><option value="note">Note</option><option value="text">Text</option><option value="email">Email</option></select>
              <textarea class="input" id="on-text" rows="2" placeholder="e.g. Left a voicemail" style="flex:1;min-width:200px"></textarea><button class="btn" type="button" id="on-add">Add</button></div>
            <ul class="stack" id="on-list" style="list-style:none;margin:0;padding:0;gap:0">${notesHtml(o.notes)}</ul></section>`}`,
          footer: `${isNew ? '' : '<button class="btn danger" type="button" id="of-del">Delete</button>'}<span class="grow"></span><button class="btn" type="button" data-close>Close</button><button class="btn primary" type="button" id="of-save">Save</button>` });
        $('[data-close]', m).onclick = closeModal;
        $('#of-save', m).onclick = (e) => busy(e.currentTarget, async () => {
          const f = formData($('#of', m));
          try {
            if (!isNew && f.stage !== o.stage && f.stage === 'lost') { const why = prompt('Why was it lost? (optional)', ''); if (why === null) return; await api('dispatch.oppStage', { id: o.id, stage: 'lost', reason: why }); }
            await api('dispatch.saveOpp', { ...f, value: o.quoteId ? o.value : f.value, id: o.id }); closeModal(); toast(isNew ? 'Lead added.' : 'Saved.'); drawLeads(v);
          } catch (err) { showErr($('#of-err', m), err); }
        });
        if (isNew) return;
        const wire = () => $$('[data-rmon]', m).forEach((b) => { b.onclick = async () => { try { o = await api('dispatch.oppNote', { id: o.id, noteId: b.dataset.rmon, remove: true }); $('#on-list', m).innerHTML = notesHtml(o.notes); wire(); } catch (err) { toast(err.message, true); } }; });
        wire();
        $('#on-add', m).onclick = (e) => busy(e.currentTarget, async () => { try { o = await api('dispatch.oppNote', { id: o.id, kind: $('#on-kind', m).value, text: $('#on-text', m).value }); $('#on-text', m).value = ''; $('#on-list', m).innerHTML = notesHtml(o.notes); wire(); } catch (err) { toast(err.message, true); } });
        $('#of-del', m).onclick = async () => { if (!confirm(`Delete the lead for ${o.name}?`)) return; try { await api('dispatch.deleteOpp', { id: o.id }); closeModal(); toast('Deleted.'); drawLeads(v); } catch (err) { toast(err.message, true); } };
        const oq = $('#of-quote', m); if (oq) oq.onclick = () => { closeModal(); quoteModal(o.quoteId, () => drawLeads(v)); };
        const ot = $('#of-trip', m); if (ot) ot.onclick = () => { closeModal(); tripModal(o.tripId, () => drawLeads(v)); };
        const ofu = $('#of-fu', m); if (ofu) ofu.onclick = (e) => busy(e.currentTarget, async () => { try { const r = await api('dispatch.sendFollowUps', { ids: [o.id] }); closeModal(); toast(r.sent ? 'Follow-up email sent.' : 'Not sent. It was emailed in the last day.', !r.sent); drawLeads(v); } catch (err) { toast(err.message, true); } });
        const ob = $('#of-book', m); if (ob) ob.onclick = () => { closeModal(); newBookingModal(() => drawLeads(v), { name: o.name, phone: o.phone, email: o.email, last: r ? { pickup: r.pickup, dropoff: r.dropoff, passengers: r.passengers, vehicleType: r.vehicleType } : null }); };
      }
    }
    async function drawQuotes(v) {
      current = { poll: false };
      v.innerHTML = '<p class="faint">Loading…</p>';
      let list;
      try { list = await api('dispatch.quotes'); } catch (e) { return showErr(v, e); }
      const groups = { open: (q) => ['new', 'sent'].includes(q.status), booked: (q) => q.status === 'accepted', closed: (q) => ['declined', 'expired', 'cancelled'].includes(q.status), all: () => true };
      const shown = list.filter(groups[quoteFilter]);
      const sum = (arr) => arr.reduce((s, q) => s + q.total, 0);
      const vehicles = (q) => q.lines.reduce((s, l) => s + l.count, 0);
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Quotes</h1><p class="muted">Event and group requests. Price each ride, send the quote, and the customer books it by saving a card. No deposit: each ride is charged before its pickup.</p></div>
          <div class="row"><button class="btn" type="button" id="qt-link">Copy request link</button><button class="btn primary" type="button" id="qt-new">New quote</button></div></div>
        <div class="tiles" style="margin-bottom:14px">
          <div class="tile"><span class="label">Need a price</span><b class="num ${list.some((q) => q.status === 'new') ? 'bad' : ''}">${list.filter((q) => q.status === 'new').length}</b><span class="small faint">New requests</span></div>
          <div class="tile"><span class="label">Awaiting reply</span><b class="num">${money0(sum(list.filter((q) => q.status === 'sent')))}</b><span class="small faint">${list.filter((q) => q.status === 'sent').length} sent</span></div>
          <div class="tile"><span class="label">Booked</span><b class="num">${money0(sum(list.filter((q) => q.status === 'accepted')))}</b><span class="small faint">${((n) => `${n} event${n === 1 ? '' : 's'}`)(list.filter((q) => q.status === 'accepted').length)}</span></div>
        </div>
        <div class="row" style="margin-bottom:12px"><div class="seg" role="group" aria-label="Show">${[['open', 'Open'], ['booked', 'Booked'], ['closed', 'Declined or expired'], ['all', 'All']].map(([k, l]) => `<button type="button" data-qf="${k}" aria-pressed="${quoteFilter === k}">${l}</button>`).join('')}</div></div>
        <div class="tablewrap"><table><thead><tr><th>Quote</th><th>Event</th><th>Contact</th><th>First pickup</th><th class="r">Vehicles</th><th class="r">Total</th><th>Status</th></tr></thead><tbody>
          ${shown.map((q) => `<tr class="click" data-q="${q.id}"><td class="mono small">${esc(q.number)}${q.source === 'online' ? '' : q.source === 'highlevel' ? '<br><span class="faint">from HighLevel</span>' : '<br><span class="faint">by phone</span>'}</td><td><b>${esc(q.eventName || q.eventType)}</b>${q.eventName ? `<br><span class="small muted">${esc(q.eventType)}</span>` : ''}</td><td class="small">${esc(q.contact.name)}${q.contact.org ? `<br><span class="muted">${esc(q.contact.org)}</span>` : ''}</td><td class="small">${q.eventDate ? esc(fmtDT(q.eventDate)) : '—'}</td><td class="r num">${vehicles(q)}</td><td class="r num">${q.total ? money(q.total) : '—'}</td><td>${qPill(q)}</td></tr>`).join('') || `<tr><td colspan="7" class="faint">No quotes here. Share your request link so customers can ask for one.</td></tr>`}
        </tbody></table></div>`;
      $$('[data-qf]', v).forEach((b) => { b.onclick = () => { quoteFilter = b.dataset.qf; drawQuotes(v); }; });
      $$('tr[data-q]', v).forEach((r) => { r.onclick = () => quoteModal(r.dataset.q, () => drawQuotes(v)); });
      $('#qt-new', v).onclick = () => quoteModal(null, () => drawQuotes(v));
      $('#qt-link', v).onclick = async () => {
        const url = DEMO ? `#request.${session.company.slug}` : `${location.origin}${location.pathname}#request.${session.company.slug}`;
        try { await navigator.clipboard.writeText(url); toast('Request link copied. Put it on your website.'); } catch (e) { toast(`Your request link: ${url}`, false, 8000); }
      };
    }
    async function quoteModal(id, done) {
      let q, info;
      try { [q, info] = await Promise.all([id ? api('dispatch.getQuote', { id }) : null, bookingInfo()]); } catch (e) { return toast(e.message, true); }
      const editable = !q || !['accepted', 'cancelled'].includes(q.status);
      const c = q ? q.contact : { name: '', phone: '', email: '', org: '' };
      const m = openModal({
        title: q ? `Quote ${q.number}` : 'New quote',
        wide: true,
        body: `<form id="qm" class="stack" novalidate>
          ${q ? `<div class="spread"><div class="row">${qPill(q)}<span class="small muted">${q.source === 'online' ? 'Requested online' : q.source === 'highlevel' ? 'Came in from HighLevel' : 'Taken by phone'} ${esc(fmtDT(q.createdAt))}${q.customer ? ' · customer account ' + esc(q.customer.name) : ''}</span></div>
            ${['sent', 'expired', 'accepted', 'declined'].includes(q.status) ? `<a class="btn sm" href="#quote.${esc(q.token)}" target="_blank" rel="noopener">Customer's page</a>` : ''}</div>` : ''}
          ${q && q.status === 'declined' && q.declineReason ? `<div class="note">Declined: “${esc(q.declineReason)}”</div>` : ''}
          ${q && q.status === 'accepted' ? `<div class="note">Booked ${esc(fmtDT(q.decidedAt))}${q.depositPaid ? `, deposit ${money(q.depositPaid.amount)} paid by ${esc(q.depositPaid.method)}` : q.card ? `, ${esc(cardName(q.card))} on file` : q.needsCard ? ', waiting for the customer to add a card' : ''}. Trips: ${q.trips.map((t) => `<button type="button" class="linkbtn mono" data-trip="${t.id}">${esc(t.ref)}</button>`).join(' ')}</div>` : ''}
          <div class="grid3"><label class="field"><span>Contact name</span><input name="name" value="${esc(c.name)}" ${editable ? '' : 'disabled'}></label>
            <label class="field"><span>Mobile</span><input name="phone" type="tel" value="${esc(c.phone)}" ${editable ? '' : 'disabled'}></label>
            <label class="field"><span>Email</span><input name="email" type="email" value="${esc(c.email)}" ${editable ? '' : 'disabled'}></label></div>
          <div class="grid3"><label class="field"><span>Company or school</span><input name="org" value="${esc(c.org || '')}" ${editable ? '' : 'disabled'}></label>
            <label class="field"><span>Type of event</span><select name="eventType" ${editable ? '' : 'disabled'}>${C.EVENT_TYPES.map((x) => `<option ${q && q.eventType === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
            <label class="field"><span>Event name</span><input name="eventName" value="${esc(q ? q.eventName : '')}" ${editable ? '' : 'disabled'}></label></div>
          ${q && q.notes ? `<div class="note"><b>From the customer:</b> ${esc(q.notes)}</div>` : !q ? `<label class="field"><span>Customer's notes</span><textarea name="notes" maxlength="800"></textarea></label>` : ''}
          <div id="qm-rides" class="stack"></div>
          <div class="grid3">
            <label class="field"><span>Price held until</span><input name="validUntil" type="date" value="${esc(q ? q.validUntil : '')}" ${editable ? '' : 'disabled'}><span class="hint">Blank: one week from sending.</span></label>
            <div class="qtotal"><span class="label">Quote total</span><b class="num" id="qm-total"></b><span class="small muted" id="qm-dep"></span></div>
          </div>
          <label class="field"><span>Message to the customer (shows on the quote)</span><textarea name="message" maxlength="800" placeholder="What's included, cancellation terms" ${editable ? '' : 'disabled'}>${esc(q ? q.message : '')}</textarea></label>
          ${q && q.history && q.history.length ? `<details class="small"><summary>History</summary><ul class="steps-list">${q.history.map((h) => `<li><span class="mono faint">${esc(fmtDT(h.at))}</span> ${esc(h.what)}${h.by ? ` · ${esc(h.by)}` : ''}</li>`).join('')}</ul></details>` : ''}
          <div id="qm-err"></div></form>`,
        footer: !editable ? `${q.status === 'cancelled' ? '<button class="btn" type="button" id="qm-reopen">Reopen</button>' : ''}<button class="btn" type="button" data-close>Close</button>`
          : `${q ? '<button class="btn danger" type="button" id="qm-cancel">Cancel quote</button>' : ''}${q && ['declined', 'expired'].includes(q.status) ? '<button class="btn" type="button" id="qm-reopen">Reopen</button>' : ''}<span class="grow"></span>
            ${q ? '<button class="btn" type="button" id="qm-book">Book it now</button>' : ''}<button class="btn" type="button" id="qm-save">Save</button><button class="btn primary" type="button" id="qm-send">${q && q.sentAt ? 'Save and send again' : 'Save and send quote'}</button>`,
      });
      const form = $('#qm', m), err = $('#qm-err', m);
      const paint = () => { const t = rides.total(); $('#qm-total', m).textContent = money(t); $('#qm-dep', m).textContent = 'No deposit · card on file'; };
      const rides = rideEditor($('#qm-rides', m), { vehicleTypes: info.vehicleTypes, slug: session.company.slug, staff: true, locked: !editable, lines: q && q.lines.length ? q.lines : [{ ...blankRide(), vehicleType: 'SUV' }], onChange: paint });
      paint();
      $$('[data-close]', m).forEach((b) => { b.onclick = closeModal; });
      $$('[data-trip]', m).forEach((b) => { b.onclick = () => tripModal(b.dataset.trip, done); });
      const reopen = (nq) => { if (done) done(); quoteModal(nq.id, done); };
      const save = async () => {
        const f = formData(form);
        const payload = { contact: { name: f.name, phone: f.phone, email: f.email, org: f.org }, eventType: f.eventType, eventName: f.eventName, lines: rides.get(), validUntil: f.validUntil, message: f.message };
        if (!q) payload.notes = f.notes; else payload.id = q.id;
        return api('dispatch.saveQuote', payload);
      };
      const btn = (sel, fn) => { const b = $(sel, m); if (b) b.onclick = () => busy(b, async () => { try { await fn(); } catch (e) { showErr(err, e); } }); };
      btn('#qm-save', async () => { const nq = await save(); toast(`Quote ${nq.number} saved.`); reopen(nq); });
      btn('#qm-send', async () => { const nq = await save(); q = nq; const s = await api('dispatch.sendQuote', { id: nq.id }); toast(`Quote ${s.number} sent to ${[s.contact.phone, s.contact.email].filter(Boolean).join(' and ')}.`); reopen(s); });
      btn('#qm-cancel', async () => { const b = $('#qm-cancel', m); if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to cancel'; return; } const nq = await api('dispatch.quoteAction', { id: q.id, action: 'cancel' }); toast(`Quote ${nq.number} cancelled.`); reopen(nq); });
      btn('#qm-reopen', async () => { const nq = await api('dispatch.quoteAction', { id: q.id, action: 'reopen' }); toast(`Quote ${nq.number} reopened.`); reopen(nq); });
      btn('#qm-book', async () => {
        const nq = await save();
        const m2 = openModal({ title: `Book quote ${nq.number}`, body: `<div class="stack"><p>This books ${((n) => `${n} vehicle${n === 1 ? '' : 's'}`)(nq.lines.reduce((s, l) => s + l.count, 0))} at ${money(nq.total)} and sends the customer one confirmation.</p>
            ${nq.cards !== false ? '<p class="small muted">The confirmation includes a link for the customer to add a card. Each ride is then charged before its pickup.</p>' : ''}<div id="qb-err"></div></div>`,
          footer: '<button class="btn" type="button" data-close>Back</button><button class="btn primary" type="button" id="qb-go">Book it</button>' });
        $('[data-close]', m2).onclick = () => reopen(nq);
        $('#qb-go', m2).onclick = () => busy($('#qb-go', m2), async () => {
          try { const r = await api('dispatch.quoteAction', { id: nq.id, action: 'accept' }); toast(`Booked ${r.trips.length} trip${r.trips.length === 1 ? '' : 's'}: ${r.trips.map((t) => t.ref).join(', ')}.`); reopen(r); } catch (e) { showErr($('#qb-err', m2), e); }
        });
      });
    }

    // Reports ----------------------------------------------------------------
    const rep = { preset: 'month', from: '', to: '', group: '', metric: 'revenue' };
    const dayIn = (tz, shift = 0) => { const d = new Date(Date.now() + shift * 864e5); return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); };
    const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
    function repRange(tz) {
      const today = dayIn(tz), y = today.slice(0, 4), m = today.slice(0, 7);
      if (rep.preset === 'custom' && rep.from && rep.to) return [rep.from, rep.to];
      if (rep.preset === 'last') { const first = m + '-01', end = addDays(first, -1); return [end.slice(0, 7) + '-01', end]; }
      if (rep.preset === '30') return [addDays(today, -29), today];
      if (rep.preset === '90') return [addDays(today, -89), today];
      if (rep.preset === 'year') { const start = y + '-01-01'; return [Date.parse(today) - Date.parse(start) > 395 * 864e5 ? addDays(today, -395) : start, today]; }
      return [m + '-01', today];
    }
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const ymdLabel = (k, group, long) => {
      const [y, mo, d] = k.split('-').map(Number);
      if (group === 'month') return long ? `${MON[mo - 1]} ${y}` : MON[mo - 1];
      return (group === 'week' && long ? 'Week of ' : '') + `${MON[mo - 1]} ${d}`;
    };
    const niceStep = (max, n) => { const raw = max / n, p = Math.pow(10, Math.floor(Math.log10(raw || 1))); return [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw) || p * 10; };
    function drawChart(host, r) {
      const vals = r.series.map((b) => rep.metric === 'trips' ? b.trips : b.revenue);
      const W = Math.max(280, host.clientWidth), H = 240, L = rep.metric === 'trips' ? 34 : 58, R = 8, T = 12, B = 28;
      const step = niceStep(Math.max(...vals, 1), 4), top = Math.max(step, Math.ceil(Math.max(...vals, 1) / step) * step);
      const iw = W - L - R, ih = H - T - B, n = vals.length, slot = iw / n, bw = Math.max(2, Math.min(44, slot * 0.72));
      const y = (v) => T + ih - v / top * ih;
      const fmt = (v) => rep.metric === 'trips' ? String(v) : v >= 1000 ? '$' + (v / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'k' : '$' + v;
      const every = Math.max(1, Math.ceil(n / Math.floor(iw / 64)));
      let g = '';
      for (let v = 0; v <= top + 1e-9; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid${v === 0 ? ' base' : ''}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" class="ax">${fmt(v)}</text>`;
      r.series.forEach((b, i) => {
        const v = vals[i], x = L + i * slot + (slot - bw) / 2, h = Math.max(v ? 2 : 0, ih - (y(v) - T));
        g += `<rect x="${x}" y="${T + ih - h}" width="${bw}" height="${h}" rx="${Math.min(3, bw / 4)}" class="bar" data-i="${i}"/>`;
        g += `<rect x="${L + i * slot}" y="${T}" width="${slot}" height="${ih}" class="hit" data-i="${i}"><title>${esc(ymdLabel(b.key, r.group, true))}: ${money(b.revenue)}, ${b.trips} trip${b.trips === 1 ? '' : 's'}</title></rect>`;
        if (i % every === 0) g += `<text x="${L + i * slot + slot / 2}" y="${H - 8}" text-anchor="middle" class="ax">${esc(ymdLabel(b.key, r.group))}</text>`;
      });
      host.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${rep.metric === 'trips' ? 'Completed trips' : 'Revenue'} by ${r.group}">${g}</svg><div class="charttip" hidden></div>`;
      const tip = $('.charttip', host), svg = $('svg', host);
      $$('.hit', host).forEach((h) => {
        h.onmouseenter = () => {
          const i = +h.dataset.i, b = r.series[i];
          $$('.bar', svg).forEach((x) => x.classList.toggle('on', x.dataset.i === h.dataset.i));
          tip.innerHTML = `<b>${esc(ymdLabel(b.key, r.group, true))}</b><span>${money(b.revenue)}</span><span>${b.trips} trip${b.trips === 1 ? '' : 's'}</span>`;
          tip.hidden = false;
          const cx = L + i * slot + slot / 2, tw = tip.offsetWidth;
          tip.style.left = Math.min(W - tw, Math.max(0, cx - tw / 2)) + 'px';
          tip.style.top = Math.max(0, y(vals[i]) - tip.offsetHeight - 8) + 'px';
        };
      });
      svg.onmouseleave = () => { tip.hidden = true; $$('.bar', svg).forEach((x) => x.classList.remove('on')); };
    }
    const shareList = (rows, total) => rows.length ? `<div class="shares">${rows.map((x) => { const p = total ? Math.round(x.revenue / total * 100) : 0; return `<div class="share"><div class="spread"><span>${esc(x.label)}</span><span class="num">${money0(x.revenue)} <span class="faint">· ${x.trips} trip${x.trips === 1 ? '' : 's'}</span></span></div><div class="track" title="${p}% of revenue"><i style="width:${Math.max(p, x.revenue ? 1 : 0)}%"></i></div></div>`; }).join('')}</div>` : '<p class="faint">No completed trips in this range.</p>';
    // Any list of flat objects as CSV, columns in the order of the first row.
    function rowsCsv(rows) {
      const cols = Object.keys(rows[0] || {});
      const q = (v) => { const s2 = v == null ? '' : String(v); return /[",\n]/.test(s2) ? '"' + s2.replace(/"/g, '""') + '"' : s2; };
      return [cols.map(q).join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\r\n');
    }
    function csvOf(rows) {
      const cols = [['date', 'Date'], ['time', 'Time'], ['ref', 'Trip'], ['status', 'Status'], ['service', 'Service'], ['passenger', 'Passenger'], ['account', 'Company account'], ['po', 'PO number'], ['costCenter', 'Cost center'], ['pickup', 'Pickup'], ['dropoff', 'Drop-off'], ['vehicleType', 'Vehicle type'], ['vehicle', 'Vehicle'], ['driver', 'Driver'], ['source', 'Booked through'], ['partner', 'Sent to partner'], ['fare', 'Fare'], ['gratuity', 'Gratuity'], ['tolls', 'Tolls'], ['total', 'Total'], ['payment', 'Payment'], ['rating', 'Rating']];
      const q = (v) => { const s2 = v == null ? '' : String(v); return /[",\n]/.test(s2) ? '"' + s2.replace(/"/g, '""') + '"' : s2; };
      return [cols.map((c) => c[1]).join(','), ...rows.map((row) => cols.map((c) => q(row[c[0]])).join(','))].join('\r\n');
    }
    async function drawReports(v) {
      current = { poll: false };
      const tz = session.company.timezone;
      const [from, to] = repRange(tz);
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Reports</h1><p class="muted">Money and trips by pickup date. Totals count completed trips; cancellations are counted separately.</p></div>
          <div class="row"><button class="btn" type="button" id="rp-csv" disabled>Download trips (CSV)</button>${isAdmin ? '<button class="btn" type="button" id="rp-qb">QuickBooks export</button>' : ''}<button class="btn" type="button" id="rp-print">Print</button></div></div>
        <div class="row repbar">
          <div class="seg" role="group" aria-label="Date range">${[['month', 'This month'], ['last', 'Last month'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['year', 'This year'], ['custom', 'Custom']].map(([k, l]) => `<button type="button" data-pre="${k}" aria-pressed="${rep.preset === k}">${l}</button>`).join('')}</div>
          <div class="row" id="rp-custom" ${rep.preset === 'custom' ? '' : 'hidden'}><label class="field inline"><span>From</span><input type="date" id="rp-from" value="${from}"></label><label class="field inline"><span>To</span><input type="date" id="rp-to" value="${to}"></label><button class="btn" type="button" id="rp-go">Show</button></div>
          <label class="field inline"><span>Group by</span><select id="rp-group"><option value="">Automatic</option>${['day', 'week', 'month'].map((g) => `<option value="${g}" ${rep.group === g ? 'selected' : ''}>${g[0].toUpperCase() + g.slice(1)}</option>`).join('')}</select></label>
        </div>
        <div id="rp-body"><p class="faint">Loading report…</p></div>`;
      $$('[data-pre]', v).forEach((b) => { b.onclick = () => { rep.preset = b.dataset.pre; if (rep.preset === 'custom') { rep.from = from; rep.to = to; } drawReports(v); }; });
      $('#rp-go', v).onclick = () => { rep.from = $('#rp-from', v).value; rep.to = $('#rp-to', v).value; drawReports(v); };
      $('#rp-group', v).onchange = (e) => { rep.group = e.target.value; drawReports(v); };
      $('#rp-print', v).onclick = () => window.print();
      const body = $('#rp-body', v);
      let r;
      try { r = await api('dispatch.reports', { from, to, group: rep.group || undefined }); } catch (e) { return showErr(body, e); }
      const T = r.totals;
      const csv = $('#rp-csv', v); csv.disabled = !r.rows.length;
      csv.onclick = async () => { if (await saveFile(`${session.company.slug}-trips-${r.from}-to-${r.to}.csv`, csvOf(r.rows), 'text/csv')) toast(`Downloaded ${r.rows.length} trips.`); };
      const qb = $('#rp-qb', v);
      if (qb) qb.onclick = () => busy(qb, async () => {
        try {
          const x = await api('dispatch.accountingExport', { from: r.from, to: r.to });
          if (!x.invoices.length && !x.receipts.length) return toast('Nothing paid or invoiced in these dates.');
          if (x.invoices.length) await saveFile(`${session.company.slug}-quickbooks-invoices-${r.from}-to-${r.to}.csv`, rowsCsv(x.invoices), 'text/csv');
          if (x.receipts.length) await saveFile(`${session.company.slug}-quickbooks-sales-receipts-${r.from}-to-${r.to}.csv`, rowsCsv(x.receipts), 'text/csv');
          toast(`QuickBooks files ready: ${x.invoices.length} invoice lines, ${x.receipts.length} sales receipts. Import them in QuickBooks under Settings, Import data.`, false, 8000);
        } catch (err) { toast(err.message, true); }
      });
      const rangeText = r.from === r.to ? ymdLabel(r.from, 'day', true) : `${ymdLabel(r.from, 'day')}, ${r.from.slice(0, 4)} to ${ymdLabel(r.to, 'day')}, ${r.to.slice(0, 4)}`;
      body.innerHTML = `<p class="small muted printonly">${esc(session.company.name)} · ${esc(rangeText)}</p>
        <div class="tiles">
          <div class="tile"><span class="label">Revenue</span><b class="num">${money0(T.revenue)}</b><span class="small faint">${money0(T.fares)} fares, ${money0(T.gratuity)} gratuity</span></div>
          <div class="tile"><span class="label">Completed trips</span><b class="num">${T.trips}</b><span class="small faint">Plus ${T.upcoming} upcoming</span></div>
          <div class="tile"><span class="label">Average trip</span><b class="num">${money(T.avgTrip)}</b></div>
          <div class="tile"><span class="label">Cancelled</span><b class="num">${T.cancelled}</b><span class="small faint">${T.cancelRate}% of bookings</span></div>
          ${T.farmedOut ? `<div class="tile"><span class="label">Kept after partners</span><b class="num">${money0(T.kept)}</b><span class="small faint">${T.farmedOut} trip${T.farmedOut === 1 ? '' : 's'} sent to partners</span></div>` : ''}
        </div>
        <section class="panel repchart">
          <div class="spread"><h2>${rep.metric === 'trips' ? 'Completed trips' : 'Revenue'} by ${r.group}</h2>
            <div class="seg" role="group" aria-label="Show"><button type="button" data-met="revenue" aria-pressed="${rep.metric === 'revenue'}">Revenue</button><button type="button" data-met="trips" aria-pressed="${rep.metric === 'trips'}">Trips</button></div></div>
          <p class="small faint">${esc(rangeText)} · ${esc((r.timezone || '').replace(/_/g, ' '))} time</p>
          <div class="chart" id="rp-chart"></div>
        </section>
        <div class="repgrid">
          <section class="panel"><h2>Payments</h2>${shareList(r.byPayment, T.revenue)}</section>
          <section class="panel"><h2>Where bookings came from</h2>${shareList(r.bySource, T.revenue)}</section>
          <section class="panel"><h2>By service</h2>${shareList(r.byService, T.revenue)}</section>
          <section class="panel"><h2>By vehicle type</h2>${shareList(r.byVehicleType, T.revenue)}</section>
        </div>
        ${(() => { const W = r.website; if (!W) return ''; const li = (a) => a.map((x) => `<div class="spread small"><span>${esc(x.label)}</span><b class="num">${x.n}</b></div>`).join(''); return `<h2 class="rephead" id="rp-site">Bookings from your website</h2>
        <p class="small muted">Rides booked online after a visit to your own website, and rides booked in the website chat. By the date they were booked. Phone calls are not counted here.</p>
        <div class="tiles"><div class="tile"><span class="label">Website bookings</span><b class="num">${W.bookings}</b></div><div class="tile"><span class="label">Booked value</span><b class="num">${money0(W.revenue)}</b><span class="small faint">Return rides included</span></div></div>
        ${W.bookings ? `<div class="repgrid"><section class="panel"><h2>How they found your website</h2><div class="stack" style="gap:6px">${li(W.found)}</div></section><section class="panel"><h2>Page they booked from</h2><div class="stack" style="gap:6px;overflow-wrap:anywhere">${li(W.pages)}</div></section></div>
        <div class="tablewrap"><table><thead><tr><th>Booked</th><th>Trip</th><th>Passenger</th><th>Page</th><th>Found by</th><th class="r">Total</th></tr></thead><tbody>${W.rows.map((x) => `<tr><td class="small">${esc(ymdLabel(x.booked, 'day'))}</td><td class="mono small">${esc(x.ref)}</td><td>${esc(x.passenger)}</td><td class="small" style="overflow-wrap:anywhere">${esc(x.page)}</td><td class="small">${esc(x.found)}</td><td class="r num">${money(x.total)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small faint">No website bookings in this range.</p>'}`; })()}
        ${(() => { const S = r.sources || { rows: [] }; return `<h2 class="rephead">Lead sources</h2>
        <p class="small muted">Where new leads, quotes and bookings came from, by the date they came in. Google Ads, Facebook and other ads show here when the ad link carries a click ID or utm_source.${S.quoteRate == null ? '' : ` Quotes sent: ${S.quotesSent}, booked: ${S.quotesBooked} (${S.quoteRate}%).`}</p>
        <div class="tablewrap"><table><thead><tr><th>Source</th><th class="r">Leads</th><th class="r">Leads booked</th><th class="r">Quotes</th><th class="r">Bookings</th><th class="r">New customers</th><th class="r">Revenue</th></tr></thead><tbody>
          ${S.rows.map((x) => `<tr><td><b>${esc(x.channel)}</b>${x.sites.length ? `<div class="small faint">${x.sites.map((h) => `${esc(h.host)} (${h.n})`).join(', ')}</div>` : ''}</td><td class="r num">${x.leads}</td><td class="r num">${x.leads ? `${x.leadsBooked} <span class="faint">(${x.rate}%)</span>` : '—'}</td><td class="r num">${x.quotes || '—'}</td><td class="r num">${x.bookings}</td><td class="r num">${x.newCustomers}</td><td class="r num">${money(x.revenue)}</td></tr>`).join('') || '<tr><td colspan="7" class="faint">No leads or bookings in this range.</td></tr>'}
        </tbody></table></div>`; })()}
        <h2 class="rephead">Drivers</h2>
        <div class="tablewrap"><table><thead><tr><th>Driver</th><th class="r">Trips</th><th class="r">Revenue</th><th class="r">Hours</th><th class="r">Driver pay</th><th class="r">Tips</th><th class="r">Rating</th><th class="r">On time</th></tr></thead><tbody>
          ${r.drivers.map((d) => `<tr><td><b>${esc(d.name)}</b></td><td class="r num">${d.trips}</td><td class="r num">${money(d.revenue)}</td><td class="r num">${d.hours}</td><td class="r num">${money(d.pay)}</td><td class="r num">${money(d.tips)}</td><td class="r num">${d.rating == null ? '—' : d.rating.toFixed(1) + ' ★'}</td><td class="r num ${d.onTime != null && d.onTime < 85 ? 'bad' : ''}">${pct(d.onTime)}</td></tr>`).join('') || '<tr><td colspan="8" class="faint">No drivers yet.</td></tr>'}
        </tbody></table></div>
        <h2 class="rephead">Vehicles</h2>
        <div class="tablewrap"><table><thead><tr><th>Vehicle</th><th>Type</th><th class="r">Trips</th><th class="r">Revenue</th><th class="r">Hours on trips</th><th class="r">Busy</th></tr></thead><tbody>
          ${r.vehicles.map((x) => `<tr><td><b>${esc(x.name)}</b></td><td class="small">${esc(x.type)}</td><td class="r num">${x.trips}</td><td class="r num">${money(x.revenue)}</td><td class="r num">${x.hours}</td><td class="r num" title="Share of a 12-hour day spent on trips">${x.use}%</td></tr>`).join('')}
        </tbody></table></div>
        <h2 class="rephead">Top customers</h2>
        <div class="tablewrap"><table><thead><tr><th>Customer</th><th class="r">Trips</th><th class="r">Revenue</th><th class="r">Share</th></tr></thead><tbody>
          ${r.customers.map((x) => `<tr><td>${esc(x.label)}</td><td class="r num">${x.trips}</td><td class="r num">${money(x.revenue)}</td><td class="r num">${T.revenue ? Math.round(x.revenue / T.revenue * 100) : 0}%</td></tr>`).join('') || '<tr><td colspan="4" class="faint">No completed trips in this range.</td></tr>'}
        </tbody></table></div>
        <h2 class="rephead">Every trip in this range <span class="faint small">(${r.rows.length})</span></h2>
        <div class="tablewrap"><table><thead><tr><th>Date</th><th>Trip</th><th>Passenger</th><th>Driver</th><th>Status</th><th>Payment</th><th class="r">Total</th></tr></thead><tbody id="rp-rows"></tbody></table></div>
        <div id="rp-more"></div>`;
      const rows = r.rows.slice().reverse();
      let shown = 25;
      const drawRows = () => {
        $('#rp-rows', body).innerHTML = rows.slice(0, shown).map((x) => `<tr><td class="small">${esc(ymdLabel(x.date, 'day'))} ${esc(x.time)}</td><td class="mono small">${esc(x.ref)}</td><td>${esc(x.account ? `${x.passenger} (${x.account})` : x.passenger)}</td><td class="small">${esc(x.driver || x.partner || '—')}</td><td class="small">${esc(x.status)}</td><td class="small">${esc(x.status === 'Cancelled' ? '—' : x.payment)}</td><td class="r num">${x.status === 'Cancelled' ? '—' : money(x.total)}</td></tr>`).join('') || '<tr><td colspan="7" class="faint">No trips in this range.</td></tr>';
        $('#rp-more', body).innerHTML = rows.length > shown ? `<button class="btn" type="button" style="margin-top:10px">Show all ${rows.length} trips</button>` : '';
        const more = $('#rp-more button', body); if (more) more.onclick = () => { shown = rows.length; drawRows(); };
      };
      drawRows();
      const chart = $('#rp-chart', body);
      drawChart(chart, r);
      $$('[data-met]', body).forEach((b) => { b.onclick = () => { rep.metric = b.dataset.met; $$('[data-met]', body).forEach((x) => x.setAttribute('aria-pressed', x === b)); $('.repchart h2', body).textContent = `${rep.metric === 'trips' ? 'Completed trips' : 'Revenue'} by ${r.group}`; drawChart(chart, r); }; });
      let rt; const onResize = () => { if (!document.body.contains(chart)) return window.removeEventListener('resize', onResize); clearTimeout(rt); rt = setTimeout(() => drawChart(chart, r), 120); };
      window.addEventListener('resize', onResize);
    }

    // Money: income and expenses ------------------------------------------------
    const mon = { preset: 'month', from: '', to: '' };
    function monRange(tz) {
      const today = dayIn(tz), y = today.slice(0, 4), m = today.slice(0, 7);
      if (mon.preset === 'custom' && mon.from && mon.to) return [mon.from, mon.to];
      if (mon.preset === 'last') { const end = addDays(m + '-01', -1); return [end.slice(0, 7) + '-01', end]; }
      if (mon.preset === 'year') return [y + '-01-01', today];
      if (mon.preset === 'lastyear') return [(y - 1) + '-01-01', (y - 1) + '-12-31'];
      return [m + '-01', today];
    }
    async function drawMoney(v) {
      current = { poll: false };
      const tz = session.company.timezone;
      const [from, to] = monRange(tz);
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Money</h1><p class="muted">What came in, what went out, and what is left. Rides count by themselves. Add the costs the app can’t see, like fuel, insurance and car payments.</p></div>
          <div class="row"><button class="btn" type="button" id="mn-in">+ Add income</button><button class="btn primary" type="button" id="mn-out">+ Add expense</button></div></div>
        <div class="row repbar">
          <div class="seg" role="group" aria-label="Dates">${[['month', 'This month'], ['last', 'Last month'], ['year', 'This year'], ['lastyear', 'Last year'], ['custom', 'Custom']].map(([k, l]) => `<button type="button" data-pre="${k}" aria-pressed="${mon.preset === k}">${l}</button>`).join('')}</div>
          <div class="row" ${mon.preset === 'custom' ? '' : 'hidden'}><label class="field inline"><span>From</span><input type="date" id="mn-from" value="${from}"></label><label class="field inline"><span>To</span><input type="date" id="mn-to" value="${to}"></label><button class="btn" type="button" id="mn-go">Show</button></div>
          <span class="grow"></span><button class="btn" type="button" id="mn-csv" disabled>Download (CSV)</button><button class="btn" type="button" id="mn-print">Print</button><button class="btn" type="button" id="mn-set">Settings</button>
        </div>
        <div id="mn-body"><p class="faint">Loading…</p></div>`;
      $$('[data-pre]', v).forEach((b) => { b.onclick = () => { mon.preset = b.dataset.pre; if (mon.preset === 'custom') { mon.from = from; mon.to = to; } drawMoney(v); }; });
      $('#mn-go', v).onclick = () => { mon.from = $('#mn-from', v).value; mon.to = $('#mn-to', v).value; drawMoney(v); };
      $('#mn-print', v).onclick = () => window.print();
      const redraw = () => drawMoney(v);
      const body = $('#mn-body', v);
      let r;
      try { r = await api('dispatch.money', { from, to }); } catch (e) { return showErr(body, e); }
      const T = r.totals;
      $('#mn-in', v).onclick = () => moneyForm({ type: 'income' }, r, redraw);
      $('#mn-out', v).onclick = () => moneyForm({ type: 'expense' }, r, redraw);
      $('#mn-set', v).onclick = () => moneySettings(r.books, redraw);
      const csv = $('#mn-csv', v); csv.disabled = !r.lines.length;
      csv.onclick = async () => {
        const rows = r.lines.map((l) => ({ Date: l.date, Type: l.type === 'income' ? 'Income' : 'Expense', Category: l.category, Details: l.label, Car: (r.vehicles.find((x) => x.id === l.vehicleId) || {}).name || '', 'Paid with': l.paidWith || '', Amount: l.type === 'income' ? l.amount : -l.amount, 'Added by': l.auto ? 'Counted by the app' : 'Office' }));
        if (await saveFile(`${session.company.slug}-income-expenses-${r.from}-to-${r.to}.csv`, rowsCsv(rows), 'text/csv')) toast(`Downloaded ${rows.length} lines.`);
      };
      const rangeText = `${ymdLabel(r.from, 'day')}, ${r.from.slice(0, 4)} to ${ymdLabel(r.to, 'day')}, ${r.to.slice(0, 4)}`;
      const list = (rows, total, kind) => rows.length ? `<div class="shares">${rows.map((x) => { const p = total ? Math.round(x.amount / total * 100) : 0; return `<div class="share"><div class="spread"><span>${esc(x.category)}${x.auto ? ' <span class="pill" title="The app counts this from your rides, driver pay or Fleet log">auto</span>' : ''}</span><span class="num">${money(x.amount)} <span class="faint">· ${p}%</span></span></div><div class="track"><i style="width:${Math.max(p, x.amount ? 1 : 0)}%${kind === 'out' ? ';background:#c0392b' : ''}"></i></div></div>`; }).join('')}</div>` : `<p class="faint">No ${kind === 'out' ? 'expenses' : 'income'} in these dates.</p>`;
      const profitCls = (n) => n < 0 ? 'bad' : '';
      const pm = (n) => n < 0 ? '−' + money(-n) : money(n), pm0 = (n) => n < 0 ? '−' + money0(-n) : money0(n);
      // Months before the first money in or out are left off (a new company, "This year").
      const months = r.months.slice(Math.max(0, r.months.findIndex((x) => x.income || x.expenses)));
      body.innerHTML = `<p class="small muted printonly">${esc(session.company.name)} · ${esc(rangeText)}</p>
        <div class="tiles" style="margin-bottom:14px">
          <div class="tile"><span class="label">Income</span><b class="num">${money0(T.income)}</b></div>
          <div class="tile"><span class="label">Expenses</span><b class="num">${money0(T.expenses)}</b></div>
          <div class="tile"><span class="label">${T.profit < 0 ? 'Loss' : 'Profit'}</span><b class="num ${profitCls(T.profit)}" style="${T.profit >= 0 ? 'color:#1e7e34' : ''}">${pm0(T.profit)}</b><span class="small faint">${T.margin == null ? '' : `You keep ${T.margin}¢ of every $1`}</span></div>
        </div>
        ${months.length > 1 ? `<h2 class="rephead">Month by month</h2><div class="tablewrap"><table><thead><tr><th>Month</th><th class="r">Income</th><th class="r">Expenses</th><th class="r">Profit</th></tr></thead><tbody>
          ${months.map((x) => `<tr><td>${esc(ymdLabel(x.month + '-01', 'month', true))}</td><td class="r num">${money(x.income)}</td><td class="r num">${money(x.expenses)}</td><td class="r num ${profitCls(x.profit)}"><b>${pm(x.profit)}</b></td></tr>`).join('')}
          <tr><td><b>Total</b></td><td class="r num"><b>${money(T.income)}</b></td><td class="r num"><b>${money(T.expenses)}</b></td><td class="r num ${profitCls(T.profit)}"><b>${pm(T.profit)}</b></td></tr></tbody></table></div>` : ''}
        <div class="repgrid">
          <section class="panel"><h2>Income</h2>${list(r.income, T.income, 'in')}</section>
          <section class="panel"><h2>Expenses</h2>${list(r.expenses, T.expenses, 'out')}</section>
        </div>
        ${r.monthly.length ? `<h2 class="rephead">Monthly costs</h2><p class="small muted">These count every month by themselves until you stop them.</p>
        <div class="tablewrap"><table><thead><tr><th>What</th><th>Category</th><th>Car</th><th>Day</th><th class="r">Amount</th><th></th></tr></thead><tbody>
          ${r.monthly.map((e) => `<tr><td><b>${esc(e.vendor || e.category)}</b>${e.note ? `<div class="small faint">${esc(e.note)}</div>` : ''}</td><td class="small">${esc(e.category)}</td><td class="small">${esc(e.vehicle || '—')}</td><td class="small">${+e.date.slice(8)} of each month${e.until ? `, until ${esc(ymdLabel(e.until.slice(0, 7) + '-01', 'month', true))}` : ''}</td><td class="r num">${e.type === 'income' ? '+' : ''}${money(e.amount)}</td><td class="r"><button class="btn sm" type="button" data-medit="${e.id}">Edit</button> <button class="btn sm" type="button" data-mstop="${e.id}">Stop</button></td></tr>`).join('')}
        </tbody></table></div>` : ''}
        <h2 class="rephead">Income and expenses you added <span class="faint small">(${r.entries.length})</span></h2>
        <div class="tablewrap"><table><thead><tr><th>Date</th><th>Category</th><th>Details</th><th>Car</th><th>Paid with</th><th class="r">Amount</th><th></th></tr></thead><tbody>
          ${r.entries.map((e) => `<tr><td class="small">${esc(ymdLabel(e.on, 'day'))}</td><td class="small">${esc(e.category)}${e.repeat ? ' <span class="pill">monthly</span>' : ''}</td><td>${esc(e.vendor || '')}${e.note ? `<div class="small faint">${esc(e.note)}</div>` : ''}</td><td class="small">${esc(e.vehicle || '—')}</td><td class="small">${esc(e.paidWith || '—')}</td><td class="r num" style="${e.type === 'income' ? 'color:#1e7e34' : ''}">${e.type === 'income' ? '+' : '−'}${money(e.amount)}</td><td class="r"><button class="btn sm" type="button" data-medit="${e.id}">Edit</button></td></tr>`).join('') || '<tr><td colspan="7" class="faint">Nothing added in these dates. Press “+ Add expense” to add fuel, insurance, car payments and other costs.</td></tr>'}
        </tbody></table></div>
        ${r.vehicles.length ? `<h2 class="rephead">Profit by car</h2><p class="small muted">Rides each car did, minus driver pay, service and the expenses you tagged with that car.</p>
        <div class="tablewrap"><table><thead><tr><th>Car</th><th class="r">Income</th><th class="r">Expenses</th><th class="r">Profit</th></tr></thead><tbody>
          ${r.vehicles.map((x) => `<tr><td><b>${esc(x.name)}</b> <span class="small faint">${esc(x.type)}</span></td><td class="r num">${money(x.income)}</td><td class="r num">${money(x.expenses)}</td><td class="r num ${profitCls(x.profit)}"><b>${pm(x.profit)}</b></td></tr>`).join('')}
        </tbody></table></div>` : ''}
        <p class="small faint" style="margin-top:14px">Rides count on their pickup day, when completed. Driver pay comes from each driver’s pay rate. Card fees are an estimate at ${r.books.cardPct}% + ${money(r.books.cardFixed)}. Change what is counted in Settings.</p>`;
      const all = [...r.monthly, ...r.entries];
      $$('[data-medit]', body).forEach((b) => { b.onclick = () => moneyForm(all.find((e) => e.id === b.dataset.medit), r, redraw); });
      $$('[data-mstop]', body).forEach((b) => { b.onclick = () => {
        const e = r.monthly.find((x) => x.id === b.dataset.mstop);
        const thisMonth = dayIn(tz).slice(0, 7);
        const m = openModal({ title: `Stop ${e.vendor || e.category}`, body: `<form id="ms" class="stack"><label class="field"><span>Last month it counts</span><input type="month" name="m" value="${thisMonth}"></label><p class="small muted">Past months stay as they are.</p><div id="ms-err"></div></form>`, footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="ms-ok">Stop</button>' });
        $('[data-close]', m).onclick = closeModal;
        $('#ms-ok', m).onclick = (ev) => busy(ev.currentTarget, async () => {
          const mm = $('[name=m]', m).value; if (!mm) return showErr($('#ms-err', m), new Error('Choose a month.'));
          const [yy, mo] = mm.split('-').map(Number), last = new Date(Date.UTC(yy, mo, 0)).toISOString().slice(0, 10);
          try { await api('dispatch.stopMoney', { id: e.id, until: last }); closeModal(); toast('Stopped.'); redraw(); } catch (err) { showErr($('#ms-err', m), err); }
        });
      }; });
    }
    function moneyForm(e, r, done) {
      const inc = e.type === 'income', kinds = inc ? r.kinds.income : r.kinds.expense;
      const today = dayIn(session.company.timezone);
      const m = openModal({
        title: e.id ? `Edit ${inc ? 'income' : 'expense'}` : inc ? 'Add income' : 'Add expense',
        body: `<form id="mf" class="stack" novalidate>
          <div class="grid2"><label class="field"><span>Amount ($)</span><input name="amount" type="number" inputmode="decimal" min="0" step="0.01" value="${e.amount || ''}" placeholder="0.00" required></label>
            <label class="field"><span>Date</span><input name="date" type="date" value="${esc(e.date || today)}" required></label></div>
          <label class="field"><span>Category</span><select name="category"><option value="">Choose…</option>${kinds.map((k) => `<option ${e.category === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
          <div class="grid2"><label class="field"><span>${inc ? 'From' : 'Paid to'} <span class="faint">(optional)</span></span><input name="vendor" value="${esc(e.vendor || '')}" placeholder="${inc ? 'Customer or company' : 'Shell, Progressive, Ford Credit…'}"></label>
            <label class="field"><span>Paid with <span class="faint">(optional)</span></span><select name="paidWith"><option value="">—</option>${r.kinds.paidWith.map((k) => `<option ${e.paidWith === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label></div>
          ${r.cars.length ? `<label class="field"><span>Car <span class="faint">(optional)</span></span><select name="vehicleId"><option value="">Not for one car</option>${r.cars.map((c) => `<option value="${c.id}" ${e.vehicleId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><span class="hint">Pick a car to see its profit under “Profit by car”.</span></label>` : ''}
          <label class="field"><span>Note <span class="faint">(optional)</span></span><input name="note" value="${esc(e.note || '')}"></label>
          <label class="switch"><input type="checkbox" name="monthly" ${e.repeat === 'monthly' ? 'checked' : ''}><span>Repeats every month (insurance, car payment, rent, phone)</span></label>
          <div id="mf-err"></div></form>`,
        footer: `${e.id ? '<button class="btn danger" type="button" id="mf-del" style="margin-right:auto">Delete</button>' : ''}<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="mf-save">Save</button>`,
      });
      $('[data-close]', m).onclick = closeModal;
      $('#mf-save', m).onclick = (ev) => busy(ev.currentTarget, async () => {
        const f = formData($('#mf', m));
        try { await api('dispatch.saveMoney', { ...f, id: e.id, type: e.type, repeat: f.monthly ? 'monthly' : '', until: f.monthly ? e.until || '' : '' }); closeModal(); toast(inc ? 'Income saved.' : 'Expense saved.'); done(); } catch (err) { showErr($('#mf-err', m), err); }
      });
      const del = $('#mf-del', m);
      if (del) del.onclick = () => {
        if (del.dataset.sure !== '1') { del.dataset.sure = '1'; del.textContent = e.repeat ? 'Delete every month?' : 'Tap again to delete'; return; }
        busy(del, async () => { try { await api('dispatch.deleteMoney', { id: e.id }); closeModal(); toast('Deleted.'); done(); } catch (err) { showErr($('#mf-err', m), err); } });
      };
    }
    function moneySettings(B, done) {
      const m = openModal({
        title: 'What the app counts for you',
        body: `<form id="mset" class="stack">
          <p class="small muted">Turn one off if you already add it yourself, so it is not counted twice.</p>
          <label class="switch"><input type="checkbox" name="driverPay" ${B.driverPay ? 'checked' : ''}><span>Driver pay, from each driver’s pay rate (with tips and tolls)</span></label>
          <label class="switch"><input type="checkbox" name="partners" ${B.partners ? 'checked' : ''}><span>Money paid to partners for trips you sent them</span></label>
          <label class="switch"><input type="checkbox" name="maintenance" ${B.maintenance ? 'checked' : ''}><span>Service costs from the Fleet service log</span></label>
          <label class="switch"><input type="checkbox" name="cardFees" ${B.cardFees ? 'checked' : ''}><span>Card fees on rides paid by card (estimate)</span></label>
          <div class="grid2"><label class="field"><span>Card fee (%)</span><input name="cardPct" type="number" min="0" max="10" step="0.01" value="${B.cardPct}"></label>
            <label class="field"><span>Plus per payment ($)</span><input name="cardFixed" type="number" min="0" max="5" step="0.01" value="${B.cardFixed}"></label></div>
          <span class="hint">Stripe and Square usually charge about 2.9% + $0.30.</span>
          <div id="mset-err"></div></form>`,
        footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="mset-save">Save</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      $('#mset-save', m).onclick = (ev) => busy(ev.currentTarget, async () => {
        try { await api('dispatch.moneySettings', formData($('#mset', m))); closeModal(); toast('Saved.'); done(); } catch (err) { showErr($('#mset-err', m), err); }
      });
    }

    // Customers --------------------------------------------------------------
    let custSub = 'people';
    function drawCustomers(v) {
      current = { poll: false };
      v.innerHTML = `<div class="subtabs">${[['people', 'Customers'], ['agents', 'Travel agents'], ['accounts', 'Accounts'], ...(P.customers ? [['invoices', 'Invoices']] : [])].map(([k, l]) => `<button type="button" data-sub="${k}" aria-pressed="${custSub === k}">${l}</button>`).join('')}</div><div id="cv"></div>`;
      $$('[data-sub]', v).forEach((b) => { b.onclick = () => { custSub = b.dataset.sub; drawCustomers(v); }; });
      const host = $('#cv', v);
      ({ people: customerList, agents: agentList, accounts: accountList, invoices: invoiceList })[custSub](host, () => drawCustomers(v));
    }
    const TERMS = { 0: 'Due on receipt', 15: 'Net 15', 30: 'Net 30', 45: 'Net 45' };
    const invPill = (i) => i.status === 'paid' ? '<span class="pill paid">Paid</span>' : i.status === 'void' ? '<span class="pill off">Void</span>' : i.overdue ? `<span class="pill s-cancelled">${i.overdueDays} day${i.overdueDays === 1 ? '' : 's'} overdue</span>` : i.sentAt ? '<span class="pill s-accepted">Sent</span>' : '<span class="pill s-assigned">Not sent</span>';
    async function accountList(host, redraw) {
      let list, reqs;
      try { [list, reqs] = await Promise.all([api('dispatch.accounts'), api('dispatch.bizRequests')]); } catch (e) { return showErr(host, e); }
      const owed = list.reduce((s2, a) => s2 + a.openBalance, 0), late = list.reduce((s2, a) => s2 + a.overdueBalance, 0), ub = list.reduce((s2, a) => s2 + a.unbilledTotal, 0);
      host.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Accounts</h1><p class="muted">Companies and families that pay by monthly invoice. Rides booked by people on an account go on its bill. On a family account each person sees only their own rides; the account holder gets the bill.</p></div><div class="row"><button class="btn" type="button" id="ac-addfam">Add family account</button><button class="btn primary" type="button" id="ac-add">Add company account</button></div></div>
        ${reqs.length ? `<div class="panel stack" id="biz-reqs" style="margin-bottom:14px"><b>Business rides requests</b><p class="small muted" style="margin:0">Customers who want rides billed to their company. Approve opens a company account (or uses one with the same name) and links them as a booker; you can set terms and discounts after.</p>
          ${reqs.map((r) => `<div class="bizreq spread" data-uid="${r.userId}"><div class="stack" style="gap:2px"><b>${esc(r.company)}</b><span class="small">${esc(r.name)} · ${esc(r.email)}${r.phone ? ' · ' + esc(r.phone) : ''}</span><span class="small faint">Invoices to ${esc(r.billingEmail)}${r.taxId ? ' · Tax ID ' + esc(r.taxId) : ''} · ${esc(fmtDate(r.at))}${r.note ? ' · ' + esc(r.note) : ''}</span></div>
            <div class="row"><button class="btn sm" type="button" data-bizno="${r.userId}">Decline</button><button class="btn primary sm" type="button" data-bizok="${r.userId}">Approve</button></div></div>`).join('')}</div>` : ''}
        <div class="tiles" style="margin-bottom:14px"><div class="tile"><span class="label">Not invoiced yet</span><b class="num">${money(ub)}</b></div><div class="tile"><span class="label">Invoiced, unpaid</span><b class="num">${money(owed)}</b></div><div class="tile"><span class="label">Overdue</span><b class="num ${late ? 'bad' : ''}">${money(late)}</b></div></div>
        <div class="tablewrap"><table><thead><tr><th>Account</th><th>Terms</th><th class="r">Reward</th><th class="r">People</th><th class="r">Upcoming</th><th class="r">Not invoiced</th><th class="r">Unpaid</th><th></th></tr></thead><tbody>
        ${list.map((a) => `<tr class="click" data-id="${a.id}"><td><b>${esc(a.name)}</b>${a.kind === 'family' ? ' <span class="pill">Family</span>' : ''}${a.active ? '' : ' <span class="pill off">Inactive</span>'}${a.requirePo ? ' <span class="pill">PO required</span>' : ''}<br><span class="small faint">${esc(a.billingEmail || 'No billing email')}</span></td>
          <td class="small">${TERMS[a.terms]}</td><td class="r num">${rewardText(a, true)}</td><td class="r num">${a.bookers}</td><td class="r num">${a.upcoming}</td>
          <td class="r num">${a.unbilledCount ? `${money(a.unbilledTotal)}<br><span class="small faint">${a.unbilledCount} trip${a.unbilledCount === 1 ? '' : 's'}</span>` : '—'}</td><td class="r num">${a.openBalance ? money(a.openBalance) : '—'}</td><td>${a.overdueBalance ? '<span class="pill s-cancelled">Overdue</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="faint">No accounts yet.</td></tr>'}
        </tbody></table></div>`;
      $$('[data-bizok]', host).forEach((b) => { b.onclick = () => busy(b, async () => {
        try { const a = await api('dispatch.reviewBiz', { userId: b.dataset.bizok, approve: true }); toast(`Approved. ${a.name} is set up and the customer was emailed.`); redraw(); accountModal(a.id, redraw); } catch (e) { toast(e.message, true); }
      }); });
      $$('[data-bizno]', host).forEach((b) => { b.onclick = () => {
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to decline'; return; }
        busy(b, async () => { try { await api('dispatch.reviewBiz', { userId: b.dataset.bizno, approve: false }); toast('Declined. The customer was emailed.'); redraw(); } catch (e) { toast(e.message, true); } });
      }; });
      $('#ac-add', host).onclick = () => accountForm(null, redraw);
      $('#ac-addfam', host).onclick = () => accountForm({ kind: 'family', terms: 15, discountPct: 0, reward: 'discount', autoInvoice: true, active: true }, redraw);
      $$('tr[data-id]', host).forEach((r) => { r.onclick = () => accountModal(r.dataset.id, redraw); });
    }
    // Business reward: a % off each business ride, or the same % saved as
    // credit the booker spends on their own personal rides.
    const rewardText = (a, short) => !a.discountPct ? (short ? '—' : 'No discount') : a.reward === 'credit' ? `${a.discountPct}% ${short ? 'credit' : 'saved as credit for bookers’ personal rides'}` : `${a.discountPct}% ${short ? 'off' : 'discount'}`;
    function accountForm(a, done) {
      a = a || { terms: 30, discountPct: 6, reward: 'discount', active: true };
      const fam = a.kind === 'family';
      const m = openModal({
        title: a.id ? `Edit ${a.name}` : fam ? 'New family account' : 'New company account',
        body: `<form id="af" class="stack" novalidate><input type="hidden" name="kind" value="${fam ? 'family' : 'company'}">
          <label class="field"><span>${fam ? 'Family name' : 'Company name'}</span><input name="name" value="${esc(a.name || '')}" ${fam ? 'placeholder="Werede family"' : ''} required></label>
          ${fam ? `<div class="grid2"><label class="field"><span>Account holder's name</span><input name="headName" value="${esc(a.headName || '')}"></label>
            <label class="field"><span>Account holder's email</span><input name="headEmail" type="email" value="" placeholder="${a.id ? 'Leave blank to keep ' + esc(a.headName || 'the current holder') : ''}"><span class="hint">They get the monthly bill and a sign-in link.</span></label></div>` : ''}
          <div class="grid2" ${fam ? 'hidden' : ''}><label class="field"><span>Billing contact</span><input name="contact" value="${esc(a.contact || '')}"></label>
            <label class="field"><span>Billing email</span><input name="billingEmail" type="email" value="${esc(a.billingEmail || '')}"><span class="hint">Invoices are emailed here.</span></label></div>
          <div class="grid2"><label class="field"><span>Phone</span><input name="phone" value="${esc(a.phone || '')}"></label>
            <label class="field"><span>Billing address</span><input name="address" value="${esc(a.address || '')}"></label></div>
          <div class="grid2"><label class="field" ${fam ? 'hidden' : ''}><span>Tax ID / EIN <span class="faint">(optional)</span></span><input name="taxId" value="${esc(a.taxId || '')}" placeholder="12-3456789" autocomplete="off"><span class="hint">Shown on invoices.</span></label>
          <label class="field"><span>Payment terms</span><select name="terms">${Object.entries(TERMS).map(([k, l]) => `<option value="${k}" ${Number(k) === a.terms ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
          ${fam ? `<label class="field" style="max-width:220px"><span>Discount (%)</span><input name="discountPct" type="number" min="0" max="50" step="0.5" value="${a.discountPct || 0}"><span class="hint">Taken off every ride on this account.</span></label>` : ''}
          <div class="grid2" ${fam ? 'hidden' : ''}><label class="field"><span>Business reward</span><select ${fam ? '' : 'name="reward"'} id="af-reward"><option value="discount" ${a.reward !== 'credit' ? 'selected' : ''}>Discount on business rides</option><option value="credit" ${a.reward === 'credit' ? 'selected' : ''}>Credit for the booker’s personal rides</option></select></label>
            <label class="field"><span>Reward (%)</span><input ${fam ? '' : 'name="discountPct"'} type="number" min="0" max="50" step="0.5" value="${a.discountPct || 0}"><span class="hint" id="af-rhint"></span></label></div>
          <label class="switch" ${fam ? 'hidden' : ''}><input type="checkbox" name="requirePo" ${a.requirePo ? 'checked' : ''}><span>Require a PO number on every booking</span></label>
          <label class="switch"><input type="checkbox" name="autoInvoice" ${a.autoInvoice ? 'checked' : ''}><span>Send the invoice by itself at the end of each month</span></label><span class="hint">On the 2nd at 8 AM, one invoice for last month’s completed trips goes to the ${fam ? 'account holder' : 'billing email'}, with a printable PDF.</span>
          <label class="switch"><input type="checkbox" name="directDeposit" ${a.directDeposit ? 'checked' : ''}><span>Pays by direct deposit (no pay-online link on invoices)</span></label>
          <label class="switch"><input type="checkbox" name="active" ${a.active !== false ? 'checked' : ''}><span>Active (${fam ? 'family members' : 'bookers'} can bill this account)</span></label>
          <label class="field"><span>Notes</span><textarea name="notes">${esc(a.notes || '')}</textarea></label>
          <div id="af-err"></div></form>`,
        footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="af-save">Save</button>',
      });
      $('[data-close]', m).onclick = closeModal;
      const rh = () => { $('#af-rhint', m).textContent = $('#af-reward', m).value === 'credit' ? 'Business rides are billed at full price; this % of each completed ride goes to the booker as credit for their own rides.' : 'Taken off every trip billed to this account.'; };
      $('#af-reward', m).onchange = rh; rh();
      $('#af-save', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { const r = await api('dispatch.saveAccount', { ...formData($('#af', m)), id: a.id }); closeModal(); toast(`${r.name} saved.`); done && done(r); } catch (err) { showErr($('#af-err', m), err); }
      });
    }
    async function accountModal(aid, done) {
      let d;
      try { d = await api('dispatch.account', { id: aid }); } catch (e) { return toast(e.message, true); }
      const a = d.account;
      const today = toLocalInput(new Date()).slice(0, 10);
      const tripRow = (t) => `<tr><td class="small">${esc(fmtDate(t.pickupAt))}</td><td class="mono small">${esc(t.ref)}</td><td>${esc(t.passengerName)}</td><td class="small">${esc(t.pickup)}${t.dropoff ? ' → ' + esc(t.dropoff) : ''}</td><td class="small">${esc(t.poNumber || '')}${t.costCenter ? `<br><span class="faint">${esc(t.costCenter)}</span>` : ''}</td><td class="r num">${money(t.price.total)}</td></tr>`;
      const m = openModal({
        title: a.name, wide: true, onClose: done,
        body: `<div class="stack">
          <div class="spread"><div class="small muted">${esc(TERMS[a.terms])} · ${esc(rewardText(a))}${a.requirePo ? ' · PO required' : ''} · ${esc(a.billingEmail || 'no billing email')}${a.contact ? ' · ' + esc(a.contact) : ''}${a.taxId ? ' · Tax ID ' + esc(a.taxId) : ''}</div><button class="btn sm" type="button" id="am-edit">Edit account</button></div>
          <div class="panel stack" id="am-card"><div class="spread"><div class="stack" style="gap:2px"><b>Backup card</b><span class="small muted">${a.card ? `${esc(cardName(a.card))}${a.card.exp ? ', expires ' + esc(a.card.exp) : ''}. You can charge it for an unpaid invoice.` : 'No card on file. Send the billing contact a link to add one. It is only charged if you choose to, for an unpaid invoice.'}</span></div>
            <div class="row"><button class="btn sm" type="button" id="am-cardsend">${a.card ? 'Email link for a new card' : 'Email card link'}</button><button class="btn sm" type="button" id="am-cardcopy">Copy link</button>${a.card ? '<button class="btn sm danger" type="button" id="am-cardrm">Remove card</button>' : ''}</div></div></div>
          <div class="tiles"><div class="tile"><span class="label">Not invoiced yet</span><b class="num">${money(a.unbilledTotal)}</b></div><div class="tile"><span class="label">Invoiced, unpaid</span><b class="num">${money(a.openBalance)}</b></div><div class="tile"><span class="label">Overdue</span><b class="num ${a.overdueBalance ? 'bad' : ''}">${money(a.overdueBalance)}</b></div></div>
          <div class="panel stack"><div class="spread"><h2>Completed trips not invoiced</h2>
            ${d.unbilled.length ? `<div class="row"><label class="small muted" for="am-thru">Up to</label><input class="input" style="width:auto" type="date" id="am-thru" value="${today}"><label class="switch small"><input type="checkbox" id="am-send" checked><span>Email it</span></label><button class="btn primary sm" type="button" id="am-inv">Create invoice</button></div>` : ''}</div>
            ${d.unbilled.length ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Ref</th><th>Passenger</th><th>Route</th><th>PO / cost center</th><th class="r">Amount</th></tr></thead><tbody>${d.unbilled.map(tripRow).join('')}</tbody></table></div>` : '<p class="small faint">Nothing to invoice. Completed trips billed to this account show up here.</p>'}</div>
          <div class="panel stack"><h2>Invoices</h2>
            ${d.invoices.length ? `<div class="tablewrap"><table><thead><tr><th>Number</th><th>Issued</th><th>Due</th><th class="r">Trips</th><th class="r">Total</th><th>Status</th></tr></thead><tbody>${d.invoices.map((i) => `<tr class="click" data-inv="${i.id}"><td class="mono">${esc(i.number)}</td><td class="small">${esc(fmtDate(i.issuedAt))}</td><td class="small">${esc(fmtDate(i.dueAt))}</td><td class="r num">${i.lines.length}</td><td class="r num">${money(i.total)}</td><td>${invPill(i)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small faint">No invoices yet.</p>'}</div>
          <div class="grid2">
            <div class="panel stack"><h2>${a.kind === 'family' ? 'Family members' : 'Bookers'}</h2><p class="small muted">${a.kind === 'family' ? 'Each person books with their own login and sees only their own rides. The account holder gets the bill and sees every ride on it.' : 'People who can bill this account when they book online. Phone bookings can bill it from the booking form.'}</p>
              ${d.bookers.map((u) => `<div class="spread small"><span><b>${esc(u.name)}</b>${u.head ? ' <span class="pill paid">Account holder</span>' : ''} · <span class="mono">${esc(u.email)}</span>${u.hasLogin ? '' : ' <span class="faint">(no login yet)</span>'}${u.credit ? ` · <span class="pill paid">${money(u.credit)} credit</span>` : ''}</span>${u.head ? '' : `<button class="linkbtn small" type="button" data-rmb="${u.id}">Remove</button>`}</div>`).join('') || '<p class="small faint">No bookers yet.</p>'}
              <form class="row" id="am-addb" novalidate><input class="input grow" name="name" placeholder="Name" style="min-width:110px"><input class="input grow" name="email" type="email" placeholder="Email" style="min-width:150px"><button class="btn sm" type="submit">${a.kind === 'family' ? 'Add person' : 'Add booker'}</button></form><div id="am-err"></div></div>
            <div class="panel stack"><h2>Upcoming trips</h2>${d.upcoming.length ? d.upcoming.map((t) => `<div class="spread small"><span>${esc(fmtDT(t.pickupAt))} · ${esc(t.passengerName)}</span><span class="mono faint">${esc(t.ref)}</span></div>`).join('') : '<p class="small faint">None booked.</p>'}</div>
          </div></div>`,
      });
      const reopen = () => { m._onClose = null; closeModal(); accountModal(aid, done); };
      $('#am-edit', m).onclick = () => { m._onClose = null; closeModal(); accountForm(a, () => accountModal(aid, done)); };
      const ci = $('#am-inv', m);
      if (ci) ci.onclick = () => busy(ci, async () => {
        try { const inv = await api('dispatch.createInvoice', { accountId: aid, through: $('#am-thru', m).value, send: $('#am-send', m).checked }); toast(`${inv.number} created for ${money(inv.total)}${inv.sentTo ? `, emailed to ${inv.sentTo}` : ''}.`); m._onClose = null; closeModal(); invoiceModal(inv.id, () => accountModal(aid, done)); } catch (err) { toast(err.message, true); }
      });
      $$('[data-inv]', m).forEach((r) => { r.onclick = () => { m._onClose = null; closeModal(); invoiceModal(r.dataset.inv, () => accountModal(aid, done)); }; });
      $('#am-cardsend', m).onclick = (e) => busy(e.currentTarget, async () => { try { const r = await api('dispatch.accountCardLink', { id: aid, send: true }); toast(`Card link emailed to ${r.sentTo}.`); } catch (err) { toast(err.message, true); } });
      $('#am-cardcopy', m).onclick = (e) => busy(e.currentTarget, async () => { try { const r = await api('dispatch.accountCardLink', { id: aid }); try { await navigator.clipboard.writeText(r.url); toast('Card link copied.'); } catch (x) { prompt('Copy this link', r.url); } } catch (err) { toast(err.message, true); } });
      const crm = $('#am-cardrm', m);
      if (crm) crm.onclick = () => { if (!crm.dataset.armed) { crm.dataset.armed = '1'; crm.textContent = 'Click again to remove'; return; } busy(crm, async () => { try { await api('dispatch.removeAccountCard', { id: aid }); toast('Backup card removed.'); reopen(); } catch (err) { toast(err.message, true); } }); };
      $$('[data-rmb]', m).forEach((b) => { b.onclick = () => busy(b, async () => { try { await api('dispatch.accountBooker', { accountId: aid, remove: b.dataset.rmb }); reopen(); } catch (err) { toast(err.message, true); } }); });
      $('#am-addb', m).onsubmit = (e) => { e.preventDefault(); busy($('button', e.target), async () => {
        try { const u = await api('dispatch.accountBooker', { accountId: aid, ...formData(e.target) }); toast(`${u.name} can now book on this account${a.kind === 'family' ? ' and was emailed' : ''}.`); reopen(); } catch (err) { showErr($('#am-err', m), err); }
      }); };
    }
    // Extra charges after a completed ride: a separate invoice with a pay link.
    function extraInvoiceModal(t, done) {
      const rowHtml = () => `<div class="row" data-xrow style="gap:8px;flex-wrap:nowrap"><input class="input grow" data-xw list="xi-kinds" maxlength="120" placeholder="Extra stop or gratuity" aria-label="What the charge is for" style="min-width:0"><input class="input num" data-xa type="number" min="0.01" max="5000" step="0.01" inputmode="decimal" placeholder="$0.00" aria-label="Amount" style="width:110px"></div>`;
      const m = openModal({ title: `Extra charges / gratuity for ${t.ref}`, onClose: done, body: `<form class="stack" id="xi" novalidate>
          <p class="small muted" style="margin:0">${esc(t.passengerName || 'Passenger')} · ${esc(fmtDT(t.pickupAt))}. This makes a separate invoice for extra charges, gratuity or both. The ride's price does not change, and the saved card is not charged.</p>
          <datalist id="xi-kinds">${['Gratuity', 'Extra stop', 'Extra waiting time', 'Extra hour', 'Change of destination', 'Extra miles', 'Parking', 'Tolls', 'Cleaning', 'Car seat'].map((x) => `<option value="${x}"></option>`).join('')}</datalist>
          <div class="field"><span>What are you charging for?</span><div class="stack" id="xi-rows" style="gap:8px">${rowHtml()}</div></div>
          <div class="spread"><span class="row" style="gap:14px"><button class="linkbtn small" type="button" id="xi-add">Add another charge</button><button class="linkbtn small" type="button" id="xi-tip">Add gratuity</button></span><b class="num" id="xi-total">${money(0)}</b></div>
          <div class="grid2"><label class="field"><span>Bill to</span><input name="name" maxlength="80" value="${esc((t.account && t.account.name) || t.passengerName || '')}"></label>
            <label class="field"><span>Email</span><input name="email" type="email" value="${esc(t.passengerEmail || '')}" placeholder="name@example.com"></label></div>
          <label class="field"><span>Note to the customer <span class="faint">(optional)</span></span><input name="note" maxlength="300" placeholder="As you requested: one extra stop on the way."></label>
          <div id="xi-err"></div></form>`,
        footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="xi-send">Send invoice</button>' });
      const items = () => $$('[data-xrow]', m).map((r) => ({ what: $('[data-xw]', r).value.trim(), amount: $('[data-xa]', r).value })).filter((x) => x.what || x.amount);
      const total = () => items().reduce((s, x) => s + (Number(x.amount) || 0), 0);
      $('#xi', m).addEventListener('input', () => { $('#xi-total', m).textContent = money(total()); });
      $('#xi', m).onsubmit = (e) => { e.preventDefault(); $('#xi-send', m).click(); };
      $('#xi-add', m).onclick = () => { if ($$('[data-xrow]', m).length >= 10) return; $('#xi-rows', m).insertAdjacentHTML('beforeend', rowHtml()); const w = $$('[data-xw]', m); w[w.length - 1].focus(); };
      // Gratuity goes in the first empty row, or in a new one.
      $('#xi-tip', m).onclick = () => {
        const rows = () => $$('[data-xrow]', m);
        let r = rows().find((x) => !$('[data-xw]', x).value.trim() && !$('[data-xa]', x).value);
        if (!r) { if (rows().length >= 10) return; $('#xi-rows', m).insertAdjacentHTML('beforeend', rowHtml()); r = rows().pop(); }
        $('[data-xw]', r).value = 'Gratuity'; $('[data-xa]', r).focus();
      };
      $('[data-close]', m).onclick = closeModal;
      $('#xi-send', m).onclick = (e) => busy(e.currentTarget, async () => {
        try { const f = formData($('#xi', m)); const inv = await api('dispatch.extraInvoice', { id: t.id, items: items(), name: f.name, email: f.email, note: f.note }); toast(`${inv.number} for ${money(inv.total)} sent to ${inv.sentTo}.`); m._onClose = null; closeModal(); invoiceModal(inv.id, done); }
        catch (err) { showErr($('#xi-err', m), err); }
      });
    }
    async function invoiceModal(iid, done) {
      let d;
      try { d = await api('dispatch.invoice', { id: iid }); } catch (e) { return toast(e.message, true); }
      const i = d.invoice, a = d.account || {}, c = d.company;
      const m = openModal({
        title: `Invoice ${i.number}`, wide: true, onClose: done,
        body: `<div class="invoice" id="inv-print">
          <div class="spread" style="align-items:flex-start"><div><h2 style="margin:0">${esc(c.name)}</h2><div class="small muted">${esc(c.phone || '')}${c.email ? ' · ' + esc(c.email) : ''}</div></div>
            <div style="text-align:right"><div class="label">Invoice</div><b class="mono">${esc(i.number)}</b><div>${invPill(i)}</div></div></div>
          <div class="grid2"><div><span class="label">Bill to</span><div><b>${esc((i.billTo && i.billTo.name) || a.name || i.accountName)}</b></div>${i.billTo ? `<div class="small mono">${esc(i.billTo.email)}</div>` : ''}<div class="small">${esc(a.contact || '')}</div><div class="small">${esc(a.address || '')}</div><div class="small mono">${esc(a.billingEmail || '')}</div>${a.taxId ? `<div class="small">Tax ID / EIN: ${esc(a.taxId)}</div>` : ''}</div>
            <dl class="kv small"><dt>Issued</dt><dd>${esc(fmtDate(i.issuedAt))}</dd><dt>Terms</dt><dd>${esc(TERMS[i.terms] || '')}</dd><dt>Due</dt><dd>${esc(fmtDate(i.dueAt))}</dd>${i.sentAt ? `<dt>Emailed</dt><dd>${esc(fmtDate(i.sentAt))} to ${esc(i.sentTo)}</dd>` : ''}${i.paidAt ? `<dt>Paid</dt><dd>${esc(fmtDate(i.paidAt))}${i.paidMethod ? ' by ' + esc(i.paidMethod.toUpperCase()) : ''}</dd>` : ''}</dl></div>
          <div class="tablewrap"><table><thead><tr><th>Date</th><th>Ref</th><th>Passenger</th><th>Trip</th><th>PO</th><th>Cost center</th><th class="r">Amount</th></tr></thead><tbody>
            ${i.lines.map((l) => `<tr><td class="small">${esc(fmtDate(l.date))}</td><td class="mono small">${esc(l.ref)}</td><td>${esc(l.passenger)}</td><td class="small">${esc(l.route)} · ${esc(l.vehicle)}</td><td class="small mono">${esc(l.po)}</td><td class="small">${esc(l.costCenter)}</td><td class="r num">${money(l.amount)}</td></tr>`).join('')}
            <tr><td colspan="6" class="r"><b>Total due</b></td><td class="r num"><b>${money(i.total)}</b></td></tr></tbody></table></div>
          <p class="small faint">${i.extra ? `For extra charges or gratuity on a completed ride, separate from the fare.${i.note ? ` ${esc(i.note)}` : ''}` : "Amounts include gratuity and any discounts shown on each trip's receipt."}</p></div>
          ${i.refundDue > 0 ? `<div class="note warn" style="margin-top:12px" id="inv-refund"><b>Refund still to make: ${money(i.refundDue)}.</b> The customer paid ${money(i.paidAmount)}${i.refunded ? `, ${money(i.refunded)} is already refunded` : ''}, and the invoice is now ${money(i.total)}. Make the refund at your card company (Stripe), then record it here. LimoRelay does not move the money.
            <div class="row" style="gap:8px;margin-top:8px;flex-wrap:wrap;align-items:center"><input class="input" id="inv-rf-note" placeholder="Note, for example: Stripe refund" style="flex:1;min-width:180px"><label class="check" style="margin:0"><input type="checkbox" id="inv-rf-cust"><span>Also email the receipt to the customer</span></label><button class="btn" type="button" data-ia="refunded">I refunded ${money(i.refundDue)}: record it</button></div></div>` : ''}
          ${i.balanceDue > 0 ? `<div class="note warn" style="margin-top:12px"><b>Still to collect: ${money(i.balanceDue)}.</b> The customer paid ${money(i.paidAmount)} and the invoice is now ${money(i.total)}.</div>` : ''}
          ${i.refunded > 0 && !(i.refundDue > 0) ? `<p class="small muted" style="margin-top:10px">Refunded ${money(i.refunded)} on ${esc(fmtDate(i.refundedAt))}${i.refundNote ? ` (${esc(i.refundNote)})` : ''}. The customer paid ${money(i.paidAmount)}.</p>` : ''}
          ${i.status !== 'void' && !i.extra ? `<details class="panel" style="margin-top:14px" id="inv-amounts"><summary style="cursor:pointer;font-weight:600">Change the price of the rides on this invoice</summary>
            <p class="hint" style="margin:8px 0">Type the new total for a ride, all in. The ride and the invoice change together${i.status === 'paid' ? ', and the invoice stays paid. If the customer paid more, LimoRelay shows the refund still to make' : ''}.</p>
            ${i.lines.filter((l) => l.tripId).map((l) => `<div class="row" style="gap:8px;align-items:center;margin-bottom:6px"><span class="mono" style="min-width:90px">${esc(l.ref)}</span><span class="small muted" style="flex:1">${esc(l.passenger || '')}, now ${money(l.amount)}</span><input class="input" type="number" min="0" step="0.01" data-amt="${l.tripId}" placeholder="${Number(l.amount).toFixed(2)}" style="width:120px"></div>`).join('')}
            <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="btn" type="button" data-ia="amounts">Save new prices</button></div></details>` : ''}
          ${i.status !== 'void' ? `<div class="panel" style="margin-top:14px" id="inv-sendbox"><div class="label" style="margin-bottom:8px">Send this invoice</div>
            <div class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap"><label class="field" style="flex:1;min-width:220px;margin:0"><span>Email</span><input class="input" type="email" id="inv-to" placeholder="name@example.com" value="${esc(i.sentTo || (i.billTo && i.billTo.email) || a.billingEmail || '')}"></label><button class="btn primary" type="button" data-ia="send">${i.sentAt ? 'Resend by email' : 'Send by email'}</button></div>
            <p class="hint" style="margin:4px 0 10px">${i.sentAt ? `Last emailed ${esc(fmtDate(i.sentAt))} to ${esc(i.sentTo || '')}. ` : ''}Does the customer want it at another address? Change the email here and send. The new address is kept for this invoice.</p>
            <div class="row" style="gap:8px;align-items:flex-end;flex-wrap:wrap"><label class="field" style="flex:1;min-width:220px;margin:0"><span>Mobile</span><input class="input" type="tel" id="inv-phone" placeholder="(206) 555-0100" value="${esc(i.phone || '')}"></label><button class="btn" type="button" data-ia="text">${i.textAt ? 'Text it again' : 'Send by text'}</button></div>
            <p class="hint" style="margin:4px 0 0">${i.textAt ? `Last texted ${esc(fmtDate(i.textAt))} to ${esc(i.textTo || '')}. ` : ''}The text has the invoice number, the total and ${i.status === 'paid' ? 'that it is paid' : 'the pay link'}. Use it when the customer asks for the invoice by text.</p></div>` : ''}
          ${i.charge && i.charge.status === 'failed' && i.status === 'open' ? `<div class="note warn">Charging the card ending ${esc(i.charge.last4)} failed: ${esc(i.charge.error)}.</div>` : ''}${i.charge && i.charge.status === 'pending' ? `<div class="note">Charging the card ending ${esc(i.charge.last4)}…</div>` : ''}${i.charge && i.charge.status === 'paid' ? `<p class="small muted">Paid with the backup card ending ${esc(i.charge.last4)} (${esc(fmtDate(i.charge.at))}, ${esc(i.charge.by)}).</p>` : ''}`,
        footer: `${i.payUrl ? '<button class="btn" type="button" id="inv-copy">Copy pay link</button>' : ''}<button class="btn" type="button" id="inv-print-btn">Print or save PDF</button>
          ${i.status === 'open' && a.card && !(i.charge && i.charge.status === 'pending') ? `<button class="btn" type="button" data-ia="chargecard">Charge backup card (${esc(cardName(a.card))})</button>` : ''}
          ${i.status === 'open' ? '<button class="btn danger" type="button" data-ia="void">Void</button><select class="input" id="inv-method" style="width:auto"><option value="check">Check</option><option value="zelle">Zelle</option><option value="cash">Cash</option><option value="ach">ACH</option><option value="wire">Wire</option><option value="card">Card</option></select><button class="btn primary" type="button" data-ia="paid">Mark paid</button>' : ''}
          ${i.status === 'paid' ? '<button class="btn" type="button" data-ia="unpaid">Mark unpaid</button>' : ''}`,
      });
      const cp = $('#inv-copy', m); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(i.payUrl); toast('Pay link copied.'); } catch (e) { prompt('Copy the pay link:', i.payUrl); } };
      $('#inv-print-btn', m).onclick = () => { document.body.classList.add('printing-invoice'); window.print(); setTimeout(() => document.body.classList.remove('printing-invoice'), 500); };
      $$('[data-ia]', m).forEach((b) => { b.onclick = () => {
        if (b.dataset.ia === 'void' && !b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Click again to void'; return; }
        if (b.dataset.ia === 'chargecard' && !b.dataset.armed) { b.dataset.armed = '1'; b.textContent = `Click again to charge ${money(i.total)}`; return; }
        if (b.dataset.ia === 'refunded' && !b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Click again: the refund is done'; return; }
        // Sending an invoice a second time asks first (Dawit 2026-12-28).
        if (((b.dataset.ia === 'send' && i.sentAt) || (b.dataset.ia === 'text' && i.textAt)) && !b.dataset.armed) {
          const to = (b.dataset.ia === 'send' ? ($('#inv-to', m) || {}).value : ($('#inv-phone', m) || {}).value) || '';
          const was = b.textContent; b.dataset.armed = '1'; b.classList.add('danger'); b.textContent = 'Yes, send it again';
          let ask = $('#inv-ask', m); if (!ask) { ask = document.createElement('div'); ask.id = 'inv-ask'; ask.className = 'note warn'; ask.style.marginTop = '10px'; $('#inv-sendbox', m).appendChild(ask); }
          ask.innerHTML = `Are you sure you want to send invoice ${esc(i.number)} again${to ? ` to <b>${esc(to)}</b>` : ''}? The customer already has it. <button class="linkbtn" type="button" id="inv-ask-no">No, cancel</button>`;
          const off = () => { delete b.dataset.armed; b.classList.remove('danger'); b.textContent = was; ask.remove(); };
          $('#inv-ask-no', ask).onclick = off; b._off = setTimeout(off, 15000);
          return;
        }
        clearTimeout(b._off);
        busy(b, async () => {
          try {
            const r = await api('dispatch.invoiceAction', { id: iid, action: b.dataset.ia, method: ($('#inv-method', m) || {}).value, to: b.dataset.ia === 'send' ? ($('#inv-to', m) || {}).value : undefined, amounts: b.dataset.ia === 'amounts' ? Object.fromEntries($$('[data-amt]', m).filter((x) => x.value !== '').map((x) => [x.dataset.amt, x.value])) : undefined, note: b.dataset.ia === 'refunded' ? ($('#inv-rf-note', m) || {}).value : undefined, toCustomer: b.dataset.ia === 'refunded' ? !!($('#inv-rf-cust', m) || {}).checked : undefined, phone: b.dataset.ia === 'text' ? ($('#inv-phone', m) || {}).value : undefined });
            toast({ paid: `${r.number} marked paid.`, unpaid: `${r.number} is open again.`, void: `${r.number} voided. Its trips can go on a new invoice.`, send: `Invoice ${r.number} sent to ${r.sentTo}.`, text: `Invoice ${r.number} texted to ${r.textTo}.`, amounts: `Prices saved. Invoice ${r.number} is now ${money(r.total)}${r.refundDue > 0 ? `. Refund still to make: ${money(r.refundDue)}` : ''}.`, refunded: `Refund recorded on ${r.number}. The receipt is emailed to the office.`, chargecard: r.status === 'paid' ? `${r.number} paid with the backup card.` : r.charge && r.charge.status === 'failed' ? `The card was declined: ${r.charge.error}.` : 'Charging the card. The invoice shows paid when it goes through.' }[b.dataset.ia], r.charge && r.charge.status === 'failed' && b.dataset.ia === 'chargecard');
            m._onClose = null; closeModal(); invoiceModal(iid, done);
          } catch (err) { toast(err.message, true); }
        });
      }; });
    }
    // Every invoice in one place: sent, paid and not paid (Dawit 2026-12-28).
    let invFilter = 'all', invQuery = '';
    async function invoiceList(host, redraw) {
      let list;
      try { list = await api('dispatch.invoices'); } catch (e) { return showErr(host, e); }
      const live = list.filter((i) => i.status !== 'void');
      const sets = { all: live, unpaid: live.filter((i) => i.status === 'open'), paid: live.filter((i) => i.status === 'paid'), overdue: live.filter((i) => i.status === 'open' && i.overdue), void: list.filter((i) => i.status === 'void') };
      const sum = (a) => a.reduce((s2, i) => s2 + i.total, 0);
      const names = { all: 'All', unpaid: 'Not paid', paid: 'Paid', overdue: 'Overdue', void: 'Void' };
      if (!sets[invFilter]) invFilter = 'all';
      const q = invQuery.trim().toLowerCase();
      const rows = sets[invFilter].filter((i) => !q || [i.number, i.accountName, i.sentTo, (i.billTo && i.billTo.email) || '', ...i.lines.map((l) => `${l.ref} ${l.passenger || ''}`)].join(' ').toLowerCase().includes(q))
        .sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
      host.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Invoices</h1><p class="muted">Every invoice you made, in one list: sent, paid and not paid. Click an invoice to open it, send it again, mark it paid or print it.</p></div></div>
        <div class="tiles" style="margin-bottom:14px"><div class="tile"><span class="label">Not paid (${sets.unpaid.length})</span><b class="num">${money(sum(sets.unpaid))}</b></div><div class="tile"><span class="label">Overdue (${sets.overdue.length})</span><b class="num ${sets.overdue.length ? 'bad' : ''}">${money(sum(sets.overdue))}</b></div><div class="tile"><span class="label">Paid, all time (${sets.paid.length})</span><b class="num">${money(sum(sets.paid))}</b></div></div>
        <div class="spread" style="margin-bottom:10px;gap:10px;flex-wrap:wrap"><div class="subtabs" style="margin:0">${Object.keys(names).map((k) => `<button type="button" data-invf="${k}" aria-pressed="${k === invFilter}">${names[k]} ${sets[k].length}</button>`).join('')}</div>
          <input id="inv-q" type="search" placeholder="Search name, invoice or ride number" value="${esc(invQuery)}" style="max-width:300px"></div>
        <div class="tablewrap"><table><thead><tr><th>Number</th><th>Bill to</th><th>Issued</th><th>Sent</th><th>Due</th><th>Paid</th><th class="r">Rides</th><th class="r">Total</th><th>Status</th><th></th></tr></thead><tbody>
        ${rows.map((i) => `<tr class="click" data-inv="${i.id}"><td class="mono">${esc(i.number)}</td><td>${esc(i.accountName)}</td><td class="small">${esc(fmtDate(i.issuedAt))}</td><td class="small">${i.sentAt ? `${esc(fmtDate(i.sentAt))}<br><span class="faint">${esc(i.sentTo || '')}</span>` : '<span class="faint">Not sent</span>'}</td><td class="small">${esc(fmtDate(i.dueAt))}</td><td class="small">${i.paidAt ? `${esc(fmtDate(i.paidAt))}${i.paidBy ? `<br><span class="faint">${esc(i.paidBy)}</span>` : ''}` : ''}</td><td class="r num">${i.lines.length}</td><td class="r num">${money(i.total)}</td><td>${invPill(i)}${i.refundDue > 0 ? `<br><span class="small bad">Refund due ${money(i.refundDue)}</span>` : ''}</td><td>${i.status === 'open' ? `<button class="btn sm" type="button" data-resend="${i.id}">${i.sentAt || i.textAt ? 'Resend' : 'Send'}</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="10" class="faint">${list.length ? 'No invoices in this list.' : 'No invoices yet. Tick rides on the Trips page and press Make one invoice, or open a company account.'}</td></tr>`}
        </tbody></table></div>${rows.length ? `<p class="small faint" style="margin-top:8px">${rows.length} invoice${rows.length === 1 ? '' : 's'}, ${money(sum(rows))} in this list.</p>` : ''}`;
      $$('[data-inv]', host).forEach((r) => { r.onclick = () => invoiceModal(r.dataset.inv, redraw); });
      $$('[data-resend]', host).forEach((b) => { b.onclick = async (e) => { e.stopPropagation(); await invoiceModal(b.dataset.resend, redraw); const box = $('#inv-sendbox'); if (box) { box.scrollIntoView({ block: 'center' }); const t = $('#inv-to', box); if (t) t.focus(); } }; });
      $$('[data-invf]', host).forEach((b) => { b.onclick = () => { invFilter = b.dataset.invf; invoiceList(host, redraw); }; });
      const qi = $('#inv-q', host);
      qi.oninput = () => { invQuery = qi.value; clearTimeout(qi._t); qi._t = setTimeout(async () => { await invoiceList(host, redraw); const n = $('#inv-q', host); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 350); };
    }
    const drawInvoices = (v) => invoiceList(v, () => drawInvoices(v));
    // Travel agents who book for their clients, and the commission they earn.
    async function agentList(v, redraw) {
      let d;
      try { d = await api('dispatch.agents'); } catch (e) { return showErr(v, e); }
      const owed = d.agents.reduce((s2, a) => s2 + a.owed, 0);
      const lastMonth = (() => { const x = new Date(); x.setDate(1); x.setMonth(x.getMonth() - 1); return x.toISOString().slice(0, 7); })();
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Travel agents</h1><p class="muted">Agents, assistants and concierges who book rides for their clients. They sign up from your booking page and earn commission on completed rides (ride price before gratuity and tax).</p></div>
          <a class="btn" href="#agent.${esc(session.company.slug)}">Agent sign-up page</a></div>
        <div class="tiles three" style="margin-bottom:16px">
          <div class="tile"><span class="label">Agents</span><b class="num">${d.agents.length}</b></div>
          <div class="tile"><span class="label">Commission owed</span><b class="num">${money(owed)}</b></div>
          <div class="tile"><span class="label">Default commission</span><b class="num">${d.cfg.on ? d.cfg.commissionPct + '%' : 'Off'}</b>${isAdmin ? '<button class="linkbtn small" type="button" id="ag-cfg">Change</button>' : ''}</div>
        </div>
        <div class="tablewrap"><table id="ag-table"><thead><tr><th>Agent</th><th>Agency</th><th>Contact</th><th class="r">Commission</th><th class="r">Rides</th><th class="r">Upcoming</th><th class="r">Clients</th><th class="r">Ride sales</th><th class="r">Owed</th><th class="r">Paid</th></tr></thead><tbody>
        ${d.agents.map((a) => `<tr class="click" data-ag="${a.id}"><td><b>${esc(a.name)}</b></td><td>${esc(a.agency)}</td><td class="small"><span class="mono">${esc(a.email)}</span><br>${esc(a.phone || '')}</td><td class="r num">${a.commissionOn ? `${a.pct}%${a.customPct ? '*' : ''}` : 'Off'}</td><td class="r num">${a.trips}</td><td class="r num">${a.upcoming}</td><td class="r num">${a.clients}</td><td class="r num">${money(a.sales)}</td><td class="r num">${a.owed ? `<b>${money(a.owed)}</b>` : money(0)}</td><td class="r num">${money(a.paid)}</td></tr>`).join('') || '<tr><td colspan="10" class="faint">No travel agents yet. Share your agent sign-up page with local hotels and travel agencies.</td></tr>'}
        </tbody></table></div><p class="small faint" style="margin-top:8px">* Own rate for this agent.</p>`;
      const cfgBtn = $('#ag-cfg', v);
      if (cfgBtn) cfgBtn.onclick = () => {
        const m = openModal({ title: 'Default agent commission', body: `<form id="agc" class="stack" novalidate><label class="field"><span>Commission on completed rides (%)</span><input name="commissionPct" type="number" min="0" max="30" step="0.5" value="${d.cfg.commissionPct}"></label><label class="switch"><input type="checkbox" name="on" ${d.cfg.on ? 'checked' : ''}><span>Pay commission to travel agents</span></label><p class="small faint">Applies to new bookings. Each ride keeps the rate it was booked at.</p><div id="agc-err"></div></form>`,
          footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="agc-save">Save</button>' });
        $('[data-close]', m).onclick = closeModal;
        $('#agc-save', m).onclick = (e) => busy(e.currentTarget, async () => { try { await api('dispatch.saveAgentCfg', formData($('#agc', m))); closeModal(); toast('Commission saved.'); redraw(); } catch (err) { showErr($('#agc-err', m), err); } });
      };
      $$('tr[data-ag]', v).forEach((r) => { r.onclick = () => {
        const a = d.agents.find((x) => x.id === r.dataset.ag);
        const m = openModal({
          title: `${a.name}, ${a.agency}`,
          body: `<form id="agf" class="stack" novalidate>
            <p class="muted small">Agent since ${esc(fmtDate(a.since))}. ${a.trips} ride${a.trips === 1 ? '' : 's'} for ${a.clients} client${a.clients === 1 ? '' : 's'}, ${money(a.sales)} in ride sales.</p>
            <div class="grid2"><label class="field"><span>Agency</span><input name="agency" value="${esc(a.agency)}" ${isAdmin ? '' : 'disabled'}></label>
              <label class="field"><span>Commission (%)</span><input name="commissionPct" type="number" min="0" max="30" step="0.5" value="${a.customPct ? a.pct : ''}" placeholder="${d.cfg.commissionPct} (default)" ${isAdmin ? '' : 'disabled'}><span class="hint">Leave blank for your default.</span></label></div>
            <label class="switch"><input type="checkbox" name="commissionOn" ${a.commissionOn ? 'checked' : ''} ${isAdmin ? '' : 'disabled'}><span>Earns commission</span></label>
            ${a.owed && isAdmin ? `<div class="note">Owed: <b>${money(a.owed)}</b>. <button class="btn sm" type="button" id="agf-pay">Mark paid through ${esc(new Date(lastMonth + '-15T12:00:00').toLocaleDateString([], { month: 'long' }))}</button> <button class="btn sm" type="button" id="agf-payall">Mark all paid</button></div>` : ''}
            <div id="agf-err"></div></form>`,
          footer: `<button class="btn" type="button" data-close>Close</button>${isAdmin ? '<button class="btn primary" type="button" id="agf-save">Save</button>' : ''}`,
        });
        $('[data-close]', m).onclick = closeModal;
        const pay = async (through, b) => busy(b, async () => { try { const x = await api('dispatch.payCommission', { id: a.id, through }); closeModal(); toast(`${money(x.amount)} commission marked paid for ${x.trips} ride${x.trips === 1 ? '' : 's'}.`); redraw(); } catch (err) { showErr($('#agf-err', m), err); } });
        const p1 = $('#agf-pay', m); if (p1) p1.onclick = (e) => pay(lastMonth, e.currentTarget);
        const p2 = $('#agf-payall', m); if (p2) p2.onclick = (e) => pay(new Date().toISOString().slice(0, 7), e.currentTarget);
        const sv = $('#agf-save', m); if (sv) sv.onclick = (e) => busy(e.currentTarget, async () => { const f = formData($('#agf', m)); try { await api('dispatch.saveAgent', { id: a.id, ...f }); closeModal(); toast('Agent saved.'); redraw(); } catch (err) { showErr($('#agf-err', m), err); } });
      }; });
    }
    let custF = { q: '', show: '', fieldId: '', fieldValue: '', list: '' };
    // Custom customer fields: the office names its own (Hotel, Assistant, Wedding date).
    function fieldsModal(cur, done) {
      let rows = cur.map((f) => ({ ...f, options: (f.options || []).join(', ') }));
      const TY = { text: 'Text', number: 'Number', date: 'Date', choice: 'Choice (pick one)' };
      const m = openModal({ title: 'Custom fields', wide: true, body: `<div class="stack"><p class="small muted">Extra details you keep on each customer, for example Hotel, Assistant's name or Wedding date. They show in the customer window and you can filter and save lists by them. Up to 12.</p><div id="fl-rows" class="stack"></div><div><button class="btn sm" type="button" id="fl-add">Add a field</button></div><div id="fl-err"></div></div>`,
        footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="fl-save">Save</button>' });
      const read = () => { rows = $$('[data-fr]', m).map((r, i) => ({ id: rows[i].id, label: $('[data-k=label]', r).value, type: $('[data-k=type]', r).value, options: $('[data-k=options]', r).value })); };
      const draw = () => {
        $('#fl-rows', m).innerHTML = rows.map((f, i) => `<div class="row" data-fr="${i}" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
          <label class="field" style="flex:1;min-width:160px"><span>Name</span><input data-k="label" maxlength="40" value="${esc(f.label || '')}"></label>
          <label class="field" style="width:170px"><span>Type</span><select data-k="type">${Object.entries(TY).map(([k, l]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="field" style="flex:1;min-width:180px" ${f.type === 'choice' ? '' : 'hidden'}><span>Choices, separated by commas</span><input data-k="options" value="${esc(f.options || '')}" placeholder="Bride, Groom, Planner"></label>
          <button class="btn sm danger" type="button" data-rm="${i}">Remove</button></div>`).join('') || '<p class="small faint">No custom fields yet.</p>';
        $$('[data-k=type]', m).forEach((sel) => { sel.onchange = () => { read(); draw(); }; });
        $$('[data-rm]', m).forEach((b) => { b.onclick = () => { read(); rows.splice(Number(b.dataset.rm), 1); draw(); }; });
      };
      draw();
      $('[data-close]', m).onclick = closeModal;
      $('#fl-add', m).onclick = () => { read(); if (rows.length >= 12) return toast('Up to 12 custom fields.', true); rows.push({ label: '', type: 'text', options: '' }); draw(); const ins = $$('[data-k=label]', m); ins[ins.length - 1].focus(); };
      $('#fl-save', m).onclick = (e) => busy(e.currentTarget, async () => { read(); try { await api('dispatch.saveCustomFields', { fields: rows }); closeModal(); toast('Custom fields saved.'); done && done(); } catch (err) { showErr($('#fl-err', m), err); } });
    }
    async function customerList(v, redraw) {
      let list, accounts, cfx;
      try { [list, accounts, cfx] = await Promise.all([api('dispatch.customers'), api('dispatch.accounts'), api('dispatch.customFields')]); } catch (e) { return showErr(v, e); }
      const fields = cfx.fields, lists = cfx.lists;
      const fieldOf = (fid) => fields.find((f) => f.id === fid);
      if (custF.fieldId && !fieldOf(custF.fieldId)) { custF.fieldId = ''; custF.fieldValue = ''; }
      const fieldOk = (c, fid, want) => { const f = fieldOf(fid); if (!f) return true; const val = String((c.fields || {})[f.id] || '').toLowerCase(); want = String(want || '').toLowerCase(); return want ? (f.type === 'choice' ? val === want : val.includes(want)) : !!val; };
      const fieldText = (f, val) => f.type === 'date' && val ? fmtDate(val + 'T12:00:00') : val;
      list.sort((a, b) => (b.lastTrip || '').localeCompare(a.lastTrip || ''));
      const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
      const isDue = (c) => c.followUpOn && c.followUpOn <= today;
      const allTags = [...new Set(list.flatMap((c) => c.tags || []))].sort();
      const dayOf = (x) => new Date(x + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' });
      const showOk = (c, show) => !show || (show === 'due' ? isDue(c) : show === 'lapsed' ? c.lapsed : (c.tags || []).includes(show.slice(4)));
      const matches = (c, F) => { const q = String(F.q || '').toLowerCase(); return showOk(c, F.show) && (!q || [c.name, c.email, c.phone, c.account, (c.tags || []).join(' ')].join(' ').toLowerCase().includes(q)) && (!F.fieldId || fieldOk(c, F.fieldId, F.fieldValue)); };
      const shown = list.filter((c) => matches(c, custF));
      const activeList = custF.list && lists.find((l) => l.id === custF.list);
      if (custF.list && !activeList) custF.list = '';
      const chip = (key, label, n) => `<button type="button" data-show="${esc(key)}" aria-pressed="${!custF.list && custF.show === key}">${esc(label)}${n != null ? ` (${n})` : ''}</button>`;
      const filtered = !!(custF.show || custF.q || custF.fieldId);
      const groupable = isAdmin && (activeList || custF.show === 'lapsed' || custF.show.startsWith('tag:'));
      const fsel = fieldOf(custF.fieldId);
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Customers</h1><p class="muted">People who booked online, plus passengers added by phone with an email. Open one to see their trips, add notes and tags, or set a follow-up.</p></div>
          <div class="row">${isAdmin ? '<button class="btn" type="button" id="cu-fields">Custom fields</button>' : ''}<button class="btn" type="button" id="cu-sendall">Email login to customers without one</button><a class="btn" href="#book.${esc(session.company.slug)}">Open your booking page</a></div></div>
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px"><input class="input" id="cu-q" placeholder="Search name, email, phone or tag" value="${esc(custF.q)}" style="flex:1;min-width:200px">
          ${fields.length ? `<select class="input" id="cu-ff" style="width:auto" aria-label="Filter by field"><option value="">Any field</option>${fields.map((f) => `<option value="${f.id}" ${custF.fieldId === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>
          ${fsel ? (fsel.type === 'choice' ? `<select class="input" id="cu-fv" style="width:auto"><option value="">Has any value</option>${fsel.options.map((o) => `<option ${custF.fieldValue === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` : `<input class="input" id="cu-fv" style="width:180px" placeholder="Contains (blank: any value)" value="${esc(custF.fieldValue)}">`) : ''}` : ''}</div>
        <div class="subtabs" style="margin-bottom:12px">${chip('', 'All', list.length)}${chip('due', 'Follow up today', list.filter(isDue).length)}${chip('lapsed', 'Not booked in 90 days', list.filter((c) => c.lapsed).length)}${allTags.map((t) => chip('tag:' + t, t, list.filter((c) => (c.tags || []).includes(t)).length)).join('')}
          ${lists.map((l) => `<button type="button" data-list="${l.id}" aria-pressed="${custF.list === l.id}" title="Saved list">★ ${esc(l.name)} (${list.filter((c) => matches(c, l)).length})</button>`).join('')}</div>
        ${activeList || filtered ? `<div class="note spread" style="margin-bottom:12px"><span class="small">${activeList ? `Saved list <b>${esc(activeList.name)}</b>: ${shown.length} customer${shown.length === 1 ? '' : 's'}. It updates by itself as customers change.` : custF.show === 'lapsed' ? 'Win them back: send these customers an email with a reason to book again.' : custF.show.startsWith('tag:') ? `Send an email to every customer tagged ${esc(custF.show.slice(4))}.` : `${shown.length} customer${shown.length === 1 ? '' : 's'} match. Save this filter as a list to use it again or email it from Marketing.`}</span>
          <div class="row">${activeList ? '<button class="btn sm" type="button" id="cu-dellist">Delete list</button>' : '<button class="btn sm" type="button" id="cu-savelist">Save as a list</button>'}${groupable ? '<button class="btn sm primary" type="button" id="cu-mail">Email these customers</button>' : ''}</div></div>` : ''}
        <div class="tablewrap"><table><thead><tr><th>Name</th><th>Tags</th>${fields.length ? '<th>Details</th>' : ''}<th>Company account</th><th>Email</th><th>Phone</th><th>Follow up</th><th class="r">Trips</th><th class="r">Spent</th><th>Last trip</th><th></th></tr></thead><tbody>
        ${shown.map((c) => `<tr class="click" data-id="${c.id}"><td><b>${esc(c.name)}</b>${c.discountPct ? `<br><span class="small faint">${c.discountPct}% discount</span>` : ''}</td><td>${(c.tags || []).map((t) => `<span class="pill off">${esc(t)}</span>`).join(' ')}</td>${fields.length ? `<td class="small">${fields.filter((f) => (c.fields || {})[f.id]).map((f) => `<span class="faint">${esc(f.label)}:</span> ${esc(fieldText(f, c.fields[f.id]))}`).join('<br>')}</td>` : ''}<td class="small">${esc(c.account)}</td><td class="mono small">${esc(c.email)}</td><td class="mono small">${esc(c.phone)}</td>
          <td class="small">${c.followUpOn ? `<b class="${isDue(c) ? 'bad' : ''}">${esc(dayOf(c.followUpOn))}</b>${c.followUpNote ? `<br><span class="muted">${esc(c.followUpNote)}</span>` : ''}` : ''}</td><td class="r num">${c.trips}</td><td class="r num">${money(c.spend)}</td><td class="small">${c.lastTrip ? esc(fmtDate(c.lastTrip)) : '—'}</td><td><button class="btn sm" type="button" data-delcust="${c.id}">Delete</button></td></tr>`).join('') || `<tr><td colspan="10" class="faint">${list.length ? 'No customer matches.' : 'No customers yet.'}</td></tr>`}
        </tbody></table></div>`;
      const qi = $('#cu-q', v);
      qi.oninput = () => { custF.q = qi.value; const pos = qi.selectionStart; customerList(v, redraw).then(() => { const n = $('#cu-q', v); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }); };
      $$('[data-show]', v).forEach((b) => { b.onclick = () => { custF = { ...custF, show: b.dataset.show, list: '' }; customerList(v, redraw); }; });
      $$('[data-list]', v).forEach((b) => { b.onclick = () => { const l = lists.find((x) => x.id === b.dataset.list); custF = { q: l.q || '', show: l.show || '', fieldId: l.fieldId || '', fieldValue: l.fieldValue || '', list: l.id }; customerList(v, redraw); }; });
      const ff = $('#cu-ff', v); if (ff) ff.onchange = () => { custF = { ...custF, fieldId: ff.value, fieldValue: '', list: '' }; customerList(v, redraw); };
      const fv = $('#cu-fv', v);
      if (fv) { if (fv.tagName === 'SELECT') fv.onchange = () => { custF = { ...custF, fieldValue: fv.value, list: '' }; customerList(v, redraw); };
        else fv.onchange = () => { custF = { ...custF, fieldValue: fv.value, list: '' }; customerList(v, redraw); }; }
      const cm = $('#cu-mail', v); if (cm) cm.onclick = () => { pendingMk = { audience: activeList ? 'list:' + activeList.id : custF.show, listName: activeList ? activeList.name : '' }; go2('marketing'); };
      const svl = $('#cu-savelist', v);
      if (svl) svl.onclick = () => {
        const m = openModal({ title: 'Save as a list', body: `<form id="sl-f" class="stack" novalidate><label class="field"><span>List name</span><input name="name" maxlength="40" placeholder="VIP wedding clients" autofocus></label><p class="small muted">The list keeps these filters, so new customers who match join it by themselves. Admins can email it from Marketing.</p><div id="sl-err"></div></form>`,
          footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="sl-save">Save list</button>' });
        $('[data-close]', m).onclick = closeModal;
        const save = (e) => busy($('#sl-save', m), async () => { try { const l = await api('dispatch.saveList', { name: $('[name=name]', m).value, show: custF.show, q: custF.q, fieldId: custF.fieldId, fieldValue: custF.fieldValue }); custF.list = l.id; closeModal(); toast(`List "${l.name}" saved.`); customerList(v, redraw); } catch (err) { showErr($('#sl-err', m), err); } });
        $('#sl-save', m).onclick = save; $('#sl-f', m).onsubmit = (e) => { e.preventDefault(); save(); };
      };
      const dll = $('#cu-dellist', v);
      if (dll) dll.onclick = () => busy(dll, async () => { if (!confirm(`Delete the list "${activeList.name}"? The customers stay.`)) return; try { await api('dispatch.deleteList', { id: activeList.id }); custF = { q: '', show: '', fieldId: '', fieldValue: '', list: '' }; toast('List deleted.'); customerList(v, redraw); } catch (err) { toast(err.message, true); } });
      const cfb = $('#cu-fields', v); if (cfb) cfb.onclick = () => fieldsModal(fields, () => customerList(v, redraw));
      // Without email switched on, show the links so the office can send them.
      const custLoginDone = (r) => {
        if (!r.sent.length) return toast('Everyone with an email already has a login.');
        if (!r.links.length) return toast(r.sent.length === 1 ? `Login email sent to ${r.sent[0]}.` : `Login emails sent to ${r.sent.length} customers.`);
        const m = openModal({ title: 'Login links', body: `<div class="stack"><div class="note warn">Email isn't switched on yet, so nothing was emailed. Send these links yourself. Each works for 7 days and lets the customer choose a password.</div>
          ${r.links.map((l, i) => `<label class="field"><span>${esc(l.email)}</span><div class="row"><input class="input grow mono small" readonly id="cl-${i}" value="${esc(l.link)}"><button class="btn sm" type="button" data-copycl="${i}">Copy</button></div></label>`).join('')}</div>`, footer: '<button class="btn primary" type="button" data-close>Done</button>' });
        $('[data-close]', m).onclick = closeModal;
        $$('[data-copycl]', m).forEach((b) => { b.onclick = async () => { const inp = $('#cl-' + b.dataset.copycl, m); try { await navigator.clipboard.writeText(inp.value); toast('Link copied.'); } catch (e) { inp.select(); toast('Press Ctrl+C or ⌘C to copy.'); } }; });
      };
      const sa = $('#cu-sendall', v), need = list.filter((c) => !c.hasLogin && c.email).length;
      sa.hidden = !need;
      sa.onclick = () => busy(sa, async () => {
        if (!confirm(`Email a set-your-password link to ${need} customer${need === 1 ? '' : 's'} who don't have a login yet?`)) return;
        try { custLoginDone(await api('dispatch.sendCustomerLogin', { all: true })); } catch (err) { toast(err.message, true); }
      });
      // Delete a customer account, after asking twice. Their trips stay.
      const delCust = async (c) => {
        if (!confirm(`Delete ${c.name}'s customer account? Their login and saved card are removed. Their trips stay in your records.`)) return false;
        if (!confirm('Are you sure? This can\'t be undone.')) return false;
        try { await api('dispatch.deleteCustomer', { id: c.id }); toast(`${c.name}'s account deleted.`); redraw(); return true; } catch (err) { toast(err.message, true); return false; }
      };
      $$('[data-delcust]', v).forEach((b) => { b.onclick = (e) => { e.stopPropagation(); delCust(list.find((x) => x.id === b.dataset.delcust)); }; });
      $$('tr[data-id]', v).forEach((r) => { r.onclick = () => {
        const c = list.find((x) => x.id === r.dataset.id);
        const m = openModal({
          title: c.name, wide: true,
          body: `<form id="cf" class="stack" novalidate>
            <div class="grid2"><label class="field"><span>Tags</span><input id="cf-tags" name="tags" value="${esc((c.tags || []).join(', '))}" placeholder="VIP, Wedding, Corporate"><span class="hint">Separate with commas.${allTags.length ? ` Add: ${allTags.map((t) => `<button class="linkbtn" type="button" data-addtag="${esc(t)}">${esc(t)}</button>`).join(' · ')}` : ''}</span></label>
              <div class="grid2" style="gap:10px"><label class="field"><span>Phone</span><input id="cf-phone" name="phone" value="${esc(c.phone)}"></label>
              <label class="field"><span>Birthday</span><input id="cf-bday" name="birthday" type="date" value="${c.birthday ? '2000-' + esc(c.birthday) : ''}"><span class="hint">Year does not matter.</span></label></div></div>
            <div class="grid2"><label class="field"><span>Follow up on</span><input id="cf-fu" name="followUpOn" type="date" value="${esc(c.followUpOn || '')}"></label>
              <label class="field"><span>What to do then</span><input id="cf-fun" name="followUpNote" maxlength="200" value="${esc(c.followUpNote || '')}" placeholder="Ask about their New Year's party"></label></div>
            <div class="grid2"><label class="field"><span>Books for company account</span><select id="cf-acct" name="accountId"><option value="">None</option>${accounts.map((a) => `<option value="${a.id}" ${c.accountId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
              <label class="field"><span>Account discount (%)</span><input id="cf-disc" name="discountPct" type="number" min="0" max="50" step="0.5" value="${c.discountPct}"><span class="hint">Taken off every new booking for this customer.</span></label></div>
            ${fields.length ? `<div class="grid2">${fields.map((f) => { const val = (c.fields || {})[f.id] || ''; return `<label class="field"><span>${esc(f.label)}</span>${f.type === 'choice' ? `<select data-cf="${f.id}"><option value="">—</option>${f.options.map((o) => `<option ${val === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` : `<input data-cf="${f.id}" type="${f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}" value="${esc(val)}" maxlength="200">`}</label>`; }).join('')}</div>` : ''}
            <label class="field"><span>Notes for drivers and office</span><textarea id="cf-notes" name="notes" rows="2">${esc(c.notes)}</textarea></label>
            <div class="panel stack" id="cf-credit" style="gap:6px;padding:10px 12px"><div class="spread"><span><b>Ride credit:</b> <span class="num" id="cf-crbal">${money(c.credit || 0)}</span>${c.rewardRides ? ` · <span class="small muted">${c.rewardRides} reward ride${c.rewardRides === 1 ? '' : 's'}</span>` : ''}${c.referredBy ? ` · <span class="small muted">Invited by ${esc(c.referredBy)}</span>` : ''}${c.referrals ? ` · <span class="small muted">Invited ${c.referrals}</span>` : ''}</span>
              ${isAdmin ? '<button class="linkbtn small" type="button" id="cf-cradd">Add or take away credit</button>' : ''}</div>
              <div class="row" id="cf-crform" hidden style="gap:6px"><input class="input" id="cf-cramt" type="number" step="1" placeholder="Amount, e.g. 20 or -20" style="width:180px"><input class="input" id="cf-crnote" maxlength="100" placeholder="Reason (the customer sees it)" style="flex:1;min-width:160px"><button class="btn sm" type="button" id="cf-crgo">Save credit</button></div></div>
            <div id="cf-err"></div></form>
            <section class="stack" style="margin-top:18px;gap:8px"><h3 style="margin:0">History</h3>
              <div class="row" style="gap:8px;align-items:flex-start;flex-wrap:wrap"><select class="input" id="cn-kind" style="width:auto">${[['call', 'Call'], ['note', 'Note'], ['email', 'Email'], ['text', 'Text'], ['meeting', 'Meeting']].map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
                <textarea class="input" id="cn-text" rows="2" placeholder="e.g. Called about the wedding in June, wants 2 SUVs" style="flex:1;min-width:220px"></textarea><button class="btn" type="button" id="cn-add">Add</button></div>
              <ul class="stack" id="cf-hist" style="list-style:none;margin:0;padding:0;gap:0"><li class="faint small">Loading…</li></ul></section>`,
          footer: `<button class="btn danger" type="button" id="cf-del">Delete</button>${c.email ? `<button class="btn" type="button" id="cf-login">${c.hasLogin ? 'Resend login email' : 'Send login email'}</button>` : ''}${c.followUpOn ? '<button class="btn" type="button" id="cf-done">Follow-up done</button>' : ''}<span class="grow"></span><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="cf-save">Save</button>`,
        });
        $('[data-close]', m).onclick = closeModal;
        $$('[data-addtag]', m).forEach((b) => { b.onclick = () => { const inp = $('#cf-tags', m); const cur = inp.value.split(',').map((x) => x.trim()).filter(Boolean); if (!cur.some((x) => x.toLowerCase() === b.dataset.addtag.toLowerCase())) cur.push(b.dataset.addtag); inp.value = cur.join(', '); }; });
        const KL = { note: 'Note', call: 'Call', email: 'Email', text: 'Text', meeting: 'Meeting' };
        const ST = (st) => C.STATUS_LABELS[st] || st.replace(/_/g, ' ');
        let notes = [], hist = { trips: [], messages: [] };
        const drawHist = () => {
          const items = [
            ...notes.map((n) => ({ at: n.at, html: `<span class="pill s-confirmed">${KL[n.kind] || 'Note'}</span> <span class="muted">${esc(n.by || '')}</span> <button class="linkbtn small" type="button" data-rmnote="${n.id}">Remove</button><div style="white-space:pre-wrap">${esc(n.text)}</div>` })),
            ...hist.trips.map((t) => ({ at: t.at, html: `<span class="pill ${t.status === 'cancelled' ? 'off' : 's-on_board'}">Trip</span> <button class="linkbtn" type="button" data-htrip="${t.id}">${esc(t.ref)}</button> · ${esc(ST(t.status))} · ${money(t.total)}<div class="muted">${esc(t.pickup)} to ${esc(t.dropoff || '')}</div>` })),
            ...hist.messages.map((x) => ({ at: x.at, html: `<span class="pill off">${x.channel === 'sms' ? 'Text' : x.channel === 'call' ? 'Call' : 'Email'}</span> <span class="muted">${esc(x.ref || '')}</span><div class="muted">${esc(x.subject || x.text).slice(0, 160)}</div>` })),
          ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
          $('#cf-hist', m).innerHTML = items.length ? items.slice(0, 120).map((x) => `<li class="small stack" style="gap:2px;padding:8px 0;border-top:1px solid var(--line)"><span class="faint">${esc(fmtDT(x.at))}</span><div>${x.html}</div></li>`).join('') : '<li class="faint small">No trips, notes or messages yet.</li>';
          $$('[data-rmnote]', m).forEach((b) => { b.onclick = async () => { if (!confirm('Remove this note?')) return; try { notes = await api('dispatch.customerNote', { id: c.id, noteId: b.dataset.rmnote, remove: true }); drawHist(); } catch (err) { toast(err.message, true); } }; });
          $$('[data-htrip]', m).forEach((b) => { b.onclick = () => { closeModal(); tripModal(b.dataset.htrip); }; });
        };
        api('dispatch.customerHistory', { id: c.id }).then((h) => { notes = h.notes; hist = h; drawHist(); }).catch((err) => { $('#cf-hist', m).innerHTML = `<li class="small err">${esc(err.message)}</li>`; });
        $('#cn-add', m).onclick = (e) => busy(e.currentTarget, async () => { try { notes = await api('dispatch.customerNote', { id: c.id, kind: $('#cn-kind', m).value, text: $('#cn-text', m).value }); $('#cn-text', m).value = ''; drawHist(); toast('Added.'); } catch (err) { toast(err.message, true); } });
        const dn = $('#cf-done', m); if (dn) dn.onclick = (e) => busy(e.currentTarget, async () => { try { await api('dispatch.followUpDone', { id: c.id }); closeModal(); toast('Follow-up done.'); redraw(); } catch (err) { showErr($('#cf-err', m), err); } });
        $('#cf-del', m).onclick = async () => { if (await delCust(c)) closeModal(); };
        const cra = $('#cf-cradd', m); if (cra) cra.onclick = () => { $('#cf-crform', m).hidden = false; $('#cf-cramt', m).focus(); };
        const crg = $('#cf-crgo', m); if (crg) crg.onclick = () => busy(crg, async () => { try { const r = await api('dispatch.adjustCredit', { id: c.id, amount: $('#cf-cramt', m).value, note: $('#cf-crnote', m).value }); c.credit = r.credit; $('#cf-crbal', m).textContent = money(r.credit); $('#cf-crform', m).hidden = true; $('#cf-cramt', m).value = ''; $('#cf-crnote', m).value = ''; toast('Credit saved.'); } catch (err) { showErr($('#cf-err', m), err); } });
        const cl = $('#cf-login', m);
        if (cl) cl.onclick = () => busy(cl, async () => { try { custLoginDone(await api('dispatch.sendCustomerLogin', { id: c.id })); } catch (err) { showErr($('#cf-err', m), err); } });
        $('#cf-save', m).onclick = (e) => busy(e.currentTarget, async () => { try { await api('dispatch.saveCustomer', { ...formData($('#cf', m)), id: c.id, ...(fields.length ? { fields: Object.fromEntries($$('[data-cf]', m).map((i) => [i.dataset.cf, i.value])) } : {}) }); closeModal(); toast('Customer saved.'); redraw(); } catch (err) { showErr($('#cf-err', m), err); } });
      }; });
      if (pendingCust) { const r = $(`tr[data-id="${pendingCust}"]`, v); pendingCust = null; if (r) { r.scrollIntoView({ block: 'center' }); r.click(); } }
    }

    // Pricing ----------------------------------------------------------------
    async function drawPricing(v) {
      current = { poll: false };
      let d;
      try { d = await api('dispatch.pricing'); } catch (e) { return showErr(v, e); }
      const p = d.pricing;
      const ro = isAdmin ? '' : 'disabled';
      let peaks = p.peakDates.map((x) => ({ ...x }));
      let promos = p.promos.map((x) => ({ ...x }));
      let locs = (p.locationFees || []).map((x) => ({ ...x }));
      const rw = { on: false, every: 10, amount: 25, referOn: false, referNew: 20, referFriend: 20, ...(p.rewards || {}) };
      const numIn = (id, name, val, step, extra) => `<input class="input" id="${id}" name="${name}" type="number" min="0" step="${step || 1}" value="${val}" ${ro} ${extra || ''}>`;
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Pricing</h1><p class="muted">Automatic price adjustments on top of your base rates. Quotes and new bookings use them straight away; booked trips keep their price.${isAdmin ? '' : ' Only the company admin can change these.'}</p></div></div>
        <form id="pr" class="stack" novalidate style="max-width:900px">
          <div class="panel stack"><h2>Automatic adjustments</h2>
            <div class="rule"><div><b>Late night</b><p class="small muted">Added to the fare for pickups between these hours (${esc(d.timezone.replace('_', ' '))} time).</p></div>
              <div class="row"><span class="small">+</span>${numIn('pr-night', 'nightPct', p.nightPct, 1, 'style="width:80px"')}<span class="small">% from</span>${numIn('pr-ns', 'nightStart', p.nightStart, 1, 'style="width:70px" max="23"')}<span class="small">:00 to</span>${numIn('pr-ne', 'nightEnd', p.nightEnd, 1, 'style="width:70px" max="23"')}<span class="small">:00</span></div></div>
            <div class="rule"><div><b>Weekend</b><p class="small muted">Added for Saturday and Sunday pickups.</p></div>
              <div class="row"><span class="small">+</span>${numIn('pr-wk', 'weekendPct', p.weekendPct, 1, 'style="width:80px"')}<span class="small">%</span></div></div>
            <div class="rule"><div><b>Business discount</b><p class="small muted">Taken off rides for business travellers: guests who book as Business, and rides billed to a company account. 0 turns it off.</p></div>
              <div class="row"><span class="small">−</span>${numIn('pr-biz', 'bizPct', p.bizPct || 0, 0.5, 'style="width:80px" max="50"')}<span class="small">%</span></div></div>
            <div class="rule"><div><b>Busy times</b><p class="small muted">Added when most of that vehicle type is already booked within two hours of the pickup.</p></div>
              <div class="row"><span class="small">+</span>${numIn('pr-busy', 'busyPct', p.busyPct, 1, 'style="width:80px"')}<span class="small">% when</span>${numIn('pr-bt', 'busyThreshold', p.busyThreshold, 5, 'style="width:80px" max="100"')}<span class="small">% of vehicles are booked</span></div></div>
          </div>
          <div class="panel stack"><h2>Pickup location fees</h2><p class="small muted">Added to the fare when the pickup address contains one of the words, for example stadiums after a game. Customers see it as its own line before they book. The highest matching place applies.</p><div id="pr-locs"></div>${isAdmin ? '<div><button class="btn sm" type="button" id="pr-addloc">Add a place</button></div>' : ''}</div>
          <div class="panel stack"><h2>Busy dates</h2><p class="small muted">Holidays, proms, graduations, concerts. The highest matching date applies.</p><div id="pr-peaks"></div>${isAdmin ? '<div><button class="btn sm" type="button" id="pr-addpeak">Add a date</button></div>' : ''}</div>
          <div class="panel stack"><h2>Add-ons</h2>
            <div class="grid3"><label class="field"><span>Car seat, infant to 5, each ($)</span>${numIn('pr-child', 'childSeat', p.addons.childSeat, 0.5)}</label><label class="field"><span>Booster seat, 6 to 8, each ($, 0 = free)</span>${numIn('pr-booster', 'boosterSeat', p.addons.boosterSeat || 0, 0.5)}</label>
              <label class="field"><span>Meet &amp; greet inside ($)</span>${numIn('pr-meet', 'meetGreet', p.addons.meetGreet, 0.5)}</label>
              <label class="field"><span>Wait booked at each stop (min)</span>${numIn('pr-swait', 'stopWait', p.addons.stopWait == null ? 10 : p.addons.stopWait, 5, 'max="240"')}</label></div>
            <div class="grid3"><label class="field"><span>Stop fee, each, optional ($)</span>${numIn('pr-stop', 'extraStop', p.addons.extraStop, 0.5)}</label></div>
            <p class="small muted">Each stop is priced by the extra miles it adds (your per-mile rate) plus the wait booked there (your waiting rate per minute). Customers can choose the wait for each stop; any longer wait is charged after the ride.</p></div>
          <div class="panel stack" id="pr-rewards"><h2>Rider rewards</h2><p class="small muted">Credit for personal riders who sign in. It comes off the price when they book. Rides billed to a company account do not count.</p>
            <div class="rule"><div><label class="row" style="gap:8px"><input type="checkbox" id="pr-rwon" name="rwOn" ${rw.on ? 'checked' : ''} ${ro}><b>Rewards for loyal riders</b></label><p class="small muted">Counts completed rides from the day you turn it on.</p></div>
              <div class="row"><span class="small">After every</span>${numIn('pr-rwevery', 'rwEvery', rw.every, 1, 'style="width:70px" max="100"')}<span class="small">rides, give $</span>${numIn('pr-rwamt', 'rwAmount', rw.amount, 1, 'style="width:80px" max="500"')}<span class="small">credit</span></div></div>
            <div class="rule"><div><label class="row" style="gap:8px"><input type="checkbox" id="pr-refon" name="refOn" ${rw.referOn ? 'checked' : ''} ${ro}><b>Refer a friend</b></label><p class="small muted">Each rider gets a link to share under My trips. The rider who invites is paid after the friend's first ride.</p></div>
              <div class="row"><span class="small">New rider gets $</span>${numIn('pr-refnew', 'refNew', rw.referNew, 1, 'style="width:80px" max="500"')}<span class="small">· Rider who invites gets $</span>${numIn('pr-reffr', 'refFriend', rw.referFriend, 1, 'style="width:80px" max="500"')}</div></div>
          </div>
          <div class="panel stack"><h2>Promo codes</h2><p class="small muted">Customers type these on the booking page. Leave max uses at 0 for no limit.</p><div id="pr-promos"></div>${isAdmin ? '<div><button class="btn sm" type="button" id="pr-addpromo">Add a promo code</button></div>' : ''}</div>
          <div id="pr-err"></div>
          ${isAdmin ? '<div><button class="btn primary" type="submit">Save pricing</button></div>' : ''}
        </form>`;
      const drawPeaks = () => {
        $('#pr-peaks', v).innerHTML = peaks.length ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Name</th><th>Surcharge %</th><th></th></tr></thead><tbody>${peaks.map((x, i) => `<tr>
          <td><input class="input" type="date" data-pk="${i}" data-f="date" value="${esc(x.date)}" ${ro}></td><td><input class="input" data-pk="${i}" data-f="label" value="${esc(x.label)}" ${ro}></td>
          <td><input class="input" style="width:90px" type="number" min="0" data-pk="${i}" data-f="pct" value="${x.pct}" ${ro}></td><td>${isAdmin ? `<button class="linkbtn small" type="button" data-rmpk="${i}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small faint">No busy dates set.</p>';
        $$('[data-pk]', v).forEach((el) => { el.oninput = () => { peaks[el.dataset.pk][el.dataset.f] = el.value; }; });
        $$('[data-rmpk]', v).forEach((b) => { b.onclick = () => { peaks.splice(Number(b.dataset.rmpk), 1); drawPeaks(); }; });
      };
      const drawPromos = () => {
        $('#pr-promos', v).innerHTML = promos.length ? `<div class="tablewrap"><table><thead><tr><th>Code</th><th>Discount</th><th>Ends</th><th>Max uses</th><th class="r">Used</th><th>On</th><th></th></tr></thead><tbody>${promos.map((x, i) => `<tr>
          <td><input class="input mono" style="width:130px;text-transform:uppercase" data-pr="${i}" data-f="code" value="${esc(x.code)}" ${ro}></td>
          <td><div class="row" style="flex-wrap:nowrap"><input class="input" style="width:90px" type="number" min="0" data-pr="${i}" data-f="value" value="${x.value}" ${ro}><select class="input" style="width:auto" data-pr="${i}" data-f="type" ${ro}><option value="percent" ${x.type !== 'amount' ? 'selected' : ''}>% off</option><option value="amount" ${x.type === 'amount' ? 'selected' : ''}>$ off</option></select></div></td>
          <td><input class="input" type="date" data-pr="${i}" data-f="expires" value="${esc(x.expires || '')}" ${ro}></td>
          <td><input class="input" style="width:80px" type="number" min="0" data-pr="${i}" data-f="maxUses" value="${x.maxUses || 0}" ${ro}></td>
          <td class="r num">${x.uses || 0}</td>
          <td><input type="checkbox" data-pr="${i}" data-f="active" ${x.active !== false ? 'checked' : ''} ${ro}></td>
          <td>${isAdmin ? `<button class="linkbtn small" type="button" data-rmpr="${i}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small faint">No promo codes yet.</p>';
        $$('[data-pr]', v).forEach((el) => { el.oninput = el.onchange = () => { promos[el.dataset.pr][el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; }; });
        $$('[data-rmpr]', v).forEach((b) => { b.onclick = () => { promos.splice(Number(b.dataset.rmpr), 1); drawPromos(); }; });
      };
      const drawLocs = () => {
        $('#pr-locs', v).innerHTML = locs.length ? `<div class="tablewrap"><table><thead><tr><th>Place</th><th>Pickup address contains (comma-separated)</th><th>Fee %</th><th>On</th><th></th></tr></thead><tbody>${locs.map((x, i) => `<tr>
          <td><input class="input" style="min-width:140px" data-lc="${i}" data-f="name" value="${esc(x.name)}" ${ro}></td>
          <td><input class="input" style="min-width:260px" data-lc="${i}" data-f="words" value="${esc(x.words)}" ${ro}></td>
          <td><input class="input" style="width:80px" type="number" min="0" data-lc="${i}" data-f="pct" value="${x.pct}" ${ro}></td>
          <td><input type="checkbox" data-lc="${i}" data-f="active" ${x.active !== false ? 'checked' : ''} ${ro}></td>
          <td>${isAdmin ? `<button class="linkbtn small" type="button" data-rmlc="${i}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small faint">No pickup location fees.</p>';
        $$('[data-lc]', v).forEach((el) => { el.oninput = el.onchange = () => { locs[el.dataset.lc][el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; }; });
        $$('[data-rmlc]', v).forEach((b) => { b.onclick = () => { locs.splice(Number(b.dataset.rmlc), 1); drawLocs(); }; });
      };
      drawPeaks(); drawPromos(); drawLocs();
      if (isAdmin) {
        $('#pr-addpeak', v).onclick = () => { peaks.push({ date: todayStr(), label: '', pct: 20 }); drawPeaks(); };
        $('#pr-addloc', v).onclick = () => { locs.push({ name: '', words: '', pct: 20, active: true }); drawLocs(); };
        $('#pr-addpromo', v).onclick = () => { promos.push({ code: '', type: 'percent', value: 10, expires: '', maxUses: 0, uses: 0, active: true }); drawPromos(); };
        $('#pr', v).onsubmit = async (e) => {
          e.preventDefault();
          const f = formData(e.target);
          await busy($('button[type=submit]', e.target), async () => {
            try {
              await api('dispatch.savePricing', { nightPct: f.nightPct, nightStart: f.nightStart, nightEnd: f.nightEnd, weekendPct: f.weekendPct, bizPct: f.bizPct, busyPct: f.busyPct, busyThreshold: f.busyThreshold, addons: { childSeat: f.childSeat, boosterSeat: f.boosterSeat, meetGreet: f.meetGreet, extraStop: f.extraStop, stopWait: f.stopWait }, peakDates: peaks, promos, locationFees: locs, rewards: { on: $('#pr-rwon', v).checked, every: f.rwEvery, amount: f.rwAmount, referOn: $('#pr-refon', v).checked, referNew: f.refNew, referFriend: f.refFriend } });
              toast('Pricing saved.'); drawPricing(v);
            } catch (err) { showErr($('#pr-err', v), err); }
          });
        };
      }
    }

    const DELIVERY = { sent: ['Delivered', 'ok'], failed: ['Not delivered', 'bad'], skipped: ['No phone or email', 'bad'], optout: ['Not sent: no text consent', ''], simulated: ['Logged only', ''], sending: ['Sending', ''], held: ['Not sent: out of texts', 'bad'] };
    const deliveryTag = (m) => (m.outOfTexts === 'email' ? ' · <span class="dtag">Sent by email: out of texts</span>' : '') + _deliveryTag(m);
    const _deliveryTag = (m) => { const d = m.delivery && DELIVERY[m.delivery.status]; return d ? ` · <span class="dtag ${d[1]}" ${m.delivery.error ? `title="${esc(m.delivery.error)}"` : ''}>${d[0]}${m.delivery.error && m.delivery.status === 'failed' ? ': ' + esc(m.delivery.error) : ''}</span>` : ''; };
    // This month's texts: what's used, what's left, and buying more.
    function textsPanel(t) {
      const mon = new Date(t.month + '-15T12:00:00').toLocaleDateString([], { month: 'long' });
      // Pay as you go: LimoRelay is free and the company pays for each text it sends.
      if (t.payAsYouGo) {
        const prev = (t.past || [])[0];
        return `<section class="panel stack texts" id="tx-panel" style="margin-bottom:16px">
        <div class="spread"><h2>Texts this month</h2><span class="pill s-on_board">On</span></div>
        <div class="tiles three">
          <div class="tile"><span class="label">Sent in ${esc(mon)}</span><b class="num">${t.used}</b><span class="small faint">${t.included || t.fromPacks ? `${Math.max(0, t.used - t.billable)} free` : `$${t.perText} each`}</span></div>
          <div class="tile"><span class="label">Cost so far</span><b class="num">${money(t.cost)}</b><span class="small faint">Billed on the 1st</span></div>
          <div class="tile"><span class="label">Last month</span><b class="num">${prev ? money((prev.billable || 0) * t.perText) : money(0)}</b><span class="small faint">${prev ? `${prev.used} texts` : 'No texts'}</span></div>
        </div>
        <p class="small muted" id="tx-plan">${PLATFORM} is free. You pay only for the texts you send: $${t.perText} each. On the 1st you get one bill for the month before.</p>
        <p class="small faint">Emails are unlimited and free. A text over 160 characters counts as 2 or more, the same way phone carriers bill it.</p>
      </section>`;
      }
      const status = t.out ? '<span class="pill s-cancelled">Out of texts</span>' : t.low ? '<span class="pill unpaid">Running low</span>' : '<span class="pill s-on_board">OK</span>';
      return `<section class="panel stack texts" id="tx-panel" style="margin-bottom:16px">
        <div class="spread"><h2>Texts this month</h2>${status}</div>
        <div class="txbar ${t.out ? 'out' : t.low ? 'low' : ''}"><span style="width:${t.pct}%"></span></div>
        <div class="tiles three">
          <div class="tile"><span class="label">Used in ${esc(mon)}</span><b class="num">${t.used}</b><span class="small faint">${t.fromPacks ? `${t.used - t.fromPacks} of ${t.included} included, ${t.fromPacks} from packs` : `of ${t.included} included`}</span></div>
          <div class="tile"><span class="label">Left</span><b class="num">${t.left}</b><span class="small faint">${t.credits ? `${t.credits} bought texts, never expire` : 'Resets on the 1st'}</span></div>
          <div class="tile"><span class="label">Not sent</span><b class="num">${t.held}</b><span class="small faint">Held while out of texts</span></div>
        </div>
        ${t.out ? `<p class="note warn">You're out of texts. Passenger messages go by email until you buy more. Texts to drivers and to passengers without an email are held.</p>` : t.low ? `<p class="note">You've used most of this month's texts. When they run out, passenger messages switch to email.</p>` : ''}
        ${isAdmin && IOS_APP ? '<p class="small muted">Manage your texts and plan on the website.</p>' : isAdmin ? `<div class="row"><select class="input" id="tx-packs" style="width:auto">${[1, 2, 3, 4, 6, 10].map((n) => `<option value="${n}">${n * t.packSize} texts, ${money(n * t.packPrice)}</option>`).join('')}</select>
          <button class="btn primary" type="button" id="tx-buy">Buy texts</button>
          <label class="switch"><input type="checkbox" id="tx-auto" ${t.autoTopUp ? 'checked' : ''}><span>Buy ${t.packSize} more automatically when I run out</span></label></div>` : '<p class="small faint">Only a company admin can buy more texts.</p>'}
        ${t.planInfo ? `<p class="small muted" id="tx-plan">Your plan: <b>${esc(t.planInfo.planLabel)}</b>, ${t.planInfo.billing === 'yearly' ? `${money(t.planInfo.yearlyFee)} a year` : `${money(t.planInfo.monthlyFee)} a month`}, with ${t.included} texts a month. Dispatch, the driver app and the passenger app are all included.${t.planInfo.inTrial ? ` Free trial until ${esc(fmtYMD(t.planInfo.trialEnds))}.` : ''}${t.planInfo.priceLockedUntil ? ` Price locked until ${esc(fmtYMD(t.planInfo.priceLockedUntil))}.` : ''}</p>` : ''}
        <p class="small faint">Emails are unlimited. A text over 160 characters counts as 2 or more, the same way phone carriers bill it. Bought texts go on your next monthly invoice.</p>
        ${t.packs.length ? `<details><summary class="small">Texts bought (${t.packs.length})</summary><div class="tablewrap"><table><tbody>${t.packs.map((p) => `<tr><td class="small nowrap">${esc(fmtDT(p.at))}</td><td class="r num">${p.texts}</td><td class="r num">${p.free ? 'Free' : money(p.price)}</td><td class="small muted">${p.auto ? 'Automatic' : esc(p.by)}${p.invoiceId ? ' · invoiced' : ''}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      </section>`;
    }
    async function drawMessages(v) {
      let last = '';
      async function refresh(silent) {
        let list, cm, tx;
        let info;
        try { [list, cm, info, tx] = await Promise.all([api('dispatch.messages'), api('dispatch.clientMsgs'), getLive(), api('dispatch.texts')]); } catch (e) { if (!silent) showErr(v, e); return; }
        const lv = info.live || {};
        const sig = JSON.stringify([list, cm, tx]); if (sig === last) return;
        if (silent && document.activeElement && document.activeElement.closest('#cm-form')) return;
        last = sig;
        const ro = isAdmin ? '' : 'disabled';
        const sw = (k, label) => `<label class="switch"><input type="checkbox" name="${k}" ${cm[k] ? 'checked' : ''} ${ro}><span>${label}</span></label>`;
        v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Texts &amp; emails</h1>
            <p class="muted">Every confirmation and update the system sends to passengers, drivers and the office, including flight delay notices. ${lv.sms && lv.email ? 'Texts and emails are delivered for real.' : lv.sms ? 'Texts are delivered for real; emails are only logged until an email service is connected.' : lv.email ? 'Emails are delivered for real; texts are only logged until Twilio is connected.' : 'They are logged here and not delivered yet. Connecting Twilio and an email service sends them for real.'}</p></div></div>
          ${textsPanel(tx)}
          <form class="panel stack" id="cm-form" style="margin-bottom:16px" novalidate><h2>Messages to passengers</h2>
            <div class="cmgrid">
              ${sw('confirmText', 'Booking confirmation by text, right away')}
              ${sw('confirmEmail', 'Booking confirmation by email, right away')}
              ${sw('remind24', 'Reminder by text and email 24 hours before pickup')}
              ${sw('approach', 'Text when the car is about 10 minutes away')}
              ${sw('review', 'Review request by text and email after the trip')}
              ${sw('reviewPrivate', 'Review page: also ask for a private star rating (off = only your review site buttons)')}
              ${sw('invoiceRemind48', 'Unpaid invoice for upcoming rides: email it again 48 hours before the pickup')}
              ${sw('officePaid', 'Email the office when a customer pays an invoice by card')}
              ${sw('confirmOnText', 'A customer texts "confirmation" or "details": text the booking confirmation back')}
              ${sw('officeNew', 'Email the office about each new booking (online and office)')}
            </div>
            <label class="field" style="max-width:420px"><span>Send the review request this many minutes after the trip ends (0 = right away)</span><input class="input" type="number" name="reviewDelayMin" min="0" max="1440" value="${cm.reviewDelayMin}" ${ro}></label>
            <label class="field" style="max-width:520px"><span>Google review link (optional)</span><input class="input" type="url" name="reviewUrl" maxlength="300" placeholder="https://g.page/r/…/review" value="${esc(cm.reviewUrl || '')}" ${ro}><span class="hint">Leave all three empty to use our own rating page.</span></label>
            <label class="field" style="max-width:520px"><span>Tripadvisor review link (optional)</span><input class="input" type="url" name="reviewTripadvisor" maxlength="300" placeholder="https://www.tripadvisor.com/UserReviewEdit-…" value="${esc(cm.reviewTripadvisor || '')}" ${ro}></label>
            <label class="field" style="max-width:520px"><span>Yelp review link (optional)</span><input class="input" type="url" name="reviewYelp" maxlength="300" placeholder="https://www.yelp.com/writeareview/biz/…" value="${esc(cm.reviewYelp || '')}" ${ro}><span class="hint">With two or more links, the email shows a button for each site, and the text opens a page where the passenger picks one.</span></label>
            <p class="small faint">The 24-hour reminder goes to trips booked more than a day ahead. Passengers of trips taken from a partner company hear from that company. ${isAdmin ? '' : 'Only a company admin can change these.'}</p>
            <div class="row">${isAdmin ? '<button class="btn primary" type="submit">Save</button>' : ''}<button class="btn" type="button" id="cm-words">Edit the wording</button></div>
          </form>
          <div class="panel">${list.map((m) => `<div class="msg"><div><span class="pill ${m.channel === 'sms' ? 's-en_route' : m.channel === 'call' ? 's-accepted' : 's-arrived'}">${m.channel === 'sms' ? 'Text' : m.channel === 'call' ? 'Call' : 'Email'}</span></div>
            <div class="stack" style="gap:2px"><div class="small faint"><span class="mono">${esc(fmtDT(m.at))}</span> · to ${esc(m.recipient)} · ${esc(m.ref)}${deliveryTag(m)}</div><div>${esc(m.body).replace(/#(track|review|quote)\.([a-f0-9]+)/g, '<a href="#$1.$2">#$1.$2</a>')}</div></div></div>`).join('') || '<p class="faint">Nothing sent yet.</p>'}</div>`;
        const f = $('#cm-form', v);
        const again = () => { last = ''; refresh(); };
        const buy = $('#tx-buy', v);
        if (buy) buy.onclick = () => busy(buy, async () => { try { const n = +$('#tx-packs', v).value; const r = await api('dispatch.buyTexts', { packs: n }); toast(`Added ${n * r.packSize} texts. ${money(n * r.packPrice)} goes on your next monthly invoice.`); again(); } catch (err) { toast(err.message, true); } });
        const auto = $('#tx-auto', v);
        if (auto) auto.onchange = async () => { try { await api('dispatch.saveTexts', { autoTopUp: auto.checked }); toast(auto.checked ? 'Automatic top-up is on.' : 'Automatic top-up is off.'); again(); } catch (err) { toast(err.message, true); } };
        $('#cm-words', v).onclick = () => wordingModal();
        f.onsubmit = async (e) => {
          e.preventDefault();
          await busy($('button[type=submit]', f), async () => {
            try { await api('dispatch.saveClientMsgs', { settings: formData(f) }); toast('Passenger messages saved.'); last = ''; refresh(); } catch (err) { toast(err.message, true); }
          });
        };
      }
      current = { poll: true, refresh };
      refresh();
    }

    // Each passenger message, in the company's own words.
    async function wordingModal() {
      let list, signer;
      try { ({ list, signer } = await api('dispatch.templates')); } catch (e) { return toast(e.message, true); }
      const ro = isAdmin ? '' : 'disabled';
      const WORDS = ['company', 'passenger', 'hi_name', 'signer', 'ref', 'pickup_time', 'pickup', 'dropoff', 'driver', 'driver_first', 'vehicle', 'plate', 'car_line', 'total', 'phone', 'flight', 'track_link', 'review_link', 'fee'];
      const m = openModal({
        title: 'Message wording', wide: true,
        body: `<div class="stack"><p class="small muted">Leave a box empty to use our wording. Words in braces are filled in for each trip: ${WORDS.map((w) => `<code>{${w}}</code>`).join(' ')}. Lines ending in <code>_line</code> in our wording add a whole sentence only when it applies.</p>
          <label class="field"><span>Sign emails as</span><input id="tpl-signer" maxlength="60" placeholder="A person's name, such as Dawit. Empty: ${esc(session.company.name)} Team" value="${esc(signer || '')}" ${ro}><span class="hint">Emails end with "Sincerely," and this name${signer ? ` with ${esc(session.company.name)}` : ''}.</span></label>
          ${list.map((t) => `<label class="field"><span>${esc(t.label)}</span><textarea rows="${/\n/.test(t.default) ? 7 : 2}" data-tpl="${t.key}" placeholder="${esc(t.default)}" ${ro}>${esc(t.text)}</textarea>
            ${t.preview ? `<span class="hint" style="white-space:pre-line">Example: ${esc(t.preview)}</span>` : ''}</label>`).join('')}<div id="tpl-err"></div></div>`,
        footer: `<button class="btn" type="button" data-close>${isAdmin ? 'Cancel' : 'Close'}</button>${isAdmin ? '<button class="btn primary" type="button" id="tpl-save">Save wording</button>' : ''}`,
      });
      $('[data-close]', m).onclick = closeModal;
      const sv = $('#tpl-save', m);
      if (sv) sv.onclick = () => busy(sv, async () => {
        const templates = Object.fromEntries($$('[data-tpl]', m).map((x) => [x.dataset.tpl, x.value.trim()]));
        try { const r = await api('dispatch.saveTemplates', { templates, signer: $('#tpl-signer', m).value.trim() }); closeModal(); toast(r.saved ? `Saved. ${r.saved} message${r.saved === 1 ? '' : 's'} use your wording.` : 'Saved. All messages use our wording.'); } catch (err) { showErr($('#tpl-err', m), err); }
      });
    }

    async function drawSettings(v) {
      current = { poll: false };
      let s;
      try { s = await api('dispatch.settings'); } catch (e) { return showErr(v, e); }
      const ro = isAdmin ? '' : 'disabled';
      const r = s.rates;
      const link = DEMO ? `#book.${s.company.slug}` : s.company.domain ? `https://${s.company.domain}` : `${location.origin}/book/${s.company.slug}`;
      const num = (k, label, step, hint) => `<label class="field"><span>${label}</span><input id="rs-${k}" name="${k}" type="number" min="0" step="${step || 0.01}" value="${r[k]}" ${ro}>${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Rates &amp; brand</h1><p class="muted">${isAdmin ? 'Base rates for a sedan. Night, weekend, busy-time and holiday adjustments are in Pricing.' : 'Only the company admin can change these.'}</p></div></div>
        <form id="rs" class="stack" novalidate style="max-width:860px">
          <div class="panel stack"><h2>Brand</h2>
            <div class="grid2"><label class="field"><span>Company name</span><input id="rs-name" name="name" value="${esc(s.company.name)}" ${ro}></label>
              <label class="field"><span>Brand color</span><input id="rs-color" name="color" type="color" value="${esc(s.company.color)}" ${ro} style="padding:4px;height:40px"></label></div>
            <label class="field"><span>Booking page style</span><select name="pageStyle" ${ro}><option value="light" ${s.company.pageStyle !== 'dark' ? 'selected' : ''}>Light</option><option value="dark" ${s.company.pageStyle === 'dark' ? 'selected' : ''}>Dark, like a black-car website</option></select>
              <span class="hint">How your booking page, quotes and customer account look. Your dispatch screens stay the same.</span></label>
            <div class="field"><span>Logo</span><div class="row" id="rs-logo">${s.company.logo ? coLogo(s.company, 'logo-prev') : '<span class="small muted">No logo yet. Your initials are shown instead.</span>'}
              ${isAdmin ? `<label class="btn sm"><input type="file" id="rs-logo-file" accept="image/png,image/jpeg,image/webp" hidden>${s.company.logo ? 'Change logo' : 'Upload logo'}</label>${s.company.logo ? '<button class="btn sm" type="button" id="rs-logo-rm">Remove</button>' : ''}` : ''}</div>
              <span class="hint">Shown at the top of your dashboard, booking page and travel agent page. A PNG with a transparent background looks best.</span></div>
            <div class="field"><span>Banner (optional)</span><div class="row" id="rs-banner">${s.company.banner ? `<img class="banner-prev" src="${esc(s.company.banner)}" alt="Banner">` : '<span class="small muted">No banner yet.</span>'}
              ${isAdmin ? `<label class="btn sm"><input type="file" id="rs-banner-file" accept="image/png,image/jpeg,image/webp" hidden>${s.company.banner ? 'Change banner' : 'Upload banner'}</label>${s.company.banner ? '<button class="btn sm" type="button" id="rs-banner-rm">Remove</button>' : ''}` : ''}</div>
              <span class="hint">A wide picture (about 1200 by 360) shown across the top of your emails and booking page instead of the logo.</span></div>
            <label class="field"><span>Tagline on your booking page</span><input id="rs-tagline" name="tagline" value="${esc(s.company.tagline)}" ${ro}></label>
            <div class="grid2"><label class="field"><span>Phone</span><input id="rs-phone" name="phone" value="${esc(s.company.phone)}" ${ro}></label>
              <label class="field"><span>Email</span><input id="rs-email" name="email" value="${esc(s.company.email)}" ${ro}></label></div>
            <div class="field"><span>Your booking page</span><div class="row"><input class="input mono grow" id="rs-link" readonly value="${esc(link)}"><button class="btn" type="button" id="rs-copy">Copy</button><a class="btn" href="#book.${esc(s.company.slug)}">Open</a></div>
              <span class="hint">Link to this from your website, or embed it as a booking widget.</span></div>
            ${(() => { const code = `<script src="${location.origin}/widget.js" data-company="${s.company.slug}" async></script>`; return `<div class="field"><span>Add booking to your website</span>
              <div class="row"><input class="input mono grow" readonly value="${esc(code)}"><button class="btn" type="button" data-copyurl="${esc(code)}">Copy</button></div>
              <span class="hint">Paste this code on your website, just before &lt;/body&gt;. It adds a "Book a ride" button and a "Send us a message" form. Messages come to your Inbox and Leads board.</span></div>`; })()}
            <div class="field"><span>Sign-in pages with your logo</span>
              <div class="row"><input class="input mono grow" readonly value="${esc(location.origin)}/#team.${esc(s.company.slug)}"><button class="btn" type="button" data-copyurl="${esc(location.origin)}/#team.${esc(s.company.slug)}">Copy</button><a class="btn" href="#team.${esc(s.company.slug)}" target="_blank" rel="noopener">Open</a></div>
              <span class="hint">For your dispatchers and chauffeurs.</span>
              <div class="row" style="margin-top:8px"><input class="input mono grow" readonly value="${esc(location.origin)}/#login.${esc(s.company.slug)}"><button class="btn" type="button" data-copyurl="${esc(location.origin)}/#login.${esc(s.company.slug)}">Copy</button><a class="btn" href="#login.${esc(s.company.slug)}" target="_blank" rel="noopener">Open</a></div>
              <span class="hint">For your customers. Signing out also brings each person back to your page.</span></div>
            <label class="field"><span>Your own booking address <span class="faint">(optional)</span></span><input id="rs-domain" name="domain" class="mono" placeholder="book.yourcompany.com" value="${esc(s.company.domain || '')}" ${ro}>
              <span class="hint">Customers see your name in the address bar. After you save, add a CNAME record for this name where you bought the domain, pointing to <span class="mono">livery-9xtm.onrender.com</span>, and ask LimoRelay to turn it on.</span></label>
            <label class="field"><span>Google Ads conversion tag <span class="faint">(optional)</span></span><input id="rs-adstag" name="adsTag" class="mono" placeholder="AW-123456789/AbCdEfGh" value="${esc(s.company.adsTag || '')}" ${ro}>
              <span class="hint">From Google Ads: Goals → Conversions → your booking action → Tag setup (the send_to value). Each booking made on your booking page is then counted in Google Ads, with its fare.</span></label>
            <label class="check"><input type="checkbox" name="gReviews" ${s.company.gReviews !== false ? 'checked' : ''} ${ro}> <span>Show my Google rating and number of reviews on my booking page</span></label>
            <label class="field"><span>Your business name on Google <span class="faint">(optional)</span></span><input id="rs-gplace" name="gPlace" maxlength="120" placeholder="${esc(s.company.name)}" value="${esc(s.company.gPlace || '')}" ${ro}>
              <span class="hint">Leave empty to use your company name. If the wrong business shows, type the exact name from Google Maps with the city, or its Place ID. The numbers update from Google every few hours.</span></label>
            <label class="field"><span>Google Analytics ID <span class="faint">(optional)</span></span><input id="rs-gatag" name="gaTag" class="mono" placeholder="G-ABC123DEF4" value="${esc(s.company.gaTag || '')}" ${ro}>
              <span class="hint">From Google Analytics: Admin → Data streams → your website → Measurement ID. Counts visits to your booking page, and each booking as a purchase with its fare.</span></label>
          </div>
          <div class="panel stack"><h2>Rates</h2>
            <div class="grid3">${num('minHours', 'Minimum hours (by the hour)', 1)}
              <label class="field"><span>Miles included per hour (by the hour)</span><input name="hourlyMiles" type="number" min="0" max="200" step="1" value="${r.hourlyMiles == null ? 20 : r.hourlyMiles}" ${ro}><span class="hint">Miles past this pay the vehicle's per-mile rate. 0 = no limit.</span></label>
              ${num('gratuityPct', 'Gratuity (%)', 0.5)}${num('taxPct', 'Tax (%)', 0.1)}${num('waitPerMin', 'Wait time per minute ($)')}</div>
            <h3 style="margin-top:6px">Rates by vehicle</h3><p class="small muted">Each vehicle has its own base fare, per mile and minimum fare for a ride from A to B (airport rides included), and its own hourly rate for a ride booked by the hour. A ride never costs less than that vehicle's minimum fare.</p>
            <div class="tablewrap"><table class="ratetable"><thead><tr><th>Vehicle</th><th>Base fare ($)</th><th>Per mile ($)</th><th>Minimum fare ($)</th><th>Hourly ($ per hour)</th></tr></thead><tbody>
              ${(s.typeOrder || C.VEHICLE_TYPES).map((t) => `<tr><td><b>${t}</b></td>${['base', 'perMile', 'minFare', 'hourly'].map((k) => { const own = r[k + 'By'] && r[k + 'By'][t]; const v0 = own > 0 ? own : Math.round(r[k] * (r.multipliers[t] || 1) * 100) / 100; return `<td><input class="input" data-rate="${k}" data-type="${t}" aria-label="${t} ${k}" type="number" min="0" step="${k === 'perMile' ? 0.05 : 1}" value="${v0}" ${ro}></td>`; }).join('')}</tr>`).join('')}
            </tbody></table></div>
            ${isAdmin ? `<div class="row" id="rs-hadj" style="gap:8px;align-items:flex-end;flex-wrap:wrap">
              <label class="field" style="margin:0"><span>Change</span><select id="rs-hadj-k"><option value="all">All rates</option><option value="base">Base fares</option><option value="perMile">Per mile rates</option><option value="minFare">Minimum fares</option><option value="hourly">Hourly rates</option></select></label>
              <label class="field" style="margin:0"><span>for every vehicle by</span><div class="row" style="gap:6px;flex-wrap:nowrap"><input id="rs-hadj-n" type="number" step="1" value="10" style="width:90px"><select id="rs-hadj-u"><option value="pct">%</option><option value="usd">$</option></select></div></label>
              <button class="btn" type="button" id="rs-hadj-up">Raise</button><button class="btn" type="button" id="rs-hadj-down">Lower</button><span class="small muted">Then press Save rates and brand.</span></div>` : ''}
            <h3 style="margin-top:6px">Long trips</h3><p class="small muted">A different price per mile for the far part of a long ride. Example: after 75 miles, each mile costs 150% of that vehicle's per-mile price, which is 50% more. Under 100% makes those miles cheaper. The first miles keep the normal price. Set the miles to 0 to turn it off.</p>
            <div class="grid3"><label class="field"><span>Long-trip price starts after (miles)</span><input id="rs-longMiles" name="longMiles" type="number" min="0" max="3000" step="1" value="${r.longMiles > 0 ? r.longMiles : 0}" ${ro}></label>
              <label class="field"><span>Price per mile after that (% of normal)</span><input id="rs-longPct" name="longPct" type="number" min="0" max="300" step="1" value="${r.longPct >= 0 && r.longPct <= 300 ? r.longPct : 100}" ${ro}></label></div>
            <h3 style="margin-top:6px">Suitcases per vehicle</h3><p class="small muted">Customers see this when they choose a vehicle, and can't book more suitcases than fit.</p>
            <div class="grid3">${(s.typeOrder || C.VEHICLE_TYPES).map((t) => `<label class="field"><span>${t}</span><input data-bags="${t}" type="number" min="0" max="40" step="1" value="${s.company.bags[t]}" ${ro}></label>`).join('')}</div>
          </div>
          <div class="panel stack" id="rs-flatp"><h2>Flat rates</h2><p class="small muted">An all-inclusive price per vehicle for rides to or from an area, instead of base fare and miles. Gratuity, tax, surcharges and extras are included. Only changes to the trip are added: stops on the way and waiting time. Leave a price blank to use your normal rates for that vehicle.</p>
            <div id="rs-flats" class="stack"></div>
            ${isAdmin ? '<div><button class="btn sm" type="button" id="rs-flatadd">+ Add a flat-rate area</button></div>' : ''}</div>
          <div class="panel stack"><h2>Cancellation, waiting and no-shows</h2><p class="small muted">Shown to customers when they book and on their trips.</p>
            <div class="grid2">
              <label class="field"><span>Customers can change a ride online until (hours before pickup)</span><input name="pol_editHours" type="number" min="0" max="168" value="${s.company.policy.editHours == null ? 24 : s.company.policy.editHours}" ${ro}></label>
              <label class="field"><span>Free cancellation until (hours before pickup)</span><input name="pol_cancelHours" type="number" min="0" max="168" value="${s.company.policy.cancelHours}" ${ro}></label>
              <label class="field"><span>Late cancellation fee (% of fare)</span><input name="pol_cancelFeePct" type="number" min="0" max="100" value="${s.company.policy.cancelFeePct}" ${ro}></label>
              <label class="field"><span>Free waiting at airports (minutes after landing)</span><input name="pol_waitAirport" type="number" min="0" max="180" value="${s.company.policy.waitAirport}" ${ro}></label>
              <label class="field"><span>Free waiting elsewhere (minutes)</span><input name="pol_waitOther" type="number" min="0" max="120" value="${s.company.policy.waitOther}" ${ro}></label>
              <label class="field"><span>No-show fee (% of fare)</span><input name="pol_noShowFeePct" type="number" min="0" max="100" value="${s.company.policy.noShowFeePct}" ${ro}></label>
              <label class="field"><span>Charge the fare</span><select name="pol_chargeWhen" id="pol-when" ${ro}><option value="booking" ${s.company.policy.chargeWhen !== 'before' ? 'selected' : ''}>When they book</option><option value="before" ${s.company.policy.chargeWhen === 'before' ? 'selected' : ''}>Hours before pickup</option></select></label>
              <label class="field" id="pol-hoursf" ${s.company.policy.chargeWhen === 'before' ? '' : 'hidden'}><span>Charge the card (hours before pickup)</span><input name="pol_chargeHours" type="number" min="0" max="168" value="${s.company.policy.chargeHours}" ${ro}></label>
            </div><p class="small faint">After the free time, waiting is charged at the wait time rate above. Once it runs out, the driver can mark the passenger a no-show. Customers save a card when they book (no deposit): the fare goes on it when they book (or the hours before pickup you set), extras like waiting time or added stops 30 minutes after drop-off, and a cancellation keeps any fee and refunds the rest.</p>
          </div>
          <div class="panel stack"><h2>Booking terms</h2><p class="small muted">Optional. When filled in, customers must tick "I agree" before they book online or accept a quote, and each trip records the version they agreed to.</p>
            <label class="field"><span>Your terms and conditions</span><textarea name="terms" rows="6" maxlength="6000" placeholder="For example: no smoking; a cleaning fee of $250 applies to spills; children under 8 need a car seat." ${ro}>${esc(s.company.terms || '')}</textarea></label></div>
          <div class="panel stack" id="rs-payopts"><h2>How customers pay</h2>
            <p class="small muted">Payment always goes through ${esc(s.company.name)}, never to the chauffeur. Turn on one or both; with both on, the customer picks when booking.</p>
            <label class="switch"><input type="checkbox" name="payCard" id="rs-paycard" ${s.company.cardChoice !== false ? 'checked' : ''} ${ro}><span>Card (charged through your card service, set up below)</span></label>
            <label class="switch"><input type="checkbox" name="payCash" id="rs-paycash" ${s.company.cash ? 'checked' : ''} ${ro}><span>Cash, paid to the office (mark the ride paid in Trips)</span></label>
            <label class="switch"><input type="checkbox" name="payDeadline" ${s.company.payDeadline ? 'checked' : ''} ${ro}><span>Cancel unpaid rides: email a final notice 28 hours before pickup, cancel at 24 hours</span></label>
            <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end"><label class="field"><span>Extra reminder: passenger name</span><input class="input" name="watchName" value="${esc(((s.company.watchReminders || [])[0] || {}).name || '')}" placeholder="For example SkyWest" ${ro}></label><label class="field"><span>Text this number</span><input class="input" name="watchPhone" value="${esc(((s.company.watchReminders || [])[0] || {}).phone || '')}" ${ro}></label><label class="field" style="width:110px"><span>Minutes before</span><input class="input" type="number" min="10" max="240" name="watchMin" value="${((s.company.watchReminders || [])[0] || {}).minutes || 60}" ${ro}></label></div>
</div>
          <div class="panel stack" id="rs-cards"><h2>Card payments</h2><p class="small faint">Loading…</p></div>
          ${isAdmin ? '<div class="panel stack" id="rs-hl"><h2>HighLevel</h2><p class="small faint">Loading…</p></div>' : ''}
          <div id="rs-err"></div>
          ${isAdmin ? '<div class="savebar"><button class="btn primary" type="submit">Save rates and brand</button></div>' : ''}
        </form>`;
      const drawCards = async () => {
        const box = $('#rs-cards', v);
        if (!isAdmin) { box.innerHTML = `<h2>Card payments <span class="pill off" style="vertical-align:middle">🔒 Locked</span></h2><p class="small muted">Only the company's master login can open payment settings.</p>`; return; }
        if (!(await payLocked(box, 'Card payments', drawCards))) return;
        const g = s.company.gateway || { kind: 'stripe' };
        const pick = drawCards.pick || g.kind;
        box.innerHTML = `<div class="spread"><h2>Card payments</h2>${lockNowBtn('rs-lock')}</div>
          <div class="stack" style="gap:6px"><span class="label">Card service</span><div class="seg" id="rs-gw">${[['stripe', 'Stripe'], ['square', 'Square'], ['authnet', 'Authorize.net'], ['paypal', 'PayPal']].map(([k, l]) => `<button type="button" data-gw="${k}" aria-pressed="${pick === k}">${l}${g.kind === k ? ' ✓' : ''}</button>`).join('')}</div>
          <span class="small faint">Pick the service your company already uses. Customers' cards are charged there and the money goes to your account.${g.kind !== 'stripe' ? ` In use now: <b>${esc(g.name)}</b>.` : ''}</span></div>
          <div id="rs-gwbody">${pick === 'stripe' ? cardsPanel(s.company) : gwPanel(pick, g, drawCards.replace)}</div>`;
        $('#rs-lock', box).onclick = async () => { try { await api('company.lockPayments'); } catch (e) { /* already locked */ } drawCards(); };
        $$('[data-gw]', box).forEach((b) => { b.onclick = () => { drawCards.pick = b.dataset.gw; drawCards.replace = ''; drawCards(); }; });
        const after = (gp, msg) => { s.company.gateway = gp; drawCards.pick = gp.kind; drawCards.replace = ''; toast(msg); drawCards(); };
        // Not a <form>: this panel sits inside the Rates & brand form.
        const gf = $('#rs-gwform', box);
        const connect = () => busy($('#rs-gwgo', gf), async () => {
          const val = Object.fromEntries($$('[data-gk]', gf).map((i) => [i.dataset.gk, i.type === 'checkbox' ? i.checked : i.value]));
          try { const gp = await api('company.connectGateway', { kind: pick, ...val }); after(gp, `${gp.name} is connected. Customers' cards now go through ${gp.name}.`); } catch (err) { showErr($('#rs-gwerr', box), err); }
        });
        if (gf) {
          $('#rs-gwgo', gf).onclick = connect;
          $$('input', gf).forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); connect(); } }));
        }
        const us = $('#rs-usestripe', box);
        if (us) us.onclick = () => { if (!us.dataset.armed) { us.dataset.armed = '1'; us.textContent = 'Click again to switch back to Stripe'; return; } busy(us, async () => { try { const gp = await api('company.useStripe'); after(gp, 'Switched back to Stripe.'); } catch (err) { toast(err.message, true); } }); };
        const sq = $('#rs-sqgo', box);
        if (sq) sq.onclick = () => busy(sq, async () => {
          try {
            if (s.company.payMode === 'demo') { const gp = await api('company.connectGateway', { kind: 'square' }); after(gp, "Square is connected. Customers' cards now go through Square."); return; }
            const r = await payApi('sq-connect'); await payGo(r.url);
          } catch (err) { toast(err.message, true); }
        });
        const rk = $('#rs-gwreplace', box);
        if (rk) rk.onclick = () => { drawCards.replace = pick; drawCards(); };
        const sc = $('#rs-stripe', box);
        if (sc) sc.onclick = () => busy(sc, async () => { try { const r = await payApi('connect'); await payGo(r.url); } catch (err) { toast(err.message, true); } });
      };
      drawCards();
      // HighLevel link: leads come in as quotes; booked, done and cancelled rides move the HighLevel quote.
      const drawHl = async () => {
        const box = $('#rs-hl', v);
        if (!box) return;
        let h;
        try { h = await api('dispatch.highlevel'); } catch (e) { box.innerHTML = `<h2>HighLevel</h2><div class="err">${esc(e.message)}</div>`; return; }
        const when = (x) => (x ? esc(fmtDT(x)) : 'never');
        box.innerHTML = `<div class="spread"><h2>HighLevel</h2>${h.on ? '<span class="pill s-on_board">On</span>' : '<span class="pill off">Off</span>'}</div>
          <p class="small muted">Connect the HighLevel account your marketing runs on. New leads from your HighLevel quote form arrive here as quotes. When a ride is booked, finished or cancelled, its HighLevel quote moves to ${esc(h.bookedStage)}, ${esc(h.doneStage)} or Lost, so HighLevel stops texting customers who already booked and your ads reports count real sales.</p>
          <div class="grid2"><label class="field"><span>Location ID</span><input data-hl="locationId" class="mono" value="${esc(h.locationId)}" placeholder="HighLevel: Settings, Business Profile"></label>
            <label class="field"><span>Private Integration token</span><input data-hl="token" type="password" class="mono" autocomplete="new-password" placeholder="${h.tokenSet ? 'Saved. Paste a new one to replace it.' : 'pit-…'}">
              <span class="hint">HighLevel: Settings, Private Integrations, Create. Allow contacts (read) and opportunities (read and write). Stored encrypted and never shown again.</span></label></div>
          <div class="grid3"><label class="field"><span>Pipeline</span><input data-hl="pipeline" value="${esc(h.pipeline)}"></label>
            <label class="field"><span>Stage for booked rides</span><input data-hl="bookedStage" value="${esc(h.bookedStage)}"></label>
            <label class="field"><span>Stage for finished rides</span><input data-hl="doneStage" value="${esc(h.doneStage)}"></label></div>
          <label class="switch"><input type="checkbox" data-hl="on" ${h.on ? 'checked' : ''}><span>Link is on</span></label>
          <div class="field"><span>Address for the HighLevel webhook</span><div class="row"><input class="input mono grow" id="rs-hlurl" readonly value="${esc(h.inboundUrl || 'Save once to make the address.')}">${h.inboundUrl ? '<button class="btn" type="button" id="rs-hlcopy">Copy</button>' : ''}</div>
            <span class="hint">In the HighLevel workflow that runs when a quote form is sent, add the action Webhook (POST) with this address. Keep it private: anyone with it can send you leads.</span></div>
          <p class="small faint">Leads received: ${h.received} (last ${when(h.lastLeadAt)}). HighLevel quotes moved: ${h.synced} (last ${when(h.lastOkAt)}).${h.lastTest ? ` Last test ${when(h.lastTest.at)}: ${esc(h.lastTest.note || (h.lastTest.ok ? 'OK' : 'failed'))}` : ''}</p>
          ${h.lastError ? `<div class="err">Last problem (${when(h.lastErrorAt)}): ${esc(h.lastError)}</div>` : ''}
          <div id="rs-hlerr"></div>
          <div class="row"><button class="btn primary" type="button" id="rs-hlsave">Save HighLevel link</button><button class="btn" type="button" id="rs-hltest">Test the token</button>
            <button class="btn" type="button" id="rs-hlback" title="Also move the HighLevel quotes for rides booked in the last 120 days">Catch up last 120 days</button>
            ${h.inboundUrl ? '<button class="btn" type="button" id="rs-hlkey">New webhook address</button>' : ''}</div>`;
        const val = (k) => { const i = $(`[data-hl="${k}"]`, box); return i.type === 'checkbox' ? i.checked : i.value; };
        const save = async (btn, extra) => busy(btn, async () => {
          try {
            await api('dispatch.saveHighlevel', { on: val('on'), locationId: val('locationId'), token: val('token'), pipeline: val('pipeline'), bookedStage: val('bookedStage'), doneStage: val('doneStage'), ...(extra || {}) });
            toast(extra && extra.backfillDays ? 'Rides from the last 120 days will be sent to HighLevel over the next few minutes.' : extra && extra.newKey ? 'New address made. Put it in the HighLevel webhook; the old one stops working.' : 'HighLevel link saved.');
            drawHl();
          } catch (e) { showErr($('#rs-hlerr', box), e); }
        });
        $('#rs-hlsave', box).onclick = (e) => save(e.currentTarget);
        $('#rs-hlback', box).onclick = (e) => { if (confirm('Move the HighLevel quotes for every ride booked in the last 120 days? Customers with an open quote in HighLevel get marked won.')) save(e.currentTarget, { backfillDays: 120, on: true }); };
        const nk = $('#rs-hlkey', box); if (nk) nk.onclick = (e) => { if (confirm('Make a new webhook address? The current one stops working right away.')) save(e.currentTarget, { newKey: true }); };
        const cp = $('#rs-hlcopy', box); if (cp) cp.onclick = async () => { const inp = $('#rs-hlurl', box); try { await navigator.clipboard.writeText(inp.value); toast('Address copied.'); } catch (e) { inp.select(); toast('Press Ctrl+C or ⌘C to copy.'); } };
        $('#rs-hltest', box).onclick = (e) => busy(e.currentTarget, async () => {
          try { const r = await api('dispatch.testHighlevel'); if (r.ok) toast(r.note || 'Connected.'); else showErr($('#rs-hlerr', box), r.error || 'The test failed.'); }
          catch (err) { showErr($('#rs-hlerr', box), err); }
        });
      };
      if (isAdmin) drawHl();
      $$('[data-copyurl]', v).forEach((b) => { b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copyurl); toast(b.dataset.copyurl.startsWith('<') ? 'Code copied.' : 'Link copied.'); } catch (e) { toast(b.dataset.copyurl, false, 9000); } }; });
      $('#rs-copy', v).onclick = async () => {
        const inp = $('#rs-link', v);
        try { await navigator.clipboard.writeText(inp.value); toast('Link copied.'); } catch (e) { inp.select(); toast('Press Ctrl+C or ⌘C to copy.'); }
      };
      const pw = $('#pol-when', v); if (pw) pw.onchange = () => { $('#pol-hoursf', v).hidden = pw.value !== 'before'; };
      // Flat-rate areas: drawn from a list kept here until Save.
      let flats = JSON.parse(JSON.stringify(r.flatRates || []));
      const types = s.typeOrder || C.VEHICLE_TYPES;
      const readFlats = () => $$('[data-flat]', v).map((box) => ({
        id: box.dataset.flat, name: $('[data-f=name]', box).value, mode: $('[data-f=mode]', box).value, airport: $('[data-f=airport]', box).value,
        words: $('[data-f=words]', box).value, off: !$('[data-f=on]', box).checked,
        prices: Object.fromEntries($$('[data-fp]', box).map((i) => [i.dataset.fp, i.value])),
      }));
      const drawFlats = () => {
        const host = $('#rs-flats', v);
        host.innerHTML = flats.length ? flats.map((z, i) => `<fieldset class="fs stack flatbox" data-flat="${esc(z.id || '')}" data-i="${i}">
          <div class="grid3"><label class="field"><span>Area name</span><input data-f="name" maxlength="60" value="${esc(z.name || '')}" placeholder="Downtown Seattle" ${ro}></label>
            <label class="field"><span>Which rides</span><select data-f="mode" ${ro}><option value="airport" ${!['any', 'within', 'between'].includes(z.mode) ? 'selected' : ''}>Between the airport and the area</option>${z.mode === 'between' ? '<option value="between" selected>Between downtown Seattle and the area</option>' : ''}<option value="any" ${z.mode === 'any' ? 'selected' : ''}>Any ride to or from the area</option><option value="within" ${z.mode === 'within' ? 'selected' : ''}>Rides within the area</option></select></label>
            <label class="field" data-airf ${['any', 'within', 'between'].includes(z.mode) ? 'hidden' : ''}><span>Airport code</span><input data-f="airport" maxlength="4" class="mono" value="${esc(z.airport || 'SEA')}" ${ro}></label></div>
          <label class="field"><span>ZIP codes or place names in the area, separated by commas</span><input data-f="words" value="${esc(Array.isArray(z.words) ? z.words.join(', ') : z.words || '')}" placeholder="98101, 98104, 98121, downtown seattle" ${ro}><span class="hint">An address counts when it has one of these.${z.center ? ' With Google Maps on, addresses within about ' + esc(z.radiusMi) + ' miles of the center count too.' : ''}</span></label>
          <div class="tablewrap"><table class="ratetable"><thead><tr>${types.map((t) => `<th>${esc(t)} ($)</th>`).join('')}</tr></thead><tbody><tr>${types.map((t) => `<td><input class="input" data-fp="${esc(t)}" type="number" min="0" step="1" value="${z.prices && z.prices[t] ? z.prices[t] : ''}" placeholder="Normal" ${ro}></td>`).join('')}</tr></tbody></table></div>
          <div class="row"><label class="switch"><input type="checkbox" data-f="on" ${z.off ? '' : 'checked'} ${ro}><span>On</span></label>${isAdmin ? `<button class="linkbtn small" type="button" data-flatrm="${i}" style="margin-left:auto">Remove this area</button>` : ''}</div>
        </fieldset>`).join('') : '<p class="small faint">No flat rates. All rides use the rates by vehicle above.</p>';
        $$('[data-f=mode]', host).forEach((sel) => { sel.onchange = () => { $('[data-airf]', sel.closest('[data-flat]')).hidden = sel.value !== 'airport'; }; });
        $$('[data-flatrm]', host).forEach((b) => { b.onclick = () => { flats = readFlats(); flats.splice(+b.dataset.flatrm, 1); drawFlats(); }; });
      };
      drawFlats();
      const fa = $('#rs-flatadd', v); if (fa) fa.onclick = () => { flats = readFlats(); flats.push({ name: '', mode: 'airport', airport: 'SEA', words: [], prices: {} }); drawFlats(); };
      const setLogo = async (logo) => {
        try { const res = await api('dispatch.setLogo', { logo }); setSession({ ...session, company: { ...session.company, ...res.company } }); toast(logo ? 'Logo saved.' : 'Logo removed.'); draw(); } catch (err) { toast(err.message, true); }
      };
      const lf = $('#rs-logo-file', v); if (lf) lf.onchange = async () => { try { await setLogo(await logoFrom(lf.files[0])); } catch (err) { toast(err.message, true); } };
      const lr = $('#rs-logo-rm', v); if (lr) lr.onclick = () => setLogo('');
      const setBanner = async (banner) => {
        try { const res = await api('dispatch.setBanner', { banner }); setSession({ ...session, company: { ...session.company, ...res.company } }); toast(banner ? 'Banner saved.' : 'Banner removed.'); draw(); } catch (err) { toast(err.message, true); }
      };
      const bf = $('#rs-banner-file', v); if (bf) bf.onchange = async () => { try { await setBanner(await logoFrom(bf.files[0], 1200, 400, 440000)); } catch (err) { toast(err.message, true); } };
      const br = $('#rs-banner-rm', v); if (br) br.onclick = () => setBanner('');
      // One step for every car: raise or lower the chosen rates by a % or a $ amount.
      const hadj = (sign) => {
        const n = Number($('#rs-hadj-n', v).value), pct = $('#rs-hadj-u', v).value === 'pct', k = $('#rs-hadj-k', v).value;
        if (!(n > 0)) return toast('Enter how much to change the rates by.', true);
        $$(k === 'all' ? '[data-rate]' : `[data-rate="${k}"]`, v).forEach((i) => {
          const cur = Number(i.value) || 0, next = pct ? cur * (1 + sign * n / 100) : cur + sign * n;
          // Per-mile rates keep cents; the others round to whole dollars.
          i.value = Math.max(0, i.dataset.rate === 'perMile' ? Math.round(next * 100) / 100 : Math.round(next));
        });
        const what = { all: 'All rates', base: 'Base fares', perMile: 'Per mile rates', hourly: 'Hourly rates' }[k];
        toast(`${what} ${sign > 0 ? 'raised' : 'lowered'} by ${pct ? n + '%' : '$' + n}. Press Save to keep them.`);
      };
      const hu = $('#rs-hadj-up', v); if (hu) hu.onclick = () => hadj(1);
      const hd = $('#rs-hadj-down', v); if (hd) hd.onclick = () => hadj(-1);
      $('#rs', v).onsubmit = async (e) => {
        e.preventDefault();
        const f = formData(e.target);
        const rates = {};
        for (const k of ['minHours', 'hourlyMiles', 'gratuityPct', 'taxPct', 'waitPerMin', 'longMiles', 'longPct']) rates[k] = f[k];
        rates.bags = {}; $$('[data-bags]', v).forEach((i) => { rates.bags[i.dataset.bags] = i.value; });
        rates.flatRates = readFlats();
        for (const k of ['base', 'perMile', 'minFare', 'hourly']) rates[k + 'By'] = {};
        $$('[data-rate]', v).forEach((i) => { rates[i.dataset.rate + 'By'][i.dataset.type] = i.value; });
        const policy = { editHours: f.pol_editHours, cancelHours: f.pol_cancelHours, cancelFeePct: f.pol_cancelFeePct, waitAirport: f.pol_waitAirport, waitOther: f.pol_waitOther, noShowFeePct: f.pol_noShowFeePct, chargeWhen: f.pol_chargeWhen, chargeHours: f.pol_chargeHours };
        await busy($('button[type=submit]', e.target), async () => {
          try {
            const res = await api('dispatch.saveSettings', { name: f.name, color: f.color, pageStyle: f.pageStyle, tagline: f.tagline, domain: f.domain, adsTag: f.adsTag, gaTag: f.gaTag, gReviews: !!f.gReviews, gPlace: f.gPlace || '', phone: f.phone, email: f.email, rates, policy, terms: f.terms, payOptions: { card: !!f.payCard, cash: !!f.payCash }, payDeadline: !!f.payDeadline, watchReminders: f.watchName && f.watchPhone ? [{ name: f.watchName, phone: f.watchPhone, minutes: f.watchMin }] : [] });
            setSession({ ...session, company: { ...session.company, ...res.company } });
            toast('Saved.'); draw();
          } catch (err) { showErr($('#rs-err', v), err); }
        });
      };
    }

    // Authorize.net or PayPal: the company's own keys.
    function gwPanel(kind, g, replace) {
      const cur = g[kind], inUse = g.kind === kind && cur && cur.ready;
      if (kind === 'square') {
        if (inUse) return `<p><span class="pill s-on_board">Connected</span> Square${cur.hint ? `, ${esc(cur.hint)}` : ''}${cur.sandbox ? ' · <b>Test mode</b> (no real money)' : ''}. Card payments go to your Square account and from there to your bank.</p>
          <div class="row"><button class="btn" type="button" id="rs-sqgo">Connect a different Square account</button><button class="btn" type="button" id="rs-usestripe">Switch back to Stripe</button><a class="btn" href="https://squareup.com/dashboard" target="_blank" rel="noopener">Open Square</a></div>
          <p class="small faint">Cards saved before a switch need adding again; their charges say so on the trip.</p>`;
        if (!g.squareOn) return '<p class="muted">Square is not switched on for LimoRelay yet. Ask the LimoRelay team to turn it on.</p>';
        return `<p class="muted">Sign in to your Square account and allow LimoRelay to take card payments for you. Customers type their card in Square's secure card box, and every charge goes to your Square account. Square charges its own card fees; we take nothing.</p>
          <div><button class="btn primary" type="button" id="rs-sqgo">Connect Square</button></div>`;
      }
      const name = kind === 'authnet' ? 'Authorize.net' : 'PayPal';
      if (inUse && replace !== kind) return `<p><span class="pill s-on_board">Connected</span> ${name}${cur.hint ? `, ${kind === 'authnet' ? 'API Login ID' : 'Client ID'} ending ${esc(cur.hint)}` : ''}${cur.sandbox ? ' · <b>Test mode</b> (no real money)' : ''}.</p>
          <div class="row"><button class="btn" type="button" id="rs-gwreplace">Replace keys</button><button class="btn" type="button" id="rs-usestripe">Switch back to Stripe</button></div>
          <p class="small faint">Cards saved before a switch need adding again; their charges say so on the trip.</p>`;
      const help = kind === 'authnet'
        ? 'Find these in Authorize.net: Account, Settings, API Credentials &amp; Keys. Customer Information Manager (CIM) must be on in your Authorize.net account so cards can be saved for later charges.'
        : 'Find these at developer.paypal.com: Apps &amp; Credentials, your Live app (or Sandbox for testing). Your PayPal business account needs saved payments (vaulting) turned on.';
      return `<div class="stack" id="rs-gwform">
          <p class="small muted">${help}</p>
          <div class="grid2"><label class="field"><span>${kind === 'authnet' ? 'API Login ID' : 'Client ID'}</span><input data-gk="${kind === 'authnet' ? 'loginId' : 'clientId'}" class="mono" autocomplete="off" spellcheck="false"></label>
            <label class="field"><span>${kind === 'authnet' ? 'Transaction Key' : 'Secret'}</span><input data-gk="${kind === 'authnet' ? 'key' : 'secret'}" type="password" class="mono" autocomplete="new-password" spellcheck="false"></label></div>
          <label class="switch"><input type="checkbox" data-gk="sandbox"><span>Test mode (${kind === 'authnet' ? 'Authorize.net sandbox' : 'PayPal sandbox'} keys, no real money)</span></label>
          <p class="small faint">We check the keys with ${name} before saving. They are stored encrypted and never shown again.</p>
          <div id="rs-gwerr"></div><div><button class="btn primary" type="button" id="rs-gwgo">Connect ${name}</button></div></div>`;
    }
    function cardsPanel(c) {
      if (c.payMode === 'demo') return '<p class="muted">Card payments are simulated on this copy. Customers pay with a pretend card and nothing is charged.</p>';
      if (c.payMode === 'off') return `<p class="muted">Stripe is not switched on for LimoRelay yet. Pick another card service above, take cash to the office, or bill company accounts.</p>`;
      const st = c.stripe;
      if (st && st.ready) return `<p><span class="pill s-on_board">Connected</span> Card payments go to your own Stripe account and from there to your bank.</p><p class="small muted">Want customers to pay with <b>Cash App Pay</b> too? In Stripe, open Settings, Payment methods and turn on Cash App Pay. It then shows on the secure page next to the card, and it is charged and refunded like a card.</p><div><a class="btn" href="https://dashboard.stripe.com" target="_blank" rel="noopener">Open Stripe</a></div>`;
      if (!isAdmin) return '<p class="muted">Not set up yet. The company admin can connect Stripe here.</p>';
      return `<p class="muted">${st ? 'Stripe still needs a few details before customers can pay by card.' : 'Connect a Stripe account so customers save a card when they book and every charge goes straight to your bank. Stripe charges its own card fees; we take nothing.'}</p>
        <div><button class="btn primary" type="button" id="rs-stripe">${st ? 'Finish Stripe setup' : 'Connect Stripe'}</button></div>`;
    }

    async function drawTeam(v) {
      current = { poll: false };
      let team, perms, lock;
      try { [team, perms, lock] = await Promise.all([api('dispatch.team'), api('dispatch.staffPerms'), api('company.payLock')]); } catch (e) { return showErr(v, e); }
      const master = team.find((p) => p.master);
      const others = team.filter((p) => p.role === 'admin' && p.active && !p.master);
      const level = (p) => p.role === 'admin' ? 'admin' : perms.every((x) => !p.perms[x.key]) ? 'view' : 'dispatcher';
      const levelText = (p) => {
        const l = level(p);
        if (l === 'admin') return '<b>Admin</b><div class="small faint">Everything, including rates, pricing and the team</div>';
        if (l === 'view') return '<b>View only</b><div class="small faint">Sees the board and trips, can’t change anything</div>';
        const on = perms.filter((x) => p.perms[x.key]), off = perms.filter((x) => !p.perms[x.key]);
        const std = perms.every((x) => !!p.perms[x.key] === x.on);
        return `<b>Dispatcher${std ? '' : ' (custom)'}</b><div class="small faint">${off.length ? 'No ' + off.map((x) => x.label.toLowerCase()).join(', no ') : 'Everything except rates, pricing and the team'}</div>`;
      };
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Team</h1><p class="muted">Office staff who can use the dispatch board, and what each one is allowed to do.</p></div><button class="btn primary" type="button" id="tm-add">Add office staff</button></div>
        <section class="panel stack" id="tm-master" style="margin-bottom:16px"><h2>Master login</h2>
          <p class="small muted"><b>${esc(master ? master.name : 'No admin yet')}</b>${master ? ` (${esc(master.email)})` : ''} is the master login. Only the master can open payment settings (Card payments under Rates &amp; brand, and the LimoRelay membership under My account), and only after entering the payment PIN.</p>
          ${lock.isMaster ? `<p class="small">Payment PIN: ${lock.pinSet ? '<span class="pill s-on_board">Set</span>' : '<span class="pill unpaid">Not set yet</span>'}</p>
            <div class="row">${lock.pinSet ? '<button class="btn" type="button" id="tm-pin">Change PIN</button>' : '<button class="btn primary" type="button" id="tm-pin">Set payment PIN</button>'}
            ${others.length ? '<button class="btn" type="button" id="tm-hand">Make another admin the master</button>' : ''}</div>
            ${lock.pinSet ? '<p class="small faint">Forgot the PIN? <button class="linkbtn" type="button" id="tm-forgot">Reset it with your password</button></p>' : ''}` : '<p class="small faint">Ask the master login if you need a payment change.</p>'}
        </section>
        <div class="tablewrap"><table id="tm-table"><thead><tr><th>Name</th><th>Email (login)</th><th>Access level</th><th>Login</th></tr></thead><tbody>
        ${team.map((p) => `<tr class="click" data-id="${p.id}"><td><b>${esc(p.name)}</b>${p.master ? ' <span class="pill s-assigned">Master</span>' : ''}</td><td class="mono small" data-label="Email">${esc(p.email)}</td><td data-label="Access level" style="min-width:220px">${levelText(p)}</td><td data-label="Login">${p.active ? '<span class="pill s-on_board">Enabled</span>' : '<span class="pill off">Disabled</span>'}</td></tr>`).join('')}
        </tbody></table></div>
        <details class="panel" style="margin-top:16px"><summary><b>What each access level can do</b></summary>
          <ul class="small" style="margin:10px 0 0;padding-left:18px">
            <li><b>Admin</b>: everything, including rates, pricing, brand, texts plan, agent commission and this Team page.</li>
            <li><b>Dispatcher</b>: you pick from the list below. New dispatchers start with everything ticked except reports.</li>
            <li><b>View only</b>: sees the board, trips, calendar, quotes and flights. Can’t book, assign or change anything.</li>
          </ul>
          <ul class="small muted" style="margin:8px 0 0;padding-left:18px">${perms.map((x) => `<li>${esc(x.label)}${x.on ? '' : ' <span class="faint">(off for new dispatchers)</span>'}</li>`).join('')}</ul></details>`;
      const accessHtml = (p) => {
        const l = p ? level(p) : 'dispatcher', has = (k, d) => p ? !!p.perms[k] : d;
        return `<label class="field"><span>Access level</span><select id="pm-level">
            <option value="admin" ${l === 'admin' ? 'selected' : ''}>Admin: everything</option>
            <option value="dispatcher" ${l === 'dispatcher' ? 'selected' : ''}>Dispatcher: choose below</option>
            <option value="view" ${l === 'view' ? 'selected' : ''}>View only</option></select></label>
          <fieldset class="fs" id="pm-perms" ${l === 'dispatcher' ? '' : 'hidden'}><legend>This dispatcher can</legend>
            ${perms.map((x) => `<label class="check"><input type="checkbox" data-perm="${x.key}" ${has(x.key, x.on) ? 'checked' : ''}><span>${esc(x.label)}</span></label>`).join('')}</fieldset>`;
      };
      const setup = (m) => {
        const sel = $('#pm-level', m);
        sel.onchange = () => {
          $('#pm-perms', m).hidden = sel.value !== 'dispatcher';
          // Coming from View only: start from the standard ticks.
          const boxes = $$('[data-perm]', m);
          if (sel.value === 'dispatcher' && !boxes.some((c) => c.checked)) boxes.forEach((c) => { c.checked = perms.find((x) => x.key === c.dataset.perm).on; });
        };
      };
      const collect = (m) => {
        const l = $('#pm-level', m).value, perms2 = {};
        $$('[data-perm]', m).forEach((c) => { perms2[c.dataset.perm] = l === 'dispatcher' && c.checked; });
        return { role: l === 'admin' ? 'admin' : 'dispatcher', perms: perms2 };
      };
      const pinBtn = $('#tm-pin', v);
      if (pinBtn) pinBtn.onclick = () => {
        if (lock.pinSet) return changePinModal(() => drawTeam(v));
        const m = openModal({ title: 'Set payment PIN', body: '<div class="stack" id="sp-box"></div>' });
        payLocked($('#sp-box', m), 'Payment PIN', () => { closeModal(); drawTeam(v); });
      };
      const fg = $('#tm-forgot', v);
      if (fg) fg.onclick = () => forgotPinModal(() => drawTeam(v));
      const hand = $('#tm-hand', v);
      if (hand) hand.onclick = () => {
        const m = openModal({ title: 'Hand over the master login', body: `<div class="stack"><label class="field"><span>New master</span><select id="mh-to">${others.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.email)})</option>`).join('')}</select></label>
          <p class="small muted">They become the only one who can open payment settings. Your payment PIN is cleared and they choose their own.</p>
          <label class="field" style="max-width:220px"><span>Your payment PIN</span><input id="mh-pin" class="mono" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label><div id="mh-err"></div></div>`,
          footer: '<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="mh-go">Make master</button>' });
        $('[data-close]', m).onclick = closeModal;
        $('#mh-go', m).onclick = (e) => busy(e.currentTarget, async () => {
          try {
            const st = await api('company.payLock');
            if (!st.unlocked) await api('company.unlockPayments', { pin: $('#mh-pin', m).value });
            await api('dispatch.makeMaster', { id: $('#mh-to', m).value });
            closeModal(); toast('Master login handed over.'); drawTeam(v);
          } catch (err) { showErr($('#mh-err', m), err); }
        });
      };
      $('#tm-add', v).onclick = () => personModal({ title: 'Add office staff', person: null, method: 'dispatch.saveStaff', role: 'dispatcher', extra: accessHtml(null), setup, collect, done: () => drawTeam(v) });
      $$('tr[data-id]', v).forEach((r) => { r.onclick = () => { const p = team.find((x) => x.id === r.dataset.id); personModal({ title: `Edit ${p.name}`, person: p, method: 'dispatch.saveStaff', role: p.role, extra: p.id === session.user.id ? '<p class="small muted">You can’t change your own access level.</p>' : accessHtml(p), setup: p.id === session.user.id ? null : setup, collect: p.id === session.user.id ? null : collect, done: () => drawTeam(v) }); }; });
    }

    draw();
  }

  // ---- Platform owner -------------------------------------------------------
  function viewOwner() {
    let tab = 'companies';
    const draw = () => {
      const v = shell({ tabs: [{ key: 'companies', label: 'Companies' }, { key: 'sales', label: 'Sales' }, { key: 'contacts', label: 'Company list' }, { key: 'national', label: 'Nationwide booking' }, { key: 'billing', label: 'Billing' }, { key: 'connections', label: 'Connections' }], active: tab, onTab: (t) => { tab = t; draw(); } });
      ({ companies: drawCompanies, sales: drawSales, contacts: drawContacts, national: drawNational, billing: drawBilling, connections: drawConnections })[tab](v);
    };
    // Sales CRM: the limo companies LimoRelay is pitching. Goal: 2 per US city.
    const STAGE_LABEL = { new: 'New', contacted: 'Contacted', demo: 'Demo', signed: 'Signed', lost: 'Lost' };
    const STAGE_PILL = { new: 's-assigned', contacted: 's-confirmed', demo: 'unpaid', signed: 's-on_board', lost: 'off' };
    const ACT_LABEL = { note: 'Note', call: 'Call', email: 'Email', text: 'Text', meeting: 'Meeting', stage: 'Stage' };
    let salesView = 'list', salesF = { q: '', stage: '', city: '', due: false };
    async function drawSales(v) {
      current = { poll: false };
      let d, ser;
      try { [d, ser] = await Promise.all([api('owner.crm'), api('owner.salesSeries')]); d.series = ser; } catch (e) { return showErr(v, e); }
      const today = d.today;
      const count = (st) => d.prospects.filter((p) => p.stage === st).length;
      const isDue = (p) => p.followUpOn && p.followUpOn <= today && !['signed', 'lost'].includes(p.stage);
      const cityList = [...new Set(d.prospects.map((p) => p.city).filter(Boolean))].sort();
      const dayOf = (s) => new Date(s + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' });
      const met = d.cities.filter((c) => c.signed >= d.goal).length;
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Sales</h1><p class="muted">Limo companies you are talking to. Goal: ${d.goal} member companies in every city.</p></div>
          <div class="row"><button class="btn primary" type="button" id="sl-add">Add company</button><button class="btn" type="button" id="sl-imp">Import spreadsheet</button><button class="btn" type="button" id="sl-csv">Download CSV</button></div></div>
        <div class="tiles" style="margin-bottom:12px">
          <div class="tile"><span class="label">Follow up today</span><b class="${d.due ? 'bad' : ''}">${d.due}</b></div>
          ${d.stages.map((st) => `<div class="tile"><span class="label">${STAGE_LABEL[st]}</span><b>${count(st)}</b></div>`).join('')}
          <div class="tile"><span class="label">Cities at goal</span><b>${met} of ${d.cities.length}</b></div></div>
        <label class="switch" style="margin-bottom:14px"><input type="checkbox" id="sl-digest" ${d.digest ? 'checked' : ''}><span>Email me each morning (8 AM Pacific) with the companies to follow up with that day</span></label>
        <details class="card" id="sl-ads" style="margin-bottom:14px;padding:10px 14px"><summary><b>Google Ads</b> <span class="small muted">${d.ads && d.ads.on ? `On · ${esc(d.ads.tagId)}` : 'Off'}</span></summary>
          <form id="sl-adsf" class="stack" style="margin-top:10px" novalidate>
            <p class="small muted" style="margin:0">The Google tag runs on the LimoRelay home page. Each company sign-up counts as one conversion. Passenger bookings are not counted here. Companies that come from an ad show <b>Google Ads</b> as their source.</p>
            <label class="switch"><input type="checkbox" name="on" ${d.ads && d.ads.on ? 'checked' : ''}><span>Send sign-ups to Google Ads</span></label>
            <div class="grid2"><label class="field"><span>Tag ID</span><input name="tagId" class="mono" placeholder="AW-123456789" value="${esc((d.ads && d.ads.tagId) || '')}"></label>
              <label class="field"><span>Sign-up conversion label</span><input name="label" class="mono" placeholder="AbCdEf123" value="${esc((d.ads && d.ads.label) || '')}"><span class="hint">In Google Ads: Goals > Conversions > Sign-up > Tag setup. It is the part after the slash in send_to.</span></label></div>
            <div id="sl-adserr"></div>
            <div><button class="btn primary" type="submit">Save</button></div>
          </form></details>
        <div class="row" style="gap:10px;margin:-4px 0 14px;flex-wrap:wrap"><label class="switch"><input type="checkbox" id="sl-series" ${d.series && d.series.on ? 'checked' : ''}><span>After my first email, send 2 follow-up emails by themselves (stops when you log a call or note, or change the stage)</span></label><button class="linkbtn small" type="button" id="sl-seriesedit">Edit the emails</button></div>
        <div class="subtabs"><button type="button" data-sv="list" aria-pressed="${salesView === 'list'}">Companies</button><button type="button" data-sv="cities" aria-pressed="${salesView === 'cities'}">Cities</button></div>
        <div id="sl-body"></div>`;
      const body = $('#sl-body', v);
      const drawList = () => {
        const q = salesF.q.toLowerCase();
        const rows = d.prospects.filter((p) => (!salesF.stage || p.stage === salesF.stage) && (!salesF.city || p.city === salesF.city) && (!salesF.due || isDue(p))
          && (!q || [p.company, p.contact, p.email, p.phone, p.city].join(' ').toLowerCase().includes(q)))
          .sort((a, b) => (isDue(b) - isDue(a)) || String(a.followUpOn || '9').localeCompare(String(b.followUpOn || '9')) || String(b.lastAt).localeCompare(String(a.lastAt)));
        body.innerHTML = `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">
            <input class="input" id="sl-q" placeholder="Search name, city, email, phone" value="${esc(salesF.q)}" style="flex:1;min-width:200px">
            <select class="input" id="sl-st" style="width:auto"><option value="">All stages</option>${d.stages.map((st) => `<option value="${st}" ${salesF.stage === st ? 'selected' : ''}>${STAGE_LABEL[st]}</option>`).join('')}</select>
            <select class="input" id="sl-city" style="width:auto"><option value="">All cities</option>${cityList.map((c) => `<option ${salesF.city === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
            <label class="row small" style="gap:6px"><input type="checkbox" id="sl-due" ${salesF.due ? 'checked' : ''}> Follow up today</label></div>
          <div class="tablewrap"><table><thead><tr><th>Company</th><th>City</th><th>Stage</th><th>Follow up</th><th>Phone</th><th>Last activity</th></tr></thead><tbody>
          ${rows.map((p) => `<tr class="click" data-pid="${p.id}"><td data-label="Company"><b>${esc(p.company)}</b>${p.contact ? `<br><span class="small muted">${esc(p.contact)}</span>` : ''}</td><td class="small">${esc(p.city) || '<span class="faint">None</span>'}</td>
            <td><span class="pill ${STAGE_PILL[p.stage]}">${STAGE_LABEL[p.stage]}</span></td>
            <td class="small">${p.followUpOn && !['signed', 'lost'].includes(p.stage) ? `<span class="${isDue(p) ? 'bad' : ''}"><b>${esc(dayOf(p.followUpOn))}</b></span>${p.followUpNote ? `<br><span class="muted">${esc(p.followUpNote)}</span>` : ''}` : '<span class="faint">None</span>'}</td>
            <td class="nowrap small">${p.phone ? `<a href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}" data-stop>${esc(fmtPhone(p.phone))}</a>` : ''}</td>
            <td class="small">${esc(fmtDate(p.lastAt))}</td></tr>`).join('') || `<tr><td colspan="6" class="faint">${d.prospects.length ? 'No company matches.' : 'No companies yet. Press Add company or Import spreadsheet.'}</td></tr>`}
          </tbody></table></div>`;
        const q2 = $('#sl-q', body);
        q2.oninput = () => { salesF.q = q2.value; const pos = q2.selectionStart; drawList(); const n = $('#sl-q', body); n.focus(); n.setSelectionRange(pos, pos); };
        $('#sl-st', body).onchange = (e) => { salesF.stage = e.target.value; drawList(); };
        $('#sl-city', body).onchange = (e) => { salesF.city = e.target.value; drawList(); };
        $('#sl-due', body).onchange = (e) => { salesF.due = e.target.checked; drawList(); };
        $$('[data-stop]', body).forEach((a) => { a.onclick = (e) => e.stopPropagation(); });
        $$('tr[data-pid]', body).forEach((r) => { r.onclick = () => prospectModal(d.prospects.find((p) => p.id === r.dataset.pid)); });
      };
      const drawCities = () => {
        body.innerHTML = `<p class="small muted" style="margin:0 0 10px">Member companies count from the city they signed up with. Open a city to see its companies.</p>
          <div class="tablewrap"><table><thead><tr><th>City</th><th>Member companies</th><th>Goal</th><th class="r">Still talking to</th></tr></thead><tbody>
          ${d.cities.map((c) => `<tr class="click" data-city="${esc(c.city)}"><td><b>${esc(c.city)}</b></td><td class="small">${c.members.map(esc).join(', ') || '<span class="faint">None yet</span>'}</td>
            <td>${c.signed >= d.goal ? '<span class="pill s-on_board">Goal met</span>' : `<span class="pill unpaid">Need ${d.goal - c.signed} more</span>`}</td><td class="r num">${c.open}</td></tr>`).join('') || '<tr><td colspan="4" class="faint">No cities yet.</td></tr>'}
          </tbody></table></div>`;
        $$('tr[data-city]', body).forEach((r) => { r.onclick = () => { salesF = { q: '', stage: '', city: cityList.find((c) => c.toLowerCase().split(',')[0] === r.dataset.city.toLowerCase().split(',')[0]) || '', due: false }; salesView = 'list'; drawSales(v); }; });
      };
      (salesView === 'cities' ? drawCities : drawList)();
      $$('[data-sv]', v).forEach((b) => { b.onclick = () => { salesView = b.dataset.sv; drawSales(v); }; });
      $('#sl-adsf', v).onsubmit = (e) => { e.preventDefault(); busy($('button[type=submit]', e.target), async () => { const f = formData(e.target); try { const r = await api('owner.adsSettings', { on: e.target.elements.on.checked, tagId: f.tagId, label: f.label }); toast(r.on ? 'Google Ads saved.' : 'Google Ads is off.'); $('#sl-adserr', v).innerHTML = ''; $('#sl-ads summary .muted', v).textContent = r.on ? `On · ${r.tagId}` : 'Off'; } catch (err) { showErr($('#sl-adserr', v), err); } }); };
      $('#sl-digest', v).onchange = async (e) => { try { await api('owner.crmSettings', { digest: e.target.checked }); toast(e.target.checked ? 'Morning email on.' : 'Morning email off.'); } catch (err) { toast(err.message, true); } };
      const saveSeries = (on, steps) => api('owner.saveSalesSeries', { on, steps });
      $('#sl-series', v).onchange = async (e) => { try { d.series = await saveSeries(e.target.checked, d.series.steps); toast(e.target.checked ? 'Follow-up emails on.' : 'Follow-up emails off.'); } catch (err) { e.target.checked = !e.target.checked; toast(err.message, true); } };
      $('#sl-seriesedit', v).onclick = () => {
        const m = openModal({ title: 'Follow-up emails', wide: true, body: `<form id="ss-f" class="stack" novalidate><p class="small muted" style="margin:0">Days are counted from your first email. {first} = contact's first name, {company} = their company, {me} = your name.</p>
            ${d.series.steps.map((st, i) => `<section class="panel stack" style="gap:8px"><b>Email ${i + 2}</b><label class="field"><span>Days after the first email</span><input data-k="days" data-i="${i}" type="number" min="1" max="60" value="${st.days}"></label>
              <label class="field"><span>Subject</span><input data-k="subject" data-i="${i}" value="${esc(st.subject)}"></label><label class="field"><span>Email text</span><textarea data-k="body" data-i="${i}" rows="7">${esc(st.body)}</textarea></label></section>`).join('')}
            <div id="ss-err"></div></form>`, footer: '<span class="grow"></span><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="ss-save">Save</button>' });
        $('[data-close]', m).onclick = closeModal;
        $('#ss-save', m).onclick = (e) => busy(e.currentTarget, async () => {
          const steps = d.series.steps.map((st) => ({ ...st }));
          $$('[data-k]', m).forEach((el) => { steps[+el.dataset.i][el.dataset.k] = el.value; });
          try { d.series = await saveSeries(d.series.on, steps); closeModal(); toast('Saved.'); } catch (err) { showErr($('#ss-err', m), err); }
        });
      };
      $('#sl-add', v).onclick = () => prospectModal(null);
      $('#sl-imp', v).onclick = () => importProspects();
      $('#sl-csv', v).onclick = () => {
        const q = (x) => { x = x == null ? '' : String(x); return /[",\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
        const rows = [['Company', 'Contact', 'Email', 'Phone', 'City', 'Fleet', 'Website', 'Stage', 'Follow up', 'Follow-up note', 'Source', 'Added'], ...d.prospects.map((p) => [p.company, p.contact, p.email, fmtPhone(p.phone), p.city, p.fleet, p.website, STAGE_LABEL[p.stage], p.followUpOn, p.followUpNote, p.source, (p.createdAt || '').slice(0, 10)])];
        saveFile('limorelay-sales.csv', rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
      };
      const addDays = (n) => { const x = new Date(today + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
      function prospectModal(p) {
        const isNew = !p; p = p || { company: '', contact: '', email: '', phone: '', city: salesF.city || '', fleet: '', website: '', stage: 'new', followUpOn: '', followUpNote: '', activity: [] };
        const actHtml = (list) => list.length ? list.map((x) => `<li class="stack" style="gap:2px;padding:8px 0;border-top:1px solid var(--line)"><div class="spread small"><span><span class="pill ${x.kind === 'stage' ? 'off' : 's-confirmed'}">${ACT_LABEL[x.kind] || 'Note'}</span> <span class="muted">${esc(fmtDT(x.at))} · ${esc(x.by || '')}</span></span>${x.kind === 'stage' ? '' : `<button class="linkbtn small" type="button" data-rmact="${x.id}">Remove</button>`}</div><div class="small" style="white-space:pre-wrap">${esc(x.text)}</div></li>`).join('') : '<li class="faint small">Nothing logged yet.</li>';
        const m = openModal({ title: isNew ? 'Add company' : p.company, wide: true, body: `<form id="pf" class="stack" novalidate>
            <div class="grid2"><label class="field"><span>Company name</span><input name="company" value="${esc(p.company)}" maxlength="100"></label>
              <label class="field"><span>Contact person</span><input name="contact" value="${esc(p.contact)}" maxlength="80"></label></div>
            <div class="grid2"><label class="field"><span>Email</span><input name="email" type="email" value="${esc(p.email)}"></label>
              <label class="field"><span>Phone</span><input name="phone" type="tel" value="${esc(p.phone)}"></label></div>
            <div class="grid2"><label class="field"><span>City</span><input name="city" value="${esc(p.city)}" placeholder="Portland, OR"></label>
              <label class="field"><span>Fleet size</span><input name="fleet" value="${esc(p.fleet)}" placeholder="12 cars"></label></div>
            <div class="grid2"><label class="field"><span>Website</span><input name="website" value="${esc(p.website)}" placeholder="example.com"></label>
              <label class="field"><span>Stage</span><select name="stage">${d.stages.map((st) => `<option value="${st}" ${p.stage === st ? 'selected' : ''}>${STAGE_LABEL[st]}</option>`).join('')}</select></label></div>
            <div class="grid2"><label class="field"><span>Follow up on</span><input name="followUpOn" type="date" value="${esc(p.followUpOn)}"><span class="hint">${[['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]].map(([l, n]) => `<button class="linkbtn" type="button" data-fu="${n}">${l}</button>`).join(' · ')} · <button class="linkbtn" type="button" data-fu="0">None</button></span></label>
              <label class="field"><span>What to do then</span><input name="followUpNote" value="${esc(p.followUpNote)}" maxlength="200" placeholder="Call about a demo"></label></div>
            ${isNew ? '<label class="field"><span>Notes</span><textarea name="note" rows="3"></textarea></label>' : ''}
            <div id="pf-err"></div></form>
          ${isNew ? '' : `<section class="stack" style="margin-top:18px;gap:8px"><div class="spread"><h3 style="margin:0">Activity</h3>${p.website ? `<a class="small" href="${esc(/^https?:/.test(p.website) ? p.website : 'https://' + p.website)}" target="_blank" rel="noopener">Open website</a>` : ''}</div>
            <div class="row" style="gap:8px;align-items:flex-start;flex-wrap:wrap"><select class="input" id="pa-kind" style="width:auto">${['call', 'note', 'email', 'text', 'meeting'].map((k) => `<option value="${k}">${ACT_LABEL[k]}</option>`).join('')}</select>
              <textarea class="input" id="pa-text" rows="2" placeholder="What happened? e.g. Spoke to the owner, wants a demo Friday" style="flex:1;min-width:220px"></textarea><button class="btn" type="button" id="pa-add">Add</button></div>
            <p class="small faint" style="margin:0">Added ${esc(fmtDate(p.createdAt))} · ${esc(p.source || '')}${p.ad ? esc([p.ad.term ? `keyword “${p.ad.term}”` : '', p.ad.gclid ? 'ad click' : ''].filter(Boolean).map((x) => ' · ' + x).join('')) : ''}</p>
            <ul class="stack" id="pa-list" style="list-style:none;margin:0;padding:0;gap:0">${actHtml(p.activity)}</ul></section>`}`,
          footer: `${isNew ? '' : '<button class="btn danger" type="button" id="pf-del">Delete</button>'}${!isNew && p.email ? '<button class="btn" type="button" id="pf-mail">Send email</button>' : ''}<span class="grow"></span><button class="btn" type="button" data-close>Close</button><button class="btn primary" type="button" id="pf-save">Save</button>` });
        $('[data-close]', m).onclick = closeModal;
        const form = $('#pf', m);
        $$('[data-fu]', m).forEach((b) => { b.onclick = () => { form.followUpOn.value = +b.dataset.fu ? addDays(+b.dataset.fu) : ''; if (!+b.dataset.fu) form.followUpNote.value = ''; }; });
        $('#pf-save', m).onclick = (e) => busy(e.currentTarget, async () => {
          try { await api('owner.saveProspect', { ...formData(form), id: p.id }); closeModal(); toast(isNew ? 'Company added.' : 'Saved.'); drawSales(v); } catch (err) { showErr($('#pf-err', m), err); }
        });
        if (isNew) return;
        const wire = () => $$('[data-rmact]', m).forEach((b) => { b.onclick = async () => { if (!confirm('Remove this note?')) return; try { p = await api('owner.prospectNote', { id: p.id, noteId: b.dataset.rmact, remove: true }); $('#pa-list', m).innerHTML = actHtml(p.activity); wire(); } catch (err) { toast(err.message, true); } }; });
        wire();
        $('#pa-add', m).onclick = (e) => busy(e.currentTarget, async () => {
          try { p = await api('owner.prospectNote', { id: p.id, kind: $('#pa-kind', m).value, text: $('#pa-text', m).value }); $('#pa-text', m).value = ''; $('#pa-list', m).innerHTML = actHtml(p.activity); wire(); form.stage.value = p.stage; toast('Added.'); drawSales(v); }
          catch (err) { toast(err.message, true); }
        });
        $('#pf-del', m).onclick = async () => { if (!confirm(`Delete ${p.company} from your sales list?`)) return; try { await api('owner.deleteProspect', { id: p.id }); closeModal(); toast('Deleted.'); drawSales(v); } catch (err) { toast(err.message, true); } };
        const mb = $('#pf-mail', m); if (mb) mb.onclick = () => emailModal(p);
      }
      function emailModal(p) {
        const first = String(p.contact || '').trim().split(/\s+/)[0];
        const me = session.user;
        const text = `Hi ${first || 'there'},\n\nI run LimoRelay (limorelay.com). It is free booking and dispatch software for limo companies: your own online booking page, a dispatch board, a driver app, and a network to share rides with other companies.\n\nThere is no monthly fee. You only pay 5 cents for each text you send.\n\nCan I show you how it works in 15 minutes this week?\n\n${me.name}\nLimoRelay${me.phone ? '\n' + fmtPhone(me.phone) : ''}`;
        const m = openModal({ title: `Email ${p.company}`, wide: true, body: `<form id="pm" class="stack" novalidate>
            <p class="small muted" style="margin:0">To ${esc(p.email)}. Sent from LimoRelay. Replies go to ${esc(me.email)}.</p>
            <label class="field"><span>Subject</span><input name="subject" maxlength="120" value="${esc(`Free booking and dispatch software for ${p.company}`)}"></label>
            <label class="field"><span>Email text</span><textarea name="body" rows="12">${esc(text)}</textarea></label>
            <label class="row small" style="gap:6px"><input type="checkbox" id="pm-fu" checked> Remind me to follow up in 3 days</label>
            <div id="pm-err"></div></form>`,
          footer: '<span class="grow"></span><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="pm-send">Send email</button>' });
        $('[data-close]', m).onclick = closeModal;
        $('#pm-send', m).onclick = (e) => busy(e.currentTarget, async () => {
          try { await api('owner.prospectEmail', { ...formData($('#pm', m)), id: p.id, ...($('#pm-fu', m).checked ? { followUpOn: addDays(3), followUpNote: 'Check for a reply to my email' } : {}) }); closeModal(); toast(`Email sent to ${p.email}.`); drawSales(v); }
          catch (err) { showErr($('#pm-err', m), err); }
        });
      }
      function importProspects() {
        const ALIAS = { company: 'company', companyname: 'company', business: 'company', businessname: 'company', name: 'company', operator: 'company',
          contact: 'contact', contactname: 'contact', owner: 'contact', person: 'contact', firstname: 'contact', email: 'email', emailaddress: 'email', mail: 'email',
          phone: 'phone', phonenumber: 'phone', mobile: 'phone', cell: 'phone', telephone: 'phone', tel: 'phone', city: 'city', location: 'city', market: 'city', state: 'state', st: 'state',
          fleet: 'fleet', fleetsize: 'fleet', vehicles: 'fleet', cars: 'fleet', website: 'website', web: 'website', url: 'website', site: 'website', stage: 'stage', status: 'stage', notes: 'note', note: 'note', comments: 'note', source: 'source' };
        let rows = [];
        const m = openModal({ title: 'Import companies', body: `<div class="stack"><p class="small muted">Choose an Excel (.xlsx) or CSV file with one company per row and a header row. We read columns named Company, Contact, Email, Phone, City, State, Fleet, Website, Stage and Notes. Companies already in your list are skipped.</p>
            <div class="row"><label class="btn sm primary"><input type="file" id="ip-file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>Choose Excel or CSV file</label><span class="small faint" id="ip-name"></span></div>
            <div id="ip-out"></div></div>`, footer: '<span class="grow"></span><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="ip-go" disabled>Add companies</button>' });
        $('[data-close]', m).onclick = closeModal;
        $('#ip-file', m).onchange = async (e) => {
          const f = e.target.files[0]; if (!f) return;
          $('#ip-name', m).textContent = f.name; const out = $('#ip-out', m); out.innerHTML = '';
          try {
            const grid = /\.xlsx$/i.test(f.name) ? (await readXlsx(await f.arrayBuffer())).map((r) => [...r].map((c) => (c ? c.val : ''))) : parseCsv((await f.text()).replace(/^﻿/, ''));
            const g = grid.filter((r) => r && r.some((x) => String(x || '').trim()));
            if (g.length < 2) throw new Error('The file needs a header row and at least one company.');
            const keys = g[0].map((h) => ALIAS[String(h || '').toLowerCase().replace(/[^a-z]/g, '')] || null);
            if (!keys.includes('company')) throw new Error('Couldn\'t find the company name column. Name it "Company".');
            rows = g.slice(1).map((r) => { const o = {}; keys.forEach((k, i) => { const val = String(r[i] == null ? '' : r[i]).trim(); if (k && val && !o[k]) o[k] = val; }); if (o.state) o.city = o.city ? `${o.city}, ${o.state}` : ''; delete o.state; return o; }).filter((o) => o.company);
            out.innerHTML = `<div class="note">${rows.length} compan${rows.length === 1 ? 'y' : 'ies'} found. Columns used: ${keys.map((k, i) => k ? esc(g[0][i]) : null).filter(Boolean).join(', ')}.</div>`;
            $('#ip-go', m).disabled = !rows.length;
          } catch (err) { showErr(out, err); $('#ip-go', m).disabled = true; }
        };
        $('#ip-go', m).onclick = (e) => busy(e.currentTarget, async () => {
          try { const r = await api('owner.importProspects', { rows }); closeModal(); toast(`${r.added} added${r.skipped ? `, ${r.skipped} skipped (already in your list or no name)` : ''}.`); drawSales(v); }
          catch (err) { showErr($('#ip-out', m), err); }
        });
      }
    }
    // A plain list of every company on LimoRelay: name, email, company phone.
    async function drawContacts(v) {
      current = { poll: false };
      let list;
      try { list = (await api('owner.companies')).filter((c) => !c.house).sort((x, y) => x.name.localeCompare(y.name)); } catch (e) { return showErr(v, e); }
      const rows = list.map((c) => ({ name: c.name, email: c.email || c.adminEmail || '', phone: c.phone || c.adminPhone || '' }));
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Company list</h1><p class="muted">${rows.length} compan${rows.length === 1 ? 'y' : 'ies'} on LimoRelay.</p></div><button class="btn" type="button" id="cl-csv">Download CSV</button></div>
        <div class="tablewrap"><table><thead><tr><th>Company</th><th>Email</th><th>Company phone</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td><b>${esc(r.name)}</b></td><td>${r.email ? `<a class="mono small" href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : '<span class="faint">None</span>'}</td><td class="nowrap">${r.phone ? `<a href="tel:${esc(r.phone.replace(/[^\d+]/g, ''))}">${esc(fmtPhone(r.phone))}</a>` : '<span class="faint">None</span>'}</td></tr>`).join('') || '<tr><td colspan="3" class="faint">No companies yet.</td></tr>'}
        </tbody></table></div>`;
      const q = (x) => /[",\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
      $('#cl-csv', v).onclick = () => saveFile('limorelay-companies.csv', [['Company', 'Email', 'Company phone'], ...rows.map((r) => [r.name, r.email, fmtPhone(r.phone)])].map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
    }
    // booking.limorelay.com: LimoRelay's own booking page for every US city.
    async function drawNational(v) {
      current = { poll: false };
      let n;
      try { n = await api('owner.national'); } catch (e) { return showErr(v, e); }
      const site = 'booking.limorelay.com';
      const how = `<section class="panel stack" style="margin-top:16px" id="nb-how"><h2>How it works</h2><ol class="stack small" style="gap:6px;margin:0;padding-left:20px">
          <li>A passenger books any US city on <b>${site}</b>. The card is charged by LimoRelay (connect LimoRelay's own Stripe in the LimoRelay dispatch office, Connections).</li>
          <li>The ride goes straight to a LimoRelay company that serves the pickup city and runs that car. With two companies in a city, they take turns.</li>
          <li>The company has ${n.answerMin || 15} minutes to accept. If it passes or doesn't answer, the next company in that city gets it. The company that drives keeps the fare less your commission (Network balances).</li>
          <li>If no company covers the city, or every one passes, LimoRelay dispatch and you get an <b>urgent</b> email, notification and Board alert to place the ride by hand.</li></ol></section>`;
      const form = (set) => `<form id="nb-form" class="panel stack" novalidate style="max-width:640px"><h2>${set ? 'Settings' : 'Set up the nationwide booking site'}</h2>
          ${set ? '' : `<p class="small muted">This makes a LimoRelay dispatch office with its own login. It has no cars: it only places rides with your member companies and watches for ones nobody takes.</p>
          <div class="grid2"><label class="field"><span>Who runs LimoRelay dispatch</span><input name="adminName" id="nb-name" value="${esc(session.user.name || '')}"></label>
          <label class="field"><span>Their login email</span><input name="adminEmail" id="nb-email" type="email" placeholder="dispatch@limorelay.com"><span class="hint">Must be different from your owner login. Urgent alerts go here too.</span></label></div>
          <label class="field"><span>Phone shown on the booking page</span><input name="phone" id="nb-phone" type="tel"></label>`}
          <div class="grid2"><label class="field"><span>LimoRelay commission</span><input name="commission" id="nb-pct" type="number" min="0" max="50" step="0.5" value="${esc(n.commission)}"><span class="hint">% of the fare you keep. The company that drives gets the rest.</span></label>
          <label class="field"><span>Minutes a company has to accept</span><input name="answerMin" id="nb-min" type="number" min="5" max="240" value="${esc(n.answerMin)}"></label></div>
          <div id="nb-err"></div><div><button class="btn primary" type="submit" id="nb-save">${set ? 'Save' : 'Set it up'}</button></div></form>`;
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Nationwide booking</h1><p class="muted">One booking site for every US city. Rides go to your member companies automatically.</p></div></div>
        ${n.set ? `<div class="tiles" style="margin-bottom:16px"><div class="tile"><span class="label">Booking page</span><b><a href="#book.${esc(n.slug)}">${site}</a></b><span class="small faint">Until the domain is added: limorelay.com/#book.${esc(n.slug)}</span></div>
          <div class="tile"><span class="label">Bookings</span><b>${n.bookings}</b></div><div class="tile"><span class="label">Need a company now</span><b class="${n.urgent ? 'bad' : ''}">${n.urgent}</b></div>
          <div class="tile"><span class="label">LimoRelay dispatch login</span><b class="small">${esc(n.adminEmail)}</b></div></div>
          <p class="small muted">Cities covered by member companies: ${n.cities.length ? n.cities.map(esc).join(', ') : 'none yet'}.</p>` : ''}
        ${form(n.set)}${how}
        <section class="panel stack" style="margin-top:16px"><h2>Turn on ${site}</h2><ol class="stack small" style="gap:6px;margin:0;padding-left:20px">
          <li>Render: open the livery service, Settings, Custom Domains, Add, type <span class="mono">${site}</span>.</li>
          <li>GoDaddy: DNS for limorelay.com, Add record: Type <b>CNAME</b>, Name <span class="mono">booking</span>, Value <span class="mono">livery-9xtm.onrender.com</span>.</li>
          <li>Back in Render, wait for it to say Verified and Certificate issued.</li></ol></section>`;
      $('#nb-form', v).onsubmit = (e) => { e.preventDefault(); busy($('#nb-save', v), async () => {
        const err = $('#nb-err', v); err.innerHTML = '';
        try {
          const r = await api('owner.saveNational', formData($('#nb-form', v)));
          toast(n.set ? 'Saved.' : r.emailOn ? `Set up. A login email went to ${r.adminEmail}.` : 'Set up.');
          if (r.loginLink) prompt('Email is off, so send this login link yourself:', r.loginLink);
          drawNational(v);
        } catch (x) { showErr(err, x); }
      }); };
    }
    // Which outside services are real. Keys live in the host's settings, never here.
    async function drawConnections(v) {
      current = { poll: false };
      let st;
      if (DEMO) st = { demo: true, sms: { service: 'Twilio' }, email: { service: 'Resend' }, cards: { service: 'Stripe' }, maps: { service: 'Google Maps' }, flights: { service: 'FlightAware AeroAPI' } };
      else { try { st = await api('owner.connections'); } catch (e) { return showErr(v, e); } }
      const rows = [
        ['sms', 'Texts to passengers and drivers, and their replies (Inbox)', 'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM', (x) => [x.from ? `From ${esc(x.from)}` : '', st.publicUrl ? `For replies, set the number’s “A message comes in” webhook (HTTP POST) to <span class="mono">${esc(st.publicUrl)}twilio/sms</span>` : ''].filter(Boolean).join('<br>')],
        ['email', 'Emails: confirmations, receipts, quotes, invoices', 'RESEND_API_KEY, EMAIL_FROM', (x) => x.from ? `From ${esc(x.from)}` : ''],
        ['cards', 'Card payments (cards on file)', 'STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET', (x) => x.mode ? `${x.mode === 'live' ? 'Live mode, real charges' : 'Test mode, no real charges'}${x.webhook ? ' · webhook on' : ''}` : ''],
        ['maps', 'Real distances, drive times and address search', 'GOOGLE_MAPS_API_KEY', (x) => x.on ? `${x.routes} routes saved` : ''],
        ['flights', 'Live flight status and delays', 'FLIGHTAWARE_API_KEY', (x) => x.on ? `${x.tracked} flights checked` : ''],
      ];
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Connections</h1><p class="muted">${st.demo ? 'This demo runs in your browser, so every service is simulated.' : 'Each service switches on when its key is added in your host’s settings (Render, Environment). Keys are never shown here.'}</p></div></div>
        <div class="tablewrap"><table><thead><tr><th>Service</th><th>Used for</th><th>Status</th><th>Settings to add</th></tr></thead><tbody>
        ${rows.map(([k, label, keys, more]) => { const x = st[k] || {}; return `<tr><td><b>${esc(x.service || k)}</b></td><td>${label}</td><td>${x.on ? '<span class="pill s-on_board">On</span>' : '<span class="pill s-confirmed">Simulated</span>'}${more(x) ? `<div class="small faint">${more(x)}</div>` : ''}</td><td class="mono small">${keys}</td></tr>`; }).join('')}
        </tbody></table></div>
        <section class="panel stack" style="margin-top:16px"><h2>Test emails</h2><p class="small muted">Sends one email now, so you can check it arrives.</p>
          <form id="te-form" class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end" novalidate><label class="field" style="flex:1;min-width:220px;margin:0"><span>Send to</span><input name="to" type="email" id="te-to" value="${esc(session.user.email)}"></label><button class="btn primary" type="submit" id="te-send">Send test email</button></form>
          <p class="small" id="te-out" role="status"></p></section>
        <section class="panel stack" style="margin-top:16px"><h2>Test texts</h2><p class="small muted">Sends one text now and asks Twilio whether it was delivered.</p>
          <form id="ts-form" class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end" novalidate><label class="field" style="flex:1;min-width:220px;margin:0"><span>Mobile number</span><input name="to" type="tel" id="ts-to" placeholder="(206) 555-0123" value="${esc(session.user.phone || '')}"></label><button class="btn primary" type="submit" id="ts-send">Send test text</button></form>
          <p class="small" id="ts-out" role="status"></p></section>
        <p class="small faint" style="margin-top:12px">Step-by-step setup for each one is in DEPLOY.md, under “Switching on real services”.</p>`;
      $('#te-form', v).onsubmit = (e) => { e.preventDefault(); const out = $('#te-out', v); busy($('#te-send', v), async () => {
        if (st.demo) { out.textContent = 'This demo runs in your browser, so no email is sent. On limorelay.com this button sends a real one.'; return; }
        try {
          const r = await api('owner.testEmail', { to: $('#te-to', v).value });
          out.innerHTML = r.status === 'sent' ? `<b>Sent to ${esc(r.to)}.</b> Check that inbox (and its spam folder).`
            : r.status === 'off' ? 'Emails are not switched on: add RESEND_API_KEY and EMAIL_FROM in Render, Environment, then try again.'
            : `<b>Resend did not send it.</b> ${esc(r.error || r.status)}`;
        } catch (err) { out.textContent = err.message; }
      }); };
      $('#ts-form', v).onsubmit = (e) => { e.preventDefault(); const out = $('#ts-out', v); busy($('#ts-send', v), async () => {
        if (st.demo) { out.textContent = 'This demo runs in your browser, so no text is sent. On limorelay.com this button sends a real one.'; return; }
        out.textContent = 'Sending and checking with Twilio…';
        try {
          const r = await api('owner.testSms', { to: $('#ts-to', v).value });
          out.innerHTML = r.status === 'delivered' ? `<b>Delivered to ${esc(r.to)}.</b> Texts are working.`
            : r.status === 'off' ? 'Texts are not switched on: add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM in Render, Environment, then try again.'
            : ['queued', 'accepted', 'sending', 'sent'].includes(r.status) ? `<b>Twilio accepted it</b> (status: ${esc(r.status)}). Check your phone. If it doesn't arrive in a minute, open Twilio, Monitor, Messaging logs.`
            : `<b>Not delivered</b>${r.code ? ` (Twilio error ${esc(String(r.code))})` : ''}. ${esc(r.error || r.status)}`;
        } catch (err) { out.textContent = err.message; }
      }); };
    }

    async function drawCompanies(v) {
      let last = '', plans = null;
      async function refresh(silent) {
        let list, invoices, leads, pf;
        try { [list, invoices, plans, leads, pf] = await Promise.all([api('owner.companies'), api('owner.invoices'), api('owner.plans'), api('owner.leads'), api('owner.platform')]); } catch (e) { if (!silent) showErr(v, e); return; }
        const sig = JSON.stringify([list, invoices, plans, leads, pf]); if (sig === last) return; last = sig;
        const pending = list.filter((c) => c.status === 'pending');
        list = list.filter((c) => c.status !== 'pending');
        const active = list.filter((c) => c.status === 'active');
        const mrr = active.reduce((s, c) => s + (c.monthlyEquivalent || 0), 0);
        const textCost = list.reduce((s, c) => s + (c.texts.cost || 0), 0);
        const open = invoices.filter((i) => i.status === 'open').reduce((s, i) => s + i.total, 0);
        v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Companies on ${PLATFORM}</h1><p class="muted">Every limo company you host. Each one has its own logins, booking page, fleet and customers.</p></div>
            <button class="btn primary" type="button" id="co-add">Add company</button></div>
          <div class="tiles" style="margin-bottom:20px">
            <div class="tile"><span class="label">Active companies</span><b>${active.length}</b></div>
            <div class="tile"><span class="label">Texts this month</span><b>${money(textCost)}</b><span class="small faint">Billed on the 1st${mrr ? `, plus ${money0(mrr)} in fees` : ''}</span></div>
            <div class="tile"><span class="label">Trips booked this month</span><b>${list.reduce((s, c) => s + c.tripsMonth, 0)}</b></div>
            <div class="tile"><span class="label">Unpaid invoices</span><b>${money0(open)}</b></div>
          </div>
          <label class="switch" style="margin-bottom:16px"><input type="checkbox" id="co-approve" ${pf.approveSignups ? 'checked' : ''}><span>Approve new companies by hand <span class="small faint">${pf.approveSignups ? 'New sign-ups wait for you before they can sign in.' : 'Off: new companies can start as soon as they sign up. You get an email for each one.'}</span></span></label>
          ${pending.length ? `<section class="panel stack" id="co-pending" style="margin-bottom:20px"><div class="row" style="justify-content:space-between"><h2>Waiting for your approval <span class="pill s-assigned count">${pending.length}</span></h2><span class="small faint">Companies that signed up on the home page. They can sign in once you approve.</span></div>
            <div class="tablewrap"><table><thead><tr><th>Signed up</th><th>Company</th><th>Contact</th><th>City</th><th>Fleet</th><th>Setup help</th><th>Note</th><th></th></tr></thead><tbody>
            ${pending.map((c) => `<tr><td class="mono small nowrap">${esc(fmtDT(c.createdAt))}</td><td data-label="Company"><b>${esc(c.name)}</b><br><span class="small mono">#book.${esc(c.slug)}</span></td>
              <td data-label="Contact" class="small">${esc(c.adminName)}<br><a href="mailto:${esc(c.adminEmail)}">${esc(c.adminEmail)}</a>${c.adminPhone ? `<br><a href="tel:${esc(c.adminPhone)}">${esc(c.adminPhone)}</a>` : ''}</td>
              <td data-label="City" class="small">${esc((c.signup || {}).city || '')}</td><td data-label="Fleet" class="small">${esc((c.signup || {}).fleet || '')}</td><td data-label="Setup help" class="small">${c.setupHelp ? `Yes, ${money0(c.setupHelp.price)}` : 'No'}</td><td data-label="Note" class="small" style="max-width:240px">${esc((c.signup || {}).note || '')}</td>
              <td class="nowrap"><button class="btn sm primary" type="button" data-approve="${c.id}">Approve</button> <button class="btn sm" type="button" data-decline="${c.id}">Decline</button></td></tr>`).join('')}
            </tbody></table></div></section>` : ''}
          ${leads.length ? `<details class="panel" id="co-leads" style="margin-bottom:20px" ${leads.some((l) => l.status === 'new') ? 'open' : ''}><summary><b>Join requests</b> <span class="pill ${leads.some((l) => l.status === 'new') ? 's-assigned' : 'off'} count">${leads.filter((l) => l.status === 'new').length} new</span> <span class="small faint">earlier requests from the home page. Add the company when you have spoken to them.</span></summary>
            <div class="tablewrap" style="margin-top:12px"><table><thead><tr><th>Received</th><th>Name and company</th><th>Contact</th><th>City</th><th>Fleet</th><th>Note</th><th>Status</th><th></th></tr></thead><tbody>
            ${leads.map((l) => `<tr><td class="mono small nowrap">${esc(fmtDT(l.at))}</td><td data-label="Name and company"><b>${esc(l.name)}</b><br><span class="small">${esc(l.company)}</span></td>
              <td data-label="Contact" class="small"><a href="mailto:${esc(l.email)}">${esc(l.email)}</a>${l.phone ? `<br><a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>` : ''}</td><td data-label="City" class="small">${esc(l.city || '')}</td><td data-label="Fleet" class="small">${esc(l.fleet || '')}</td><td data-label="Note" class="small" style="max-width:260px">${esc(l.note || '')}</td>
              <td data-label="Status"><select class="input" style="width:auto;min-height:32px;padding:3px 6px" data-lead="${l.id}" aria-label="Status">${[['new', 'New'], ['contacted', 'Contacted'], ['signed', 'Signed up']].map(([k, t]) => `<option value="${k}" ${l.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
              <td><button class="linkbtn small" type="button" data-rmlead="${l.id}">Remove</button></td></tr>`).join('')}
            </tbody></table></div></details>` : ''}
          <div class="tablewrap"><table><thead><tr><th>Company</th><th>Admin login</th><th>Plan</th><th class="r">Fee</th><th class="r">Drivers</th><th class="r">Vehicles</th><th class="r">Trips this month</th><th class="r">Booked this month</th><th>Texts this month</th><th>Status</th></tr></thead><tbody>
          ${list.map((c) => `<tr><td><div class="row" style="flex-wrap:nowrap"><span class="avatar" style="background:${esc(c.color)};color:#fff;border:0">${esc(initials(c.name))}</span><div><b>${esc(c.name)}</b><br><a class="small mono" href="#book.${esc(c.slug)}">#book.${esc(c.slug)}</a></div></div>
              <div class="row" style="gap:6px;margin-top:8px;flex-wrap:nowrap"><button class="btn sm" type="button" data-editco="${c.id}">Edit</button><button class="btn sm" type="button" data-sendlogin="${c.id}">Send login email</button><button class="btn sm" type="button" data-status="${c.id}" data-to="${c.status === 'active' ? 'suspended' : 'active'}">${c.status === 'active' ? 'Pause' : 'Resume'}</button></div></td>
            <td class="mono small">${esc(c.adminEmail)}</td>
            <td><select class="input" style="width:auto;min-height:32px;padding:3px 6px" data-plan="${c.id}" aria-label="Plan">${Object.entries(C.PLANS).map(([k, p]) => `<option value="${k}" ${c.plan === k ? 'selected' : ''}>${p.label}</option>`).join('')}</select>
              <select class="input" style="width:auto;min-height:32px;padding:3px 6px" data-billing="${c.id}" aria-label="Billing"><option value="monthly" ${c.billing === 'monthly' ? 'selected' : ''}>Monthly</option><option value="yearly" ${c.billing === 'yearly' ? 'selected' : ''}>Yearly</option></select></td>
            <td class="r num nowrap">${c.billing === 'yearly' ? `${money(c.yearlyFee)}/yr` : `${money(c.monthlyFee)}/mo`}${c.setupHelp ? `<div class="small"><span class="pill ${c.setupHelp.invoiceId ? 'paid' : 'unpaid'}">Setup help ${money0(c.setupHelp.price)}${c.setupHelp.invoiceId ? ', invoiced' : ''}</span></div>` : ''}${!(c.monthlyFee > 0) ? '<div class="small faint">Free</div>' : c.priceLockedUntil ? `<div class="small faint">Locked until ${esc(fmtYMD(c.priceLockedUntil))}</div>` : c.paidThrough ? `<div class="small faint">Paid through ${esc(c.paidThrough)}</div>` : ''}</td><td class="r num">${c.drivers}</td><td class="r num">${c.vehicles}</td><td class="r num">${c.tripsMonth}</td><td class="r num">${money0(c.bookedMonth)}</td>
            <td class="nowrap"><button class="linkbtn num" type="button" data-texts="${c.id}">${c.texts.payAsYouGo ? `${c.texts.used} used` : `${c.texts.used} / ${c.texts.included}`}${c.texts.custom ? '*' : ''}</button>${c.texts.payAsYouGo && c.texts.cost ? `<div class="small faint">${money(c.texts.cost)} so far</div>` : ''}${c.texts.out ? ' <span class="pill s-cancelled">Out</span>' : c.texts.low ? ' <span class="pill unpaid">Low</span>' : ''}${c.texts.credits ? `<div class="small faint">+${c.texts.credits} bought</div>` : ''}</td>
            <td>${c.status === 'active' ? '<span class="pill s-on_board">Active</span>' : '<span class="pill s-cancelled">Paused</span>'}</td>
            </tr>`).join('')}
          </tbody></table></div>
          <p class="small faint" style="margin-top:10px">Pausing a company signs out its staff, drivers and customers and closes its booking page until you resume it.</p>`;
        $('#co-add', v).onclick = addCompany;
        $('#co-approve', v).onchange = async (e) => { try { await api('owner.savePlatform', { approveSignups: e.target.checked }); toast(e.target.checked ? 'New sign-ups now wait for your approval.' : 'New companies now start right away.'); last = ''; refresh(); } catch (err) { toast(err.message, true); } };
        $$('[data-approve]', v).forEach((b) => { b.onclick = () => busy(b, async () => {
          const c = pending.find((x) => x.id === b.dataset.approve);
          if (!confirm(`Approve ${c.name}? ${c.adminName} can sign in right away and they can start today.`)) return;
          try { await api('owner.reviewSignup', { id: c.id, approve: true }); toast(`${c.name} approved. We emailed ${c.adminEmail}.`); last = ''; refresh(); } catch (e) { toast(e.message, true); }
        }); });
        $$('[data-decline]', v).forEach((b) => { b.onclick = () => busy(b, async () => {
          const c = pending.find((x) => x.id === b.dataset.decline);
          if (!confirm(`Decline ${c.name}? Their sign-up and login are deleted and we email them that it wasn't approved.`)) return;
          try { await api('owner.reviewSignup', { id: c.id, approve: false }); toast(`${c.name} declined.`); last = ''; refresh(); } catch (e) { toast(e.message, true); }
        }); });
        $$('[data-lead]', v).forEach((el) => { el.onchange = async () => { try { await api('owner.leadAction', { id: el.dataset.lead, action: el.value }); last = ''; refresh(); } catch (e) { toast(e.message, true); } }; });
        $$('[data-rmlead]', v).forEach((el) => { el.onclick = async () => { if (!confirm('Remove this request?')) return; try { await api('owner.leadAction', { id: el.dataset.rmlead, action: 'delete' }); last = ''; refresh(); } catch (e) { toast(e.message, true); } }; });
        $$('[data-texts]', v).forEach((b) => { b.onclick = () => textsModal(list.find((c) => c.id === b.dataset.texts)); });
        $$('[data-sendlogin]', v).forEach((b) => { b.onclick = () => busy(b, async () => {
          const c = list.find((x) => x.id === b.dataset.sendlogin);
          if (!confirm(`Email ${c.name}'s admin a link to set their password and sign in?`)) return;
          try { const r = await api('owner.sendLogin', { id: c.id }); if (r.links.length) loginLinksModal(c.name, r.links); else toast(`Login email sent to ${r.sent.join(', ')}.`); } catch (e) { toast(e.message, true); }
        }); });
        $$('[data-plan]', v).forEach((s) => { s.onchange = async () => { try { await api('owner.updateCompany', { id: s.dataset.plan, plan: s.value }); toast('Plan changed.'); } catch (e) { toast(e.message, true); } last = ''; refresh(); }; });
        $$('[data-billing]', v).forEach((s) => { s.onchange = async () => { try { await api('owner.updateCompany', { id: s.dataset.billing, billing: s.value }); toast(s.value === 'yearly' ? 'Now billed yearly: 12 months for the price of 10.' : 'Now billed monthly.'); } catch (e) { toast(e.message, true); } last = ''; refresh(); }; });
        $$('[data-editco]', v).forEach((b) => { b.onclick = () => editCompany(list.find((x) => x.id === b.dataset.editco)); });
        $$('[data-status]', v).forEach((b) => { b.onclick = () => busy(b, async () => { try { await api('owner.updateCompany', { id: b.dataset.status, status: b.dataset.to }); toast(b.dataset.to === 'active' ? 'Company resumed.' : 'Company paused.'); last = ''; refresh(); } catch (e) { toast(e.message, true); } }); });
      }
      // Owner: change one company's monthly texts, or give it free texts.
      async function textsModal(c) {
        let plan; try { plan = await api('owner.textPlan'); } catch (e) { return toast(e.message, true); }
        const t = c.texts;
        const m = openModal({
          title: `Texts: ${c.name}`,
          body: `<form id="ot" class="stack" novalidate>
            <p class="muted">${t.used} texts used this month${t.fromPacks ? ` (${t.fromPacks} from bought packs)` : ''}, ${t.credits} bought texts left${t.held ? `, ${t.held} not sent while out` : ''}.</p>
            <label class="field"><span>Texts included each month</span><input id="ot-inc" name="textsIncluded" type="number" min="0" value="${t.custom ? t.included : ''}" placeholder="${plan.plans[c.plan] != null ? plan.plans[c.plan] : plan.included} (plan default)"><span class="hint">Leave blank to use the ${esc(c.planLabel)} plan's ${plan.plans[c.plan] != null ? plan.plans[c.plan] : plan.included}.</span></label>
            <label class="field"><span>Give free texts</span><select id="ot-gift" name="giftPacks"><option value="">None</option>${[1, 2, 4].map((n) => `<option value="${n}">${n * plan.packSize} texts, no charge</option>`).join('')}</select></label>
            <div id="ot-err"></div></form>`,
          footer: `<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="ot-save">Save</button>`,
        });
        $('[data-close]', m).onclick = closeModal;
        $('#ot-save', m).onclick = (e) => busy(e.currentTarget, async () => {
          const f = formData($('#ot', m));
          try { await api('owner.updateCompany', { id: c.id, textsIncluded: f.textsIncluded, ...(f.giftPacks ? { giftPacks: f.giftPacks } : {}) }); closeModal(); toast('Texts updated.'); last = ''; refresh(); } catch (err) { showErr($('#ot-err', m), err); }
        });
      }
      // Email isn't switched on yet: show the links so the owner can send them by hand.
      function loginLinksModal(name, links) {
        const m = openModal({
          title: `Login link for ${name}`,
          body: `<div class="stack"><div class="note warn">Email isn't switched on yet (add the Resend keys in Render), so nothing was emailed. Send this link to them yourself. It works for 7 days and lets them choose their password.</div>
            ${links.map((l, i) => `<label class="field"><span>${esc(l.email)}</span><div class="row"><input class="input grow mono small" readonly id="ll-${i}" value="${esc(l.link)}"><button class="btn sm" type="button" data-copyll="${i}">Copy</button></div></label>`).join('')}</div>`,
          footer: '<button class="btn primary" type="button" data-close>Done</button>',
        });
        $('[data-close]', m).onclick = closeModal;
        $$('[data-copyll]', m).forEach((b) => { b.onclick = async () => { const inp = $('#ll-' + b.dataset.copyll, m); try { await navigator.clipboard.writeText(inp.value); toast('Link copied.'); } catch (e) { inp.select(); toast('Press Ctrl+C or ⌘C to copy.'); } }; });
      }
      // The company's details and its admin login.
      function editCompany(c) {
        const TZ = ['America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/New_York', 'America/Anchorage', 'Pacific/Honolulu'];
        const m = openModal({
          title: `Edit ${c.name}`,
          body: `<form id="ec" class="stack" novalidate>
            <div class="grid2"><label class="field"><span>Company name</span><input id="ec-name" name="name" value="${esc(c.name)}"></label>
              <label class="field"><span>Booking link name</span><input id="ec-slug" name="slug" class="mono" value="${esc(c.slug)}"><span class="hint">Changing it changes their booking page address, so links they shared stop working.</span></label></div>
            <label class="field"><span>Tagline on their booking page</span><input name="tagline" value="${esc(c.tagline || '')}"></label>
            <div class="grid2"><label class="field"><span>Company phone</span><input name="phone" type="tel" value="${esc(c.phone || '')}"></label>
              <label class="field"><span>Company email</span><input name="email" type="email" value="${esc(c.email || '')}"><span class="hint">Shown to their customers and used as the reply-to address.</span></label></div>
            <div class="grid2"><label class="field"><span>Time zone</span><select name="timezone">${[...new Set([c.timezone, ...TZ].filter(Boolean))].map((z) => `<option value="${z}" ${z === c.timezone ? 'selected' : ''}>${esc(z.replace(/_/g, ' '))}</option>`).join('')}</select></label>
              <label class="field"><span>Brand color</span><input name="color" type="color" value="${esc(c.color || '#2b4a7e')}" style="padding:4px;height:40px"></label></div>
            <label class="field"><span>Membership fee ($ a month)</span><input id="ec-fee" name="fee" type="number" min="0" step="0.01" value="${esc(String(c.monthlyFee))}"><span class="hint">${PLATFORM} is free, so this is 0. Only set a fee if you agreed one with this company.</span></label>
            ${c.setupHelp && c.setupHelp.invoiceId ? `<p class="small muted">Setup help (${money0(c.setupHelp.price)}) is on an invoice.</p>` : `<div class="grid2"><label class="check"><input type="checkbox" name="setupHelp" id="ec-help" ${c.setupHelp ? 'checked' : ''}> <span>Setup help: we load their cars, rates and customers. Goes on their next invoice.</span></label>
              <label class="field"><span>Setup help price ($)</span><input name="setupHelpPrice" type="number" min="0" step="1" value="${c.setupHelp ? c.setupHelp.price : C.SETUP_HELP_PRICE}"></label></div>`}
            <h3>Their admin login</h3>
            <div class="grid2"><label class="field"><span>Admin name</span><input id="ec-aname" name="adminName" value="${esc(c.adminName || '')}"></label>
              <label class="field"><span>Admin email</span><input id="ec-aemail" name="adminEmail" type="email" value="${esc(c.adminEmail || '')}"><span class="hint">They sign in with this email. Use Send login email afterwards if it changed.</span></label></div>
            <h3>Payment PIN</h3>
            <div class="spread"><p class="small muted" style="margin:0">Master login: <b>${esc(c.masterName || 'none yet')}</b>. PIN ${c.pinSet ? 'is set' : 'not set yet'}.</p>${c.pinSet ? '<button class="btn sm" type="button" id="ec-pin">Reset payment PIN</button>' : ''}</div>
            <div id="ec-err"></div></form>`,
          footer: `<button class="btn" type="button" id="ec-login">Send login email</button><span class="grow"></span><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="ec-save">Save</button>`,
        });
        $('[data-close]', m).onclick = closeModal;
        $('#ec-login', m).onclick = (e) => busy(e.currentTarget, async () => {
          if (!confirm(`Email ${c.name}'s admin (${c.adminEmail}) a link to set their password and sign in? Save first if you changed the admin email.`)) return;
          try { const r = await api('owner.sendLogin', { id: c.id }); if (r.links.length) { closeModal(); loginLinksModal(c.name, r.links); } else toast(`Login email sent to ${r.sent.join(', ')}.`); } catch (err) { showErr($('#ec-err', m), err); }
        });
        const rp = $('#ec-pin', m);
        if (rp) rp.onclick = () => busy(rp, async () => {
          if (!confirm(`Clear ${c.name}'s payment PIN? Their master login (${c.masterName}) chooses a new one next time they open payments.`)) return;
          try { await api('owner.updateCompany', { id: c.id, resetPin: true }); c.pinSet = false; rp.remove(); toast('Payment PIN reset. Tell them to choose a new one.'); last = ''; refresh(); } catch (err) { showErr($('#ec-err', m), err); }
        });
        $('#ec-save', m).onclick = (e) => busy(e.currentTarget, async () => {
          try { const f = formData($('#ec', m)); const hb = $('#ec-help', m); const r = await api('owner.updateCompany', { id: c.id, info: f, monthlyFee: f.fee, ...(hb ? { setupHelp: hb.checked, setupHelpPrice: f.setupHelpPrice } : {}) }); closeModal(); toast(`${r.name} saved.`); last = ''; refresh(); } catch (err) { showErr($('#ec-err', m), err); }
        });
      }
      function addCompany() {
        const m = openModal({
          title: 'Add a limo company',
          body: `<form id="ac" class="stack" novalidate>
            <div class="grid2"><label class="field"><span>Company name</span><input id="ac-name" name="name" placeholder="Gold Coast Limousine"></label>
              <label class="field"><span>Booking link name</span><input id="ac-slug" name="slug" class="mono" placeholder="gold-coast"><span class="hint">Their page: #book.<span id="ac-slug-show">…</span></span></label></div>
            <p class="small faint">${PLATFORM} is free: dispatch, the driver app and the passenger app are all included. The company pays only for the texts it sends, billed on the 1st.</p>
            <div class="grid2">
              <label class="field"><span>Brand color</span><input id="ac-color" name="color" type="color" value="#2b4a7e" style="padding:4px;height:40px"></label>
              <label class="field"><span>Phone</span><input id="ac-phone" name="phone" type="tel"></label></div>
            <h3>Their admin login</h3>
            <div class="grid2"><label class="field"><span>Admin name</span><input id="ac-aname" name="adminName"></label>
              <label class="field"><span>Admin email</span><input id="ac-aemail" name="adminEmail" type="email"></label></div>
            <label class="field"><span>Temporary password (optional)</span><input id="ac-apass" name="adminPassword" type="text" autocomplete="new-password" placeholder="Leave blank to email them a link"><span class="hint">We email the admin a welcome with a link to set their own password.</span></label>
            <div id="ac-err"></div></form>`,
          footer: `<button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" id="ac-save">Create company</button>`,
        });
        const name = $('#ac-name', m), slug = $('#ac-slug', m);
        const show = () => { $('#ac-slug-show', m).textContent = (slug.value || name.value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || '…'; };
        name.oninput = show; slug.oninput = show;
        $('[data-close]', m).onclick = closeModal;
        $('#ac-save', m).onclick = (e) => busy(e.currentTarget, async () => {
          const f = formData($('#ac', m));
          try { const c = await api('owner.createCompany', f); closeModal(); if (c.loginLink) loginLinksModal(c.name, [{ email: f.adminEmail, link: c.loginLink }]); else toast(`${c.name} is set up. We emailed their admin a link to set a password.`); last = ''; refresh(); } catch (err) { showErr($('#ac-err', m), err); }
        });
      }
      current = { poll: true, refresh };
      v.innerHTML = '<p class="faint">Loading…</p>';
      refresh();
    }
    async function drawBilling(v) {
      current = { poll: false };
      let invoices, tp, bi;
      try { [invoices, tp, bi] = await Promise.all([api('owner.invoices'), api('owner.textPlan'), api('owner.billingInfo')]); } catch (e) { return showErr(v, e); }
      const month = new Date().toISOString().slice(0, 7);
      v.innerHTML = `<div class="pagehead"><div class="stack" style="gap:4px"><h1>Billing</h1><p class="muted">${PLATFORM} is free. On the 1st of each month each company gets one invoice for the texts it sent the month before. A company with no texts gets no invoice.</p></div>
          <div class="row"><input class="input" type="month" id="bl-month" value="${month}" style="width:auto"><button class="btn primary" type="button" id="bl-run">Create invoices for ${esc(new Date(month + '-15T12:00:00').toLocaleDateString([], { month: 'long', year: 'numeric' }))}</button></div></div>
        <section class="panel stack" style="margin-bottom:16px"><label class="check"><input type="checkbox" id="bl-auto" ${bi.autoBill ? 'checked' : ''}> <span><b>Bill companies automatically</b><br><span class="small muted">On the 1st of each month each company gets its invoice for last month's texts. Companies with a card on file (My account, Membership) are charged right away; the others get an email with a link to pay.</span></span></label>
          <p class="small faint">${bi.payMode === 'stripe' ? 'Cards are charged on your own Stripe account.' : bi.payMode === 'demo' ? 'Demo: cards are simulated.' : 'Add STRIPE_SECRET_KEY in Render to take card payments; until then invoices are emailed and you mark them paid.'}</p></section>
        <form class="panel stack" id="tp-form" style="margin-bottom:16px" novalidate><h2>Texts for every company</h2>
          <div class="grid3">
            <label class="field"><span>Price per text ($)</span><input class="input" type="number" name="perText" min="0" max="10" step="0.01" value="${tp.perText}"></label>
            ${Object.entries(C.PLANS).map(([k, p]) => `<label class="field"><span>Free texts a month</span><input class="input" type="number" name="plan_${k}" min="0" value="${tp.plans[k]}"></label>`).join('')}</div>
          <p class="small faint">Each company pays for the texts it sends, at this price, billed on the 1st for the month before. Emails are unlimited and free. A company can get its own free texts from the Texts column on Companies.</p>
          <div id="tp-err"></div><div><button class="btn" type="submit">Save texts</button></div></form>
        <div class="tablewrap"><table><thead><tr><th>Invoice</th><th>Company</th><th>Period</th><th>Items</th><th class="r">Total</th><th>Status</th><th></th></tr></thead><tbody>
        ${invoices.map((i) => `<tr><td class="mono small">${esc(i.number)}</td><td>${esc(i.companyName)}</td><td class="mono small">${esc(i.period)}</td><td class="small">${i.items.map((x) => `${esc(x.label)}: ${money(x.amount)}`).join('<br>')}</td>
          <td class="r num">${money(i.total)}</td><td>${i.status === 'paid' ? `<span class="pill paid">Paid</span>${i.paidBy ? `<div class="small faint">${esc(i.paidBy)}</div>` : ''}` : i.charge && i.charge.status === 'pending' ? '<span class="pill s-assigned">Charging card</span>' : i.charge && i.charge.status === 'failed' ? `<span class="pill s-cancelled">Card declined</span><div class="small faint">${esc(i.charge.error || '')}</div>` : '<span class="pill unpaid">Open</span>'}</td>
          <td><button class="btn sm" type="button" data-inv="${i.id}" data-paid="${i.status !== 'paid'}">${i.status === 'paid' ? 'Reopen' : 'Mark paid'}</button></td></tr>`).join('') || '<tr><td colspan="7" class="faint">No invoices yet.</td></tr>'}
        </tbody></table></div>`;
      $('#bl-month', v).onchange = (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) $('#bl-run', v).textContent = `Create invoices for ${new Date(e.target.value + '-15T12:00:00').toLocaleDateString([], { month: 'long', year: 'numeric' })}`; };
      $('#bl-run', v).onclick = (e) => busy(e.currentTarget, async () => {
        try { const r = await api('owner.runBilling', { period: $('#bl-month', v).value }); toast(r.created ? `${r.created} invoice(s) created for ${r.period}.` : `Every active company already has an invoice for ${r.period}.`); drawBilling(v); } catch (err) { toast(err.message, true); }
      });
      $('#tp-form', v).onsubmit = (e) => { e.preventDefault(); busy($('button[type=submit]', e.target), async () => { const f = formData(e.target); const pl = {}; for (const k of Object.keys(C.PLANS)) { pl[k] = f['plan_' + k]; delete f['plan_' + k]; } try { await api('owner.saveTextPlan', { ...f, plans: pl }); toast('Text allowance saved.'); } catch (err) { showErr($('#tp-err', v), err); } }); };
      $('#bl-auto', v).onchange = async (e) => { try { const r = await api('owner.billingSettings', { autoBill: e.target.checked }); toast(r.autoBill ? 'Automatic billing is on.' : 'Automatic billing is off. Use the button to create invoices yourself.'); } catch (err) { toast(err.message, true); e.target.checked = !e.target.checked; } };
      $$('[data-inv]', v).forEach((b) => { b.onclick = () => busy(b, async () => { try { await api('owner.markInvoice', { id: b.dataset.inv, paid: b.dataset.paid === 'true' }); drawBilling(v); } catch (err) { toast(err.message, true); } }); });
    }
    draw();
  }

  // ---- Boot -----------------------------------------------------------------
  (async function boot() {
    // Arrived from an ad: keep its details and start the Google tag at once,
    // while the click id is still in the address.
    if (adCapture() && !DEMO) api('public.signupInfo').then((r) => platAdsLoad(r.ads)).catch(() => {});
    if (session) {
      try { const me = await api('auth.me'); setSession({ ...session, user: me.user, company: me.company }); }
      catch (e) { setSession(null); }
    }
    if (!session && DEMO && !location.hash) location.hash = 'signin';
    render();
    // Coming back from Stripe.
    const qs = new URLSearchParams(location.search);
    const back = qs.get('paid') === 'your card' ? ['Card saved. Your next bookings use it. Nothing was charged.'] : qs.get('paid') ? [`Payment received for ${qs.get('paid')}. Thank you.`]
      : qs.get('cardsaved') && location.hash === '#account' ? ['Card saved. Your LimoRelay invoices are now paid automatically.']
      : qs.get('cardsaved') ? [`Card saved for ${qs.get('cardsaved')}. Nothing is charged until shortly before pickup.`]
      : qs.get('payment') === 'cancelled' ? ['Payment cancelled. Nothing was charged.']
      : qs.get('payment') ? ['The payment did not go through. Nothing was charged.', true]
      : qs.get('square') === 'ready' ? ['Square is connected. Customers can now pay by card.']
      : qs.get('square') === 'cancelled' ? ['Square was not connected.', true]
      : qs.get('square') ? [qs.get('m') || 'Square did not connect. Try again.', true]
      : qs.get('stripe') === 'ready' ? ['Stripe is connected. Customers can now pay by card.']
      : qs.get('stripe') ? ['Stripe still needs a few details. Open Rates & brand to finish.', true] : null;
    if (back) { history.replaceState(null, '', location.pathname + location.hash); toast(back[0], back[1], 6000); }
  })();
})();
