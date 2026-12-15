#!/usr/bin/env node
// Packs the LimoRelay screens into the phone app (www/), so the app no longer
// loads the website: screens open from the phone and only trip data comes from
// the server. Run before `npx cap sync` (the "Phone apps" workflow does).
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PUB = path.join(ROOT, 'public');
const OUT = path.join(__dirname, '..', 'www');
const SERVER = process.env.LIMO_ORIGIN || 'https://limorelay.com';

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const copy = (from, to) => fs.cpSync(from, path.join(OUT, to || path.basename(from)), { recursive: true });

for (const f of ['app.js', 'styles.css', 'native.js', 'pw-eye.js', 'privacy.html', 'terms.html', 'icons']) copy(path.join(PUB, f));
copy(path.join(PUB, 'media', 'vehicles'), path.join('media', 'vehicles'));
copy(path.join(ROOT, 'core.js'));

// The app's start page: the website's page, told where the server is.
let index = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8')
  .replace(/\s*<link rel="manifest"[^>]*>/, '')
  .replace('<script src="native.js"></script>', `<script>window.LIMO_ORIGIN = ${JSON.stringify(SERVER)};</script>\n  <script src="native.js"></script>`);
if (!index.includes('LIMO_ORIGIN')) throw new Error('index.html changed: could not add LIMO_ORIGIN');
fs.writeFileSync(path.join(OUT, 'index.html'), index);

// "Try the demo": the whole app with sample data, running on the phone with no account.
const { buildDemo } = require(path.join(ROOT, 'build-demo.js'));
const exit = `<a href="index.html" style="position:fixed;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;background:#15171c;color:#fff;padding:10px 16px;border-radius:999px;font:600 14px system-ui;text-decoration:none;box-shadow:0 4px 14px rgba(0,0,0,.3)">Exit demo</a>`;
fs.writeFileSync(path.join(OUT, 'demo.html'), buildDemo() + exit + '\n');

// Shown if the start page itself cannot load (should not happen: it is on the phone).
fs.writeFileSync(path.join(OUT, 'offline.html'), '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;background:#15171c;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:24px">LimoRelay could not open. Close the app and open it again.</body>');

console.log('Phone app screens packed into www/ (server: ' + SERVER + ')');
