// Store-app bridge: only does anything inside the App Store / Google Play app
// (Capacitor). In a normal browser window.LiveryNative stays null and the site
// works exactly as before. Load it before app.js.
'use strict';
window.LiveryNative = (function () {
  const C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return null;
  const P = C.Plugins || {};
  const platform = C.getPlatform(); // 'ios' or 'android'
  // An Android build without Firebase set up crashes if it asks for push; the build adds "LRNoPush" to the user agent then.
  const Push = (platform === 'android' && /LRNoPush/.test(navigator.userAgent)) ? null : P.PushNotifications;
  const App = P.App, Splash = P.SplashScreen;
  document.documentElement.classList.add('native-app', 'native-' + platform);
  if (Splash) Splash.hide().catch(() => {});

  let token = '', waiting = null;
  if (Push) {
    Push.addListener('registration', (t) => { token = t.value; if (waiting) { waiting.resolve(token); waiting = null; } });
    Push.addListener('registrationError', (e) => { if (waiting) { waiting.reject(new Error(e.error || 'registration failed')); waiting = null; } });
  }

  const api = {
    platform,
    // 'granted', 'denied' or 'prompt': same meaning as Notification.permission.
    async permission() {
      if (!Push) return 'denied';
      const p = await Push.checkPermissions();
      return p.receive === 'granted' ? 'granted' : p.receive === 'denied' ? 'denied' : 'default';
    },
    async askPermission() {
      if (!Push) return 'denied';
      const p = await Push.requestPermissions();
      return p.receive === 'granted' ? 'granted' : 'denied';
    },
    // The phone's notification address, e.g. "fcm:abc…" or "apns:abc…". Asks
    // Apple or Google for it once per launch.
    async pushEndpoint() {
      if (!Push || (await api.permission()) !== 'granted') return '';
      if (!token) {
        const got = new Promise((resolve, reject) => { waiting = { resolve, reject }; });
        await Push.register();
        await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), 15000))]);
      }
      return (platform === 'ios' ? 'apns:' : 'fcm:') + token;
    },
    // Tapping a notification opens the right screen (the server sends a #hash).
    onOpen(fn) {
      if (Push) Push.addListener('pushNotificationActionPerformed', (a) => { const d = (a.notification && a.notification.data) || {}; if (d.hash) fn(String(d.hash)); });
    },
    // A notification that arrives while the app is open on screen.
    onShow(fn) {
      if (Push) Push.addListener('pushNotificationReceived', (n) => fn({ title: n.title, body: n.body, hash: (n.data && n.data.hash) || '' }));
    },
  };

  // Keep the box being typed in visible above the keyboard (e.g. the password box).
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) setTimeout(() => { try { t.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {} }, 350);
  });
  // Android back button: go back a screen, or leave the app from the first one.
  if (App) App.addListener('backButton', (e) => { if (e.canGoBack) history.back(); else App.exitApp(); });
  // Coming back to the app refreshes what's on screen.
  if (App) App.addListener('resume', () => window.dispatchEvent(new Event('focus')));

  // ---- Phone features (App Store / Google Play app only) --------------------
  const Geo = P.BackgroundGeolocation, Notes = P.LocalNotifications, Haptics = P.Haptics,
    Sheet = P.ActionSheet, Launch = P.AppLauncher, Bio = P.BiometricAuthNative;
  const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* blocked */ } } };
  const openUrl = (url) => (Launch ? Launch.openUrl({ url }).catch(() => { location.href = url; }) : (location.href = url));

  // Trip GPS that keeps running with the screen locked or the app in the background.
  // onFix gets { latitude, longitude, accuracy }; resolves to a stop() function.
  api.watchLocation = Geo ? async (onFix, onErr) => {
    const id = await Geo.addWatcher({
      backgroundTitle: 'LimoRelay: on a trip',
      backgroundMessage: 'Sharing your location with dispatch and your passenger until drop-off.',
      requestPermissions: true, stale: false, distanceFilter: 15,
    }, (loc, err) => {
      if (err) { onErr(err.code === 'NOT_AUTHORIZED' ? 'denied' : 'unsupported'); return; }
      if (loc) onFix({ latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy });
    });
    return () => { Geo.removeWatcher({ id }).catch(() => {}); };
  } : null;

  // Trip reminders the phone sets itself: they ring 70 and 15 minutes before pickup,
  // even with no signal. Only the time and booking number show on the lock screen.
  const numId = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h) % 2000000000; };
  let notesAsked = false;
  api.tripsLoaded = async (trips) => {
    if (!Notes) return;
    try {
      const pend = await Notes.getPending();
      if (pend.notifications.length) await Notes.cancel({ notifications: pend.notifications.map((n) => ({ id: n.id })) });
      const now = Date.now(), list = [];
      for (const t of trips || []) {
        if (!t || !t.pickupAt || /^(completed|cancelled|no_show|on_board|arrived)$/.test(t.status)) continue;
        const at = new Date(t.pickupAt).getTime();
        const time = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        for (const min of [70, 15]) {
          const when = at - min * 60000;
          if (when <= now + 30000) continue;
          list.push({ id: numId(t.id + ':' + min), title: min === 70 ? 'Trip in 70 minutes' : 'Pickup in 15 minutes', body: `${t.ref || 'Your next trip'} at ${time}. Open LimoRelay for the details.`, schedule: { at: new Date(when), allowWhileIdle: true }, extra: { hash: '#driver' } });
        }
      }
      if (!list.length) return;
      let perm = await Notes.checkPermissions();
      if (perm.display !== 'granted' && !notesAsked) { notesAsked = true; perm = await Notes.requestPermissions(); }
      if (perm.display === 'granted') await Notes.schedule({ notifications: list.slice(0, 60) });
    } catch (e) { /* reminders are a bonus */ }
  };
  if (Notes) Notes.addListener('localNotificationActionPerformed', (a) => { const h = a.notification && a.notification.extra && a.notification.extra.hash; if (h) location.hash = h; });

  // Directions: the phone asks which maps app to use (Apple Maps, Google Maps, Waze).
  document.addEventListener('click', async (e) => {
    const a = e.target && e.target.closest && e.target.closest('a[href^="https://www.google.com/maps"]');
    if (!a || !Sheet) return;
    e.preventDefault(); e.stopPropagation();
    const u = new URL(a.href), q = u.searchParams;
    const dest = q.get('destination') || q.get('query') || '', from = q.get('origin') || '';
    const apple = 'maps://?' + (q.get('query') ? 'q=' + encodeURIComponent(dest) : (from ? 'saddr=' + encodeURIComponent(from) + '&' : '') + 'daddr=' + encodeURIComponent(dest) + '&dirflg=d');
    const opts = platform === 'ios'
      ? [{ title: 'Apple Maps', url: apple }, { title: 'Google Maps', url: a.href }, { title: 'Waze', url: 'https://waze.com/ul?navigate=yes&q=' + encodeURIComponent(dest) }]
      : [{ title: 'Google Maps', url: a.href }, { title: 'Waze', url: 'https://waze.com/ul?navigate=yes&q=' + encodeURIComponent(dest) }];
    try {
      const r = await Sheet.showActions({ title: 'Open directions in', options: [...opts.map((o) => ({ title: o.title })), { title: 'Cancel', style: 'CANCEL' }] });
      const pick = opts[r.index]; if (pick) openUrl(pick.url);
    } catch (err) { openUrl(a.href); }
  }, true);

  // A small tap you can feel on the main buttons (start trip, arrived, complete...).
  if (Haptics) document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('.btn.primary, .btn.brand, [data-act]');
    if (b) Haptics.impact({ style: 'MEDIUM' }).catch(() => {});
  }, true);

  // Face ID / fingerprint: after signing in, the app offers to open with Face ID.
  // When on, LimoRelay asks for it when opened and after 5 minutes away.
  const BIO_KEY = 'lr-bio', signedIn = () => !!(ls.get('livery-session'));
  let bioName = 'Face ID', bioOk = false, lockedAt = 0, locking = false;
  const bioReady = Bio ? Bio.checkBiometry().then((r) => {
    bioOk = !!r.isAvailable;
    const types = r.biometryTypes || [r.biometryType];
    bioName = platform === 'android' ? 'your fingerprint' : types.includes(2) ? 'Face ID' : 'Touch ID';
  }).catch(() => { bioOk = false; }) : Promise.resolve();
  function cover(html) {
    let el = document.getElementById('lr-lock');
    if (!el) { el = document.createElement('div'); el.id = 'lr-lock'; el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#15171c;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:32px;text-align:center;font-family:system-ui,-apple-system,sans-serif'; document.body.appendChild(el); }
    el.innerHTML = html; return el;
  }
  const uncover = () => { const el = document.getElementById('lr-lock'); if (el) el.remove(); };
  const btn = 'font:600 17px system-ui;padding:14px 22px;border-radius:12px;border:0;min-width:240px';
  async function unlock() {
    if (locking || !Bio || ls.get(BIO_KEY) !== 'on' || !signedIn()) return;
    await bioReady; if (!bioOk) return;
    locking = true;
    const el = cover(`<div style="font:700 22px system-ui">LimoRelay is locked</div><button id="lr-unlock" style="${btn};background:#d8a24a;color:#15171c">Unlock with ${bioName}</button><button id="lr-out" style="${btn};background:transparent;color:#fff;border:1px solid #555">Sign out</button>`);
    const go = () => Bio.internalAuthenticate({ reason: 'Unlock LimoRelay', cancelTitle: 'Cancel', allowDeviceCredential: true, iosFallbackTitle: 'Use passcode' }).then(() => { locking = false; uncover(); }).catch(() => {});
    el.querySelector('#lr-unlock').onclick = go;
    el.querySelector('#lr-out').onclick = () => { ls.set('livery-session', null); ls.set(BIO_KEY, null); locking = false; uncover(); location.hash = 'signin'; location.reload(); };
    go();
  }
  api.signedIn = async () => {
    if (!Bio || ls.get(BIO_KEY)) return;
    await bioReady; if (!bioOk) return;
    const el = cover(`<div style="font:700 22px system-ui">Open LimoRelay with ${bioName}?</div><div style="opacity:.75;max-width:320px">Next time you open the app, ${bioName} unlocks it. You stay signed in.</div><button id="lr-yes" style="${btn};background:#d8a24a;color:#15171c">Use ${bioName}</button><button id="lr-no" style="${btn};background:transparent;color:#fff;border:1px solid #555">Not now</button>`);
    el.querySelector('#lr-yes').onclick = () => Bio.internalAuthenticate({ reason: `Turn on ${bioName} for LimoRelay`, cancelTitle: 'Cancel', allowDeviceCredential: true }).then(() => { ls.set(BIO_KEY, 'on'); uncover(); }).catch(() => uncover());
    el.querySelector('#lr-no').onclick = () => { ls.set(BIO_KEY, 'off'); uncover(); };
  };
  api.signedOut = () => { ls.set(BIO_KEY, null); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', unlock); else unlock();
  if (App) {
    App.addListener('pause', () => { lockedAt = Date.now(); });
    App.addListener('resume', () => { if (lockedAt && Date.now() - lockedAt > 5 * 60000) unlock(); });
  }
  return api;
})();
