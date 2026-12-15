window.LR_SITE = "https://limorelay.com";
// LimoRelay app layer. The phone app loads this into the live site, so the
// store apps get phone features that a web page in a browser does not have:
// a bottom tab bar with icons, haptics, Face ID / fingerprint sign-in, an app
// lock, a native share sheet, an in-app browser for outside links, live GPS
// that keeps working with the screen off, pull-to-refresh, an offline banner
// and an App settings screen. The website itself does not change.
// capacitor.config.js copies this file to www/app-layer.js with LR_SITE set.
(function () {
  'use strict';
  if (window.__LR_LAYER) return;
  window.__LR_LAYER = true;
  const SITE = new URL(window.LR_SITE || location.origin);
  const baseHost = SITE.hostname.replace(/^www\./, '');
  const onSite = location.hostname === baseHost || location.hostname.endsWith('.' + baseHost);
  if (!onSite) return; // Stripe pages and other outside pages are left alone.

  let tries = 0;
  (function wait() {
    const C = window.Capacitor;
    if (C && C.isNativePlatform && C.isNativePlatform() && document.body) return start(C);
    if (++tries < 200) setTimeout(wait, 50);
  })();

  function start(C) {
    const P = C.Plugins || {};
    const platform = C.getPlatform();
    const IOS = platform === 'ios';
    const Haptics = P.Haptics, Share = P.Share, Browser = P.Browser, Prefs = P.Preferences, Net = P.Network;
    const Bio = P.NativeBiometric, Geo = P.BackgroundGeolocation, Awake = P.KeepAwake, AppP = P.App, Http = P.CapacitorHttp, Bar = P.StatusBar;
    const $ = (s, r) => (r || document).querySelector(s);
    const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const later = (fn) => Promise.resolve().then(fn).catch(() => {});
    document.documentElement.classList.add('lr-app', 'lr-' + platform);

    // ---------- settings kept on the phone ----------
    const settings = { haptics: true, lock: false, bioLogin: false };
    const prefKey = 'lr-app-settings';
    const loadSettings = async () => {
      try { const r = Prefs ? await Prefs.get({ key: prefKey }) : { value: localStorage.getItem(prefKey) }; Object.assign(settings, JSON.parse(r.value || '{}')); } catch (e) { /* defaults */ }
    };
    const saveSettings = () => { const v = JSON.stringify(settings); if (Prefs) Prefs.set({ key: prefKey, value: v }).catch(() => {}); else localStorage.setItem(prefKey, v); };

    // ---------- who is signed in (the site keeps it in storage) ----------
    function session() {
      try { return JSON.parse(localStorage.getItem('livery-session') || sessionStorage.getItem('livery-session') || 'null'); } catch (e) { return null; }
    }

    // ---------- haptics ----------
    const tap = (style) => { if (settings.haptics && Haptics) Haptics.impact({ style: style || 'LIGHT' }).catch(() => {}); };
    const buzz = (type) => { if (settings.haptics && Haptics) Haptics.notification({ type }).catch(() => {}); };
    const tick = () => { if (settings.haptics && Haptics) later(async () => { await Haptics.selectionStart(); await Haptics.selectionChanged(); await Haptics.selectionEnd(); }); };
    document.addEventListener('click', (e) => {
      const t = e.target && e.target.closest && e.target.closest('button, .btn, [role="button"], [role="tab"], label.check, label.switch, .lr-row');
      if (!t || t.disabled) return;
      if (t.closest('.lr-tabbar, .tabs')) tick(); else tap(t.classList.contains('primary') || t.classList.contains('brand') ? 'MEDIUM' : 'LIGHT');
    }, true);

    // ---------- look and feel ----------
    const css = document.createElement('style');
    css.id = 'lr-app-css';
    css.textContent = `
      html.lr-app { -webkit-tap-highlight-color: transparent; }
      html.lr-app body { -webkit-touch-callout: none; overscroll-behavior-y: ${IOS ? 'auto' : 'contain'}; }
      html.lr-app button, html.lr-app .btn, html.lr-app nav, html.lr-app label { -webkit-user-select: none; user-select: none; }
      html.lr-app input, html.lr-app textarea, html.lr-app [contenteditable] { -webkit-user-select: text; user-select: text; -webkit-touch-callout: default; }
      /* Bottom tab bar with icons, like a phone app. */
      html.lr-app .topbar.fewtabs .tabs { position: fixed; left: 0; right: 0; bottom: 0; z-index: 40; display: flex; gap: 0; padding: 0 0 env(safe-area-inset-bottom, 0px); justify-content: space-around;
        background: color-mix(in srgb, var(--surface, #fff) 92%, transparent); -webkit-backdrop-filter: saturate(180%) blur(18px); backdrop-filter: saturate(180%) blur(18px); border-top: 1px solid var(--line, #ddd); -webkit-mask-image: none; mask-image: none; }
      html.lr-app .topbar.fewtabs .tabs button { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 8px 4px 6px; border: 0; border-radius: 0; background: none !important; box-shadow: none !important; font-size: 11px; font-weight: 600; color: var(--ink-3, #8a8a8a); }
      html.lr-app .topbar.fewtabs .tabs button[aria-current="true"] { color: var(--brand, #14161B); border-top: 0; }
      html.lr-app .topbar.fewtabs .tabs button .lr-ico { width: 26px; height: 26px; display: block; }
      html.lr-app .topbar.fewtabs .tabs button[aria-current="true"] .lr-ico { transform: scale(1.06); }
      html.lr-app body:has(.topbar.fewtabs .tabs button) #view, html.lr-app body:has(.topbar.fewtabs .tabs button) .appfoot { padding-bottom: calc(76px + env(safe-area-inset-bottom, 0px)); }
      html.lr-app body:has(.topbar.fewtabs .tabs button) .booking.app .bkcta, html.lr-app body:has(.topbar.fewtabs .tabs button) .booking.app .bkbar:not([hidden]) { bottom: calc(62px + env(safe-area-inset-bottom, 0px)); }
      /* The header's buttons become one App settings button. */
      html.lr-app .topbar #refreshbtn, html.lr-app .topbar #signout { display: none; }
      html.lr-app .topbar #appbtn { display: inline-flex; align-items: center; gap: 6px; }
      /* Sign-in screen: the app shows the sign-in form, not the website's sales page. */
      html.lr-app body.lr-welcome .lp-hero > .stack:not(form), html.lr-app body.lr-welcome .lp-visual, html.lr-app body.lr-welcome .lp-sec:not(.lr-show), html.lr-app body.lr-welcome .appfoot { display: none !important; }
      html.lr-app body.lr-welcome .lp-hero { display: block; padding-top: 8px; }
      html.lr-app body.lr-welcome #signin-form { max-width: 460px; margin: 0 auto; }
      .lr-hello { text-align: center; margin: 22px auto 14px; max-width: 460px; }
      .lr-hello img { width: 84px; height: 84px; border-radius: 20px; box-shadow: 0 6px 20px rgba(0,0,0,.18); }
      .lr-hello h1 { font-size: 24px; margin: 12px 0 2px; }
      .lr-hello p { margin: 0; color: var(--ink-3, #777); }
      .lr-join { max-width: 460px; margin: 14px auto 28px; text-align: center; }
      .lr-bio { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; }
      .lr-bio svg { width: 22px; height: 22px; }
      /* Sheets, lock screen, banners. */
      .lr-sheet-bg { position: fixed; inset: 0; z-index: 1000; background: rgba(0,0,0,.38); opacity: 0; transition: opacity .2s; }
      .lr-sheet-bg.on { opacity: 1; }
      .lr-sheet { position: fixed; left: 0; right: 0; bottom: 0; z-index: 1001; max-height: 88vh; overflow: auto; background: #f2f2f7; color: #111; border-radius: 16px 16px 0 0;
        padding: 8px 16px calc(20px + env(safe-area-inset-bottom, 0px)); transform: translateY(100%); transition: transform .28s cubic-bezier(.2,.9,.3,1); font: 16px/1.35 -apple-system, system-ui, Roboto, sans-serif; }
      .lr-sheet.on { transform: none; }
      .lr-grab { width: 38px; height: 5px; border-radius: 3px; background: #c7c7cc; margin: 4px auto 10px; }
      .lr-sheet h2 { font-size: 20px; margin: 4px 4px 2px; }
      .lr-sheet .lr-sub { color: #6c6c70; font-size: 14px; margin: 0 4px 12px; }
      .lr-group { background: #fff; border-radius: 12px; overflow: hidden; margin: 0 0 16px; }
      .lr-group-title { font-size: 13px; color: #6c6c70; text-transform: uppercase; letter-spacing: .03em; margin: 0 6px 6px; }
      .lr-row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 48px; padding: 10px 14px; border: 0; background: none; text-align: left; font: inherit; color: inherit; }
      .lr-row + .lr-row { border-top: 1px solid #e5e5ea; }
      .lr-row .lr-t { flex: 1; }
      .lr-row .lr-t small { display: block; color: #6c6c70; font-size: 13px; }
      .lr-row .lr-go { color: #c7c7cc; font-size: 20px; }
      .lr-row.danger { color: #d70015; }
      .lr-row .lr-ri { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; color: #fff; flex: none; }
      .lr-row .lr-ri svg { width: 18px; height: 18px; }
      .lr-sw { position: relative; width: 51px; height: 31px; flex: none; }
      .lr-sw input { position: absolute; inset: 0; opacity: 0; margin: 0; }
      .lr-sw span { position: absolute; inset: 0; border-radius: 16px; background: #e9e9eb; transition: background .2s; pointer-events: none; }
      .lr-sw span::after { content: ""; position: absolute; top: 2px; left: 2px; width: 27px; height: 27px; border-radius: 50%; background: #fff; box-shadow: 0 2px 4px rgba(0,0,0,.2); transition: transform .2s; }
      .lr-sw input:checked + span { background: #34c759; }
      .lr-sw input:checked + span::after { transform: translateX(20px); }
      .lr-foot { text-align: center; color: #8e8e93; font-size: 12px; margin-top: 4px; }
      .lr-lock { position: fixed; inset: 0; z-index: 2000; background: #14161B; color: #F5F1E8; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; text-align: center; padding: 24px; font: 16px/1.4 -apple-system, system-ui, Roboto, sans-serif; }
      .lr-lock img { width: 92px; height: 92px; border-radius: 22px; }
      .lr-lock button { background: #C9A14A; color: #14161B; border: 0; border-radius: 12px; padding: 14px 26px; font: 600 16px -apple-system, system-ui, Roboto, sans-serif; }
      .lr-lock .lr-link { background: none; color: #a9a59c; padding: 8px; font-weight: 500; }
      .lr-offline { position: fixed; left: 50%; top: calc(8px + env(safe-area-inset-top, 0px)); transform: translate(-50%, -150%); z-index: 1500; background: #1c1c1e; color: #fff; padding: 9px 16px; border-radius: 20px; font: 600 14px -apple-system, system-ui, Roboto, sans-serif; box-shadow: 0 4px 16px rgba(0,0,0,.25); transition: transform .3s; white-space: nowrap; }
      .lr-offline.on { transform: translate(-50%, 0); }
      .lr-ptr { position: fixed; left: 50%; top: calc(6px + env(safe-area-inset-top, 0px)); z-index: 1400; width: 38px; height: 38px; margin-left: -19px; border-radius: 50%; background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,.2); display: grid; place-items: center; opacity: 0; transform: translateY(-60px); pointer-events: none; }
      .lr-ptr svg { width: 20px; height: 20px; color: #14161B; }
      .lr-ptr.spin svg { animation: lr-spin .8s linear infinite; }
      @keyframes lr-spin { to { transform: rotate(360deg); } }
    `;
    document.head.appendChild(css);

    // ---------- icons ----------
    const svg = (d) => `<svg class="lr-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const ICON = {
      trips: svg('<rect x="3" y="4" width="18" height="17" rx="2.5"/><path d="M3 9h18M8 2.5v3M16 2.5v3M7.5 13h4M7.5 16.5h7"/>'),
      book: svg('<path d="M5 16.5V12l2-5h10l2 5v4.5"/><path d="M3.5 16.5h17v2.5h-3v-1H6.5v1h-3z"/><circle cx="7.5" cy="14" r="1"/><circle cx="16.5" cy="14" r="1"/><path d="M5 11.5h14"/>'),
      profile: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/>'),
      family: svg('<circle cx="8" cy="8" r="3"/><circle cx="17" cy="9.5" r="2.5"/><path d="M2.5 20c.7-3.5 3-5.5 5.5-5.5s4.8 2 5.5 5.5M13.5 20c.4-2.6 1.8-4.2 3.5-4.2s3.1 1.6 3.5 4.2"/>'),
      commission: svg('<circle cx="12" cy="12" r="9"/><path d="M15 8.8c-.6-.9-1.7-1.3-3-1.3-1.8 0-3 .9-3 2.2 0 3.2 6.2 1.6 6.2 4.7 0 1.3-1.3 2.3-3.2 2.3-1.4 0-2.6-.5-3.2-1.5M12 5.5v13"/>'),
      board: svg('<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>'),
      gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
      bell: svg('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>'),
      face: svg('<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 16c1.5 1.2 3.5 1.2 5 0"/>'),
      finger: svg('<path d="M12 11v3a7 7 0 0 1-1.5 4.3M8.5 7.5A4.5 4.5 0 0 1 16.5 11v2.5c0 2-.4 3.9-1.2 5.6M5.6 10A6.5 6.5 0 0 1 17.8 6.5M7.5 11c0 3-.4 5-1.5 6.8M19 11v1.5"/>'),
      lock: svg('<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>'),
      wave: svg('<path d="M2 12h2M6 8v8M10 5v14M14 8v8M18 10v4M22 12h-2"/>'),
      share: svg('<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>'),
      refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
      doc: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>'),
      out: svg('<path d="M15 17l5-5-5-5M20 12H9M12 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7"/>'),
      trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
      pin: svg('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
    };
    const TAB_ICON = { trips: 'trips', book: 'book', profile: 'profile', family: 'family', commission: 'commission' };

    // ---------- the site redraws its screens; dress each new screen ----------
    let bioInfo = null; // what the phone can do: Face ID, Touch ID, fingerprint
    const bioName = () => {
      if (!bioInfo || !bioInfo.isAvailable) return '';
      const t = bioInfo.biometryType;
      return IOS ? (t === 2 ? 'Face ID' : t === 1 ? 'Touch ID' : 'your passcode') : (t === 3 ? 'fingerprint' : 'fingerprint or face');
    };
    const bioIcon = () => (bioInfo && (bioInfo.biometryType === 2 || bioInfo.biometryType === 4) ? ICON.face : ICON.finger);

    let barDark = null;
    function dress() {
      // Clock and battery icons: light on a company's dark pages, dark on white pages.
      const dark = document.body.classList.contains('co-dark');
      if (Bar && dark !== barDark) { barDark = dark; Bar.setStyle({ style: dark ? 'DARK' : 'LIGHT' }).catch(() => {}); if (!IOS) Bar.setBackgroundColor({ color: dark ? '#111214' : '#ffffff' }).catch(() => {}); }
      // Tab bar icons.
      $$('.topbar.fewtabs .tabs button').forEach((b) => {
        if (b.querySelector('.lr-ico')) return;
        const k = TAB_ICON[b.dataset.tab] || 'board';
        b.insertAdjacentHTML('afterbegin', ICON[k]);
      });
      // One "App settings" button in the header instead of Refresh / Get the app / Sign out.
      const ab = $('#appbtn');
      if (ab && !ab.dataset.lr) { ab.dataset.lr = '1'; ab.innerHTML = ICON.gear.replace('class="lr-ico"', 'class="lr-ico" style="width:18px;height:18px"') + '<span>Settings</span>'; ab.setAttribute('aria-label', 'App settings'); }
      // Sign-in screen.
      const form = $('#signin-form');
      document.body.classList.toggle('lr-welcome', !!(form && form.closest('.lp')));
      if (form && form.closest('.lp') && !$('.lr-hello')) {
        form.closest('.lp-hero').insertAdjacentHTML('beforebegin', `<div class="lr-hello"><img src="/icons/icon-192.png" alt="" onerror="this.style.display='none'"><h1>Welcome</h1><p>Sign in to book rides, see your trips, or run your company.</p></div>`);
        const trial = $('#lp-trial');
        if (trial) {
          form.closest('.lp-hero').insertAdjacentHTML('afterend', `<div class="lr-join"><button type="button" class="btn" id="lr-join">New limo company? Join free</button></div>`);
          $('#lr-join').onclick = () => { trial.classList.add('lr-show'); trial.scrollIntoView({ behavior: 'smooth' }); };
        }
      }
      // Face ID / fingerprint sign-in button on every sign-in form.
      $$('form').forEach((f) => {
        const pw = f.querySelector('input[type="password"]');
        const em = f.querySelector('input[type="email"], input[autocomplete="username"], input[name="email"]');
        if (!pw || !em || f.dataset.lrBio || /new-password/.test(pw.autocomplete || '')) return;
        f.dataset.lrBio = '1';
        f.addEventListener('submit', () => { pending = { email: em.value.trim(), password: pw.value, at: Date.now() }; watchSignIn(); }, true);
        addBioButton(f, em, pw);
      });
    }
    let dressQueued = false;
    new MutationObserver(() => { if (!dressQueued) { dressQueued = true; requestAnimationFrame(() => { dressQueued = false; dress(); }); } }).observe(document.body, { childList: true, subtree: true });

    // ---------- Face ID / fingerprint sign-in ----------
    const SERVER = baseHost;
    let pending = null;
    async function hasSaved() {
      if (!Bio || !bioInfo || !bioInfo.isAvailable || !settings.bioLogin) return false;
      try { return !!(await Bio.isCredentialsSaved({ server: SERVER })).isSaved; } catch (e) { return false; }
    }
    async function addBioButton(f, em, pw) {
      if (!(await hasSaved())) return;
      if (f.querySelector('.lr-bio')) return;
      const sub = f.querySelector('button[type="submit"]');
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn big lr-bio';
      b.innerHTML = `${bioIcon()}<span>Sign in with ${esc(bioName())}</span>`;
      if (sub) sub.insertAdjacentElement('beforebegin', b); else f.appendChild(b);
      b.onclick = async () => {
        try {
          await Bio.verifyIdentity({ reason: 'Sign in to LimoRelay', title: 'Sign in', useFallback: true, negativeButtonText: 'Cancel' });
          const c = await Bio.getCredentials({ server: SERVER });
          const set = (el, v) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
          set(em, c.username); set(pw, c.password);
          buzz('SUCCESS');
          if (f.requestSubmit) f.requestSubmit(sub || undefined); else if (sub) sub.click();
        } catch (e) { /* cancelled: type the password instead */ }
      };
    }
    // After a sign-in works, offer to use Face ID next time.
    let signWatch = null;
    function watchSignIn() {
      clearInterval(signWatch);
      const t0 = Date.now();
      signWatch = setInterval(async () => {
        const s = session();
        if (s && s.user && pending && pending.email && s.user.email && s.user.email.toLowerCase() === pending.email.toLowerCase()) {
          clearInterval(signWatch);
          const cred = pending; pending = null;
          if (!Bio || !bioInfo || !bioInfo.isAvailable) return;
          let saved = null; try { saved = (await Bio.isCredentialsSaved({ server: SERVER })).isSaved ? await Bio.getCredentials({ server: SERVER }) : null; } catch (e) { saved = null; }
          if (saved && settings.bioLogin && saved.username.toLowerCase() === cred.email.toLowerCase()) { if (saved.password !== cred.password) Bio.setCredentials({ server: SERVER, username: cred.email, password: cred.password }).catch(() => {}); return; }
          if (settings.bioAsked === cred.email.toLowerCase()) return;
          settings.bioAsked = cred.email.toLowerCase(); saveSettings();
          sheet({
            title: `Use ${bioName()} to sign in?`,
            sub: `Next time, sign in with ${bioName()} instead of typing your password. Your password stays locked on this phone.`,
            body: `<div class="lr-group"><button class="lr-row" type="button" data-yes><span class="lr-ri" style="background:#34c759">${bioIcon()}</span><span class="lr-t">Yes, use ${esc(bioName())}</span></button><button class="lr-row" type="button" data-no><span class="lr-t">Not now</span></button></div>`,
            wire: (el, close) => {
              el.querySelector('[data-yes]').onclick = async () => {
                try { await Bio.verifyIdentity({ reason: `Turn on ${bioName()} sign-in`, useFallback: true, negativeButtonText: 'Cancel' }); await Bio.setCredentials({ server: SERVER, username: cred.email, password: cred.password }); settings.bioLogin = true; saveSettings(); buzz('SUCCESS'); } catch (e) { /* cancelled */ }
                close();
              };
              el.querySelector('[data-no]').onclick = close;
            },
          });
        } else if (Date.now() - t0 > 15000) clearInterval(signWatch);
      }, 400);
    }

    // ---------- app lock ----------
    let lockEl = null, wentAway = 0;
    async function lockNow() {
      if (!settings.lock || lockEl || !Bio || !bioInfo || !bioInfo.isAvailable || !session()) return;
      lockEl = document.createElement('div');
      lockEl.className = 'lr-lock';
      lockEl.innerHTML = `<img src="/icons/icon-192.png" alt="" onerror="this.style.display='none'"><h2 style="margin:0">LimoRelay is locked</h2><button type="button" id="lr-unlock">${esc('Unlock with ' + bioName())}</button><button type="button" class="lr-link" id="lr-lock-out">Sign out</button>`;
      document.body.appendChild(lockEl);
      const unlock = async () => {
        try { await Bio.verifyIdentity({ reason: 'Unlock LimoRelay', title: 'Unlock', useFallback: true, negativeButtonText: 'Cancel' }); if (lockEl) lockEl.remove(); lockEl = null; buzz('SUCCESS'); } catch (e) { /* stay locked */ }
      };
      lockEl.querySelector('#lr-unlock').onclick = unlock;
      lockEl.querySelector('#lr-lock-out').onclick = () => { if (lockEl) lockEl.remove(); lockEl = null; signOut(); };
      unlock();
    }
    function signOut() {
      const so = $('#signout');
      if (so) { passThrough = true; so.click(); passThrough = false; return; }
      localStorage.removeItem('livery-session'); sessionStorage.removeItem('livery-session'); location.hash = 'signin'; location.reload();
    }
    if (AppP) {
      AppP.addListener('appStateChange', (s) => {
        if (!s.isActive) wentAway = Date.now();
        else if (wentAway && Date.now() - wentAway > 60000) lockNow();
      });
    }

    // ---------- bottom sheet ----------
    function sheet({ title, sub, body, wire }) {
      const bg = document.createElement('div'); bg.className = 'lr-sheet-bg';
      const el = document.createElement('div'); el.className = 'lr-sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
      el.innerHTML = `<div class="lr-grab"></div><h2>${esc(title)}</h2>${sub ? `<p class="lr-sub">${esc(sub)}</p>` : ''}${body}`;
      document.body.append(bg, el);
      requestAnimationFrame(() => { bg.classList.add('on'); el.classList.add('on'); });
      const close = () => { bg.classList.remove('on'); el.classList.remove('on'); setTimeout(() => { bg.remove(); el.remove(); }, 300); };
      bg.onclick = close;
      // Swipe the sheet down to close it.
      let y0 = null;
      el.addEventListener('touchstart', (e) => { y0 = el.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
      el.addEventListener('touchmove', (e) => { if (y0 == null) return; const dy = e.touches[0].clientY - y0; if (dy > 0) { el.style.transition = 'none'; el.style.transform = `translateY(${dy}px)`; } }, { passive: true });
      el.addEventListener('touchend', (e) => { if (y0 == null) return; const dy = e.changedTouches[0].clientY - y0; el.style.transition = ''; el.style.transform = ''; y0 = null; if (dy > 90) close(); });
      if (wire) wire(el, close);
      return close;
    }
    const row = (key, icon, color, text, small, right) => `<button class="lr-row" type="button" data-k="${key}"><span class="lr-ri" style="background:${color}">${ICON[icon]}</span><span class="lr-t">${esc(text)}${small ? `<small>${esc(small)}</small>` : ''}</span>${right == null ? '<span class="lr-go">›</span>' : right}</button>`;
    const toggle = (key, on) => `<label class="lr-sw" onclick="event.stopPropagation()"><input type="checkbox" data-t="${key}" ${on ? 'checked' : ''}><span></span></label>`;

    // ---------- App settings (opened from the header button) ----------
    let passThrough = false;
    document.addEventListener('click', (e) => {
      const b = e.target && e.target.closest && e.target.closest('#appbtn');
      if (!b || passThrough) return;
      e.preventDefault(); e.stopImmediatePropagation();
      openSettings();
    }, true);
    async function openSettings() {
      const s = session(); const u = (s && s.user) || {}; const co = (s && s.company) || {};
      let push = 'off';
      try { const n = window.LiveryNative; if (n) push = (await n.permission()) === 'granted' ? 'on' : 'off'; } catch (e) { /* off */ }
      const savedBio = await hasSaved();
      const bookUrl = co.slug ? `${SITE.origin}/#book.${co.slug}` : '';
      const isStaff = u.role === 'admin' || u.role === 'dispatcher';
      let info = { version: '' };
      try { if (AppP) info = await AppP.getInfo(); } catch (e) { /* no version */ }
      const bn = bioName();
      sheet({
        title: 'App settings',
        sub: [u.name, co.name].filter(Boolean).join(' · '),
        body: `
          <div class="lr-group">
            ${row('push', 'bell', '#ff3b30', 'Notifications', push === 'on' ? 'On: trip updates come to this phone' : 'Off: tap to turn on')}
            ${bn ? row('bio', bioInfo.biometryType === 2 ? 'face' : 'finger', '#34c759', `Sign in with ${bn}`, savedBio ? 'On for ' + ((u.email) || 'this login') : 'Turns on after your next sign-in', toggle('bio', savedBio || settings.bioLogin)) : ''}
            ${bn ? row('lock', 'lock', '#5856d6', `Lock the app with ${bn}`, 'Asks again after 1 minute away', toggle('lock', settings.lock)) : ''}
            ${Haptics ? row('hap', 'wave', '#ff9500', 'Vibrate on taps', '', toggle('hap', settings.haptics)) : ''}
          </div>
          <div class="lr-group">
            ${bookUrl && (isStaff || u.role === 'customer') ? row('sharebook', 'share', '#007aff', isStaff ? 'Share your booking page' : `Share ${co.name || 'this company'}`, bookUrl.replace(/^https?:\/\//, '')) : ''}
            ${row('refresh', 'refresh', '#007aff', 'Refresh', 'Get the latest trips and settings')}
            ${Geo ? row('loc', 'pin', '#30b0c7', 'Location permission', 'Open phone settings') : ''}
          </div>
          <div class="lr-group">
            ${row('privacy', 'doc', '#8e8e93', 'Privacy policy')}
            ${row('terms', 'doc', '#8e8e93', 'Terms of service')}
            ${u.role ? row('delete', 'trash', '#ff3b30', 'Delete my account') : ''}
          </div>
          ${u.role ? `<div class="lr-group">${row('signout', 'out', '#8e8e93', 'Sign out', '', '')}</div>` : ''}
          <p class="lr-foot">LimoRelay ${esc(info.version || '')}${info.build ? ' (' + esc(info.build) + ')' : ''}</p>`,
        wire: (el, close) => {
          const on = (k, fn) => { const r = el.querySelector(`[data-k="${k}"]`); if (r) r.onclick = fn; };
          on('push', () => { close(); const ab = $('#appbtn'); if (ab) { passThrough = true; ab.click(); passThrough = false; } });
          on('sharebook', () => { shareIt({ title: co.name || 'Book a ride', text: `Book a ride with ${co.name || 'us'}`, url: bookUrl }); });
          on('refresh', () => { close(); refresh(); });
          on('loc', () => { Geo.openSettings().catch(() => {}); });
          on('privacy', () => openUrl(`${SITE.origin}/privacy.html`));
          on('terms', () => openUrl(`${SITE.origin}/terms.html`));
          on('delete', () => { close(); location.hash = 'account'; });
          on('signout', () => { close(); signOut(); });
          const t = (k) => el.querySelector(`[data-t="${k}"]`);
          if (t('hap')) t('hap').onchange = (e) => { settings.haptics = e.target.checked; saveSettings(); tap(); };
          if (t('lock')) t('lock').onchange = async (e) => {
            const want = e.target.checked;
            try { await Bio.verifyIdentity({ reason: want ? 'Turn on the app lock' : 'Turn off the app lock', useFallback: true, negativeButtonText: 'Cancel' }); settings.lock = want; saveSettings(); buzz('SUCCESS'); } catch (er) { e.target.checked = !want; }
          };
          if (t('bio')) t('bio').onchange = async (e) => {
            if (e.target.checked) { settings.bioLogin = true; delete settings.bioAsked; saveSettings(); return; }
            settings.bioLogin = false; saveSettings(); Bio.deleteCredentials({ server: SERVER }).catch(() => {});
          };
        },
      });
    }

    // ---------- refresh (button, pull-to-refresh) ----------
    function refresh() {
      const rb = $('#refreshbtn');
      if (rb) { passThrough = true; rb.click(); passThrough = false; } else location.reload();
    }
    window.LRApp = {
      // Called by the iPhone app's own pull-to-refresh control.
      pullRefresh() { if ($('.modal, [role="dialog"], .lr-sheet')) return false; buzz('SUCCESS'); refresh(); return true; },
    };
    if (!IOS) {
      // Android: pull down at the top of the screen to refresh.
      const ptr = document.createElement('div'); ptr.className = 'lr-ptr'; ptr.innerHTML = ICON.refresh; document.body.appendChild(ptr);
      let y0 = null, pulled = 0, armed = false;
      const scrolledParent = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement) { if (n.scrollTop > 0) return true; if (/^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName)) return true; if (n.classList && (n.classList.contains('lr-sheet') || n.classList.contains('modal') || n.id === 'map' || n.classList.contains('gm-style'))) return true; } return false; };
      document.addEventListener('touchstart', (e) => { y0 = (window.scrollY <= 0 && e.touches.length === 1 && !scrolledParent(e.target) && !$('.modal, .lr-sheet')) ? e.touches[0].clientY : null; pulled = 0; armed = false; }, { passive: true });
      document.addEventListener('touchmove', (e) => {
        if (y0 == null) return;
        pulled = Math.max(0, e.touches[0].clientY - y0);
        const d = Math.min(pulled * 0.5, 80);
        ptr.style.opacity = String(Math.min(1, d / 60)); ptr.style.transform = `translateY(${d - 20}px) rotate(${d * 4}deg)`;
        if (d >= 60 && !armed) { armed = true; tap('MEDIUM'); } else if (d < 60) armed = false;
      }, { passive: true });
      document.addEventListener('touchend', () => {
        if (y0 == null) return;
        y0 = null;
        if (armed) { ptr.classList.add('spin'); ptr.style.transform = 'translateY(40px)'; setTimeout(refresh, 250); }
        else { ptr.style.opacity = '0'; ptr.style.transform = 'translateY(-60px)'; }
      });
    }

    // ---------- share sheet ----------
    function shareIt(d) {
      if (!Share) return;
      Share.share({ title: d.title || '', text: d.text || '', url: d.url || '', dialogTitle: d.title || 'Share' }).catch(() => {});
    }
    try {
      Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => (Share ? Share.share({ title: (d && d.title) || '', text: (d && d.text) || '', url: (d && d.url) || '' }).then(() => undefined) : Promise.reject(new Error('Sharing is not available'))) });
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => !!(Share && d && !d.files) });
    } catch (e) { /* the browser one stays */ }

    // ---------- outside links open in an in-app browser ----------
    function openUrl(url) { if (Browser) Browser.open({ url, presentationStyle: 'popover', toolbarColor: '#ffffff' }).catch(() => window.open(url, '_blank')); else window.open(url, '_blank'); }
    document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a || e.defaultPrevented) return;
      let u; try { u = new URL(a.getAttribute('href'), location.href); } catch (er) { return; }
      if (!/^https?:$/.test(u.protocol)) return; // tel:, sms:, mailto: and maps stay with the phone
      const own = u.hostname === location.hostname;
      const ourPages = own && /\/(privacy|terms)\.html$/.test(u.pathname);
      if ((!own && !/stripe\.com$/.test(u.hostname)) || ourPages || (own && a.target === '_blank' && u.pathname !== '/')) { e.preventDefault(); openUrl(u.href); }
    });
    const winOpen = window.open;
    window.open = function (url, target, feat) {
      try { const u = new URL(url, location.href); if (/^https?:$/.test(u.protocol) && u.hostname !== location.hostname && !/stripe\.com$/.test(u.hostname)) { openUrl(u.href); return null; } } catch (e) { /* normal open */ }
      return winOpen.call(window, url, target, feat);
    };

    // ---------- live GPS that keeps going with the screen off ----------
    if (Geo) {
      const watches = new Map(); let seq = 0;
      const toPos = (l) => ({ coords: { latitude: l.latitude, longitude: l.longitude, accuracy: l.accuracy, altitude: l.altitude, altitudeAccuracy: l.altitudeAccuracy, heading: l.bearing, speed: l.speed }, timestamp: l.time || Date.now() });
      const toErr = (er) => ({ code: er && er.code === 'NOT_AUTHORIZED' ? 1 : 2, message: (er && er.message) || 'Location unavailable', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
      const keep = () => { if (!Awake) return; if (watches.size) Awake.keepAwake().catch(() => {}); else Awake.allowSleep().catch(() => {}); };
      const geo = {
        watchPosition(ok, bad) {
          const id = ++seq;
          const p = Geo.addWatcher({
            backgroundTitle: 'Trip in progress',
            backgroundMessage: 'Sharing your location with dispatch and your passenger until the trip is done.',
            requestPermissions: true, stale: false, distanceFilter: 10,
          }, (loc, er) => {
            if (er) { if (bad) bad(toErr(er)); if (er.code === 'NOT_AUTHORIZED') askLocationSettings(); return; }
            if (loc) { localStorage.setItem('lr-geo-ok', '1'); ok(toPos(loc)); }
          });
          watches.set(id, p); keep();
          return id;
        },
        clearWatch(id) {
          const p = watches.get(id); if (!p) return;
          watches.delete(id); keep();
          p.then((wid) => Geo.removeWatcher({ id: wid })).catch(() => {});
        },
        getCurrentPosition(ok, bad, opt) {
          let done = false;
          const p = Geo.addWatcher({ requestPermissions: true, stale: !!(opt && opt.maximumAge) }, (loc, er) => {
            if (done) return;
            if (er) { done = true; if (bad) bad(toErr(er)); } else if (loc) { done = true; localStorage.setItem('lr-geo-ok', '1'); ok(toPos(loc)); }
            p.then((wid) => Geo.removeWatcher({ id: wid })).catch(() => {});
          });
          const ms = (opt && opt.timeout) || 20000;
          setTimeout(() => { if (!done) { done = true; if (bad) bad({ code: 3, message: 'Timed out' }); p.then((wid) => Geo.removeWatcher({ id: wid })).catch(() => {}); } }, ms);
        },
      };
      try { Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geo }); } catch (e) { /* keep the browser one */ }
      // The site checks if location is already allowed to restart sharing by itself.
      if (navigator.permissions && navigator.permissions.query) {
        const q = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = (d) => (d && d.name === 'geolocation' ? Promise.resolve({ state: localStorage.getItem('lr-geo-ok') ? 'granted' : 'prompt', onchange: null }) : q(d));
      }
      // Screen kept on while sharing (the site asks for a wake lock).
      if (Awake) {
        try { Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: () => Awake.keepAwake().then(() => ({ released: false, release: () => Awake.allowSleep(), addEventListener() {} })) } }); } catch (e) { /* none */ }
      }
      let asked = false;
      function askLocationSettings() {
        if (asked) return; asked = true;
        sheet({
          title: 'Turn on location',
          sub: 'Dispatch and your passenger see where the car is only while a trip is in progress. Allow location for LimoRelay in your phone settings.',
          body: `<div class="lr-group">${row('open', 'pin', '#30b0c7', 'Open settings')}${row('no', 'out', '#8e8e93', 'Not now', '', '')}</div>`,
          wire: (el, close) => { el.querySelector('[data-k="open"]').onclick = () => { close(); Geo.openSettings().catch(() => {}); }; el.querySelector('[data-k="no"]').onclick = close; },
        });
      }
    }
    // Location updates go through the phone's own network code, so they still
    // reach dispatch when the app is in the background.
    if (Http && window.fetch) {
      const f0 = window.fetch.bind(window);
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (/\/api\/driver\.location$/.test(url) && init && init.method === 'POST' && document.hidden) {
          const abs = new URL(url, location.href).href;
          return Http.request({ url: abs, method: 'POST', headers: init.headers || {}, data: JSON.parse(init.body || '{}') })
            .then((r) => new Response(typeof r.data === 'string' ? r.data : JSON.stringify(r.data), { status: r.status, headers: { 'Content-Type': 'application/json' } }))
            .catch(() => f0(input, init));
        }
        return f0(input, init);
      };
    }

    // ---------- toasts get a matching buzz ----------
    new MutationObserver((list) => {
      for (const m of list) {
        const t = m.target;
        if (t && t.classList && t.classList.contains('toast') && !t.hidden) { buzz(t.classList.contains('bad') ? 'ERROR' : 'SUCCESS'); break; }
      }
    }).observe(document.body, { attributes: true, attributeFilter: ['hidden', 'class'], subtree: true });

    // ---------- offline banner ----------
    if (Net) {
      const ob = document.createElement('div'); ob.className = 'lr-offline'; ob.setAttribute('role', 'status'); ob.textContent = 'No internet connection';
      document.body.appendChild(ob);
      let wasOff = false;
      const show = (st) => {
        if (!st.connected) { ob.textContent = 'No internet connection'; ob.classList.add('on'); wasOff = true; buzz('WARNING'); }
        else if (wasOff) { ob.textContent = 'Back online'; setTimeout(() => ob.classList.remove('on'), 1600); wasOff = false; window.dispatchEvent(new Event('focus')); }
      };
      Net.addListener('networkStatusChange', show);
      Net.getStatus().then(show).catch(() => {});
    }

    // ---------- start ----------
    (async () => {
      await loadSettings();
      if (Bio) { try { bioInfo = await Bio.isAvailable({ useFallback: true }); } catch (e) { bioInfo = null; } }
      dress();
      if (settings.lock) lockNow();
    })();
  }
})();
