/*
 * Livery core: all booking, dispatch, pricing, fleet, driver and billing rules.
 *
 * The same file runs on the Node server (server.js) and inside the browser
 * for the offline demo. It knows nothing about HTTP or storage: callers pass
 * in load/save/hash/randomId functions and then use core.call(token, method, args).
 *
 * Every method checks the caller's role and company, so one company can never
 * read or change another company's trips, drivers, vehicles or customers.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.LimoCore = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCHEMA_VERSION = 5;
  const VEHICLE_TYPES = ['Sedan', 'SUV', 'Business Van', 'Sprinter Van', 'Mini Bus'];
  const SERVICES = { transfer: 'Transfer', airport: 'Airport transfer', hourly: 'By the hour' };
  const EVENT_TYPES = ['Wedding', 'Prom or homecoming', 'Corporate event', 'Airport group', 'Night out', 'Funeral', 'Tour', 'Other'];
  const DEFAULT_QUOTE = { validDays: 7 }; // no deposits: the customer saves a card instead
  // Who cancelled a ride, picked by the office when it cancels.
  const CANCEL_WHO = ['Passenger', 'Office', 'Travel agent', 'Chauffeur', 'Affiliate', 'Other'];
  const STATUS_LABELS = {
    confirmed: 'Confirmed', assigned: 'Driver assigned', accepted: 'Driver accepted',
    en_route: 'On the way', arrived: 'Arrived', on_board: 'Passenger on board',
    completed: 'Completed', cancelled: 'Cancelled',
  };
  // What the driver's single "next" button moves a trip to.
  const DRIVER_FLOW = { accepted: 'en_route', en_route: 'arrived', arrived: 'on_board', on_board: 'completed' };
  const ACTIVE = ['assigned', 'accepted', 'en_route', 'arrived', 'on_board'];
  // LimoRelay is free for every company (Dawit, 2026-11-28): one Free plan with
  // dispatch, the driver app and the passenger app. No monthly fee, no setup
  // fee and no trial. Texts: a monthly allowance, then paid text packs.
  // Platform contact address: shown on the home page and used as reply-to on emails that come from LimoRelay itself.
  const PLATFORM_EMAIL = 'info@limorelay.com';
  // Optional paid help: LimoRelay loads the company's cars, rates and
  // customers for them. One time, never required (Dawit, 2026-11-28).
  const SETUP_HELP_PRICE = 199;
  const PLANS = {
    free: { label: 'Free', monthly: 0, setup: 0, texts: 500, note: 'Everything included, free' },
  };
  const YEARLY_MONTHS = 10; // a yearly plan costs 10 months: 2 months free
  const TRIAL_DAYS = 30;
  // What Carina Ride's phone agent knows at the start (from carinaride.com). The office can edit it under Phone agent.
  const CARINA_AGENT_NOTES = "Carina Ride: private chauffeur and shuttle service at 16704 International Blvd Unit D, SeaTac, WA 98188, 2 minutes from Sea-Tac Airport. Open 24/7 including holidays. Main line (206) 319-9196, info@carinaride.com, WhatsApp (206) 403-0078 (messages only). Only your group rides, no extra stops, no surge pricing; the price is per vehicle and fixed when booked. 4.9 stars from 181 Google reviews. Chauffeurs are vetted, trained, background-checked and dressed for business.\n\nServices (book these): Sea-Tac Airport car service (door to door, flight tracking, meet and greet at baggage claim with a name sign, or curbside). SeaTac airport shuttle, private or group. Private shuttle to and from Sea-Tac and the cruise piers (Pier 66 and Pier 91, also hotels and homes). Seattle airport limo service. Corporate car service with monthly invoicing and corporate accounts. Sprinter and group vans up to 14 passengers. Hourly chauffeur (keep a car and driver as long as you need). Weddings and events. Game days and concerts at the Seattle stadiums and arenas. Airline crew rides from SEA to crew hotels. Long-distance rides to Vancouver BC, Whistler, Portland, Leavenworth and Suncadia. Black car with car seats. Electric car service (Tesla Model Y). Holiday airport rides. Travel agent accounts with agent pricing on key routes.\n\nTours (send to the office, they plan them): Woodinville wine tours, Seattle private tours, Mount Rainier, Snoqualmie Falls, and any custom tour.\n\nArea: all of Puget Sound, 38 cities, including Seattle, Bellevue, Redmond, Kirkland, Renton, Tacoma, Everett, Woodinville, Tukwila, Burien, Kent, Federal Way, Mercer Island, Issaquah, Sammamish, Bothell, Lynnwood, Edmonds, Shoreline, Mukilteo, Mill Creek, Marysville, Auburn, Puyallup, Lakewood and JBLM, Gig Harbor, Olympia, Lacey, Bainbridge Island, Bremerton, Snoqualmie and North Bend. Airports: Sea-Tac (SEA) and Paine Field (PAE).\n\nFleet (max passengers and bags): Cadillac XTS sedan 3 and 3; Tesla Model Y 3 and 3; Chevrolet Suburban 5 and 5; Lincoln Navigator 5 and 5; Ford Transit 8 passengers; Ford Transit or Mercedes Sprinter 14 passengers. Ask about large items.\n\nCar seats: rear-facing infant, toddler and booster; ask each child's age. Book at least 24 hours ahead when possible. Payment is due at least 24 hours before pickup by the secure card link we text.";
  const DEFAULT_RATES = {
    currency: 'USD', base: 15, perMile: 3.75, minFare: 85, hourly: 95, minHours: 3,
    gratuityPct: 20, taxPct: 0, waitPerMin: 1.5,
    multipliers: { 'Sedan': 1, 'SUV': 1.3, 'Business Van': 1.9, 'Sprinter Van': 1.7, 'Mini Bus': 2.6 },
  };
  // Automatic price adjustments, add-ons and promo codes for each company.
  const DEFAULT_PRICING = {
    nightPct: 15, nightStart: 22, nightEnd: 5,
    weekendPct: 0,
    locationFees: [], // extra % on the fare for pickups at chosen places (stadiums, arenas)
    bizPct: 0, // discount for business rides: a guest who books as a business traveller, or a company account
    busyPct: 20, busyThreshold: 75, // add busyPct when this % of a vehicle type is already booked around that time
    // Stops are priced by the extra miles they add plus the wait booked at each
    // one (stopWait minutes by default, at the waiting rate). extraStop is an
    // optional fixed fee on top.
    addons: { childSeat: 20, boosterSeat: 0, meetGreet: 25, extraStop: 0, stopWait: 10 },
    peakDates: [],
    promos: [],
  };
  const DEFAULT_FLIGHT = { autoAdjust: true, minDelay: 10 };
  // Texts each company gets per month, and the packs it can buy when it runs
  // out. The platform owner can change these (db.textPlan). Emails are unlimited.
  // Pay as you go (Dawit, 2026-11-28): each company pays for the texts it uses,
  // perText each, billed on the 1st for the month before. Packs are the old way.
  const DEFAULT_TEXTS = { included: 0, packSize: 500, packPrice: 15, warnPct: 80, payAsYouGo: true, perText: 0.05, plans: { free: 0 } };
  // Messages to passengers: confirmation, 24-hour reminder, review request.
  // Passenger texts and emails a company can reword. {words} in braces are
  // filled in per trip; the *_line ones are whole sentences or empty.
  const MSG_TEMPLATES = {
    confirm_sms: { label: 'Booking confirmed (text)', text: '{company}:\nBooking {ref}\nConfirmed for {pickup_date}\nTime: {pickup_clock}\nFrom: {pickup}\nTotal: {total}\n{landing_short_line}\n{call_line}' },
    confirm_email: { label: 'Booking confirmed (email)', text: "Hi {hi_name},\n\nYour ride is confirmed.\n\nTrip confirmation: {ref}\nName: {passenger_name}\nCellphone: {cellphone}\nPickup Date and Time: {pickup_time}\nPickup Address: {pickup}\nDestination: {destination}\n{flight_info_line}Vehicle: {vehicle_choice}\nPassengers: {passenger_count}\nBags: {bag_count}\nTotal: {total}\n{landing_block}\nIf you need to change or cancel, {contact}.\n\nSincerely,\n{signer}" },
    reminder_sms: { label: '24-hour reminder (text)', text: "{company}:\n\nReminder for RES: {ref}\n\nName: {passenger_name}\nPickup Date and Time: {pickup_time}\nPickup Address: {pickup}\nDestination: {destination}\n{flight_remind_line}Vehicle: {vehicle_choice}\nPassengers: {passenger_count}\n{chauffeur_info_line}\nNeed to change something? Call {phone}." },
    reminder_email: { label: '24-hour reminder (email)', text: "{company}:\n\nReminder for RES: {ref}\n\nName: {passenger_name}\nPickup Date and Time: {pickup_time}\nPickup Address: {pickup}\nDestination: {destination}\n{flight_remind_line}Vehicle: {vehicle_choice}\nPassengers: {passenger_count}\n{chauffeur_info_line}\nNeed to change something? Call {phone}.\n\nSincerely,\n{signer}" },
    accepted: { label: 'Chauffeur confirmed', text: '{company}:\n\nYour chauffeur for RES: {ref}\n\n{chauffeur_block}' },
    en_route: { label: 'On the way', text: '{company}:\n\nYour chauffeur is on the way for RES: {ref}\n\n{chauffeur_block}{track_block}' },
    approach: { label: 'About 10 minutes away', text: '{company}:\n\nYour chauffeur is about 10 minutes away for RES: {ref}\n\n{chauffeur_block}{track_block}' },
    arrived: { label: 'Chauffeur arrived', text: '{company}:\n\nYour chauffeur has arrived for RES: {ref}\n\n{chauffeur_block}\nPickup: {pickup}' },
    receipt: { label: 'Receipt (email)', text: '{company}: thanks for riding with us. Receipt for {ref}: {total}.' },
    review_sms: { label: 'Review request (text)', text: '{company}:\n\nThank you for riding with us{driver_and}. How was your trip?\n\nRate it in one tap: {review_link}' },
    review_email: { label: 'Review request (email)', text: '{company}:\n\nThank you for riding with us{driver_and}. How was your trip?\n\nRate it in one tap: {review_links}\n\nSincerely,\n{signer}' },
    cancelled: { label: 'Booking cancelled', text: '{company}: booking {ref} has been cancelled.' },
    no_show: { label: 'No-show', text: "{company}: your chauffeur waited{waited} at {pickup} and couldn't find you, so {ref} is closed as a no-show.{fee_line}{wrong_line}" },
    card_charged: { label: 'Fare charged to card', text: '{company}: we charged {amount} to your card ending {last4} for ride {ref}, {pickup_time}.' },
    card_extra: { label: 'Extras charged to card', text: '{company}: extras on ride {ref} ({extras}) came to {amount}, charged to your card ending {last4}.' },
    card_refund: { label: 'Refund to card', text: '{company}: we refunded {amount} to your card ending {last4} for {ref}.' },
    card_failed: { label: "Card couldn't be charged", text: "{company}: we couldn't charge {amount} to your card ending {last4} for ride {ref}. Please add a card here: {card_link}{call_line}" },
  };
  const MSG_WORDS = ['company', 'ref', 'passenger', 'pickup_time', 'pickup_date', 'pickup_clock', 'pickup', 'dropoff', 'vehicle_type', 'passengers', 'ride', 'driver', 'driver_first', 'driver_and', 'vehicle', 'plate', 'vehicle_line', 'car_line', 'total', 'phone', 'flight', 'track_link', 'review_link', 'review_links', 'call_line', 'wrong_line', 'dropoff_line', 'flight_line', 'flight_short_line', 'flight_track_line', 'chauffeur_line', 'track_line', 'landing_line', 'landing_short_line', 'waited', 'fee', 'fee_line', 'amount', 'last4', 'extras', 'card_link', 'hi_name', 'dropoff_to', 'signer', 'contact', 'passenger_name', 'cellphone', 'destination', 'flight_info_line', 'vehicle_choice', 'passenger_count', 'bag_count', 'landing_block', 'chauffeur_block', 'track_block', 'flight_remind_line', 'chauffeur_info_line'];
  const INCIDENT_KINDS = { accident: 'Accident', damage: 'Vehicle damage', injury: 'Injury', complaint: 'Complaint', lost_item: 'Lost item', other: 'Other' };
  const DEFAULT_CLIENT_MSGS = { confirmText: true, confirmEmail: true, officeNew: true, remind24: true, approach: true, review: true, reviewPrivate: true, invoiceRemind48: true, officePaid: true, confirmOnText: true, reviewDelayMin: 0, reviewUrl: '', reviewTripadvisor: '', reviewYelp: '' };
  // Corporate accounts: payment terms in days (0 = due on receipt).
  const ACCOUNT_TERMS = [0, 15, 30, 45];
  // Smart dispatch: auto-assign, accept timer, reminders, late-start alert.
  const DEFAULT_DISPATCH = { autoAssign: false, horizonHours: 24, acceptMin: 20, onNoAnswer: 'next', remindEvening: true, eveningHour: 18, remindBeforeMin: 120, lateStartMin: 20, lateAlert1: 60, lateAlert2: 30, minNoticeHours: 3, wakeCall: false, wakeMin: 60, wakeBeforeHour: 9, wakeRetryMin: 10 };
  // Automatic farm-out: send a trip to network partners, in the company's order,
  // when its own drivers can't cover it. Off until the company turns it on.
  const DEFAULT_AUTOFARM = { on: false, noDriver: true, lastCallHours: 2, ratePct: 87.5, answerMin: 15, partners: [], postToBoard: false };
  // Suitcases each vehicle type takes; companies can change these.
  // Photos for the sample fleet, by VIN. The demo page passes them in as data
  // URLs; the server serves them from public/media/vehicles.
  const SAMPLE_PHOTO_OF = { '1G6KB5RS4LU184417': 'sedan', '5LMJJ3LT2REL08820': 'suv', '1FBAX2CG5PKA01200': 'van10', W1W4EBHY3PT127764: 'van14' };
  // A stand-in photo for each type, used on booking cards until the company adds its own.
  const TYPE_PHOTO = { 'Sedan': 'sedan', 'SUV': 'suv', 'Business Van': 'van10', 'Sprinter Van': 'van14', 'Mini Bus': 'minibus' };
  const samplePhoto = (k) => ((typeof globalThis !== 'undefined' && globalThis.LIMO_CAR_PHOTOS) || {})[k] || `/media/vehicles/${k}.jpg`;
  // Hourly rate for a vehicle type: its own rate when the company set one,
  // otherwise the sedan hourly rate times the type's multiplier.
  // Same for base fare and per-mile rate (rates.baseBy, rates.perMileBy).
  const RATE_BY = ['base', 'perMile', 'hourly', 'minFare'];
  const rateBy = (r, key, type) => { const own = num(r[key + 'By'] && r[key + 'By'][type], 0); return own > 0 ? own : round2(num(r[key], 0) * num(r.multipliers && r.multipliers[type], 1)); };
  const hourlyRate = (r, type) => rateBy(r, 'hourly', type);
  // Vehicle types from fewest seats to most: by the biggest car the company has
  // of each type, or a usual size for types it has no car of.
  const USUAL_SEATS = { 'Sedan': 3, 'SUV': 6, 'Business Van': 8, 'Sprinter Van': 14, 'Mini Bus': 24 };
  function typesBySize(vehicles) {
    const cap = {};
    for (const v of vehicles || []) if (v.status !== 'retired') cap[v.type] = Math.max(cap[v.type] || 0, v.capacity || 0);
    const seats = (t) => cap[t] || USUAL_SEATS[t];
    return VEHICLE_TYPES.slice().sort((a, b) => seats(a) - seats(b) || VEHICLE_TYPES.indexOf(a) - VEHICLE_TYPES.indexOf(b));
  }
  const bySeats = (a, b) => (a.capacity || 0) - (b.capacity || 0) || VEHICLE_TYPES.indexOf(a.type) - VEHICLE_TYPES.indexOf(b.type) || String(a.name || '').localeCompare(String(b.name || ''));
  // Checked (large) bags per vehicle type; a company can change these in Settings.
  const DEFAULT_BAGS = { 'Sedan': 3, 'SUV': 4, 'Business Van': 10, 'Sprinter Van': 14, 'Mini Bus': 24 };
  // Carry-ons per vehicle type, on top of the checked bags (Dawit 2026-11-12).
  const DEFAULT_CARRY = { 'Sedan': 2, 'SUV': 3, 'Business Van': 5, 'Sprinter Van': 7, 'Mini Bus': 12 };
  // Do these bags fit? A sedan with any carry-on takes one checked bag fewer
  // (3 checked, or 2 checked and 2 carry-ons). A carry-on over the limit may
  // use a free checked-bag place.
  function bagFits(type, cap, carryCap, checked, carry) {
    checked = Number(checked) || 0; carry = Number(carry) || 0; cap = Number(cap) || 0; carryCap = Number(carryCap) || 0;
    const c = type === 'Sedan' && carry > 0 ? Math.max(0, cap - 1) : cap;
    return checked <= c && Math.max(0, carry - carryCap) <= c - checked;
  }
  // Cancellation and free waiting, shown to customers when they book.
  // Travel agents and other bookers who book rides for their clients earn a
  // commission on the ride price (before gratuity and tax).
  const DEFAULT_AGENTS = { commissionPct: 10, on: true };
  const DEFAULT_POLICY = { editHours: 24, cancelHours: 24, cancelFeePct: 100, waitAirport: 60, waitOther: 20, noShowFeePct: 100, chargeWhen: 'booking', chargeHours: 24 };
  // Ride preferences a passenger can ask for; saved on their profile.
  const TEMPS = { '': 'No preference', cool: 'Cool', warm: 'Warm' };
  const MUSIC = { '': 'No preference', soft: 'Soft music', none: 'No music', own: 'Own music by Bluetooth' };
  const MAX_STOPS = 5;
  const STOP_WAITS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
  const anA = (w) => (/^(SUV|[AEIOU])/.test(w) ? 'An' : 'A');
  const VEHICLE_STATUS = { active: 'In service', maintenance: 'In the shop', retired: 'Retired' };
  const MAINT_KINDS = ['Oil change', 'Scheduled service', 'Tires', 'Brakes', 'Inspection', 'Repair', 'Detailing', 'Other'];
  const PAY_TYPES = { percent: '% of fare', hourly: 'Per hour', perTrip: 'Per trip' };
  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const AIRLINES = {
    AA: 'American Airlines', UA: 'United Airlines', DL: 'Delta Air Lines', WN: 'Southwest Airlines', B6: 'JetBlue',
    AS: 'Alaska Airlines', NK: 'Spirit Airlines', F9: 'Frontier Airlines', BA: 'British Airways', LH: 'Lufthansa',
    AF: 'Air France', EK: 'Emirates', AC: 'Air Canada', KL: 'KLM', QR: 'Qatar Airways', ET: 'Ethiopian Airlines',
  };

  class ApiError extends Error {
    constructor(message, status) { super(message); this.status = status || 400; }
  }
  const fail = (msg, status) => { throw new ApiError(msg, status); };

  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const money = (n) => round2(n).toFixed(2);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max || 300);
  const num = (v, def) => { const n = Number(v); return Number.isFinite(n) ? n : def; };
  const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
  const slugify = (s) => str(s, 60).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const dateOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const addMonths = (iso, n) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString(); };
  const fnv = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const daysUntil = (dateStr, from) => Math.floor((new Date(dateStr + 'T12:00:00Z').getTime() - from.getTime()) / 86400000);

  // Date parts in the company's own time zone, used for night, weekend and shift rules.
  function localParts(iso, tz) {
    try {
      const f = new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
      const p = {};
      for (const x of f.formatToParts(new Date(iso))) p[x.type] = x.value;
      return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute), day: p.weekday.slice(0, 3).toLowerCase() };
    } catch (e) {
      const d = new Date(iso);
      return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes(), day: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][d.getUTCDay()] };
    }
  }

  // A wall-clock date and time in a company's time zone, as an ISO instant.
  // Accepts 2026-10-14 or 10/14/2026, and 14:30 or 2:30 PM.
  function localToIso(date, time, c) {
    let y, mo, d;
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(date).trim());
    if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
    else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(String(date).trim()))) [mo, d, y] = [+m[1], +m[2], +m[3] < 100 ? 2000 + +m[3] : +m[3]];
    else return null;
    const t = /^(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?$/i.exec(String(time).trim());
    if (!t) return null;
    let h = +t[1]; const mi = +t[2];
    if (t[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (/^p/i.test(t[3]) ? 12 : 0); }
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
    // Guess UTC, then correct by the zone's offset at that moment (twice, for DST edges).
    let ms = Date.UTC(y, mo - 1, d, h, mi);
    for (let i = 0; i < 2; i++) {
      const p = localParts(new Date(ms).toISOString(), c.timezone);
      const [py, pm, pd] = p.date.split('-').map(Number);
      ms += Date.UTC(y, mo - 1, d, h, mi) - Date.UTC(py, pm - 1, pd, p.hour, p.minute);
    }
    const back = localParts(new Date(ms).toISOString(), c.timezone);
    if (back.date !== `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`) return null;
    return new Date(ms).toISOString();
  }

  // ---- Live services -------------------------------------------------------
  // The server plugs real maps and flight data in here (see providers.js).
  // A hook returns null when it has nothing, and the built-in estimate is used.
  const providers = { route: null, flight: null, places: null };
  function setProviders(p) { Object.assign(providers, p || {}); }

  // ---- Distance --------------------------------------------------------------

  // Stand-in for a maps service. Gives a stable, plausible distance for two
  // addresses so quotes are repeatable. Replace with Google Maps Distance Matrix.
  function estimateRoute(a, b) {
    const x = str(a).toLowerCase().replace(/\s+/g, ' ');
    const y = str(b).toLowerCase().replace(/\s+/g, ' ');
    if (!x || !y) return { miles: 0, minutes: 0 };
    if (x === y) return { miles: 1, minutes: 5 };
    if (providers.route) { const r = providers.route(str(a), str(b)); if (r) return r; }
    const miles = 4 + (fnv(x < y ? x + '|' + y : y + '|' + x) % 380) / 10;
    return { miles: round2(miles), minutes: Math.round(miles * 2.1 + 8) };
  }

  // Distance and time through each stop in turn, plus 5 minutes at each stop.
  function routeVia(points) {
    let miles = 0, minutes = 0;
    for (let i = 0; i < points.length - 1; i++) { const r = estimateRoute(points[i], points[i + 1]); miles += r.miles; minutes += r.minutes; }
    return { miles: round2(miles), minutes: minutes + 5 * Math.max(0, points.length - 2) };
  }

  // Minutes booked at stop i (trip.stopWaits), else the company default.
  function stopWait(b, i, def) {
    const w = Array.isArray(b.stopWaits) ? num(b.stopWaits[i], NaN) : NaN;
    return w >= 0 && w <= 240 ? Math.round(w) : def;
  }

  const AIRPORT_RE = /airport|terminal|\b(jfk|lga|ewr|lax|sfo|ord|mdw|atl|dca|iad|bwi|dfw|iah|sea|bfi|pae|mia|bos|den|phx|las|msp|dtw|clt|phl)\b/i;
  // Cruise and ferry terminals are not airports.
  // A pickup or drop-off must be a real place: a street address, an airport,
  // or a named place with its city ("Space Needle, Seattle"). Just a city,
  // state or ZIP ("Seattle", "Seattle, WA, USA") is not enough for a chauffeur.
  const STATE_NAMES = 'alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia'.split('|');
  function exactAddress(addr) {
    const a = str(addr).trim();
    if (!a) return false;
    if (isAirport(a) && (/airport|terminal/i.test(a) || /\b[A-Z]{3}\b/.test(a))) return true;
    // Drop the state, country and ZIP; what's left must have a street number or two parts (place, city).
    const raw = a.toLowerCase().split(',').map((x) => x.trim().replace(/\s+\d{5}(-\d{4})?$/, '').trim()).filter(Boolean);
    const code = raw.some((x) => /^[a-z]{2}$/.test(x) && !['us'].includes(x));
    const parts = raw.filter((x) => !/^(usa|us|united states( of america)?|[a-z]{2}|\d{5}(-\d{4})?)$/.test(x) && (code || !STATE_NAMES.includes(x)));
    if (parts.some((x) => /\d/.test(x))) return true;
    return parts.length >= 2;
  }
  const isAirport = (addr) => AIRPORT_RE.test(str(addr)) && !/cruise|ferry|pier \d/i.test(str(addr));
  const airportCode = (addr) => { const m = str(addr).match(/\b(JFK|LGA|EWR|LAX|SFO|ORD|MDW|ATL|DCA|IAD|BWI|DFW|IAH|SEA|BFI|PAE|MIA|BOS|DEN|PHX|LAS|MSP|DTW|CLT|PHL)\b/i); return m ? m[1].toUpperCase() : ''; };

  // ---- Address suggestions -------------------------------------------------

  // Stand-in for Google Places Autocomplete: a list of well-known places per
  // region plus the caller's own recent addresses. Replace suggestPlaces() with
  // a server-side call to Places (keep the same return shape).
  const PLACES = {
    seattle: [
      ['Seattle-Tacoma International Airport (SEA)', '17801 International Blvd, SeaTac, WA 98158', 'airport'],
      ['Boeing Field, King County International Airport (BFI)', '7277 Perimeter Rd S, Seattle, WA 98108', 'airport'],
      ['Paine Field Airport (PAE)', '3300 100th St SW, Everett, WA 98204', 'airport'],
      ['King Street Station', '303 S Jackson St, Seattle, WA 98104', 'place'],
      ['Seattle Cruise Terminal, Pier 66', '2225 Alaskan Way, Seattle, WA 98121', 'place'],
      ['Smith Cove Cruise Terminal, Pier 91', '2001 W Garfield St, Seattle, WA 98119', 'place'],
      ['Fairmont Olympic Hotel', '411 University St, Seattle, WA 98101', 'place'],
      ['Four Seasons Hotel Seattle', '99 Union St, Seattle, WA 98101', 'place'],
      ['The Edgewater Hotel', '2411 Alaskan Way, Seattle, WA 98121', 'place'],
      ['Hotel Sorrento', '900 Madison St, Seattle, WA 98104', 'place'],
      ['Inn at the Market', '86 Pine St, Seattle, WA 98101', 'place'],
      ['The Westin Bellevue', '600 Bellevue Way NE, Bellevue, WA 98004', 'place'],
      ['The Woodmark Hotel', '1200 Carillon Point, Kirkland, WA 98033', 'place'],
      ['Pike Place Market', '85 Pike St, Seattle, WA 98101', 'place'],
      ['Space Needle', '400 Broad St, Seattle, WA 98109', 'place'],
      ['Seattle Convention Center', '705 Pike St, Seattle, WA 98101', 'place'],
      ['Climate Pledge Arena', '334 1st Ave N, Seattle, WA 98109', 'place'],
      ['Lumen Field', '800 Occidental Ave S, Seattle, WA 98134', 'place'],
      ['T-Mobile Park', '1250 1st Ave S, Seattle, WA 98134', 'place'],
      ['Benaroya Hall', '200 University St, Seattle, WA 98101', 'place'],
      ['University of Washington', '1410 NE Campus Pkwy, Seattle, WA 98195', 'place'],
      ['Microsoft Campus, Redmond', '1 Microsoft Way, Redmond, WA 98052', 'place'],
      ['Amazon Spheres', '2111 7th Ave, Seattle, WA 98121', 'place'],
      ['Bellevue Square', '575 Bellevue Square, Bellevue, WA 98004', 'place'],
      ['Chateau Ste. Michelle', '14111 NE 145th St, Woodinville, WA 98072', 'place'],
      ['Salish Lodge & Spa', '6501 Railroad Ave SE, Snoqualmie, WA 98065', 'place'],
      ['Tulalip Resort Casino', '10200 Quil Ceda Blvd, Tulalip, WA 98271', 'place'],
      ['Tacoma Dome', '2727 E D St, Tacoma, WA 98421', 'place'],
      ['Seattle–Bainbridge Ferry, Colman Dock', '801 Alaskan Way, Seattle, WA 98104', 'place'],
    ],
    dc: [
      ['Reagan National Airport (DCA)', '2401 Smith Blvd, Arlington, VA 22202', 'airport'],
      ['Dulles International Airport (IAD)', '1 Saarinen Cir, Dulles, VA 20166', 'airport'],
      ['Baltimore/Washington Airport (BWI)', '7035 Elm Rd, Baltimore, MD 21240', 'airport'],
      ['Union Station', '50 Massachusetts Ave NE, Washington, DC 20002', 'place'],
      ['The Willard InterContinental', '1401 Pennsylvania Ave NW, Washington, DC 20004', 'place'],
      ['Four Seasons Georgetown', '2800 Pennsylvania Ave NW, Washington, DC 20007', 'place'],
      ['The Hay-Adams', '800 16th St NW, Washington, DC 20006', 'place'],
      ['The Watergate Hotel', '2650 Virginia Ave NW, Washington, DC 20037', 'place'],
      ['Mandarin Oriental Washington DC', '1330 Maryland Ave SW, Washington, DC 20024', 'place'],
      ['The Ritz-Carlton, Tysons Corner', '1700 Tysons Blvd, McLean, VA 22102', 'place'],
      ['Kennedy Center', '2700 F St NW, Washington, DC 20566', 'place'],
      ['Capital One Arena', '601 F St NW, Washington, DC 20004', 'place'],
      ['Nationals Park', '1500 S Capitol St SE, Washington, DC 20003', 'place'],
      ['The Wharf', '760 Maine Ave SW, Washington, DC 20024', 'place'],
      ['Georgetown University', '3700 O St NW, Washington, DC 20057', 'place'],
      ['The Pentagon', '1400 Defense Pentagon, Arlington, VA 22202', 'place'],
      ['Gaylord National Resort', '201 Waterfront St, National Harbor, MD 20745', 'place'],
      ['MGM National Harbor', '101 MGM National Ave, Oxon Hill, MD 20745', 'place'],
      ['Tysons Corner Center', '1961 Chain Bridge Rd, Tysons, VA 22102', 'place'],
      ['Wolf Trap', '1551 Trap Rd, Vienna, VA 22182', 'place'],
      ['Mount Vernon', '3200 Mount Vernon Memorial Hwy, Mount Vernon, VA 22121', 'place'],
      ['Arlington National Cemetery', '1 Memorial Ave, Arlington, VA 22211', 'place'],
      ['The Inn at Little Washington', '309 Middle St, Washington, VA 22747', 'place'],
      ['Washington Convention Center', '801 Mt Vernon Pl NW, Washington, DC 20001', 'place'],
    ],
    denver: [
      ['Denver International Airport (DEN)', '8500 Peña Blvd, Denver, CO 80249', 'airport'],
      ['Denver Union Station', '1701 Wynkoop St, Denver, CO 80202', 'place'],
      ['The Brown Palace Hotel', '321 17th St, Denver, CO 80202', 'place'],
      ['Four Seasons Hotel Denver', '1111 14th St, Denver, CO 80202', 'place'],
      ['The Ritz-Carlton, Denver', '1881 Curtis St, Denver, CO 80202', 'place'],
      ['Red Rocks Amphitheatre', '18300 W Alameda Pkwy, Morrison, CO 80465', 'place'],
      ['Ball Arena', '1000 Chopper Cir, Denver, CO 80204', 'place'],
      ['Coors Field', '2001 Blake St, Denver, CO 80205', 'place'],
      ['Colorado Convention Center', '700 14th St, Denver, CO 80202', 'place'],
      ['St Julien Hotel, Boulder', '900 Walnut St, Boulder, CO 80302', 'place'],
      ['Vail Village', '241 E Meadow Dr, Vail, CO 81657', 'place'],
      ['Breckenridge Main Street', '150 W Adams Ave, Breckenridge, CO 80424', 'place'],
      ['The Little Nell, Aspen', '675 E Durant Ave, Aspen, CO 81611', 'place'],
    ],
    airports: [
      ['JFK International Airport (JFK)', 'Queens, NY 11430', 'airport'],
      ['LaGuardia Airport (LGA)', 'Queens, NY 11371', 'airport'],
      ['Newark Liberty Airport (EWR)', '3 Brewster Rd, Newark, NJ 07114', 'airport'],
      ["Chicago O'Hare Airport (ORD)", '10000 W Balmoral Ave, Chicago, IL 60666', 'airport'],
      ['Los Angeles International Airport (LAX)', '1 World Way, Los Angeles, CA 90045', 'airport'],
      ['Atlanta Airport (ATL)', '6000 N Terminal Pkwy, Atlanta, GA 30320', 'airport'],
      ['Boston Logan Airport (BOS)', '1 Harborside Dr, Boston, MA 02128', 'airport'],
      ['Miami International Airport (MIA)', '2100 NW 42nd Ave, Miami, FL 33142', 'airport'],
      ['San Francisco Airport (SFO)', 'San Francisco, CA 94128', 'airport'],
      ['Philadelphia Airport (PHL)', '8000 Essington Ave, Philadelphia, PA 19153', 'airport'],
    ],
  };
  const REGION_CITY = { seattle: 'Seattle, WA', dc: 'Washington, DC', denver: 'Denver, CO' };
  // Airports a flight can land at, for the "ride when you land" offer: where it
  // is, its local time zone and, when the platform has a service area there,
  // which region (so a partner company there can take the pickup).
  const AIRPORTS = {
    SEA: ['Seattle-Tacoma International Airport (SEA)', '17801 International Blvd, SeaTac, WA 98158', 'Seattle', 47.4502, -122.3088, 'America/Los_Angeles', 'seattle'],
    BFI: ['Boeing Field, King County International Airport (BFI)', '7277 Perimeter Rd S, Seattle, WA 98108', 'Seattle', 47.5300, -122.3020, 'America/Los_Angeles', 'seattle'],
    PAE: ['Paine Field Airport (PAE)', '3300 100th St SW, Everett, WA 98204', 'Everett', 47.9063, -122.2816, 'America/Los_Angeles', 'seattle'],
    DEN: ['Denver International Airport (DEN)', '8500 Peña Blvd, Denver, CO 80249', 'Denver', 39.8561, -104.6737, 'America/Denver', 'denver'],
    DCA: ['Reagan National Airport (DCA)', '2401 Smith Blvd, Arlington, VA 22202', 'Washington, DC', 38.8512, -77.0402, 'America/New_York', 'dc'],
    IAD: ['Dulles International Airport (IAD)', '1 Saarinen Cir, Dulles, VA 20166', 'Washington, DC', 38.9531, -77.4565, 'America/New_York', 'dc'],
    BWI: ['Baltimore/Washington Airport (BWI)', '7035 Elm Rd, Baltimore, MD 21240', 'Baltimore', 39.1754, -76.6683, 'America/New_York', 'dc'],
    LAX: ['Los Angeles International Airport (LAX)', '1 World Way, Los Angeles, CA 90045', 'Los Angeles', 33.9416, -118.4085, 'America/Los_Angeles', ''],
    SFO: ['San Francisco Airport (SFO)', 'San Francisco, CA 94128', 'San Francisco', 37.6213, -122.3790, 'America/Los_Angeles', ''],
    LAS: ['Las Vegas Harry Reid Airport (LAS)', '5757 Wayne Newton Blvd, Las Vegas, NV 89119', 'Las Vegas', 36.0840, -115.1537, 'America/Los_Angeles', ''],
    PHX: ['Phoenix Sky Harbor Airport (PHX)', '3400 E Sky Harbor Blvd, Phoenix, AZ 85034', 'Phoenix', 33.4342, -112.0116, 'America/Phoenix', ''],
    JFK: ['JFK International Airport (JFK)', 'Queens, NY 11430', 'New York', 40.6413, -73.7781, 'America/New_York', ''],
    LGA: ['LaGuardia Airport (LGA)', 'Queens, NY 11371', 'New York', 40.7769, -73.8740, 'America/New_York', ''],
    EWR: ['Newark Liberty Airport (EWR)', '3 Brewster Rd, Newark, NJ 07114', 'Newark', 40.6895, -74.1745, 'America/New_York', ''],
    BOS: ['Boston Logan Airport (BOS)', '1 Harborside Dr, Boston, MA 02128', 'Boston', 42.3656, -71.0096, 'America/New_York', ''],
    PHL: ['Philadelphia Airport (PHL)', '8000 Essington Ave, Philadelphia, PA 19153', 'Philadelphia', 39.8744, -75.2424, 'America/New_York', ''],
    ORD: ["Chicago O'Hare Airport (ORD)", '10000 W Balmoral Ave, Chicago, IL 60666', 'Chicago', 41.9742, -87.9073, 'America/Chicago', ''],
    MDW: ['Chicago Midway Airport (MDW)', '5700 S Cicero Ave, Chicago, IL 60638', 'Chicago', 41.7868, -87.7522, 'America/Chicago', ''],
    MSP: ['Minneapolis–St Paul Airport (MSP)', '4300 Glumack Dr, St Paul, MN 55111', 'Minneapolis', 44.8848, -93.2223, 'America/Chicago', ''],
    DTW: ['Detroit Metro Airport (DTW)', '2580 World Gateway Pl, Detroit, MI 48242', 'Detroit', 42.2162, -83.3554, 'America/Detroit', ''],
    DFW: ['Dallas/Fort Worth Airport (DFW)', '2400 Aviation Dr, DFW Airport, TX 75261', 'Dallas', 32.8998, -97.0403, 'America/Chicago', ''],
    IAH: ['Houston Bush Airport (IAH)', '2800 N Terminal Rd, Houston, TX 77032', 'Houston', 29.9902, -95.3368, 'America/Chicago', ''],
    ATL: ['Atlanta Airport (ATL)', '6000 N Terminal Pkwy, Atlanta, GA 30320', 'Atlanta', 33.6407, -84.4277, 'America/New_York', ''],
    CLT: ['Charlotte Douglas Airport (CLT)', '5501 Josh Birmingham Pkwy, Charlotte, NC 28208', 'Charlotte', 35.2144, -80.9473, 'America/New_York', ''],
    MIA: ['Miami International Airport (MIA)', '2100 NW 42nd Ave, Miami, FL 33142', 'Miami', 25.7959, -80.2870, 'America/New_York', ''],
  };
  const airportInfo = (code) => { const a = AIRPORTS[code]; return a ? { code, name: a[0], address: a[1], city: a[2], lat: a[3], lng: a[4], tz: a[5], region: a[6] } : null; };
  // Which place list and map centre a company uses: its own region if set,
  // otherwise guessed from its time zone. Pacific time means Seattle for now.
  const regionOf = (c) => (c && PLACES[c.region] ? c.region : c && /Denver/.test(c.timezone || '') ? 'denver' : c && /Los_Angeles|Vancouver/.test(c.timezone || '') ? 'seattle' : 'dc');
  // Service places for the network directory: "City, ST" names and airport codes.
  const stateOfAirport = (code) => { const m = AIRPORTS[code] && AIRPORTS[code][1].match(/,\s*([A-Z]{2})\b/); return m ? m[1] : ''; };
  const cityName = (x) => str(x).split(',')[0].trim();
  // Main time zone of each state, for nationwide bookings timed in the pickup city.
  const STATE_TZ = (() => {
    const z = { 'America/New_York': 'CT DE DC FL GA IN KY ME MD MA MI NH NJ NY NC OH PA RI SC VT VA WV', 'America/Chicago': 'AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI',
      'America/Denver': 'CO MT NM UT WY ID', 'America/Phoenix': 'AZ', 'America/Los_Angeles': 'CA NV OR WA', 'America/Anchorage': 'AK', 'Pacific/Honolulu': 'HI' };
    const out = {}; for (const [tz, list] of Object.entries(z)) for (const st of list.split(' ')) out[st] = tz; return out;
  })();
  // The time zone of a pickup address: its airport's, or its state's.
  function placeTz(addr) {
    const code = airportCode(addr);
    if (code && AIRPORTS[code]) return AIRPORTS[code][5];
    const all = [...str(addr).matchAll(/,\s*([A-Z]{2})\b/g)];
    for (let i = all.length - 1; i >= 0; i--) if (STATE_TZ[all[i][1]]) return STATE_TZ[all[i][1]];
    return '';
  }
  const cleanCity = (x) => { const [c, s] = str(x, 60).split(',').map((y) => y.trim()); return c ? (s ? `${c[0].toUpperCase()}${c.slice(1)}, ${s.toUpperCase().slice(0, 2)}` : `${c[0].toUpperCase()}${c.slice(1)}`) : ''; };
  // Where a pickup is: its airport, or the "City, ST" in the address.
  function placeOfAddr(addr) {
    const code = airportCode(addr);
    if (code && AIRPORTS[code]) return { airport: code, city: `${AIRPORTS[code][2]}, ${stateOfAirport(code)}`, label: `${AIRPORTS[code][2]} (${code})` };
    const all = [...str(addr).matchAll(/,\s*([A-Za-z][A-Za-z .'-]+?),\s*([A-Z]{2})\b/g)];
    if (all.length) { const m = all[all.length - 1]; return { airport: '', city: `${m[1].trim()}, ${m[2]}`, label: `${m[1].trim()}, ${m[2]}` }; }
    return null;
  }
  const fold = (x) => str(x).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

  // recent: the caller's own past addresses, newest first. Returns up to 8
  // { label, sub, address, kind: 'recent' | 'airport' | 'place' | 'street' }.
  function suggestPlaces(company, query, recent) {
    const region = regionOf(company);
    const q = fold(query);
    const words = q ? q.split(' ') : [];
    const pool = [
      ...(recent || []).map((a) => ({ label: a.split(',')[0], sub: a.split(',').slice(1).join(',').trim(), address: a, kind: 'recent' })),
      ...PLACES[region].concat(PLACES.airports).map(([n, addr, kind]) => ({ label: n, sub: addr, address: `${n}, ${addr}`, kind })),
    ];
    const seen = new Set(); const out = [];
    if (!q) {
      const rec = pool.filter((p) => p.kind === 'recent').slice(0, 4);
      const air = pool.filter((p) => p.kind === 'airport' && PLACES[region].some((x) => x[0] === p.label) && !rec.some((r) => fold(r.label) === fold(p.label)));
      return rec.concat(air);
    }
    const scored = [];
    pool.forEach((p, i) => {
      const hay = fold(p.label + ' ' + p.sub);
      if (!words.every((w) => hay.includes(w))) return;
      const name = fold(p.label);
      let score = name.startsWith(q) ? 0 : name.split(' ').some((w) => w.startsWith(words[0])) ? 1 : 2;
      if (p.kind === 'recent') score -= 0.5;
      if (p.kind === 'airport' && /^[a-z]{3}$/.test(q) && name.includes('(' + q + ')')) score = -1;
      scored.push([score, i, p]);
    });
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, , p] of scored) { const k = fold(p.label); if (seen.has(k)) continue; seen.add(k); out.push(p); if (out.length >= 7) break; }
    // A typed street address ("1200 K St NW") gets completed with the local city.
    if (/^\d+\s+\S+/.test(str(query).trim()) && out.length < 8) {
      const typed = str(query).trim().replace(/\s+/g, ' ');
      const full = /,/.test(typed) ? typed : `${typed}, ${REGION_CITY[region]}`;
      if (!seen.has(fold(typed.split(',')[0]))) out.push({ label: typed.split(',')[0], sub: full.split(',').slice(1).join(',').trim(), address: full, kind: 'street' });
    }
    return out;
  }

  // ---- Map positions -------------------------------------------------------

  // Stand-in for geocoding: airports have real coordinates, other addresses get
  // a stable spot within ~13 miles of the company's city. Replace with Google
  // Geocoding when Maps is connected.
  // Well-known spots in other cities, for the ride when a passenger lands there.
  const AWAY_PLACES = {
    LAS: [
      ['Bellagio', '3600 S Las Vegas Blvd, Las Vegas, NV 89109'], ['Caesars Palace', '3570 S Las Vegas Blvd, Las Vegas, NV 89109'],
      ['The Venetian Resort', '3355 S Las Vegas Blvd, Las Vegas, NV 89109'], ['Wynn Las Vegas', '3131 S Las Vegas Blvd, Las Vegas, NV 89109'],
      ['MGM Grand', '3799 S Las Vegas Blvd, Las Vegas, NV 89109'], ['ARIA Resort & Casino', '3730 S Las Vegas Blvd, Las Vegas, NV 89158'],
      ['The Cosmopolitan of Las Vegas', '3708 S Las Vegas Blvd, Las Vegas, NV 89109'], ['Mandalay Bay', '3950 S Las Vegas Blvd, Las Vegas, NV 89119'],
      ['Palms Casino Resort', '4321 W Flamingo Rd, Las Vegas, NV 89103'], ['Las Vegas Convention Center', '3150 Paradise Rd, Las Vegas, NV 89109'],
    ],
  };
  // Suggestions for an address in the city a passenger flies to (code = its airport).
  function suggestAway(code, query) {
    const a = AIRPORTS[code]; if (!a) return [];
    const city = `${a[2]}, ${stateOfAirport(code)}`;
    const q = fold(query), words = q ? q.split(' ') : [];
    const pool = [[a[0], a[1], 'airport'], ...(AWAY_PLACES[code] || []).map(([n, addr]) => [n, addr, 'place'])].map(([n, addr, kind]) => ({ label: n, sub: addr, address: `${n}, ${addr}`, kind }));
    const out = pool.filter((p) => { const h = fold(p.label + ' ' + p.sub); return words.every((w) => h.includes(w)); })
      .sort((x, y) => (fold(y.label).startsWith(q) ? 1 : 0) - (fold(x.label).startsWith(q) ? 1 : 0)).slice(0, 7);
    // Whatever they typed, completed with that city.
    const typed = str(query).trim().replace(/\s+/g, ' ');
    if (typed.length >= 3 && !out.some((p) => fold(p.label) === fold(typed))) out.push({ label: typed.split(',')[0], sub: /,/.test(typed) ? typed.split(',').slice(1).join(',').trim() : city, address: /,/.test(typed) ? typed : `${typed}, ${city}`, kind: /^\d/.test(typed) ? 'street' : 'place' });
    return out;
  }
  const REGION_CENTER = { seattle: { lat: 47.6062, lng: -122.3321 }, dc: { lat: 38.9007, lng: -77.0369 }, denver: { lat: 39.7392, lng: -104.9903 } };
  const AIRPORT_POINTS = { SEA: { lat: 47.4502, lng: -122.3088 }, BFI: { lat: 47.53, lng: -122.3019 }, PAE: { lat: 47.9063, lng: -122.2816 }, DCA: { lat: 38.8512, lng: -77.0402 }, IAD: { lat: 38.9531, lng: -77.4565 }, BWI: { lat: 39.1774, lng: -76.6684 }, DEN: { lat: 39.8561, lng: -104.6737 } };
  const offset = (p, miles, angle) => ({ lat: p.lat + (miles / 69) * Math.cos(angle), lng: p.lng + (miles / (69 * Math.cos(p.lat * Math.PI / 180))) * Math.sin(angle) });
  // Reference points drawn on the built-in map so dispatchers can orient themselves.
  const LANDMARKS = {
    seattle: [['Downtown Seattle', 47.6062, -122.3321], ['SEA airport', 47.4502, -122.3088], ['Boeing Field', 47.53, -122.3019], ['Paine Field', 47.9063, -122.2816], ['Bellevue', 47.6101, -122.2015], ['Redmond', 47.674, -122.1215], ['Kirkland', 47.6769, -122.206], ['Renton', 47.4829, -122.2171], ['Lynnwood', 47.8209, -122.3151], ['Tacoma', 47.2529, -122.4443], ['Issaquah', 47.5301, -122.0326]],
    dc: [['Downtown DC', 38.9007, -77.0369], ['DCA airport', 38.8512, -77.0402], ['Dulles', 38.9531, -77.4565], ['BWI', 39.1774, -76.6684], ['Arlington', 38.8816, -77.091], ['Bethesda', 38.9847, -77.0947], ['Alexandria', 38.8048, -77.0469]],
    denver: [['Downtown Denver', 39.7392, -104.9903], ['DEN airport', 39.8561, -104.6737], ['Aurora', 39.7294, -104.8319], ['Boulder', 40.015, -105.2705], ['Lakewood', 39.7047, -105.0814], ['Centennial', 39.5807, -104.8772]],
  };
  function addressPoint(company, addr) {
    if (providers.geo) { const g = providers.geo(str(addr)); if (g) return { lat: g.lat, lng: g.lng }; }
    const code = airportCode(addr);
    if (AIRPORT_POINTS[code]) return { ...AIRPORT_POINTS[code] };
    const h = fnv(fold(addr) || 'x');
    return offset(REGION_CENTER[regionOf(company)], 1 + ((h >>> 12) % 120) / 10, ((h % 3600) / 3600) * 2 * Math.PI);
  }
  function milesBetween(a, b) {
    const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  // A gentle curve between two points, so the simulated route doesn't look like a ruler line.
  function bendPoint(a, b) { return { lat: (a.lat + b.lat) / 2 + (b.lng - a.lng) * 0.18, lng: (a.lng + b.lng) / 2 - (b.lat - a.lat) * 0.18 }; }
  function onCurve(a, c, b, f) { const g = 1 - f; return { lat: g * g * a.lat + 2 * g * f * c.lat + f * f * b.lat, lng: g * g * a.lng + 2 * g * f * c.lng + f * f * b.lng }; }

  // ---- Flights -------------------------------------------------------------

  const FLIGHT_RE = /^([A-Z][A-Z0-9]|[0-9][A-Z])\s?(\d{1,4})$/;
  // Airline names customers type instead of the 2-letter code ("Alaska 330", "United Airlines 1342").
  const AIRLINE_NAMES = {
    alaska: 'AS', 'alaska air': 'AS', horizon: 'QX', 'horizon air': 'QX', united: 'UA', delta: 'DL', american: 'AA', southwest: 'WN',
    jetblue: 'B6', 'jet blue': 'B6', spirit: 'NK', frontier: 'F9', hawaiian: 'HA', allegiant: 'G4', 'sun country': 'SY', skywest: 'OO', 'sky west': 'OO',
    breeze: 'MX', avelo: 'XP', 'air canada': 'AC', westjet: 'WS', 'west jet': 'WS', 'british': 'BA', 'british airways': 'BA', lufthansa: 'LH',
    'air france': 'AF', klm: 'KL', emirates: 'EK', qatar: 'QR', 'qatar airways': 'QR', ethiopian: 'ET', turkish: 'TK', 'turkish airlines': 'TK',
    'korean air': 'KE', korean: 'KE', 'japan airlines': 'JL', jal: 'JL', ana: 'NH', 'all nippon': 'NH', eva: 'BR', 'eva air': 'BR', 'cathay pacific': 'CX', cathay: 'CX',
    singapore: 'SQ', icelandair: 'FI', condor: 'DE', 'aer lingus': 'EI', 'virgin atlantic': 'VS', aeromexico: 'AM', volaris: 'Y4', copa: 'CM',
    'china airlines': 'CI', 'asiana': 'OZ', 'philippine airlines': 'PR', 'starlux': 'JX', 'qantas': 'QF', 'air new zealand': 'NZ', 'iberia': 'IB', 'sas': 'SK',
  };
  for (const [code, name] of Object.entries(AIRLINES)) AIRLINE_NAMES[name.toLowerCase()] = code;
  function normFlight(f) {
    const raw = str(f, 40);
    const m = raw.toUpperCase().replace(/[^A-Z0-9 ]/g, '').match(FLIGHT_RE);
    if (m) return `${m[1]} ${m[2]}`;
    // "Alaska 330", "United Airlines flight 1342", "Delta #55"
    const w = raw.toLowerCase().replace(/[#.,]/g, ' ').replace(/\bflight\b|\bflt\b|\bno\b/g, ' ').replace(/\s+/g, ' ').trim();
    const n = w.match(/^(.*?)\s*(\d{1,4})$/);
    if (!n || !n[1]) return null;
    const name = n[1].trim();
    const code = AIRLINE_NAMES[name] || AIRLINE_NAMES[name.replace(/\s+(airlines?|air lines|airways)$/, '')];
    return code ? `${code} ${n[2]}` : null;
  }

  // Stand-in for a flight data service (FlightAware AeroAPI or similar).
  // Gives each flight on each day a stable delay, then works out its status
  // from the clock, so a flight moves from scheduled to in the air to landed.
  function flightStatus(flight, scheduledIso, kind, nowDate, airport) {
    const code = normFlight(flight);
    if (!code) return null;
    const sched = new Date(scheduledIso);
    if (providers.flight) { const r = providers.flight(code, sched.toISOString(), kind, nowDate, airport || ''); if (r) return { airline: AIRLINES[code.slice(0, 2)] || code.slice(0, 2), ...r, flight: code, kind }; }
    const h = fnv(code + '|' + sched.toISOString().slice(0, 10));
    const r = h % 100;
    let delay = 0, cancelled = false;
    if (r < 55) delay = 0;
    else if (r < 85) delay = 15 + ((h >>> 8) % 46);
    else if (r < 97) delay = 61 + ((h >>> 8) % 90);
    else cancelled = true;
    const est = new Date(sched.getTime() + delay * 60000);
    const t = nowDate.getTime();
    let status;
    if (cancelled) status = 'cancelled';
    else if (kind === 'arrival') status = t >= est.getTime() ? 'landed' : t >= est.getTime() - 3 * 3600e3 ? 'in_air' : 'scheduled';
    else status = t >= est.getTime() ? 'departed' : 'scheduled';
    const label = {
      cancelled: 'Cancelled', landed: 'Landed', departed: 'Departed', in_air: 'In the air',
      scheduled: delay ? 'Delayed' : 'On time',
    }[status];
    return {
      flight: code, airline: AIRLINES[code.slice(0, 2)] || code.slice(0, 2), kind, airport: airport || '',
      scheduled: sched.toISOString(), estimated: est.toISOString(), delayMin: delay, status, label,
      terminal: String.fromCharCode(65 + (h >>> 3) % 4), gate: String.fromCharCode(65 + (h >>> 3) % 4) + (1 + ((h >>> 7) % 30)), claim: kind === 'arrival' ? 1 + ((h >>> 5) % 12) : null,
      checkedAt: nowDate.toISOString(),
    };
  }

  // ---- Pricing -------------------------------------------------------------

  // Flat rates for an area (for example downtown Seattle): a set price per
  // vehicle instead of base + miles. mode 'airport' = between that airport and
  // the area (both ways); 'any' = any ride that starts or ends in the area;
  // 'within' = both ends in the area. An address is in the area when it has
  // one of the area's words or ZIP codes, or (with Google Maps on) it lies
  // within the radius of the area's center.
  // Other ways an airport is written (compared after fold(), so dashes don't matter).
  const AIRPORT_NAMES = { SEA: ['seatac', 'sea tac', 'seattle tacoma', '17801 international blvd', '98158'] };
  const DOWNTOWN_SEATTLE = { name: 'Downtown Seattle', mode: 'airport', airport: 'SEA', center: { lat: 47.6080, lng: -122.3352 }, radiusMi: 1.2,
    words: ['98101', '98104', '98111', '98121', '98154', '98161', '98164', '98174', '98191', 'downtown seattle'] };
  const CRUISE_PIERS = { name: 'Seattle cruise piers (Pier 66 & 91)', mode: 'airport', airport: 'SEA', center: { lat: 47.6339, lng: -122.3846 }, radiusMi: 0.4,
    words: ['pier 91', 'pier 66', 'smith cove', 'bell street cruise', 'bell harbor', '2001 w garfield', '2001 west garfield', '2225 alaskan', 'cruise terminal'] };
  const atAirport = (addr, code) => { if (airportCode(addr) === code) return true; const f = ' ' + fold(addr) + ' '; return (AIRPORT_NAMES[code] || []).some((w) => f.includes(' ' + w + ' ')); };
  function inArea(z, addr) {
    const f = ' ' + fold(addr) + ' ';
    if ((z.words || []).some((w) => w && f.includes(' ' + fold(w) + ' '))) return true;
    if (providers.geo && z.center && z.radiusMi > 0 && !isAirport(addr)) { const g = providers.geo(str(addr)); if (g) return milesBetween(g, z.center) <= z.radiusMi; }
    return false;
  }
  function flatFor(company, b, type) {
    if (!b.pickup || !b.dropoff) return null;
    for (const z of (company.rates && company.rates.flatRates) || []) {
      const price = num(z.prices && z.prices[type], 0);
      if (!(price > 0) || z.off) continue;
      const a = inArea(z, b.pickup), c = inArea(z, b.dropoff);
      // 'between': one end in this area, the other in downtown Seattle (hotel to cruise pier).
      const dt = z.mode === 'between' && ((company.rates.flatRates || []).find((y) => y.id === z.other) || DOWNTOWN_SEATTLE);
      const ok = z.mode === 'between' ? !(a && c) && ((a && inArea(dt, b.dropoff)) || (c && inArea(dt, b.pickup))) : z.mode === 'within' ? a && c : z.mode === 'any' ? a || c
        : (a && atAirport(b.dropoff, z.airport)) || (c && atAirport(b.pickup, z.airport));
      if (ok) return { name: z.name, price: round2(price) };
    }
    return null;
  }

  // ctx carries what is decided once at booking: busy-time pricing, the
  // customer's account discount and any promo code.
  function quote(company, b, ctx) {
    ctx = ctx || {};
    const r = company.rates;
    const p = company.pricing || DEFAULT_PRICING;
    const type = VEHICLE_TYPES.includes(b.vehicleType) ? b.vehicleType : 'Sedan';
    let service = SERVICES[b.service] ? b.service : 'transfer';
    if (service === 'transfer' && (isAirport(b.pickup) || isAirport(b.dropoff))) service = 'airport';
    const via = service !== 'hourly' && Array.isArray(b.stopList) ? b.stopList.filter(Boolean) : [];
    const route = b.dropoff ? routeVia([b.pickup, ...via, b.dropoff]) : { miles: 0, minutes: 0 };
    const overridden = b.milesOverride != null && b.milesOverride !== '';
    let miles = overridden ? num(b.milesOverride, route.miles) : route.miles;
    // Each stop's extra miles: the leg from the last point through the stop
    // to the drop-off, minus going straight there. They add up to the detour.
    // Without a maps service the distances are rough guesses, so the detour
    // is a steady 1 to 8 miles instead of a difference of two guesses.
    const detours = via.map((s, i) => {
      const from = i ? via[i - 1] : b.pickup;
      if (!b.dropoff) return 0;
      if (!providers.route) return round2(1 + (fnv(`${from}|${s}|${b.dropoff}`.toLowerCase()) % 70) / 10);
      return Math.max(0, round2(routeVia([from, s, b.dropoff]).miles - routeVia([from, b.dropoff]).miles));
    });
    const fareMiles = overridden || !via.length ? miles : routeVia([b.pickup, b.dropoff]).miles;
    if (!overridden && via.length && b.dropoff) miles = round2(fareMiles + detours.reduce((x, y) => x + y, 0));
    const lines = [];
    let fare;
    const lock = ctx.lock && ctx.lock.service === (service === 'hourly' ? 'hourly' : 'ride') ? ctx.lock : null;
    let billHours = null;
    if (service === 'hourly') {
      const booked = Math.max(num(b.hours, r.minHours), r.minHours);
      // Each hour covers rates.hourlyMiles miles (default 20, 0 = no limit). A longer
      // trip is billed the hours its miles need: 3 h booked, 80 mi -> 4 h (Dawit 2026-12-20).
      const perHrMi = r.hourlyMiles == null || r.hourlyMiles === '' ? 20 : num(r.hourlyMiles, 20);
      const need = perHrMi > 0 && miles > booked * perHrMi ? Math.ceil(miles / perHrMi - 1e-9) : 0;
      const hours = Math.min(24, Math.max(booked, need));
      billHours = hours;
      const perHr = lock ? lock.perHr : hourlyRate(r, type);
      fare = hours * perHr;
      lines.push({ label: `${hours} hours × $${money(perHr)}/hr (${type})${lock ? `, your locked rate since ${lock.ref}` : ''}`, amount: round2(fare), kind: 'fare' });
      if (hours > booked) lines.push({ label: `Changed from ${booked} to ${hours} hours: ${miles} mi trip, ${perHrMi} mi per hour included`, amount: null, kind: 'note' });
    } else {
      const flat = ctx.noFlat ? null : flatFor(company, b, type);
      if (lock) {
        fare = lock.fare;
        lines.push({ label: `Your locked price for this ride (since ${lock.ref}) (${type})`, amount: round2(fare), kind: 'fare', flat: !!lock.flat, locked: true });
      } else if (flat) {
        fare = flat.price;
        lines.push({ label: `${flat.name} flat rate, all inclusive (${type})`, amount: round2(fare), kind: 'fare', flat: true });
      } else {
        // Other rides (airport ones too) price by base fare + miles.
        const baseF = rateBy(r, 'base', type), perMi = rateBy(r, 'perMile', type);
        // Long trips (Dawit 2026-11-13): the miles after rates.longMiles cost
        // rates.longPct percent of the per-mile price: 150 means 50% more, 50
        // means half. The first miles keep the normal price, so the price has
        // no jump at the limit and never goes down as a ride gets longer.
        const longAfter = num(r.longMiles, 0), longPct = num(r.longPct, 100);
        const isLong = longAfter > 0 && longPct >= 0 && longPct !== 100 && fareMiles > longAfter;
        const extraMi = isLong ? round2(fareMiles - longAfter) : 0, longMi = perMi * longPct / 100;
        fare = Math.max(baseF + (isLong ? longAfter * perMi + extraMi * longMi : fareMiles * perMi), rateBy(r, 'minFare', type));
        lines.push({ label: isLong ? `${fareMiles} mi: first ${longAfter} mi at $${money(perMi)}/mi, next ${extraMi} mi at $${money(longMi)}/mi + $${money(baseF)} base (${type})` : `${fareMiles} mi at $${money(perMi)}/mi + $${money(baseF)} base (${type})`, amount: round2(fare), kind: 'fare' });
      }
    }
    fare = round2(fare);
    const isFlat = lines.some((l) => l.flat);

    // Automatic surcharges on the fare
    let surcharges = 0;
    // The office can waive the extra charges on one reservation (Dawit 2026-11-22):
    // late night, weekend, peak date, busy time and pickup place fees show as
    // waived lines at $0, so the customer sees what was taken off.
    const waive = !!b.waiveExtras && b.waiveExtras !== 'false';
    const add = (label, pct) => { if (!pct || isFlat || lock) return; /* a flat or locked price stays the same */ if (waive) { lines.push({ label: `${label}, waived`, amount: 0, kind: 'surcharge', waived: true }); return; } const a = round2(fare * pct / 100); surcharges += a; lines.push({ label, amount: a, kind: 'surcharge' }); };
    if (b.pickupAt && !isNaN(new Date(b.pickupAt))) {
      const lp = localParts(b.pickupAt, company.timezone);
      const night = p.nightStart > p.nightEnd ? (lp.hour >= p.nightStart || lp.hour < p.nightEnd) : (lp.hour >= p.nightStart && lp.hour < p.nightEnd);
      if (night) add(`Late night ${p.nightPct}%`, p.nightPct);
      if (lp.day === 'sat' || lp.day === 'sun') add(`Weekend ${p.weekendPct}%`, p.weekendPct);
      const peak = (p.peakDates || []).filter((d) => d.date === lp.date).sort((x, y) => y.pct - x.pct)[0];
      if (peak) add(`${peak.label} ${peak.pct}%`, peak.pct);
    }
    if (ctx.busy) add(`Busy time ${p.busyPct}%`, p.busyPct);
    // Pickup location fee: the highest matching place applies (match on words in the pickup address).
    const pickTxt = str(b.pickup).toLowerCase();
    const locFee = (p.locationFees || []).filter((f) => f.active !== false && f.pct > 0 && String(f.words || '').split(',').map((w) => w.trim().toLowerCase()).some((w) => w && pickTxt.includes(w))).sort((x, y) => y.pct - x.pct)[0];
    if (locFee) add(`Pickup at ${locFee.name} ${locFee.pct}%`, locFee.pct);

    // Add-ons
    let addons = 0;
    const ad = p.addons || DEFAULT_PRICING.addons;
    const childSeats = Math.max(0, Math.min(3, Math.round(num(b.childSeats, 0))));
    const boosterSeats = Math.max(0, Math.min(3, Math.round(num(b.boosterSeats, 0))));
    const stops = via.length || Math.max(0, Math.min(10, Math.round(num(b.stops, 0))));
    // A flat rate is all inclusive (Dawit 2026-11-02): gratuity, tax, surcharges and add-ons are in the
    // price. Only changes to the trip are added: stops on the way and waiting time.
    // Car seats and meet & greet are charged on every ride, flat rates too; booster seats are free unless the company sets a price.
    if (childSeats) { const a = round2(childSeats * num(ad.childSeat, 0)); addons += a; lines.push({ label: `Car seat, infant to 5 years × ${childSeats}`, amount: a, kind: 'addon' }); }
    if (boosterSeats) { const a = round2(boosterSeats * num(ad.boosterSeat, 0)); addons += a; lines.push({ label: `Booster seat, 6 to 8 years × ${boosterSeats}${a ? '' : ' (free)'}`, amount: a, kind: 'addon' }); }
    // Meet & greet is charged on every ride, flat rates too (Dawit 2026-12-09: it showed $0 on flat rates).
    if (b.meetGreet) { const a = round2(num(ad.meetGreet, 0)); addons += a; lines.push({ label: 'Meet & greet inside', amount: a, kind: 'addon' }); }
    if (stops && service !== 'hourly') {
      const defWait = num(ad.stopWait, 10), fee = num(ad.extraStop, 0);
      if (via.length) {
        via.forEach((s, i) => {
          const w = stopWait(b, i, defWait);
          const dist = overridden ? 0 : round2(detours[i] * rateBy(r, 'perMile', type));
          const a = round2(dist + w * r.waitPerMin + fee);
          addons += a;
          const bits = [overridden ? '' : `+${detours[i]} mi`, w ? `${w} min wait` : ''].filter(Boolean).join(', ');
          lines.push({ label: `Stop ${i + 1}: ${s.split(',')[0]}${bits ? ` (${bits})` : ''}`, amount: a, kind: 'addon', stop: i, miles: overridden ? null : detours[i], wait: w });
        });
      } else {
        // Older trips only have a count: charge the usual wait for each.
        const a = round2(stops * (defWait * r.waitPerMin + fee)); addons += a;
        lines.push({ label: `Stop × ${stops} (${defWait} min wait each)`, amount: a, kind: 'addon' });
      }
    }

    // Discounts
    const pre = round2(fare + surcharges + addons);
    let discounts = 0;
    if (ctx.discountPct) { const a = round2(pre * ctx.discountPct / 100); discounts += a; lines.push({ label: `${ctx.discountLabel || 'Account discount'} ${ctx.discountPct}%`, amount: -a, kind: 'discount' }); }
    if (ctx.promo) {
      const base = pre - discounts;
      const a = round2(Math.min(base, ctx.promo.type === 'amount' ? ctx.promo.value : base * ctx.promo.value / 100));
      discounts += a;
      lines.push({ label: `Promo ${ctx.promo.code}`, amount: -a, kind: 'discount' });
    }
    const subtotal = round2(pre - discounts);
    const gratuity = isFlat ? 0 : round2(subtotal * r.gratuityPct / 100);
    const tax = isFlat ? 0 : round2(subtotal * r.taxPct / 100);
    const waitMin = Math.max(0, num(b.waitMin, 0));
    const tolls = isFlat ? 0 : Math.max(0, num(b.tolls, 0));
    const extras = round2(waitMin * r.waitPerMin + tolls);
    if (gratuity) lines.push({ label: `Gratuity ${r.gratuityPct}%`, amount: gratuity, kind: 'gratuity' });
    if (tax) lines.push({ label: `Tax ${r.taxPct}%`, amount: tax, kind: 'tax' });
    if (waitMin) lines.push({ label: `Wait time ${waitMin} min`, amount: round2(waitMin * r.waitPerMin), kind: 'extra' });
    if (tolls) lines.push({ label: 'Tolls and parking', amount: round2(tolls), kind: 'extra' });
    const adj = b.adjustment && num(b.adjustment.amount, 0) ? round2(b.adjustment.amount) : 0;
    if (adj) lines.push({ label: b.adjustment.reason ? `Adjustment: ${b.adjustment.reason}` : 'Adjustment by dispatch', amount: adj, kind: 'adjustment' });
    let total = round2(Math.max(0, subtotal + gratuity + tax + extras + adj)), custom = null;
    if (b.priceOverride != null && b.priceOverride !== '') {
      total = round2(num(b.priceOverride, total));
      // A custom price replaces the whole breakdown, so the lines add up to the
      // total: no rate lines, no extra charges (Dawit 2026-12-13). The office can
      // say how much of the price is gratuity.
      const gp = Math.min(100, Math.max(0, num(b.customGratPct, 0)));
      const cg = gp ? round2(total - total / (1 + gp / 100)) : 0, cf = round2(total - cg);
      const keep = lines.filter((l) => l.kind === 'credit');
      lines.length = 0;
      lines.push({ label: b.quoteNumber ? `Price from quote ${b.quoteNumber}` : 'Custom price set by the office', amount: cf, kind: 'override' });
      if (cg) lines.push({ label: `Gratuity ${gp}%`, amount: cg, kind: 'gratuity' });
      lines.push(...keep);
      custom = { fare: cf, gratuity: cg };
    }
    // Credit saved from business rides, spent on a personal ride.
    let credit = 0;
    if (ctx.creditMax > 0 && total > 0) { credit = round2(Math.min(total, ctx.creditMax)); total = round2(total - credit); lines.push({ label: 'Your ride credit', amount: -credit, kind: 'credit' }); }
    if (custom) return { service, vehicleType: type, hours: billHours, miles, minutes: route.minutes, lines, locked: lock ? lock.ref : null, fare: custom.fare, surcharges: 0, addons: 0, discounts: 0, subtotal: custom.fare, gratuity: custom.gratuity, tax: 0, extras: 0, adjustment: 0, credit, total, promoError: ctx.promoError || null };
    // Flat rate (Dawit 2026-12-30): show the customer what the same ride costs at
    // the normal rates, so they see the discount. Only when the flat price is lower.
    let regular = null, saved = 0;
    if (isFlat && !lock && !ctx.noFlat) {
      const reg = quote(company, b, { ...ctx, noFlat: true, creditMax: 0 });
      const diff = round2(reg.total - (total + credit));
      if (diff >= 1) { regular = reg.total; saved = diff; }
    }
    return { service, vehicleType: type, hours: billHours, miles, minutes: route.minutes, lines, locked: lock ? lock.ref : null, fare, surcharges: round2(surcharges), addons: round2(addons), discounts: round2(discounts), subtotal, gratuity, tax, extras, adjustment: adj, credit, total, promoError: ctx.promoError || null, ...(regular ? { regular, saved } : {}) };
  }

  // ---- Factory --------------------------------------------------------------

  function createCore(opts) {
    const { load, save, hash, randomId } = opts;
    const now = opts.now || (() => new Date());
    const reloadEachCall = !!opts.reloadEachCall;
    // Card payments: 'demo' marks trips paid with no charge (sample data and the
    // offline demo), 'stripe' takes real payments through each company's own
    // Stripe account, 'off' means no online card payments (real site without Stripe).
    const payMode = opts.payMode || 'demo';
    const live = opts.live || {};
    let db = null;
    let seeding = null;

    async function ensure() {
      // seed() fills db as it goes; wait for it to finish before anyone reads.
      if (seeding) return seeding;
      if (db && !reloadEachCall) return db;
      const loaded = load();
      if (loaded && loaded.version === SCHEMA_VERSION) { db = normalize(loaded); return db; }
      if (loaded && loaded.version >= 1 && loaded.version < SCHEMA_VERSION) {
        let d = loaded;
        if (d.version === 1) d = migrate1to2(d);
        if (d.version === 2) d = migrate2to3(d);
        if (d.version === 3) d = migrate3to4(d);
        if (d.version === 4) d = migrate4to5(d);
        db = normalize(d); save(db); return db;
      }
      if (!seeding) seeding = seed().then((d) => { db = d; save(db); seeding = null; return d; });
      return seeding;
    }

    // Fills in the fields added for flights, pricing, fleet and drivers.
    function migrate1to2(d) {
      for (const c of d.companies) { c.pricing = c.pricing || clone(DEFAULT_PRICING); c.flight = c.flight || clone(DEFAULT_FLIGHT); }
      for (const v of d.vehicles) { v.status = v.status || (v.active ? 'active' : 'retired'); v.serviceEvery = v.serviceEvery || 5000; v.odometer = v.odometer || 0; v.lastServiceOdometer = v.lastServiceOdometer || 0; }
      for (const u of d.users) if (u.role === 'driver') { delete u.schedule; u.payType = u.payType || 'percent'; u.payRate = u.payRate == null ? 35 : u.payRate; }
      for (const t of d.trips) { t.scheduledPickupAt = t.scheduledPickupAt || t.pickupAt; t.priceCtx = t.priceCtx || {}; }
      d.maintenance = d.maintenance || []; d.timeOff = d.timeOff || []; d.payouts = d.payouts || [];
      d.version = 2;
      return d;
    }

    // Adds the company network (farm-in / farm-out between companies).
    function migrate2to3(d) {
      for (const c of d.companies) c.network = c.network || defaultNetwork(c);
      d.farmouts = d.farmouts || []; d.netMessages = d.netMessages || []; d.netPosts = d.netPosts || [];
      d.version = 3;
      return d;
    }
    // Stretch Limo became Business Van (10 passengers).
    function migrate3to4(d) {
      const rn = (x) => (x === 'Stretch Limo' ? 'Business Van' : x);
      for (const v of d.vehicles) if (v.type === 'Stretch Limo') { v.type = 'Business Van'; v.capacity = 10; if (v.name === 'Lincoln Navigator Stretch') v.name = 'Ford Transit'; }
      for (const t of d.trips) t.vehicleType = rn(t.vehicleType);
      for (const c of d.companies) {
        const m = c.rates && c.rates.multipliers;
        if (m && 'Stretch Limo' in m) { if (!('Business Van' in m)) m['Business Van'] = m['Stretch Limo']; delete m['Stretch Limo']; }
      }
      d.version = 4;
      return d;
    }
    // One membership plan: $45 a month plus a $299 setup fee.
    function migrate4to5(d) {
      for (const c of d.companies) { c.plan = 'membership'; c.monthlyFee = 45; c.setupFee = 299; }
      d.version = 5;
      return d;
    }
    // Collections added without a schema bump. Old free-text "company account"
    // names on customers become real corporate accounts.
    function normalize(d) {
      // "Party Bus" became "22 PAX Mini Bus" (v137), then "Mini Bus": every stored value and key.
      { const j = JSON.stringify(d); if (j.includes('"Party Bus"')) Object.assign(d, JSON.parse(j.split('"Party Bus"').join('"Mini Bus"'))); }
      { const j = JSON.stringify(d); if (j.includes('"22 PAX Mini Bus"')) Object.assign(d, JSON.parse(j.split('"22 PAX Mini Bus"').join('"Mini Bus"'))); }
      // Dawit 2026-11-02: Carina Ride's downtown Seattle flat rates, set once (editable in Rates & brand).
      for (const c of d.companies) if (c.rates && !c.rates.flatSeeded && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.rates.flatSeeded = true;
        if (!(c.rates.flatRates || []).length) c.rates.flatRates = [{ id: 'flat_downtown', ...clone(DOWNTOWN_SEATTLE), prices: { 'Sedan': 110, 'SUV': 145, 'Business Van': 220, 'Sprinter Van': 275, 'Mini Bus': 475 } }];
      }
      // Dawit 2026-11-05: Mini Bus flat rate goes from $450 to $475 (downtown and cruise piers), once.
      // Carina Ride's booking pages look like carinaride.com: dark page, red #c8302c (Dawit 2026-11-07).
      for (const c of d.companies || []) if (!c.styleSeeded && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.styleSeeded = true; c.color = '#c8302c'; c.pageStyle = 'dark';
      }
      // Carina Ride: SkyWest crew rides are always $0 (Dawit 2026-11-08).
      for (const c of d.companies || []) if (!c.freeSeeded && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.freeSeeded = true; c.freeNames = [...new Set([...(c.freeNames || []), 'skywest'])];
      }
      // Carina Ride: unpaid rides get a final email 28 h before pickup and are cancelled at 24 h (Dawit 2026-11-08).
      for (const c of d.companies || []) if (!c.payDeadlineSeeded && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.payDeadlineSeeded = true; c.payDeadline = true; c.payDeadlineSince = new Date().toISOString();
      }
      // Carina Ride: a text to SkyWest's contact 1 hour before every SkyWest pickup (Dawit 2026-11-08).
      for (const c of d.companies || []) if (!c.watchSeeded && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.watchSeeded = true; c.watchReminders = [{ name: 'skywest', phone: '2064030078', minutes: 60 }];
      }
      // Carina Ride: miles after the first 75 cost 50% more than the per-mile price (Dawit 2026-11-13).
      for (const c of d.companies || []) if (c.rates && !c.rates.longSeeded && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.rates.longSeeded = true; c.rates.longMiles = 75; c.rates.longPct = 150;
      }
      // Carina Ride: changed to 25% more (Dawit 2026-11-13). Only where the 50% above is still in place, so a
      // number the office typed in Settings since then is left alone.
      for (const c of d.companies || []) if (c.rates && c.rates.longSeeded && !c.rates.longSeeded25 && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.rates.longSeeded25 = true; if (c.rates.longMiles === 75 && c.rates.longPct === 150) c.rates.longPct = 125;
      }
      // Car seats (infant to 5) $20 each, booster seats (6 to 8) free (Dawit 2026-11-06).
      for (const c of d.companies) if (c.pricing && c.pricing.addons && !c.pricing.seats20 && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.pricing.seats20 = true; c.pricing.addons.childSeat = 20; c.pricing.addons.boosterSeat = 0;
      }
      for (const c of d.companies) if (c.rates && !c.rates.minibus475 && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.rates.minibus475 = true;
        for (const z of c.rates.flatRates || []) if (z.prices && Number(z.prices['Mini Bus']) === 450) z.prices['Mini Bus'] = 475;
      }
      // Dawit 2026-11-05: the same flat rates for SEA ↔ Pier 66 and Pier 91 (Pier 91 is outside downtown).
      for (const c of d.companies) if (c.rates && c.rates.flatSeeded && !c.rates.piersSeeded && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.rates.piersSeeded = true;
        const dt = (c.rates.flatRates || []).find((z) => z.id === 'flat_downtown');
        if (!(c.rates.flatRates || []).some((z) => z.id === 'flat_piers')) (c.rates.flatRates = c.rates.flatRates || []).push({ id: 'flat_piers', ...clone(CRUISE_PIERS), prices: clone((dt && dt.prices) || { 'Sedan': 110, 'SUV': 145, 'Business Van': 220, 'Sprinter Van': 275, 'Mini Bus': 475 }) });
      }
      // Dawit 2026-12: downtown Seattle hotel to or from Pier 66 / Pier 91 has its own lower flat rate.
      for (const c of d.companies || []) if (c.rates && !c.rates.hotelPierSeeded && (/^carina[- ]ride/.test(String(c.slug || '')) || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.rates.hotelPierSeeded = true;
        c.rates.flatRates = [{ id: 'flat_hotel_piers', ...clone(CRUISE_PIERS), name: 'Downtown Seattle to cruise piers', mode: 'between', other: 'flat_downtown', prices: { 'Sedan': 70, 'SUV': 95, 'Business Van': 160, 'Sprinter Van': 190 } }, ...(c.rates.flatRates || [])];
      }
      // Dawit 2026-12-23: Google review link back on in the after-trip review request (paused 2026-11-22), once.
      for (const c of d.companies || []) if (!c.googleReviewBack && (c.slug === 'carina-ride' || /^carina ride\b/i.test(String(c.name || '').trim()))) {
        c.googleReviewBack = true;
        if (!(c.clientMsgs && c.clientMsgs.reviewUrl)) c.clientMsgs = { ...(c.clientMsgs || {}), reviewUrl: 'https://g.page/r/Cd88lmVyqrTnEBE/review' };
      }
      // Phone agent knowledge, added later: Carina Ride starts with the services from carinaride.com.
      for (const c of d.companies || []) if (c.slug === 'carina-ride' && !(c.phoneAgent && c.phoneAgent.notesSeeded)) {
        c.phoneAgent = { ...(c.phoneAgent || {}), notesSeeded: true };
        if (!String(c.phoneAgent.notes || '').trim()) c.phoneAgent.notes = CARINA_AGENT_NOTES;
      }
      // Business discount, added later: Carina Ride starts at 6%, others at 0.
      for (const c of d.companies || []) if (c.adsTag == null) c.adsTag = c.slug === 'carina-ride' ? 'AW-774934890/BN9ZCLC0n7IdEOqiwvEC' : '';
      // Google Analytics: Carina Ride's own property, the same one as on carinaride.com.
      for (const c of d.companies || []) if (c.gaTag == null) c.gaTag = c.slug === 'carina-ride' ? 'G-BT1G1D2YCT' : '';
      for (const c of d.companies || []) if (c.pricing && c.pricing.bizPct == null) c.pricing.bizPct = c.slug === 'carina-ride' ? 6 : 0;
      // Pickup location fees, added later: Carina Ride starts with the three Seattle stadiums at 40%.
      for (const c of d.companies || []) if (c.pricing && !Array.isArray(c.pricing.locationFees)) c.pricing.locationFees = c.slug === 'carina-ride' ? [
        { id: 'loc_lumen', name: 'Lumen Field', words: 'lumen field, 800 occidental', pct: 40, active: true },
        { id: 'loc_tmobile', name: 'T-Mobile Park', words: 't-mobile park, tmobile park, 1250 1st ave s, 1250 first ave s, safeco field', pct: 40, active: true },
        { id: 'loc_pledge', name: 'Climate Pledge Arena', words: 'climate pledge, 334 1st ave n, 334 first ave n, key arena, keyarena', pct: 40, active: true }] : [];
      d.accounts = d.accounts || [];
      d.expenses = d.expenses || [];
      d.leads = d.leads || [];
      d.prospects = d.prospects || [];
      // Earlier home-page requests become prospects in the Sales CRM, once.
      if (!d.prospectsFromLeads) {
        d.prospectsFromLeads = true;
        for (const l of d.leads) {
          if (d.prospects.some((p) => p.email && p.email === l.email)) continue;
          d.prospects.push({ id: `pr_l${l.id}`, createdAt: l.at, company: l.company || l.name, contact: l.name, email: l.email, phone: l.phone || '', city: l.city || '', fleet: l.fleet || '', website: '', source: 'Home page form',
            stage: l.status === 'signed' ? 'signed' : l.status === 'contacted' ? 'contacted' : 'new', followUpOn: '', followUpNote: '', companyId: null, activity: l.note ? [{ id: `pa_l${l.id}`, at: l.at, by: 'Website', kind: 'note', text: l.note }] : [] });
        }
      }
      d.pwTokens = d.pwTokens || [];
      d.clientInvoices = d.clientInvoices || [];
      d.quotes = d.quotes || [];
      d.campaigns = d.campaigns || [];
      d.opps = d.opps || [];
      d.incidents = d.incidents || [];
      d.timeEntries = d.timeEntries || [];
      d.vehiclePhotos = d.vehiclePhotos || {};
      d.inbox = d.inbox || [];
      d.smsOptOut = d.smsOptOut || {};
      if (d.sample === undefined) d.sample = d.users.some((u) => u.email === 'owner@demo.com');
      for (const m of d.messages || []) if (m.metered === undefined) m.metered = true;
      // Every plan became the one Free plan (Dawit, 2026-11-28): no monthly fee,
      // no trial. Done once, so a fee the owner sets later for one company stays.
      // Unpaid plan fees on open invoices are dropped; text packs stay billed.
      if (!d.allFreeAt) {
        d.allFreeAt = new Date().toISOString();
        for (const c of d.companies) { c.plan = 'free'; c.monthlyFee = 0; c.setupFee = 0; c.billing = 'monthly'; c.priceLockedUntil = null; c.trialEnds = null; c.paidThrough = null; }
        const planLine = (i) => / plan, /.test(i.label || '') && !/ texts/.test(i.label || '');
        d.invoices = (d.invoices || []).filter((inv) => {
          if (inv.status !== 'open') return true;
          inv.items = (inv.items || []).filter((i) => !planLine(i));
          inv.total = Math.round(inv.items.reduce((sum, i) => sum + (i.amount || 0), 0) * 100) / 100;
          return inv.items.length > 0 && inv.total > 0;
        });
        if (d.textPlan) { d.textPlan.plans = { free: 0 }; d.textPlan.included = 0; d.textPlan.payAsYouGo = true; d.textPlan.perText = 0.05; }
      }
      for (const c of d.companies) if (!PLANS[c.plan]) { c.plan = 'free'; c.setupFee = 0; c.billing = c.billing || 'monthly'; }
      for (const c of d.companies) { c.network = c.network || defaultNetwork(c); seedPlaces(c); }
      // The airport flat rate is gone (v91): upcoming trips still priced with it,
      // and not yet charged or invoiced, are priced again with today's rates.
      for (const t of d.trips || []) {
        if (!['confirmed', 'assigned', 'accepted'].includes(t.status) || t.invoiceId || t.priceOverride != null || (t.payment && (t.payment.charges || []).length)) continue;
        if (!(t.price && (t.price.lines || []).some((l) => /^Airport flat rate/.test(l.label)))) continue;
        const c = d.companies.find((x) => x.id === t.companyId);
        if (c) t.price = quote(c, t, t.priceCtx);
      }
      // Stops moved from a flat fee to extra miles + wait (v36).
      for (const c of d.companies) { const ad = c.pricing && c.pricing.addons; if (ad && ad.stopWait === undefined) { ad.stopWait = 10; ad.extraStop = 0; } }
      // Sample fleet now runs CT6 / Navigator / Transit / Sprinter (matched by
      // the sample VINs, so a company's own cars are never renamed).
      const SAMPLE_CARS = { W1K6G7GB5PA184417: ['Cadillac CT6', 2020, '1G6KB5RS4LU184417'], '1GYS4KKL2RR108820': ['Lincoln Navigator', 2024, '5LMJJ3LT2REL08820'], '1GKS2DKL8NR303091': ['Lincoln Navigator', 2022, '5LMJJ2LT8NEL03091'], '1FBAX2CG5PKA01200': ['Ford Transit'] };
      for (const v of d.vehicles) { const m = SAMPLE_CARS[v.vin]; if (m) { v.name = m[0]; if (m[1]) { v.year = m[1]; v.vin = m[2]; } } }
      // Sample 14-seat van is a "Sprinter or Transit", and the sample cars carry
      // Carina Ride's own photos (v74). Again matched by the sample VINs.
      for (const v of d.vehicles) {
        if (v.vin === 'W1W4EBHY3PT127764' && v.name === 'Mercedes-Benz Sprinter') v.name = 'Sprinter or Transit';
        const k = SAMPLE_PHOTO_OF[v.vin];
        if (k && !d.carPhotosAdded && !d.vehiclePhotos[v.id]) d.vehiclePhotos[v.id] = samplePhoto(k);
      }
      d.carPhotosAdded = true;
      for (const u of d.users) {
        if (u.role !== 'customer' || !u.account || u.accountId) continue;
        let a = d.accounts.find((x) => x.companyId === u.companyId && x.name.toLowerCase() === u.account.toLowerCase());
        if (!a) {
          d.seq.acct = (d.seq.acct || 0) + 1;
          a = { id: `acct_${d.seq.acct}`, companyId: u.companyId, name: u.account, contact: u.name, billingEmail: u.email || '', phone: u.phone || '', address: '', terms: 30, discountPct: u.discountPct || 0, requirePo: false, notes: '', active: true, createdAt: new Date().toISOString() };
          d.accounts.push(a);
        }
        u.accountId = a.id;
      }
      return d;
    }
    function defaultNetwork(c) { return { joined: false, areas: '', about: c ? c.tagline || '' : '', read: {}, cities: c ? [REGION_CITY[regionOf(c)]] : [], airports: [] }; }
    // First run after v95: service cities from the company's home region and
    // airport codes (or names) mentioned in the old "areas you cover" text.
    function seedPlaces(c) {
      const n = c.network;
      if (Array.isArray(n.cities) && Array.isArray(n.airports)) return;
      const text = fold(n.areas || '');
      n.cities = [REGION_CITY[regionOf(c)]];
      n.airports = Object.keys(AIRPORTS).filter((k) => new RegExp(`\\b${k.toLowerCase()}\\b`).test(text) || text.includes(fold(AIRPORTS[k][0].split(/ Airport| International|,/)[0])));
      for (const k of n.airports) { const city = `${AIRPORTS[k][2]}, ${stateOfAirport(k)}`; if (!n.cities.some((x) => fold(cityName(x)) === fold(AIRPORTS[k][2]))) n.cities.push(city); }
    }
    // Does this company serve the place (an airport code and/or a city)?
    function serves(c, place) {
      if (!c || !place) return false;
      const n = c.network || {}, cities = (n.cities || []).map((x) => fold(cityName(x))), airports = n.airports || [];
      if (place.airport && airports.includes(place.airport)) return true;
      const want = fold(cityName(place.city || ''));
      if (want && cities.some((x) => x === want)) return true;
      return !!(place.airport && AIRPORTS[place.airport] && cities.includes(fold(AIRPORTS[place.airport][2])));
    }
    // Where a company is on the map: its first airport, or an airport in its first city.
    function coordsOf(c) {
      const n = c.network || {};
      const code = (n.airports || [])[0] || Object.keys(AIRPORTS).find((k) => (n.cities || []).some((x) => fold(cityName(x)) === fold(AIRPORTS[k][2])));
      return code ? { lat: AIRPORTS[code][3], lng: AIRPORTS[code][4] } : null;
    }

    const id = (prefix) => { db.seq[prefix] = (db.seq[prefix] || 0) + 1; return `${prefix}_${db.seq[prefix]}`; };
    const findUser = (uid) => db.users.find((u) => u.id === uid);
    const findCompany = (cid) => db.companies.find((c) => c.id === cid);
    const findVehicle = (vid) => db.vehicles.find((v) => v.id === vid);
    const findAccount = (c, aid) => aid ? (db.accounts || []).find((x) => x.id === aid && x.companyId === c.id) : null;
    const pubUser = (u) => u && ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, companyId: u.companyId, active: u.active !== false, vehicleId: u.vehicleId || null, available: !!u.available, ...(u.role === 'customer' ? { prefs: pubUserPrefs(u), card: pubCard(u.card), agent: u.agent ? { agency: u.agent.agency, commissionPct: agentPct(u), commissionOn: u.agent.commissionOn !== false } : null, credit: u.credit ? u.credit.balance : 0, bizRequest: u.bizRequest && u.bizRequest.status !== 'approved' ? { company: u.bizRequest.company, status: u.bizRequest.status, at: u.bizRequest.at } : null } : {}), ...(u.role === 'driver' ? { photo: u.photo || '' } : {}), ...(u.role === 'admin' || u.role === 'dispatcher' ? { perms: staffPerms(u) } : {}), ...(u.role === 'admin' ? { master: isMaster(u) } : {}) });
    const bagsCfg = (c) => ({ ...DEFAULT_BAGS, ...((c.rates && c.rates.bags) || {}) });
    const pcfg = (c) => ({ ...DEFAULT_POLICY, ...(c.policy || {}) });
    const agentCfg = (c) => ({ ...DEFAULT_AGENTS, ...((c && c.agents) || {}) });
    const agentPct = (u) => { if (!u || !u.agent || u.agent.commissionOn === false) return 0; const c = findCompany(u.companyId); return u.agent.commissionPct != null ? u.agent.commissionPct : agentCfg(c).on ? agentCfg(c).commissionPct : 0; };
    // Commission on a finished ride: the ride price before gratuity and tax.
    const commissionOf = (t) => (t.agent && t.status === 'completed' ? round2(((t.price && t.price.subtotal) || 0) * (t.agent.pct || 0) / 100) : 0);
    const pubUserPrefs = (u) => (u && u.prefs ? clone(u.prefs) : null);
    // How a company takes payment: card (Stripe), cash paid to the office, or both
    // (the customer picks when booking). Chauffeurs never collect payment.
    const payOpts = (c) => ({ card: true, cash: false, ...((c && c.payOptions) || {}) });
    // Card gateway per company: Stripe (default), or the company's own
    // Authorize.net, PayPal or Square account (Dawit 2026-11-03).
    const GATEWAYS = { stripe: 'Stripe', authnet: 'Authorize.net', paypal: 'PayPal', square: 'Square' };
    const OTHER_GW = ['authnet', 'paypal', 'square'];
    const gwKind = (c) => (c && OTHER_GW.includes(c.gateway) && c[c.gateway] ? c.gateway : 'stripe');
    const gwReady = (c) => { const k = gwKind(c); return k === 'stripe' ? payMode === 'stripe' && !!(c.stripe && c.stripe.ready) : !!c[k].ready; };
    // Where payments for this company go: the Stripe account id, or "<gateway>:<company>".
    const acctRef = (c) => (gwKind(c) === 'stripe' ? (c.stripe && c.stripe.accountId) || '' : `${gwKind(c)}:${c.id}`);
    // What the server needs to reach the gateway (credentials stay on the server).
    const gwFor = (c) => { const k = gwKind(c); if (k === 'stripe') return { kind: 'stripe' }; const g = c[k]; return { kind: k, companyId: c.id, cred: { ...(opts.unseal ? opts.unseal(g.sealed) || {} : {}), sandbox: !!g.sandbox } }; };
    // How the pages take a card: 'demo' (pretend form), 'stripe' (any secure hosted page), or 'off'.
    const coPayMode = (c) => (payMode === 'demo' ? 'demo' : c && gwKind(c) !== 'stripe' && gwReady(c) ? 'stripe' : payMode);
    const cardsOn = (c) => payOpts(c).card !== false && (payMode === 'demo' || gwReady(c));
    const cashOn = (c) => !!payOpts(c).cash;
    const pubCompany = (c) => c && ({ id: c.id, slug: c.slug, payDeadline: !!c.payDeadline, watchReminders: (c.watchReminders || []).map((w) => ({ name: w.name, phone: w.phone, minutes: w.minutes })), name: c.name, tagline: c.tagline, color: c.color, phone: c.phone, email: c.email, status: c.status, timezone: c.timezone, cards: cardsOn(c), cash: cashOn(c), cardChoice: payOpts(c).card !== false, payMode: coPayMode(c), payVia: payMode === 'demo' ? '' : GATEWAYS[gwKind(c)], logo: c.logo || '', banner: c.banner || '', aiPhone: c.phoneAgent && c.phoneAgent.on && c.phoneAgent.number && c.phoneAgent.onPage !== false ? c.phoneAgent.number : '', domain: c.domain || '', chat: !!(c.phoneAgent && c.phoneAgent.chat && live.voiceAgent), adsTag: c.adsTag || '', gaTag: c.gaTag || '', gReviews: c.gReviewsOff ? false : true, gPlace: c.gPlace || '', pageStyle: c.pageStyle === 'dark' ? 'dark' : 'light', ...(c.house ? { house: true } : {}) });

    async function hashPw(pw, salt) { return hash(String(pw), salt); }
    async function setPassword(u, pw) { u.salt = randomId(8); u.passHash = await hashPw(pw, u.salt); }
    // Each company has one master login: the only one who can open payment
    // settings, after entering the payment PIN. It starts as the first admin.
    // Where the office's own emails go: the company email (Rates & brand), else the main admin.
    // Who cancelled a ride and why. Saved on the trip as t.cancel.
    function setCancel(t, who, by, reason, need, staff) {
      const r = str(reason, 300).trim();
      if (need && !r) fail('Write the reason for cancelling.');
      t.cancel = { at: now().toISOString(), who: CANCEL_WHO.includes(who) ? who : 'Other', by: str(by, 80), reason: r, ...(staff ? { staff: true } : {}) };
      return t.cancel;
    }
    const cancelNote = (cx) => (cx ? `By ${cx.who}${cx.reason ? `: ${cx.reason}` : ''}` : '');
    // Email to the office when a customer or travel agent cancels online.
    function officeCancelMail(t, extra) {
      const c = findCompany(t.companyId), office = officeEmail(c);
      if (!office || !cmsg(c).officeNew) return;
      const v = msgVars(t), cx = t.cancel || {};
      const lines = [`Booking ${t.ref} was cancelled.`, '', `Cancelled by: ${cx.who || '-'}${cx.by && cx.by !== cx.who && !cx.staff ? ` (${cx.by})` : ''}`, `Reason: ${cx.reason || '-'}`, ...(extra ? [extra] : []), '',
        `Passenger: ${v.passenger_name}`, `Cellphone: ${v.cellphone || '-'}`, `Pickup Date and Time: ${v.pickup_time}`, `Pickup Address: ${t.pickup}`, `Destination: ${v.destination}`];
      if (t.cancelFee) lines.push(`Late cancellation fee: $${money(t.cancelFee)}`);
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: office, channel: 'email', body: lines.join('\n'), kind: 'office_cancel' });
    }
    function officeEmail(c) {
      if (c && /@/.test(c.email || '')) return c.email;
      const m = masterOf(c);
      return m && m.email ? m.email : '';
    }
    function officeNewText(t, c) {
      const v = msgVars(t);
      const by = t.source === 'phone' && t.history && t.history[0] && t.history[0].by;
      const lines = [`New booking ${t.ref}${t.agent ? ` by travel agent ${t.agent.name}${t.agent.agency ? ` (${t.agent.agency})` : ''}` : ''}.`, ...(by ? [`Booked in the office by ${by}.`] : []), '',
        `Passenger: ${v.passenger_name}`, `Cellphone: ${v.cellphone || '-'}`, `Email: ${t.passengerEmail || '-'}`, ...(t.business ? [`Business trip: ${t.business.company}${t.business.po ? ` (PO ${t.business.po})` : ''}`] : []), `Pickup Date and Time: ${v.pickup_time}`,
        `Pickup Address: ${t.pickup}`, `Destination: ${v.destination}`];
      if (t.flight) lines.push(`Flight: ${t.flight}${t.flightFrom ? ` from ${t.flightFrom}` : ''}${t.flightTo ? ` to ${t.flightTo}` : ''}`);
      lines.push(`Vehicle: ${v.vehicle_choice}`, `Passengers: ${v.passenger_count}`, `Bags: ${v.bag_count}`, `Total: ${v.total}`);
      const mbk = moreBlock(t); if (mbk) lines.push(mbk.replace(/\n+$/, ''));
      const lt = t.landingId && db.trips.find((x) => x.id === t.landingId);
      if (lt) {
        const o = lt.outOfTown, tz = o ? { timezone: o.tz } : c;
        lines.push('', `Pickup when they land: ${lt.ref}, ${fmtLocal(lt.pickupAt, tz, true)}${o ? ` ${o.city} time` : ''}, ${lt.pickup} to ${lt.dropoff}.`,
          o ? (o.partnerName ? `Offered to ${o.partnerName} on the network.` : `Out of town in ${o.city}: arrange a local company.`) : 'Assign a chauffeur for it too.');
      }
      lines.push('', `Open the dispatch board to assign a chauffeur.`);
      return withStops(t, lines.join('\n'));
    }
    function masterOf(c) {
      const admins = db.users.filter((u) => c && u.companyId === c.id && u.role === 'admin' && u.active !== false);
      return admins.find((u) => u.id === c.masterId) || admins[0] || null;
    }
    const isMaster = (u) => !!u && u.role === 'admin' && masterOf(findCompany(u.companyId)) === u;
    const PIN_TRIES = 5, PIN_LOCK_MIN = 15, PIN_OPEN_MIN = 15;
    function payLockState(u, token) {
      const c = findCompany(u.companyId), m = masterOf(c), s = token && db.sessions[token];
      const until = s && s.payUnlockedUntil && s.payUnlockedUntil > now().toISOString() ? s.payUnlockedUntil : null;
      return { isMaster: m === u, masterName: m ? m.name : '', pinSet: !!c.paymentPin, unlocked: m === u && !!c.paymentPin && !!until, until, lockedUntil: c.pinLockUntil && c.pinLockUntil > now().toISOString() ? c.pinLockUntil : null };
    }
    // Throws unless this is the master login with payments unlocked by PIN.
    function payGate(u, token) {
      const st = payLockState(u, token);
      if (!st.isMaster) fail(`Only the master login${st.masterName ? ` (${st.masterName})` : ''} can open payment settings.`, 403);
      if (!st.pinSet) fail('Set a payment PIN first.', 423);
      if (!st.unlocked) fail('Enter your payment PIN to open payment settings.', 423);
    }

    function log(trip, status, by, note) { trip.history.push({ at: now().toISOString(), status, by, ...(note ? { note } : {}) }); }
    function fmtDay(iso, c) {
      try { return new Date(iso).toLocaleDateString('en-US', { timeZone: c.timezone || 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); }
      catch (e) { return iso; }
    }
    function fmtLocal(iso, c, withDay) {
      try { return new Date(iso).toLocaleString('en-US', { timeZone: c.timezone || 'America/New_York', ...(withDay ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' }); }
      catch (e) { return iso; }
    }

    const cmsg = (c) => ({ ...DEFAULT_CLIENT_MSGS, ...(c.clientMsgs || {}) });
    // The outside review pages a company uses: Google, Tripadvisor and Yelp (Dawit 2026-11-17).
    const reviewSites = (c) => { const m = cmsg(c); return [['Google', m.reviewUrl], ['Tripadvisor', m.reviewTripadvisor], ['Yelp', m.reviewYelp]].filter((x) => x[1]); };
    // Links in texts and emails use the company's own booking address
    // (for example https://reserve.carinaride.com/) when it has one.
    const linkBase = (c) => (c && c.domain ? `https://${c.domain}/` : (opts.publicUrl || ''));
    const coOf = (x) => x && x.companyId && db.companies.find((c) => c.id === x.companyId);
    const reviewUrl = (t) => `${linkBase(coOf(t))}#review.${t.reviewToken}`;
    const cardUrl = (t) => `${linkBase(coOf(t))}#card.${t.cardToken}`;
    // The full receipt as an email: the trip, each price line and how it was paid.
    function receiptText(t) {
      const c = findCompany(t.companyId), v = msgVars(t);
      const veh = t.vehicleId && findVehicle(t.vehicleId), drv = t.driverId && db.users.find((u) => u.id === t.driverId);
      const lines = [`Hi ${v.hi_name},`, '', `Thank you for riding with ${c.name}. Here is your receipt.`, '',
        `Receipt: ${t.ref}`, `Date: ${fmtLocal(t.pickupAt, c, true)}`, `Passenger: ${t.passengerName || '-'}`, `From: ${t.pickup}`];
      if (t.dropoff) lines.push(`To: ${t.dropoff}`);
      lines.push(`Vehicle: ${veh ? veh.name : t.vehicleType}`);
      if (drv) lines.push(`Chauffeur: ${drv.name}`);
      lines.push('');
      for (const l of (t.price && t.price.lines) || []) {
        if (l.amount == null) continue;
        const label = l.kind === 'fare' ? (l.flat ? l.label.replace(/ \(.*\)$/, '') : 'Ride fare') : l.stop != null ? l.label.replace(/ \(.*\)$/, '') : l.label;
        lines.push(`${label}: ${l.amount < 0 ? '-$' + money(-l.amount) : '$' + money(l.amount)}`);
      }
      lines.push(`Total: $${money((t.price && t.price.total) || 0)}`, '');
      const acc = t.accountId && db.accounts.find((x) => x.id === t.accountId);
      if (acc && t.payment.status !== 'paid') lines.push(`Billed to ${acc.name} on the monthly invoice${t.poNumber ? `, PO ${t.poNumber}` : ''}.`);
      else if (t.payment.status === 'paid') lines.push(`Paid by ${t.payment.method === 'card_on_file' ? 'card' : t.payment.method}${t.payment.last4 ? ' ending ' + t.payment.last4 : ''} on ${fmtLocal(t.payment.paidAt, c, true)}.`);
      else lines.push(t.payment.method === 'cash' ? 'Cash, paid to the office. Not paid yet.' : 'Not paid yet.');
      lines.push('', 'Sincerely,', v.signer);
      return lines.join('\n');
    }
    // Emails the receipt to the passenger, or to another address the person types.
    function sendReceipt(t, to, by) {
      if (!['completed'].includes(t.status) && t.payment.status !== 'paid') fail('The receipt is ready once the ride is done or paid.');
      const email = String(to || t.passengerEmail || '').trim().toLowerCase();
      if (!email) fail('Enter the email to send the receipt to.');
      if (!emailOk(email)) fail('Enter a valid email address.');
      db.messages.unshift({ id: id('msg'), companyId: t.companyId, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: email, channel: 'email', kind: 'receipt', body: receiptText(t) });
      log(t, 'receipt_sent', by, `Receipt sent to ${email}`);
      return { sent: email };
    }
    // A pickup booked for when they land in another city: its own details.
    function landingBlock(t) {
      return landingOnly(t) + moreBlock(t);
    }
    // The other rides booked together with this one ("Add another ride").
    function moreBlock(t) {
      const c = findCompany(t.companyId);
      const more = (t.groupIds || []).map((x) => db.trips.find((y) => y.id === x)).filter((x) => x && x.status !== 'cancelled');
      if (!more.length) return '';
      return more.map((m, i) => ['', `Ride ${i + 2}: ${m.ref}`, `Pickup Date and Time: ${fmtLocal(m.pickupAt, c, true)}`, `Pickup Address: ${m.pickup}`, `Destination: ${m.dropoff}`,
        ...(m.flight ? [`Flight Information: ${m.flight}`] : []), `Total: $${money(m.price.total)}`].join('\n')).join('\n') + `\n\nTotal for all ${more.length + 1} rides: $${money([t, ...more].reduce((s2, x) => s2 + x.price.total, 0))}\n`;
    }
    function landingOnly(t) {
      const c = findCompany(t.companyId), lt = t.landingId && db.trips.find((x) => x.id === t.landingId);
      if (!lt || lt.status === 'cancelled') return '';
      const tz = lt.outOfTown ? { timezone: lt.outOfTown.tz } : c;
      return ['', `Pickup when you land: ${lt.ref}`, `Pickup Date and Time: ${fmtLocal(lt.pickupAt, tz, true)}${lt.outOfTown ? ` (${lt.outOfTown.city} time)` : ''}`,
        `Pickup Address: ${lt.pickup}`, `Destination: ${lt.dropoff}`, `Flight: ${lt.flight}`, `Total: $${money(lt.price.total)}`, '', 'We follow your flight and move the pickup if you land late.', ''].join('\n');
    }
    // Shown in a red box over the payment link in emails (Dawit 2026-11-06).
    const PAY_WARNING = 'Your booking is not valid until payment is submitted.';
    // Bottom of the booking confirmation email: how to pay, then the terms.
    const PAY_DEADLINE_NOTE = 'Please note, your reservation is not confirmed until payment is received. If payment is not received at least 24 hours before your pickup time, your reservation will be cancelled automatically.';
    // A ride that still needs paying before it goes ahead: no card saved, not
    // billed to a company account, not cash, not free, not from a partner.
    function payDue(t) {
      return ['confirmed', 'assigned', 'accepted'].includes(t.status) && t.payment.status !== 'paid' && !t.accountId
        && !['account', 'cash'].includes(t.payment.method) && !t.card && !t.farmIn && !t.affIn && t.price && t.price.total > 0;
    }
    // Where the passenger pays: the open invoice, or the card page.
    function payLink(c, t) {
      if (!cardsOn(c)) return '';
      if (t.invoiceId) { const inv = db.clientInvoices.find((x) => x.id === t.invoiceId); return inv && inv.status === 'open' ? invPayUrl(c, inv) : ''; }
      if (!onFile(t)) return '';
      if (!t.cardToken) t.cardToken = randomId(6);
      return cardUrl(t);
    }
    // Final notice 28 h before pickup, cancel at 24 h. Email only. Rides booked
    // less than 24 h ahead are left to the office.
    function payDeadlineTick() {
      let changed = false;
      const n = now().getTime();
      for (const c of db.companies) {
        if (c.status !== 'active' || !c.payDeadline) continue;
        for (const t of db.trips) {
          if (t.companyId !== c.id || !payDue(t) || !t.passengerEmail) continue;
          const pick = new Date(t.pickupAt).getTime(), made = new Date(t.createdAt || t.pickupAt).getTime();
          // Only rides booked after the rule was switched on: their confirmation carried the notice.
          if (!(pick > n) || pick - made < 24 * 3600e3 || (c.payDeadlineSince && (t.createdAt || '') < c.payDeadlineSince)) continue;
          const when = fmtLocal(t.pickupAt, c, true), cutoff = fmtLocal(new Date(pick - 24 * 3600e3).toISOString(), c, true);
          const put = (to, channel, body, kind) => db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: to, channel, body, ...(kind ? { kind } : {}) });
          if (n >= pick - 24 * 3600e3 && t.payWarnedAt) {
            t.status = 'cancelled'; t.offer = null; t.needsDriver = null; t.payCancelledAt = now().toISOString();
            log(t, 'cancelled', 'System', 'Payment not received 24 hours before pickup');
            const site = (c.domain ? linkBase(c) : (opts.publicUrl || 'https://limorelay.com/')).replace(/#.*$/, '');
            put(t.passengerEmail, 'email', `${c.name}: Reservation ${t.ref} on ${when} has been cancelled because payment was not received 24 hours before pickup. To rebook, call ${c.phone || 'our office'} or visit ${site.replace(/^https?:\/\//, '').replace(/\/$/, '')}.`, 'pay_cancel');
            const d = t.driverId && findUser(t.driverId);
            if (d && (d.phone || d.email)) put(d.phone || d.email, d.phone ? 'sms' : 'email', `${c.name}: trip ${t.ref} on ${when} is cancelled (payment not received). You don't need to go.`);
            const office = officeEmail(c);
            if (office) put(office, 'email', `${c.name}: ${t.ref} for ${t.passengerName || 'a passenger'} on ${when} was cancelled automatically. Payment was not received 24 hours before pickup.`, 'office_pay_cancel');
            payStep(t);
            changed = true;
          } else if (n >= pick - 28 * 3600e3 && n < pick - 24 * 3600e3 && !t.payWarnedAt) {
            t.payWarnedAt = now().toISOString();
            const u = payLink(c, t);
            put(t.passengerEmail, 'email', `${c.name}: Final notice for reservation ${t.ref} on ${when}. We have not yet received payment.${u ? ` Please pay here: ${u}` : ` Please contact us at ${c.phone || officeEmail(c) || 'our office'} to pay.`} If payment is not received by ${cutoff}, your reservation will be cancelled automatically.`, 'pay_warning');
            log(t, 'pay_warning', 'System', `Final payment notice emailed to ${t.passengerEmail}`);
            changed = true;
          }
        }
      }
      return changed;
    }
    function confirmFooter(t) {
      const c = findCompany(t.companyId), lines = [];
      // Pickup when they land: in the email body, or here when the company's own wording leaves it out.
      const own = c.templates && c.templates.confirm_email;
      if (own && !own.includes('{landing_block}')) { const lb = landingBlock(t); if (lb) lines.push(lb.trim(), ''); }
      if (t.payment.status === 'paid') lines.push('Payment: paid. Thank you.');
      else if (t.payment.method === 'account') lines.push('Payment: billed to your company account.');
      else if (t.payment.method === 'cash') lines.push(`Payment: cash, paid to ${c.name} before your ride.`);
      else if (c.payDeadline && payDue(t)) { const u = payLink(c, t); lines.push(PAY_DEADLINE_NOTE, ...(u ? [`Payment link: ${u}`] : [])); }
      else if (onFile(t) && t.cardToken) lines.push(PAY_WARNING, `Payment link: ${cardUrl(t)}`); // shown as a red box in the HTML email (Dawit 2026-11-06)
      // One-way ride with no return yet: a link that opens the booking page with the way back filled in.
      if (t.service !== 'hourly' && t.dropoff && !t.returnId && !t.returnOf && !t.farmIn && !t.landingOf && !t.affIn) {
        if (!t.returnToken) t.returnToken = randomId(6);
        lines.push(`Return trip link: ${(linkBase(c) || 'https://limorelay.com/').replace(/#.*$/, '')}#return.${t.returnToken}`);
      }
      lines.push(`Terms and Conditions: ${(c.domain ? linkBase(c) : (opts.publicUrl || 'https://limorelay.com/')).replace(/#.*$/, '')}#terms.${c.slug}`);
      return '\n\n' + lines.join('\n');
    }
    // The words a template can use, for one trip.
    function msgVars(t, extra) {
      const c = findCompany(t.companyId);
      const aff = !t.driverId && t.affiliate;
      const d = t.driverId ? findUser(t.driverId) : aff && aff.driver ? aff.driver : null;
      const v = t.vehicleId ? findVehicle(t.vehicleId) : aff && aff.vehicle ? aff.vehicle : null;
      const ns = t.noShow || {};
      const lt = t.landingId && db.trips.find((x) => x.id === t.landingId);
      const away = (x) => (x.outOfTown ? { timezone: x.outOfTown.tz } : x.tz ? { timezone: x.tz } : c);
      return {
        company: c.name, ref: t.ref, passenger: (t.passengerName || '').split(' ')[0], pickup_time: fmtLocal(t.pickupAt, away(t), true) + (t.outOfTown ? ` ${t.outOfTown.city} time` : ''),
        pickup_date: fmtDay(t.pickupAt, away(t)), pickup_clock: fmtLocal(t.pickupAt, away(t)) + (t.outOfTown ? ` ${t.outOfTown.city} time` : ''),
        landing_line: lt && lt.status !== 'cancelled' ? ` Your pickup when you land: ${lt.ref}, ${lt.pickup.split(',')[0]}, ${fmtLocal(lt.pickupAt, away(lt), true)}${lt.outOfTown ? ` ${lt.outOfTown.city} time` : ''}, to ${lt.dropoff}. We follow your flight and move it if you land late.` : '',
        landing_short_line: (lt && lt.status !== 'cancelled' ? ` Pickup when you land: ${lt.ref}.` : '') + ((t.groupIds || []).length ? ` Also booked: ${(t.groupIds || []).map((x) => db.trips.find((y) => y.id === x)).filter((x) => x && x.status !== 'cancelled').map((x) => `${x.ref} ${fmtLocal(x.pickupAt, c, true)}`).join(', ')}.` : ''), pickup: t.pickup, dropoff: t.dropoff || '',
        vehicle_type: t.vehicleType, passengers: `${t.passengers} passenger${t.passengers === 1 ? '' : 's'}`,
        ride: `${SERVICES[t.service] || 'Ride'}${t.service === 'hourly' ? `, ${t.hours} h` : ''}, ${t.vehicleType}, ${t.passengers} passenger${t.passengers === 1 ? '' : 's'}`,
        driver: d ? d.name : 'Your chauffeur', driver_first: d && d.name ? d.name.split(' ')[0] : 'Your chauffeur', driver_and: d && d.name ? ` and ${d.name.split(' ')[0]}` : '',
        vehicle: v ? v.name : t.vehicleType, plate: v ? v.plate || '' : '', vehicle_line: v ? `, ${[v.color, v.name].filter(Boolean).join(' ')}${v.plate ? `, plate ${v.plate}` : ''}` : '',
        car_line: v ? ` Look for a ${[v.color, v.name].filter(Boolean).join(' ')}${v.plate ? `, plate ${v.plate}` : ''}.` : '',
        total: `$${money(t.price.total)}`, phone: c.phone || 'us', flight: t.flight || '',
        track_link: t.trackToken ? trackUrl(t) : '', review_link: reviewSites(c).length > 1 && t.reviewToken ? reviewUrl(t) : cmsg(c).reviewUrl || (reviewSites(c)[0] || [])[1] || (t.reviewToken ? reviewUrl(t) : ''),
        // Several review pages: a text gets one link to a page with all of them; an email lists each one.
        review_links: reviewSites(c).length > 1 ? `\n${reviewSites(c).map(([n, u]) => `Review on ${n}: ${u}`).join('\n')}` : cmsg(c).reviewUrl || (reviewSites(c)[0] || [])[1] || (t.reviewToken ? reviewUrl(t) : ''),
        card_link: t.cardToken ? cardUrl(t) : '',
        call_line: c.phone ? ` Questions? Call ${c.phone}.` : '', wrong_line: c.phone ? ` If this is wrong, call ${c.phone}.` : '',
        dropoff_line: t.dropoff ? ` Drop-off: ${t.dropoff}.` : '',
        hi_name: (t.passengerName || '').trim().split(' ')[0] || 'there', dropoff_to: t.dropoff ? ` to ${t.dropoff}` : '',
        passenger_name: t.passengerName || '', cellphone: t.passengerPhone || 'Not given', destination: t.dropoff || (t.service === 'hourly' ? `As directed (${t.hours} hours)` : 'As directed'),
        vehicle_choice: (() => { const vt = vehicleTypesFor(c).find((x) => x.type === t.vehicleType); return vt && vt.models ? `${t.vehicleType} (${vt.models})` : t.vehicleType; })(),
        passenger_count: String(t.passengers || 1), bag_count: String(t.bags || 0),
        flight_info_line: t.flight ? `Flight Information: ${t.flight}\n` : '', landing_block: landingBlock(t),
        contact: c.phone ? `call us at ${c.phone}` : 'reply to this email',
        signer: c.emailSigner ? `${c.emailSigner} with ${c.name}` : `${c.name} Team`,
        flight_line: t.flight ? ` Flight ${t.flight}; we track it and adjust pickup if it's late.` : '',
        flight_short_line: t.flight ? ` We're tracking flight ${t.flight}.` : '',
        flight_track_line: t.flight ? ` We're tracking flight ${t.flight} and will adjust pickup if it's late.` : '',
        chauffeur_line: d && t.status !== 'assigned' && t.status !== 'confirmed' ? ` Your chauffeur is ${d.name.split(' ')[0]}${v ? `, ${[v.color, v.name].filter(Boolean).join(' ')}${v.plate ? `, plate ${v.plate}` : ''}` : ''}.` : '',
        track_line: t.trackToken ? ` Follow the car live: ${trackUrl(t)}` : '',
        flight_remind_line: t.flight ? `Flight Information: ${t.flight} (we track it and move the pickup if it's late)\n` : '',
        chauffeur_info_line: d && t.status !== 'assigned' && t.status !== 'confirmed' ? `Chauffeur: ${d.name.split(' ')[0]}${v ? `, ${[v.color, v.name].filter(Boolean).join(' ')}${v.plate ? `, plate ${v.plate}` : ''}` : ''}\n` : '',
        track_block: t.trackToken ? `\n\nFollow the car live: ${trackUrl(t)}` : '',
        // Name, car and plate on their own lines, for the chauffeur messages.
        chauffeur_block: [`Name: ${d && d.name ? d.name.split(' ')[0] : 'Your chauffeur'}`, `Vehicle: ${v ? [v.color, v.name].filter(Boolean).join(' ') : t.vehicleType}`, v && v.plate ? `License Plate: ${v.plate}` : ''].filter(Boolean).join('\n'),
        amount: `$${money(t.price.total)}`, last4: t.card ? t.card.last4 : '', extras: extrasText(t),
        waited: ns.waitedMin ? ` ${ns.waitedMin} min` : '', fee: ns.fee ? `$${money(ns.fee)}` : '', fee_line: ns.fee ? ` A no-show fee of $${money(ns.fee)} applies.` : '',
        ...(extra || {}),
      };
    }
    // A company's own wording if it set one, otherwise the default.
    function msgText(t, key, extra) {
      const c = findCompany(t.companyId);
      const own = c.templates && c.templates[key];
      const vars = msgVars(t, extra);
      const out = (own || MSG_TEMPLATES[key].text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)).replace(/ {2,}/g, ' ').replace(/ +\n/g, '\n').trim();
      // The confirmation text: every detail on its own line, no empty lines and no space at the start of a line.
      return withStops(t, key === 'confirm_sms' ? out.replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n') : out);
    }
    // Stops on the way go right under the pickup line, so they sit in the details box.
    function withStops(t, text) {
      const list = (t.stopList || []).filter(Boolean);
      if (!list.length || /^Stop 1:/m.test(text)) return text;
      const waits = t.stopWaits || [];
      const lines = list.map((x, i) => `Stop ${i + 1}: ${x}${waits[i] ? ` (wait ${waits[i]} min)` : ''}`).join('\n');
      return text.replace(/^(Pickup Address: .*)$/m, `$1\n${lines}`);
    }
    function reviewMsgs(t) {
      const out = [];
      if (t.passengerPhone) out.push({ recipient: t.passengerPhone, channel: 'sms', body: msgText(t, 'review_sms') });
      if (t.passengerEmail) out.push({ recipient: t.passengerEmail, channel: 'email', body: msgText(t, 'review_email') });
      return out;
    }
    // Text and/or email to the passenger, each on its own line in the log.
    function toClient(t, sms, email, kind) {
      for (const [recipient, channel, body] of [[t.passengerPhone, 'sms', sms], [t.passengerEmail, 'email', email]]) {
        if (!recipient || !body) continue;
        db.messages.unshift({ id: id('msg'), companyId: t.companyId, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient, channel, body, kind });
      }
      if (db.messages.length > 600) db.messages.length = 600;
    }

    function notify(trip, kind, extra) {
      const c = findCompany(trip.companyId);
      const aff = !trip.driverId && trip.affiliate;
      const driver = trip.driverId ? findUser(trip.driverId) : aff && aff.driver ? aff.driver : null;
      const vehicle = trip.vehicleId ? findVehicle(trip.vehicleId) : aff && aff.vehicle ? aff.vehicle : null;
      const when = fmtLocal(trip.pickupAt, c, true);
      const to = trip.passengerPhone || trip.passengerEmail || trip.passengerName;
      const channel = trip.passengerPhone ? 'sms' : 'email';
      const msgs = [];
      // A trip taken from a partner: the partner's office talks to the passenger
      // under its own brand, so only driver messages go out from here.
      const passenger = [to, trip.passengerPhone, trip.passengerEmail].filter(Boolean);
      const say = (recipient, ch, body, mk) => { if ((trip.farmIn || (trip.affIn && !trip.affIn.passengerMsgs)) && passenger.includes(recipient)) return; msgs.push({ recipient, channel: ch, body, ...(mk ? { kind: mk } : {}) }); };
      if (kind === 'booked') {
        const cm = cmsg(c);
        const sent = [];
        if (cm.confirmText && trip.passengerPhone) { say(trip.passengerPhone, 'sms', msgText(trip, 'confirm_sms')); sent.push(1); }
        if (cm.confirmEmail && trip.passengerEmail) {
          say(trip.passengerEmail, 'email', msgText(trip, 'confirm_email') + confirmFooter(trip), 'confirm');
          sent.push(1);
        }
        if (!sent.length && !trip.passengerPhone && !trip.passengerEmail) say(to, channel, `${c.name}: booking ${trip.ref} confirmed for ${when} from ${trip.pickup}.`);
        // The office hears about every new booking: online (customers, guests, agents)
        // and made in the office's own New booking (Dawit 2026-12-30).
        const office = officeEmail(c);
        if (cm.officeNew && office && ['online', 'phone'].includes(trip.source) && !trip.farmIn && !trip.landingOf) say(office, 'email', officeNewText(trip, c), 'office_new');
      }
      if (kind === 'assigned' && driver && trip.driverId) say(driver.phone || driver.email, 'sms', `New trip ${trip.ref} ${when}: pickup ${trip.pickup}. Open the driver app to accept${extra && extra.minutes ? ` within ${extra.minutes} min` : ''}.`);
      if (kind === 'accepted' && driver) {
        say(to, channel, msgText(trip, 'accepted'), 'chauffeur');
        // Booked with an email too: the chauffeur and car go there as well.
        if (channel === 'sms' && trip.passengerEmail && cmsg(c).confirmEmail) say(trip.passengerEmail, 'email', msgText(trip, 'accepted'), 'chauffeur');
      }
      if (kind === 'en_route' && driver) {
        say(to, channel, msgText(trip, 'en_route'), 'en_route');
        // The live map link goes by email too, so it arrives even when texts don't.
        if (channel === 'sms' && trip.passengerEmail && cmsg(c).confirmEmail) say(trip.passengerEmail, 'email', msgText(trip, 'en_route'), 'en_route');
      }
      if (kind === 'approach') say(to, channel, msgText(trip, 'approach'), 'approach');
      if (kind === 'arrived') say(to, channel, msgText(trip, 'arrived'), 'arrived');
      if (kind === 'completed') {
        say(trip.passengerEmail || to, 'email', msgText(trip, 'receipt'));
        if (!trip.farmIn && cmsg(c).review && !trip.rating && !trip.reviewSentAt) {
          if (!trip.reviewToken) trip.reviewToken = randomId(6);
          const delay = cmsg(c).reviewDelayMin;
          if (delay > 0) trip.reviewDueAt = new Date(now().getTime() + delay * 60e3).toISOString();
          else for (const m of reviewMsgs(trip)) say(m.recipient, m.channel, m.body), trip.reviewSentAt = now().toISOString();
        }
      }
      if (kind === 'cancelled') say(to, channel, msgText(trip, 'cancelled'));
      if (kind === 'no_show') {
        say(to, channel, msgText(trip, 'no_show'));
      }
      if (kind === 'flight_moved') {
        const msg = `${c.name}: flight ${trip.flight} is running ${extra.delayMin} min late. Pickup for ${trip.ref} moved to ${fmtLocal(trip.pickupAt, c)}.`;
        say(to, channel, msg);
        if (driver && trip.driverId) say(driver.phone || driver.email, 'sms', msg);
      }
      if (kind === 'flight_cancelled') say(c.phone || c.email || 'Dispatch office', 'email', `Flight ${trip.flight} for ${trip.ref} (${trip.passengerName}) shows as cancelled. Call the passenger to rebook.`);
      for (const m of msgs) db.messages.unshift({ id: id('msg'), companyId: trip.companyId, tripId: trip.id, ref: trip.ref, at: now().toISOString(), ...m });
      affInNotify(trip, kind);
      if (db.messages.length > 600) db.messages.length = 600;
    }

    // ---- Live tracking -------------------------------------------------------
    // Starts when the driver taps "On the way". The driver app sends GPS
    // (driver.location); without fresh GPS the position is simulated along the
    // route so the demo moves. Ends when the driver arrives.
    function startTracking(t) {
      const c = findCompany(t.companyId);
      const to = addressPoint(c, t.pickup);
      const h = fnv(t.id + '|' + (t.driverId || t.ref));
      const miles = 2.5 + (h % 85) / 10;
      const from = offset(to, miles, (((h >>> 8) % 360) * Math.PI) / 180);
      t.tracking = { startedAt: now().toISOString(), from, to, ctrl: bendPoint(from, to), minutes: Math.max(8, Math.round(miles * 2.4 + 4)), gps: null };
      if (!t.trackToken) t.trackToken = randomId(6);
    }
    function liveOf(t) {
      const tr = t.tracking;
      if (!tr || !['en_route', 'arrived'].includes(t.status)) return null;
      const n = now().getTime();
      const fresh = tr.gps && n - new Date(tr.gps.at).getTime() < 3 * 60e3;
      let pos, source = fresh ? 'gps' : 'simulated';
      if (t.status === 'arrived') pos = tr.to;
      else if (fresh) pos = { lat: tr.gps.lat, lng: tr.gps.lng };
      else {
        const f = Math.min(0.97, Math.max(0.02, (n - new Date(tr.startedAt).getTime()) / (tr.minutes * 60e3)));
        pos = onCurve(tr.from, tr.ctrl, tr.to, f);
      }
      const left = t.status === 'arrived' ? 0 : milesBetween(pos, tr.to);
      return {
        from: tr.from, to: tr.to, ctrl: tr.ctrl, pos, source, arrived: t.status === 'arrived',
        milesLeft: Math.round(left * 10) / 10, etaMin: t.status === 'arrived' ? 0 : Math.max(1, Math.round(left * 2.4 + 1)),
        updatedAt: fresh ? tr.gps.at : now().toISOString(), startedAt: tr.startedAt,
      };
    }
    const trackUrl = (t) => `${linkBase(coOf(t))}#track.${t.trackToken}`;

    // Special requests: the things a chauffeur must prepare or do for this ride.
    // The driver has to confirm them; a change asks for a new confirmation (Dawit 2026-11-16).
    function specialOf(t) {
      const p = t.prefs || {};
      return [
        t.childSeats ? `${t.childSeats} car seat${t.childSeats > 1 ? 's' : ''} (infant to 5)` : '',
        t.boosterSeats ? `${t.boosterSeats} booster seat${t.boosterSeats > 1 ? 's' : ''} (6 to 8)` : '',
        t.meetGreet ? `Meet and greet inside, name sign "${t.signName || t.passengerName || 'passenger'}"` : '',
        p.temp && TEMPS[p.temp] ? `${TEMPS[p.temp]} cabin` : '', p.music && MUSIC[p.music] ? MUSIC[p.music] : '', p.quiet ? 'Quiet ride' : '',
        str(t.notes, 2000) ? `Note: ${str(t.notes, 2000)}` : '',
      ].filter(Boolean);
    }
    function specialView(t) {
      const items = specialOf(t), a = t.specialAck;
      const ok = !!(a && t.driverId && a.driverId === t.driverId && a.key === JSON.stringify(items));
      return { items, pending: !!(items.length && t.driverId && !ok), ackAt: ok ? a.at : null, ackBy: ok ? a.by : null, changed: !!(items.length && a && !ok && a.driverId === t.driverId) };
    }
    function specialConfirm(t, u) {
      const items = specialOf(t);
      if (!items.length) return;
      t.specialAck = { key: JSON.stringify(items), driverId: u.id, by: u.name, at: now().toISOString() };
      log(t, 'special_ok', u.name, items.join('; ').slice(0, 300));
    }
    function tripView(t) {
      const d = t.driverId && findUser(t.driverId);
      const v = t.vehicleId && findVehicle(t.vehicleId);
      return {
        ...clone(t),
        card: pubCard(t.card),
        pay: payView(t),
        extraInvoices: db.clientInvoices.filter((x) => x.extra && x.extraTripId === t.id && x.status !== 'void').map((x) => ({ id: x.id, number: x.number, total: x.total, status: x.status, what: upFirst(extraWhat(x)) })),
        live: liveOf(t),
        invoice: t.invoiceId ? (() => { const inv = db.clientInvoices.find((x) => x.id === t.invoiceId); return inv ? { id: inv.id, number: inv.number, status: inv.status, sentAt: inv.sentAt || null, sentTo: inv.sentTo || '' } : null; })() : null,
        account: t.accountId ? (() => { const a = db.accounts.find((x) => x.id === t.accountId); const inv = t.invoiceId && db.clientInvoices.find((x) => x.id === t.invoiceId); return a ? { id: a.id, name: a.name, invoice: inv ? { id: inv.id, number: inv.number, status: inv.status, sentAt: inv.sentAt || null, sentTo: inv.sentTo || '' } : null } : null; })() : null,
        statusLabel: t.noShow ? 'No-show' : STATUS_LABELS[t.status],
        serviceLabel: SERVICES[t.service],
        chatOpen: chatAllowed(t),
        special: specialView(t),
        wait: waitInfo(t),
        priceLocked: priceLocked(t),
        commission: t.agent ? commissionOf(t) : 0,
        cancelTerms: ['confirmed', 'assigned', 'accepted'].includes(t.status) ? cancelTerms(t) : null,
        editTerms: ['confirmed', 'assigned', 'accepted'].includes(t.status) ? editTerms(t) : null,
        wake: t.wake ? { calls: t.wake.calls.length, lastCall: t.wake.calls[t.wake.calls.length - 1] || null, ok: t.wake.ok || null, alerted: t.wake.alerted || null } : null,
        landing: (() => { const o = (t.landingId || t.landingOf) && db.trips.find((x) => x.id === (t.landingId || t.landingOf)); return o ? { kind: t.landingId ? 'landing' : 'outbound', id: o.id, ref: o.ref, pickupAt: o.pickupAt, status: o.status, city: (o.outOfTown || t.outOfTown || {}).city || '' } : null; })(),
        awayTime: t.outOfTown ? `${fmtLocal(t.pickupAt, { timezone: t.outOfTown.tz }, true)} ${t.outOfTown.city} time` : '',
        group: (() => { const head = t.groupOf ? db.trips.find((x) => x.id === t.groupOf) : t; const ids = head ? [head.id, ...(head.groupIds || [])] : []; return ids.length > 1 ? ids.map((x) => db.trips.find((y) => y.id === x)).filter(Boolean).map((x) => ({ id: x.id, ref: x.ref, pickupAt: x.pickupAt, pickup: x.pickup, dropoff: x.dropoff, status: x.status })) : null; })(),
        pair: (() => { const o = (t.returnId || t.returnOf) && db.trips.find((x) => x.id === (t.returnId || t.returnOf)); return o ? { kind: t.returnId ? 'return' : 'outbound', id: o.id, ref: o.ref, pickupAt: o.pickupAt } : null; })(),
        affOffer: t.farmout && t.farmout.outside ? (() => { const o = (db.affOffers || []).find((x) => x.id === t.farmout.id); return o ? { ...affRow(o), note: o.note || '', log: (o.log || []).slice(-20), gps: o.gps && ['en_route', 'arrived', 'on_board'].includes(t.status) ? o.gps : null } : null; })() : null,
        driver: d ? { id: d.id, name: d.name, phone: d.phone } : (t.affiliate && t.affiliate.driver ? { id: null, name: t.affiliate.driver.name, phone: t.affiliate.driver.phone, partner: t.affiliate.companyName } : null),
        vehicle: v ? { id: v.id, name: v.name, type: v.type, plate: v.plate, capacity: v.capacity, color: v.color || '', year: v.year || null } : (t.affiliate && t.affiliate.vehicle ? { id: null, ...t.affiliate.vehicle } : null),
      };
    }

    // The chauffeur's photo, for the passenger's own screens only (lists for the
    // office skip it to stay small). A partner's chauffeur comes from the copy.
    const driverPhoto = (t) => { const d = t.driverId && findUser(t.driverId); return (d && d.photo) || (t.affiliate && t.affiliate.driver && t.affiliate.driver.photo) || ''; };
    const withPhoto = (view, t) => (view.driver ? { ...view, driver: { ...view.driver, photo: driverPhoto(t) } } : view);
    // Photos arrive as small data URLs the browser has already cropped and shrunk.
    function cleanPhoto(p, max = 200000) {
      const s = String(p || '');
      if (!s) return '';
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) fail('Choose a JPEG or PNG photo.');
      if (s.length > max) fail('That photo is too large. Try a smaller one.');
      return s;
    }
    // A booking and, when asked for, its return: the same ride the other way at
    // returnAt. Both are checked before either is made.
    function bookingPair(company, raw, o) {
      const b = cleanBooking(company, raw, o);
      if (!raw.returnAt) return [b, null];
      if (b.service === 'hourly') fail('A return trip is only for transfers. For by-the-hour, book the hours you need.');
      let r;
      try {
        r = cleanBooking(company, { ...raw, pickup: b.dropoff, dropoff: b.pickup, stopList: (b.stopList || []).slice().reverse(), stopWaits: (b.stopWaits || []).slice().reverse(), pickupAt: raw.returnAt, flight: raw.returnFlight || '', meetGreet: isAirport(b.dropoff) && b.meetGreet }, o);
      } catch (e) { if (e instanceof ApiError) e.message = 'Return trip: ' + e.message; throw e; }
      if (new Date(r.pickupAt) <= new Date(b.pickupAt)) fail('Return trip: the return pickup must be after the first pickup.');
      return [b, r];
    }
    // "Add another ride": more transfers in the same booking (airport to hotel,
    // hotel to pier, pier to airport). Same passenger, vehicle and payment; each
    // has its own time, addresses and flight. All are checked before any is made.
    const MAX_MORE = 9;
    function moreBookings(company, raw, b, o) {
      const list = Array.isArray(raw.moreRides) ? raw.moreRides : [];
      if (!list.length) return [];
      if (list.length > MAX_MORE) fail(`Book up to ${MAX_MORE + 1} rides at once.`);
      if (raw.repeat && raw.repeat.on) fail('Repeat works for a single ride. Book the extra rides without repeat.');
      return list.map((m, i) => {
        try {
          return cleanBooking(company, { ...raw, service: 'transfer', pickup: m && m.pickup, dropoff: m && m.dropoff, pickupAt: m && m.pickupAt, flight: (m && m.flight) || '',
            stopList: [], stopWaits: [], meetGreet: !!(m && m.pickup && isAirport(m.pickup)) && !!b.meetGreet, returnAt: undefined, returnFlight: undefined, landing: undefined, repeat: undefined, moreRides: undefined, promoCode: '',
            // A different traveler on this ride (office booking several people for one customer).
            ...(m && str(m.passengerName, 80).trim() ? { passengerName: str(m.passengerName, 80).trim(), passengerPhone: str(m.passengerPhone, 30).trim(), signName: '' } : {}) }, o);
        } catch (e) { if (e instanceof ApiError) e.message = `Ride ${i + 2}: ` + e.message; throw e; }
      });
    }
    function bookMore(company, t, mb, customer, source, by) {
      const made = mb.map((x) => { if (t.termsAgreed) x.termsAgreed = t.termsAgreed; const m = newTrip(company, x, customer, source, by, '', true); m.groupOf = t.id; return m; });
      if (made.length) t.groupIds = made.map((m) => m.id);
      return made;
    }
    // ---- Repeating rides ----------------------------------------------------------
    // "Every Mon, Wed and Fri until Dec 18": the first ride is booked as usual and
    // each later date gets its own trip (and return), all made up front and
    // linked by series.id so the office and customer can cancel the rest at once.
    const MAX_REPEAT = 60, REPEAT_DAYS_AHEAD = 183;
    const clock12 = (p) => `${p.hour % 12 || 12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'AM' : 'PM'}`;
    const addDays = (date, n) => new Date(Date.parse(date + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
    const dayDiff = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
    function repeatPlan(company, b, raw) {
      const rep = raw.repeat;
      if (!rep || !rep.on) return null;
      const days = (Array.isArray(rep.days) ? rep.days : []).filter((d) => DAYS.includes(d));
      if (!days.length) fail('Repeat: pick the days the ride repeats.');
      if (!dateOk(rep.until)) fail('Repeat: choose the last date.');
      const tz = company.timezone, first = localParts(b.pickupAt, tz);
      if (rep.until <= first.date) fail('Repeat: the last date must be after the first ride.');
      if (dayDiff(first.date, rep.until) > REPEAT_DAYS_AHEAD) fail('Repeat: rides can be booked up to 6 months ahead.');
      const hm = (p) => `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
      const ret = raw.returnAt && raw.returnAt !== 'missing' ? localParts(raw.returnAt, tz) : null;
      const out = [];
      for (let date = addDays(first.date, 1); date <= rep.until; date = addDays(date, 1)) {
        if (!days.includes(localParts(localToIso(date, '12:00', company), tz).day)) continue;
        out.push({ pickupAt: localToIso(date, hm(first), company), returnAt: ret ? localToIso(addDays(date, dayDiff(first.date, ret.date)), hm(ret), company) : undefined });
        if (out.length > MAX_REPEAT) fail(`Repeat: that makes more than ${MAX_REPEAT} rides. Pick an earlier last date.`);
      }
      if (!out.length) fail('Repeat: no ride dates fall on those days before the last date.');
      return { days, until: rep.until, dates: out };
    }
    // Checks every later ride before any is made, then makes them quietly and
    // sends the passenger one message for the whole series.
    function bookRepeats(company, raw, plan, t, r, customer, source, by, o) {
      if (!plan) return [];
      const pairs = plan.dates.map((d, i) => {
        try { return bookingPair(company, { ...raw, pickupAt: d.pickupAt, returnAt: d.returnAt, promoCode: '', repeat: undefined }, o); }
        catch (e) { if (e instanceof ApiError) e.message = `Repeat ride ${i + 2}: ` + e.message.replace(/^Return trip: /, 'return: '); throw e; }
      });
      const sid = id('ser'), total = pairs.length + 1;
      const tag = (x, n) => { x.series = { id: sid, n, of: total, days: plan.days, until: plan.until }; };
      tag(t, 1); if (r) tag(r, 1);
      const made = [];
      pairs.forEach(([b2, rb2], i) => {
        const t2 = newTrip(company, b2, customer, source, by, '', true); tag(t2, i + 2);
        if (t.termsAgreed) t2.termsAgreed = t.termsAgreed;
        let r2 = null;
        if (rb2) { r2 = newTrip(company, { ...rb2, returnOf: t2.id }, customer, source, by, '', true); tag(r2, i + 2); linkReturn(t2, r2); if (t.termsAgreed) r2.termsAgreed = t.termsAgreed; }
        made.push(t2); if (r2) made.push(r2);
      });
      const to = t.passengerPhone || t.passengerEmail;
      if (to) {
        const dn = plan.days.map((d) => d[0].toUpperCase() + d.slice(1)).join(', ');
        db.messages.unshift({ id: id('msg'), companyId: company.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: to, channel: t.passengerPhone ? 'sms' : 'email', kind: 'series',
          body: `${company.name}: your repeating ride is booked. ${total} rides, every ${dn} at ${clock12(localParts(t.pickupAt, company.timezone))}, from ${t.pickup}${t.dropoff ? ` to ${t.dropoff}` : ''}${r ? ', with the return' : ''}, until ${plan.until}. First ride ${t.ref}.` });
      }
      return made;
    }
    // Later rides in the series from this one on that haven't started.
    const seriesRest = (t) => t.series ? db.trips.filter((x) => x.series && x.series.id === t.series.id && x.pickupAt >= t.pickupAt && ['confirmed', 'assigned', 'accepted'].includes(x.status)).sort((a, b) => a.pickupAt.localeCompare(b.pickupAt)) : [];
    function linkReturn(t, r) { t.returnId = r.id; r.returnOf = t.id; log(r, 'confirmed', 'System', `Return of ${t.ref}`); }
    // The company's own booking terms. Customers tick a box to agree when
    // booking online; the trip keeps which version they agreed to.
    function agreeTerms(c, a, by) {
      const text = (c.terms || '').trim();
      if (!text) return null;
      if (!a.agreeTerms) fail(`Please read and agree to ${c.name}'s booking terms.`);
      const version = fnv(text).toString(36);
      c.termsVersions = c.termsVersions || {};
      if (!c.termsVersions[version]) c.termsVersions[version] = { text, since: now().toISOString() };
      return { version, at: now().toISOString(), by: str(by, 80) };
    }
    // Free cancellation until cancelHours before pickup, then a fee.
    function cancelTerms(t) {
      const c = findCompany(t.companyId), pol = pcfg(c);
      const freeUntil = new Date(new Date(t.pickupAt).getTime() - pol.cancelHours * 3600e3);
      const late = now() > freeUntil;
      return { freeUntil: freeUntil.toISOString(), late, fee: late && pol.cancelFeePct > 0 ? round2(t.price.total * pol.cancelFeePct / 100) : 0, hours: pol.cancelHours, pct: pol.cancelFeePct };
    }

    // Customers (and travel agents) change their own ride online until
    // policy.editHours before pickup; after that they call the office.
    function editTerms(t) {
      const c = findCompany(t.companyId), h = pcfg(c).editHours;
      const until = new Date(new Date(t.pickupAt).getTime() - h * 3600e3);
      const call = `call ${c.name}${c.phone ? ` at ${c.phone}` : ''}`;
      let why = '';
      if (!['confirmed', 'assigned', 'accepted'].includes(t.status)) why = `This ride is already under way. To change it, ${call}.`;
      else if (t.farmout || t.farmIn || t.outOfTown || t.landingId || t.landingOf) why = `To change this ride, ${call}.`;
      else if (t.invoiceId) why = `This ride is on an invoice. To change it, ${call}.`;
      else if (now() >= until) why = `Online changes close ${h} hours before pickup. To change this ride, ${call}.`;
      return { until: until.toISOString(), hours: h, open: !why, why };
    }
    function officeChangedText(t, was) {
      const v = msgVars(t);
      const lines = [`Booking ${t.ref} was changed online by ${t.agent ? `travel agent ${t.agent.name}` : 'the customer'}.`, ''];
      for (const [label, b, a] of was) lines.push(`${label}: ${b || '-'} → ${a || '-'}`);
      lines.push('', `Passenger: ${v.passenger_name}`, `Cellphone: ${v.cellphone || '-'}`, `Pickup Date and Time: ${v.pickup_time}`, `Pickup Address: ${t.pickup}`, `Destination: ${v.destination}`);
      if (t.flight) lines.push(`Flight: ${t.flight}${t.flightFrom ? ` from ${t.flightFrom}` : ''}${t.flightTo ? ` to ${t.flightTo}` : ''}`);
      lines.push(`Vehicle: ${v.vehicle_choice}`, `Passengers: ${v.passenger_count}`, `Bags: ${v.bag_count}`, `Total: ${v.total}`);
      if (!t.driverId && t.status === 'confirmed') lines.push('', 'The ride needs a chauffeur. Open the dispatch board to assign one.');
      return withStops(t, lines.join('\n'));
    }

    // Free waiting at pickup. It starts when the driver arrives, or at the
    // pickup time if they're early; after it a no-show can be marked.
    function waitInfo(t) {
      if (t.status !== 'arrived') return null;
      const pol = pcfg(findCompany(t.companyId)), airport = isAirport(t.pickup);
      const arr = t.history.filter((h) => h.status === 'arrived').pop();
      const start = Math.max(arr ? new Date(arr.at).getTime() : now().getTime(), new Date(t.pickupAt).getTime());
      const freeMin = airport ? pol.waitAirport : pol.waitOther;
      return { from: new Date(start).toISOString(), freeMin, endsAt: new Date(start + freeMin * 60e3).toISOString(), airport };
    }
    // Closes the trip as a no-show. It counts as cancelled everywhere (driver
    // free, not billed as a ride); the fee is recorded for the office.
    function markNoShow(t, by, note) {
      const w = waitInfo(t), pct = pcfg(findCompany(t.companyId)).noShowFeePct;
      const waitedMin = w ? Math.max(0, Math.round((now().getTime() - new Date(w.from).getTime()) / 60e3)) : 0;
      const fee = pct > 0 ? round2(t.price.total * pct / 100) : 0;
      t.status = 'cancelled'; t.offer = null; t.needsDriver = null; delete t.noShowAsk; delete t.noShowNo;
      t.noShow = { at: now().toISOString(), by, waitedMin, fee, note: str(note, 200) };
      log(t, 'no_show', by, [waitedMin ? `Waited ${waitedMin} min` : '', fee ? `No-show fee $${money(fee)}` : '', t.noShow.note].filter(Boolean).join('. '));
      notify(t, 'no_show');
      payStep(t);
    }

    // ---- Card on file -----------------------------------------------------------
    // No deposits. The customer saves a card when booking and the fare goes on it
    // straight away (policy.chargeWhen 'booking', the default), or, if the company
    // chooses 'before', policy.chargeHours before pickup (at once when sooner). Extras (waiting, stops, a new destination, tolls) go on the same
    // card EXTRAS_AFTER_MIN after drop-off. A cancellation keeps any fee and
    // refunds the rest. Demo charges settle at once (a card ending 0341 is
    // declined); with Stripe the server runs queued charges off-session.
    const EXTRAS_AFTER_MIN = 30;
    const pubCard = (k) => (k ? { brand: k.brand || 'Card', last4: k.last4, exp: k.exp || '', savedAt: k.savedAt, ...(k.label ? { label: k.label } : {}) } : null);
    const onFile = (t) => t.payment.method === 'card_on_file' && !t.accountId && !t.farmIn;
    function demoCard(a, by) {
      const digits = String((a && (a.number || a.card)) || '').replace(/\D/g, '');
      if (digits.length < 12 || digits.length > 19) fail('Enter the card number.');
      const exp = str(a.exp, 7);
      if (exp && !/^(0[1-9]|1[0-2])\s*\/\s*\d{2}$/.test(exp)) fail('Enter the expiry as MM/YY.');
      return { brand: { 4: 'Visa', 5: 'Mastercard', 3: 'Amex', 6: 'Discover' }[digits[0]] || 'Card', last4: digits.slice(-4), exp: exp.replace(/\s/g, ''), savedAt: now().toISOString(), by: str(by, 80) };
    }
    const atBooking = (c) => pcfg(c).chargeWhen !== 'before';
    const chargeAt = (t) => { const c = findCompany(t.companyId); return atBooking(c) && !(t.series && t.series.n > 1) ? (t.createdAt || now().toISOString()) : new Date(new Date(t.pickupAt).getTime() - pcfg(c).chargeHours * 3600e3).toISOString(); };
    // How the fare timing reads in texts and errors.
    const chargeNote = (c) => atBooking(c) ? 'The fare is charged when the card is saved' : `Nothing is charged until ${pcfg(c).chargeHours} hours before pickup`;
    const refundedOf = (t, cid) => (t.payment.charges || []).filter((r) => r.kind === 'refund' && r.of === cid && r.status !== 'failed').reduce((n, r) => n + r.amount, 0);
    function payState(t) {
      const ch = t.payment.charges || [];
      const took = ch.filter((x) => x.kind !== 'refund' && x.status === 'paid').reduce((n, x) => n + x.amount, 0);
      const back = ch.filter((x) => x.kind === 'refund' && x.status !== 'failed').reduce((n, x) => n + x.amount, 0);
      const paid = round2(took - back);
      const due = t.status === 'cancelled' ? round2(t.noShow ? t.noShow.fee || 0 : t.cancelFee || 0) : round2(t.price.total);
      return { paid, due, balance: round2(due - paid), pending: ch.find((x) => x.status === 'pending') || null, failed: ch.find((x) => x.status === 'failed' && !x.retired) || null, fare: ch.some((x) => x.kind === 'fare' && x.status === 'paid') };
    }
    function payView(t) {
      if (!onFile(t)) return null;
      const s = payState(t), c = findCompany(t.companyId);
      return { chargeAt: chargeAt(t), chargeWhen: atBooking(c) ? 'booking' : 'before', chargeHours: pcfg(c).chargeHours, extrasAfterMin: EXTRAS_AFTER_MIN, paid: s.paid, due: s.due, balance: s.balance, fareCharged: s.fare, pending: !!s.pending,
        failed: s.failed ? { amount: s.failed.amount, error: s.failed.error, at: s.failed.at } : null, needsCard: !t.card, cardLink: t.cardToken ? cardUrl(t) : '',
        charges: (t.payment.charges || []).map((x) => ({ id: x.id, kind: x.kind, amount: x.amount, status: x.status, at: x.doneAt || x.at, last4: x.last4, error: x.error || '', retired: !!x.retired, by: x.by })) };
    }
    // Marks the trip paid once the charges cover what's owed.
    function settle(t) {
      const s = payState(t);
      if (s.due > 0 && s.balance <= 0.004) {
        if (t.payment.status !== 'paid') { const last = (t.payment.charges || []).filter((x) => x.status === 'paid' && x.kind !== 'refund').pop(); t.payment.status = 'paid'; t.payment.paidAt = (last && (last.doneAt || last.at)) || now().toISOString(); t.payment.last4 = last ? last.last4 : ''; }
      } else { t.payment.status = 'unpaid'; t.payment.paidAt = null; }
    }
    function extrasText(t) {
      const out = [];
      if (t.waitMin) out.push(`waiting ${t.waitMin} min`);
      if (t.tolls) out.push('tolls');
      if (t.adjustment && t.adjustment.amount > 0) out.push(t.adjustment.reason || 'an added charge');
      return out.join(', ') || 'changes to the ride';
    }
    function cardSay(t, key, x) {
      const to = t.passengerPhone || t.passengerEmail;
      if (!to) return;
      db.messages.unshift({ id: id('msg'), companyId: t.companyId, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: to, channel: t.passengerPhone ? 'sms' : 'email', body: msgText(t, key, { amount: `$${money(x.amount)}`, last4: x.last4 || (t.card && t.card.last4) || '', extras: extrasText(t) }) });
    }
    function finishCharge(t, x, r) {
      if (!x || x.status !== 'pending') return;
      x.doneAt = now().toISOString();
      if (r.ok) {
        x.status = 'paid'; x.ref = str(r.ref, 80);
        if (x.kind === 'refund') { log(t, 'refunded', 'Card', `$${money(x.amount)} refunded to card ending ${x.last4}`); cardSay(t, 'card_refund', x); }
        else { log(t, 'paid', 'Card', `${x.kind === 'extra' ? 'Extras' : x.kind === 'fee' ? 'Fee' : 'Fare'} $${money(x.amount)} charged to card ending ${x.last4}`); cardSay(t, x.kind === 'extra' ? 'card_extra' : 'card_charged', x); }
      } else {
        x.status = 'failed'; x.error = str(r.error, 200) || 'Card declined';
        log(t, 'card_failed', 'Card', `${x.kind === 'refund' ? 'Refund' : 'Charge'} of $${money(x.amount)} failed: ${x.error}`);
        if (x.kind !== 'refund') cardSay(t, 'card_failed', x);
      }
      settle(t);
    }
    function queueCharge(t, kind, amount, by) {
      t.payment.charges = t.payment.charges || [];
      const x = { id: id('chg'), kind, amount: round2(amount), status: 'pending', at: now().toISOString(), by: by || 'System', last4: t.card ? t.card.last4 : '' };
      t.payment.charges.push(x);
      if (payMode === 'demo') finishCharge(t, x, t.card && t.card.last4 === '0341' ? { ok: false, error: 'Card declined' } : { ok: true, ref: `demo_${randomId(5)}` });
      return x;
    }
    // Refunds come off the newest charges first.
    function queueRefund(t, amount, by) {
      let left = round2(amount);
      for (const x of (t.payment.charges || []).filter((y) => y.kind !== 'refund' && y.status === 'paid').reverse()) {
        const room = round2(x.amount - refundedOf(t, x.id));
        if (left <= 0.004 || room <= 0.004) continue;
        const r = { id: id('rfd'), kind: 'refund', of: x.id, amount: round2(Math.min(room, left)), status: 'pending', at: now().toISOString(), by: by || 'System', last4: x.last4 };
        t.payment.charges.push(r); left = round2(left - r.amount);
        if (payMode === 'demo') finishCharge(t, r, { ok: true, ref: `demo_${randomId(5)}` });
      }
    }
    // What the card should do next for this trip, if anything. Runs with the
    // dispatch timers and right after anything that changes what's owed.
    function payStep(t) {
      if (!onFile(t) || !cardsOn(findCompany(t.companyId))) return false;
      const s = payState(t);
      if (s.pending || s.failed) return false;
      const n = now().getTime();
      if (t.status === 'cancelled') {
        if (s.balance < -0.004) { queueRefund(t, -s.balance); return true; }
        if (s.balance > 0.004 && t.card) { queueCharge(t, 'fee', s.balance); return true; }
        return false;
      }
      if (!t.card) return false;
      if (t.status === 'completed') {
        const done = t.history.filter((h) => h.status === 'completed').pop();
        if (s.balance > 0.004 && (!done || n - new Date(done.at).getTime() >= EXTRAS_AFTER_MIN * 60e3)) { queueCharge(t, s.fare ? 'extra' : 'fare', s.balance); return true; }
        return false;
      }
      if (!s.fare && s.balance > 0.004 && n >= new Date(chargeAt(t)).getTime()) { queueCharge(t, 'fare', s.balance); return true; }
      return false;
    }
    // A new card for a trip (its return, and the rest of a repeating series that
    // has no card yet). A failed charge is retried on it.
    function attachCard(t, card) {
      const both = [t, ...db.trips.filter((x) => x.id !== t.id && (x.id === t.returnId || x.id === t.returnOf || (t.series && x.series && x.series.id === t.series.id && !x.card && !['completed', 'cancelled'].includes(x.status))))];
      for (const x of both) {
        if (!onFile(x) || x.status === 'completed' && x.payment.status === 'paid') continue;
        x.card = clone(card);
        for (const ch of x.payment.charges || []) if (ch.status === 'failed') ch.retired = true;
        log(x, 'card_saved', card.by || 'Customer', `Card ending ${card.last4} saved`);
        payStep(x);
      }
    }
    function saveCustomerCard(u, card) {
      u.card = clone(card);
      for (const x of db.trips) if (x.customerId === u.id && onFile(x) && !['completed', 'cancelled'].includes(x.status)) attachCard(x, card);
    }

    // Online bookings and quote requests need this much notice; the office can
    // still book a sooner pickup by phone.
    function checkNotice(company, pickupAt) {
      const h = dcfg(company).minNoticeHours;
      if (h && new Date(pickupAt).getTime() < now().getTime() + h * 3600e3 - 60e3) fail(`Online bookings need at least ${h} hour${h === 1 ? '' : 's'}' notice. For a sooner pickup, call ${company.name}${company.phone ? ` at ${company.phone}` : ''}.`);
    }
    function cleanBooking(company, b, { allowPast, force } = {}) {
      const gb = b.guestBiz && str(b.guestBiz.company) ? { company: str(b.guestBiz.company, 80), po: str(b.guestBiz.po, 60) } : null;
      const out = {
        ...(gb ? { business: gb } : {}),
        service: SERVICES[b.service] ? b.service : 'transfer',
        pickup: str(b.pickup, 200),
        dropoff: str(b.dropoff, 200),
        pickupAt: str(b.pickupAt, 40),
        hours: Math.min(24, Math.max(1, Math.round(num(b.hours, company.rates.minHours)))),
        passengers: Math.round(num(b.passengers, 1)),
        vehicleType: VEHICLE_TYPES.includes(b.vehicleType) ? b.vehicleType : 'Sedan',
        flight: '',
        notes: str(b.notes, 500),
        passengerName: str(b.passengerName, 80),
        passengerPhone: str(b.passengerPhone, 30),
        // Ride texts only with the passenger's OK (booking page checkbox). Left out = not asked here.
        ...('smsOk' in b ? { smsOk: b.smsOk === true || b.smsOk === 'on' || b.smsOk === 'true' } : {}),
        ...(b.useCredit === true || b.useCredit === 'true' ? { useCredit: true } : {}),
        passengerEmail: str(b.passengerEmail, 120).toLowerCase(),
        childSeats: Math.max(0, Math.round(num(b.childSeats, 0))),
        boosterSeats: Math.max(0, Math.round(num(b.boosterSeats, 0))),
        meetGreet: !!b.meetGreet && b.meetGreet !== 'false',
        stops: Math.max(0, Math.min(10, Math.round(num(b.stops, 0)))),
        accountId: null,
        poNumber: str(b.poNumber, 40),
        costCenter: str(b.costCenter, 40),
      };
      if (b.accountId) {
        const acc = findAccount(company, b.accountId);
        if (!acc || acc.active === false) fail('Choose a valid company account to bill.');
        out.accountId = acc.id;
        if (acc.requirePo && !out.poNumber) fail(`${acc.name} needs a PO number on every booking.`);
      } else { out.poNumber = ''; out.costCenter = ''; }
      if (!out.pickup) fail('Enter a pickup address.');
      if (out.service !== 'hourly' && !out.dropoff) fail('Enter a drop-off address.');
      if (!force && !exactAddress(out.pickup)) fail(`Pickup address: enter the full street address or a place name with its city (like a hotel or airport), not just "${out.pickup}".`);
      if (!force && out.dropoff && !exactAddress(out.dropoff)) fail(`Drop-off address: enter the full street address or a place name with its city (like a hotel or airport), not just "${out.dropoff}".`);
      if (out.service !== 'hourly') out.service = isAirport(out.pickup) || isAirport(out.dropoff) ? 'airport' : 'transfer';
      if (str(b.flight)) {
        const f = normFlight(b.flight);
        if (!f && !force) fail('Enter the flight as airline and number, for example AS 330 or Alaska 330.');
        out.flight = f || str(b.flight, 20).toUpperCase();
        // Where the flight comes from: optional, shown to the office and the chauffeur.
        const from = str(b.flightFrom, 60);
        if (from) out.flightFrom = from;
        // Where a departing flight goes: optional, helps set up the pickup at the destination.
        const to = str(b.flightTo, 60);
        if (to) out.flightTo = to;
      }
      // Airport pickups are timed to the landing, so the flight is required.
      if (!force && isAirport(out.pickup) && !out.flight) fail('Pickups at the airport need the flight number, for example AS 331, so we can follow the landing.');
      // Nationwide site: the time typed is the pickup city's local time, not the booker's.
      if (company.house) {
        const tz = placeTz(out.pickup) || company.timezone;
        const bt = str(b.browserTz, 60);
        if (bt && tz !== bt && !isNaN(new Date(out.pickupAt))) { const lp = localParts(out.pickupAt, bt); out.pickupAt = localToIso(lp.date, `${String(lp.hour).padStart(2, '0')}:${String(lp.minute).padStart(2, '0')}`, { timezone: tz }) || out.pickupAt; }
        out.tz = tz;
      }
      const when = new Date(out.pickupAt);
      if (isNaN(when)) fail('Choose a pickup date and time.');
      if (!allowPast && when.getTime() < now().getTime() - 5 * 60000) fail('Pickup time is in the past. Choose a later time.');
      out.pickupAt = when.toISOString();
      if (!(out.passengers >= 1 && out.passengers <= 60)) fail('Passengers must be between 1 and 60.');
      if (out.childSeats > 3) fail('Up to 3 car seats per vehicle. Call us for more.');
      if (out.boosterSeats > 3) fail('Up to 3 booster seats per vehicle. Call us for more.');
      if (!force && out.childSeats + out.boosterSeats > out.passengers) fail('Each car seat or booster seat is for a child passenger. Add the children to the passenger count.');
      const fleet = company.house ? houseTypes(company).filter((v) => v.type === out.vehicleType) : db.vehicles.filter((v) => v.companyId === company.id && v.status === 'active' && v.type === out.vehicleType);
      if (!fleet.length && !force) fail(`${company.name} has no ${out.vehicleType} available. Choose another vehicle.`);
      const cap = fleet.length ? Math.max(...fleet.map((v) => v.capacity)) : 60;
      if (!force && out.passengers > cap) fail(`${anA(out.vehicleType)} ${out.vehicleType} seats up to ${cap}. Choose a larger vehicle.`);
      // Stops on the way, by address. Old trips only had a count; keep it
      // until someone edits the stops.
      if (b.stopList !== undefined) {
        const list = (Array.isArray(b.stopList) ? b.stopList : String(b.stopList).split('\n')).map((x) => str(x, 200)).filter(Boolean);
        if (list.length > MAX_STOPS) fail(`Up to ${MAX_STOPS} stops online. Call us for a longer route.`);
        out.stopList = out.service === 'hourly' ? [] : list;
        out.stops = out.stopList.length;
        const def = num((company.pricing.addons || {}).stopWait, 10);
        const waits = Array.isArray(b.stopWaits) ? b.stopWaits : String(b.stopWaits == null ? '' : b.stopWaits).split(/[,\s]+/).filter(Boolean);
        out.stopWaits = out.stopList.map((x, i) => {
          if (waits[i] === undefined || waits[i] === '') return def;
          const w = Math.round(num(waits[i], NaN));
          if (!(w >= 0 && w <= 240)) fail(`Stop ${i + 1}: choose a wait from 0 to 240 minutes.`);
          return w;
        });
      }
      out.bags = Math.max(0, Math.min(40, Math.round(num(b.bags, 0))));
      const bagCap = bagsCfg(company)[out.vehicleType];
      out.carryOns = Math.max(0, Math.min(40, Math.round(num(b.carryOns, 0))));
      if (!force && !bagFits(out.vehicleType, bagCap, DEFAULT_CARRY[out.vehicleType], out.bags, out.carryOns)) fail(`${anA(out.vehicleType)} ${out.vehicleType} takes up to ${bagCap} checked bag${bagCap === 1 ? '' : 's'}${out.vehicleType === 'Sedan' ? `, or ${Math.max(0, bagCap - 1)} checked and ${DEFAULT_CARRY.Sedan} carry-ons` : ` and ${DEFAULT_CARRY[out.vehicleType]} carry-ons`}. Choose a larger vehicle.`);
      out.signName = str(b.signName, 60);
      const pr = b.prefs || {};
      out.prefs = { temp: TEMPS[pr.temp] ? pr.temp : '', music: MUSIC[pr.music] ? pr.music : '', quiet: !!pr.quiet && pr.quiet !== 'false' };
      return out;
    }

    // How long a trip keeps a car and driver busy, for overlap checks.
    function tripWindow(t) {
      const start = new Date(t.pickupAt).getTime();
      const mins = t.service === 'hourly' ? t.hours * 60 : (t.price && t.price.minutes ? t.price.minutes : estimateRoute(t.pickup, t.dropoff).minutes) + 30;
      return [start - 15 * 60000, start + mins * 60000];
    }
    const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];

    function isBusy(company, b, excludeId) {
      const p = company.pricing;
      if (!p.busyPct) return false;
      const fleet = db.vehicles.filter((v) => v.companyId === company.id && v.status === 'active' && v.type === b.vehicleType).length;
      if (!fleet) return false;
      const at = new Date(b.pickupAt).getTime();
      const booked = db.trips.filter((t) => t.companyId === company.id && t.id !== excludeId && t.status !== 'cancelled' && t.vehicleType === b.vehicleType && Math.abs(new Date(t.pickupAt).getTime() - at) <= 2 * 3600e3).length;
      return booked > 0 && booked / fleet * 100 >= p.busyThreshold;
    }

    function findPromo(company, code) {
      const c = str(code, 30).toUpperCase();
      if (!c) return { promo: null };
      const p = (company.pricing.promos || []).find((x) => x.code === c);
      if (!p || !p.active) return { error: `Promo code ${c} isn't valid.` };
      if (p.expires && localParts(now().toISOString(), company.timezone).date > p.expires) return { error: `Promo code ${c} has expired.` };
      if (p.maxUses && p.uses >= p.maxUses) return { error: `Promo code ${c} has been used up.` };
      return { promo: p };
    }

    // ---- Price lock per client (Dawit 2026-11-08) ------------------------------
    // Once a client books a ride, the same ride (same two places, either
    // direction, same vehicle type) always costs that client the same: no new
    // rate changes, night, weekend, holiday or busy-time surcharges. Hourly
    // rides keep the client's first hourly rate for that vehicle type.
    // Add-ons (car seats, stops), discounts and promo codes still apply.
    const placeKey = (a) => { const code = isAirport(a) ? airportCode(a) : ''; return code ? 'AP:' + code : fold(a); };
    function clientKey(customer, b) {
      if (customer && !customer.agent) return 'u:' + customer.id;
      const e = str(b.passengerEmail || (customer && !customer.agent && customer.email)).toLowerCase();
      if (e) return 'e:' + e;
      const ph = str(b.passengerPhone).replace(/\D/g, '').slice(-10);
      return ph.length >= 10 ? 'p:' + ph : '';
    }
    function rideKey(b) {
      const type = VEHICLE_TYPES.includes(b.vehicleType) ? b.vehicleType : 'Sedan';
      if (b.service === 'hourly') return `hourly|${type}`;
      if (!b.pickup || !b.dropoff) return '';
      return `ride|${type}|` + [placeKey(b.pickup), placeKey(b.dropoff)].sort().join('|');
    }
    function lockFor(company, customer, b) {
      const keys = [clientKey(customer, b), customer && !customer.agent ? clientKey(null, b) : ''].filter(Boolean), k = rideKey(b);
      if (!k || !company.priceLocks) return null;
      for (const ck of keys) { const l = company.priceLocks[ck] && company.priceLocks[ck][k]; if (l) return l; }
      return null;
    }
    function saveLock(company, customer, t) {
      if (!t.price || t.price.locked || (t.priceOverride != null && t.priceOverride !== '') || t.returnOf || t.farmIn || t.affIn) return;
      if (freeRide(company, t.passengerName)) return;
      const ck = clientKey(customer, t), k = rideKey(t);
      if (!ck || !k) return;
      company.priceLocks = company.priceLocks || {};
      const mine = company.priceLocks[ck] = company.priceLocks[ck] || {};
      if (mine[k]) return;
      const p = t.price, base = round2(num(p.fare, 0) + num(p.surcharges, 0));
      if (!(base > 0)) return;
      const flat = (p.lines || []).some((l) => l.kind === 'fare' && l.flat);
      mine[k] = t.service === 'hourly'
        ? { service: 'hourly', perHr: round2(base / Math.max(1, num(t.hours, 1))), ref: t.ref, at: now().toISOString() }
        : { service: 'ride', fare: base, flat, ref: t.ref, at: now().toISOString() };
    }

    function priceCtx(company, b, customer, promoCode, excludeId) {
      const biz = !!(b.business || (b.guestBiz && str(b.guestBiz.company)));
      const ctx = { busy: isBusy(company, b, excludeId), discountPct: discountFor(company, customer, b.accountId, biz) };
      const lk = lockFor(company, customer, b);
      if (lk) ctx.lock = lk;
      if (ctx.discountPct && ctx.discountPct === bizPctOf(company) && (biz || findAccount(company, b.accountId))) ctx.discountLabel = 'Business discount';
      const bal = creditOf(customer);
      if (bal > 0 && !b.accountId && b.useCredit && b.useCredit !== 'false' && !customer.agent) ctx.creditMax = bal;
      const pr = findPromo(company, promoCode);
      if (pr.error) ctx.promoError = pr.error;
      if (pr.promo) ctx.promo = { code: pr.promo.code, type: pr.promo.type, value: pr.promo.value };
      return ctx;
    }

    // The better of the customer's own discount and the billed account's. An
    // account that saves credit instead gives no discount on the ride itself.
    // Business rides (a guest booking as a business traveller, or a ride billed
    // to a company account) also get the company's business discount.
    function discountFor(company, customer, accountId, biz) {
      const acc = findAccount(company, accountId);
      return Math.max(customer && customer.discountPct ? customer.discountPct : 0, acc && acc.discountPct && acc.reward !== 'credit' ? acc.discountPct : 0, biz || acc ? bizPctOf(company) : 0);
    }
    function bizPctOf(company) { return (company.pricing && company.pricing.bizPct) || 0; }

    // ---- Rider rewards and refer a friend (Dawit 2026-12-30) -----------------
    // Both are off until the company turns them on (Pricing > Rider rewards).
    // Rewards: every N completed personal rides give the rider $X credit.
    // Refer a friend: a new rider who joins with a friend's link gets $Y credit
    // for their first ride; the friend gets $Z credit once that ride is done.
    // Credit is the same balance as business ride credit and is spent the same way.
    const REWARDS_DEFAULT = { on: false, every: 10, amount: 25, since: null, referOn: false, referNew: 20, referFriend: 20, referSince: null };
    const rwCfg = (c) => ({ ...REWARDS_DEFAULT, ...((c && c.pricing && c.pricing.rewards) || {}) });
    // A rider's own invite code, made the first time it is needed.
    function refCodeOf(u) {
      if (!u.refCode) {
        let code;
        do { code = randomId(8).replace(/[^a-z0-9]/gi, '').slice(0, 6).toUpperCase(); } while (code.length < 6 || db.users.some((x) => x.refCode === code));
        u.refCode = code;
      }
      return u.refCode;
    }
    function referrerFor(c, code) {
      const k = String(code || '').trim().toUpperCase();
      if (!k || !rwCfg(c).referOn) return null;
      return db.users.find((x) => x.refCode === k && x.companyId === c.id && x.role === 'customer' && x.active !== false && !x.agent) || null;
    }
    function refLink(c, u) {
      const site = c.domain ? `https://${c.domain}/` : `${(opts.publicUrl || 'https://limorelay.com/').replace(/#.*$/, '').replace(/\/?$/, '/')}book/${c.slug}`;
      return `${site}?ref=${refCodeOf(u)}`;
    }
    // A new rider joined with a friend's code: welcome credit now, friend paid later.
    function applyReferral(c, u, code) {
      const r = referrerFor(c, code), cfg = rwCfg(c);
      if (!r || r.id === u.id || u.referredBy || u.agent) return false;
      u.referredBy = { userId: r.id, code: r.refCode, at: now().toISOString(), rewarded: null };
      if (cfg.referNew > 0) addCredit(u, cfg.referNew, { kind: 'referral', note: `Welcome credit from ${String(r.name || 'a friend').split(' ')[0]}'s invite` });
      return true;
    }
    function creditMail(c, u, amount, why) {
      if (!u.email) return;
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: '', at: now().toISOString(), recipient: u.email, channel: 'email', kind: 'reward', metered: true,
        subject: `You earned $${money(amount)} ride credit`,
        body: [`Hi ${String(u.name || '').split(' ')[0] || 'there'},`, '', `${why} You now have $${money(creditOf(u))} ride credit with ${c.name}.`, '', 'It comes off the price the next time you book. Sign in to see it under My trips.', '', `Sincerely, ${c.name} Team`].join('\n') });
    }

    // ---- Business ride credit ---------------------------------------------------
    // A company account can save its discount as credit instead: each completed
    // business ride adds that % of the ride (before gratuity and tax) to the
    // booker's credit, and the booker spends it on their own personal rides.
    const creditOf = (u) => (u && u.credit ? u.credit.balance : 0);
    function addCredit(u, amount, entry) {
      u.credit = u.credit || { balance: 0, log: [] };
      u.credit.balance = round2(u.credit.balance + amount);
      u.credit.log = [{ at: now().toISOString(), amount: round2(amount), ...entry }, ...u.credit.log].slice(0, 200);
    }
    const creditBase = (t) => round2(t.price.subtotal);
    // Runs before every save: earns credit on newly completed business rides,
    // gives back credit from a cancelled personal ride (or a price that fell).
    function syncCredits() {
      for (const t of db.trips) {
        if (t.accountId && t.status === 'completed' && !t.creditEarned && t.customerId) {
          const acc = db.accounts.find((a) => a.id === t.accountId);
          const done = t.history.filter((h) => h.status === 'completed').pop();
          if (!acc || acc.reward !== 'credit' || !(acc.discountPct > 0) || !done || (acc.rewardSince && done.at < acc.rewardSince)) continue;
          const u = findUser(t.customerId);
          if (!u || u.role !== 'customer') continue;
          const amount = round2(creditBase(t) * acc.discountPct / 100);
          if (amount <= 0) continue;
          t.creditEarned = { amount, userId: u.id, pct: acc.discountPct, at: now().toISOString() };
          addCredit(u, amount, { kind: 'earned', tripId: t.id, ref: t.ref, note: `${acc.discountPct}% of business ride ${t.ref} (${acc.name})` });
        }
        if (t.status === 'completed' && t.customerId && !t.rewardSeen) rideRewards(t);
        const cu = t.creditUsed;
        if (cu && !cu.refunded) {
          const u = findUser(cu.userId);
          if (!u) continue;
          if (t.status === 'cancelled') { cu.refunded = now().toISOString(); addCredit(u, cu.amount, { kind: 'refund', tripId: t.id, ref: t.ref, note: `Ride ${t.ref} cancelled` }); }
          else if (t.price.credit < cu.amount - 0.004) {
            const back = round2(cu.amount - t.price.credit);
            cu.amount = round2(t.price.credit); t.priceCtx.creditMax = cu.amount;
            addCredit(u, back, { kind: 'refund', tripId: t.id, ref: t.ref, note: `Price of ${t.ref} went down` });
          }
        }
      }
    }
    // A newly completed ride: counts toward rider rewards and pays a referral.
    function rideRewards(t) {
      t.rewardSeen = true;
      const c = findCompany(t.companyId), u = findUser(t.customerId);
      if (!c || !u || u.role !== 'customer' || u.agent) return;
      const cfg = rwCfg(c);
      const done = t.history.filter((h) => h.status === 'completed').pop();
      const at = done ? done.at : now().toISOString();
      const paid = round2(num(t.price && t.price.total, 0) + num(t.price && t.price.credit, 0)) > 0;
      // Rewards: personal rides only (not billed to an account, not business).
      if (cfg.on && paid && !t.accountId && !t.business && cfg.every > 0 && cfg.amount > 0 && (!cfg.since || at >= cfg.since)) {
        u.rewards = u.rewards || { rides: 0 };
        u.rewards.rides += 1;
        t.rewardRide = u.rewards.rides;
        if (u.rewards.rides % cfg.every === 0) {
          addCredit(u, cfg.amount, { kind: 'reward', tripId: t.id, ref: t.ref, note: `Reward for ${u.rewards.rides} rides` });
          creditMail(c, u, cfg.amount, `Thank you for riding with us. Your ${u.rewards.rides}th ride earned you a reward.`);
        }
      }
      // Refer a friend: the friend who invited this rider is paid on their first ride.
      const rb = u.referredBy;
      if (rb && !rb.rewarded && paid && cfg.referOn && (!cfg.referSince || rb.at >= cfg.referSince)) {
        const r = findUser(rb.userId);
        rb.rewarded = at;
        if (r && r.active !== false && cfg.referFriend > 0) {
          addCredit(r, cfg.referFriend, { kind: 'referral', tripId: t.id, note: `${String(u.name || 'Your friend').split(' ')[0]} took their first ride` });
          creditMail(c, r, cfg.referFriend, `${String(u.name || 'Your friend').split(' ')[0]} took their first ride with your invite.`);
        }
      }
    }
    // Passengers the company never charges (a contract client paid another way).
    function freeRide(company, name) {
      const n = String(name || '').trim().toLowerCase();
      return !!n && (company.freeNames || []).includes(n);
    }
    function newTrip(company, booking, customer, source, by, promoCode, quiet) {
      const ctx = priceCtx(company, booking, customer, promoCode);
      if (ctx.promoError) fail(ctx.promoError);
      delete ctx.promoError;
      company.nextRef = (company.nextRef || 1000) + 1;
      const t = {
        id: id('trip'), ref: `${company.refPrefix}-${company.nextRef}`, companyId: company.id,
        customerId: customer ? customer.id : null, ...booking,
        scheduledPickupAt: booking.pickupAt,
        // A travel agent's client is the passenger, not the agent.
        passengerName: booking.passengerName || (customer && !customer.agent && customer.name) || '',
        passengerPhone: booking.passengerPhone || (customer && !customer.agent && customer.phone) || '',
        passengerEmail: booking.passengerEmail || (customer && !customer.agent && customer.email) || '',
        waitMin: 0, tolls: 0, milesOverride: null, priceOverride: booking.priceOverride != null ? booking.priceOverride : freeRide(company, booking.passengerName) ? 0 : null, adjustment: null, priceCtx: ctx,
        status: 'confirmed', driverId: null, vehicleId: null, flightInfo: null, rating: null,
        // Free contract rides (SkyWest) are settled outside LimoRelay: shown as paid (Dawit 2026-11-08).
        payment: freeRide(company, booking.passengerName) && booking.priceOverride == null ? { status: 'paid', method: 'invoice', paidAt: now().toISOString() } : { status: 'unpaid', method: booking.accountId ? 'account' : booking.payCash ? 'cash' : cardsOn(company) ? 'card_on_file' : null, paidAt: null },
        source, createdAt: now().toISOString(), history: [],
      };
      if (t.payment.method === 'card_on_file') { t.cardToken = randomId(6); if (customer && customer.card) t.card = clone(customer.card); }
      t.price = priceFor(company, t, ctx);
      fitHours(t);
      if (t.price.credit > 0 && customer) {
        // The credit is taken now; repricing never takes more than this.
        ctx.creditMax = t.price.credit;
        t.creditUsed = { amount: t.price.credit, userId: customer.id, at: now().toISOString() };
        addCredit(customer, -t.price.credit, { kind: 'spent', tripId: t.id, ref: t.ref, note: `Used on ride ${t.ref}` });
      } else delete ctx.creditMax;
      if (ctx.promo) { const p = company.pricing.promos.find((x) => x.code === ctx.promo.code); if (p) p.uses = (p.uses || 0) + 1; }
      saveLock(company, customer, t);
      log(t, 'confirmed', by);
      db.trips.push(t);
      checkFlight(t, false);
      oppBooked(company, t);
      if (!quiet) notify(t, 'booked');
      return t;
    }

    // A return trip costs exactly what its first ride costs (Dawit 2026-11-06):
    // the same fare, surcharges, add-ons, discounts, gratuity and tax, whatever
    // the direction, time of day or pickup fees. Only the return's own extras
    // (wait time, tolls, an office adjustment) are added. A custom price on the
    // return, or another vehicle type, prices the return on its own.
    function sameAsFirst(r, priced) {
      const t = r.returnOf && db.trips.find((x) => x.id === r.returnOf);
      if (!t || !t.price || r.service === 'hourly' || t.vehicleType !== r.vehicleType) return priced;
      if (r.priceOverride != null && r.priceOverride !== '') return priced;
      // Extra charges waived on one ride of the pair only: that ride prices on its own.
      if (!!r.waiveExtras !== !!t.waiveExtras) return priced;
      const o = t.price, custom = t.priceOverride != null && t.priceOverride !== '';
      const base = custom ? round2(num(o.total, 0) + num(o.credit, 0)) : round2(num(o.subtotal, 0) + num(o.gratuity, 0) + num(o.tax, 0));
      const lines = custom ? [{ label: `Same price as ${t.ref}`, amount: base, kind: 'fare' }] : clone((o.lines || []).filter((l) => !['extra', 'adjustment', 'credit', 'override'].includes(l.kind)));
      const own = (priced.lines || []).filter((l) => l.kind === 'extra' || l.kind === 'adjustment');
      return {
        ...priced, lines: [...lines, ...own, { label: `Return trip: same price as ${t.ref}`, amount: null, kind: 'override' }],
        fare: custom ? base : o.fare, surcharges: custom ? 0 : o.surcharges, addons: custom ? 0 : o.addons, discounts: custom ? 0 : o.discounts,
        subtotal: custom ? base : o.subtotal, gratuity: custom ? 0 : o.gratuity, tax: custom ? 0 : o.tax, credit: 0,
        total: round2(Math.max(0, base + num(priced.extras, 0) + num(priced.adjustment, 0))), sameAs: t.ref,
      };
    }
    function priceFor(company, t, ctx) {
      // Look the client's price lock up again on every reprice, so an edited
      // route or vehicle uses the lock for the new ride, or none.
      if (ctx && company) {
        const lk = lockFor(company, t.customerId ? findUser(t.customerId) : null, t);
        if (lk && lk.ref !== t.ref) ctx.lock = lk; else delete ctx.lock;
      }
      return sameAsFirst(t, quote(company, t, ctx));
    }
    // Once the customer has paid, the price is locked (Dawit 2026-12-08): nothing
    // the system or a chauffeur does changes it. Only the office's own changes
    // (trip window, approved affiliate extras) or the customer's own ride change
    // pass office/customer and price the trip again.
    const priceLocked = (t) => !!(t.payment && (onFile(t) ? payState(t).fare : t.payment.status === 'paid'));
    // By the hour: a trip longer than the booked hours cover gets the hours its miles need.
    function fitHours(t) { if (t.service === 'hourly' && t.price && t.price.hours > t.hours) t.hours = t.price.hours; }
    function reprice(t, by) {
      if (!by && priceLocked(t)) return;
      t.price = priceFor(findCompany(t.companyId), t, t.priceCtx);
      fitHours(t);
      if (t.payment && onFile(t) && (t.payment.charges || []).length) settle(t);
      // The return follows its first ride.
      const r = t.returnId && db.trips.find((x) => x.id === t.returnId && x.returnOf === t.id);
      if (r && !['completed', 'cancelled'].includes(r.status) && !r.invoiceId) reprice(r);
    }

    // ---- Flight monitoring ---------------------------------------------------
    // When the flight itself is due: arrivals land at the pickup time; for
    // departures, the drive plus two hours at the airport.
    const flightSched = (t, kind) => kind === 'arrival' ? t.scheduledPickupAt : new Date(new Date(t.scheduledPickupAt).getTime() + ((t.price && t.price.minutes) || 40) * 60000 + 2 * 3600e3).toISOString();
    function flightKind(t) { return isAirport(t.pickup) ? 'arrival' : isAirport(t.dropoff) ? 'departure' : 'arrival'; }

    // Refreshes one trip's flight. For arrivals running late, moves the pickup
    // when the company has automatic adjustment on. Returns what changed.
    function checkFlight(t, allowNotify) {
      if (!t.flight || ['completed', 'cancelled', 'on_board'].includes(t.status)) return null;
      const c = findCompany(t.companyId);
      const kind = flightKind(t);
      const sched = flightSched(t, kind);
      const info = flightStatus(t.flight, sched, kind, now(), airportCode(kind === 'arrival' ? t.pickup : t.dropoff));
      if (!info) return null;
      const prev = t.flightInfo;
      t.flightInfo = info;
      const out = { trip: t, info, moved: false, cancelledNow: false };
      if (kind === 'arrival' && !info.cancelled) {
        const target = info.delayMin >= (c.flight.minDelay || 0) ? info.estimated : t.scheduledPickupAt;
        info.suggestedPickup = target;
        if (c.flight.autoAdjust && target !== t.pickupAt && ['confirmed', 'assigned', 'accepted', 'en_route'].includes(t.status)) {
          t.pickupAt = target; out.moved = true;
          log(t, 'pickup_moved', 'Flight monitor', `Flight ${info.label.toLowerCase()}${info.delayMin ? `, ${info.delayMin} min late` : ''}`);
          reprice(t);
          if (allowNotify && info.delayMin) notify(t, 'flight_moved', info);
        }
      }
      if (info.status === 'cancelled' && (!prev || prev.status !== 'cancelled')) {
        out.cancelledNow = true;
        log(t, 'flight_cancelled', 'Flight monitor');
        if (allowNotify) notify(t, 'flight_cancelled');
      }
      return out;
    }

    function monitorFlights(company, force) {
      const n = now();
      if (!force && company.flight.lastRun && n.getTime() - new Date(company.flight.lastRun).getTime() < 2 * 60000) return null;
      company.flight.lastRun = n.toISOString();
      const lo = n.getTime() - 6 * 3600e3, hi = n.getTime() + 48 * 3600e3;
      const results = [];
      for (const t of db.trips) {
        if (t.companyId !== company.id || !t.flight) continue;
        const at = new Date(t.scheduledPickupAt).getTime();
        if (at < lo || at > hi) continue;
        const r = checkFlight(t, true);
        if (r) results.push(r);
      }
      return results;
    }

    // ---- Alerts --------------------------------------------------------------
    // Customer tags: "VIP, wedding" -> ['VIP', 'Wedding']. Up to 10, no repeats.
    function cleanTags(v) {
      const list = Array.isArray(v) ? v : String(v == null ? '' : v).split(',');
      const out = [], seen = new Set();
      for (const x of list) {
        let t = str(x, 24).replace(/\s+/g, ' ');
        if (!t) continue;
        t = t.length <= 3 ? t.toUpperCase() : t[0].toUpperCase() + t.slice(1);
        if (seen.has(t.toLowerCase())) continue;
        seen.add(t.toLowerCase()); out.push(t);
        if (out.length >= 10) break;
      }
      return out;
    }
    // Customers who rode before but have no ride in the last 90 days and none booked.
    function lapsedIds(c) {
      const cut = now().getTime() - 90 * 86400e3, last = {};
      for (const t of db.trips) {
        if (t.companyId !== c.id || !t.customerId || t.status === 'cancelled') continue;
        const ms = new Date(t.pickupAt).getTime();
        if (!(t.customerId in last) || ms > last[t.customerId]) last[t.customerId] = ms;
      }
      return new Set(Object.keys(last).filter((k) => last[k] < cut));
    }
    function companyAlerts(company) {
      const n = now();
      const out = [];
      const docs = (label, dateStr, who) => {
        if (!dateOk(dateStr)) return;
        const d = daysUntil(dateStr, n);
        if (d < 0) out.push({ level: 'bad', area: 'fleet', text: `${who}: ${label} expired ${-d} day${d === -1 ? '' : 's'} ago` });
        else if (d <= 30) out.push({ level: 'warn', area: 'fleet', text: `${who}: ${label} expires in ${d} day${d === 1 ? '' : 's'}` });
      };
      for (const v of db.vehicles) {
        if (v.companyId !== company.id || v.status === 'retired') continue;
        docs('registration', v.registrationExp, v.name); docs('insurance', v.insuranceExp, v.name); docs('inspection', v.inspectionExp, v.name);
        if (v.status === 'maintenance') out.push({ level: 'info', area: 'fleet', text: `${v.name} is in the shop` });
      }
      for (const u of db.users) {
        if (u.companyId !== company.id || u.role !== 'driver' || u.active === false) continue;
        const who = u.name;
        for (const [label, d] of [["driver's license", u.licenseExp], ['chauffeur permit', u.permitExp]]) {
          if (!dateOk(d)) continue;
          const left = daysUntil(d, n);
          if (left < 0) out.push({ level: 'bad', area: 'drivers', text: `${who}: ${label} expired` });
          else if (left <= 30) out.push({ level: 'warn', area: 'drivers', text: `${who}: ${label} expires in ${left} day${left === 1 ? '' : 's'}` });
        }
      }
      // Outside affiliates: trips they sent us, extras to approve, changes not seen.
      for (const t of db.trips) if (t.companyId === company.id && t.affIn && t.affIn.pending && t.status !== 'cancelled' && !t.officeDeleted) out.push({ level: 'warn', area: 'network', text: `${t.ref}: trip from ${t.affIn.name}. Accept or decline it`, tripId: t.id });
      for (const o of db.affOffers || []) {
        if (o.companyId !== company.id) continue;
        if (o.extras && !o.extras.approved && !o.extras.declined) out.push({ level: 'warn', area: 'network', text: `${o.ref}: ${o.toName} sent extras of $${money(o.extras.amount)}. Approve them`, tripId: o.tripId });
        if (o.status === 'accepted' && o.changeAt && !o.gotItAt) out.push({ level: 'warn', area: 'network', text: `${o.ref}: ${o.toName} has not pressed Got it on your change`, tripId: o.tripId });
      }
      for (const t of db.trips) {
        if (t.companyId !== company.id || !t.flightInfo || ['completed', 'cancelled'].includes(t.status)) continue;
        const f = t.flightInfo;
        if (f.status === 'cancelled') out.push({ level: 'bad', area: 'flights', text: `${t.ref}: flight ${f.flight} cancelled`, tripId: t.id });
        else if (f.delayMin >= 15 && f.kind === 'arrival' && f.status !== 'landed') out.push({ level: 'warn', area: 'flights', text: `${t.ref}: ${f.flight} ${f.delayMin} min late${t.pickupAt === f.estimated ? ', pickup moved' : ''}`, tripId: t.id });
      }
      const cfg = dcfg(company), nowMs = n.getTime();
      for (const t of db.trips) {
        if (t.companyId !== company.id || t.farmout || !busyStatus(t.status)) continue;
        const pickMs = new Date(t.pickupAt).getTime();
        const at = fmtLocal(t.pickupAt, company);
        const d = t.driverId && findUser(t.driverId);
        if (t.status === 'confirmed' && t.needsDriver && t.needsDriver.urgent && pickMs > nowMs - 3600e3) out.push({ level: 'bad', area: 'dispatch', text: `${t.needsDriver.why} for ${t.ref}, pickup ${fmtLocal(t.pickupAt, t.tz ? { timezone: t.tz } : company, true)} local time. Open the trip to send it to a company.`, tripId: t.id });
        else if (t.status === 'confirmed' && t.needsDriver && pickMs > nowMs - 3600e3) out.push({ level: 'bad', area: 'dispatch', text: `${t.ref} at ${at} needs a driver: ${t.needsDriver.why.charAt(0).toLowerCase() + t.needsDriver.why.slice(1).replace(/\.$/, '')}`, tripId: t.id });
        else if (t.status === 'assigned' && t.offer && d) {
          const left = Math.max(0, Math.ceil((new Date(t.offer.expiresAt).getTime() - nowMs) / 60e3));
          out.push({ level: 'info', area: 'dispatch', text: `${t.ref}: waiting for ${d.name} to accept (${left} min left)`, tripId: t.id });
        }
        if (t.noShowAsk && t.status === 'arrived') out.push({ level: 'bad', area: 'dispatch', text: `${t.ref}: ${t.noShowAsk.by} reports a no-show after ${t.noShowAsk.waitedMin} min. Open the trip to confirm or say keep waiting.`, tripId: t.id });
        if (cfg.lateStartMin && d && ['assigned', 'accepted'].includes(t.status) && nowMs >= pickMs - cfg.lateStartMin * 60e3 && nowMs < pickMs + 3600e3) {
          out.push({ level: 'bad', area: 'dispatch', text: `${t.ref}: ${d.name} hasn't set off yet. Pickup ${nowMs >= pickMs ? 'was' : 'is'} at ${at}.`, tripId: t.id });
        }
      }
      const today = localParts(n.toISOString(), company.timezone).date;
      const due = db.users.filter((u) => u.companyId === company.id && u.role === 'customer' && u.followUpOn && u.followUpOn <= today);
      if (due.length) out.push({ level: 'warn', area: 'customers', text: due.length === 1 ? `Follow up with ${due[0].name} today${due[0].followUpNote ? ': ' + due[0].followUpNote : ''}.` : `${due.length} customers to follow up with today. Open Customers.` });
      const fresh = (db.opps || []).filter((o) => o.companyId === company.id && o.source === 'Unfinished booking' && o.stage === 'new' && !o.hidden
        && n.getTime() - new Date(o.updatedAt || o.createdAt).getTime() > 20 * 60e3 && n.getTime() - new Date(o.createdAt).getTime() < 2 * 86400e3);
      if (fresh.length) out.push({ level: 'warn', area: 'leads', text: fresh.length === 1 ? `${fresh[0].name} started a booking online but did not finish. Call them: open Leads.` : `${fresh.length} people started a booking online but did not finish. Open Leads to call them.` });
      const unread = unreadTexts(company);
      if (unread) out.push({ level: 'warn', area: 'inbox', text: `${unread} unread text${unread === 1 ? '' : 's'} from passengers or drivers. Open Inbox to answer.` });
      for (const inv of db.clientInvoices) {
        if (inv.companyId !== company.id || inv.status !== 'open') continue;
        const late = Math.floor((nowMs - new Date(inv.dueAt).getTime()) / 86400e3);
        const acc = db.accounts.find((x) => x.id === inv.accountId);
        if (late > 0) out.push({ level: 'warn', area: 'billing', text: `Invoice ${inv.number} for ${acc ? acc.name : (inv.billTo && inv.billTo.name) || 'an account'} is ${late} day${late === 1 ? '' : 's'} overdue ($${money(inv.total)})` });
      }
      const monthStart = localParts(n.toISOString(), company.timezone).date.slice(0, 8) + '01';
      for (const acc of db.accounts) {
        if (acc.companyId !== company.id) continue;
        const old = db.trips.filter((t) => t.accountId === acc.id && t.status === 'completed' && !t.invoiceId && localParts(t.pickupAt, company.timezone).date < monthStart);
        if (old.length) out.push({ level: 'warn', area: 'billing', text: `${acc.name} has ${old.length} trip${old.length === 1 ? '' : 's'} from before this month not invoiced yet` });
      }
      const waiting = db.quotes.filter((q) => q.companyId === company.id && q.status === 'new');
      if (waiting.length) out.push({ level: 'warn', area: 'quotes', text: `${waiting.length} quote request${waiting.length === 1 ? '' : 's'} waiting for a price` });
      const offers = (db.farmouts || []).filter((f) => f.toCompanyId === company.id && f.status === 'offered');
      if (offers.length) out.push({ level: 'warn', area: 'network', text: `${offers.length} trip offer${offers.length === 1 ? '' : 's'} from partner companies waiting for your answer` });
      for (const f of (db.farmouts || [])) {
        if (f.fromCompanyId !== company.id || f.status !== 'returned' || f.seenReturn) continue;
        out.push({ level: 'bad', area: 'network', text: `${f.ref}: ${f.toName} handed the trip back. Assign it or send it to another partner.`, tripId: f.tripId });
      }
      const order = { bad: 0, warn: 1, info: 2 };
      return out.sort((a, b) => order[a.level] - order[b.level]);
    }

    // ---- Assignment checks ---------------------------------------------------
    function assignWarnings(t) {
      const w = [];
      const c = findCompany(t.companyId);
      const d = t.driverId && findUser(t.driverId);
      const v = t.vehicleId && findVehicle(t.vehicleId);
      const win = tripWindow(t);
      const lp = localParts(t.pickupAt, c.timezone);
      const n = now();
      if (d) {
        if (!d.available && new Date(t.pickupAt).getTime() - n.getTime() < 12 * 3600e3) w.push(`${d.name} is marked off duty.`);
        if (dateOk(d.licenseExp) && d.licenseExp < lp.date) w.push(`${d.name}'s driver's license will have expired.`);
        if (dateOk(d.permitExp) && d.permitExp < lp.date) w.push(`${d.name}'s chauffeur permit will have expired.`);
        const clash = db.trips.find((x) => x.id !== t.id && x.driverId === d.id && !['cancelled', 'completed'].includes(x.status) && overlaps(win, tripWindow(x)));
        if (clash) w.push(`${d.name} already has ${clash.ref} at ${fmtLocal(clash.pickupAt, c)}.`);
      }
      if (v) {
        if (v.status !== 'active') w.push(`${v.name} is ${VEHICLE_STATUS[v.status].toLowerCase()}.`);
        if (v.capacity < t.passengers) w.push(`${v.name} seats ${v.capacity}, but the trip has ${t.passengers} passengers.`);
        if (v.type !== t.vehicleType) w.push(`Customer booked a ${t.vehicleType}; ${v.name} is a ${v.type}.`);
        for (const [label, dt] of [['registration', v.registrationExp], ['insurance', v.insuranceExp], ['inspection', v.inspectionExp]]) {
          if (dateOk(dt) && dt < lp.date) w.push(`${v.name}'s ${label} will have expired.`);
        }
        const clash = db.trips.find((x) => x.id !== t.id && x.vehicleId === v.id && !['cancelled', 'completed'].includes(x.status) && overlaps(win, tripWindow(x)));
        if (clash) w.push(`${v.name} is already on ${clash.ref} at ${fmtLocal(clash.pickupAt, c)}.`);
      }
      return w;
    }

    // ---- Smart dispatch ------------------------------------------------------
    // Auto-assign picks the closest free driver with a suitable car. The driver
    // has acceptMin minutes to accept; otherwise the trip moves to the next
    // driver (or back to the office). Reminders go out the evening before and
    // shortly before pickup, and the office is alerted when a driver hasn't
    // set off in time. sweepDispatch() runs these timers.
    const dcfg = (c) => ({ ...DEFAULT_DISPATCH, ...(c.dispatch || {}) });
    const acfg = (c) => ({ ...DEFAULT_AUTOFARM, ...((c.network && c.network.auto) || {}) });
    const busyStatus = (s) => !['cancelled', 'completed'].includes(s);
    // Where the driver will be when this trip starts: the drop-off of their
    // previous trip that day, the car's live position if pickup is soon, or home base.
    function driverPointFor(d, t) {
      const c = findCompany(t.companyId);
      const start = new Date(t.pickupAt).getTime();
      const day = localParts(t.pickupAt, c.timezone).date;
      const prev = db.trips
        .filter((x) => x.id !== t.id && x.driverId === d.id && x.status !== 'cancelled' && tripWindow(x)[1] <= start + 15 * 60000 && localParts(x.pickupAt, c.timezone).date === day)
        .sort((x, y) => y.pickupAt.localeCompare(x.pickupAt))[0];
      if (prev) return { point: addressPoint(c, prev.dropoff || prev.pickup), from: `after ${prev.ref}` };
      const live = db.trips.map((x) => x.driverId === d.id && liveOf(x)).find(Boolean);
      if (live && start - now().getTime() < 2 * 3600e3) return { point: live.pos, from: 'live position' };
      if (d.base) return { point: addressPoint(c, d.base), from: 'home base' };
      const h = fnv(d.id + '|' + d.name);
      return { point: offset(REGION_CENTER[regionOf(c)], 2 + (h % 90) / 10, ((h >>> 9) % 360) * Math.PI / 180), from: 'home base' };
    }
    function vehicleFor(d, t) {
      const win = tripWindow(t);
      const free = (v) => v && v.status === 'active' && v.capacity >= t.passengers && !db.trips.some((x) => x.id !== t.id && x.vehicleId === v.id && busyStatus(x.status) && overlaps(win, tripWindow(x)));
      const own = findVehicle(d.vehicleId);
      if (own && own.type === t.vehicleType && free(own)) return own;
      return db.vehicles.find((v) => v.companyId === t.companyId && v.type === t.vehicleType && free(v)) || null;
    }
    // Every active driver ranked for this trip. ok = no warnings and a free car.
    function rankDrivers(t) {
      const c = findCompany(t.companyId);
      const skip = new Set(t.passedBy || []);
      const pick = addressPoint(c, t.pickup);
      const keep = { driverId: t.driverId, vehicleId: t.vehicleId };
      const out = [];
      for (const d of db.users) {
        if (d.companyId !== c.id || d.role !== 'driver' || d.active === false) continue;
        const v = vehicleFor(d, t);
        t.driverId = d.id; t.vehicleId = v ? v.id : null;
        const warnings = assignWarnings(t);
        if (!v) warnings.push(`No free ${t.vehicleType} for ${d.name}.`);
        if (skip.has(d.id)) warnings.push(`${d.name} already passed on this trip.`);
        const where = driverPointFor(d, t);
        const miles = Math.round(milesBetween(where.point, pick) * 10) / 10;
        out.push({ driverId: d.id, name: d.name, vehicleId: v ? v.id : null, vehicle: v ? v.name : null, miles, minutes: Math.max(3, Math.round(miles * 2.4 + 2)), from: where.from, warnings, ok: !warnings.length });
      }
      Object.assign(t, keep);
      return out.sort((a, b) => (b.ok - a.ok) || a.miles - b.miles);
    }
    // Sends the trip to a driver and starts the accept timer.
    function offerTo(t, d, vehicleId, by) {
      const cfg = dcfg(findCompany(t.companyId));
      t.driverId = d.id; t.vehicleId = vehicleId; t.status = 'assigned';
      const left = new Date(t.pickupAt).getTime() - now().getTime();
      // Never let the timer run past the point where the driver needs to set off.
      const mins = Math.max(2, Math.min(cfg.acceptMin, Math.floor((left - 30 * 60e3) / 60e3)));
      t.offer = { driverId: d.id, sentAt: now().toISOString(), expiresAt: new Date(now().getTime() + mins * 60e3).toISOString() };
      t.reminders = {};
      log(t, 'assigned', by);
      notify(t, 'assigned', { minutes: mins });
    }
    // Picks the best driver; returns null when nobody fits.
    function autoAssign(t, by) {
      const best = rankDrivers(t).find((r) => r.ok);
      if (!best) return null;
      offerTo(t, findUser(best.driverId), best.vehicleId, by);
      return best;
    }
    // After a decline or a timeout: next driver, or back to the office.
    function passOn(t, d, why) {
      t.passedBy = [...new Set([...(t.passedBy || []), d.id])];
      t.driverId = null; t.vehicleId = null; t.status = 'confirmed'; t.offer = null;
      const c = findCompany(t.companyId);
      if (dcfg(c).onNoAnswer === 'next' && !t.farmout && autoAssign(t, 'Auto-dispatch')) return;
      t.needsDriver = { at: now().toISOString(), why };
    }
    // Driver hasn't tapped "On the way": the office gets an email and a dashboard
    // notification at each alert time (default 60 and 30 minutes before pickup).
    // Only the latest due alert goes out, and only for trips assigned before it was due.
    function lateAlert(company, cfg, t, d, nowMs, pickMs) {
      if (nowMs >= pickMs) return false;
      t.lateAlerts = t.lateAlerts || {};
      const due = [cfg.lateAlert1, cfg.lateAlert2].filter((m) => m > 0 && nowMs >= pickMs - m * 60e3 && !t.lateAlerts[m]).sort((a, b) => a - b);
      if (!due.length) return false;
      const stamp = now().toISOString();
      const assignedAt = (t.history.filter((h) => h.status === 'assigned' || h.status === 'accepted')[0] || {}).at || t.createdAt;
      const send = due[0];
      for (const m of due) t.lateAlerts[m] = stamp;
      if (new Date(assignedAt).getTime() > pickMs - send * 60e3) return true;
      const office = officeEmail(company);
      const left = Math.max(1, Math.round((pickMs - nowMs) / 60e3));
      t.lateAlerts.last = { min: send, at: stamp };
      log(t, 'late_alert', 'System', `${d.name} hasn't tapped On the way, ${left} min before pickup`);
      if (office) db.messages.unshift({ id: id('msg'), companyId: company.id, tripId: t.id, ref: t.ref, at: stamp, recipient: office, channel: 'email', kind: 'late_driver',
        body: [`${d.name} hasn't tapped "On the way" for ${t.ref}. Pickup is in ${left} minutes.`, '',
          `Pickup Date and Time: ${fmtLocal(t.pickupAt, company, true)}`, `Pickup Address: ${t.pickup}`, `Passenger: ${t.passengerName || '-'} ${t.passengerPhone ? `(${t.passengerPhone})` : ''}`.trim(),
          `Driver: ${d.name}${d.phone ? ` (${d.phone})` : ''}`, `Vehicle: ${t.vehicleType}`, '', 'Call the driver, or open the dispatch board to reassign the ride.'].join('\n') });
      return true;
    }
    // Wake-up call: the driver's phone rings wakeMin before an early pickup
    // (before wakeBeforeHour, 24 = every ride) and they press 1, or tap
    // "I'm awake" in the app. No answer: one more call after wakeRetryMin,
    // then the office gets an email and a notification.
    function wakeStep(company, cfg, t, d, nowMs, pickMs) {
      if (!cfg.wakeCall || !d.phone) return false;
      if (t.wake && t.wake.driverId !== d.id) t.wake = null;
      if (t.wake && (t.wake.ok || t.wake.alerted)) return false;
      const stamp = now().toISOString();
      const call = () => {
        const first = String(d.name || '').split(' ')[0];
        t.wake.calls.push(stamp);
        db.messages.unshift({ id: id('msg'), companyId: company.id, tripId: t.id, ref: t.ref, at: stamp, recipient: d.phone, channel: 'call', kind: 'wake', wakeKey: t.wake.key,
          body: `Good morning ${first}. This is your wake-up call from ${company.name}. You have a pickup at ${fmtLocal(t.pickupAt, company, false)}, from ${t.pickup}. Press 1 to confirm you are awake.` });
        log(t, 'wake_call', 'System', `Wake-up call ${t.wake.calls.length} to ${d.name}`);
        return true;
      };
      if (!t.wake) {
        if (cfg.wakeBeforeHour < 24 && localParts(t.pickupAt, company.timezone).hour >= cfg.wakeBeforeHour) return false;
        if (nowMs < pickMs - cfg.wakeMin * 60e3 || nowMs > pickMs - 15 * 60e3) return false;
        t.wake = { key: randomId(8), driverId: d.id, calls: [] };
        return call();
      }
      const last = new Date(t.wake.calls[t.wake.calls.length - 1]).getTime();
      if (nowMs < last + cfg.wakeRetryMin * 60e3) return false;
      if (t.wake.calls.length < 2 && nowMs < pickMs) return call();
      t.wake.alerted = stamp;
      log(t, 'wake_alert', 'System', `${d.name} didn't answer the wake-up call`);
      const office = officeEmail(company);
      if (office) db.messages.unshift({ id: id('msg'), companyId: company.id, tripId: t.id, ref: t.ref, at: stamp, recipient: office, channel: 'email', kind: 'wake_alert',
        body: [`${d.name} didn't answer the wake-up call for ${t.ref} (called ${t.wake.calls.length} times).`, '',
          `Pickup Date and Time: ${fmtLocal(t.pickupAt, company, true)}`, `Pickup Address: ${t.pickup}`, `Driver: ${d.name} (${d.phone})`, `Vehicle: ${t.vehicleType}`, '', 'Call the driver, or open the dispatch board to reassign the ride.'].join('\n') });
      return true;
    }
    function wakeConfirm(t, by) {
      if (!t.wake || t.wake.ok) return false;
      t.wake.ok = { at: now().toISOString(), by };
      log(t, 'wake_ok', by === 'Phone' ? 'Driver' : by, by === 'Phone' ? 'Pressed 1 on the wake-up call' : "Tapped I'm awake");
      return true;
    }
    function sweepDispatch(company, force) {
      const n = now();
      if (!force && company.dispatchRun && n.getTime() - new Date(company.dispatchRun).getTime() < 30000) return false;
      company.dispatchRun = n.toISOString();
      const cfg = dcfg(company);
      const nowMs = n.getTime();
      let changed = false;
      const cm = cmsg(company);
      // Extra reminder for a named passenger (a contract client): one text to
      // the client's own contact before each pickup.
      for (const w of company.watchReminders || []) {
        if (!w.name || !w.phone) continue;
        for (const t of db.trips) {
          if (t.companyId !== company.id || !busyStatus(t.status) || t.watchReminded) continue;
          if (String(t.passengerName || '').trim().toLowerCase() !== w.name) continue;
          const left = new Date(t.pickupAt).getTime() - nowMs;
          if (left > (w.minutes || 60) * 60e3 || left <= 0) continue;
          const d = t.driverId && findUser(t.driverId), v = t.vehicleId && findVehicle(t.vehicleId);
          const short = (x) => String(x || '').split(',')[0];
          sendTo(t, w.phone, `${company.name} reminder: ${t.passengerName} pickup ${t.ref} at ${fmtLocal(t.pickupAt, company)}. ${short(t.pickup)} to ${short(t.dropoff)}${t.flight ? `, flight ${t.flight}` : ''}. ${d ? `Driver ${d.name}${d.phone ? ' ' + d.phone : ''}` : 'Driver being assigned'}${v ? `, ${[v.color, v.name].filter(Boolean).join(' ') || t.vehicleType}${v.plate ? ' plate ' + v.plate : ''}` : ''}.`);
          t.watchReminded = now().toISOString(); log(t, 'reminder', 'System', `1-hour reminder texted to ${w.phone}`);
          changed = true;
        }
      }
      for (const t of db.trips) {
        if (t.companyId !== company.id || t.farmIn) continue;
        if (payStep(t)) changed = true;
        // "Final approach": one text when the car is about 10 minutes out.
        // Skipped when the driver set off that close already.
        if (t.status === 'en_route' && cm.approach && t.approach !== 'sent' && t.approach !== 'skip') {
          // Wait for the driver's phone GPS: the first fix lands a few seconds
          // after "On the way". Only a phone without GPS falls back to the guess.
          let l = liveOf(t);
          const tr = t.tracking;
          if (l && l.source !== 'gps' && tr && (tr.gps || nowMs - new Date(tr.startedAt).getTime() < 2 * 60e3)) l = null;
          if (l && t.approach == null) { t.approach = l.etaMin <= 12 ? 'skip' : 'wait'; changed = true; }
          else if (l && l.etaMin <= 10) { t.approach = 'sent'; notify(t, 'approach'); changed = true; }
        }
        if (t.status === 'completed' && t.reviewDueAt && !t.reviewSentAt && new Date(t.reviewDueAt).getTime() <= nowMs) {
          if (cm.review && !t.rating) for (const m of reviewMsgs(t)) toClient(t, m.channel === 'sms' ? m.body : '', m.channel === 'email' ? m.body : '', 'review');
          t.reviewSentAt = n.toISOString(); changed = true;
        }
        if (!cm.remind24 || t.clientReminded || !busyStatus(t.status)) continue;
        const pickMs = new Date(t.pickupAt).getTime();
        // Only for trips booked more than a day ahead, and not once the pickup is close.
        if (pickMs - nowMs > 24 * 3600e3 || pickMs - nowMs < 2 * 3600e3 || new Date(t.createdAt).getTime() > pickMs - 24 * 3600e3) continue;
        toClient(t, msgText(t, 'reminder_sms'), msgText(t, 'reminder_email'), 'reminder24');
        t.clientReminded = n.toISOString(); changed = true;
      }
      for (const t of db.trips) {
        if (t.companyId !== company.id || !busyStatus(t.status) || t.farmout) continue;
        const pickMs = new Date(t.pickupAt).getTime();
        if (t.status === 'assigned' && t.offer && new Date(t.offer.expiresAt).getTime() <= nowMs) {
          const d = findUser(t.driverId);
          log(t, 'no_answer', 'Auto-dispatch', d ? `${d.name} didn't accept in time` : '');
          passOn(t, d || { id: t.driverId }, `${d ? d.name : 'The driver'} didn't accept in time`);
          changed = true;
          continue;
        }
        if (t.affIn && t.affIn.pending) continue; // waits for the office to accept it
        if (t.outOfTown && t.status === 'confirmed') {
          if (!t.needsDriver) { t.needsDriver = { at: n.toISOString(), why: `Out of town in ${t.outOfTown.city}: arrange a local company`, outOfTown: true }; changed = true; }
          continue;
        }
        if (cfg.autoAssign && t.status === 'confirmed' && !t.needsDriver && !(t.netPost && ['open', 'closed'].includes(t.netPost.status)) && pickMs > nowMs && pickMs - nowMs < cfg.horizonHours * 3600e3) {
          if (!autoAssign(t, 'Auto-dispatch')) t.needsDriver = { at: n.toISOString(), why: 'No free driver with a suitable car' };
          changed = true;
          continue;
        }
        if (!t.driverId || !['assigned', 'accepted'].includes(t.status)) continue;
        const d = findUser(t.driverId);
        if (!d) continue;
        if (lateAlert(company, cfg, t, d, nowMs, pickMs)) changed = true;
        if (wakeStep(company, cfg, t, d, nowMs, pickMs)) changed = true;
        t.reminders = t.reminders || {};
        const to = d.phone || d.email;
        const lp = localParts(t.pickupAt, company.timezone);
        const when = fmtLocal(t.pickupAt, company, true);
        if (cfg.remindEvening && !t.reminders.evening && pickMs - nowMs > 3 * 3600e3) {
          const today = localParts(n.toISOString(), company.timezone);
          const tomorrow = localParts(new Date(nowMs + 86400e3).toISOString(), company.timezone).date;
          if (lp.date === tomorrow && today.hour >= cfg.eveningHour) {
            t.reminders.evening = n.toISOString(); changed = true;
            sendTo(t, to, `Reminder: tomorrow ${when}, ${t.ref}, pickup ${t.pickup}${t.flight ? `, flight ${t.flight}` : ''}.${t.status === 'assigned' ? ' Please accept it in the driver app.' : ''}`);
          }
        }
        if (cfg.remindBeforeMin && !t.reminders.before && pickMs - nowMs <= cfg.remindBeforeMin * 60e3 && pickMs > nowMs) {
          t.reminders.before = n.toISOString(); changed = true;
          sendTo(t, to, `Coming up: ${t.ref} at ${fmtLocal(t.pickupAt, company)}, pickup ${t.pickup}. Tap "On the way" when you set off.`);
        }
      }
      if (sweepAutoFarm(company)) changed = true;
      if (sweepAffiliates(company)) changed = true;
      return changed;
    }
    function sendTo(t, recipient, body) {
      db.messages.unshift({ id: id('msg'), companyId: t.companyId, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient, channel: 'sms', body, kind: 'reminder' });
      if (db.messages.length > 600) db.messages.length = 600;
    }

    // ---- Driver performance and pay -----------------------------------------
    function tripHours(t) { return t.service === 'hourly' ? Math.max(t.hours, findCompany(t.companyId).rates.minHours) : round2(((t.price.minutes || 30) + 30) / 60); }
    function driverPay(u, trips) {
      const fares = round2(trips.reduce((s, t) => s + t.price.subtotal, 0));
      const tips = round2(trips.reduce((s, t) => s + t.price.gratuity, 0));
      const reimb = round2(trips.reduce((s, t) => s + (t.tolls || 0), 0));
      const hours = round2(trips.reduce((s, t) => s + tripHours(t), 0));
      const rate = num(u.payRate, 0);
      const base = u.payType === 'hourly' ? hours * rate : u.payType === 'perTrip' ? trips.length * rate : fares * rate / 100;
      return { trips: trips.length, fares, tips, reimbursed: reimb, hours, base: round2(base), total: round2(base + tips + reimb) };
    }
    function driverStats(u, days) {
      const since = now().getTime() - (days || 30) * 86400000;
      const mine = db.trips.filter((t) => t.driverId === u.id || t.history.some((h) => h.by === u.name && h.status === 'declined'));
      let accepted = 0, declined = 0, onTime = 0, arrivals = 0;
      for (const t of db.trips) {
        for (const h of t.history) {
          if (h.by !== u.name || t.companyId !== u.companyId) continue;
          if (h.status === 'accepted') accepted++;
          if (h.status === 'declined') declined++;
          if (h.status === 'arrived' && t.driverId === u.id) { arrivals++; if (new Date(h.at).getTime() <= new Date(t.pickupAt).getTime() + 5 * 60000) onTime++; }
        }
      }
      const done = mine.filter((t) => t.driverId === u.id && t.status === 'completed' && new Date(t.pickupAt).getTime() >= since);
      const rated = db.trips.filter((t) => t.driverId === u.id && t.rating);
      return {
        completed30: done.length,
        revenue30: round2(done.reduce((s, t) => s + t.price.total, 0)),
        acceptance: accepted + declined ? Math.round(accepted / (accepted + declined) * 100) : null,
        onTime: arrivals ? Math.round(onTime / arrivals * 100) : null,
        rating: rated.length ? round2(rated.reduce((s, t) => s + t.rating.stars, 0) / rated.length) : null,
        ratings: rated.length,
        reviews: rated.filter((t) => t.rating.comment).slice(-5).reverse().map((t) => ({ ref: t.ref, stars: t.rating.stars, comment: t.rating.comment, at: t.rating.at })),
      };
    }

    // ---- Seasonal email marketing (Dawit 2026-11-17) -------------------------
    // Email only. The owner reviews each campaign and presses Send; nothing goes
    // out by itself. Every email ends with the company's address and an unsubscribe link.
    const SEASONS = [
      { key: 'newyear', name: "New Year's Eve", month: 12, day: 31, lead: 14, subject: "Your New Year's Eve ride, sorted", body: "Hi {first},\n\nNew Year's Eve is the busiest night of the year for rides. Book your chauffeur now and enjoy the night without thinking about parking or the drive home.\n\nYou see the price before you book, and your chauffeur waits for you when the night ends.\n\nHappy New Year from all of us at {company}." },
      { key: 'valentine', name: "Valentine's Day", month: 2, day: 14, lead: 10, subject: "Make Valentine's Day easy", body: "Hi {first},\n\nPlanning a Valentine's dinner? Let us do the driving. A chauffeur picks you up at the door, takes you to dinner and brings you home.\n\nEvenings fill up fast around February 14, so book early.\n\n{company}" },
      { key: 'springbreak', name: 'Spring break travel', month: 3, day: 15, lead: 21, subject: 'Spring break airport rides', body: "Hi {first},\n\nFlying for spring break? Book your airport ride now. We track your flight, so your chauffeur is there when you land, even if the plane is late.\n\nWe have room for the whole family and all the bags.\n\n{company}" },
      { key: 'prom', name: 'Prom and graduation', month: 5, day: 15, lead: 30, subject: 'Prom and graduation rides', body: "Hi {first},\n\nProm and graduation season is close. A professional chauffeur gets the group there safely and brings everyone home.\n\nThe best dates go first. Ask us for a quote today.\n\n{company}" },
      { key: 'wedding', name: 'Wedding season', month: 6, day: 1, lead: 45, subject: 'Wedding transportation, handled', body: "Hi {first},\n\nPlanning a wedding, or going to one? We move the couple, the family and the guests on time, with one plan for the whole day.\n\nSend us your date and we will prepare a quote.\n\n{company}" },
      { key: 'summer', name: 'Summer travel', month: 6, day: 20, lead: 21, subject: 'Summer trips start with an easy ride', body: "Hi {first},\n\nSummer is here. Airport runs, day trips and nights out are easier with a chauffeur.\n\nBook online in a minute. You see the price first.\n\n{company}" },
      { key: 'fall', name: 'Fall business travel', month: 9, day: 8, lead: 14, subject: 'Back to business travel', body: "Hi {first},\n\nBusiness travel picks up again in the fall. Book your airport and meeting rides ahead, and get a receipt for every trip.\n\nTravel often? Ask us about a company account with one invoice a month.\n\n{company}" },
      { key: 'thanksgiving', name: 'Thanksgiving travel', month: 11, day: 0, lead: 14, subject: 'Thanksgiving travel: book your airport ride', body: "Hi {first},\n\nThanksgiving week is the busiest time of the year at the airport. Book your ride now and skip the stress.\n\nWe track your flight, and you see the price before you book.\n\nHappy Thanksgiving from {company}." },
      { key: 'holiday', name: 'Holiday parties and Christmas', month: 12, day: 20, lead: 21, subject: 'Holiday rides for parties and family visits', body: "Hi {first},\n\nHoliday parties, family visits and airport runs: we drive, you enjoy the season.\n\nDecember evenings fill up early, so book your dates now.\n\nHappy holidays from {company}." },
    ];
    // The date of a season's event in a year (Thanksgiving: the fourth Thursday of November).
    function seasonDate(sn, year) {
      if (sn.key === 'thanksgiving') { const d = new Date(Date.UTC(year, 10, 1)); const off = (4 - d.getUTCDay() + 7) % 7; return new Date(Date.UTC(year, 10, 1 + off + 21)); }
      return new Date(Date.UTC(year, sn.month - 1, sn.day));
    }
    function seasonNext(sn) {
      const today = now().getTime() - 86400e3;
      let ev = seasonDate(sn, now().getUTCFullYear());
      if (ev.getTime() < today) ev = seasonDate(sn, now().getUTCFullYear() + 1);
      return { eventDate: ev.toISOString().slice(0, 10), sendOn: new Date(ev.getTime() - sn.lead * 86400e3).toISOString().slice(0, 10) };
    }
    // The mobile a customer agreed to get texts on (the SMS box on a booking), unless they texted STOP.
    function smsTo(c, u, consent) {
      const t = (consent || smsConsent(c)).get(u.id);
      return t && !(db.smsOptOut || {})[phoneKey(t)] ? t : '';
    }
    function smsConsent(c) {
      const m = new Map();
      for (const t of db.trips) if (t.companyId === c.id && t.customerId && t.smsOk === true && phoneKey(t.passengerPhone).length === 10) m.set(t.customerId, t.passengerPhone);
      return m;
    }
    // Riders who belong to a partner, not to this company: contract crews and other companies' trips.
    // Lifts To riders are asked too (Dawit 2026-12-23); only Lifts To's own office address is left out below.
    function partnerRide(c, t) {
      if (t.farmIn || t.affIn || freeRide(c, t.passengerName)) return true;
      const acc = t.accountId && db.accounts.find((x) => x.id === t.accountId), u = t.customerId && findUser(t.customerId);
      const words = [t.passengerName, t.passengerEmail, acc && acc.name, acc && acc.email, u && u.name, u && u.email].filter(Boolean).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, '');
      return (c.freeNames || []).some((n) => { const k = String(n).toLowerCase().replace(/[^a-z0-9]+/g, ''); return k && words.includes(k); });
    }
    // Customers with a completed ride in the last 30 days, by customer record or by the ride's email.
    function rode30(c) {
      const to = now().getTime(), from = to - 30 * 86400e3, ids = new Set(), emails = new Set();
      for (const t of db.trips) {
        const at = new Date(t.pickupAt).getTime();
        if (t.companyId !== c.id || t.status !== 'completed' || at < from || at > to || partnerRide(c, t)) continue;
        if (t.customerId) ids.add(t.customerId);
        if (t.passengerEmail) emails.add(String(t.passengerEmail).trim().toLowerCase());
      }
      return (u) => !/@lifts\.to$/i.test(String(u.email || '').trim()) && (ids.has(u.id) || emails.has(String(u.email || '').trim().toLowerCase()));
    }
    function mkAudience(c, filter, channel) {
      if (channel === 'sms') {
        const consent = smsConsent(c), seenP = new Set();
        return mkAudience(c, filter, 'any').filter((u) => { const p = smsTo(c, u, consent); if (!p || seenP.has(phoneKey(p))) return false; seenP.add(phoneKey(p)); return true; });
      }
      const cut = now().getTime() - 365 * 86400e3;
      const recent = new Set(db.trips.filter((t) => t.companyId === c.id && t.customerId && t.status !== 'cancelled' && new Date(t.pickupAt).getTime() >= cut).map((t) => t.customerId));
      const seen = new Set();
      const lapsed = filter === 'lapsed' ? lapsedIds(c) : null;
      const rode = filter === '30d' ? rode30(c) : null;
      const tag = /^tag:/.test(filter || '') ? String(filter).slice(4).toLowerCase() : '';
      const list = /^list:/.test(filter || '') ? (c.savedLists || []).find((x) => x.id === String(filter).slice(5)) : null;
      const inList = list ? listMatcher(c, list) : null;
      return db.users.filter((u) => {
        if (u.companyId !== c.id || u.role !== 'customer' || u.agent || u.active === false || u.noMarketing) return false;
        const e = String(u.email || '').toLowerCase();
        if (channel !== 'any' && (!emailOk(e) || /\.demo$|@example\./.test(e) && !db.sample || seen.has(e))) return false;
        if (rode && !rode(u)) return false;
        if (filter === '12m' && !recent.has(u.id)) return false;
        if (filter === 'lapsed' && !lapsed.has(u.id)) return false;
        if (tag && !(u.tags || []).some((x) => x.toLowerCase() === tag)) return false;
        if (/^list:/.test(filter || '') && !(inList && inList(u))) return false;
        seen.add(e); return true;
      });
    }
    const mkAddress = (c) => str(c.marketing && c.marketing.address, 200);
    const smsCampBody = (c, x, first) => `${c.name}: ${String(x.body || '').replace(/\{first\}/g, first).replace(/\{company\}/g, c.name).replace(/\{phone\}/g, c.phone || '').replace(/\{link\}/g, `${siteOf(c)}#book.${c.slug}`).replace(/\s+/g, ' ').trim()} Reply STOP to opt out.`;
    function mkBody(c, camp, u) {
      if (!u.mkToken) u.mkToken = randomId(10);
      const first = String(u.name || '').trim().split(/\s+/)[0] || 'there';
      const text = String(camp.body || '').replace(/\{first\}/g, first).replace(/\{company\}/g, c.name).replace(/\{phone\}/g, c.phone || '');
      const site = siteOf(c);
      return `${text.trim()}\n\nBook now link: ${site}#book.${c.slug}\n\nSender address: ${c.name}, ${mkAddress(c)}\nUnsubscribe link: ${site}#unsub.${u.mkToken}`;
    }
    const campView = (x) => ({ id: x.id, channel: x.channel || 'email', seasonKey: x.seasonKey, name: x.name, subject: x.subject, body: x.body, audience: x.audience, status: x.status, total: x.total || 0, sent: x.sent || 0, left: (x.queue || []).length, createdAt: x.createdAt, sentAt: x.sentAt || null, by: x.by || '' });
    // Sends a campaign a few emails at a time, so ride messages are never held up behind it.
    function marketingTick() {
      let changed = false;
      for (const x of db.campaigns) {
        if (x.status !== 'sending') continue;
        const c = findCompany(x.companyId);
        const batch = (x.queue || []).splice(0, 15); changed = true;
        for (const uid of batch) {
          const u = findUser(uid);
          if (x.channel === 'sms') {
            const to = c && u && !u.noMarketing && u.active !== false ? smsTo(c, u) : '';
            if (!to) continue;
            const first = String(u.name || '').trim().split(/\s+/)[0] || 'there';
            db.messages.unshift({ id: id('msg'), companyId: c.id, at: now().toISOString(), recipient: to, channel: 'sms', kind: 'marketing', body: smsCampBody(c, x, first), campaignId: x.id });
            x.sent = (x.sent || 0) + 1; continue;
          }
          if (!c || !u || u.noMarketing || u.active === false || !emailOk(String(u.email || ''))) continue;
          db.messages.unshift({ id: id('msg'), companyId: c.id, at: now().toISOString(), recipient: u.email, channel: 'email', kind: 'marketing', subject: x.subject, body: mkBody(c, x, u), campaignId: x.id });
          x.sent = (x.sent || 0) + 1;
        }
        if (!(x.queue || []).length) { x.status = 'sent'; x.sentAt = now().toISOString(); }
      }
      return changed;
    }

    // ---- Method table -------------------------------------------------------
    const M = {};
    // roles: 'public' | 'any' | array of roles. write: persist after success.
    const def = (name, roles, write, fn) => { M[name] = { roles, write, fn }; };
    const STAFF = ['admin', 'dispatcher'];
    // Access levels for dispatchers. Admins can do everything; a dispatcher can
    // do what their admin ticked (defaults below). Seeing the board, trips,
    // calendar, quotes, flights and messages is open to every office login.
    const STAFF_PERMS = {
      bookings: { label: 'Book, edit and cancel rides', on: true },
      assign: { label: 'Assign drivers and send trips to partners', on: true },
      payments: { label: 'Charge cards and mark rides paid', on: true },
      customers: { label: 'Customers, company accounts and invoices', on: true },
      drivers: { label: 'Drivers, cars and hours', on: true },
      pay: { label: 'Driver pay', on: true },
      reports: { label: 'Reports, sales totals and Money (income and expenses)', on: false },
    };
    const PERM_OF = {};
    for (const [perm, names] of Object.entries({
      bookings: ['dispatch.createTrip', 'dispatch.deleteTrips', 'dispatch.inboxDelete', 'dispatch.closePast', 'dispatch.updateTrip', 'dispatch.resendConfirmation', 'dispatch.sendReceipt', 'dispatch.setStatus', 'dispatch.cancelSeries', 'dispatch.noShow', 'dispatch.noShowNo', 'dispatch.importTrips', 'dispatch.applyFlight', 'dispatch.sendCardLink', 'dispatch.inboxSend', 'dispatch.saveQuote', 'dispatch.sendQuote', 'dispatch.quoteAction'],
      assign: ['dispatch.assign', 'dispatch.autoAssign', 'network.offer', 'network.respond', 'network.cancelOffer', 'network.handBack'],
      payments: ['dispatch.chargeCard', 'dispatch.markPaid', 'network.settle'],
      customers: ['dispatch.saveCustomer', 'dispatch.deleteCustomer', 'dispatch.sendCustomerLogin', 'dispatch.saveAccount', 'dispatch.accountBooker', 'dispatch.bizRequests', 'dispatch.reviewBiz', 'dispatch.createInvoice', 'dispatch.invoiceAction', 'dispatch.invoices', 'dispatch.invoice'],
      drivers: ['dispatch.saveDriver', 'dispatch.sendDriverLogin', 'dispatch.setDriverPhoto', 'dispatch.saveVehicle', 'dispatch.setVehiclePhoto', 'dispatch.addMaintenance', 'dispatch.deleteMaintenance'],
      pay: ['dispatch.payroll', 'dispatch.payrollMonths', 'dispatch.markPayout'],
      reports: ['dispatch.reports', 'dispatch.money', 'dispatch.saveMoney', 'dispatch.deleteMoney', 'dispatch.stopMoney', 'dispatch.moneySettings'],
    })) for (const n of names) PERM_OF[n] = perm;
    function staffPerms(u) {
      const out = {};
      for (const [k, d] of Object.entries(STAFF_PERMS)) out[k] = u.role === 'admin' ? true : (u.perms && k in u.perms ? !!u.perms[k] : d.on);
      return out;
    }

    function companyBySlug(slug) {
      const c = db.companies.find((x) => x.slug === str(slug, 60).toLowerCase());
      if (!c) fail('That company was not found.', 404);
      if (c.status !== 'active') fail(`${c.name} is not taking bookings right now.`, 403);
      return c;
    }
    function ownTrip(ctx, tid) {
      const t = db.trips.find((x) => x.id === tid && x.companyId === ctx.company.id);
      if (!t) fail('Trip not found.', 404);
      return t;
    }
    function ownDriver(ctx, did) {
      const u = db.users.find((x) => x.id === did && x.companyId === ctx.company.id && x.role === 'driver');
      if (!u) fail('Driver not found.', 404);
      return u;
    }
    function ownVehicle(ctx, vid) {
      const v = db.vehicles.find((x) => x.id === vid && x.companyId === ctx.company.id);
      if (!v) fail('Vehicle not found.', 404);
      return v;
    }
    // What customers choose from: each type in the active fleet with seats,
    // suitcases and the actual models ("Lincoln Navigator or similar").
    // The nationwide booking company has no cars of its own: it offers the
    // usual types, and a member company in the pickup city drives the ride.
    const HOUSE_TYPES = [['Sedan', 3, 'Cadillac, Lincoln or similar'], ['SUV', 6, 'Lincoln Navigator, Cadillac Escalade or similar'], ['Business Van', 8, 'Ford Transit or similar'], ['Sprinter Van', 14, 'Mercedes Sprinter or similar']];
    function houseTypes(c) {
      const bags = bagsCfg(c);
      return HOUSE_TYPES.map(([type, capacity, models]) => ({ type, capacity, bags: bags[type], carry: DEFAULT_CARRY[type], models, multiplier: c.rates.multipliers[type] || 1, photo: TYPE_PHOTO[type] ? samplePhoto(TYPE_PHOTO[type]) : '' }));
    }
    function vehicleTypesFor(c) {
      if (c.house && !db.vehicles.some((v) => v.companyId === c.id && v.status === 'active')) return houseTypes(c);
      const out = {}, names = {};
      for (const v of db.vehicles) {
        if (v.companyId !== c.id || v.status !== 'active') continue;
        out[v.type] = Math.max(out[v.type] || 0, v.capacity);
        (names[v.type] = names[v.type] || []).includes(v.name) || names[v.type].push(v.name);
      }
      const bags = bagsCfg(c);
      // The picture on the booking card: the first active car of the type with
      // a photo. Without one the page draws a picture of the type.
      const vp = db.vehiclePhotos || {}, photoOf = (t) => { const v = db.vehicles.find((x) => x.companyId === c.id && x.status === 'active' && x.type === t && vp[x.id]); return v ? vp[v.id] : TYPE_PHOTO[t] ? samplePhoto(TYPE_PHOTO[t]) : ''; };
      return VEHICLE_TYPES.filter((t) => out[t]).map((t) => ({ type: t, capacity: out[t], bags: bags[t], carry: DEFAULT_CARRY[t], models: ((m) => (/ or |similar/i.test(m) ? m : m + ' or similar'))(names[t].slice(0, 2).join(' or ')), multiplier: c.rates.multipliers[t] || 1, photo: photoOf(t) })).sort(bySeats);
    }
    function quoteFor(company, raw, customer) {
      const b = { ...raw, vehicleType: VEHICLE_TYPES.includes(raw.vehicleType) ? raw.vehicleType : 'Sedan' };
      return quote(company, b, priceCtx(company, b, customer, raw.promoCode));
    }
    function flightPreview(company, raw) {
      const code = normFlight(raw.flight);
      if (!str(raw.flight)) return null;
      if (!code) return { error: 'Enter the flight as airline code and number, for example AA 1342.' };
      if (!raw.pickupAt || isNaN(new Date(raw.pickupAt))) return { error: 'Choose the pickup date and time to look up this flight.' };
      const t = { flight: code, pickup: str(raw.pickup), dropoff: str(raw.dropoff), scheduledPickupAt: new Date(raw.pickupAt).toISOString() };
      const kind = flightKind(t);
      const sched = kind === 'arrival' ? t.scheduledPickupAt : new Date(new Date(t.scheduledPickupAt).getTime() + estimateRoute(t.pickup, t.dropoff).minutes * 60000 + 2 * 3600e3).toISOString();
      return flightStatus(code, sched, kind, now(), airportCode(kind === 'arrival' ? t.pickup : t.dropoff));
    }

    // ---- Ride when you land --------------------------------------------------
    // A passenger flying out offers to book their pickup at the other end. The
    // flight gives the arrival airport and time (from the flight data service
    // when connected; otherwise a stand-in). A network partner serving that
    // city takes it at its own prices; if none does, the office arranges it.
    const LANDING_HUBS = ['DEN', 'LAX', 'SFO', 'JFK', 'ORD', 'LAS', 'PHX', 'BOS', 'DCA', 'ATL', 'DFW', 'MIA', 'SEA'];
    function flightMinutes(from, to) {
      const a = airportInfo(from), b = airportInfo(to);
      return a && b ? Math.round(milesBetween(a, b) / 8 + 30) : 180;
    }
    function landingPartner(c, code, t) {
      const ap = airportInfo(code);
      if (!ap || !isMember(c)) return null;
      const order = acfg(c).partners;
      const place = { airport: code, city: `${ap.city}, ${stateOfAirport(code)}` };
      return db.companies.filter((x) => x.id !== c.id && isMember(x) && (serves(x, place) || (ap.region && regionOf(x) === ap.region)) && partnerFits(x, t))
        .sort((x, y) => ((order.indexOf(x.id) + 1 || 99) - (order.indexOf(y.id) + 1 || 99)) || x.name.localeCompare(y.name))[0] || null;
    }
    function landingPreview(c, raw) {
      const flight = normFlight(raw.flight);
      if (!flight || raw.service === 'hourly' || !isAirport(raw.dropoff) || isAirport(raw.pickup)) return null;
      const pickMs = new Date(raw.pickupAt).getTime();
      if (!pickMs) return null;
      const origin = airportCode(raw.dropoff);
      const departs = new Date(pickMs + estimateRoute(str(raw.pickup), str(raw.dropoff)).minutes * 60e3 + 2 * 3600e3).toISOString();
      const fs = flightStatus(flight, departs, 'departure', now(), origin) || {};
      const asked = raw.landing && airportInfo(str(raw.landing.dest, 4).toUpperCase()) ? str(raw.landing.dest, 4).toUpperCase() : '';
      const hubs = LANDING_HUBS.filter((k) => k !== origin && airportInfo(k).region !== (airportInfo(origin) || {}).region);
      const dest = asked || (airportInfo(fs.destination) ? fs.destination : hubs[fnv(flight) % hubs.length]);
      const ap = airportInfo(dest);
      if (!ap || dest === origin) return null;
      // Scheduled landing; the pickup is booked for that and flight tracking
      // moves it if the flight runs late, like any airport pickup.
      const arrivesAt = fs.arrives && dest === fs.destination ? new Date(fs.arrives).toISOString()
        : new Date(new Date(departs).getTime() + flightMinutes(origin, dest) * 60e3).toISOString();
      const est = (flightStatus(flight, arrivesAt, 'arrival', now(), dest) || {}).estimated || arrivesAt;
      const home = ap.region && ap.region === regionOf(c);
      const t = { vehicleType: VEHICLE_TYPES.includes(raw.vehicleType) ? raw.vehicleType : 'Sedan', passengers: Math.max(1, Math.round(num(raw.passengers, 1))) };
      const partner = home ? null : landingPartner(c, dest, t);
      const by = home ? c : partner || c;
      // No price until the passenger says where to go in that city (Dawit 2026-11-03).
      const drop = str(raw.landing && raw.landing.dropoff, 200);
      const q = drop ? quote(by, { service: 'transfer', pickup: `${ap.name}, ${ap.address}`, dropoff: drop, vehicleType: t.vehicleType, passengers: t.passengers }, {}) : null;
      return {
        flight, origin, dest: { code: dest, name: ap.name, city: ap.city }, arrivesAt, estimated: est, localTime: fmtLocal(est, { timezone: ap.tz }, true),
        home, partner: partner ? { id: partner.id, name: partner.name } : null, estimate: !home && !partner,
        price: q ? q.total : null, gratuity: q ? q.gratuity : null, fare: q ? round2(q.total - q.gratuity) : null,
        fromFlightData: !!(fs.arrives && dest === fs.destination),
        airports: Object.keys(AIRPORTS).filter((k) => k !== origin).map((k) => ({ code: k, name: AIRPORTS[k][0], city: AIRPORTS[k][2] })),
      };
    }
    // Books the landing pickup as its own trip, linked to the outbound one.
    function landingTrip(c, t, raw, customer, source, by) {
      const lp = landingPreview(c, { ...t, pickupAt: t.scheduledPickupAt, landing: raw.landing });
      if (!lp) fail('The ride when you land needs a flight from the airport you are going to.');
      const drop = str(raw.landing.dropoff, 200);
      if (!drop) fail(`Enter where to take you in ${lp.dest.city}.`);
      const ap = airportInfo(lp.dest.code);
      const lb = cleanBooking(c, {
        service: 'transfer', pickup: `${ap.name}, ${ap.address}`, dropoff: drop, pickupAt: lp.arrivesAt, flight: t.flight, vehicleType: t.vehicleType, passengers: t.passengers,
        passengerName: t.passengerName, passengerPhone: t.passengerPhone, passengerEmail: t.passengerEmail, meetGreet: !!raw.landing.meetGreet, signName: t.signName, bags: t.bags || 0, childSeats: t.childSeats || 0, boosterSeats: t.boosterSeats || 0,
        accountId: t.accountId, poNumber: t.poNumber, costCenter: t.costCenter, prefs: t.prefs, notes: `Pickup when they land in ${ap.city} after ${t.ref}.`, ...('smsOk' in t ? { smsOk: t.smsOk } : {}),
      }, { allowPast: true });
      const lt = newTrip(c, lb, customer, source, by, '', true);
      t.landingId = lt.id; lt.landingOf = t.id;
      lt.outOfTown = lp.home ? null : { code: ap.code, city: ap.city, tz: ap.tz, partnerId: lp.partner ? lp.partner.id : null, partnerName: lp.partner ? lp.partner.name : '' };
      log(lt, 'confirmed', 'System', `Pickup when they land, after ${t.ref}`);
      if (lp.partner) {
        const p = findCompany(lp.partner.id);
        lt.priceOverride = lp.price; reprice(lt, 'new');
        makeOffer(c, lt, p, round2(lt.price.total * acfg(c).ratePct / 100), `Passenger booked this with their flight ${t.flight} from ${t.ref}. Priced at your rates.`, 'System', true);
      } else if (!lp.home) {
        lt.needsDriver = { at: now().toISOString(), why: `Out of town in ${ap.city}: arrange a local company`, outOfTown: true };
      }
      return lt;
    }

    // Public (no login)
    def('public.info', 'public', false, (ctx, a) => ({ domainSlug: slugForHost(a && a.host), houseSlug: (db.companies.find((c) => c.house && c.status === 'active') || {}).slug || '', sample: !!db.sample, live: clone(live), payMode, pushKey: opts.pushKey || '', nativePush: opts.nativePush || null, mapsKey: opts.mapsKey || '' }));
    def('public.companies', 'public', false, () =>
      db.companies.filter((c) => c.status === 'active').map(pubCompany));
    // "Book your return trip" in the confirmation email: the first ride's details with pickup and drop-off swapped.
    def('public.returnInfo', 'public', false, (ctx, a) => {
      const tok = str(a.token, 40);
      const t = tok && db.trips.find((x) => x.returnToken === tok);
      if (!t) fail('This return link is no longer valid.', 404);
      const c = findCompany(t.companyId);
      return { slug: c.slug, from: t.ref, booked: !!(t.returnId && db.trips.some((x) => x.id === t.returnId && x.status !== 'cancelled')),
        prefill: { service: 'transfer', pickup: t.dropoff, dropoff: t.pickup, vehicleType: t.vehicleType, passengers: t.passengers, bags: t.bags || 0, carryOns: t.carryOns || 0, childSeats: t.childSeats || 0, boosterSeats: t.boosterSeats || 0,
          passengerName: t.passengerName || '', passengerPhone: t.passengerPhone || '', passengerEmail: t.passengerEmail || '' } };
    });
    def('public.company', 'public', false, (ctx, a) => {
      const c = companyBySlug(a.slug);
      return { company: pubCompany(c), rates: clone(c.rates), addons: clone(c.pricing.addons), bizPct: bizPctOf(c), vehicleTypes: vehicleTypesFor(c), services: SERVICES, minNoticeHours: dcfg(c).minNoticeHours, policy: pcfg(c), terms: c.terms || '' };
    });
    def('public.quote', 'public', false, (ctx, a) => {
      const c = companyBySlug(a.slug);
      const b = { ...(a.booking || {}), priceOverride: null, adjustment: null };
      return { ...quoteFor(c, b, null), flight: flightPreview(c, b), landing: landingPreview(c, b) };
    });

    // Live Google rating + review count for the booking page. Fetched from
    // Google Places at most every 6 hours per company (a failed look-up waits 30 min).
    const ratingWait = new Map();
    def('public.reviews', 'public', false, async (ctx, a) => {
      const c = companyBySlug(a.slug);
      if (c.gReviewsOff || !providers.rating) return { rating: null };
      const g = c.gRating;
      const fresh = g && Date.now() - (g.at || 0) < (g.rating != null ? 6 * 3600e3 : 30 * 60e3) && g.q === (c.gPlace || c.name);
      if (!fresh) {
        if (!ratingWait.has(c.id)) ratingWait.set(c.id, (async () => {
          try {
            const q = c.gPlace || c.name;
            const r = await providers.rating(q, c.phone, c.house ? null : REGION_CENTER[regionOf(c)]);
            if (r === undefined && g && g.rating != null) c.gRating = { ...g, at: Date.now() - 5.5 * 3600e3 }; // keep the last numbers, retry in 30 min
            else c.gRating = r ? { q, rating: Math.round(r.rating * 10) / 10, count: r.count, url: r.url, placeId: r.placeId, name: r.name, at: Date.now() } : { q, rating: null, at: Date.now() };
          } finally { ratingWait.delete(c.id); }
        })());
        await ratingWait.get(c.id);
      }
      const n = c.gRating;
      return n && n.rating != null ? { rating: n.rating, count: n.count, url: n.url || '' } : { rating: null };
    });

    // Address suggestions. Public so the booking page can use it; a signed-in
    // customer also sees their own past addresses, staff see the company's.
    def('places.suggest', 'public', false, async (ctx, a) => {
      let c = a.slug ? db.companies.find((x) => x.slug === a.slug) : null;
      const s = ctx.token && db.sessions[ctx.token];
      const u0 = s && findUser(s.userId);
      const u = u0 && u0.active !== false ? u0 : null;
      if (u && u.companyId && (!c || c.id === u.companyId)) c = findCompany(u.companyId);
      const recent = [];
      if (u && c && u.companyId === c.id && ['customer', 'admin', 'dispatcher'].includes(u.role)) {
        const mine = db.trips.filter((t) => t.companyId === c.id && (u.role === 'customer' ? t.customerId === u.id : true))
          .sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));
        const seen = new Set();
        for (const t of mine) for (const addr of [t.pickup, t.dropoff]) {
          const k = str(addr).toLowerCase(); if (!k || seen.has(k)) continue; seen.add(k); recent.push(str(addr));
        }
      }
      // An address in another city (where the passenger lands): look around that airport.
      const near = str(a.near, 3).toUpperCase();
      if (AIRPORTS[near] && AIRPORTS[near][6] !== regionOf(c)) {
        const away = suggestAway(near, str(a.q, 120));
        if (!providers.places || str(a.q, 120).length < 3) return away;
        const live = await providers.places(str(a.q, 120), { lat: AIRPORTS[near][3], lng: AIRPORTS[near][4] });
        return live && live.length ? live.slice(0, 8) : away;
      }
      const own = suggestPlaces(c, str(a.q, 120), recent.slice(0, u && u.role === 'customer' ? 6 : 4));
      // With Google Places on, real addresses follow the caller's own recent ones.
      if (!providers.places || str(a.q, 120).length < 3) return own;
      const live = await providers.places(str(a.q, 120), c && c.house ? null : REGION_CENTER[regionOf(c)]);
      if (!live) return own;
      const seen = new Set();
      return own.filter((p) => p.kind === 'recent').concat(live).filter((p) => { const k = fold(p.address); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
    });

    // Passenger tracking page, opened from the "on the way" text. No login.
    def('public.track', 'public', false, (ctx, a) => {
      const tok = str(a.token, 40);
      const t = tok && db.trips.find((x) => x.trackToken === tok);
      if (!t) fail('This tracking link is not valid.', 404);
      const c = findCompany(t.companyId);
      const v = tripView(t);
      return {
        company: pubCompany(c), ref: t.ref, status: t.status, statusLabel: t.noShow ? 'No-show' : STATUS_LABELS[t.status], pickup: t.pickup, dropoff: t.dropoff, pickupAt: t.pickupAt,
        passengerName: (t.passengerName || '').split(' ')[0], driver: v.driver ? { name: v.driver.name.split(' ')[0], photo: driverPhoto(t), partner: v.driver.partner || '', ...(['accepted', 'en_route', 'arrived'].includes(t.status) && v.driver.phone && !(bridgeOn() && t.driverId) ? { phone: v.driver.phone } : {}) } : null,
        chat: !!t.driverId && chatAllowed(t), canCall: !!t.driverId && chatAllowed(t) && !!t.passengerPhone && !!(chatDriver(t) || {}).phone,
        vehicle: v.vehicle ? { name: v.vehicle.name, type: v.vehicle.type, plate: v.vehicle.plate, color: v.vehicle.color || '', year: v.vehicle.year || null } : null, live: v.live,
      };
    });

    // Review page, opened from the thank-you text. No login.
    function reviewTrip(a) {
      const tok = str(a.token, 40);
      const t = tok && db.trips.find((x) => x.reviewToken === tok);
      if (!t) fail('This review link is not valid.', 404);
      return t;
    }
    // Ride-text sign-up from the public #sms.<slug> page: records consent for the number.
    // "Send us a message" on the website widget: an Inbox message (answer by
    // text if they agreed to texts, else by email) and a card on the Leads board.
    def('public.webMessage', 'public', true, (ctx, a) => {
      const c = companyBySlug(a.slug);
      const name = str(a.name, 80), phone = str(a.phone, 30), email = str(a.email, 120).toLowerCase(), text = str(a.message, 1000);
      if (name.length < 2) fail('Enter your name.');
      if (phoneKey(phone).length !== 10 && !emailOk(email)) fail('Enter your mobile number or email so we can answer.');
      if (email && !emailOk(email)) fail('Check the email address.');
      if (text.length < 2) fail('Type your message.');
      const hour = now().getTime() - 3600e3;
      if (inboxOf().filter((x) => x.companyId === c.id && x.web && new Date(x.at).getTime() > hour).length >= 60) fail('Too many messages right now. Please call us.', 429);
      const key = phoneKey(phone);
      const smsOk = a.smsOk === true || a.smsOk === 'true';
      const at = now().toISOString();
      if (key.length === 10) {
        db.smsConsent = db.smsConsent || {};
        if (smsOk) db.smsConsent[`${c.id}:${key}`] = { at, name, via: 'website message' };
        inboxOf().unshift({ id: id('sms'), companyId: c.id, key, phone, dir: 'in', web: true, body: `[Website message${email ? ', ' + email : ''}${smsOk ? '' : ', did not agree to texts: answer by email or call'}] ${name}: ${text}`, at, tripId: null, ref: '' });
      }
      db.opps = db.opps || [];
      const o = { id: id('opp'), companyId: c.id, createdAt: at, updatedAt: at, source: 'Website message', stage: 'new', name, phone, email: emailOk(email) ? email : '', what: text.slice(0, 200), value: 0,
        notes: [{ id: id('on'), at, by: name, kind: 'note', text }] };
      { const src = cleanSrc(a.src); if (src) o.src = src; }
      db.opps.push(o);
      officeMail(c, null, 'web_message', `New message from your website.\n\nName: ${name}\n${phone ? `Mobile: ${phone}${smsOk ? ' (agreed to texts)' : ' (did not agree to texts)'}\n` : ''}${email ? `Email: ${email}\n` : ''}\n${text}\n\n${key.length === 10 ? 'Answer it in LimoRelay, Inbox.' : 'Answer by email.'} It is also on your Leads board.`);
      return { ok: true };
    });
    def('public.smsOptIn', 'public', true, (ctx, a) => {
      const c = companyBySlug(a.slug);
      const name = str(a.name, 80), key = phoneKey(a.phone);
      if (!name) fail('Enter your name.');
      if (key.length < 10) fail('Enter your mobile number.');
      if (a.smsOk !== true) fail('Tick the box to agree to ride texts.');
      db.smsConsent = db.smsConsent || [];
      db.smsConsent.unshift({ companyId: c.id, phone: key, name, at: now().toISOString(), source: 'sms page' });
      if (db.smsConsent.length > 2000) db.smsConsent.length = 2000;
      if (db.smsOptOut) delete db.smsOptOut[key];
      return { ok: true };
    });
    def('public.review', 'public', false, (ctx, a) => {
      const t = reviewTrip(a);
      const v = tripView(t);
      return { company: pubCompany(findCompany(t.companyId)), ref: t.ref, pickupAt: t.pickupAt, pickup: t.pickup, dropoff: t.dropoff, status: t.status,
        passengerName: (t.passengerName || '').split(' ')[0], driver: v.driver ? { name: v.driver.name.split(' ')[0] } : null, rating: t.rating ? clone(t.rating) : null, sites: reviewSites(findCompany(t.companyId)).map(([name, url]) => ({ name, url })),
        // The company's own private star form. Off: only the review-site buttons show (needs at least one site).
        private: cmsg(findCompany(t.companyId)).reviewPrivate !== false || !reviewSites(findCompany(t.companyId)).length };
    });
    def('public.rate', 'public', true, (ctx, a) => {
      const t = reviewTrip(a);
      if (t.status !== 'completed') fail('You can rate this trip once it is completed.');
      if (t.rating) fail('Thanks, this trip already has a rating.');
      const stars = Math.round(num(a.stars, 0));
      if (!(stars >= 1 && stars <= 5)) fail('Choose 1 to 5 stars.');
      t.rating = { stars, comment: str(a.comment, 400), at: now().toISOString(), via: 'link' };
      return { ok: true, stars };
    });

    // Phone notifications: what's new for the signed-in person. The app polls
    // this and shows anything it hasn't shown before (keys are stable per event).
    function feedFor(u) {
      const c = u.companyId ? findCompany(u.companyId) : null, out = [];
      if (!c) return out;
      const n = now().getTime(), recent = (iso, h) => iso && n - new Date(iso).getTime() < (h || 6) * 3600e3;
      const lastOf = (t, st) => t.history.filter((h) => h.status === st).pop();
      const at = (t) => fmtLocal(t.pickupAt, c, true);
      const add = (key, title, body, hash, when) => out.push({ key, title, body, hash, at: when || now().toISOString() });
      if (u.role === 'driver') {
        for (const t of db.trips) {
          if (t.driverId !== u.id) continue;
          if (t.status === 'assigned' && t.offer) add(`offer:${t.id}:${t.offer.sentAt}`, `New trip ${t.ref}`, `${at(t)} from ${t.pickup}. Accept within ${Math.max(0, Math.ceil((new Date(t.offer.expiresAt).getTime() - n) / 60e3))} min.`, '#driver', t.offer.sentAt);
          else if (t.status === 'assigned' && recent(lastOf(t, 'assigned') && lastOf(t, 'assigned').at)) add(`assigned:${t.id}`, `New trip ${t.ref}`, `${at(t)} from ${t.pickup}. Open the app to accept.`, '#driver');
          { const sp = specialView(t); if (sp.pending && ['accepted', 'en_route'].includes(t.status) && new Date(t.pickupAt).getTime() > n - 3600e3) add(`special:${t.id}:${sp.items.join('|').length}:${sp.items.length}`, `Confirm special requests: ${t.ref}`, `${sp.items.join('; ').slice(0, 140)}. Open the app and confirm.`, '#driver'); }
          if (t.noShowNo && t.status === 'arrived' && recent(t.noShowNo.at, 2)) add(`noshowno:${t.id}:${t.noShowNo.at}`, `Keep waiting: ${t.ref}`, `Dispatch says keep waiting for ${t.passengerName || 'the passenger'}.${t.noShowNo.note ? ' ' + t.noShowNo.note : ''}`, '#driver', t.noShowNo.at);
          if (t.noShow && recent(t.noShow.at, 2) && t.noShow.by !== u.name) add(`noshowok:${t.id}`, `No-show confirmed: ${t.ref}`, 'Dispatch closed the trip as a no-show. You can leave.', '#driver', t.noShow.at);
          const mv = lastOf(t, 'pickup_moved');
          if (mv && recent(mv.at) && busyStatus(t.status)) add(`moved:${t.id}:${t.pickupAt}`, `Pickup moved for ${t.ref}`, `New pickup time ${at(t)}. ${mv.note || ''}`.trim(), '#driver', mv.at);
          const cx = lastOf(t, 'cancelled');
          if (t.status === 'cancelled' && cx && recent(cx.at)) add(`cancel:${t.id}`, `${t.ref} was cancelled`, `${at(t)} from ${t.pickup}.`, '#driver', cx.at);
          { const pm = (t.chat || []).filter((x) => x.from === 'passenger'); const lm = pm[pm.length - 1]; if (lm && pm.length > (t.chatSeenDriverP || 0) && recent(lm.at, 2)) add(`chat:${t.id}:${pm.length}`, `Message from ${t.passengerName ? t.passengerName.split(' ')[0] : 'your passenger'} (${t.ref})`, lm.body.slice(0, 140), '#driver', lm.at); }
          if (t.wake && !t.wake.ok && t.wake.driverId === u.id && t.wake.calls.length && ['assigned', 'accepted'].includes(t.status) && recent(t.wake.calls[t.wake.calls.length - 1], 2)) add(`wake:${t.id}:${t.wake.calls.length}`, 'Wake-up call', `Pickup ${at(t)} from ${t.pickup}. Open the app and tap I'm awake.`, '#driver', t.wake.calls[t.wake.calls.length - 1]);
        }
      } else if (u.role === 'customer') {
        for (const t of db.trips) {
          if (t.customerId !== u.id) continue;
          const v = tripView(t), d = v.driver ? v.driver.name.split(' ')[0] : 'Your chauffeur';
          const h = (st) => lastOf(t, st);
          if (h('accepted') && recent(h('accepted').at, 24) && busyStatus(t.status)) add(`accepted:${t.id}:${t.driverId}`, `Chauffeur confirmed for ${t.ref}`, `${v.driver ? v.driver.name : 'Your chauffeur'}${v.vehicle ? `, ${v.vehicle.name} (${v.vehicle.plate || ''})` : ''}. Pickup ${at(t)}.`, '#customer', h('accepted').at);
          if (t.status === 'en_route') add(`enroute:${t.id}`, `${d} is on the way`, v.live ? `About ${v.live.etaMin} min away. Tap to follow the car.` : 'Tap to follow the car.', t.trackToken ? `#track.${t.trackToken}` : '#customer', h('en_route') && h('en_route').at);
          if (t.status === 'arrived') add(`arrived:${t.id}`, `${d} has arrived`, `Waiting at ${t.pickup}.`, '#customer', h('arrived') && h('arrived').at);
          { const dm = (t.chat || []).filter((x) => x.from === 'driver'); const lm = dm[dm.length - 1]; if (lm && dm.length > (t.chatSeenPassengerD || 0) && recent(lm.at, 2)) add(`chat:${t.id}:${dm.length}`, `Message from ${d}`, lm.body.slice(0, 140), '#customer', lm.at); }
          const mv = h('pickup_moved');
          if (mv && recent(mv.at) && busyStatus(t.status)) add(`moved:${t.id}:${t.pickupAt}`, `Pickup moved for ${t.ref}`, `Your flight changed, so pickup is now ${at(t)}.`, '#customer', mv.at);
          const pv = onFile(t) && payView(t);
          if (pv && pv.failed) add(`cardfail:${t.id}:${pv.failed.at}`, `Card declined for ${t.ref}`, `$${money(pv.failed.amount)} didn't go through. Tap to add another card.`, `#card.${t.cardToken}`, pv.failed.at);
          if (t.noShow && recent(t.noShow.at, 24)) add(`noshow:${t.id}`, `${t.ref} closed as a no-show`, `Your chauffeur waited at ${t.pickup}.${t.noShow.fee ? ` A $${money(t.noShow.fee)} fee applies.` : ''}`, '#customer', t.noShow.at);
          if (t.status === 'completed' && !t.rating && t.reviewToken && recent(h('completed') && h('completed').at)) add(`review:${t.id}`, 'How was your ride?', `Rate your trip with ${d}.`, `#review.${t.reviewToken}`, h('completed').at);
        }
        for (const q of db.quotes) {
          if (q.customerId === u.id && q.status === 'sent' && recent(q.sentAt, 48)) add(`qsent:${q.id}:${q.sentAt}`, `Your quote ${q.number} is ready`, `$${money(quoteTotals(q).total)}. Tap to review and book.`, `#quote.${q.token}`, q.sentAt);
        }
      } else if (STAFF.includes(u.role)) {
        if (u.role === 'admin') for (const sn of SEASONS) {
          const nx = seasonNext(sn), today = now().toISOString().slice(0, 10), soon = new Date(now().getTime() + 7 * 86400e3).toISOString().slice(0, 10);
          const done = db.campaigns.some((x) => x.companyId === c.id && x.seasonKey === sn.key && x.status !== 'draft' && n - new Date(x.sentAt || x.createdAt).getTime() < 120 * 86400e3);
          if (!done && nx.sendOn <= soon && nx.eventDate >= today) add(`mk:${sn.key}:${nx.eventDate}`, `Time to send your ${sn.name} email`, 'Open Marketing in Dispatch to review it and send it to your customers.', '#dispatch', `${nx.sendOn < today ? today : nx.sendOn}T12:00:00.000Z`);
        }
        for (const t of db.trips) {
          if (t.companyId !== c.id) continue;
          if (t.source === 'online' && !t.farmIn && !t.landingOf && recent(t.createdAt, 3) && t.status !== 'cancelled') add(`booked:${t.id}`, `New booking ${t.ref}`, `${t.passengerName || 'Passenger'}, ${at(t)}, ${t.vehicleType}. $${money(t.price.total)}.${(() => { const l = t.landingId && db.trips.find((x) => x.id === t.landingId); return l ? ` Plus a pickup when they land${l.outOfTown ? ` in ${l.outOfTown.city}` : ''} (${l.ref}${l.farmout ? `, sent to ${l.farmout.toName}` : l.outOfTown ? ', needs a local company' : ''}).` : ''; })()}`, '#dispatch', t.createdAt);
          const la = t.lateAlerts && t.lateAlerts.last;
          if (t.wake && t.wake.alerted && !t.wake.ok && ['assigned', 'accepted'].includes(t.status) && recent(t.wake.alerted, 2)) { const dw = findUser(t.driverId); add(`wake:${t.id}`, `No answer to wake-up call: ${t.ref}`, `${dw ? dw.name : 'The driver'} didn't answer the wake-up call. Pickup ${at(t)} from ${t.pickup}.`, '#dispatch', t.wake.alerted); }
          if (la && ['assigned', 'accepted'].includes(t.status) && recent(la.at, 2)) { const dd = findUser(t.driverId); add(`late:${t.id}:${la.min}`, `Driver not on the way: ${t.ref}`, `${dd ? dd.name : 'The driver'} hasn't tapped On the way. Pickup ${at(t)} from ${t.pickup}.`, '#dispatch', la.at); }
          if (t.status === 'confirmed' && t.needsDriver && !t.farmout && recent(t.needsDriver.at)) add(`need:${t.id}:${t.needsDriver.at}`, t.needsDriver.urgent ? `URGENT: ${t.ref} needs a company` : `${t.ref} needs a driver`, `${t.needsDriver.why}. Pickup ${at(t)}.`, '#dispatch', t.needsDriver.at);
          { const sp = specialView(t), ms = new Date(t.pickupAt).getTime() - n; if (sp.pending && ['accepted', 'en_route'].includes(t.status) && ms > -3600e3 && ms < 24 * 3600e3) { const dd = findUser(t.driverId); add(`special:${t.id}:${t.driverId}:${sp.items.join('|').length}`, `Special requests not confirmed: ${t.ref}`, `${dd ? dd.name : 'The driver'} has not confirmed: ${sp.items.join('; ').slice(0, 140)}. Pickup ${at(t)}.`, '#dispatch'); } }
          const cx = lastOf(t, 'cancelled');
          if (t.noShowAsk && t.status === 'arrived') add(`noshowask:${t.id}:${t.noShowAsk.at}`, `No-show to confirm: ${t.ref}`, `${t.noShowAsk.by} waited ${t.noShowAsk.waitedMin} min for ${t.passengerName || 'the passenger'}. Confirm the no-show or say keep waiting.`, '#dispatch', t.noShowAsk.at);
          if (t.noShow && recent(t.noShow.at, 3) && t.noShow.by !== u.name) add(`noshow:${t.id}`, `No-show on ${t.ref}`, `${t.passengerName || 'Passenger'}. ${t.noShow.waitedMin ? `Driver waited ${t.noShow.waitedMin} min.` : ''}${t.noShow.fee ? ` Fee $${money(t.noShow.fee)}.` : ''}`.trim(), '#dispatch', t.noShow.at);
          const pv = onFile(t) && payView(t);
          if (pv && pv.failed) add(`cardfail:${t.id}:${pv.failed.at}`, `Card declined on ${t.ref}`, `${t.passengerName || 'Passenger'}: $${money(pv.failed.amount)} didn't go through. We texted them a link to add a card.`, '#dispatch', pv.failed.at);
          else if (pv && pv.needsCard && !['completed', 'cancelled'].includes(t.status) && n >= new Date(pv.chargeAt).getTime()) add(`nocard:${t.id}`, `No card on file for ${t.ref}`, `${t.passengerName || 'Passenger'}, pickup ${at(t)}. Text them the card link or collect another way.`, '#dispatch', pv.chargeAt);
          if (t.status === 'cancelled' && cx && recent(cx.at, 3) && cx.by !== u.name) add(`cancel:${t.id}`, `${t.ref} was cancelled`, `By ${t.cancel ? t.cancel.who : cx.by || 'the customer'}${t.cancel && t.cancel.reason ? `: ${t.cancel.reason}` : ''}. Pickup was ${at(t)}.`, '#dispatch', cx.at);
        }
        for (const x of db.users) if (x.companyId === c.id && x.role === 'customer' && x.bizRequest && x.bizRequest.status === 'pending' && recent(x.bizRequest.at, 48)) add(`biz:${x.id}:${x.bizRequest.at}`, `Business rides request: ${x.bizRequest.company}`, `${x.name} wants to book business rides. Open Customers > Company accounts to approve.`, '#dispatch', x.bizRequest.at);
        for (const p of db.netPosts || []) {
          if (p.to.includes(c.id) && p.status === 'open' && recent(p.createdAt, 24) && !p.bids.some((b) => b.companyId === c.id)) add(`post:${p.id}`, `Trip board: ${p.place.label}`, `${p.fromName} posted ${p.ref}. ${p.mode === 'take' ? `First to take it gets $${money(p.rate)}.` : 'Send your price.'}`, '#dispatch', p.createdAt);
          if (p.fromCompanyId !== c.id) continue;
          const lb = p.bids[p.bids.length - 1];
          if (['open', 'closed'].includes(p.status) && lb && recent(lb.at, 24)) add(`bid:${p.id}:${p.bids.length}`, `${p.bids.length} price${p.bids.length === 1 ? '' : 's'} for ${p.ref}`, `Latest: ${lb.name}, $${money(lb.price)}. Open Network > Trip board to choose.`, '#dispatch', lb.at);
          if (p.status === 'taken' && recent(p.closedAt, 24)) add(`taken:${p.id}`, `${p.takenBy.name} took ${p.ref}`, `From the ${p.place.label} trip board, for $${money(p.takenBy.rate)}.`, '#dispatch', p.closedAt);
          if (p.status === 'expired' && recent(p.closedAt, 24)) add(`pexp:${p.id}`, `Nobody took ${p.ref}`, `The ${p.place.label} trip board post closed. The trip needs a driver.`, '#dispatch', p.closedAt);
        }
        for (const t of db.trips) if (t.companyId === c.id && t.affIn && t.affIn.pending && !t.officeDeleted && t.status !== 'cancelled') add(`affin:${t.id}`, `Trip from ${t.affIn.name}`, `${t.ref}: ${t.passengerName || 'Passenger'}, ${at(t)}. Accept or decline it on the Board.`, '#dispatch', t.createdAt);
        for (const o of db.affOffers || []) {
          if (o.companyId !== c.id) continue;
          const tr = db.trips.find((x) => x.id === o.tripId); const ref = tr ? tr.ref : o.ref;
          if (o.status === 'accepted' && recent(o.answeredAt || o.updatedAt, 24)) add(`affok:${o.id}`, `${o.toName} accepted ${ref}`, o.confirmNo ? `Their confirmation number: ${o.confirmNo}.` : 'They will add the chauffeur on their trip page.', '#dispatch', o.answeredAt || o.updatedAt);
          if (['declined', 'expired'].includes(o.status) && recent(o.updatedAt, 24)) add(`affno:${o.id}`, `${o.toName} ${o.status === 'declined' ? 'declined' : 'did not answer'} ${ref}`, `${o.reason ? o.reason + '. ' : ''}The trip is back with you. Assign a driver.`, '#dispatch', o.updatedAt);
          if (o.extras && !o.extras.approved && !o.extras.declined && recent(o.extras.at, 48)) add(`affx:${o.id}:${o.extras.at}`, `Extra charges from ${o.toName}`, `${ref}: $${money(o.extras.amount)}. Open the trip to approve.`, '#dispatch', o.extras.at);
        }
        for (const f of db.farmouts || []) {
          if (f.toCompanyId === c.id && f.status === 'offered') add(`farm:${f.id}`, `Trip offer from ${f.fromName}`, `${f.ref}: $${money(f.rate)}. Open Network to accept or decline.`, '#dispatch', f.createdAt);
          if (f.fromCompanyId === c.id && f.status === 'returned' && !f.seenReturn) add(`ret:${f.id}`, `${f.toName} handed back ${f.ref}`, 'Assign it or send it to another partner.', '#dispatch');
        }
        for (const q of db.quotes) {
          if (q.companyId !== c.id) continue;
          if (q.status === 'new' && q.source === 'online' && recent(q.createdAt, 24)) add(`quote:${q.id}`, `Quote request ${q.number}`, `${q.contact.name}: ${[q.eventType, q.eventName].filter(Boolean).join(', ')}. Open Quotes to price it.`, '#dispatch', q.createdAt);
          if (q.status === 'accepted' && recent(q.decidedAt, 24)) add(`qacc:${q.id}`, `Quote ${q.number} accepted`, `${q.contact.name} booked ${q.tripIds.length} vehicle${q.tripIds.length === 1 ? '' : 's'}.`, '#dispatch', q.decidedAt);
          if (q.status === 'declined' && recent(q.decidedAt, 24)) add(`qdec:${q.id}`, `Quote ${q.number} declined`, q.declineReason || q.contact.name, '#dispatch', q.decidedAt);
        }
        for (const x of db.inbox || []) {
          if (x.companyId !== c.id || x.dir !== 'in' || x.read || x.key === 'deleted' || !recent(x.at, 24)) continue;
          const p = personForPhone(c.id, x.key);
          add(`sms:${x.id}`, `Text from ${p.name || x.phone}${x.ref ? ` (${x.ref})` : ''}`, String(x.body).slice(0, 140), '#dispatch', x.at);
        }
        const ts = u.role === 'admin' ? textStatus(c) : {};
        if (ts.out) add(`textsout:${ts.month}:${ts.packs.length}`, 'Out of texts this month', 'Passenger messages go by email until you buy more. Open Texts & emails.', '#dispatch');
        else if (ts.low) add(`textslow:${ts.month}:${ts.packs.length}`, 'Running low on texts', `${ts.left} left this month. Buy more in Texts & emails.`, '#dispatch');
      }
      return out.sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 20);
    }
    def('notify.feed', 'any', false, (ctx) => feedFor(ctx.user));

    // Web Push: the phone gets notifications even when the app is closed.
    // What's already in the feed when someone subscribes counts as seen.
    // The store apps send an Apple or Google token instead ("apns:…" / "fcm:…").
    def('push.subscribe', 'any', true, (ctx, a) => {
      if (a.native) {
        const endpoint = str(a.native, 500);
        const kind = /^apns:/.test(endpoint) ? 'ios' : /^fcm:/.test(endpoint) ? 'android' : '';
        if (!kind || !/^(apns|fcm):[\w:.\-]{20,}$/.test(endpoint) || !(opts.nativePush && opts.nativePush[kind])) fail('Phone notifications are not set up for this app yet.');
        db.pushSubs = (db.pushSubs || []).filter((x) => x.endpoint !== endpoint);
        db.pushSubs.push({ userId: ctx.user.id, endpoint, at: now().toISOString() });
      } else {
        if (!opts.pushKey) fail('Phone notifications are not set up on this site.');
        const s = a.subscription || {}, endpoint = str(s.endpoint, 1000), keys = s.keys || {};
        if (!/^https:\/\//.test(endpoint) || !keys.p256dh || !keys.auth) fail('That browser did not give a usable subscription.');
        db.pushSubs = (db.pushSubs || []).filter((x) => x.endpoint !== endpoint);
        db.pushSubs.push({ userId: ctx.user.id, endpoint, keys: { p256dh: str(keys.p256dh, 200), auth: str(keys.auth, 100) }, at: now().toISOString() });
      }
      const u = ctx.user, seen = new Set(u.pushSeen || []);
      for (const n of feedFor(u)) seen.add(n.key);
      u.pushSeen = [...seen].slice(-80);
      return { ok: true };
    });
    def('push.unsubscribe', 'any', true, (ctx, a) => {
      const endpoint = str(a.endpoint, 1000);
      db.pushSubs = (db.pushSubs || []).filter((x) => !(x.userId === ctx.user.id && (!endpoint || x.endpoint === endpoint)));
      return { ok: true };
    });

    // Sign in
    def('auth.login', 'public', true, async (ctx, a) => {
      const email = str(a.email, 120).toLowerCase();
      const pw = String(a.password || '');
      const slug = str(a.slug, 60).toLowerCase();
      let candidates = db.users.filter((u) => u.email === email && u.active !== false);
      if (slug) {
        const c = db.companies.find((x) => x.slug === slug);
        const scoped = candidates.filter((u) => u.role === 'owner' || (c && u.companyId === c.id));
        if (scoped.length) candidates = scoped;
      }
      let user = null;
      for (const u of candidates) {
        if (u.passHash && (await hashPw(pw, u.salt)) === u.passHash) { user = u; break; }
      }
      if (!user) fail('Email or password is incorrect.', 401);
      if (user.companyId) {
        const c = findCompany(user.companyId);
        if (c.status !== 'active') fail(closedMsg(c), 403);
      }
      const token = randomId(24);
      db.sessions[token] = { userId: user.id, at: now().toISOString(), ...(a.remember === false ? { remember: false } : {}) };
      return { token, user: pubUser(user), company: pubCompany(findCompany(user.companyId)) };
    });
    def('auth.signup', 'public', true, async (ctx, a) => {
      const c = companyBySlug(a.slug);
      const email = str(a.email, 120).toLowerCase();
      const name = str(a.name, 80);
      if (!name) fail('Enter your name.');
      if (!emailOk(email)) fail('Enter a valid email address.');
      if (String(a.password || '').length < 8) fail('Use a password of at least 8 characters.');
      const existing = db.users.find((u) => u.email === email && u.companyId === c.id);
      if (existing && existing.passHash) fail('That email already has an account here. Sign in instead.');
      const u = existing || { id: id('usr'), role: 'customer', companyId: c.id, email, createdAt: now().toISOString() };
      u.name = name; u.phone = str(a.phone, 30); u.active = true;
      if (a.agent) {
        const agency = str(a.agency, 80);
        if (!agency) fail('Enter your agency or company name.');
        u.agent = { agency, since: now().toISOString() };
      }
      await setPassword(u, a.password);
      if (!existing) db.users.push(u);
      // Joined with a friend's invite link: only a brand new rider gets the welcome credit.
      if (!existing && a.ref) applyReferral(c, u, a.ref);
      const token = randomId(24);
      db.sessions[token] = { userId: u.id, at: now().toISOString() };
      return { token, user: pubUser(u), company: pubCompany(c) };
    });
    def('auth.me', 'any', false, (ctx) => ({ user: pubUser(ctx.user), company: pubCompany(ctx.company) }));
    def('auth.logout', 'any', true, (ctx, a) => {
      delete db.sessions[ctx.token];
      // This device stops getting the person's notifications once they sign out.
      const endpoint = str(a.pushEndpoint, 1000);
      if (endpoint && db.pushSubs) db.pushSubs = db.pushSubs.filter((x) => x.endpoint !== endpoint);
      return true;
    });

    // Delete my account (both app stores require it). Trip and payment records
    // stay for the company's books, with the person's name and contact removed.
    // The platform owner and company admins can move their own login to a new email.
    def('auth.changeEmail', ['owner', 'admin'], true, async (ctx, a) => {
      const u = ctx.user;
      const email = str(a.email, 120).toLowerCase();
      if (!emailOk(email)) fail('Enter a valid email address.');
      if (!u.passHash || (await hashPw(String(a.password || ''), u.salt)) !== u.passHash) fail('That password is not right.', 401);
      if (email === u.email) fail('That is already your sign-in email.');
      if (db.users.some((x) => x.id !== u.id && x.email === email && x.active !== false)) fail('Another login already uses that email.');
      u.email = email;
      return { user: pubUser(u) };
    });
    def('auth.changePassword', 'any', true, async (ctx, a) => {
      const u = ctx.user;
      if (u.passHash && (await hashPw(String(a.current || ''), u.salt)) !== u.passHash) fail('Your current password is not right.', 401);
      if (String(a.password || '').length < 8) fail('Use a new password of at least 8 characters.');
      await setPassword(u, String(a.password));
      return { ok: true };
    });
    // Customer profile: name, mobile, email (password needed to change it),
    // ride preferences and the name for the chauffeur's sign.
    def('customer.saveProfile', ['customer'], true, async (ctx, a) => {
      const u = ctx.user;
      const name = str(a.name, 80);
      if (!name) fail('Enter your name.');
      const email = 'email' in a ? str(a.email, 120).toLowerCase() : u.email;
      if (email !== u.email) {
        if (!emailOk(email)) fail('Enter a valid email address.');
        if (u.passHash && (await hashPw(String(a.password || ''), u.salt)) !== u.passHash) fail('Enter your current password to change your email.', 401);
        if (db.users.some((x) => x.id !== u.id && x.email === email && x.companyId === u.companyId && x.active !== false)) fail('Another account here already uses that email.');
        u.email = email;
      }
      u.name = name;
      if ('phone' in a) u.phone = str(a.phone, 30);
      if (a.prefs) {
        const pr = a.prefs;
        u.prefs = { temp: TEMPS[pr.temp] ? pr.temp : '', music: MUSIC[pr.music] ? pr.music : '', quiet: !!pr.quiet && pr.quiet !== 'false', signName: str(pr.signName, 60) };
      }
      return { user: pubUser(u) };
    });
    // Takes the saved card off the profile. Rides already booked keep the card
    // they were booked with, for extras after the ride.
    def('customer.removeCard', ['customer'], true, (ctx) => {
      if (!ctx.user.card) fail('There is no saved card.');
      delete ctx.user.card;
      return { user: pubUser(ctx.user) };
    });
    def('auth.deleteAccount', 'any', true, async (ctx, a) => {
      const u = ctx.user;
      if (!u.passHash || (await hashPw(String(a.password || ''), u.salt)) !== u.passHash) fail('That password is not right.', 401);
      if (u.role === 'owner') fail('The platform owner account cannot be deleted here.');
      if (u.role === 'admin' && !db.users.some((x) => x.id !== u.id && x.companyId === u.companyId && x.role === 'admin' && x.active !== false))
        fail(`You are the only admin for ${ctx.company.name}. Add another admin first, or contact support to close the company.`);
      const open = db.trips.filter((t) => (u.role === 'customer' ? t.customerId === u.id : t.driverId === u.id) && ['confirmed', 'assigned', 'accepted', 'en_route', 'arrived', 'on_board'].includes(t.status));
      if (open.length) fail(u.role === 'customer' ? `You have ${open.length} upcoming ride${open.length === 1 ? '' : 's'} (${open.map((t) => t.ref).join(', ')}). Cancel ${open.length === 1 ? 'it' : 'them'} first, then delete your account.` : `You have ${open.length} upcoming trip${open.length === 1 ? '' : 's'}. Ask the office to reassign ${open.length === 1 ? 'it' : 'them'} first.`);
      const label = u.role === 'customer' ? 'Deleted customer' : u.role === 'driver' ? 'Deleted chauffeur' : 'Deleted user';
      const contacts = [u.email, u.phone].filter(Boolean);
      for (const t of db.trips) {
        if (u.role === 'customer' && t.customerId === u.id) {
          t.customerId = null;
          if (t.passengerEmail === u.email || t.passengerName === u.name) { t.passengerName = label; t.passengerPhone = ''; t.passengerEmail = ''; t.signName = ''; }
          if (t.rating) t.rating.by = label;
        }
        if (t.affiliate && t.affiliate.driver && t.driverId === u.id) t.affiliate.driver = { name: label, phone: '' };
      }
      for (const m of db.messages) if (contacts.includes(m.recipient)) { m.recipient = label; m.body = '[Removed when the account was deleted]'; }
      const gone = u.phone && phoneKey(u.phone);
      if (gone) for (const x of db.inbox || []) if (x.key === gone) { x.key = 'deleted'; x.phone = ''; x.body = '[Removed when the account was deleted]'; }
      for (const q of db.quotes || []) if (q.customerId === u.id || (q.contact && q.contact.email && q.contact.email === u.email)) { q.customerId = null; q.contact = { ...q.contact, name: label, phone: '', email: '' }; }
      for (const [tok, x] of Object.entries(db.sessions)) if (x.userId === u.id) delete db.sessions[tok];
      db.pushSubs = (db.pushSubs || []).filter((x) => x.userId !== u.id);
      if (u.role === 'customer') db.users = db.users.filter((x) => x.id !== u.id);
      else {
        // Staff and chauffeurs stay as a blank, switched-off record so past trips
        // and pay history still add up.
        Object.assign(u, { name: label, email: `deleted-${u.id}@deleted.invalid`, phone: '', photo: '', active: false, available: false, passHash: '', salt: '', licenseNumber: '', notes: '', card: null, prefs: null, deletedAt: now().toISOString() });
      }
      return { deleted: true };
    });

    // Customer
    def('customer.accounts', ['customer'], false, (ctx) => {
      const acc = findAccount(ctx.company, ctx.user.accountId);
      return acc && acc.active !== false ? [{ id: acc.id, name: acc.name, kind: acc.kind === 'family' ? 'family' : 'company', head: acc.headId === ctx.user.id, requirePo: !!acc.requirePo, reward: acc.reward === 'credit' ? 'credit' : 'discount', pct: acc.discountPct || 0 }] : [];
    });
    // Family account holder: the people on it, every ride on the bill, and the invoices.
    const headAccount = (ctx) => {
      const acc = findAccount(ctx.company, ctx.user.accountId);
      if (!acc || acc.kind !== 'family' || acc.headId !== ctx.user.id) fail('Only the account holder can see this.', 403);
      return acc;
    };
    def('customer.family', ['customer'], false, (ctx) => {
      const acc = headAccount(ctx), c = ctx.company;
      const rides = db.trips.filter((t) => t.accountId === acc.id && !t.officeDeleted).sort((x, y) => y.pickupAt.localeCompare(x.pickupAt)).slice(0, 300).map((t) => {
        const by = t.customerId && findUser(t.customerId);
        const inv = t.invoiceId && db.clientInvoices.find((i) => i.id === t.invoiceId);
        return { id: t.id, ref: t.ref, pickupAt: t.pickupAt, status: t.status, passenger: t.passengerName || '', bookedBy: by ? by.name : '', pickup: t.pickup, dropoff: t.dropoff || '', hours: t.hours || 0, vehicleType: t.vehicleType, total: t.status === 'cancelled' ? round2(t.cancelFee || (t.noShow && t.noShow.fee) || 0) : t.price.total, invoice: inv && inv.status !== 'void' ? inv.number : '' };
      });
      const invoices = db.clientInvoices.filter((i) => i.accountId === acc.id && i.status !== 'void').sort((x, y) => y.issuedAt.localeCompare(x.issuedAt)).map(invView)
        .map((i) => ({ id: i.id, number: i.number, issuedAt: i.issuedAt, dueAt: i.dueAt, from: i.from, through: i.through, total: i.total, rides: i.lines.length, status: i.status, overdue: i.overdue, payUrl: i.payUrl }));
      const ub = unbilled(acc);
      return {
        account: { id: acc.id, name: acc.name, billingEmail: acc.billingEmail || ctx.user.email, autoInvoice: !!acc.autoInvoice, terms: acc.terms },
        members: db.users.filter((u) => u.accountId === acc.id && u.role === 'customer').map((u) => ({ id: u.id, name: u.name, email: u.email, head: u.id === acc.headId, hasLogin: !!u.passHash })).sort((x, y) => (y.head - x.head) || x.name.localeCompare(y.name)),
        rides, invoices, unbilledTotal: round2(ub.reduce((s, t) => s + t.price.total, 0)), unbilledCount: ub.length,
      };
    });
    def('customer.familyMember', ['customer'], true, (ctx, a) => {
      const acc = headAccount(ctx), c = ctx.company;
      if (a.remove) {
        const u = db.users.find((x) => x.id === a.remove && x.accountId === acc.id && x.role === 'customer');
        if (!u) fail('Not found.', 404);
        if (u.id === acc.headId) fail("You can't remove yourself. Ask the office to change the account holder.");
        delete u.accountId;
        return { removed: true };
      }
      const email = str(a.email, 120).toLowerCase(), name = str(a.name, 80);
      if (!name) fail('Enter their name.');
      if (!emailOk(email)) fail('Enter their email.');
      let u = db.users.find((x) => x.companyId === c.id && x.email === email);
      if (u && u.role !== 'customer') fail('That email belongs to a staff login.');
      if (u && u.accountId === acc.id) fail(`${u.name} is already on the account.`);
      if (u && u.accountId) fail(`${u.name} is on another account. Ask ${c.name} to move them.`);
      if (u && u.agent) fail('That email is a travel agent login.');
      if (!u) { u = { id: id('usr'), role: 'customer', companyId: c.id, email, name, phone: str(a.phone, 30), active: true, createdAt: now().toISOString() }; db.users.push(u); }
      u.accountId = acc.id;
      familyInvite(c, acc, u);
      return { id: u.id, name: u.name, email: u.email, head: false, hasLogin: !!u.passHash };
    });
    // A customer who isn't on a company account asks the office to set up
    // business rides: the office approves it under Customers > Company accounts.
    def('customer.bizRequest', ['customer'], true, (ctx, a) => {
      const u = ctx.user, c = ctx.company;
      if (u.agent) fail('Travel agents book for clients from their own login.');
      if (findAccount(c, u.accountId)) fail('You are already set up for business rides.');
      const company = str(a.company, 80);
      if (!company) fail('Enter your company name.');
      const email = str(a.billingEmail, 120).toLowerCase();
      if (!emailOk(email)) fail('Enter the email where invoices should go.');
      const stamp = now().toISOString();
      u.bizRequest = { company, billingEmail: email, phone: str(a.phone, 30), taxId: str(a.taxId, 30), note: str(a.note, 300), at: stamp, status: 'pending' };
      const office = officeEmail(c);
      if (office) db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: '', at: stamp, recipient: office, channel: 'email', kind: 'biz_request',
        body: [`${u.name} asked to book business rides.`, '', `Company: ${company}`, `Invoices to: ${email}`, `Phone: ${u.bizRequest.phone || '-'}`, `Tax ID / EIN: ${u.bizRequest.taxId || '-'}`, `Booker: ${u.name} (${u.email})`, ...(u.bizRequest.note ? ['', `Note: ${u.bizRequest.note}`] : []), '', 'Open Customers > Company accounts to approve it.'].join('\n') });
      return { user: pubUser(u) };
    });
    // The booker's credit from business rides, and what earned or used it.
    def('customer.credit', ['customer'], false, (ctx) => {
      const acc = findAccount(ctx.company, ctx.user.accountId);
      const c = ctx.user.credit || { balance: 0, log: [] };
      const cfg = rwCfg(ctx.company), u = ctx.user;
      if (cfg.referOn && !u.agent && !u.refCode) ctx.dirty = true;
      const rides = (u.rewards && u.rewards.rides) || 0;
      return { balance: c.balance, log: c.log.slice(0, 50).map(clone), account: acc && acc.active !== false && acc.reward === 'credit' ? { name: acc.name, pct: acc.discountPct || 0 } : null,
        rewards: cfg.on && !u.agent && cfg.every > 0 && cfg.amount > 0 ? { every: cfg.every, amount: cfg.amount, rides, toGo: cfg.every - (rides % cfg.every) } : null,
        refer: cfg.referOn && !u.agent ? { link: refLink(ctx.company, u), code: refCodeOf(u), forNew: cfg.referNew, forYou: cfg.referFriend, joined: db.users.filter((x) => x.referredBy && x.referredBy.userId === u.id).length, rode: db.users.filter((x) => x.referredBy && x.referredBy.userId === u.id && x.referredBy.rewarded).length } : null };
    });
    // The booking page shows who invited a new rider and the welcome credit.
    def('public.refInfo', 'public', false, (ctx, a) => {
      const c = companyBySlug(a.slug), r = referrerFor(c, a.code), cfg = rwCfg(c);
      return r ? { name: String(r.name || '').split(' ')[0], amount: cfg.referNew } : null;
    });
    def('customer.quote', ['customer'], false, (ctx, a) => { const b = { ...(a.booking || {}), priceOverride: null, adjustment: null }; return { ...quoteFor(ctx.company, b, ctx.user), flight: flightPreview(ctx.company, b), landing: landingPreview(ctx.company, b) }; });
    def('customer.book', ['customer'], true, (ctx, a) => {
      const agent = ctx.user.agent;
      const payByPassenger = !!(agent && (a.booking || {}).payBy === 'passenger');
      if (agent) {
        const x = a.booking || {};
        if (!str(x.passengerName)) fail("Enter your client's name.");
        if (!str(x.passengerPhone) && !str(x.passengerEmail)) fail("Enter your client's mobile or email so the chauffeur can reach them.");
        if (payByPassenger && !cardsOn(ctx.company)) fail(`${ctx.company.name} doesn't take cards online. Choose another way to pay.`);
      }
      const [b, rb] = bookingPair(ctx.company, a.booking || {});
      // Online bookings to the airport need the departing flight, so a pickup at the destination can be set up.
      if (b.service !== 'hourly' && isAirport(b.dropoff) && !isAirport(b.pickup) && !b.flight) fail('Rides to the airport need your departing flight number, for example AS 330.');
      checkNotice(ctx.company, b.pickupAt);
      const mb = moreBookings(ctx.company, a.booking || {}, b);
      for (const x of mb) checkNotice(ctx.company, x.pickupAt);
      const plan = repeatPlan(ctx.company, b, a.booking || {});
      const agreed = agreeTerms(ctx.company, a.booking || {}, ctx.user.name);
      if (agreed) { b.termsAgreed = agreed; if (rb) rb.termsAgreed = agreed; }
      if (b.accountId && b.accountId !== ctx.user.accountId) fail("You can't bill that company account.");
      // Card on file: typed here in the demo; with Stripe it's saved on Stripe's page right after booking.
      // Cash: chosen by the customer, or the only way when the company takes no cards.
      const cash = !b.accountId && cashOn(ctx.company) && (!!(a.booking || {}).payCash || !cardsOn(ctx.company));
      if ((a.booking || {}).payCash && !cashOn(ctx.company)) fail(`${ctx.company.name} doesn't take cash. Choose card.`);
      const cardIn = a.card || (a.booking || {}).card;
      const card = cardIn && !cash && !payByPassenger && payMode === 'demo' && !b.accountId && cardsOn(ctx.company) ? demoCard(cardIn, ctx.user.name) : null;
      if (!card && !cash && !payByPassenger && !ctx.user.card && !b.accountId && cardsOn(ctx.company) && payMode === 'demo') fail(`Add a card. ${chargeNote(ctx.company)}.`);
      if (card) ctx.user.card = card;
      if (cash) { b.payCash = true; if (rb) rb.payCash = true; for (const x of mb) x.payCash = true; }
      const wantsLanding = !!((a.booking || {}).landing && a.booking.landing.on);
      const t = newTrip(ctx.company, b, ctx.user, 'online', ctx.user.name, (a.booking || {}).promoCode, wantsLanding || mb.length > 0);
      let r = null;
      if (rb) { r = newTrip(ctx.company, { ...rb, returnOf: t.id }, ctx.user, 'online', ctx.user.name, ''); linkReturn(t, r); }
      const lt = wantsLanding ? landingTrip(ctx.company, t, a.booking, ctx.user, 'online', ctx.user.name) : null;
      const more = bookMore(ctx.company, t, mb, ctx.user, 'online', ctx.user.name);
      if (lt || more.length) notify(t, 'booked');
      const reps = bookRepeats(ctx.company, a.booking || {}, plan, t, r, ctx.user, 'online', ctx.user.name);
      if (cash) for (const x of [t, r, lt, ...more, ...reps]) if (x) payCash(x);
      if (agent) agentBooked(ctx, [t, r, lt, ...more, ...reps].filter(Boolean), payByPassenger);
      else { const src = cleanSrc(a.src); if (src) for (const x of [t, r, lt, ...more, ...reps]) if (x) x.src = src; }
      payStep(t); if (r) payStep(r); if (lt) payStep(lt); more.forEach(payStep); reps.forEach(payStep);
      // Remember how they like to ride for next time (an agent's clients differ).
      if (!agent) ctx.user.prefs = { ...b.prefs, signName: b.signName || (ctx.user.prefs && ctx.user.prefs.signName) || '' };
      // Nationwide site: send it to a company in the pickup city right away.
      if (ctx.company.house) sweepAutoFarm(ctx.company);
      return { ...tripView(t), returnTrip: r ? tripView(r) : null, landingTrip: lt ? tripView(lt) : null, moreTrips: more.map(tripView), repeats: reps.filter((x) => !x.returnOf).length };
    });
    // Booking without an account: the guest types their name, mobile and email.
    // The ride goes under a customer record for that email (made if new), but a
    // card already saved there is never used: the guest gives their own. The
    // usual confirmation goes out, plus an email to set up a login.
    def('public.guestBook', 'public', true, (ctx, a) => {
      const c = companyBySlug(a.slug);
      const email = str(a.email, 120).toLowerCase();
      const name = str(a.name, 80);
      if (!name) fail('Enter your name.');
      if (name.split(/\s+/).length < 2) fail('Enter the passenger name, first and last.');
      if (str(a.phone, 40).replace(/\D/g, '').length < 10) fail('Enter the passenger mobile number with the area code.');
      if (!emailOk(email)) fail('Enter your email so we can send your confirmation.');
      let u = db.users.find((x) => x.email === email && x.companyId === c.id && x.role === 'customer');
      if (u && u.active === false) fail('This email belongs to a closed account. Use another email.');
      if (u && u.agent) fail('That email is a travel agent login. Sign in to book.');
      const isNew = !u;
      if (isNew) { u = { id: id('usr'), role: 'customer', companyId: c.id, email, name, phone: str(a.phone, 30), active: true, guest: true, createdAt: now().toISOString() }; db.users.push(u); }
      else if (!u.phone && str(a.phone)) u.phone = str(a.phone, 30);
      const saved = u.card, savedPrefs = u.prefs;
      u.card = null;
      // A first-time business traveller: the ride is paid by card now and the
      // office gets a request to open a company account (as customer.bizRequest).
      const gb = (a.booking || {}).guestBiz || null;
      const bizCo = gb ? str(gb.company, 80) : '';
      if (gb && !bizCo) fail('Enter your company name, or choose Personal.');
      const bizMail = gb ? (str(gb.billingEmail, 120).toLowerCase() || email) : '';
      if (gb && !emailOk(bizMail)) fail('Enter a valid email for invoices, or leave it blank.');
      const booking = { ...(a.booking || {}), passengerName: str((a.booking || {}).passengerName) || name, passengerPhone: str((a.booking || {}).passengerPhone) || str(a.phone, 30), accountId: '' };
      // A new rider with a friend's invite: the welcome credit comes off this first ride.
      if (isNew && a.ref && applyReferral(c, u, a.ref)) booking.useCredit = true;
      // guestBiz stays on the booking: cleanBooking turns it into trip.business, so the business discount applies.
      const bookedFrom = now().toISOString();
      let res;
      try { res = M['customer.book'].fn({ ...ctx, user: u, company: c }, { ...a, booking }); }
      catch (e) { u.card = saved; if (isNew) db.users.splice(db.users.indexOf(u), 1); throw e; }
      // The guest's card stays on their rides only; an existing customer keeps theirs.
      if (!isNew) { u.card = saved; u.prefs = savedPrefs; }
      if (bizCo) {
        const business = { company: bizCo, po: str(gb.po, 60) };
        // Every ride from this booking: the main one, a return and any added rides.
        for (const t of db.trips) if (t.id === res.id || (t.customerId === u.id && t.createdAt >= bookedFrom)) {
          t.business = business;
          // The office email was written before the ride was marked business: write it again.
          const om = db.messages.find((m) => m.tripId === t.id && m.kind === 'office_new' && !m.delivery);
          if (om) om.body = officeNewText(t, c);
        }
        if (!findAccount(c, u.accountId) && !(u.bizRequest && u.bizRequest.status === 'pending')) {
          const stamp = now().toISOString();
          u.bizRequest = { company: bizCo, billingEmail: bizMail, phone: str(a.phone, 30), note: business.po ? `PO or cost center: ${business.po}` : '', at: stamp, status: 'pending', fromBooking: res.ref || '' };
          const office = officeEmail(c);
          if (office) db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: '', at: stamp, recipient: office, channel: 'email', kind: 'biz_request',
            body: [`${name} booked ${res.ref || 'a ride'} as a business traveller and would like a company account.`, '', `Company: ${bizCo}`, `Invoices to: ${bizMail}`, `Phone: ${u.phone || '-'}`, `Booker: ${name} (${email})`, ...(business.po ? [`PO or cost center: ${business.po}`] : []), '', 'Open Customers > Company accounts to approve it. This first ride is paid by card.'].join('\n') });
        }
      }
      let accountEmail = false;
      if (!u.passHash) {
        // Account made for a new online customer: the email says how to sign in (Dawit 2026-12-13).
        const site = c.domain ? `https://${c.domain}` : `${(opts.publicUrl || 'https://limorelay.com/').replace(/#.*$/, '').replace(/\/?$/, '/')}book/${c.slug}`;
        mailUser(u, c.id, 'login', [`Hi ${name.split(' ')[0]},`, '', `Thanks for booking with ${c.name}. Your ride ${res.ref} is booked.`, '', `We made a ${c.name} account for you. With it you can see your rides, change a booking and book faster next time.`, '',
          'Your login details:', `Sign-in email: ${u.email}`, 'Password: you choose it yourself. We never send a password by email.', '',
          'How to log in:', `1. Open this link and choose a password (the link works for ${WELCOME_DAYS} days): ${loginLink(u, 'welcome')}`, `2. After that, go to ${site} at any time and press "Sign in".`, '3. Enter your sign-in email and the password you chose.', '',
          `Forgot the password later? Press "Forgot password" on the sign-in page.${c.phone ? ` Questions? Call ${c.phone}.` : ''}`].join('\n'));
        accountEmail = true;
      }
      return { ...res, guest: true, email, accountEmail, hasAccount: !!u.passHash };
    });
    // A travel agent's booking: the ride carries who booked it and the
    // commission rate at the time. The passenger gets the usual texts; the
    // agent gets an email copy. "Passenger pays" sends the client a card link
    // instead of using the agent's card.
    // A ride paid in cash to the office: no card is taken or charged; the office marks it paid.
    function payCash(t) {
      if (t.payment.status === 'paid') return;
      t.payment = { ...t.payment, method: 'cash', status: 'unpaid' };
      delete t.cardToken; delete t.card;
    }
    function agentBooked(ctx, trips, payByPassenger) {
      const u = ctx.user, c = ctx.company;
      for (const t of trips) {
        t.agent = { id: u.id, name: u.name, agency: u.agent.agency, pct: agentPct(u), payBy: payByPassenger ? 'passenger' : 'agent' };
        if (payByPassenger && onFile(t)) {
          delete t.card;
          if (t.series && t.series.n > 1) continue; // the first ride's link covers the series
          const to = t.passengerPhone || t.passengerEmail;
          db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: to, channel: t.passengerPhone ? 'sms' : 'email',
            body: `${c.name}: ${u.name} of ${u.agent.agency} booked ride ${t.ref} for you, ${fmtLocal(t.pickupAt, c, true)}. Please add a card for it. ${chargeNote(c)}: ${cardUrl(t)}` });
          log(t, 'card_link', u.name, `Card link sent to ${to}`);
        }
      }
      const t = trips[0];
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: u.email, channel: 'email', kind: 'agent',
        body: `${c.name}: booked ${trips.map((x) => x.ref).join(', ')} for ${t.passengerName}, ${fmtLocal(t.pickupAt, c, true)} from ${t.pickup}${t.dropoff ? ` to ${t.dropoff}` : ''}. Total $${money(trips.reduce((s2, x) => s2 + x.price.total, 0))}${payByPassenger ? ', paid by the passenger (we sent them a card link)' : ''}.${t.agent.pct ? ` Your commission: ${t.agent.pct}% of the ride price once completed.` : ''}` });
    }
    // The agent's clients, from past bookings, for quick re-booking.
    def('customer.clients', ['customer'], false, (ctx) => {
      const seen = new Map();
      for (const t of db.trips.filter((x) => x.customerId === ctx.user.id && x.agent).sort((x, y) => y.createdAt.localeCompare(x.createdAt))) {
        const k = (t.passengerName || '').toLowerCase();
        if (!k || seen.has(k)) continue;
        seen.set(k, { name: t.passengerName, phone: t.passengerPhone || '', email: t.passengerEmail || '', trips: 0, last: t.pickupAt });
      }
      for (const t of db.trips) if (t.customerId === ctx.user.id && t.agent) { const x = seen.get((t.passengerName || '').toLowerCase()); if (x) x.trips++; }
      return [...seen.values()];
    });
    function commissionRows(trips) {
      const months = {};
      for (const t of trips) {
        const m = t.pickupAt.slice(0, 7);
        const x = months[m] = months[m] || { month: m, trips: 0, sales: 0, commission: 0, paid: 0, owed: 0 };
        if (t.status !== 'completed') continue;
        const cm = commissionOf(t);
        x.trips++; x.sales = round2(x.sales + ((t.price && t.price.subtotal) || 0)); x.commission = round2(x.commission + cm);
        if (t.agent.paidAt) x.paid = round2(x.paid + cm); else x.owed = round2(x.owed + cm);
      }
      return Object.values(months).sort((x, y) => y.month.localeCompare(x.month));
    }
    def('customer.commission', ['customer'], false, (ctx) => {
      if (!ctx.user.agent) fail('Only travel agent accounts earn commission.', 403);
      const trips = db.trips.filter((t) => t.customerId === ctx.user.id && t.agent);
      const rows = commissionRows(trips);
      const upcoming = trips.filter((t) => !['completed', 'cancelled'].includes(t.status));
      return { pct: agentPct(ctx.user), on: ctx.user.agent.commissionOn !== false, months: rows, owed: round2(rows.reduce((s2, r) => s2 + r.owed, 0)), paid: round2(rows.reduce((s2, r) => s2 + r.paid, 0)),
        upcoming: upcoming.length, upcomingEstimate: round2(upcoming.reduce((s2, t) => s2 + ((t.price && t.price.subtotal) || 0) * (t.agent.pct || 0) / 100, 0)) };
    });
    // Office: every travel agent, what they booked, and commission owed.
    def('dispatch.agents', STAFF, false, (ctx) => ({
      cfg: agentCfg(ctx.company),
      agents: db.users.filter((u) => u.companyId === ctx.company.id && u.role === 'customer' && u.agent).map((u) => {
        const trips = db.trips.filter((t) => t.customerId === u.id && t.agent);
        const rows = commissionRows(trips);
        return { ...pubUser(u), agency: u.agent.agency, since: u.agent.since, pct: agentPct(u), customPct: u.agent.commissionPct != null, commissionOn: u.agent.commissionOn !== false,
          trips: trips.filter((t) => t.status !== 'cancelled').length, upcoming: trips.filter((t) => !['completed', 'cancelled'].includes(t.status)).length,
          sales: round2(rows.reduce((s2, r) => s2 + r.sales, 0)), owed: round2(rows.reduce((s2, r) => s2 + r.owed, 0)), paid: round2(rows.reduce((s2, r) => s2 + r.paid, 0)),
          clients: new Set(trips.map((t) => (t.passengerName || '').toLowerCase())).size, last: trips.map((t) => t.pickupAt).sort().pop() || null };
      }).sort((x, y) => y.owed - x.owed || y.trips - x.trips),
    }));
    def('dispatch.saveAgent', ['admin'], true, (ctx, a) => {
      const u = db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.agent);
      if (!u) fail('Travel agent not found.', 404);
      if ('commissionPct' in a) {
        if (a.commissionPct === '' || a.commissionPct == null) delete u.agent.commissionPct;
        else { const n = num(a.commissionPct, NaN); if (!(n >= 0 && n <= 30)) fail('Commission must be between 0 and 30%.'); u.agent.commissionPct = round2(n); }
      }
      if ('commissionOn' in a) u.agent.commissionOn = !!a.commissionOn;
      if (a.agency !== undefined && str(a.agency)) u.agent.agency = str(a.agency, 80);
      return pubUser(u);
    });
    def('dispatch.saveAgentCfg', ['admin'], true, (ctx, a) => {
      const n = num(a.commissionPct, NaN);
      if (!(n >= 0 && n <= 30)) fail('Commission must be between 0 and 30%.');
      ctx.company.agents = { commissionPct: round2(n), on: a.on !== false };
      return agentCfg(ctx.company);
    });
    // Mark an agent's commission paid for every finished ride up to a month.
    def('dispatch.payCommission', ['admin'], true, (ctx, a) => {
      const u = db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.agent);
      if (!u) fail('Travel agent not found.', 404);
      const through = /^\d{4}-\d{2}$/.test(a.through || '') ? a.through : monthKey(now());
      let n = 0, amt = 0;
      for (const t of db.trips) if (t.customerId === u.id && t.agent && t.status === 'completed' && !t.agent.paidAt && t.pickupAt.slice(0, 7) <= through && commissionOf(t) > 0) { t.agent.paidAt = now().toISOString(); t.agent.paidBy = ctx.user.name; n++; amt += commissionOf(t); }
      if (!n) fail('No unpaid commission up to that month.');
      return { trips: n, amount: round2(amt) };
    });
    def('customer.trips', ['customer'], false, (ctx) => {
      if (monitorFlights(ctx.company)) ctx.dirty = true;
      return db.trips.filter((t) => t.customerId === ctx.user.id && !t.hiddenByCustomer).sort((x, y) => y.pickupAt.localeCompare(x.pickupAt))
        .map((t) => (['assigned', 'accepted', 'en_route', 'arrived', 'on_board'].includes(t.status) ? withPhoto(tripView(t), t) : tripView(t)))
        .map((v) => (bridgeOn() && v.driver ? { ...v, driver: { ...v.driver, phone: '' } } : v));
    });
    // Delete a finished or cancelled ride from the customer's own list. The
    // company keeps the trip for its records, invoices and payments.
    def('customer.sendReceipt', ['customer'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      return sendReceipt(t, a.email || ctx.user.email, ctx.user.name);
    });
    def('customer.hideTrip', ['customer'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (!['completed', 'cancelled'].includes(t.status)) fail('Only past or cancelled rides can be deleted.');
      t.hiddenByCustomer = now().toISOString();
      return { ok: true };
    });
    // The customer changes their own ride (until policy.editHours before pickup).
    // preview: true returns the new price without saving. On save the card is
    // charged or refunded the difference when the fare was already paid, the
    // passenger gets a new confirmation and the office an email.
    const EDITABLE = ['pickupAt', 'pickup', 'dropoff', 'hours', 'service', 'passengers', 'bags', 'vehicleType', 'flight', 'notes', 'childSeats', 'boosterSeats', 'meetGreet', 'signName', 'passengerName', 'passengerPhone', 'stopList', 'stopWaits'];
    def('customer.editTrip', ['customer'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id && !x.hiddenByCustomer);
      if (!t) fail('Trip not found.', 404);
      return editTrip(ctx, t, a, false);
    });
    // The phone agent changes rides like the office does: past the online
    // change window, down to the company's minimum notice.
    function editTrip(ctx, t, a, byAgent) {
      const et = editTerms(t);
      if (!et.open && !(byAgent && now() < new Date(t.pickupAt) && ['confirmed', 'assigned', 'accepted'].includes(t.status) && !t.invoiceId)) fail(et.why);
      if (byAgent && t.farmout && !t.farmout.outside) fail(`This ride is being driven by a partner company. Send the change to the office with request_change.`);
      const x = a.booking || {}, patch = {};
      for (const k of EDITABLE) if (k in x) patch[k] = x[k];
      if (t.agent && 'passengerName' in patch && !str(patch.passengerName)) fail("Enter your client's name.");
      const b = cleanBooking(ctx.company, { ...t, ...patch });
      if ('signName' in patch) b.signName = str(patch.signName, 60);
      const h = byAgent ? dcfg(ctx.company).minNoticeHours || 0 : et.hours;
      if (new Date(b.pickupAt).getTime() < now().getTime() + h * 3600e3 - 60e3) fail(byAgent ? `The new pickup must be at least ${h} hours from now.` : `Online changes need the new pickup at least ${h} hours away. For a sooner pickup, call ${ctx.company.name}${ctx.company.phone ? ` at ${ctx.company.phone}` : ''}.`);
      const tt = { ...clone(t), ...b };
      const price = priceFor(ctx.company, tt, tt.priceCtx);
      const diff = round2(price.total - t.price.total);
      if (a.preview) return { price, diff, fareCharged: onFile(t) && payState(t).fare };
      const show = (o) => ({ type: o.service === 'hourly' ? `By the hour, ${o.hours} h` : 'Transfer', when: fmtLocal(o.pickupAt, ctx.company, true), pickup: o.pickup, dropoff: o.service === 'hourly' ? (o.dropoff || 'As directed') : o.dropoff, flight: o.flight, vehicle: o.vehicleType, pax: String(o.passengers), bags: String(o.bags || 0), seats: String(o.childSeats || 0), boosters: String(o.boosterSeats || 0), mg: o.meetGreet ? 'Yes' : 'No', name: o.passengerName, phone: o.passengerPhone, stops: (o.stopList || []).join('; '), notes: o.notes });
      const before = show(t), oldPick = t.pickupAt, oldType = t.vehicleType, oldTotal = t.price.total;
      Object.assign(t, b);
      if (t.pickupAt !== oldPick) t.scheduledPickupAt = t.pickupAt;
      const after = show(t);
      const LABELS = { type: 'Type of ride', when: 'Pickup Date and Time', pickup: 'Pickup Address', dropoff: 'Destination', flight: 'Flight', vehicle: 'Vehicle', pax: 'Passengers', bags: 'Bags', seats: 'Car seats', boosters: 'Booster seats', mg: 'Meet and greet', name: 'Passenger', phone: 'Cellphone', stops: 'Stops', notes: 'Notes' };
      const changed = Object.keys(LABELS).filter((k) => (before[k] || '') !== (after[k] || '')).map((k) => [LABELS[k], before[k], after[k]]);
      if (!changed.length) fail('Nothing was changed.');
      // A new time or vehicle goes back to dispatch for a chauffeur.
      if (t.driverId && (t.pickupAt !== oldPick || t.vehicleType !== oldType)) {
        log(t, 'unassigned', ctx.user.name, 'Ride changed by the customer');
        t.driverId = null; t.vehicleId = null; t.offer = null; t.status = 'confirmed';
        t.needsDriver = { at: now().toISOString(), why: 'Customer changed the ride' }; t.passedBy = [];
      } else if (t.pickupAt !== oldPick && t.status === 'confirmed') { t.needsDriver = null; t.passedBy = []; }
      reprice(t, 'customer');
      if (t.flight) checkFlight(t, false);
      log(t, 'edited', ctx.user.name, changed.map(([l]) => l).join(', ') + (t.price.total !== oldTotal ? ` · price ${money(oldTotal)} → ${money(t.price.total)}` : ''));
      // The fare is already on the card: charge or refund the difference now.
      if (onFile(t) && cardsOn(ctx.company)) {
        const s = payState(t);
        if (s.fare && !s.pending) {
          if (s.balance > 0.004 && t.card) queueCharge(t, 'extra', s.balance, ctx.user.name);
          else if (s.balance < -0.004) queueRefund(t, -s.balance, ctx.user.name);
        } else payStep(t);
      }
      const put = (recipient, channel, body, kind) => db.messages.unshift({ id: id('msg'), companyId: t.companyId, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient, channel, body, ...(kind ? { kind } : {}) });
      const mail = (() => { const body = msgText(t, 'confirm_email'), note = 'Your booking has been changed. Here are the new details.'; const m = body.match(/^(\s*(dear|hi|hello)\b[^\n]*\n)/i); return (m ? m[1] + '\n' + note + '\n' + body.slice(m[1].length) : note + '\n\n' + body) + confirmFooter(t); })();
      if (t.passengerEmail) put(t.passengerEmail, 'email', mail, 'changed');
      if (t.passengerPhone && t.smsOk !== false) put(t.passengerPhone, 'sms', msgText(t, 'confirm_sms'));
      if (t.agent && ctx.user.email && ctx.user.email !== t.passengerEmail) put(ctx.user.email, 'email', mail, 'changed');
      const office = officeEmail(ctx.company);
      if (office && cmsg(ctx.company).officeNew) put(office, 'email', officeChangedText(t, changed), 'office_changed');
      return { trip: tripView(t), diff: round2(t.price.total - oldTotal), changed: changed.map(([l]) => l) };
    }
    def('customer.cancel', ['customer'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (!['confirmed', 'assigned', 'accepted'].includes(t.status)) fail('This trip is already under way. Call the office to change it.');
      const ct = cancelTerms(t);
      if (!str(a.reason, 300).trim()) fail('Write the reason for cancelling.');
      if (ct.fee > 0 && !a.acceptFee) fail(`Free cancellation ended ${fmtLocal(ct.freeUntil, ctx.company, true)}. Cancelling now has a $${money(ct.fee)} fee.`, 409);
      t.status = 'cancelled';
      if (ct.fee > 0) t.cancelFee = ct.fee;
      const cx = setCancel(t, t.agent && t.agent.id === ctx.user.id ? 'Travel agent' : 'Passenger', ctx.user.name, a.reason, true);
      log(t, 'cancelled', ctx.user.name, [cancelNote(cx), ct.fee > 0 ? `Late cancellation, fee $${money(ct.fee)}` : ''].filter(Boolean).join('. '));
      notify(t, 'cancelled');
      officeCancelMail(t);
      payStep(t);
      return tripView(t);
    });
    // Cancel this ride and the rest of its repeating series. Late rides (inside
    // the free cancellation time) carry the usual fee once accepted.
    function cancelSeries(t, by, fees, quietName, who, reason, staff) {
      const rest = seriesRest(t);
      if (!rest.length) fail('There are no upcoming rides left in this series.');
      for (const x of rest) {
        const ct = cancelTerms(x);
        if (fees && ct.fee > 0) x.cancelFee = ct.fee;
        x.status = 'cancelled'; x.offer = null; x.needsDriver = null;
        const cx = who ? setCancel(x, who, by, reason, false, staff) : null;
        log(x, 'cancelled', by, `Repeating ride cancelled from ${t.ref} on${cx ? `. ${cancelNote(cx)}` : ''}${x.cancelFee ? `. Late cancellation, fee $${money(x.cancelFee)}` : ''}`);
        payStep(x);
      }
      const c = findCompany(t.companyId), to = t.passengerPhone || t.passengerEmail, n = rest.filter((x) => !x.returnOf).length;
      if (to) db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: to, channel: t.passengerPhone ? 'sms' : 'email', kind: 'series',
        body: `${c.name}: your repeating ride is cancelled from ${fmtLocal(t.pickupAt, c, true)} on (${n} ride${n === 1 ? '' : 's'}).` });
      return rest;
    }
    def('customer.cancelSeries', ['customer'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id);
      if (!t || !t.series) fail('Trip not found.', 404);
      const fee = seriesRest(t).reduce((n, x) => n + cancelTerms(x).fee, 0);
      if (!str(a.reason, 300).trim()) fail('Write the reason for cancelling.');
      if (fee > 0 && !a.acceptFee) fail(`Some of these rides are inside the free cancellation time. Cancelling them has $${money(fee)} in fees.`, 409);
      const rest = cancelSeries(t, ctx.user.name, true, false, t.agent && t.agent.id === ctx.user.id ? 'Travel agent' : 'Passenger', a.reason);
      officeCancelMail(rest[0] || t, `Repeating ride: ${rest.length} ride${rest.length === 1 ? '' : 's'} cancelled from ${t.ref} on.`);
      return rest.length;
    });
    def('dispatch.cancelSeries', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      if (!t.series) fail('This ride does not repeat.');
      if (!CANCEL_WHO.includes(a.cancelBy)) fail('Choose who is cancelling.');
      if (!str(a.reason, 300).trim()) fail('Write the reason for cancelling.');
      return cancelSeries(t, ctx.user.name, !!a.keepFee, false, a.cancelBy, a.reason, true).length;
    });
    // Demo payment. In production this becomes a Stripe Checkout session on
    // the company's connected account; the webhook then marks the trip paid.
    def('customer.pay', ['customer'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (t.status === 'cancelled') fail('This trip was cancelled.');
      if (t.payment.status === 'paid') fail('This trip is already paid.');
      if (t.accountId) fail('This trip is billed to your company account.');
      if (onFile(t)) fail('This trip goes on your saved card automatically.');
      if (payMode !== 'demo') fail(payMode !== 'off' ? 'Card payments open a secure payment page. Reload and tap Pay again.' : `Online card payment isn't set up yet. Call ${ctx.company.name} to pay.`);
      t.payment = { status: 'paid', method: 'card', paidAt: now().toISOString(), last4: str(a.last4, 4) || '4242' };
      return tripView(t);
    });
    def('customer.saveCard', ['customer'], true, (ctx, a) => {
      if (payMode !== 'demo') fail(payMode !== 'off' ? 'Cards are saved on a secure payment page. Reload and try again.' : "Card payments aren't set up yet.");
      saveCustomerCard(ctx.user, demoCard(a, ctx.user.name));
      return pubUser(ctx.user);
    });
    def('customer.rate', ['customer'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (t.status !== 'completed') fail('You can rate a trip once it is completed.');
      const stars = Math.round(num(a.stars, 0));
      if (!(stars >= 1 && stars <= 5)) fail('Choose 1 to 5 stars.');
      t.rating = { stars, comment: str(a.comment, 400), at: now().toISOString() };
      return tripView(t);
    });

    // Driver
    def('marketing.overview', ['admin'], false, (ctx) => {
      const c = ctx.company, mine = db.campaigns.filter((x) => x.companyId === c.id);
      return {
        address: mkAddress(c),
        tags: [...new Set(db.users.filter((u) => u.companyId === c.id && u.role === 'customer').flatMap((u) => u.tags || []))].sort().map((t) => ({ tag: t, count: mkAudience(c, 'tag:' + t).length })),
        reviewUrl: cmsg(c).reviewUrl || '',
        sms: { all: mkAudience(c, 'all', 'sms').length, rode30: mkAudience(c, '30d', 'sms').length, recent: mkAudience(c, '12m', 'sms').length, lapsed: mkAudience(c, 'lapsed', 'sms').length, tags: Object.fromEntries([...new Set(db.users.filter((u) => u.companyId === c.id && u.role === 'customer').flatMap((u) => u.tags || []))].map((t) => [t, mkAudience(c, 'tag:' + t, 'sms').length])), price: textPlan().perText || 0.05 },
        lists: (c.savedLists || []).map((l) => ({ id: l.id, name: l.name, count: mkAudience(c, 'list:' + l.id).length, sms: mkAudience(c, 'list:' + l.id, 'sms').length })),
        audience: { all: mkAudience(c, 'all').length, rode30: mkAudience(c, '30d').length, recent: mkAudience(c, '12m').length, lapsed: mkAudience(c, 'lapsed').length, unsubscribed: db.users.filter((u) => u.companyId === c.id && u.role === 'customer' && u.noMarketing).length },
        seasons: SEASONS.map((sn) => { const last = mine.filter((x) => x.seasonKey === sn.key && x.status !== 'draft').sort((a, b) => String(b.sentAt || b.createdAt).localeCompare(String(a.sentAt || a.createdAt)))[0]; return { key: sn.key, name: sn.name, subject: sn.subject, body: sn.body, ...seasonNext(sn), lastSent: last ? (last.sentAt || last.createdAt) : null }; }).sort((a, b) => a.sendOn.localeCompare(b.sendOn)),
        campaigns: mine.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(campView),
      };
    });
    def('marketing.settings', ['admin'], true, (ctx, a) => {
      const addr = str(a.address, 200);
      if (addr.length < 10) fail('Enter your business mailing address: street, city, state and ZIP.');
      ctx.company.marketing = { ...(ctx.company.marketing || {}), address: addr };
      return { address: addr };
    });
    def('marketing.save', ['admin'], true, (ctx, a) => {
      const channel = a.channel === 'sms' ? 'sms' : 'email';
      const subject = channel === 'sms' ? str(a.subject || a.name || 'Text message', 120) : str(a.subject, 120).replace(/\s+/g, ' '), body = String(a.body == null ? '' : a.body).replace(/\r/g, '').trim().slice(0, channel === 'sms' ? 300 : 4000);
      if (channel === 'email' && subject.length < 4) fail('Enter the email subject.');
      if (body.length < (channel === 'sms' ? 10 : 20)) fail(channel === 'sms' ? 'Write the text.' : 'Write the email text.');
      const audience = ['30d', '12m', 'lapsed'].includes(a.audience) ? a.audience : /^tag:.{1,24}$/.test(a.audience || '') ? str(a.audience, 28) : /^list:/.test(a.audience || '') && (ctx.company.savedLists || []).some((l) => 'list:' + l.id === a.audience) ? a.audience : 'all';
      let x = a.id ? db.campaigns.find((k) => k.id === a.id && k.companyId === ctx.company.id) : null;
      if (a.id && !x) fail('Campaign not found.', 404);
      if (x && x.status !== 'draft') fail('This campaign was already sent. Start a new one.');
      const sn = SEASONS.find((k) => k.key === a.seasonKey);
      if (!x) { x = { id: id('camp'), companyId: ctx.company.id, seasonKey: sn ? sn.key : 'custom', name: sn ? sn.name : (str(a.name, 60) || 'Custom email'), status: 'draft', createdAt: now().toISOString(), by: ctx.user.name }; db.campaigns.push(x); }
      Object.assign(x, { subject, body, audience, channel });
      return { ...campView(x), count: mkAudience(ctx.company, audience, channel).length };
    });
    def('marketing.test', ['admin'], true, (ctx, a) => {
      const x = db.campaigns.find((k) => k.id === a.id && k.companyId === ctx.company.id);
      if (!x) fail('Campaign not found.', 404);
      if (x.channel === 'sms') {
        if (phoneKey(ctx.user.phone).length !== 10) fail('Add your mobile number to your login (My account) to get a test text.');
        db.messages.unshift({ id: id('msg'), companyId: ctx.company.id, at: now().toISOString(), recipient: ctx.user.phone, channel: 'sms', kind: 'marketing', body: smsCampBody(ctx.company, x, String(ctx.user.name || '').split(' ')[0]), campaignId: x.id });
        return { to: ctx.user.phone };
      }
      if (!mkAddress(ctx.company)) fail('Add your business mailing address first. The law requires it in every marketing email.');
      if (!emailOk(String(ctx.user.email || ''))) fail('Your login has no email address.');
      db.messages.unshift({ id: id('msg'), companyId: ctx.company.id, at: now().toISOString(), recipient: ctx.user.email, channel: 'email', kind: 'marketing', subject: `[Test] ${x.subject}`, body: mkBody(ctx.company, x, { name: ctx.user.name, mkToken: 'test' }), campaignId: x.id });
      return { to: ctx.user.email };
    });
    def('marketing.send', ['admin'], true, (ctx, a) => {
      const x = db.campaigns.find((k) => k.id === a.id && k.companyId === ctx.company.id);
      if (!x) fail('Campaign not found.', 404);
      if (x.status !== 'draft') fail('This campaign was already sent.');
      if (x.channel !== 'sms' && !mkAddress(ctx.company)) fail('Add your business mailing address first. The law requires it in every marketing email.');
      const list = mkAudience(ctx.company, x.audience, x.channel === 'sms' ? 'sms' : undefined);
      if (!list.length) fail(x.channel === 'sms' ? 'No customers to text. Only customers who ticked the text messages box when booking, and did not text STOP, can get texts.' : 'No customers to send to. Customers need an email address and must not have unsubscribed.');
      if (a.expect != null && Number(a.expect) !== list.length) fail(`The list changed: it is now ${list.length} customers. Check the number and press Send again.`);
      Object.assign(x, { status: 'sending', queue: list.map((u) => u.id), total: list.length, sent: 0, approvedAt: now().toISOString(), by: ctx.user.name });
      return campView(x);
    });
    def('marketing.remove', ['admin'], true, (ctx, a) => {
      const x = db.campaigns.find((k) => k.id === a.id && k.companyId === ctx.company.id);
      if (!x) fail('Campaign not found.', 404);
      if (x.status === 'sending') { x.queue = []; x.status = 'sent'; x.stopped = true; x.sentAt = now().toISOString(); return campView(x); }
      if (x.status !== 'draft') fail('A sent campaign stays in the list as a record.');
      db.campaigns = db.campaigns.filter((k) => k !== x);
      return { ok: true };
    });
    def('public.unsubscribe', 'public', true, (ctx, a) => {
      const tok = str(a.token, 40);
      const u = tok && tok !== 'test' && db.users.find((k) => k.mkToken === tok);
      if (!u) { if (tok === 'test') return { company: '', test: true }; fail('This unsubscribe link is not valid.', 404); }
      if (a.undo) delete u.noMarketing; else if (!u.noMarketing) u.noMarketing = now().toISOString();
      const c = findCompany(u.companyId);
      return { company: c ? c.name : '', slug: c ? c.slug : '', off: !!u.noMarketing };
    });
    def('driver.trips', ['driver'], false, (ctx) => {
      if (monitorFlights(ctx.company)) ctx.dirty = true;
      const n = now();
      const monday = new Date(n); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
      const week = db.trips.filter((t) => t.driverId === ctx.user.id && t.status === 'completed' && new Date(t.pickupAt) >= monday);
      const thisMonth = localParts(n.toISOString(), ctx.company.timezone).date.slice(0, 7);
      return {
        me: { ...pubUser(ctx.user), payType: ctx.user.payType, payRate: ctx.user.payRate },
        vehicles: db.vehicles.filter((v) => v.companyId === ctx.company.id && (v.status === 'active' || v.id === ctx.user.vehicleId)).map((v) => ({ id: v.id, name: v.name, plate: v.plate || '', type: v.type })),
        // With app calling on, the chauffeur calls and texts through the app, so the passenger's number stays private.
        // Completed rides: this calendar month only, in the company's time zone (Dawit 2026-12-14).
        trips: db.trips.filter((t) => t.driverId === ctx.user.id && t.status !== 'cancelled' && (t.status !== 'completed' || localParts(t.pickupAt, ctx.company.timezone).date.slice(0, 7) === thisMonth)).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).map(tripView)
          .map((v) => ({ ...v, canCall: !!v.passengerPhone, chatNew: Math.max(0, (v.chat || []).filter((x) => x.from === 'passenger').length - ((db.trips.find((x) => x.id === v.id) || {}).chatSeenDriverP || 0)), ...(bridgeOn() ? { passengerPhone: '' } : {}) })),
        week: { from: monday.toISOString(), ...driverPay(ctx.user, week) },
        stats: driverStats(ctx.user, 30),
      };
    });
    def('driver.wakeOk', ['driver'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (!t.wake) fail('There is no wake-up call for this ride.');
      wakeConfirm(t, ctx.user.name);
      return tripView(t);
    });
    def('driver.respond', ['driver'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (t.status !== 'assigned') fail('This trip is not waiting for your answer.');
      if (a.accept && specialOf(t).length && !a.ackSpecial) fail('Tick the box to confirm the special requests, then tap Accept.');
      if (a.accept) { specialConfirm(t, ctx.user); t.status = 'accepted'; t.offer = null; t.needsDriver = null; log(t, 'accepted', ctx.user.name); notify(t, 'accepted'); }
      else { log(t, 'declined', ctx.user.name, str(a.reason, 200)); passOn(t, ctx.user, `${ctx.user.name} declined`); }
      return tripView(t);
    });
    def('driver.ackSpecial', ['driver'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (!specialOf(t).length) fail('This ride has no special requests.');
      specialConfirm(t, ctx.user);
      return tripView(t);
    });
    def('driver.advance', ['driver'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      const next = DRIVER_FLOW[t.status];
      if (!next) fail('This trip has no next step.');
      // The driver confirms the special requests before setting off.
      if (next === 'en_route' && specialView(t).pending) { if (a.ackSpecial) specialConfirm(t, ctx.user); else fail('Confirm the special requests for this ride before you start.'); }
      t.status = next; log(t, next, ctx.user.name); delete t.noShowAsk;
      if (next === 'en_route') startTracking(t);
      notify(t, next);
      if (next === 'completed' && t.vehicleId) {
        const v = findVehicle(t.vehicleId);
      }
      return tripView(t);
    });
    def('driver.noShow', ['driver'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (t.status !== 'arrived') fail('Tap Arrived first. The free waiting time starts then.');
      const w = waitInfo(t);
      if (now() < new Date(w.endsAt)) fail(`Free waiting runs until ${fmtLocal(w.endsAt, ctx.company, true)}. Keep trying the passenger, or call dispatch.`);
      // The driver only asks; dispatch confirms the no-show (or says keep waiting).
      if (t.noShowAsk) fail('Dispatch already has your no-show request. Wait for their answer.');
      const waitedMin = Math.max(0, Math.round((now().getTime() - new Date(w.from).getTime()) / 60e3));
      const stamp = now().toISOString();
      t.noShowAsk = { at: stamp, by: ctx.user.name, waitedMin, note: str(a.note, 200) };
      delete t.noShowNo;
      log(t, 'no_show_asked', ctx.user.name, [`Waited ${waitedMin} min`, t.noShowAsk.note].filter(Boolean).join('. '));
      const office = officeEmail(ctx.company);
      if (office) db.messages.unshift({ id: id('msg'), companyId: ctx.company.id, tripId: t.id, ref: t.ref, at: stamp, recipient: office, channel: 'email', kind: 'noshow_ask',
        body: [`${ctx.user.name} reports a no-show on ${t.ref} and is waiting for your OK.`, '', `Passenger: ${t.passengerName || '-'} (${t.passengerPhone || 'no phone'})`, `Pickup: ${t.pickup}`, `Driver waited: ${waitedMin} min`, ...(t.noShowAsk.note ? [`Driver's note: ${t.noShowAsk.note}`] : []), '', 'Open the trip to confirm the no-show or tell the driver to keep waiting.'].join('\n') });
      return tripView(t);
    });
    // Dispatch turns down the driver's no-show request: the driver keeps waiting.
    def('dispatch.noShowNo', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      if (!t.noShowAsk) fail('There is no no-show request on this trip.');
      t.noShowNo = { at: now().toISOString(), by: ctx.user.name, note: str(a.note, 200) };
      delete t.noShowAsk;
      log(t, 'no_show_declined', ctx.user.name, t.noShowNo.note || 'Keep waiting');
      return tripView(t);
    });
    def('driver.location', ['driver'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (!['en_route', 'arrived', 'on_board'].includes(t.status)) return { ok: false };
      const lat = Number(a.lat), lng = Number(a.lng);
      if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) fail('Bad location.');
      const fix = { lat, lng, acc: Math.round(num(a.accuracy, 0)), at: now().toISOString() };
      ctx.user.lastLoc = fix;
      if (t.status === 'en_route' && t.tracking) t.tracking.gps = fix;
      return { ok: true };
    });
    def('driver.extras', ['driver'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (t.status === 'completed' && t.payment.status === 'paid' && !onFile(t)) fail('This trip is closed and paid.');
      const waitMin = Math.min(600, Math.max(0, Math.round(num(a.waitMin, 0))));
      const tolls = 'tolls' in a ? Math.min(1000, Math.max(0, round2(num(a.tolls, 0)))) : null;
      // Paid ride: the chauffeur's wait only goes to the office. The price stays.
      if (priceLocked(t)) {
        t.driverReport = { waitMin, ...(tolls != null ? { tolls } : {}), at: now().toISOString(), by: ctx.user.name };
        log(t, 'edited', ctx.user.name, `Chauffeur reported ${waitMin} min wait. Not charged: the ride is paid.`);
        return tripView(t);
      }
      t.waitMin = waitMin;
      if (tolls != null) t.tolls = tolls;
      reprice(t);
      return tripView(t);
    });
    // Chauffeurs never take payment: every trip is paid by card on file, company
    // account or partner billing, and the office records anything else.
    def('driver.collect', ['driver'], true, () => fail("Chauffeurs don't take payment. The office handles it."));
    def('driver.setPhoto', ['driver'], true, (ctx, a) => { ctx.user.photo = cleanPhoto(a.photo); return pubUser(ctx.user); });
    // The driver picks the car they usually drive. New trips offered to them use it when the type fits.
    def('driver.setVehicle', ['driver'], true, (ctx, a) => {
      if (a.vehicleId) { const v = ownVehicle(ctx, a.vehicleId); if (v.status !== 'active') fail('That vehicle is not in service. Choose another.'); ctx.user.vehicleId = v.id; }
      else ctx.user.vehicleId = null;
      return pubUser(ctx.user);
    });
    def('driver.availability', ['driver'], true, (ctx, a) => { ctx.user.available = !!a.available; return pubUser(ctx.user); });

    // ---- Calls and messages through the app (Dawit 2026-11-19) ----------------
    // Calls: the app rings the caller's own phone first, then connects them.
    // Both people see the company's texting number, never each other's.
    // Messages: passenger and chauffeur write on the trip. The other person
    // gets an app notification and a text with the message.
    const CHAT_OPEN = ['accepted', 'en_route', 'arrived', 'on_board'];
    const bridgeOn = () => !!(opts.live && opts.live.voice);
    const chatOf = (t) => t.chat || (t.chat = []);
    const chatDriver = (t) => (t.driverId && findUser(t.driverId)) || null;
    function chatAllowed(t) {
      if (!CHAT_OPEN.includes(t.status) || !t.driverId) return false;
      // Open until 2 hours after the pickup time, for rides that run long.
      return now().getTime() < new Date(t.pickupAt).getTime() + Math.max(6, (t.hours || 0) + 3) * 3600e3;
    }
    function chatSend(t, from, name, text, via) {
      const body = str(text, 500).trim();
      if (!body) fail('Type a message first.');
      if (!chatAllowed(t)) fail(t.status === 'completed' ? 'This ride is finished, so messages are closed.' : 'Messages open when your chauffeur accepts the ride.');
      const list = chatOf(t), at = now().toISOString();
      if (list.filter((x) => x.from === from && new Date(x.at).getTime() > Date.now() - 60e3).length >= 8) fail('Too many messages. Wait a minute and try again.');
      list.push({ id: id('cm'), from, name: str(name, 60), body, at, ...(via ? { via } : {}) });
      if (list.length > 200) list.splice(0, list.length - 200);
      const c = findCompany(t.companyId), d = chatDriver(t);
      if (!t.trackToken) t.trackToken = randomId(6);
      if (from === 'driver' && t.passengerPhone) {
        db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at, recipient: t.passengerPhone, channel: 'sms', kind: 'chat_passenger',
          body: `${c.name}: Message from your chauffeur ${String(name || '').split(' ')[0]}: "${body}" Reply here or in the app: ${trackUrl(t)}` });
      }
      if (from === 'passenger' && d && d.phone) {
        db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at, recipient: d.phone, channel: 'sms', kind: 'chat_driver',
          body: `${c.name}: Message from passenger ${String(t.passengerName || '').split(' ')[0]} (${t.ref}): "${body}" Reply in the driver app.` });
      }
      if (db.messages.length > 600) db.messages.length = 600;
      return list[list.length - 1];
    }
    const chatView = (t) => ({ open: chatAllowed(t), list: (t.chat || []).slice(-60).map((x) => ({ id: x.id, from: x.from, name: x.from === 'driver' ? String(x.name || '').split(' ')[0] : x.name, body: x.body, at: x.at })) });
    // A call: ring `first` (the person who tapped Call), then connect `second`.
    function bridgeCall(t, c, first, second, who, by) {
      const a = phoneKey(first), b = phoneKey(second);
      if (!a) fail('We need your phone number to connect the call.');
      if (!b) fail('There is no phone number to call.');
      if (a === b) fail('That is the same phone number.');
      const calls = db.messages.filter((m) => m.kind === 'bridge' && m.companyId === c.id && phoneKey(m.recipient) === a && Date.now() - new Date(m.at).getTime() < 3600e3);
      if (calls.some((m) => Date.now() - new Date(m.at).getTime() < 20e3)) fail('We are calling you now. Please wait a moment.');
      if (calls.length >= 12) fail('Too many calls in the last hour. Please try again later.');
      const at = now().toISOString();
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t ? t.id : null, ref: t ? t.ref : 'Call', at, recipient: first, bridgeTo: second, channel: 'call', kind: 'bridge',
        body: `Connecting you to ${who}.` });
      if (db.messages.length > 600) db.messages.length = 600;
      if (t) log(t, 'call', by, `Call: ${by} to ${who}`);
      return { ok: true, live: bridgeOn(), ringing: first.replace(/^(.*)(\d{4})$/, (m0, p, l) => '•••' + l) };
    }
    def('driver.chat', ['driver'], false, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (a.body != null) { chatSend(t, 'driver', ctx.user.name, a.body); ctx.dirty = true; }
      const seenP = (t.chat || []).filter((x) => x.from === 'passenger').length;
      if (t.chatSeenDriverP !== seenP) { t.chatSeenDriverP = seenP; ctx.dirty = true; }
      return chatView(t);
    });
    def('driver.call', ['driver'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.driverId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (!chatAllowed(t)) fail('Calls open when you accept the ride.');
      if (!t.passengerPhone) fail('This ride has no passenger phone number. Call the office.');
      return bridgeCall(t, ctx.company, ctx.user.phone, t.passengerPhone, 'your passenger', ctx.user.name);
    });
    def('customer.chat', ['customer'], false, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      if (a.body != null) { chatSend(t, 'passenger', (t.passengerName || ctx.user.name || '').split(' ')[0], a.body); ctx.dirty = true; }
      const seenD = (t.chat || []).filter((x) => x.from === 'driver').length;
      if (t.chatSeenPassengerD !== seenD) { t.chatSeenPassengerD = seenD; ctx.dirty = true; }
      return chatView(t);
    });
    def('customer.callDriver', ['customer'], true, (ctx, a) => {
      const t = db.trips.find((x) => x.id === a.id && x.customerId === ctx.user.id);
      if (!t) fail('Trip not found.', 404);
      const d = chatDriver(t);
      if (!chatAllowed(t) || !d || !d.phone) fail('You can call your chauffeur once they accept the ride.');
      return bridgeCall(t, ctx.company, str(a.phone, 30) || t.passengerPhone || ctx.user.phone, d.phone, 'your chauffeur', 'Passenger');
    });
    // The tracking page (#track.<token>, no login) has the same message box and Call button.
    const trackTrip = (a) => { const tok = str(a.token, 40); const t = tok && db.trips.find((x) => x.trackToken === tok); if (!t) fail('This link is not valid.', 404); return t; };
    def('public.trackChat', 'public', false, (ctx, a) => {
      const t = trackTrip(a);
      if (a.body != null) { chatSend(t, 'passenger', (t.passengerName || 'Passenger').split(' ')[0], a.body); ctx.dirty = true; }
      const seenD = (t.chat || []).filter((x) => x.from === 'driver').length;
      if (t.chatSeenPassengerD !== seenD) { t.chatSeenPassengerD = seenD; ctx.dirty = true; }
      return chatView(t);
    });
    def('public.trackCall', 'public', true, (ctx, a) => {
      const t = trackTrip(a), d = chatDriver(t);
      if (!chatAllowed(t) || !d || !d.phone) fail('You can call your chauffeur once they accept the ride.');
      if (!t.passengerPhone) fail('There is no phone number on this ride. Please call the office.');
      return bridgeCall(t, findCompany(t.companyId), t.passengerPhone, d.phone, 'your chauffeur', 'Passenger');
    });
    // The office calls a passenger, customer or any number: we ring the
    // dispatcher's phone first (saved per person), then the client.
    def('dispatch.call', STAFF, true, (ctx, a) => {
      const mine = str(a.myPhone, 30).trim() || ctx.user.callFrom || ctx.user.phone || '';
      if (phoneKey(mine).length < 10) fail('Enter your phone number. We call you first, then connect the client.');
      if (a.myPhone) ctx.user.callFrom = mine;
      let t = null, to = str(a.phone, 30), who = str(a.name, 60) || 'the client';
      if (a.tripId) { t = ownTrip(ctx, str(a.tripId, 40)); to = to || t.passengerPhone; who = t.passengerName || who; }
      if (a.driverId) { const d = db.users.find((x) => x.id === a.driverId && x.role === 'driver' && x.companyId === ctx.company.id); if (!d || !d.phone) fail('This driver has no phone number.'); to = d.phone; who = d.name; }
      if (a.driverTrip) { t = ownTrip(ctx, str(a.driverTrip, 40)); const d = chatDriver(t); if (!d || !d.phone) fail('This ride has no driver phone number.'); to = d.phone; who = d.name; }
      return bridgeCall(t, ctx.company, mine, to, who, ctx.user.name);
    });
    def('dispatch.callFrom', STAFF, false, (ctx) => ({ phone: ctx.user.callFrom || ctx.user.phone || '', live: bridgeOn() }));
    def('dispatch.board', STAFF, false, (ctx, a) => {
      if (monitorFlights(ctx.company)) ctx.dirty = true;
      const from = new Date(a.from), to = new Date(a.to);
      if (isNaN(from) || isNaN(to)) fail('Choose a day.');
      const trips = db.trips.filter((t) => t.companyId === ctx.company.id && !t.officeDeleted && t.pickupAt >= from.toISOString() && t.pickupAt < to.toISOString())
        .sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).map(tripView);
      const day = localParts(new Date((from.getTime() + to.getTime()) / 2).toISOString(), ctx.company.timezone).date;
      const drivers = db.users.filter((u) => u.companyId === ctx.company.id && u.role === 'driver' && u.active !== false)
        .map((u) => pubUser(u));
      const vehicles = db.vehicles.filter((v) => v.companyId === ctx.company.id && v.status !== 'retired').map(clone);
      const unassignedLater = db.trips.filter((t) => t.companyId === ctx.company.id && t.status === 'confirmed' && !t.farmout && t.pickupAt >= to.toISOString()).length;
      return { trips, drivers, vehicles, unassignedLater, alerts: companyAlerts(ctx.company) };
    });
    def('dispatch.alerts', STAFF, false, (ctx) => companyAlerts(ctx.company));
    // Setup guide for a company that just joined: each step ticks itself off.
    function setupSteps(c) {
      const st = c.setup || {};
      const has = (list) => list.some((x) => x.companyId === c.id);
      // LimoRelay's nationwide office has no cars or drivers: member companies drive.
      if (c.house) {
        const hs = [
          { key: 'logo', label: 'Add your logo', done: !!c.logo },
          { key: 'rates', label: 'Set your national prices', done: !!st.rates },
          { key: 'payments', label: 'Turn on card payments', done: cardsOn(c) || payOpts(c).card === false },
          { key: 'booking', label: 'Take a test booking', done: has(db.trips) },
          { key: 'share', label: 'Share your booking site', done: !!st.shared },
        ];
        return { show: !!c.setup && !st.hidden, steps: hs, done: hs.filter((x) => x.done).length, house: true };
      }
      const steps = [
        { key: 'cars', label: 'Add your cars', done: has(db.vehicles) },
        { key: 'rates', label: 'Set your prices', done: !!st.rates },
        { key: 'logo', label: 'Add your logo', done: !!c.logo },
        { key: 'drivers', label: 'Add a driver', done: db.users.some((u) => u.companyId === c.id && u.role === 'driver') },
        { key: 'payments', label: 'Turn on card payments', done: cardsOn(c) || payOpts(c).card === false },
        { key: 'booking', label: 'Take a test booking', done: has(db.trips) },
        { key: 'share', label: 'Share your booking link', done: !!st.shared },
      ];
      return { show: !!c.setup && !st.hidden, steps, done: steps.filter((x) => x.done).length };
    }
    def('dispatch.setup', STAFF, false, (ctx) => setupSteps(ctx.company));
    def('dispatch.setupMark', ['admin'], true, (ctx, a) => {
      const c = ctx.company; c.setup = c.setup || {};
      if (a.what === 'shared') c.setup.shared = true;
      else if (a.what === 'hide') c.setup.hidden = true;
      else fail('Unknown step.');
      return setupSteps(c);
    });
    // Delete trips from the office lists: chosen trips (any status) or every
    // cancelled one. A ride that isn't finished is cancelled first, quietly (no
    // message to the passenger), with no fee: a card charge is refunded and the
    // driver no longer sees it. The trip stays in the records, so reports, cancel
    // fees and refunds still add up.
    // Housekeeping: rides whose pickup time has passed but were never closed in
    // the app. Marks them completed and writes down who drove, shared evenly
    // between the chosen drivers. Sends nothing: no driver offer, no receipt,
    // no review request, and it runs no card (Dawit 2026-11-25).
    def('dispatch.closePast', STAFF, true, (ctx, a) => {
      const cutoff = now().getTime() - 2 * 3600e3;
      const withPartner = (t) => { try { notWithPartner(t); notPendingAff(t); return false; } catch (e) { return true; } };
      const all = db.trips.filter((t) => t.companyId === ctx.company.id && !t.officeDeleted && !['completed', 'cancelled'].includes(t.status) && new Date(t.pickupAt).getTime() < cutoff);
      const list = all.filter((t) => !withPartner(t)).sort((x, y) => (x.pickupAt < y.pickupAt ? -1 : 1));
      const skipped = all.length - list.length;
      if (a.dry) return { count: list.length, skipped, noDriver: list.filter((t) => !t.driverId).length };
      const ids = [...new Set((Array.isArray(a.driverIds) ? a.driverIds : []).map((x) => str(x, 40)))];
      const drivers = ids.map((i) => db.users.find((u) => u.id === i && u.companyId === ctx.company.id && u.role === 'driver'));
      if (drivers.some((d) => !d)) fail('Driver not found.', 404);
      const keep = !!a.keepAssigned;
      if (!drivers.length && list.some((t) => !t.driverId || !keep)) fail('Choose at least one driver.');
      const per = {};
      let k = 0;
      for (const t of list) {
        const cur = t.driverId && db.users.find((u) => u.id === t.driverId);
        const d = keep && cur ? cur : drivers[k++ % drivers.length];
        const own = findVehicle(d.vehicleId);
        t.driverId = d.id;
        if (!t.vehicleId || !(keep && cur)) t.vehicleId = (own && own.type === t.vehicleType ? own.id : (db.vehicles.find((v) => v.companyId === ctx.company.id && v.type === t.vehicleType && v.status === 'active') || {}).id) || t.vehicleId || null;
        t.offer = null; t.needsDriver = null;
        t.status = 'completed';
        log(t, 'completed', ctx.user.name, `Closed by the office after the ride. Driver: ${d.name}. No messages sent`);
        per[d.name] = (per[d.name] || 0) + 1;
      }
      return { closed: list.length, skipped, perDriver: per };
    });
    def('dispatch.deleteTrips', STAFF, true, (ctx, a) => {
      const ids = a.all ? null : new Set((Array.isArray(a.ids) ? a.ids : [a.id]).map((x) => str(x, 40)));
      const list = db.trips.filter((t) => t.companyId === ctx.company.id && !t.officeDeleted && (!ids || ids.has(t.id)) && (ids || t.status === 'cancelled'));
      const open = (t) => !['completed', 'cancelled'].includes(t.status);
      for (const t of list) if (open(t)) notWithPartner(t);
      const at = now().toISOString();
      for (const t of list) {
        if (open(t)) { t.offer = null; t.status = 'cancelled'; log(t, 'cancelled', ctx.user.name, 'Cancelled by the office to delete it'); payStep(t); }
        t.officeDeleted = at; log(t, t.status, ctx.user.name, 'Deleted from the trips list');
      }
      return { deleted: list.length };
    });
    // Deleted trips: kept in one place for BIN_DAYS so the office can bring one
    // back, then removed for good by purgeDeleted() (runs with the dispatch tick).
    const BIN_DAYS = 14;
    const goneAt = (t) => new Date(new Date(t.officeDeleted).getTime() + BIN_DAYS * 86400e3).toISOString();
    def('dispatch.deletedTrips', STAFF, false, (ctx) => db.trips.filter((t) => t.companyId === ctx.company.id && t.officeDeleted)
      .sort((x, y) => y.officeDeleted.localeCompare(x.officeDeleted))
      .map((t) => ({ id: t.id, ref: t.ref, passengerName: t.passengerName, pickupAt: t.pickupAt, pickup: t.pickup, dropoff: t.dropoff, status: t.status, total: t.price ? t.price.total : 0, deletedAt: t.officeDeleted, goneAt: goneAt(t) })));
    def('dispatch.restoreTrips', STAFF, true, (ctx, a) => {
      const ids = new Set((Array.isArray(a.ids) ? a.ids : [a.id]).map((x) => str(x, 40)));
      const list = db.trips.filter((t) => t.companyId === ctx.company.id && t.officeDeleted && ids.has(t.id));
      for (const t of list) { delete t.officeDeleted; log(t, t.status, ctx.user.name, 'Restored from Deleted trips'); }
      return { restored: list.length };
    });
    function purgeDeleted() {
      const cut = now().getTime() - BIN_DAYS * 86400e3;
      const gone = new Set(db.trips.filter((t) => t.officeDeleted && new Date(t.officeDeleted).getTime() <= cut).map((t) => t.id));
      if (!gone.size) return false;
      db.trips = db.trips.filter((t) => !gone.has(t.id));
      // Links from the trips that stay (a group of rides, a return, a landing pickup).
      for (const t of db.trips) {
        if (t.groupIds) t.groupIds = t.groupIds.filter((x) => !gone.has(x));
        if (gone.has(t.groupOf)) t.groupOf = null;
      }
      return true;
    }
    def('dispatch.trips', STAFF, false, (ctx, a) => {
      const q = str(a.q, 80).toLowerCase();
      const status = str(a.status, 20);
      const iso = (x) => { const d = new Date(x); return x && !isNaN(d) ? d.toISOString() : null; };
      const range = iso(a.from) && iso(a.to) ? [iso(a.from), iso(a.to)] : null;
      if (range && new Date(range[1]) - new Date(range[0]) > 62 * 86400e3) fail('Pick a range of two months or less.');
      return db.trips.filter((t) => t.companyId === ctx.company.id && !t.officeDeleted)
        .filter((t) => !status || (status === 'active' ? ACTIVE.includes(t.status) : t.status === status))
        .filter((t) => !q || [t.ref, t.passengerName, t.pickup, t.dropoff, t.flight, t.passengerPhone].join(' ').toLowerCase().includes(q))
        // A date range (the calendar) returns every trip in it; otherwise the newest 300.
        .filter((t) => !range || (t.pickupAt >= range[0] && t.pickupAt < range[1]))
        .sort((x, y) => y.pickupAt.localeCompare(x.pickupAt)).slice(0, range ? 3000 : 300).map(tripView);
    });
    def('dispatch.trip', STAFF, false, (ctx, a) => { const t = ownTrip(ctx, a.id); return { ...tripView(t), warnings: assignWarnings(t) }; });
    // Quick search (the box in the office header): trips, people, cars and
    // company accounts. Every word must match; phone numbers match on digits.
    def('dispatch.search', STAFF, false, (ctx, a) => {
      const q = str(a.q, 80).toLowerCase().trim();
      const out = { trips: [], customers: [], drivers: [], vehicles: [], accounts: [] };
      if (!q) return out;
      const words = q.split(/\s+/).filter(Boolean);
      const digits = q.replace(/\D/g, '');
      const hit = (parts, phones) => {
        const hay = parts.filter(Boolean).join(' ').toLowerCase();
        if (words.every((w) => hay.includes(w))) return true;
        return digits.length >= 4 && digits.length === q.replace(/[\s()+.-]/g, '').length && (phones || []).some((p) => String(p || '').replace(/\D/g, '').includes(digits));
      };
      const cid = ctx.company.id, nowIso = now().toISOString();
      const users = db.users.filter((u) => u.companyId === cid);
      const nameOf = (id) => (users.find((u) => u.id === id) || {}).name || '';
      // Upcoming trips first (soonest first), then past trips (newest first).
      out.trips = db.trips.filter((t) => t.companyId === cid && !t.officeDeleted && hit([t.ref, t.passengerName, t.passengerEmail, t.pickup, t.dropoff, t.flight, t.signName, nameOf(t.driverId)], [t.passengerPhone]))
        .sort((x, y) => { const ux = x.pickupAt >= nowIso, uy = y.pickupAt >= nowIso; return ux !== uy ? (ux ? -1 : 1) : ux ? x.pickupAt.localeCompare(y.pickupAt) : y.pickupAt.localeCompare(x.pickupAt); })
        .slice(0, 8).map((t) => ({ id: t.id, ref: t.ref, passengerName: t.passengerName, pickupAt: t.pickupAt, pickup: t.pickup, dropoff: t.dropoff, status: t.status, statusLabel: t.noShow ? 'No-show' : STATUS_LABELS[t.status] }));
      out.customers = users.filter((u) => u.role === 'customer' && hit([u.name, u.email, u.agent && u.agent.agency], [u.phone])).slice(0, 6).map((u) => {
        // Their latest ride, so the office can book the next one with less typing.
        const lt = db.trips.filter((t) => t.customerId === u.id && !t.officeDeleted && t.status !== 'cancelled').sort((x, y) => y.pickupAt.localeCompare(x.pickupAt))[0];
        return { id: u.id, name: u.name, email: u.email || '', phone: u.phone || '', agent: !!u.agent, accountId: u.accountId || '', last: lt ? { pickup: lt.pickup || '', dropoff: lt.dropoff || '', passengers: lt.passengers || 1, vehicleType: lt.vehicleType || '' } : null };
      });
      out.drivers = users.filter((u) => u.role === 'driver' && hit([u.name, u.email], [u.phone])).slice(0, 6).map((u) => ({ id: u.id, name: u.name, phone: u.phone || '' }));
      out.vehicles = db.vehicles.filter((v) => v.companyId === cid && hit([v.name, v.plate, v.type])).slice(0, 6).map((v) => ({ id: v.id, name: v.name, plate: v.plate || '', type: v.type }));
      out.accounts = db.accounts.filter((x) => x.companyId === cid && hit([x.name, x.contact, x.billingEmail], [x.phone])).slice(0, 6).map((x) => ({ id: x.id, name: x.name }));
      return out;
    });
    // Customer picker on the office New booking form (Dawit 2026-12-20): pick a
    // customer and the form fills with everything from their latest ride; the
    // office then changes the pickup, date, time and flight. Lists customer
    // records and passengers from past trips that have no customer record.
    def('dispatch.customerPick', STAFF, false, (ctx, a) => {
      const cid = ctx.company.id;
      const q = str(a.q, 80).toLowerCase().trim();
      const words = q.split(/\s+/).filter(Boolean);
      const qd = q.replace(/\D/g, '');
      const digitsOnly = qd.length >= 3 && qd.length === q.replace(/[\s()+.-]/g, '').length;
      const dig = (p) => String(p || '').replace(/\D/g, '').slice(-10);
      const trips = db.trips.filter((t) => t.companyId === cid && !t.officeDeleted && !t.farmIn && t.status !== 'cancelled' && t.passengerName)
        .sort((x, y) => y.pickupAt.localeCompare(x.pickupAt));
      const users = db.users.filter((u) => u.companyId === cid && u.role === 'customer' && u.active !== false);
      const people = new Map(); // key -> person
      const keyOf = (name, phone, email) => (email ? 'e:' + email.toLowerCase() : dig(phone).length >= 7 ? 'p:' + dig(phone) : 'n:' + String(name || '').toLowerCase().trim());
      for (const u of users) people.set('u:' + u.id, { key: 'u:' + u.id, userId: u.id, name: u.name || '', phone: u.phone || '', email: u.email || '', accountId: u.accountId || '', agent: !!u.agent, trips: [] });
      const byEmail = new Map(users.filter((u) => u.email).map((u) => [u.email.toLowerCase(), 'u:' + u.id]));
      for (const t of trips) {
        let k = t.customerId && people.has('u:' + t.customerId) ? 'u:' + t.customerId : null;
        // A trip booked for someone else under a customer's login is that passenger's ride.
        const u = k && people.get(k);
        if (u && t.passengerName && u.name && t.passengerName.trim().toLowerCase() !== u.name.trim().toLowerCase()) k = null;
        if (!k && t.passengerEmail && byEmail.has(t.passengerEmail.toLowerCase())) k = byEmail.get(t.passengerEmail.toLowerCase());
        if (!k) {
          k = keyOf(t.passengerName, t.passengerPhone, t.passengerEmail);
          if (!people.has(k)) people.set(k, { key: k, userId: '', name: t.passengerName, phone: t.passengerPhone || '', email: t.passengerEmail || '', accountId: '', agent: false, trips: [] });
        }
        people.get(k).trips.push(t);
      }
      let list = [...people.values()];
      if (a.id) list = list.filter((p) => p.userId === a.id || p.key === a.id);
      else if (q) list = list.filter((p) => {
        if (digitsOnly) return [p.phone, ...p.trips.map((t) => t.passengerPhone)].some((x) => String(x || '').replace(/\D/g, '').includes(qd));
        const hay = `${p.name} ${p.email} ${p.phone}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
      const lastAt = (p) => (p.trips[0] ? p.trips[0].pickupAt : '');
      list.sort((x, y) => lastAt(y).localeCompare(lastAt(x)) || x.name.localeCompare(y.name));
      return list.slice(0, a.id ? 1 : 10).map((p) => {
        const t = p.trips[0];
        const last = t ? {
          ref: t.ref, pickupAt: t.pickupAt, service: t.service === 'hourly' ? 'hourly' : 'transfer', hours: t.hours, pickup: t.pickup || '', dropoff: t.dropoff || '',
          stopList: (t.stopList || []).slice(), stopWaits: (t.stopWaits || []).slice(), passengers: t.passengers || 1, bags: t.bags || 0, carryOns: t.carryOns || 0,
          vehicleType: t.vehicleType || '', childSeats: t.childSeats || 0, boosterSeats: t.boosterSeats || 0, meetGreet: !!t.meetGreet, signName: t.signName || '',
          notes: t.notes || '', prefs: t.prefs || null, accountId: t.accountId || '', poNumber: t.poNumber || '', costCenter: t.costCenter || '', smsOk: t.smsOk !== false,
          passengerPhone: t.passengerPhone || '', passengerEmail: t.passengerEmail || '',
        } : null;
        return { key: p.key, id: p.userId, name: p.name, phone: p.phone || (last && last.passengerPhone) || '', email: p.email || (last && last.passengerEmail) || '', accountId: p.accountId || (last && last.accountId) || '', agent: p.agent, rides: p.trips.length, last };
      });
    });
    def('dispatch.quote', STAFF, false, (ctx, a) => {
      const b = a.booking || {};
      const email = str(b.passengerEmail, 120).toLowerCase();
      const cust = email ? db.users.find((u) => u.companyId === ctx.company.id && u.role === 'customer' && u.email === email) : null;
      return { ...quoteFor(ctx.company, b, cust), flight: flightPreview(ctx.company, b), landing: landingPreview(ctx.company, b) };
    });
    def('dispatch.createTrip', STAFF, true, async (ctx, a) => {
      const [b, rb] = bookingPair(ctx.company, a.booking || {}, { allowPast: true });
      if (!b.passengerName) fail('Enter the passenger name.');
      // Office only: a custom price for this ride (Dawit 2026-11-06).
      const cp = (a.booking || {}).priceOverride;
      if (cp != null && String(cp).trim() !== '') { const v = num(String(cp).replace(/[$,\s]/g, ''), NaN); if (!(v >= 0)) fail('Enter the custom price as a number, for example 150.'); b.priceOverride = round2(v); }
      const mb = moreBookings(ctx.company, a.booking || {}, b, { allowPast: true });
      const plan = repeatPlan(ctx.company, b, a.booking || {});
      let customer = null;
      if (b.passengerEmail) {
        if (!emailOk(b.passengerEmail)) fail('Enter a valid passenger email or leave it blank.');
        customer = db.users.find((u) => u.companyId === ctx.company.id && u.email === b.passengerEmail && u.role === 'customer');
        if (!customer) {
          // A customer record without a password; they can create a login later
          // with the same email on the booking page.
          customer = { id: id('usr'), role: 'customer', companyId: ctx.company.id, email: b.passengerEmail, name: b.passengerName, phone: b.passengerPhone, active: true, createdAt: now().toISOString() };
          db.users.push(customer);
        }
      }
      const wantsLanding = !!((a.booking || {}).landing && a.booking.landing.on);
      const t = newTrip(ctx.company, b, customer, 'phone', ctx.user.name, (a.booking || {}).promoCode, wantsLanding || mb.length > 0);
      let r = null;
      if (rb) { r = newTrip(ctx.company, { ...rb, returnOf: t.id }, customer, 'phone', ctx.user.name, ''); linkReturn(t, r); }
      const lt = wantsLanding ? landingTrip(ctx.company, t, a.booking, customer, 'phone', ctx.user.name) : null;
      const more = bookMore(ctx.company, t, mb, customer, 'phone', ctx.user.name);
      if (lt || more.length) notify(t, 'booked');
      const reps = bookRepeats(ctx.company, a.booking || {}, plan, t, r, customer, 'phone', ctx.user.name, { allowPast: true });
      sweepDispatch(ctx.company, true);
      return { ...tripView(t), returnTrip: r ? tripView(r) : null, landingTrip: lt ? tripView(lt) : null, moreTrips: more.map(tripView), repeats: reps.filter((x) => !x.returnOf).length };
    });
    // Return trip from an existing booking: same passenger, vehicle, extras and
    // billing, pickup and drop-off swapped. The office only picks the time (and
    // the flight when the return starts at an airport).
    def('dispatch.addReturn', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      if (t.service === 'hourly' || !t.dropoff) fail('A return trip is only for rides from A to B.');
      if (t.returnOf) fail(`${t.ref} is already the return of another trip.`);
      const had = t.returnId && db.trips.find((x) => x.id === t.returnId && x.status !== 'cancelled');
      if (had) fail(`${t.ref} already has a return trip: ${had.ref}.`);
      const raw = { ...t, service: 'transfer', pickup: t.dropoff, dropoff: t.pickup, stopList: (t.stopList || []).slice().reverse(), stopWaits: (t.stopWaits || []).slice().reverse(),
        pickupAt: a.pickupAt, flight: a.flight || '', meetGreet: isAirport(t.dropoff) && t.meetGreet, useCredit: false, payCash: t.payment && t.payment.method === 'cash' };
      let b;
      try { b = cleanBooking(ctx.company, raw, { allowPast: true }); } catch (e) { if (e instanceof ApiError) e.message = 'Return trip: ' + e.message; throw e; }
      if (new Date(b.pickupAt) <= new Date(t.pickupAt)) fail('Return trip: the return pickup must be after the first pickup.');
      const customer = t.customerId ? findUser(t.customerId) : null;
      // A return that flies out can book the pickup where they land, like a new booking.
      const wantsLanding = !!(a.landing && a.landing.on);
      if (wantsLanding) {
        const lp = landingPreview(ctx.company, { ...b, landing: a.landing });
        if (!lp) fail('The pickup when they land needs the flight they take out.');
        if (!str(a.landing.dropoff, 200)) fail(`Enter where to take them in ${lp.dest.city}.`);
      }
      const r = newTrip(ctx.company, { ...b, returnOf: t.id }, customer, 'phone', ctx.user.name, '', wantsLanding);
      // The card the first ride was booked with covers the return too.
      if (r.payment.method === 'card_on_file' && !r.card && t.card) r.card = clone(t.card);
      linkReturn(t, r);
      const lt = wantsLanding ? landingTrip(ctx.company, r, { landing: a.landing }, customer, 'phone', ctx.user.name) : null;
      if (lt) notify(r, 'booked');
      sweepDispatch(ctx.company, true);
      return { ...tripView(r), landingTrip: lt ? tripView(lt) : null };
    });
    // The office's number fields (custom price, gratuity, wait, tolls...) onto a trip or a copy.
    function officeNums(o, p) {
      if ('milesOverride' in p) o.milesOverride = p.milesOverride === '' || p.milesOverride == null ? null : Math.max(0, num(p.milesOverride, 0));
      if ('priceOverride' in p) o.priceOverride = p.priceOverride === '' || p.priceOverride == null ? null : Math.max(0, round2(num(p.priceOverride, 0)));
      if ('customGratPct' in p) o.customGratPct = p.customGratPct === '' || p.customGratPct == null ? null : Math.min(100, Math.max(0, num(p.customGratPct, 0)));
      if ('waitMin' in p) o.waitMin = Math.max(0, Math.round(num(p.waitMin, 0)));
      if ('tolls' in p) o.tolls = Math.max(0, round2(num(p.tolls, 0)));
    }
    // The office switches a ride between Transfer and By the hour (or changes the
    // hours): the new price shows before saving (Dawit 2026-12-20).
    def('dispatch.previewTrip', STAFF, false, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      const p = a.patch || {};
      const o = { ...clone(t), ...cleanBooking(ctx.company, { ...t, ...p }, { allowPast: true, force: true }) };
      if (t.invoiceId) o.priceOverride = t.priceOverride;
      else officeNums(o, p);
      if (!t.invoiceId && 'adjustment' in p) { const amt = round2(num(p.adjustment && p.adjustment.amount, 0)); o.adjustment = amt ? { amount: amt, reason: str(p.adjustment.reason, 80) } : null; }
      const price = priceFor(ctx.company, o, o.priceCtx);
      const s = onFile(t) && cardsOn(ctx.company) ? payState(t) : null;
      return { price, now: t.price.total, diff: round2(price.total - t.price.total), fareCharged: !!(s && s.fare && !s.pending && t.card), typeChange: o.service !== t.service || (o.service === 'hourly' && o.hours !== t.hours) };
    });
    def('dispatch.updateTrip', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      const p = a.patch || {};
      const svcBefore = t.service, hoursBefore = t.hours, totalBefore = t.price.total;
      const priceOnly = ['notes', 'priceOverride', 'customGratPct', 'adjustment'];
      if (t.farmout && !t.farmout.outside && Object.keys(p).some((k) => !priceOnly.includes(k))) fail(`This trip is with ${t.farmout.toName}. Take it back from them before changing the details.`);
      const affKey = () => JSON.stringify([t.pickupAt, t.pickup, t.dropoff, t.stopList, t.stopWaits, t.vehicleType, t.passengers, t.bags, t.flight, t.passengerName, t.passengerPhone, t.notes, t.hours, t.service, t.childSeats, t.boosterSeats, t.meetGreet, t.signName]);
      const affBefore = t.farmout && t.farmout.outside && !t.farmout.done ? affKey() : null;
      // The office can change any ride, past ones included (Dawit 2026-11-08).
      const closed = ['completed', 'cancelled'].includes(t.status);
      const before = t.pickupAt, spBefore = JSON.stringify(specialOf(t));
      // A paid ride keeps its price unless the office changes a charge or the route,
      // vehicle or hours. A new time, name or note never changes the price.
      const billKey = () => JSON.stringify([t.priceOverride, t.customGratPct, t.adjustment, t.waitMin, t.tolls, t.milesOverride, !!t.waiveExtras, t.accountId || null, t.pickup, t.dropoff, t.stopList, t.stopWaits, t.vehicleType, t.service, t.hours, t.childSeats, t.boosterSeats, !!t.meetGreet]);
      const billBefore = billKey();
      if ('passengerEmail' in p) {
        p.passengerEmail = str(p.passengerEmail, 120).trim().toLowerCase();
        if (p.passengerEmail && !emailOk(p.passengerEmail)) fail('Enter a valid passenger email, or leave it blank.');
      }
      if (t.invoiceId && 'waiveExtras' in p && !!p.waiveExtras !== !!t.waiveExtras) fail('This trip is on an invoice. Void the invoice first to change the price or account. Other details can change.');
      if (t.invoiceId && ['priceOverride', 'customGratPct', 'adjustment', 'waitMin', 'tolls', 'milesOverride', 'accountId'].some((k) => k in p)) fail('This trip is on an invoice. Void the invoice first to change the price or account. Other details can change.');
      const beforeAcct = t.accountId || null;
      // Force save: the office changes a ride at the last minute and skips the
      // address, flight, seat and suitcase checks. The driver is texted below.
      // The office's own edits skip the address, flight, seat and capacity checks.
      const force = true;
      const drvKey = () => JSON.stringify([t.pickupAt, t.pickup, t.dropoff, t.stopList, t.flight, t.passengers, t.vehicleType, t.passengerName, t.passengerPhone, t.hours, t.service]);
      const drvBefore = drvKey();
      const merged = { ...t, ...p };
      {
        const keepPrice = t.invoiceId ? { priceOverride: t.priceOverride } : null;
        const b = cleanBooking(ctx.company, merged, { allowPast: true, force });
        Object.assign(t, b, keepPrice || {});
        if (t.pickupAt !== before) t.scheduledPickupAt = t.pickupAt;
      }
      officeNums(t, p);
      if ('waiveExtras' in p) {
        const w = !!p.waiveExtras && p.waiveExtras !== 'false';
        if (w !== !!t.waiveExtras) log(t, 'edited', ctx.user.name, w ? 'Extra charges waived' : 'Extra charges back on');
        t.waiveExtras = w;
      }
      if ('adjustment' in p) {
        const amt = round2(num(p.adjustment && p.adjustment.amount, 0));
        t.adjustment = amt ? { amount: amt, reason: str(p.adjustment.reason, 80) } : null;
      }
      if (t.farmIn) { const f = db.farmouts.find((x) => x.id === t.farmIn.id); if (f) { t.priceOverride = f.rate; t.adjustment = null; } }
      if (t.pickupAt !== before && t.status === 'confirmed') { t.needsDriver = null; t.passedBy = []; }
      if ((t.accountId || null) !== beforeAcct) {
        t.priceCtx = { ...(t.priceCtx || {}), discountPct: discountFor(ctx.company, t.customerId && findUser(t.customerId), t.accountId, !!t.business) };
        if (t.payment.status !== 'paid') t.payment = { status: 'unpaid', method: t.accountId ? 'account' : cardsOn(ctx.company) ? 'card_on_file' : null, paidAt: null, ...(t.payment.charges ? { charges: t.payment.charges } : {}) };
        if (t.payment.method === 'card_on_file' && !t.cardToken) t.cardToken = randomId(6);
      }
      reprice(t, billKey() !== billBefore ? 'office' : '');
      if (t.flight) checkFlight(t, false);
      const typeChanged = t.service !== svcBefore || (t.service === 'hourly' && t.hours !== hoursBefore);
      const typeNote = t.service !== svcBefore ? `Changed to ${t.service === 'hourly' ? `By the hour, ${t.hours} h` : 'Transfer'}` : typeChanged ? `Hours ${hoursBefore} → ${t.hours}` : '';
      log(t, 'edited', ctx.user.name, [closed ? 'Edited after the ride closed' : '', typeNote, typeChanged && t.price.total !== totalBefore ? `price ${money(totalBefore)} → ${money(t.price.total)}` : ''].filter(Boolean).join(' · '));
      // Transfer <-> By the hour on a paid card ride: charge or refund the difference now.
      if (typeChanged && !closed && a.settleCard !== false && onFile(t) && cardsOn(ctx.company)) {
        const s = payState(t);
        if (s.fare && !s.pending) {
          if (s.balance > 0.004 && t.card) queueCharge(t, 'extra', s.balance, ctx.user.name);
          else if (s.balance < -0.004) queueRefund(t, -s.balance, ctx.user.name);
        }
      }
      // A driver already on this ride hears about changes to the time, places or passenger.
      const drv = !closed && new Date(t.pickupAt).getTime() > now().getTime() - 3600e3 && t.driverId && ['assigned', 'accepted', 'en_route', 'arrived', 'on_board'].includes(t.status) && findUser(t.driverId);
      const spNow = specialOf(t), spChanged = JSON.stringify(spNow) !== spBefore && spNow.length > 0;
      if (drv && spChanged && drvKey() === drvBefore && (drv.phone || drv.email)) {
        const c = ctx.company;
        db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: drv.phone || drv.email, channel: drv.phone ? 'sms' : 'email', kind: 'driver_changed',
          body: `${c.name}: special requests changed on trip ${t.ref}, pickup ${fmtLocal(t.pickupAt, c, true)}: ${spNow.join('; ').slice(0, 300)}. Open the driver app and confirm them.` });
        log(t, 'driver_told', ctx.user.name, `Special requests texted to ${drv.name}`);
      }
      if (drv && drvKey() !== drvBefore && (drv.phone || drv.email)) {
        const c = ctx.company;
        db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: drv.phone || drv.email, channel: drv.phone ? 'sms' : 'email', kind: 'driver_changed',
          body: `${c.name}: trip ${t.ref} was changed by the office. Pickup ${fmtLocal(t.pickupAt, c, true)} at ${t.pickup}${t.service === 'hourly' ? '' : `, to ${t.dropoff}`}. Passenger ${t.passengerName || '-'}${t.passengerPhone ? ` ${t.passengerPhone}` : ''}.${spChanged ? ` Special requests changed: ${spNow.join('; ').slice(0, 200)}. Confirm them in the driver app.` : ' Open the driver app for details.'}` });
        log(t, 'driver_told', ctx.user.name, `Change texted to ${drv.name}`);
      }
      if (affBefore && affKey() !== affBefore) affChanged(t, ctx.user.name);
      return { ...tripView(t), warnings: assignWarnings(t) };
    });
    def('dispatch.assign', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      { notWithPartner(t); notPendingAff(t); }
      // A closed ride: the office corrects who drove it. No offer, no texts.
      if (['completed', 'cancelled'].includes(t.status)) {
        const d0 = a.driverId ? db.users.find((u) => u.id === a.driverId && u.companyId === ctx.company.id && u.role === 'driver') : null;
        if (a.driverId && !d0) fail('Driver not found.', 404);
        if (a.vehicleId) ownVehicle(ctx, a.vehicleId);
        const own0 = d0 && findVehicle(d0.vehicleId);
        t.driverId = d0 ? d0.id : null;
        t.vehicleId = a.vehicleId || (own0 && own0.type === t.vehicleType ? own0.id : (db.vehicles.find((v) => v.companyId === ctx.company.id && v.type === t.vehicleType && v.status === 'active') || {}).id || null);
        log(t, 'reassigned', ctx.user.name, d0 ? `Driver changed to ${d0.name} after the ride closed` : 'Driver removed after the ride closed');
        return { ...tripView(t), warnings: [] };
      }
      if (t.status === 'on_board') fail('This trip is on board and can\'t be reassigned.');
      if (!a.driverId) {
        t.driverId = null; t.vehicleId = null; t.status = 'confirmed'; t.offer = null; t.needsDriver = { at: now().toISOString(), why: 'Unassigned by the office' }; log(t, 'unassigned', ctx.user.name);
        return { ...tripView(t), warnings: [] };
      }
      const d = db.users.find((u) => u.id === a.driverId && u.companyId === ctx.company.id && u.role === 'driver' && u.active !== false);
      if (!d) fail('Driver not found.', 404);
      let vid = a.vehicleId || null;
      if (!vid) {
        // Default: the driver's own vehicle if it fits and is free, else a free vehicle of the booked type.
        const win = tripWindow(t);
        const free = (v) => v && v.status === 'active' && !db.trips.some((x) => x.id !== t.id && x.vehicleId === v.id && !['cancelled', 'completed'].includes(x.status) && overlaps(win, tripWindow(x)));
        const own = findVehicle(d.vehicleId);
        const ofType = db.vehicles.filter((v) => v.companyId === ctx.company.id && v.type === t.vehicleType && v.capacity >= t.passengers);
        const pick = (own && own.type === t.vehicleType && free(own) && own) || ofType.find(free) || (own && own.status === 'active' && own) || ofType[0];
        vid = pick ? pick.id : null;
      }
      if (vid) ownVehicle(ctx, vid);
      const changed = t.driverId !== d.id;
      t.needsDriver = null;
      t.passedBy = (t.passedBy || []).filter((x) => x !== d.id);
      if (changed || t.status === 'confirmed') offerTo(t, d, vid, ctx.user.name);
      else t.vehicleId = vid;
      return { ...tripView(t), warnings: assignWarnings(t) };
    });
    def('dispatch.setStatus', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      const s = str(a.status, 20);
      if (!STATUS_LABELS[s]) fail('Unknown status.');
      if (s !== 'cancelled') { notWithPartner(t); notPendingAff(t); }
      if (s !== 'confirmed' && s !== 'cancelled' && !t.driverId) fail('Assign a driver first.');
      if (s === 'confirmed') { t.driverId = null; t.vehicleId = null; }
      if (s !== 'assigned') t.offer = null;
      let cx = null;
      if (s === 'cancelled' && t.status !== 'cancelled') {
        if (!CANCEL_WHO.includes(a.cancelBy)) fail('Choose who is cancelling.');
        cx = setCancel(t, a.cancelBy, ctx.user.name, a.reason, true, true);
      }
      if (s === 'cancelled' && a.keepFee && t.status !== 'cancelled') { const ct = cancelTerms(t); if (ct.fee > 0) t.cancelFee = ct.fee; }
      t.status = s; log(t, s, ctx.user.name, [cancelNote(cx), s === 'cancelled' && t.cancelFee ? `Late cancellation, fee $${money(t.cancelFee)} kept` : ''].filter(Boolean).join('. '));
      if (s === 'en_route') startTracking(t);
      if (['en_route', 'arrived', 'completed', 'cancelled'].includes(s)) notify(t, s);
      payStep(t);
      return tripView(t);
    });
    // The office running the card now instead of waiting: the fare early, the
    // extras, a retry after a decline, or a refund when the price came down.
    def('dispatch.chargeCard', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      if (!onFile(t)) fail("This trip isn't paid by card on file.");
      if (!cardsOn(ctx.company)) fail('Card payments are not switched on.');
      const s = payState(t);
      if (s.pending) fail('A card charge is already going through. Try again in a minute.');
      if (s.balance < -0.004) { queueRefund(t, -s.balance, ctx.user.name); return tripView(t); }
      if (!t.card) fail('No card on file yet. Text the passenger the card link.');
      if (s.balance <= 0.004) fail('Nothing left to charge.');
      if (s.failed) s.failed.retired = true;
      queueCharge(t, t.status === 'cancelled' ? 'fee' : s.fare ? 'extra' : 'fare', s.balance, ctx.user.name);
      return tripView(t);
    });
    // Sends the booking confirmation again: email, and a text when the passenger agreed to texts.
    // Send the confirmation again: to the passenger, to another person (an
    // assistant, the person who pays), or both. Extra emails are one-time: the
    // passenger's email on the reservation stays the same.
    def('dispatch.resendConfirmation', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      if (t.status === 'cancelled') fail('This ride is cancelled.');
      const also = [...new Set(str(a.also, 400).split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
      const bad = also.filter((x) => !emailOk(x));
      if (bad.length) fail(`${bad[0]} is not a valid email.`);
      if (also.length > 5) fail('Send to 5 other emails at most.');
      const toPassenger = a.toPassenger !== false;
      if (!also.length && !t.passengerEmail && !t.passengerPhone) fail('Add a passenger email or mobile first, or type another email to send it to.');
      if (!also.length && !toPassenger && !a.textIt) fail('Tick the passenger or type an email to send it to.');
      const sent = [];
      const put = (recipient, channel, body, kind) => { db.messages.unshift({ id: id('msg'), companyId: t.companyId, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient, channel, body, ...(kind ? { kind } : {}) }); sent.push(recipient); };
      if (toPassenger) {
        if (t.passengerEmail) put(t.passengerEmail, 'email', msgText(t, 'confirm_email') + confirmFooter(t), 'confirm');
        if (t.passengerPhone && t.smsOk !== false && !a.textIt) put(t.passengerPhone, 'sms', msgText(t, 'confirm_sms'));
      }
      for (const e of also) if (!(toPassenger && e === t.passengerEmail)) put(e, 'email', msgText(t, 'confirm_email') + confirmFooter(t), 'confirm');
      // The customer asked for the confirmation by text: it goes even when the texts box was not ticked.
      if (a.textIt) { const r = textConfirmation(t, ctx.user.name, 'the customer asked for it'); if (!r.ok) fail(`The text was not sent: ${r.why}.`); sent.push(t.passengerPhone); }
      if (a.textIt && sent.length === 1) return { sent, trip: tripView(t) };
      if (!sent.length) fail("This passenger didn't agree to texts and has no email. Add an email first, or type another email to send it to.");
      log(t, 'confirm_resent', ctx.user.name, `Confirmation sent again to ${sent.join(' and ')}`);
      return { sent, trip: tripView(t) };
    });
    def('dispatch.sendReceipt', STAFF, true, (ctx, a) => sendReceipt(ownTrip(ctx, a.id), a.email, ctx.user.name));
    def('dispatch.sendCardLink', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      if (!onFile(t)) fail("This trip isn't paid by card on file.");
      const to = t.passengerPhone || t.passengerEmail;
      if (!to) fail('Add a passenger mobile or email first.');
      if (!t.cardToken) t.cardToken = randomId(6);
      const c = ctx.company, ph = pcfg(c).chargeHours;
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: to, channel: t.passengerPhone ? 'sms' : 'email',
        body: `${c.name}: please add a card for ride ${t.ref}, ${fmtLocal(t.pickupAt, c, true)}. ${chargeNote(c)}: ${cardUrl(t)}` });
      log(t, 'card_link', ctx.user.name, `Card link sent to ${to}`);
      return tripView(t);
    });
    // ---- Incidents: accidents, damage, complaints, lost items -----------------
    function incView(x) {
      const t = x.tripId && db.trips.find((y) => y.id === x.tripId), d = x.driverId && findUser(x.driverId), v = x.vehicleId && findVehicle(x.vehicleId);
      return { ...clone(x), kindLabel: INCIDENT_KINDS[x.kind] || 'Other', trip: t ? { id: t.id, ref: t.ref, pickupAt: t.pickupAt, passengerName: t.passengerName } : null, driver: d ? { id: d.id, name: d.name } : null, vehicle: v ? { id: v.id, name: v.name, plate: v.plate } : null };
    }
    function incFields(ctx, a, x) {
      if (!INCIDENT_KINDS[a.kind]) fail('Choose what happened.');
      const description = str(a.description, 2000);
      if (description.length < 5) fail('Describe what happened.');
      x.kind = a.kind; x.description = description;
      x.severity = ['low', 'medium', 'high'].includes(a.severity) ? a.severity : 'medium';
      x.happenedAt = a.happenedAt && !isNaN(new Date(a.happenedAt)) ? new Date(a.happenedAt).toISOString() : x.happenedAt || now().toISOString();
      x.location = str(a.location, 200);
    }
    def('driver.reportIncident', ['driver'], true, (ctx, a) => {
      const t = a.tripId ? db.trips.find((x) => x.id === a.tripId && x.driverId === ctx.user.id) : null;
      if (a.tripId && !t) fail('Trip not found.', 404);
      const x = { id: id('inc'), companyId: ctx.company.id, tripId: t ? t.id : null, driverId: ctx.user.id, vehicleId: (t && t.vehicleId) || ctx.user.vehicleId || null, reportedBy: ctx.user.name, createdAt: now().toISOString(), status: 'open', resolution: '' };
      incFields(ctx, a, x);
      db.incidents.unshift(x);
      return incView(x);
    });
    def('dispatch.incidents', STAFF, false, (ctx, a) => {
      const st = a.status === 'closed' ? 'closed' : a.status === 'all' ? '' : 'open';
      return db.incidents.filter((x) => x.companyId === ctx.company.id && (!st || x.status === st)).map(incView);
    });
    def('dispatch.saveIncident', STAFF, true, (ctx, a) => {
      let x = a.id ? db.incidents.find((y) => y.id === a.id && y.companyId === ctx.company.id) : null;
      if (a.id && !x) fail('Incident not found.', 404);
      if (!x) { x = { id: id('inc'), companyId: ctx.company.id, reportedBy: ctx.user.name, createdAt: now().toISOString(), status: 'open', resolution: '' }; db.incidents.unshift(x); }
      incFields(ctx, a, x);
      const t = a.tripRef ? db.trips.find((y) => y.companyId === ctx.company.id && y.ref.toLowerCase() === str(a.tripRef, 20).toLowerCase()) : null;
      if (a.tripRef && !t) fail(`No trip ${str(a.tripRef, 20)}.`);
      if (t) { x.tripId = t.id; x.driverId = x.driverId || t.driverId || null; x.vehicleId = x.vehicleId || t.vehicleId || null; } else if ('tripRef' in a) x.tripId = null;
      if ('driverId' in a) { const d = a.driverId && findUser(a.driverId); if (a.driverId && (!d || d.companyId !== ctx.company.id)) fail('Driver not found.'); x.driverId = a.driverId || null; }
      if ('vehicleId' in a) { if (a.vehicleId) ownVehicle(ctx, a.vehicleId); x.vehicleId = a.vehicleId || null; }
      x.resolution = str(a.resolution, 1000);
      const closing = a.status === 'closed' && x.status !== 'closed';
      x.status = a.status === 'closed' ? 'closed' : 'open';
      if (closing) { x.closedAt = now().toISOString(); x.closedBy = ctx.user.name; } else if (x.status === 'open') { x.closedAt = null; x.closedBy = null; }
      return incView(x);
    });

    // ---- Trip import (manifest upload) ----------------------------------------
    // Rows from a spreadsheet. With check set, nothing is saved: each row comes
    // back with its price or what's wrong, so the office can fix the file first.
    const IMPORT_SERVICE = { transfer: 'transfer', 'point to point': 'transfer', airport: 'airport', 'airport transfer': 'airport', hourly: 'hourly', 'by the hour': 'hourly', hour: 'hourly' };
    // Spreadsheet dates and times as people type them: 2026-10-25, 10/25/26,
    // Oct 25 2026, Sunday, October 25, 2026, or the date and time in one cell;
    // 14:30, 2:30 PM, 2:30pm, 2 PM, 14:30:00. Returns ['YYYY-MM-DD', 'H:MM AM'] or null.
    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    function importWhen(dateIn, timeIn) {
      let date = String(dateIn || '').trim(), time = String(timeIn || '').trim();
      const tre = /(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])\.?\s*m?\.?$|(\d{1,2}):(\d{2})(?::\d{2})?$/i;
      if (!time) { const m = date.match(/[T\s](\d{1,2}(?::\d{2}){0,2}\s*(?:[ap]\.?\s*m?\.?)?)$/i); if (m && /[:apAP]/.test(m[1])) { time = m[1]; date = date.slice(0, m.index).replace(/[,\s]+$/, ''); } }
      let y, mo, d, m;
      const ds = date.replace(/^[a-z]+day,?\s*/i, '');
      if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(ds))) [y, mo, d] = [+m[1], +m[2], +m[3]];
      else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(ds))) [mo, d, y] = [+m[1], +m[2], +m[3]];
      else if ((m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2,4})$/i.exec(ds))) [mo, d, y] = [MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2], +m[3]];
      else if ((m = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*\.?[\s-](\d{2,4})$/i.exec(ds))) [d, mo, y] = [+m[1], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[3]];
      else return null;
      if (y < 100) y += 2000;
      const t = tre.exec(time.replace(/\s+/g, ' '));
      if (!t) return null;
      let h, mi, ap = '';
      if (t[4] != null) { h = +t[4]; mi = +t[5]; } else { h = +t[1]; mi = t[2] ? +t[2] : 0; ap = t[3].toLowerCase(); }
      if (!(mo >= 1 && mo <= 12)) return null;
      return [`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, ap ? `${h}:${String(mi).padStart(2, '0')} ${ap === 'p' ? 'PM' : 'AM'}` : `${h}:${String(mi).padStart(2, '0')}`];
    }
    // Vehicle as written in someone else's spreadsheet: a type, a model or a fleet car's name.
    function importVehicle(c, x) {
      const v = String(x || '').trim().toLowerCase();
      if (!v) return 'Sedan';
      const exact = VEHICLE_TYPES.find((t) => t.toLowerCase() === v);
      if (exact) return exact;
      const car = db.vehicles.find((k) => k.companyId === c.id && k.name && k.name.toLowerCase() === v);
      if (car) return car.type;
      if (/bus|coach/.test(v)) return 'Mini Bus';
      if (/sprinter|14|executive van|limo van/.test(v)) return 'Sprinter Van';
      if (/van|transit|10/.test(v)) return 'Business Van';
      if (/suv|navigator|escalade|suburban|yukon|tahoe|expedition/.test(v)) return 'SUV';
      if (/sedan|car|ct6|cadillac|continental|s.?class|e.?class|7.?series|lexus|lincoln|town ?car|tesla|xts/.test(v)) return 'Sedan';
      return null;
    }
    def('dispatch.importTrips', STAFF, true, (ctx, a) => {
      const rows = Array.isArray(a.rows) ? a.rows.slice(0, 500) : [];
      if (!rows.length) fail('The file has no trips in it.');
      const c = ctx.company, out = [];
      const plans = [];
      rows.forEach((r, i) => {
        try {
          const when = importWhen(str(r.date, 60), str(r.time, 30));
          const at = when && localToIso(when[0], when[1], c);
          if (!at) fail(`Couldn't read the date and time${r.date ? ` "${str(r.date, 40)}${r.time ? ' ' + str(r.time, 20) : ''}"` : ''}. Use a date like 10/25/2026 and a time like 2:30 PM.`);
          const type = importVehicle(c, r.vehicleType);
          if (!type) fail(`Couldn't match the vehicle "${str(r.vehicleType, 40)}". Use one of: ${VEHICLE_TYPES.join(', ')}.`);
          const service = IMPORT_SERVICE[String(r.service || '').trim().toLowerCase()] || (r.hours ? 'hourly' : 'transfer');
          let accountId = '';
          if (r.account) { const acc = db.accounts.find((x) => x.companyId === c.id && x.name.toLowerCase() === str(r.account, 120).toLowerCase()); if (!acc) fail(`No company account named ${str(r.account, 60)}.`); accountId = acc.id; }
          const raw = { service, pickupAt: at, pickup: r.pickup, dropoff: r.dropoff, vehicleType: type, passengers: r.passengers || 1, hours: r.hours, flight: r.flight, passengerName: r.passengerName, passengerPhone: r.passengerPhone, passengerEmail: r.passengerEmail, notes: r.notes, accountId, poNumber: r.poNumber };
          const b = cleanBooking(c, raw, { allowPast: !!a.completed, force: !!a.completed });
          // Past rides from another system: a ride that is already here is skipped, not doubled.
          if (a.completed) {
            const ext = str(r.extRef, 40), nm = str(b.passengerName, 80).toLowerCase().replace(/\s+/g, ' ');
            const dup = db.trips.find((x) => x.companyId === c.id && x.status !== 'cancelled' && ((ext && x.extRef === ext) || ((!ext || !x.extRef) && x.pickupAt === b.pickupAt && String(x.passengerName || '').toLowerCase().replace(/\s+/g, ' ') === nm)))
              || plans.find((pl) => (ext && pl.b._extRef === ext) || ((!ext || !pl.b._extRef) && pl.b.pickupAt === b.pickupAt && str(pl.b.passengerName, 80).toLowerCase().replace(/\s+/g, ' ') === nm));
            if (dup) { out.push({ row: i + 1, ok: true, skip: true, pickupAt: b.pickupAt, passengerName: b.passengerName, pickup: b.pickup, dropoff: b.dropoff, vehicleType: b.vehicleType, total: 0, note: `Already in LimoRelay${dup.ref ? ` as ${dup.ref}` : ' (same ride twice in this file)'}` }); return; }
            b._extRef = ext; b._pay = /card|credit|stripe/i.test(String(r.payment || '')) ? 'card' : 'cash';
          }
          // Past rides added as already done: each row names its driver.
          if (a.completed) {
            if (new Date(b.pickupAt).getTime() > now().getTime()) fail('This ride is not in the past. Import it as an upcoming trip.');
            const dn = str(r.driver, 80).trim().toLowerCase();
            const drv = dn && db.users.find((u) => u.companyId === c.id && u.role === 'driver' && u.name.trim().toLowerCase() === dn);
            if (!drv) fail(dn ? `No driver named ${str(r.driver, 60)}.` : 'Driver is missing. Past rides need the driver who did them.');
            b._driverId = drv.id;
          }
          if (!b.passengerName) fail('Passenger name is missing.');
          if (r.price != null && String(r.price).trim() !== '') { const pv = num(String(r.price).replace(/[$,\s]/g, ''), NaN); if (!(pv >= 0)) fail(`Couldn't read the price "${str(r.price, 20)}".`); b.priceOverride = round2(pv); }
          if (b.passengerEmail && !emailOk(b.passengerEmail)) fail('Passenger email is not valid.');
          const price = b.priceOverride != null ? { total: b.priceOverride } : freeRide(c, b.passengerName) ? { total: 0 } : quote(c, b, priceCtx(c, b, null, ''));
          plans.push({ row: i + 1, b });
          out.push({ row: i + 1, ok: true, pickupAt: b.pickupAt, passengerName: b.passengerName, pickup: b.pickup, dropoff: b.dropoff, vehicleType: b.vehicleType, total: price.total });
        } catch (e) {
          if (!(e instanceof ApiError)) throw e;
          out.push({ row: i + 1, ok: false, error: e.message, passengerName: str(r.passengerName, 80) });
        }
      });
      const bad = out.filter((x) => !x.ok).length, skipped = out.filter((x) => x.skip).length;
      if (a.check || bad) return { saved: 0, bad, skipped, rows: out };
      for (const { row, b } of plans) {
        let customer = null;
        if (b.passengerEmail) {
          customer = db.users.find((u) => u.companyId === c.id && u.email === b.passengerEmail && u.role === 'customer');
          if (!customer) { customer = { id: id('usr'), role: 'customer', companyId: c.id, email: b.passengerEmail, name: b.passengerName, phone: b.passengerPhone, active: true, createdAt: now().toISOString() }; db.users.push(customer); }
        }
        const driverId = b._driverId, extRef = b._extRef, payMethod = b._pay; delete b._driverId; delete b._extRef; delete b._pay;
        const t = newTrip(c, b, customer, 'import', ctx.user.name, '', a.completed ? true : !a.confirm);
        if (driverId) {
          // No texts or emails: the ride already happened.
          const d = findUser(driverId);
          const own = d.vehicleId && findVehicle(d.vehicleId);
          const v = own && own.type === t.vehicleType ? own : db.vehicles.find((x) => x.companyId === c.id && x.type === t.vehicleType && x.status === 'active') || own || null;
          t.driverId = d.id; t.vehicleId = v ? v.id : null; t.needsDriver = null; t.offer = null; t.status = 'completed';
          // The ride was paid in the old system: never charge it again here.
          t.payment = { status: 'paid', method: payMethod || 'cash', paidAt: t.pickupAt, imported: true };
          delete t.card; delete t.cardToken;
          if (extRef) t.extRef = extRef;
          log(t, 'completed', ctx.user.name, `Imported as a past ride${extRef ? ` (old reference ${extRef})` : ''}`);
        }
        out.find((x) => x.row === row).ref = t.ref;
      }
      return { saved: plans.length, bad: 0, skipped, rows: out };
    });

    // ---- Accounting export (QuickBooks) ----------------------------------------
    // Company-account invoices become QuickBooks invoices; rides paid by card or
    // cash become sales receipts. Both match QuickBooks Online's import columns.
    def('dispatch.accountingExport', ['admin'], false, (ctx, a) => {
      const c = ctx.company, tz = c.timezone;
      const from = dateOk(a.from) ? a.from : '0000-01-01', to = dateOk(a.to) ? a.to : '9999-12-31';
      const d = (iso) => { const p = localParts(iso, tz).date.split('-'); return `${p[1]}/${p[2]}/${p[0]}`; };
      const inRange = (iso) => { const x = localParts(iso, tz).date; return x >= from && x <= to; };
      const invoices = [];
      for (const inv of db.clientInvoices.filter((x) => x.companyId === c.id && inRange(x.issuedAt))) {
        const acc = db.accounts.find((x) => x.id === inv.accountId);
        for (const l of inv.lines) invoices.push({ InvoiceNo: inv.number, Customer: acc ? acc.name : '', InvoiceDate: d(inv.issuedAt), DueDate: d(inv.dueAt), Terms: inv.terms ? `Net ${inv.terms}` : 'Due on receipt', 'Item(Product/Service)': 'Chauffeured transportation', ItemDescription: [l.ref, l.passenger, l.route].filter(Boolean).join(' · '), ItemQuantity: 1, ItemRate: l.amount, ItemAmount: l.amount });
      }
      const receipts = db.trips.filter((t) => t.companyId === c.id && t.payment.status === 'paid' && !t.accountId && t.payment.paidAt && inRange(t.payment.paidAt)).map((t) => ({
        SalesReceiptNo: t.ref, Customer: t.passengerName || 'Walk-in', SalesReceiptDate: d(t.payment.paidAt), PaymentMethod: t.payment.method === 'cash' ? 'Cash' : 'Credit Card', 'Product/Service': 'Chauffeured transportation',
        Description: `${t.pickup}${t.dropoff ? ' to ' + t.dropoff : ''}`, Qty: 1, Rate: t.price.total, Amount: t.price.total,
      }));
      return { from, to, invoices, receipts };
    });

    // ---- Live map for the dispatch board -------------------------------------
    // Every driver's car (live GPS when the phone shares it, otherwise an
    // estimate) and the pickups coming up in the next hours.
    def('dispatch.fleetMap', STAFF, false, (ctx, a) => {
      const c = ctx.company, n = now(), nowMs = n.getTime(), region = regionOf(c);
      const hours = Math.min(24, Math.max(1, num(a.hours, 6)));
      const fresh = (loc, min) => loc && nowMs - new Date(loc.at).getTime() < min * 60e3;
      const at = (h) => h && new Date(h.at).getTime();
      const cars = [];
      for (const d of db.users.filter((u) => u.companyId === c.id && u.role === 'driver' && u.active !== false)) {
        const mine = db.trips.filter((t) => t.driverId === d.id && t.companyId === c.id);
        const live = mine.find((t) => ['en_route', 'arrived', 'on_board'].includes(t.status));
        const next = mine.filter((t) => ['accepted', 'assigned'].includes(t.status) && t.pickupAt > n.toISOString()).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt))[0];
        const v = (live && live.vehicleId && findVehicle(live.vehicleId)) || (d.vehicleId && findVehicle(d.vehicleId));
        const car = { id: d.id, name: d.name, vehicle: v ? { name: v.name, plate: v.plate || '', type: v.type } : null, available: !!d.available };
        if (live && live.status !== 'on_board') {
          const l = liveOf(live) || {};
          if (live.status === 'arrived' && fresh(d.lastLoc, 3)) Object.assign(l, { pos: { lat: d.lastLoc.lat, lng: d.lastLoc.lng }, source: 'gps' });
          Object.assign(car, { state: live.status, pos: l.pos || addressPoint(c, live.pickup), to: addressPoint(c, live.pickup), source: l.source || 'estimate', etaMin: l.etaMin || 0, trip: { id: live.id, ref: live.ref, passengerName: live.passengerName, place: live.pickup } });
        } else if (live) {
          const from = addressPoint(c, live.pickup), to = addressPoint(c, live.dropoff || live.pickup);
          const started = at(live.history.filter((h) => h.status === 'on_board').pop()) || nowMs;
          const mins = live.service === 'hourly' ? (live.hours || 2) * 60 : Math.max(10, (live.price && live.price.minutes) || estimateRoute(live.pickup, live.dropoff).minutes || 30);
          const f = Math.min(0.97, Math.max(0.02, (nowMs - started) / (mins * 60e3)));
          const gps = fresh(d.lastLoc, 3);
          const pos = gps ? { lat: d.lastLoc.lat, lng: d.lastLoc.lng } : live.service === 'hourly' ? offset(from, 0.6, f * 2 * Math.PI) : onCurve(from, bendPoint(from, to), to, f);
          Object.assign(car, { state: 'on_board', pos, to: live.dropoff ? to : null, source: gps ? 'gps' : 'estimate', etaMin: live.service === 'hourly' ? 0 : Math.max(1, Math.round(milesBetween(pos, to) * 2.4 + 1)), trip: { id: live.id, ref: live.ref, passengerName: live.passengerName, place: live.dropoff || live.pickup } });
        } else {
          // Not on a trip: last GPS fix, else where the last trip ended today, else the garage.
          const done = mine.filter((t) => t.status === 'completed' && nowMs - new Date(t.pickupAt).getTime() < 12 * 3600e3).sort((x, y) => y.pickupAt.localeCompare(x.pickupAt))[0];
          const gps = fresh(d.lastLoc, 30);
          const h = fnv(d.id);
          const base = c.base && c.base.lat ? c.base : offset(REGION_CENTER[region], 1.5 + (h % 30) / 10, ((h >>> 8) % 360) * Math.PI / 180);
          Object.assign(car, { state: d.available ? 'free' : 'off', pos: gps ? { lat: d.lastLoc.lat, lng: d.lastLoc.lng } : done ? addressPoint(c, done.dropoff || done.pickup) : base, source: gps ? 'gps' : 'estimate', where: gps ? 'Last GPS fix' : done ? `Dropped off ${done.ref}` : 'At base', to: null });
        }
        if (next) car.next = { id: next.id, ref: next.ref, pickupAt: next.pickupAt, pickup: next.pickup };
        cars.push(car);
      }
      // Outside affiliates' chauffeurs on our trips: their shared phone GPS, else an estimate.
      for (const o of db.affOffers || []) {
        if (o.companyId !== c.id || o.status !== 'accepted') continue;
        const live = db.trips.find((t) => t.id === o.tripId && ['en_route', 'arrived', 'on_board'].includes(t.status));
        if (!live) continue;
        const gps = fresh(o.gps, 3);
        const ch = o.chauffeur || {};
        const car = { id: 'aff:' + o.id, name: `${ch.name || 'Chauffeur'} (${o.toName})`, vehicle: { name: ch.vehicle || live.vehicleType, plate: ch.plate || '', type: live.vehicleType }, available: false, outside: true };
        let pos, to;
        if (live.status === 'on_board') {
          const from = addressPoint(c, live.pickup); to = addressPoint(c, live.dropoff || live.pickup);
          const started = at(live.history.filter((h) => h.status === 'on_board').pop()) || nowMs;
          const mins = live.service === 'hourly' ? (live.hours || 2) * 60 : Math.max(10, (live.price && live.price.minutes) || 30);
          const f = Math.min(0.97, Math.max(0.02, (nowMs - started) / (mins * 60e3)));
          pos = gps ? { lat: o.gps.lat, lng: o.gps.lng } : onCurve(from, bendPoint(from, to), to, f);
        } else {
          const l = liveOf(live) || {}; to = addressPoint(c, live.pickup);
          pos = gps ? { lat: o.gps.lat, lng: o.gps.lng } : l.pos || to;
        }
        Object.assign(car, { state: live.status, pos, to: live.status === 'on_board' && !live.dropoff ? null : to, source: gps ? 'gps' : 'estimate', etaMin: Math.max(live.status === 'arrived' ? 0 : 1, Math.round(milesBetween(pos, to) * 2.4 + 1)), trip: { id: live.id, ref: live.ref, passengerName: live.passengerName, place: live.status === 'on_board' ? live.dropoff || live.pickup : live.pickup } });
        cars.push(car);
      }
      const until = new Date(nowMs + hours * 3600e3).toISOString();
      const pickups = db.trips.filter((t) => t.companyId === c.id && ['confirmed', 'assigned', 'accepted'].includes(t.status) && t.pickupAt <= until && t.pickupAt >= new Date(nowMs - 3600e3).toISOString())
        .sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).slice(0, 40)
        .map((t) => ({ id: t.id, ref: t.ref, pickupAt: t.pickupAt, pickup: t.pickup, passengerName: t.passengerName, status: t.status, driver: t.driverId ? (findUser(t.driverId) || {}).name || '' : t.farmout ? 'Partner' : '', unassigned: t.status === 'confirmed' && !t.farmout, pos: addressPoint(c, t.pickup) }));
      return { center: REGION_CENTER[region], landmarks: (LANDMARKS[region] || []).map(([name, lat, lng]) => ({ name, lat, lng })), cars, pickups, at: n.toISOString() };
    });

    // The office can close a no-show at any point once a driver has the trip.
    def('dispatch.noShow', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      { notWithPartner(t); notPendingAff(t); }
      if (!['accepted', 'en_route', 'arrived'].includes(t.status)) fail('Only a trip whose driver has accepted it can be marked a no-show.');
      markNoShow(t, ctx.user.name, a.note);
      return tripView(t);
    });
    def('dispatch.suggest', STAFF, false, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      return rankDrivers(t).slice(0, 6);
    });
    def('dispatch.autoAssign', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      { notWithPartner(t); notPendingAff(t); }
      if (!['confirmed', 'assigned'].includes(t.status)) fail('Only trips without an accepted driver can be auto-assigned.');
      const keep = { driverId: t.driverId, status: t.status };
      if (t.driverId) t.passedBy = [...new Set([...(t.passedBy || []), t.driverId])];
      t.driverId = null; t.vehicleId = null; t.status = 'confirmed';
      const best = autoAssign(t, ctx.user.name);
      if (!best) {
        if (keep.driverId) { t.passedBy = t.passedBy.filter((x) => x !== keep.driverId); Object.assign(t, keep); }
        fail('No free driver with a suitable car for this trip. Check the suggestions or send it to a partner company.');
      }
      t.needsDriver = null;
      return { ...tripView(t), warnings: assignWarnings(t), picked: best };
    });
    def('dispatch.rules', STAFF, false, (ctx) => dcfg(ctx.company));
    // Message wording: defaults, the company's own, and a preview on a real trip.
    def('dispatch.templates', STAFF, false, (ctx) => {
      const own = ctx.company.templates || {};
      const mine = db.trips.filter((t) => t.companyId === ctx.company.id), soon = mine.filter((t) => t.pickupAt > now().toISOString()).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt));
      const sample = soon.find((t) => t.driverId) || soon[0] || mine[mine.length - 1];
      return { signer: ctx.company.emailSigner || '', list: Object.entries(MSG_TEMPLATES).map(([key, m]) => ({ key, label: m.label, default: m.text, text: own[key] || '', preview: sample ? msgText(sample, key) : '' })) };
    });
    def('dispatch.saveTemplates', ['admin'], true, (ctx, a) => {
      const out = {};
      for (const [k, v] of Object.entries(a.templates || {})) {
        if (!MSG_TEMPLATES[k]) continue;
        const t = str(v, 1000);
        if (!t || t === MSG_TEMPLATES[k].text) continue;
        const bad = (t.match(/\{(\w+)\}/g) || []).map((x) => x.slice(1, -1)).filter((x) => !MSG_WORDS.includes(x));
        if (bad.length) fail(`${MSG_TEMPLATES[k].label}: {${bad[0]}} isn't a word we can fill in.`);
        out[k] = t;
      }
      ctx.company.templates = out;
      if ('signer' in a) { const n = str(a.signer, 60); if (n) ctx.company.emailSigner = n; else delete ctx.company.emailSigner; }
      return { ok: true, saved: Object.keys(out).length };
    });
    def('dispatch.clientMsgs', STAFF, false, (ctx) => cmsg(ctx.company));
    def('dispatch.saveClientMsgs', ['admin'], true, (ctx, a) => {
      const r = a.settings || {}, cur = cmsg(ctx.company);
      const b = (k) => (k in r ? !!r[k] : cur[k]);
      ctx.company.clientMsgs = { confirmText: b('confirmText'), confirmEmail: b('confirmEmail'), officeNew: b('officeNew'), remind24: b('remind24'), approach: b('approach'), review: b('review'), reviewPrivate: b('reviewPrivate'), invoiceRemind48: b('invoiceRemind48'), officePaid: b('officePaid'), confirmOnText: b('confirmOnText'), reviewDelayMin: Math.min(1440, Math.max(0, Math.round(num(r.reviewDelayMin, cur.reviewDelayMin)))) };
      // Optional outside review page (Google, Yelp). Empty: our own review page.
      for (const [k, label] of [['reviewUrl', 'Google review link'], ['reviewTripadvisor', 'Tripadvisor review link'], ['reviewYelp', 'Yelp review link']]) {
        const ru = k in r ? str(r[k], 300) : cur[k] || '';
        if (ru && !/^https:\/\/[^\s]+\.[^\s]+$/i.test(ru)) fail(`The ${label} must be a full web address starting with https://`);
        if (ru) ctx.company.clientMsgs[k] = ru;
      }
      return clone(ctx.company.clientMsgs);
    });
    def('dispatch.saveRules', ['admin'], true, (ctx, a) => {
      const c = ctx.company, r = a.rules || {};
      const int = (v, lo, hi, d) => { const x = Math.round(num(v, d)); return Math.min(hi, Math.max(lo, x)); };
      const cur = dcfg(c);
      c.dispatch = {
        autoAssign: 'autoAssign' in r ? !!r.autoAssign : cur.autoAssign,
        horizonHours: int(r.horizonHours, 1, 168, cur.horizonHours),
        acceptMin: int(r.acceptMin, 2, 240, cur.acceptMin),
        onNoAnswer: r.onNoAnswer === 'office' ? 'office' : r.onNoAnswer === 'next' ? 'next' : cur.onNoAnswer,
        remindEvening: 'remindEvening' in r ? !!r.remindEvening : cur.remindEvening,
        eveningHour: int(r.eveningHour, 12, 23, cur.eveningHour),
        remindBeforeMin: int(r.remindBeforeMin, 0, 720, cur.remindBeforeMin),
        lateStartMin: int(r.lateStartMin, 0, 240, cur.lateStartMin),
        lateAlert1: int(r.lateAlert1, 0, 240, cur.lateAlert1),
        lateAlert2: int(r.lateAlert2, 0, 240, cur.lateAlert2),
        minNoticeHours: int(r.minNoticeHours, 0, 72, cur.minNoticeHours),
        wakeCall: 'wakeCall' in r ? !!r.wakeCall && r.wakeCall !== 'false' : cur.wakeCall,
        wakeMin: int(r.wakeMin, 15, 300, cur.wakeMin),
        wakeBeforeHour: int(r.wakeBeforeHour, 1, 24, cur.wakeBeforeHour),
        wakeRetryMin: int(r.wakeRetryMin, 3, 60, cur.wakeRetryMin),
      };
      // Trips parked for lack of a driver get another try under the new rules.
      if (c.dispatch.autoAssign) for (const t of db.trips) if (t.companyId === c.id && t.status === 'confirmed') t.needsDriver = null;
      return clone(c.dispatch);
    });
    def('dispatch.markPaid', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      if (t.invoiceId) fail('This trip is on an invoice. Mark the invoice paid instead.');
      const keep = t.payment.charges ? { charges: t.payment.charges } : {};
      if (a.unpaid) t.payment = { status: 'unpaid', method: t.cardToken && cardsOn(ctx.company) ? 'card_on_file' : null, paidAt: null, ...keep };
      else t.payment = { status: 'paid', method: ['cash', 'card', 'invoice'].includes(a.method) ? a.method : 'card', paidAt: now().toISOString(), ...keep };
      if (onFile(t)) settle(t);
      return tripView(t);
    });
    // ---- Event quotes ----------------------------------------------------------
    // A customer (or the office, for a phone call) asks for a price on an event:
    // one or more rides, each with a vehicle type and how many vehicles. The
    // office prices each line (suggested from the normal rates), sends the quote
    // with a deposit, and the customer accepts on the quote page. Accepting takes
    // the deposit and books one trip per vehicle.
    const QUOTE_LABELS = { new: 'Needs a price', sent: 'Sent', accepted: 'Accepted', declined: 'Declined', expired: 'Expired', cancelled: 'Cancelled' };
    const qcfg = (c) => ({ ...DEFAULT_QUOTE, ...(c.quoteCfg || {}) });
    const quoteUrl = (q) => `${linkBase(coOf(q))}#quote.${q.token}`;
    const todayIn = (c) => localParts(now().toISOString(), c.timezone).date;
    // Sent quotes lapse after their valid-until date without anyone touching them.
    const qStatus = (q, c) => q.status === 'sent' && q.validUntil && todayIn(c) > q.validUntil ? 'expired' : q.status;
    const splitPax = (total, n, i) => Math.floor(total / n) + (i < total % n ? 1 : 0);
    function qlog(q, what, by) { q.history = q.history || []; q.history.push({ at: now().toISOString(), what, by: by || '' }); }
    function cleanQuoteLines(c, lines, { allowPast, keepPrice } = {}) {
      if (!Array.isArray(lines) || !lines.length) fail('Add at least one ride.');
      if (lines.length > 12) fail('A quote can have up to 12 rides.');
      return lines.map((l, i) => {
        const count = Math.round(num(l.count, 1));
        if (!(count >= 1 && count <= 20)) fail(`Ride ${i + 1}: choose 1 to 20 vehicles.`);
        const pax = Math.round(num(l.passengers, 1));
        if (!(pax >= 1 && pax <= 400)) fail(`Ride ${i + 1}: enter how many passengers.`);
        let b;
        try { b = cleanBooking(c, { ...l, passengers: splitPax(pax, count, 0) }, { allowPast }); } catch (e) { fail(`Ride ${i + 1}: ${e.message}`); }
        const price = keepPrice && l.unitPrice !== '' && l.unitPrice != null ? Math.max(0, round2(num(l.unitPrice, 0))) : null;
        // Optional contact for this group (bridal party, groomsmen...): the
        // chauffeur's texts for this ride go to it instead of the organizer.
        const phone = str(l.phone, 30);
        const digits = phone.replace(/\D/g, '').length;
        if (phone && (digits < 7 || digits > 15)) fail(`Ride ${i + 1}: check the phone number.`);
        return { service: b.service, pickup: b.pickup, dropoff: b.dropoff, pickupAt: b.pickupAt, hours: b.hours, vehicleType: b.vehicleType, flight: b.flight, count, passengers: pax, notes: str(l.notes, 200), phone, unitPrice: price };
      });
    }
    function quoteTotals(q) {
      const total = round2(q.lines.reduce((s, l) => s + (l.unitPrice || 0) * l.count, 0));
      return { total };
    }
    function quoteView(q, staff) {
      const c = findCompany(q.companyId);
      const status = qStatus(q, c);
      const out = {
        id: q.id, number: q.number, status, statusLabel: QUOTE_LABELS[status], company: pubCompany(c), contact: clone(q.contact), eventType: q.eventType, eventName: q.eventName, eventDate: q.lines.length ? q.lines.map((l) => l.pickupAt).sort()[0] : null,
        notes: q.notes, message: q.message, depositPct: q.depositPct, validUntil: q.validUntil, createdAt: q.createdAt, sentAt: q.sentAt || null, decidedAt: q.decidedAt || null, declineReason: q.declineReason || '',
        depositPaid: q.depositPaid ? clone(q.depositPaid) : null, ...quoteTotals(q), source: q.source, direct: !!q.direct,
        card: pubCard(q.card), cards: cardsOn(c), chargeWhen: atBooking(c) ? 'booking' : 'before', chargeHours: pcfg(c).chargeHours, needsCard: status === 'accepted' && cardsOn(c) && !q.card && (q.tripIds || []).some((tid) => { const t = db.trips.find((x) => x.id === tid); return t && onFile(t) && !['completed', 'cancelled'].includes(t.status); }),
        lines: q.lines.map((l) => ({ ...clone(l), serviceLabel: SERVICES[l.service], lineTotal: round2((l.unitPrice || 0) * l.count) })),
        trips: (q.tripIds || []).map((tid) => db.trips.find((t) => t.id === tid)).filter(Boolean).map((t) => ({ id: t.id, ref: t.ref, pickupAt: t.pickupAt, vehicleType: t.vehicleType, status: t.status, statusLabel: STATUS_LABELS[t.status] })),
      };
      if (staff) {
        const cust = q.customerId && findUser(q.customerId);
        out.token = q.token; out.history = clone(q.history || []); out.customer = cust ? { id: cust.id, name: cust.name } : null;
        out.lines.forEach((l, i) => {
          const src = q.lines[i];
          const fleet = db.vehicles.filter((v) => v.companyId === c.id && v.status === 'active' && v.type === src.vehicleType).length;
          try { l.suggested = quote(c, { ...src, passengers: splitPax(src.passengers, src.count, 0) }, priceCtx(c, src, cust)).total; } catch (e) { l.suggested = null; }
          l.fleet = fleet;
          if (src.count > fleet) l.warning = `You have ${fleet} ${src.vehicleType}${fleet === 1 ? '' : 's'}. Send the rest to a partner company once it's booked.`;
        });
      }
      return out;
    }
    function quoteSay(q, sms, email) {
      for (const [recipient, channel, body] of [[q.contact.smsOk === false ? '' : q.contact.phone, 'sms', sms], [q.contact.email, 'email', email]]) {
        if (!recipient || !body) continue;
        db.messages.unshift({ id: id('msg'), companyId: q.companyId, tripId: null, quoteId: q.id, ref: q.number, at: now().toISOString(), recipient, channel, body, kind: 'quote' });
      }
      if (db.messages.length > 600) db.messages.length = 600;
    }
    function cleanContact(a) {
      const contact = { name: str(a.name, 80), phone: str(a.phone, 30), email: str(a.email, 120).toLowerCase(), org: str(a.org, 80) };
      // Online the person ticks the text consent box; staff typing a quote leave it unset.
      if ('smsOk' in a) contact.smsOk = a.smsOk === true || a.smsOk === 'on' || a.smsOk === 'true';
      if (!contact.name) fail('Enter the name of the person planning the event.');
      if (!contact.phone && !contact.email) fail('Enter a phone number or email so we can send the quote.');
      if (contact.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact.email)) fail('Check the email address.');
      return contact;
    }
    function newQuote(c, a, source, customer, by) {
      const contact = cleanContact(a.contact || {});
      const lines = cleanQuoteLines(c, a.lines, { allowPast: source !== 'online', keepPrice: source !== 'online' });
      c.nextQuote = (c.nextQuote || 0) + 1;
      const q = {
        id: id('quote'), companyId: c.id, number: `${c.refPrefix}-Q-${String(c.nextQuote).padStart(4, '0')}`, token: randomId(8), status: 'new', source,
        customerId: customer ? customer.id : null, contact, eventType: EVENT_TYPES.includes(a.eventType) ? a.eventType : 'Other', eventName: str(a.eventName, 100), notes: str(a.notes, 800),
        lines, message: str(a.message, 800), validUntil: '', createdAt: now().toISOString(), history: [], tripIds: [],
      };
      qlog(q, source === 'online' ? 'Requested online' : 'Created by the office', by || contact.name);
      db.quotes.push(q);
      return q;
    }
    // Books one trip per vehicle at the quoted price, each on the card saved
    // with the quote. One confirmation goes to the contact instead of one per car.
    function bookQuote(q, by, card) {
      const c = findCompany(q.companyId);
      const cust = q.customerId && findUser(q.customerId);
      const { total } = quoteTotals(q);
      const label = [q.eventType, q.eventName].filter(Boolean).join(': ');
      const made = [];
      if (card) q.card = clone(card);
      const units = q.lines.flatMap((l) => Array.from({ length: l.count }, (_, i) => ({ l, i })));
      units.forEach(({ l, i }, k) => {
        const b = cleanBooking(c, { ...l, passengers: splitPax(l.passengers, l.count, i), passengerName: q.contact.name + (l.count > 1 ? ` (car ${i + 1} of ${l.count})` : ''), passengerPhone: l.phone || q.contact.phone, passengerEmail: q.contact.email, ...(!l.phone && 'smsOk' in q.contact ? { smsOk: q.contact.smsOk } : {}), notes: [`Quote ${q.number}${label ? ` (${label})` : ''}`, l.notes].filter(Boolean).join('. ') }, { allowPast: false });
        const t = newTrip(c, b, cust || null, q.source === 'online' ? 'online' : 'phone', by, '', true);
        t.quoteId = q.id; t.quoteNumber = q.number; t.priceOverride = l.unitPrice; reprice(t, 'new');
        if (q.src) t.src = clone(q.src);
        if (q.termsAgreed) t.termsAgreed = clone(q.termsAgreed);
        if (onFile(t) && q.card) t.card = clone(q.card);
        made.push(t);
      });
      q.tripIds = made.map((t) => t.id);
      q.status = 'accepted'; q.decidedAt = now().toISOString();
      const first = made.map((t) => t.pickupAt).sort()[0];
      const refs = made.map((t) => t.ref).join(', ');
      const ph = pcfg(c).chargeHours, onCard = made.some(onFile);
      const cardLine = !onCard ? '' : q.card ? (atBooking(c) ? ` The rides are charged to your card ending ${q.card.last4} now.` : ` Nothing is charged now; each ride goes on your card ending ${q.card.last4} ${ph} hours before pickup.`) : ` Please add a card for the rides: ${quoteUrl(q)}`;
      quoteSay(q, `${c.name}: quote ${q.number} is booked. ${made.length} vehicle${made.length === 1 ? '' : 's'} from ${fmtLocal(first, c, true)}.${cardLine}`,
        `${c.name}: thank you, your ${label || 'event'} is booked. Quote ${q.number}, total $${money(total)}. Trips: ${refs}. First pickup ${fmtLocal(first, c, true)}.${cardLine} We'll send each chauffeur's details on the day.${c.phone ? ` Questions? Call ${c.phone}.` : ''}`);
      for (const t of made) payStep(t);
      return made;
    }
    // Whoever books the quote online is the contact on every trip: the name and
    // mobile they type replace what the request had.
    function bookingContact(a) {
      const name = str(a.name, 80), phone = str(a.phone, 30);
      if (!name) fail('Type your name to accept the quote.');
      if (phone.replace(/\D/g, '').length < 7) fail('Enter a mobile number so the chauffeur can reach you on the day.');
      return { name, phone, ...('smsOk' in a ? { smsOk: a.smsOk === true || a.smsOk === 'true' } : {}) };
    }
    function quoteCard(q, card) {
      q.card = clone(card);
      for (const tid of q.tripIds || []) { const t = db.trips.find((x) => x.id === tid); if (t && onFile(t) && !['completed', 'cancelled'].includes(t.status)) attachCard(t, card); }
      qlog(q, `Card ending ${card.last4} saved for the rides`, card.by || q.contact.name);
    }
    const quoteByToken = (tok) => { const q = str(tok, 40) && db.quotes.find((x) => x.token === str(tok, 40)); if (!q) fail('This quote link is not valid.', 404); return q; };
    const ownQuote = (ctx, qid) => { const q = db.quotes.find((x) => x.id === qid && x.companyId === ctx.company.id); if (!q) fail('Quote not found.', 404); return q; };

    def('public.requestQuote', 'public', true, (ctx, a) => {
      const c = companyBySlug(a.slug);
      const s = ctx.token && db.sessions[ctx.token];
      const u = s && findUser(s.userId);
      const cust = u && u.role === 'customer' && u.companyId === c.id && u.active !== false ? u : null;
      if (Array.isArray(a.lines)) for (const l of a.lines) if (l && l.pickupAt && !isNaN(new Date(l.pickupAt))) checkNotice(c, new Date(l.pickupAt).toISOString());
      const q = newQuote(c, a, 'online', cust, null);
      { const src = cleanSrc(a.src); if (src) q.src = src; }
      quoteSay(q, `${c.name}: we got your quote request ${q.number}. We'll text you the price soon.`, `${c.name}: thank you for your quote request ${q.number}${q.eventName ? ` for ${q.eventName}` : ''}. Our team is pricing it now and will send you a link to review and book.`);
      return { number: q.number, company: pubCompany(c) };
    });
    // Event rides booked straight away (Dawit 2026-10-27): each vehicle is priced
    // at the company's normal rates, then the customer books on the quote page.
    function eventPrices(c, lines) {
      return (Array.isArray(lines) ? lines.slice(0, 12) : []).map((l) => {
        const count = Math.min(20, Math.max(1, Math.round(num(l && l.count, 1)))), pax = Math.max(1, Math.round(num(l && l.passengers, 1)));
        try {
          const b = cleanBooking(c, { ...l, passengers: splitPax(pax, count, 0) }, { allowPast: false });
          const each = round2(quoteFor(c, b, null).total);
          return { each, count, total: round2(each * count) };
        } catch (e) { return { error: e.message, count }; }
      });
    }
    def('public.eventPrice', 'public', false, (ctx, a) => ({ lines: eventPrices(companyBySlug(a.slug), a.lines) }));
    def('public.eventBook', 'public', true, (ctx, a) => {
      const c = companyBySlug(a.slug);
      const s = ctx.token && db.sessions[ctx.token];
      const u = s && findUser(s.userId);
      const cust = u && u.role === 'customer' && u.companyId === c.id && u.active !== false ? u : null;
      if (Array.isArray(a.lines)) for (const l of a.lines) if (l && l.pickupAt && !isNaN(new Date(l.pickupAt))) checkNotice(c, new Date(l.pickupAt).toISOString());
      const q = newQuote(c, a, 'online', cust, null);
      { const src = cleanSrc(a.src); if (src) q.src = src; }
      const prices = eventPrices(c, q.lines);
      const bad = prices.findIndex((x) => x.error);
      if (bad >= 0) { db.quotes.splice(db.quotes.indexOf(q), 1); c.nextQuote--; fail(`Ride ${bad + 1}: ${prices[bad].error}`); }
      q.lines.forEach((l, i) => { l.unitPrice = prices[i].each; });
      q.status = 'sent'; q.sentAt = now().toISOString(); q.direct = true;
      q.validUntil = new Date(Date.parse(todayIn(c) + 'T12:00:00Z') + qcfg(c).validDays * 86400e3).toISOString().slice(0, 10);
      qlog(q, 'Priced at your rates for booking online', q.contact.name);
      return { token: q.token, number: q.number, total: quoteTotals(q).total };
    });
    // The card link: anyone with it can add or replace the card for that ride.
    const tripByCardToken = (tok) => { const t = str(tok, 40) && db.trips.find((x) => x.cardToken === str(tok, 40)); if (!t || !onFile(t)) fail('This card link is not valid.', 404); return t; };
    function cardPage(t) {
      const c = findCompany(t.companyId), pv = payView(t);
      return { company: pubCompany(c), ref: t.ref, pickupAt: t.pickupAt, pickupLabel: fmtLocal(t.pickupAt, c, true), pickup: t.pickup, dropoff: t.dropoff, service: SERVICES[t.service], vehicleType: t.vehicleType, passengerName: t.passengerName, total: t.price.total,
        status: t.status, statusLabel: t.noShow ? 'No-show' : STATUS_LABELS[t.status], card: pubCard(t.card), closed: t.status === 'cancelled' || (t.status === 'completed' && t.payment.status === 'paid'),
        chargeAt: pv.chargeAt, chargeLabel: fmtLocal(pv.chargeAt, c, true), chargeWhen: pv.chargeWhen, chargeHours: pv.chargeHours, paid: pv.paid, balance: pv.balance, failed: pv.failed, fareCharged: pv.fareCharged };
    }
    def('public.cardInfo', 'public', false, (ctx, a) => cardPage(tripByCardToken(a.token)));
    def('public.saveCard', 'public', true, (ctx, a) => {
      const t = tripByCardToken(a.token);
      if (payMode !== 'demo') fail(payMode !== 'off' ? 'Your card is saved on a secure payment page. Reload and try again.' : "Card payments aren't set up yet.");
      if (t.status === 'cancelled' || (t.status === 'completed' && t.payment.status === 'paid')) fail('This ride is closed.');
      const cu = t.customerId && findUser(t.customerId);
      const card = demoCard(a.card || a, cu ? cu.name : t.passengerName);
      if (cu) saveCustomerCard(cu, card);
      if (!t.card || t.card.savedAt !== card.savedAt || t.card.last4 !== card.last4) attachCard(t, card);
      return cardPage(t);
    });
    def('public.viewQuote', 'public', false, (ctx, a) => { const q = quoteByToken(a.token); return { ...quoteView(q, false), terms: findCompany(q.companyId).terms || '' }; });
    def('public.acceptQuote', 'public', true, (ctx, a) => {
      const q = quoteByToken(a.token);
      const c = findCompany(q.companyId);
      const st = qStatus(q, c);
      if (st === 'accepted') fail('This quote is already booked.');
      if (st === 'expired') fail(`This quote expired on ${q.validUntil}. Call ${c.name} for a new one.`);
      if (st !== 'sent') fail('This quote is not open for booking.');
      const who = bookingContact(a);
      q.termsAgreed = agreeTerms(c, a, who.name) || undefined;
      // With Stripe the card is saved on Stripe's page first (pay.complete books
      // it). A company without card payments books now and collects later.
      if (cardsOn(c) && payMode !== 'demo') fail('Your card is saved on a secure payment page. Reload and tap the button again.');
      const card = cardsOn(c) ? demoCard(a.card || {}, who.name) : null;
      Object.assign(q.contact, who);
      bookQuote(q, who.name, card);
      qlog(q, `Accepted online by ${who.name}${card ? `, card ending ${card.last4} saved` : ''}`, who.name);
      return quoteView(q, false);
    });
    // A card for a quote the office booked without one: goes on every open ride.
    def('public.saveQuoteCard', 'public', true, (ctx, a) => {
      const q = quoteByToken(a.token);
      if (payMode !== 'demo') fail(payMode !== 'off' ? 'Your card is saved on a secure payment page. Reload and try again.' : "Card payments aren't set up yet.");
      if (qStatus(q, findCompany(q.companyId)) !== 'accepted') fail('This quote is not booked yet.');
      quoteCard(q, demoCard(a.card || a, q.contact.name));
      return quoteView(q, false);
    });
    def('public.declineQuote', 'public', true, (ctx, a) => {
      const q = quoteByToken(a.token);
      if (qStatus(q, findCompany(q.companyId)) !== 'sent') fail('This quote is not open.');
      q.status = 'declined'; q.decidedAt = now().toISOString(); q.declineReason = str(a.reason, 300);
      qlog(q, 'Declined by the customer' + (q.declineReason ? `: ${q.declineReason}` : ''), q.contact.name);
      return quoteView(q, false);
    });
    def('customer.quotes', ['customer'], false, (ctx) => db.quotes.filter((q) => q.customerId === ctx.user.id).sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map((q) => ({ ...quoteView(q, false), token: q.token })));
    // ---- Leads board (Dawit 2026-12-04, HighLevel-style pipeline) --------------
    // One card per person who might book: quote requests (stage follows the
    // quote), unfinished online bookings, and leads the office adds by hand.
    const OPP_STAGES = ['new', 'quoted', 'booked', 'lost'];
    const OPP_NAME = { new: 'New', quoted: 'Quoted', booked: 'Booked', lost: 'Lost' };
    const quoteStage = (st) => (st === 'accepted' ? 'booked' : st === 'sent' ? 'quoted' : ['declined', 'cancelled', 'expired'].includes(st) ? 'lost' : 'new');
    function syncOpps(c) {
      db.opps = db.opps || [];
      const cut = now().getTime() - 120 * 86400e3;
      const byQuote = new Map(db.opps.filter((o) => o.companyId === c.id && o.quoteId).map((o) => [o.quoteId, o]));
      for (const q of db.quotes) {
        if (q.companyId !== c.id) continue;
        const st = qStatus(q, c);
        let o = byQuote.get(q.id);
        if (!o) {
          if (new Date(q.createdAt).getTime() < cut) continue;
          o = { id: id('opp'), companyId: c.id, createdAt: q.createdAt, source: q.source === 'online' ? 'Quote request' : 'Quote by the office', quoteId: q.id, notes: [],
            name: q.contact.name, phone: q.contact.phone || '', email: q.contact.email || '', what: [q.eventType, q.eventName].filter(Boolean).join(': ') || 'Quote', stage: quoteStage(st), qs: st };
          db.opps.push(o);
        } else if (o.qs !== st) { o.stage = quoteStage(st); o.qs = st; o.updatedAt = now().toISOString(); }
        o.value = round2(quoteTotals(q).total || 0); o.quoteNumber = q.number; o.quoteToken = q.token;
        if (st === 'accepted' && q.tripIds && q.tripIds[0]) o.tripId = q.tripIds[0];
      }
    }
    // A new ride from the same phone or email closes their open card as Booked.
    function oppBooked(company, t) {
      const ph = phoneKey(t.passengerPhone), em = String(t.passengerEmail || '').toLowerCase();
      // Open leads up to 120 days old; leads the system closed as Lost (ride
      // date passed) up to 30 days after that (Dawit 2026-12-30).
      const ms = now().getTime(), cut = ms - 120 * 86400e3;
      for (const o of db.opps || []) {
        if (o.companyId !== company.id || o.quoteId || new Date(o.createdAt).getTime() < cut) continue;
        const open = ['new', 'quoted'].includes(o.stage), autoLost = o.stage === 'lost' && o.autoLost && ms - new Date(o.autoLost).getTime() < 30 * 86400e3;
        if (!open && !autoLost) continue;
        if ((ph.length === 10 && phoneKey(o.phone) === ph) || (em && o.email === em)) {
          o.stage = 'booked'; delete o.autoLost; delete o.lostReason; o.tripId = t.id; o.tripRef = t.ref; o.value = t.price ? t.price.total : o.value; o.updatedAt = now().toISOString();
          o.notes = o.notes || []; o.notes.unshift({ id: id('on'), at: now().toISOString(), by: 'System', kind: 'note', text: `Booked ride ${t.ref}.` });
        }
      }
    }
    const oppView = (o) => {
      const q = o.quoteId && db.quotes.find((x) => x.id === o.quoteId);
      const ch = channelOf(q || o);
      return { ...clone(o), channel: ['Online (not tracked)', 'Phone and office'].includes(ch) ? '' : ch };
    };
    const ownOpp = (ctx, oid) => { const o = (db.opps || []).find((x) => x.id === oid && x.companyId === ctx.company.id); if (!o) fail('Lead not found.', 404); return o; };
    const oppLog = (o, by, kind, text) => { o.notes = o.notes || []; o.notes.unshift({ id: id('on'), at: now().toISOString(), by, kind, text: str(text, 1000) }); if (o.notes.length > 100) o.notes.length = 100; o.updatedAt = now().toISOString(); };
    // ---- Lead follow-ups (Dawit 2026-12-30) -------------------------------
    // A lead with a ride date still ahead can get a follow-up email; a lead
    // whose ride date has passed moves to Lost by itself.
    const oppRideMs = (o) => (o.ride && o.ride.pickupAt ? new Date(o.ride.pickupAt).getTime() : NaN);
    const oppRideText = (c, o) => { const r = o.ride || {}; return [r.vehicleType, r.pickupAt && fmtLocal(r.pickupAt, c, true), r.pickup && `from ${r.pickup}`, r.dropoff && `to ${r.dropoff}`].filter(Boolean).join(', '); };
    const lastFollow = (o) => Math.max(0, ...['unfinished', 'unfinished2', 'followUp'].map((k) => (o.auto && o.auto[k] && !isNaN(new Date(o.auto[k])) ? new Date(o.auto[k]).getTime() : 0)));
    // Who can get a follow-up now: open, not from a quote (quotes have their
    // own reminders), ride date at least 2 hours ahead, not emailed in 20 hours.
    function followUpList(c) {
      const ms = now().getTime(), out = { email: [], call: [] };
      for (const o of db.opps || []) {
        if (o.companyId !== c.id || o.hidden || o.quoteId || !['new', 'quoted'].includes(o.stage)) continue;
        const at = oppRideMs(o);
        if (!(at > ms + 2 * 3600e3)) continue;
        if (emailOk(o.email || '')) { if (ms - lastFollow(o) > 20 * 3600e3) out.email.push(o); }
        else if (o.phone) out.call.push(o);
      }
      return out;
    }
    function sendFollowUp(c, o, by) {
      const rule = autoCfg(c).find((r) => r.key === 'unfinished');
      const at = now().toISOString();
      if (!autoSend(c, { ...rule, key: 'followup' }, o.email, { name: o.name, ride: oppRideText(c, o) || 'your ride', link: `${siteOf(c)}#book.${c.slug}` })) return false;
      o.auto = { ...(o.auto || {}), followUp: at }; if (!o.auto.unfinished) o.auto.unfinished = 'manual';
      oppLog(o, by, 'email', 'Follow-up email sent: finish your booking.');
      return true;
    }
    const fuView = (c, o) => ({ id: o.id, name: o.name, email: o.email || '', phone: o.phone || '', ride: oppRideText(c, o), value: o.value || 0, last: lastFollow(o) ? new Date(lastFollow(o)).toISOString() : '' });
    def('dispatch.followUps', STAFF, false, (ctx) => {
      const f = followUpList(ctx.company);
      return { email: f.email.map((o) => fuView(ctx.company, o)), call: f.call.map((o) => fuView(ctx.company, o)) };
    });
    def('dispatch.sendFollowUps', STAFF, true, (ctx, a) => {
      const c = ctx.company, f = followUpList(c);
      const want = Array.isArray(a.ids) ? new Set(a.ids.map(String)) : null;
      let sent = 0;
      for (const o of f.email) if ((!want || want.has(o.id)) && sendFollowUp(c, o, ctx.user.name)) sent++;
      return { sent };
    });
    // Ride date passed and nobody booked: Lost. Runs on the timer.
    function leadTick() {
      let changed = false;
      const ms = now().getTime();
      for (const o of db.opps || []) {
        if (o.quoteId || !['new', 'quoted'].includes(o.stage)) continue;
        const at = oppRideMs(o);
        if (!(at < ms)) continue;
        o.stage = 'lost'; o.lostReason = 'Ride date passed'; o.autoLost = now().toISOString();
        oppLog(o, 'System', 'stage', 'Moved to Lost: ride date passed.');
        changed = true;
      }
      return changed;
    }
    def('dispatch.opps', STAFF, false, (ctx) => {
      syncOpps(ctx.company);
      const cut = now().getTime() - 60 * 86400e3;
      // Booked and lost cards leave the board after 60 days; open ones stay.
      const list = db.opps.filter((o) => o.companyId === ctx.company.id && !o.hidden && (['new', 'quoted'].includes(o.stage) || new Date(o.updatedAt || o.createdAt).getTime() >= cut));
      return { stages: OPP_STAGES, list: list.sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))).map(oppView) };
    });
    def('dispatch.saveOpp', STAFF, true, (ctx, a) => {
      const name = str(a.name, 80);
      if (name.length < 2) fail('Enter the name.');
      const email = str(a.email, 120).toLowerCase();
      if (email && !emailOk(email)) fail('Check the email address.');
      const value = round2(Math.max(0, num(a.value, 0)));
      let o = a.id ? ownOpp(ctx, a.id) : null;
      if (!o) {
        o = { id: id('opp'), companyId: ctx.company.id, createdAt: now().toISOString(), source: str(a.source, 40) || 'Added by the office', stage: 'new', notes: [] };
        db.opps = db.opps || []; db.opps.push(o);
        if (str(a.note)) oppLog(o, ctx.user.name, 'note', a.note);
      }
      Object.assign(o, { name, phone: str(a.phone, 30), email, what: str(a.what, 200), value, updatedAt: now().toISOString() });
      if (a.stage && OPP_STAGES.includes(a.stage) && a.stage !== o.stage) { oppLog(o, ctx.user.name, 'stage', `Moved to ${OPP_NAME[a.stage]}.`); o.stage = a.stage; }
      return oppView(o);
    });
    def('dispatch.oppStage', STAFF, true, (ctx, a) => {
      const o = ownOpp(ctx, a.id);
      if (!OPP_STAGES.includes(a.stage)) fail('Choose a stage.');
      if (a.stage !== o.stage) {
        oppLog(o, ctx.user.name, 'stage', `Moved to ${OPP_NAME[a.stage]}${a.stage === 'lost' && str(a.reason) ? ': ' + str(a.reason, 200) : ''}.`);
        o.stage = a.stage;
        if (a.stage === 'lost') o.lostReason = str(a.reason, 200);
      }
      return oppView(o);
    });
    def('dispatch.oppNote', STAFF, true, (ctx, a) => {
      const o = ownOpp(ctx, a.id);
      if (a.remove) { o.notes = (o.notes || []).filter((n) => n.id !== a.noteId); return oppView(o); }
      if (str(a.text).length < 2) fail('Write the note first.');
      oppLog(o, ctx.user.name, ['call', 'text', 'email', 'note'].includes(a.kind) ? a.kind : 'note', a.text);
      return oppView(o);
    });
    def('dispatch.deleteOpp', STAFF, true, (ctx, a) => {
      const o = ownOpp(ctx, a.id);
      // A quote's card would come back on the next sync, so it is only hidden.
      if (o.quoteId) o.hidden = true; else db.opps = db.opps.filter((x) => x !== o);
      return { ok: true };
    });
    // The public booking page saves what a guest has typed so far, once they
    // give a name and a phone or email. The office sees it as an unfinished booking.
    def('public.saveDraft', 'public', true, (ctx, a) => {
      const c = companyBySlug(a.slug);
      const key = str(a.draftKey, 40);
      if (!/^[A-Za-z0-9]{10,40}$/.test(key)) fail('Bad request.');
      const name = str(a.name, 80), phone = str(a.phone, 30), email = str(a.email, 120).toLowerCase();
      if (name.length < 2 || !(phoneKey(phone).length === 10 || emailOk(email))) return { ok: false };
      db.opps = db.opps || [];
      const hour = now().getTime() - 3600e3;
      let o = db.opps.find((x) => x.companyId === c.id && x.draftKey === key);
      if (!o) {
        if (db.opps.filter((x) => x.companyId === c.id && x.draftKey && new Date(x.createdAt).getTime() > hour).length >= 100) return { ok: false };
        const recent = now().getTime() - 7 * 86400e3;
        o = db.opps.find((x) => x.companyId === c.id && !x.quoteId && ['new', 'quoted'].includes(x.stage) && new Date(x.createdAt).getTime() > recent
          && ((phoneKey(phone).length === 10 && phoneKey(x.phone) === phoneKey(phone)) || (emailOk(email) && x.email === email)));
        if (!o) { o = { id: id('opp'), companyId: c.id, createdAt: now().toISOString(), source: 'Unfinished booking', stage: 'new', notes: [] }; db.opps.push(o); }
        { const src = cleanSrc(a.src); if (src && !o.src) o.src = src; }
        o.draftKey = key;
      }
      if (o.stage === 'booked') return { ok: true };
      const b = a.booking || {};
      const ride = { service: b.service === 'hourly' ? 'hourly' : 'transfer', pickup: str(b.pickup, 200), dropoff: str(b.dropoff, 200), pickupAt: b.pickupAt && !isNaN(new Date(b.pickupAt)) ? new Date(b.pickupAt).toISOString() : '',
        vehicleType: VEHICLE_TYPES.includes(b.vehicleType) ? b.vehicleType : '', passengers: Math.max(1, Math.min(60, Math.round(num(b.passengers, 1)))), hours: num(b.hours, 0), flight: str(b.flight, 20) };
      let value = o.value || 0;
      try { if (ride.pickup && (ride.dropoff || ride.service === 'hourly') && ride.pickupAt) value = round2(quoteFor(c, { ...b, priceOverride: null, adjustment: null }, null).total || 0); } catch (e) { /* price later */ }
      const when = ride.pickupAt ? fmtLocal(ride.pickupAt, c, true) : '';
      Object.assign(o, { name, phone: phone || o.phone || '', email: emailOk(email) ? email : o.email || '', ride, value,
        what: [ride.vehicleType, when, ride.pickup && `${ride.pickup}${ride.dropoff ? ' to ' + ride.dropoff : ''}`].filter(Boolean).join(' · ').slice(0, 300), updatedAt: now().toISOString() });
      return { ok: true };
    });
    def('dispatch.quotes', STAFF, false, (ctx) => db.quotes.filter((q) => q.companyId === ctx.company.id).sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map((q) => quoteView(q, true)));
    def('dispatch.getQuote', STAFF, false, (ctx, a) => quoteView(ownQuote(ctx, a.id), true));
    def('dispatch.saveQuote', STAFF, true, (ctx, a) => {
      const c = ctx.company;
      let q;
      if (!a.id) q = newQuote(c, a, 'phone', a.customerId ? db.users.find((u) => u.id === a.customerId && u.companyId === c.id && u.role === 'customer') : null, ctx.user.name);
      else {
        q = ownQuote(ctx, a.id);
        const st = qStatus(q, c);
        if (['accepted', 'cancelled'].includes(st)) fail(`This quote is ${QUOTE_LABELS[st].toLowerCase()} and can't be changed.`);
        if (a.contact) q.contact = cleanContact(a.contact);
        if (a.lines) q.lines = cleanQuoteLines(c, a.lines, { allowPast: true, keepPrice: true });
        if ('eventType' in a) q.eventType = EVENT_TYPES.includes(a.eventType) ? a.eventType : 'Other';
        if ('eventName' in a) q.eventName = str(a.eventName, 100);
        if ('notes' in a) q.notes = str(a.notes, 800);
        qlog(q, 'Edited', ctx.user.name);
      }
      if ('message' in a) q.message = str(a.message, 800);
      if ('validUntil' in a) { if (a.validUntil && !dateOk(a.validUntil)) fail('Choose a real date for "valid until".'); q.validUntil = a.validUntil || ''; }
      return quoteView(q, true);
    });
    def('dispatch.sendQuote', STAFF, true, (ctx, a) => {
      const c = ctx.company, q = ownQuote(ctx, a.id);
      const st = qStatus(q, c);
      if (['accepted', 'cancelled'].includes(st)) fail(`This quote is ${QUOTE_LABELS[st].toLowerCase()}.`);
      const miss = q.lines.findIndex((l) => !(l.unitPrice > 0));
      if (miss >= 0) fail(`Set a price for ride ${miss + 1} first.`);
      if (q.lines.some((l) => new Date(l.pickupAt).getTime() < now().getTime())) fail('One of the rides is in the past. Change its date first.');
      if (!q.validUntil || q.validUntil < todayIn(c)) q.validUntil = new Date(Date.parse(todayIn(c) + 'T12:00:00Z') + qcfg(c).validDays * 86400e3).toISOString().slice(0, 10);
      const resend = !!q.sentAt;
      q.status = 'sent'; q.sentAt = now().toISOString();
      const { total } = quoteTotals(q);
      const what = [q.eventType, q.eventName].filter(Boolean).join(': ') || 'your event';
      quoteSay(q, `${c.name}: your quote ${q.number} for ${what} is ready: $${money(total)}. Review and book: ${quoteUrl(q)}`,
        `${c.name}: here is your quote ${q.number} for ${what}. Total $${money(total)}${cardsOn(c) ? (atBooking(c) ? '. No deposit: you save a card when you book and the rides are charged then' : `. No deposit: you save a card when you book, and each ride is charged ${pcfg(c).chargeHours} hours before pickup`) : ''}. Valid until ${q.validUntil}.${q.message ? ` ${q.message}` : ''} Review and book online: ${quoteUrl(q)}`);
      qlog(q, resend ? 'Sent again' : 'Sent to the customer', ctx.user.name);
      return quoteView(q, true);
    });
    def('dispatch.quoteAction', STAFF, true, (ctx, a) => {
      const c = ctx.company, q = ownQuote(ctx, a.id), st = qStatus(q, c);
      if (a.action === 'cancel') {
        if (['accepted', 'cancelled'].includes(st)) fail('This quote is already closed.');
        q.status = 'cancelled'; q.decidedAt = now().toISOString(); qlog(q, 'Cancelled', ctx.user.name);
      } else if (a.action === 'reopen') {
        if (!['declined', 'expired', 'cancelled'].includes(st)) fail('Only declined, expired or cancelled quotes can be reopened.');
        q.status = 'new'; q.validUntil = ''; q.decidedAt = null; q.declineReason = ''; qlog(q, 'Reopened', ctx.user.name);
      } else if (a.action === 'accept') {
        if (!['new', 'sent', 'expired'].includes(st)) fail('This quote is closed.');
        const miss = q.lines.findIndex((l) => !(l.unitPrice > 0));
        if (miss >= 0) fail(`Set a price for ride ${miss + 1} first.`);
        bookQuote(q, ctx.user.name, null);
        qlog(q, `Booked by the office${cardsOn(c) ? '. The customer was sent a link to add a card' : ''}`, ctx.user.name);
      } else fail('Unknown action.');
      return quoteView(q, true);
    });

    // ---- HighLevel link (Dawit 2026-11-06) ------------------------------------
    // Leads from the company's HighLevel funnel arrive as quotes here (a
    // HighLevel workflow posts them to the inbound address). When the ride is
    // booked, done or cancelled, the matching HighLevel opportunity is moved, so
    // HighLevel stops chasing customers who already booked and its ads reports
    // count real sales. The network calls are made by server.js (highlevel.js).
    const HL_DEFAULT = { on: false, locationId: '', pipeline: 'Quote Pipeline', bookedStage: 'Booked', doneStage: 'Job Complete', token: '', key: '', since: '' };
    const hlcfg = (c) => ({ ...HL_DEFAULT, ...(c.hl || {}) });
    const hlToken = (h) => { if (!h.token) return ''; if (!opts.unseal) return h.token; const o = opts.unseal(h.token); return o && o.token ? o.token : ''; };
    const hlBase = () => (opts.publicUrl || '').replace(/#.*$/, '').replace(/\/?$/, '/');
    function hlView(c) {
      const h = hlcfg(c);
      return {
        on: !!h.on, locationId: h.locationId, pipeline: h.pipeline, bookedStage: h.bookedStage, doneStage: h.doneStage, tokenSet: !!h.token,
        inboundUrl: h.key ? `${hlBase()}hooks/highlevel/${c.slug}/${h.key}` : '', since: h.since || '',
        received: h.received || 0, lastLeadAt: h.lastLeadAt || null, synced: h.synced || 0, lastOkAt: h.lastOkAt || null,
        lastError: h.lastError || '', lastErrorAt: h.lastErrorAt || null, lastTest: h.lastTest || null,
      };
    }
    def('dispatch.highlevel', ['admin'], false, (ctx) => hlView(ctx.company));
    def('dispatch.saveHighlevel', ['admin'], true, (ctx, a) => {
      const c = ctx.company, h = hlcfg(c);
      const locationId = str(a.locationId, 60).replace(/\s+/g, '');
      if (locationId && !/^[A-Za-z0-9]{8,40}$/.test(locationId)) fail('Enter the HighLevel Location ID: letters and numbers only (Settings, Business Profile).');
      const token = str(a.token, 400).replace(/\s+/g, '');
      if (token && token.length < 20) fail('That token looks too short. Copy the whole Private Integration token from HighLevel.');
      const next = { ...h, locationId, pipeline: str(a.pipeline, 80) || HL_DEFAULT.pipeline, bookedStage: str(a.bookedStage, 80) || HL_DEFAULT.bookedStage, doneStage: str(a.doneStage, 80) || HL_DEFAULT.doneStage };
      if (token) next.token = opts.seal ? opts.seal({ token }) : token;
      if (a.clearToken) next.token = '';
      if (!next.key || a.newKey) next.key = randomId(16);
      next.on = !!a.on;
      if (next.on && !next.since) next.since = now().toISOString();
      // Also update rides booked in the last N days (to catch up the old quotes once).
      if (a.backfillDays) {
        const d = Math.round(num(a.backfillDays, 0));
        if (!(d >= 1 && d <= 365)) fail('Choose 1 to 365 days.');
        next.since = new Date(now().getTime() - d * 864e5).toISOString();
      }
      c.hl = next;
      return hlView(c);
    });

    // Every field of the webhook, by a key folded to letters and digits:
    // "Pickup Address", pickup_address and customData.pickupAddress all become pickupaddress.
    function hlFields(body) {
      const f = {};
      const put = (k, v) => {
        const n = String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!n || n in f || v == null || typeof v === 'object') return;
        const s = str(v, 400);
        if (s) f[n] = s;
      };
      const walk = (o, depth) => {
        if (!o || typeof o !== 'object' || depth > 2) return;
        for (const [k, v] of Object.entries(o)) {
          if (Array.isArray(v)) {
            if (v.every((x) => x == null || typeof x !== 'object')) put(k, v.filter((x) => x != null).join(', '));
            else for (const x of v) if (x && typeof x === 'object' && x.name != null) put(x.name, x.value);
          } else if (v && typeof v === 'object') walk(v, depth + 1);
          else put(k, v);
        }
      };
      walk(body && body.customData, 0);
      walk(body, 0);
      return f;
    }
    function hlPick(f, exact, loose) {
      for (const n of exact) if (f[n]) return f[n];
      for (const n of loose || []) { const k = Object.keys(f).find((x) => x.includes(n)); if (k) return f[k]; }
      return '';
    }
    function hlWhen(c, dateIn, timeIn) {
      const d = str(dateIn, 80), t = str(timeIn, 40);
      if (!d) return '';
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(d) && !t) { const x = new Date(d); if (!isNaN(x)) return x.toISOString(); }
      const p2 = (n) => String(n).padStart(2, '0');
      let date = '', m;
      if ((m = d.match(/(\d{4})-(\d{1,2})-(\d{1,2})/))) date = `${m[1]}-${p2(m[2])}-${p2(m[3])}`;
      else if ((m = d.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/))) date = `${m[3].length === 2 ? '20' + m[3] : m[3]}-${p2(m[1])}-${p2(m[2])}`;
      else {
        const clean = d.replace(/\b(\d{1,2})(st|nd|rd|th)\b/i, '$1').replace(/\bat\b.*$/i, '').replace(/\d{1,2}:\d{2}.*$/, '');
        const year = /\b\d{4}\b/.test(clean) ? '' : ` ${now().getUTCFullYear()}`;
        const x = new Date(clean + year);
        if (!isNaN(x)) {
          date = `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`;
          // "Jan 4" typed in November means next January.
          if (year && date < todayIn(c)) date = `${x.getFullYear() + 1}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`;
        }
      }
      if (!date) return '';
      // The time: from the time field, or from the date field once the date part is taken out.
      const src = t || d.replace(/\d{4}-\d{1,2}-\d{1,2}T?|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/g, ' ');
      const tm = [...src.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*([ap]\.?\s?m\.?)?(?=\W|$)/gi)].find((x) => x[2] || x[3]);
      let time = '';
      if (tm) {
        const ap = tm[3] ? tm[3].replace(/[\s.]/g, '').toLowerCase() : '';
        time = `${tm[1]}:${tm[2] || '00'}${ap ? ' ' + ap : ''}`;
      }
      const iso = localToIso(date, time || '12:00', c);
      return iso ? iso + (time ? '' : '|notime') : '';
    }
    function hlVehicle(text, pax) {
      const s = fold(text);
      if (/\bbus\b|coach|22/.test(s)) return 'Mini Bus';
      if (/sprinter|\b1[0-5]\b/.test(s)) return 'Sprinter Van';
      if (/\bvan\b|transit|\b[6-9]\b/.test(s)) return 'Business Van';
      if (/suv|suburban|escalade|navigator|yukon|tahoe/.test(s)) return 'SUV';
      if (/sedan|tesla|\bcar\b|xts|town ?car/.test(s)) return 'Sedan';
      return pax <= 3 ? 'Sedan' : pax <= 5 ? 'SUV' : pax <= 8 ? 'Business Van' : pax <= 14 ? 'Sprinter Van' : 'Mini Bus';
    }
    function hlLead(c, body) {
      const f = hlFields(body);
      const first = hlPick(f, ['firstname']), last = hlPick(f, ['lastname']);
      const lead = {
        contactId: str((body && body.contact && body.contact.id) || hlPick(f, ['contactid']), 60),
        opportunityId: str((body && body.opportunity && body.opportunity.id) || hlPick(f, ['opportunityid']), 60),
        name: hlPick(f, ['fullname', 'name', 'contactname']) || [first, last].filter(Boolean).join(' '),
        phone: hlPick(f, ['phone', 'phonenumber', 'mobile']), email: hlPick(f, ['email', 'emailaddress']).toLowerCase(),
        service: hlPick(f, ['servicetype', 'service', 'typeofservice']),
        pickup: hlPick(f, ['pickupaddress', 'pickuplocation', 'pickup', 'pickupfrom', 'from'], ['pickupaddr', 'pickuploc']),
        dropoff: hlPick(f, ['dropoffaddress', 'dropofflocation', 'dropoff', 'destination', 'dropoffto', 'to'], ['dropoffaddr', 'dropoffloc', 'destination']),
        date: hlPick(f, ['pickupdate', 'pickupdatetime', 'date', 'servicedate', 'traveldate', 'tripdate', 'eventdate'], ['pickupdate']),
        time: hlPick(f, ['pickuptime', 'time', 'servicetime'], ['pickuptime']),
        passengers: hlPick(f, ['numberofpassengers', 'passengers', 'passengercount', 'pax', 'howmanypassengers', 'guests'], ['passeng']),
        vehicle: hlPick(f, ['vehicletype', 'vehicle', 'vehiclepreference', 'preferredvehicle'], ['vehicle']),
        flight: hlPick(f, ['flightnumber', 'flight', 'flightno', 'airlineflight'], ['flight']),
        hours: hlPick(f, ['hours', 'numberofhours', 'howmanyhours']),
        notes: hlPick(f, ['notes', 'message', 'specialrequests', 'comments', 'additionalinformation', 'additionalnotes'], ['specialrequest', 'comment']),
        value: hlPick(f, ['quotedprice', 'quote', 'price', 'value', 'opportunityvalue', 'monetaryvalue']),
      };
      return lead;
    }
    function hlQuote(c, lead) {
      const pax = Math.max(1, Math.min(60, Math.round(num((String(lead.passengers).match(/\d+/) || [])[0], 1))));
      const hourly = /hour|as directed|charter/i.test(lead.service);
      const when = hlWhen(c, lead.date, lead.time);
      const raw = {
        service: hourly ? 'hourly' : 'transfer', pickup: lead.pickup, dropoff: lead.dropoff, pickupAt: when.replace(/\|notime$/, ''),
        hours: Math.round(num((String(lead.hours).match(/\d+/) || [])[0], 0)) || undefined, passengers: pax,
        vehicleType: hlVehicle(lead.vehicle, pax), flight: lead.flight,
      };
      const problems = [];
      if (when.endsWith('|notime')) problems.push('Pickup time not given (set to 12:00 PM)');
      let lines = [];
      try {
        const b = cleanBooking(c, raw, { allowPast: true, force: true });
        let unitPrice = null;
        // Flat-rate rides get their flat price straight away; others wait for the office.
        if (flatFor(c, b, b.vehicleType)) { try { unitPrice = round2(quoteFor(c, b, null).total); } catch (e) { unitPrice = null; } }
        lines = [{ service: b.service, pickup: b.pickup, dropoff: b.dropoff, pickupAt: b.pickupAt, hours: b.hours, vehicleType: b.vehicleType, flight: b.flight, count: 1, passengers: pax, notes: str(lead.notes, 200), phone: '', unitPrice }];
      } catch (e) { problems.push(`Add the ride: ${e.message}`); }
      const contact = { name: str(lead.name, 80) || str(lead.phone, 30) || str(lead.email, 120) || 'HighLevel lead', phone: str(lead.phone, 30), email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(lead.email) ? str(lead.email, 120) : '', org: '' };
      const said = [['Service', lead.service], ['Pickup', lead.pickup], ['Drop-off', lead.dropoff], ['Date', lead.date], ['Time', lead.time], ['Passengers', lead.passengers], ['Vehicle', lead.vehicle], ['Flight', lead.flight], ['Hours', lead.hours], ['HighLevel price', lead.value]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('; ');
      c.nextQuote = (c.nextQuote || 0) + 1;
      const q = {
        id: id('quote'), companyId: c.id, number: `${c.refPrefix}-Q-${String(c.nextQuote).padStart(4, '0')}`, token: randomId(8), status: 'new', source: 'highlevel',
        customerId: null, contact, eventType: 'Other', eventName: str(lead.service, 100) || 'Website lead',
        notes: str([problems.join('. '), said ? `From HighLevel: ${said}` : '', lead.notes].filter(Boolean).join('\n'), 800),
        lines, message: '', validUntil: '', createdAt: now().toISOString(), history: [], tripIds: [],
        hl: { contactId: lead.contactId, opportunityId: lead.opportunityId },
      };
      qlog(q, 'Came in from HighLevel', 'HighLevel');
      db.quotes.push(q);
      const o = officeEmail(c);
      if (o) db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, quoteId: q.id, ref: q.number, at: now().toISOString(), recipient: o, channel: 'email', kind: 'office',
        body: `New lead from HighLevel: quote ${q.number} for ${contact.name}${contact.phone ? `, ${contact.phone}` : ''}.\n${said || 'No ride details were sent.'}${problems.length ? `\nTo do: ${problems.join('. ')}.` : ''}\n\nOpen Quotes in LimoRelay to price and send it.` });
      return q;
    }
    // What HighLevel should show for a trip: booked, done or lost.
    const hlWant = (t) => t.status === 'cancelled' ? 'lost' : t.status === 'completed' ? 'done' : 'booked';
    // The fare for the whole booking: a round trip or a quote's rides count once, together.
    function hlValue(t) {
      const group = db.trips.filter((x) => x.companyId === t.companyId && x.status !== 'cancelled' && !x.officeDeleted && (x.id === t.id || (t.quoteId && x.quoteId === t.quoteId) || x.id === t.returnId || x.returnId === t.id));
      return round2(group.reduce((s, x) => s + num(x.price && x.price.total, 0), 0));
    }
    const hlSafeEq = (a, b) => { a = String(a || ''); b = String(b || ''); if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
    // Server side (server.js); never reachable from the browser API.
    const hl = {
      async inbound(slug, key, body) {
        await ensure();
        const c = db.companies.find((x) => x.slug === str(slug, 80));
        const h = c && hlcfg(c);
        if (!c || !hlSafeEq(key, h.key)) return { status: 404, error: 'Not found' };
        if (!h.on || c.status !== 'active') return { status: 409, error: 'The HighLevel link is switched off in LimoRelay.' };
        const lead = hlLead(c, body && typeof body === 'object' ? body : {});
        if (!lead.phone && !lead.email && !lead.name) return { status: 400, error: 'No name, phone or email in the webhook.' };
        // HighLevel can send the same lead twice; one quote per contact per 10 minutes.
        const since = now().getTime() - 10 * 60e3;
        const dup = db.quotes.find((q) => q.companyId === c.id && q.source === 'highlevel' && new Date(q.createdAt).getTime() > since && ((lead.contactId && q.hl && q.hl.contactId === lead.contactId) || (lead.phone && phoneKey(q.contact.phone) && phoneKey(q.contact.phone) === phoneKey(lead.phone))));
        if (dup) return { status: 200, number: dup.number, duplicate: true };
        const q = hlQuote(c, lead);
        c.hl = { ...h, received: (h.received || 0) + 1, lastLeadAt: now().toISOString() };
        save(db);
        return { status: 200, number: q.number };
      },
      // For the Test button: the company's keys, for its own admin only.
      async creds(token) {
        await ensure();
        const s = token && db.sessions[token];
        const u = s && findUser(s.userId);
        if (!u || u.role !== 'admin' || u.active === false) return null;
        const c = findCompany(u.companyId), h = c && hlcfg(c);
        if (!c) return null;
        return { companyId: c.id, token: hlToken(h), locationId: h.locationId, pipeline: h.pipeline, bookedStage: h.bookedStage, doneStage: h.doneStage };
      },
      async tested(companyId, result) {
        await ensure();
        const c = findCompany(companyId);
        if (!c) return;
        c.hl = { ...hlcfg(c), lastTest: { at: now().toISOString(), ok: !!result.ok, note: str(result.note || result.error, 300) } };
        save(db);
      },
      // Trips (and HighLevel quotes that ended without a ride) whose HighLevel state is behind.
      async pending(max) {
        await ensure();
        const jobs = [], nowIso = now().toISOString();
        for (const c of db.companies) {
          const h = hlcfg(c);
          if (!h.on || !h.locationId || c.status !== 'active') continue;
          const token = hlToken(h);
          if (!token) continue;
          const base = { companyId: c.id, token, locationId: h.locationId, pipeline: h.pipeline, bookedStage: h.bookedStage, doneStage: h.doneStage };
          const due = (s, want) => !(s && s.state === want) && !(s && s.want === want && ((s.tries || 0) >= 5 || (s.retryAt && s.retryAt > nowIso)));
          const trips = db.trips.filter((t) => t.companyId === c.id && !t.officeDeleted && (t.createdAt || '') >= h.since).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          for (const t of trips) {
            const want = hlWant(t);
            if (!due(t.hlSync, want)) continue;
            // A trip cancelled before HighLevel ever heard of it: nothing to undo there.
            if (want === 'lost' && !(t.hlSync && t.hlSync.oppId) && !(t.quoteId)) { t.hlSync = { state: 'lost', at: nowIso, note: 'Cancelled before it was sent to HighLevel' }; continue; }
            const q = t.quoteId && db.quotes.find((x) => x.id === t.quoteId);
            const cust = t.customerId && findUser(t.customerId);
            jobs.push({ ...base, kind: 'trip', id: t.id, ref: t.ref, want, value: hlValue(t), phone: t.passengerPhone || (cust && cust.phone) || (q && q.contact.phone) || '', email: t.passengerEmail || (cust && cust.email) || (q && q.contact.email) || '',
              contactId: (t.hlSync && t.hlSync.contactId) || (q && q.hl && q.hl.contactId) || '', opportunityId: (t.hlSync && t.hlSync.oppId) || (q && q.hl && q.hl.opportunityId) || '' });
            if (jobs.length >= (max || 20)) return jobs;
          }
          for (const q of db.quotes) {
            if (q.companyId !== c.id || q.source !== 'highlevel' || (q.tripIds || []).length || !['declined', 'cancelled', 'expired'].includes(qStatus(q, c)) || !due(q.hlSync, 'lost')) continue;
            jobs.push({ ...base, kind: 'quote', id: q.id, ref: q.number, want: 'lost', value: 0, phone: q.contact.phone, email: q.contact.email, contactId: (q.hl && q.hl.contactId) || '', opportunityId: (q.hl && q.hl.opportunityId) || '' });
            if (jobs.length >= (max || 20)) return jobs;
          }
        }
        return jobs;
      },
      async synced(results) {
        await ensure();
        const at = now().toISOString();
        for (const r of results || []) {
          const x = r.kind === 'quote' ? db.quotes.find((q) => q.id === r.id) : db.trips.find((t) => t.id === r.id);
          const c = x && findCompany(x.companyId);
          if (!x || !c) continue;
          const prev = x.hlSync || {}, h = hlcfg(c);
          if (r.ok || r.skip) {
            x.hlSync = { state: r.want, at, ...(r.oppId || prev.oppId ? { oppId: r.oppId || prev.oppId } : {}), ...(r.contactId || prev.contactId ? { contactId: r.contactId || prev.contactId } : {}), ...(r.skip ? { note: str(r.skip, 200) } : {}) };
            c.hl = r.ok ? { ...h, synced: (h.synced || 0) + 1, lastOkAt: at } : h;
          } else {
            if (r.clearOpp) { delete prev.oppId; const q = x.quoteId ? db.quotes.find((y) => y.id === x.quoteId) : r.kind === 'quote' ? x : null; if (q && q.hl) q.hl.opportunityId = ''; }
            const tries = (prev.want === r.want ? prev.tries || 0 : 0) + 1;
            x.hlSync = { ...prev, want: r.want, tries, retryAt: new Date(now().getTime() + tries * 10 * 60e3).toISOString(), error: str(r.error, 200) };
            c.hl = { ...h, lastError: str(`${r.ref}: ${r.error}`, 300), lastErrorAt: at };
          }
        }
        if ((results || []).length) save(db);
      },
    };

    def('dispatch.messages', STAFF, false, (ctx) => db.messages.filter((m) => m.companyId === ctx.company.id).slice(0, 150).map(hideLink));

    // ---- Two-way texting ------------------------------------------------------
    // Passengers (and drivers) can answer any text. Every company sends from the
    // platform's one Twilio number, so a reply goes to the company that last
    // texted that number, or else the one with that passenger's next ride. The
    // office reads and answers it in the Inbox.
    function phoneKey(s) {
      const d = String(s || '').replace(/\D/g, '');
      return d.length === 11 && d[0] === '1' ? d.slice(1) : d.length >= 7 ? d : '';
    }
    const inboxOf = () => db.inbox || (db.inbox = []);
    const STOP_WORDS = /^(stop|stopall|unsubscribe|cancel|end|quit|optout|revoke)$/i;
    const START_WORDS = /^(start|unstop|yes)$/i;
    const LIVE_STATUS = ['confirmed', 'assigned', 'accepted', 'en_route', 'arrived', 'on_board'];
    // The ride a conversation is most likely about: in progress or next, else the latest.
    function tripForPhone(companyId, key) {
      const mine = db.trips.filter((t) => t.companyId === companyId && phoneKey(t.passengerPhone) === key);
      const live = mine.filter((t) => LIVE_STATUS.includes(t.status)).sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
      return live[0] || mine.sort((a, b) => b.pickupAt.localeCompare(a.pickupAt))[0] || null;
    }
    function personForPhone(companyId, key) {
      const t = tripForPhone(companyId, key);
      const u = db.users.find((x) => x.companyId === companyId && x.active !== false && ['driver', 'customer'].includes(x.role) && phoneKey(x.phone) === key);
      if (u && u.role === 'driver') return { name: u.name, who: 'Driver', trip: null };
      return { name: (t && t.passengerName) || (u && u.name) || '', who: t || u ? 'Passenger' : '', trip: t };
    }
    function routeInbound(key) {
      const m = db.messages.find((x) => x.channel === 'sms' && x.companyId && phoneKey(x.recipient) === key);
      const ib = inboxOf().find((x) => x.companyId && x.key === key);
      const last = m && ib ? (m.at > ib.at ? m : ib) : m || ib;
      if (last && findCompany(last.companyId)) return last.companyId;
      const t = db.trips.filter((x) => phoneKey(x.passengerPhone) === key).sort((a, b) => (LIVE_STATUS.includes(b.status) - LIVE_STATUS.includes(a.status)) || b.pickupAt.localeCompare(a.pickupAt))[0];
      if (t) return t.companyId;
      const u = db.users.find((x) => x.companyId && x.active !== false && phoneKey(x.phone) === key);
      return u ? u.companyId : null;
    }
    const tripBrief = (t) => t ? { id: t.id, ref: t.ref, pickupAt: t.pickupAt, pickup: t.pickup, status: t.status } : null;
    function conversations(c) {
      const by = new Map();
      for (const x of inboxOf()) {
        if (x.companyId !== c.id || x.key === 'deleted') continue;
        const k = by.get(x.key) || { key: x.key, phone: '', last: null, unread: 0, count: 0 };
        if (!k.last) k.last = { body: x.body, at: x.at, dir: x.dir };
        if (!k.phone && x.phone) k.phone = x.phone;
        if (x.dir === 'in' && !x.read) k.unread++;
        k.count++;
        by.set(x.key, k);
      }
      return [...by.values()].map((k) => { const p = personForPhone(c.id, k.key); return { ...k, name: p.name, who: p.who, trip: tripBrief(p.trip) }; })
        .sort((a, b) => b.last.at.localeCompare(a.last.at));
    }
    const unreadTexts = (c) => inboxOf().filter((x) => x.companyId === c.id && x.dir === 'in' && !x.read && x.key !== 'deleted').length;
    // One conversation: what they texted, what the office answered, and the
    // automatic texts the system sent that number, oldest first.
    function threadView(c, key, tripId) {
      const p = personForPhone(c.id, key);
      const t = (tripId && db.trips.find((x) => x.id === tripId && x.companyId === c.id)) || p.trip;
      const mine = inboxOf().filter((x) => x.companyId === c.id && x.key === key);
      const linked = new Set(mine.map((x) => x.msgId).filter(Boolean));
      const auto = db.messages.filter((m) => m.companyId === c.id && m.channel === 'sms' && !linked.has(m.id) && phoneKey(m.recipient) === key)
        .map((m) => ({ id: m.id, dir: 'out', auto: true, body: hideLink(m).body, at: m.at, ref: m.ref, delivery: m.delivery || null }));
      const status = new Map(db.messages.filter((m) => linked.has(m.id)).map((m) => [m.id, m.delivery || null]));
      // Only the latest few automatic texts, for context. Both lists are newest
      // first; reversed, a tie on time keeps the order they happened.
      auto.length = Math.min(auto.length, 6); auto.reverse();
      const items = [...mine.slice().reverse().map((x) => ({ id: x.id, dir: x.dir, body: x.body, at: x.at, by: x.by || '', ref: x.ref || '', stop: !!x.stop, delivery: x.msgId ? status.get(x.msgId) || null : null })), ...auto]
        .sort((a, b) => a.at.localeCompare(b.at)).slice(-120);
      const phone = (mine.find((x) => x.phone) || {}).phone || (t && t.passengerPhone) || '';
      const texted = mine.some((x) => x.dir === 'in');
      return { key, phone, name: p.name || (t && t.passengerName) || '', who: p.who || (t ? 'Passenger' : ''), trip: tripBrief(t), items,
        optedOut: !!(db.smsOptOut || {})[key], noConsent: !texted && !!t && t.smsOk === false && phoneKey(t.passengerPhone) === key };
    }
    function threadKey(ctx, a) {
      if (a.tripId) {
        const t = ownTrip(ctx, str(a.tripId, 40));
        const key = phoneKey(t.passengerPhone);
        if (!key) fail('This ride has no passenger phone number.');
        return { key, tripId: t.id };
      }
      // A message left in the website chat or on a call with no number has a key
      // that is not a phone number (chat-…, call-…): open it by that key.
      const raw = str(a.key, 80);
      const key = phoneKey(raw) || (raw !== 'deleted' && inboxOf().some((x) => x.companyId === ctx.company.id && x.key === raw) ? raw : '');
      if (!key) fail('Conversation not found.', 404);
      return { key, tripId: null };
    }
    def('dispatch.inbox', STAFF, false, (ctx) => ({ conversations: conversations(ctx.company).slice(0, 200), unread: unreadTexts(ctx.company), live: !!(opts.live && opts.live.sms) }));
    def('dispatch.inboxCount', STAFF, false, (ctx) => ({ unread: unreadTexts(ctx.company) }));
    // Opening a conversation marks it read.
    def('dispatch.inboxThread', STAFF, false, (ctx, a) => {
      const { key, tripId } = threadKey(ctx, a);
      for (const x of inboxOf()) if (x.companyId === ctx.company.id && x.key === key && x.dir === 'in' && !x.read) { x.read = true; x.readBy = ctx.user.name; ctx.dirty = true; }
      return threadView(ctx.company, key, tripId);
    });
    // Delete a conversation from the Inbox: the texts they sent and the office's
    // answers. The ride's own message log and the phone number stay as they are.
    def('dispatch.inboxDelete', STAFF, true, (ctx, a) => {
      const { key } = threadKey(ctx, a);
      const all = inboxOf();
      const n = all.filter((x) => x.companyId === ctx.company.id && x.key === key).length;
      db.inbox = all.filter((x) => !(x.companyId === ctx.company.id && x.key === key));
      return { deleted: n, unread: unreadTexts(ctx.company) };
    });
    def('dispatch.inboxSend', STAFF, true, (ctx, a) => {
      const c = ctx.company;
      const { key, tripId } = threadKey(ctx, a);
      const text = str(a.body, 600).trim();
      if (!text) fail('Type a message first.');
      const th = threadView(c, key, tripId);
      if (th.optedOut) fail('They texted STOP, so texts to this number are off until they text START. Call or email them instead.');
      if (th.noConsent) fail("This passenger didn't agree to texts when they booked. Call or email them instead.");
      if (!th.phone) fail('No phone number for this conversation.');
      const t = th.trip && db.trips.find((x) => x.id === th.trip.id);
      // One number serves every company, so each text says who it's from.
      const body = text.toLowerCase().startsWith(c.name.toLowerCase()) ? text : `${c.name}: ${text}`;
      const at = now().toISOString();
      const msgId = id('msg');
      db.messages.unshift({ id: msgId, companyId: c.id, tripId: t ? t.id : null, ref: t ? t.ref : 'Inbox', at, recipient: th.phone, channel: 'sms', body, kind: 'chat', reply: true });
      if (db.messages.length > 600) db.messages.length = 600;
      inboxOf().unshift({ id: id('sms'), companyId: c.id, key, phone: th.phone, dir: 'out', body, at, by: ctx.user.name, tripId: t ? t.id : null, ref: t ? t.ref : '', msgId });
      for (const x of inboxOf()) if (x.companyId === c.id && x.key === key && x.dir === 'in' && !x.read) x.read = true;
      if (db.inbox.length > 3000) db.inbox.length = 3000;
      meterTexts();
      return threadView(c, key, tripId);
    });
    // A text that came in (from the server's Twilio webhook, or the sample data).
    // The confirmation by text, because the customer asked for it (Dawit 2026-12-15).
    // Their own request is the consent for this one text, so it goes even when the
    // texts box was not ticked. A number that texted STOP still gets nothing.
    function textConfirmation(t, by, how) {
      if (!t || !t.passengerPhone) return { ok: false, why: 'no mobile number on the ride' };
      if ((db.smsOptOut || {})[phoneKey(t.passengerPhone)]) return { ok: false, why: 'this number texted STOP' };
      db.messages.unshift({ id: id('msg'), companyId: t.companyId, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: t.passengerPhone, channel: 'sms', body: msgText(t, 'confirm_sms'), kind: 'confirm_text', reply: true });
      t.confirmTextAt = now().toISOString();
      log(t, 'confirm_resent', by, `Confirmation texted to ${t.passengerPhone}: ${how}`);
      return { ok: true };
    }
    const ASKS_CONFIRM = /\b(confirmation|confirm|itinerary|reservation details|booking details|trip details|ride details|my details)\b/i;
    function takeInbound({ from, body, sid, media, at }) {
      const key = phoneKey(from);
      if (!key) return { ok: false };
      if (sid && inboxOf().some((x) => x.sid === sid)) return { ok: true, duplicate: true };
      const words = String(body || '').trim();
      const stop = STOP_WORDS.test(words), start = START_WORDS.test(words);
      db.smsOptOut = db.smsOptOut || {};
      if (stop) db.smsOptOut[key] = now().toISOString();
      if (start) delete db.smsOptOut[key];
      const companyId = routeInbound(key);
      const p = companyId ? personForPhone(companyId, key) : { trip: null };
      inboxOf().unshift({ id: id('sms'), companyId, key, phone: str(from, 30), dir: 'in', body: str(words, 1600) + (media ? `${words ? ' ' : ''}[${media === 1 ? 'a picture' : media + ' pictures'}]` : ''), at: at || now().toISOString(), read: false,
        tripId: p.trip ? p.trip.id : null, ref: p.trip ? p.trip.ref : '', sid: str(sid, 64), ...(stop ? { stop: true } : {}), ...(start ? { start: true } : {}) });
      if (db.inbox.length > 3000) db.inbox.length = 3000;
      // A passenger's text during the ride also reaches the chauffeur.
      if (p.trip && p.who === 'Passenger' && words && !stop && !start && chatAllowed(p.trip)) {
        try { chatSend(p.trip, 'passenger', (p.trip.passengerName || 'Passenger').split(' ')[0], words, 'sms'); } catch (e) { /* too many or closed */ }
      }
      // A customer who texts to ask for the confirmation gets it back by text, once in 10 minutes.
      const co = companyId && findCompany(companyId);
      if (co && p.who === 'Passenger' && !stop && !start && words.length <= 160 && ASKS_CONFIRM.test(words) && cmsg(co).confirmOnText !== false) {
        const mine = db.trips.filter((x) => x.companyId === companyId && phoneKey(x.passengerPhone) === key && !['cancelled', 'completed', 'no_show'].includes(x.status) && new Date(x.pickupAt).getTime() > now().getTime() - 3 * 3600e3)
          .sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).slice(0, 3);
        for (const t of mine) if (!t.confirmTextAt || now().getTime() - new Date(t.confirmTextAt).getTime() > 10 * 60e3) textConfirmation(t, 'System', 'the customer asked by text');
      }
      return { ok: true, routed: !!companyId };
    }

    // ---- Text allowance -----------------------------------------------------
    // Each company gets textPlan().included texts a month (the owner can set a
    // different number per company). Bought packs top it up and never expire.
    // A text over 160 characters counts as several, the way carriers bill it.
    const textPlan = () => { const t = db.textPlan || {}; return { ...DEFAULT_TEXTS, ...t, plans: { ...DEFAULT_TEXTS.plans, ...(t.plans || {}) } }; };
    const textsIncluded = (c) => { if (c.textsIncluded != null) return c.textsIncluded; const tp = textPlan(); return tp.plans[c.plan] != null ? tp.plans[c.plan] : tp.included; };
    const segments = (body) => { const n = String(body || '').length; return n <= 160 ? 1 : Math.ceil(n / 153); };
    function texts(c) {
      const m = monthKey(now());
      if (!c.texts) c.texts = { month: m, used: 0, fromPacks: 0, credits: 0, held: 0, autoTopUp: false, packs: [], past: [], warned: '' };
      const x = c.texts;
      if (x.month !== m) {
        x.past = [{ month: x.month, used: x.used, held: x.held || 0, billable: x.billable || 0 }, ...(x.past || [])].slice(0, 12);
        Object.assign(x, { month: m, used: 0, fromPacks: 0, held: 0, billable: 0, warned: '' });
      }
      return x;
    }
    const textsLeft = (c) => { const x = texts(c); return Math.max(0, textsIncluded(c) - (x.used - x.fromPacks)) + x.credits; };
    function buyTexts(c, packs, by, auto, free) {
      const x = texts(c), tp = textPlan(), n = packs * tp.packSize;
      x.credits += n;
      x.packs = [{ id: id('txp'), at: now().toISOString(), texts: n, price: free ? 0 : round2(packs * tp.packPrice), by: by || '', auto: !!auto, free: !!free, invoiceId: null }, ...(x.packs || [])].slice(0, 50);
      x.warned = '';
      return x.packs[0];
    }
    function spendTexts(c, n) {
      const x = texts(c), inc = textsIncluded(c);
      if (textsLeft(c) < n && x.autoTopUp) {
        const p = buyTexts(c, Math.max(1, Math.ceil((n - textsLeft(c)) / textPlan().packSize)), 'Automatic top-up', true);
        companyEmail(c, `${c.name}: you ran out of texts this month, so we added ${p.texts} more for $${money(p.price)}. It goes on your next monthly invoice. Turn automatic top-up off in Texts & emails.`);
      }
      if (textPlan().payAsYouGo) {
        // Never runs out: texts past the free ones and bought credits are billed.
        for (let i = 0; i < n; i++) { if (x.used - x.fromPacks < inc) x.used++; else if (x.credits > 0) { x.credits--; x.fromPacks++; x.used++; } else { x.used++; x.billable = (x.billable || 0) + 1; } }
        return true;
      }
      if (textsLeft(c) < n) return false;
      for (let i = 0; i < n; i++) { if (x.used - x.fromPacks < inc) x.used++; else { x.credits--; x.fromPacks++; x.used++; } }
      return true;
    }
    function companyEmail(c, body) {
      const admin = db.users.find((u) => u.companyId === c.id && u.role === 'admin' && u.active !== false);
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: 'Texts', at: now().toISOString(), recipient: c.email || (admin && admin.email) || 'Company admin', channel: 'email', body, kind: 'texts', metered: true });
    }
    // Runs before every save: counts new texts against the allowance. When a
    // company is out, a passenger text goes by email instead (or is held when
    // the passenger already got the same message by email, or has no email).
    function meterTexts() {
      const touched = new Set();
      for (let i = db.messages.length - 1; i >= 0; i--) {
        const m = db.messages[i];
        if (m.metered) continue;
        m.metered = true;
        if (m.channel !== 'sms') continue;
        const c = findCompany(m.companyId);
        if (!c) continue;
        // No text consent from the passenger: email instead, or don't send.
        // A reply to someone who texted in is fine; a number that texted STOP is not.
        const tc = m.tripId && db.trips.find((x) => x.id === m.tripId);
        const stopped = (db.smsOptOut || {})[phoneKey(m.recipient)];
        if ((tc && tc.smsOk === false && m.recipient === tc.passengerPhone && !m.reply) || stopped) {
          const em = tc && m.recipient === tc.passengerPhone ? tc.passengerEmail : '';
          const dup = em && db.messages.some((o) => o !== m && o.channel === 'email' && o.recipient === em && o.tripId === m.tripId && Math.abs(new Date(o.at) - new Date(m.at)) < 60e3);
          if (em && !dup) { m.channel = 'email'; m.recipient = em; m.noTexts = 'email'; }
          else { m.noTexts = dup ? 'emailed' : 'held'; m.delivery = { status: 'optout', error: stopped ? 'They texted STOP, so texts to this number are off.' : dup ? 'No text consent. The same message went by email.' : 'No text consent from the passenger. Not sent.' }; }
          continue;
        }
        touched.add(c);
        const n = segments(m.body);
        if (spendTexts(c, n)) { m.texts = n; continue; }
        texts(c).held = (texts(c).held || 0) + 1;
        const t = m.tripId && db.trips.find((x) => x.id === m.tripId);
        const q = m.quoteId && db.quotes.find((x) => x.id === m.quoteId);
        const email = t && m.recipient === t.passengerPhone ? t.passengerEmail : q && q.contact ? q.contact.email : '';
        const twin = email && db.messages.some((o) => o !== m && o.channel === 'email' && o.recipient === email && (o.tripId || o.quoteId) === (m.tripId || m.quoteId) && Math.abs(new Date(o.at) - new Date(m.at)) < 60e3);
        if (email && !twin) { m.channel = 'email'; m.recipient = email; m.outOfTexts = 'email'; }
        else { m.outOfTexts = twin ? 'emailed' : 'held'; m.delivery = { status: 'held', error: twin ? 'Out of texts. The same message went by email.' : 'Out of texts. Not sent.' }; }
      }
      for (const c of touched) {
        const x = texts(c), inc = textsIncluded(c), left = textsLeft(c), tp = textPlan();
        if (tp.payAsYouGo) continue;
        const buy = `Buy more in Texts & emails: ${tp.packSize} texts for $${money(tp.packPrice)}.`;
        if (left <= 0 && !x.warned.includes('out')) {
          x.warned += ' out';
          companyEmail(c, `${c.name}: you're out of texts for ${x.month}. Until you buy more, passenger messages go by email and texts to drivers and passengers without an email are held. ${buy}`);
        } else if (left > 0 && inc > 0 && left <= inc * (100 - tp.warnPct) / 100 && !x.warned.includes('low')) {
          x.warned += ' low';
          companyEmail(c, `${c.name}: you've used ${x.used} texts this month and have ${left} left. ${buy}`);
        }
      }
    }
    function textStatus(c) {
      const x = texts(c), tp = textPlan(), inc = textsIncluded(c), left = textsLeft(c);
      return {
        month: x.month, included: inc, used: x.used, fromPacks: x.fromPacks, credits: x.credits, left, held: x.held || 0,
        pct: inc ? Math.min(100, Math.round(((x.used - x.fromPacks) / inc) * 100)) : 100,
        low: left > 0 && left <= inc * (100 - tp.warnPct) / 100, out: left <= 0,
        autoTopUp: !!x.autoTopUp, packSize: tp.packSize, packPrice: tp.packPrice, packs: (x.packs || []).slice(0, 12), past: x.past || [],
        ...(tp.payAsYouGo ? { payAsYouGo: true, perText: tp.perText, billable: x.billable || 0, cost: round2((x.billable || 0) * tp.perText), low: false, out: false } : {}),
      };
    }
    def('dispatch.texts', STAFF, false, (ctx) => ({ ...textStatus(ctx.company), planInfo: planInfo(ctx.company) }));
    def('dispatch.buyTexts', ['admin'], true, (ctx, a) => {
      const packs = Math.round(num(a.packs, 1));
      if (packs < 1 || packs > 20) fail('Choose between 1 and 20 packs.');
      buyTexts(ctx.company, packs, ctx.user.name);
      return textStatus(ctx.company);
    });
    def('dispatch.saveTexts', ['admin'], true, (ctx, a) => { texts(ctx.company).autoTopUp = !!a.autoTopUp; return textStatus(ctx.company); });

    // ---- Company network: farm-out and farm-in ------------------------------
    // A company sends a trip it can't cover to another member company at an
    // agreed rate. The partner accepts or declines; once accepted the partner
    // gets its own copy of the trip and dispatches it, and status, chauffeur and
    // vehicle flow back to the sender's trip, which keeps its customer and price.
    const FARM_LABELS = { offered: 'Waiting for answer', accepted: 'Accepted', declined: 'Declined', cancelled: 'Cancelled', returned: 'Handed back', expired: 'Expired', completed: 'Completed' };
    const isMember = (c) => c && c.status === 'active' && !c.house && c.network && c.network.joined;
    function notPendingAff(t) { if (t.affIn && t.affIn.pending) fail(`Accept this trip from ${t.affIn.name} first.`); }
    function notWithPartner(t) {
      if (t.farmout) fail(`This trip is with ${t.farmout.toName}. Take it back from them first.`);
    }
    function netNote(fromCompany, toCompany, text, farmoutId, by) {
      db.netMessages.push({ id: id('nm'), fromCompanyId: fromCompany.id, toCompanyId: toCompany.id, farmoutId: farmoutId || null, text, by: by || '', system: !by, at: now().toISOString() });
      if (db.netMessages.length > 2000) db.netMessages.splice(0, db.netMessages.length - 2000);
    }
    function setFarm(f, status, by, note) {
      f.status = status; f.updatedAt = now().toISOString();
      const parent = db.trips.find((t) => t.id === f.tripId);
      if (parent) {
        if (['offered', 'accepted'].includes(status)) parent.farmout = { id: f.id, toCompanyId: f.toCompanyId, toName: f.toName, status, rate: f.rate, auto: !!f.auto };
        else if (status === 'completed') parent.farmout = { id: f.id, toCompanyId: f.toCompanyId, toName: f.toName, status, rate: f.rate, done: true };
        else { parent.farmout = null; parent.affiliate = null; }
        log(parent, 'farm_' + status, by, note || f.toName);
      }
    }
    // Copies the partner's progress back to the sender. Runs after every change.
    function syncFarmouts() {
      sweepPosts();
      if (!db.farmouts || !db.farmouts.length) return;
      const n = now().toISOString();
      for (const f of db.farmouts) {
        const parent = db.trips.find((t) => t.id === f.tripId);
        if (f.status === 'offered') {
          if (!parent || parent.status === 'cancelled') { setFarm(f, 'cancelled', 'System', 'Trip cancelled'); continue; }
          if (parent.pickupAt < n) { setFarm(f, 'expired', 'System'); netNote(findCompany(f.toCompanyId), findCompany(f.fromCompanyId), `Offer for ${f.ref} expired before anyone answered.`, f.id); }
          continue;
        }
        if (f.status !== 'accepted') continue;
        const child = db.trips.find((t) => t.id === f.childTripId);
        if (!parent || !child) continue;
        const from = findCompany(f.fromCompanyId), to = findCompany(f.toCompanyId);
        if (parent.status === 'cancelled' && child.status !== 'cancelled') {
          if (child.status !== 'completed') { child.status = 'cancelled'; log(child, 'cancelled', from.name, 'Cancelled by the sending company'); }
          setFarm(f, 'cancelled', from.name, 'Trip cancelled');
          netNote(from, to, `${from.name} cancelled ${f.ref} (your ${child.ref}).`, f.id);
          continue;
        }
        if (child.status === 'cancelled' && child.noShow) {
          // The partner's driver went and the passenger didn't show: the
          // partner is still owed, and the sending company closes its trip.
          if (parent.status !== 'cancelled') {
            parent.status = 'cancelled';
            const pct = pcfg(from).noShowFeePct;
            parent.noShow = { ...clone(child.noShow), by: `${child.noShow.by} (${to.name})`, fee: pct > 0 ? round2(parent.price.total * pct / 100) : 0 };
            log(parent, 'no_show', parent.noShow.by, child.noShow.waitedMin ? `Waited ${child.noShow.waitedMin} min` : '');
            notify(parent, 'no_show');
          }
          f.completedAt = n; setFarm(f, 'completed', to.name);
          netNote(to, from, `${f.ref}: passenger was a no-show. $${money(f.rate)} owed to ${to.name}.`, f.id);
          continue;
        }
        if (child.status === 'cancelled') {
          setFarm(f, 'returned', to.name);
          parent.status = parent.driverId ? parent.status : 'confirmed';
          netNote(to, from, `${to.name} handed ${f.ref} back.`, f.id);
          continue;
        }
        const d = child.driverId && findUser(child.driverId);
        const v = child.vehicleId && findVehicle(child.vehicleId);
        parent.affiliate = { companyId: to.id, companyName: to.name, companyPhone: to.phone, ref: child.ref, driver: d ? { name: d.name, phone: d.phone, photo: d.photo || '' } : null, vehicle: v ? { name: v.name, type: v.type, plate: v.plate, capacity: v.capacity, color: v.color || '', year: v.year || null } : null };
        if (child.pickupAt !== parent.pickupAt && child.flight && child.flight === parent.flight) { /* both follow the same flight */ }
        if (child.tracking) { parent.tracking = clone(child.tracking); if (!parent.trackToken) parent.trackToken = randomId(6); }
        if (child.status !== parent.status && child.status !== 'confirmed') {
          parent.status = child.status;
          log(parent, child.status, d ? `${d.name} (${to.name})` : to.name);
          if (['accepted', 'en_route', 'arrived', 'completed'].includes(child.status)) notify(parent, child.status);
        } else if (child.status === 'confirmed' && parent.status !== 'confirmed') { parent.status = 'confirmed'; }
        if (child.status === 'completed') { f.completedAt = n; setFarm(f, 'completed', to.name); netNote(to, from, `${f.ref} completed by ${to.name}. $${money(f.rate)} owed to ${to.name}.`, f.id); }
      }
    }
    function farmRow(f, me) {
      const parent = db.trips.find((t) => t.id === f.tripId);
      const child = f.childTripId && db.trips.find((t) => t.id === f.childTripId);
      const sent = f.fromCompanyId === me.id;
      const view = parent ? {
        pickupAt: parent.pickupAt, pickup: parent.pickup, dropoff: parent.dropoff, service: parent.service, serviceLabel: SERVICES[parent.service], hours: parent.hours,
        vehicleType: parent.vehicleType, passengers: parent.passengers, flight: parent.flight, childSeats: parent.childSeats, boosterSeats: parent.boosterSeats, meetGreet: parent.meetGreet, stops: parent.stops, stopList: parent.stopList ? parent.stopList.slice() : undefined, stopWaits: parent.stopWaits ? parent.stopWaits.slice() : undefined, bags: parent.bags || 0, signName: parent.signName || '', prefs: parent.prefs ? clone(parent.prefs) : undefined,
        passengerName: parent.passengerName, notes: parent.notes, status: sent ? parent.status : (child ? child.status : null),
      } : null;
      const out = {
        id: f.id, direction: sent ? 'sent' : 'incoming', auto: !!f.auto, status: f.status, statusLabel: FARM_LABELS[f.status], rate: f.rate, note: f.note, reason: f.reason || '',
        partnerId: sent ? f.toCompanyId : f.fromCompanyId, partnerName: sent ? f.toName : f.fromName,
        ref: f.ref, childRef: child ? child.ref : null, tripId: sent ? f.tripId : (child ? child.id : null),
        createdAt: f.createdAt, updatedAt: f.updatedAt, completedAt: f.completedAt || null, settledAt: f.settledAt || null, trip: view,
      };
      if (sent && parent) { out.price = parent.price.total; out.margin = round2(parent.price.total - f.rate); out.affiliate = clone(parent.affiliate || null); }
      return out;
    }
    function memberCard(c, me) {
      const vehicles = db.vehicles.filter((v) => v.companyId === c.id && v.status === 'active');
      const types = {};
      for (const v of vehicles) { const x = types[v.type] || (types[v.type] = { type: v.type, count: 0, capacity: 0 }); x.count++; x.capacity = Math.max(x.capacity, v.capacity); }
      const between = db.farmouts.filter((f) => (f.fromCompanyId === me.id && f.toCompanyId === c.id) || (f.toCompanyId === me.id && f.fromCompanyId === c.id));
      const done = between.filter((f) => f.status === 'completed');
      const offeredTo = db.farmouts.filter((f) => f.toCompanyId === c.id && f.status !== 'cancelled');
      const answered = offeredTo.filter((f) => ['accepted', 'completed', 'declined', 'returned'].includes(f.status));
      return {
        id: c.id, name: c.name, color: c.color, phone: c.phone, email: c.email, areas: c.network.areas, about: c.network.about,
        region: REGION_CITY[regionOf(c)], timezone: c.timezone, vehicleTypes: VEHICLE_TYPES.filter((t) => types[t]).map((t) => types[t]), drivers: db.users.filter((u) => u.companyId === c.id && u.role === 'driver' && u.active !== false).length,
        sentToThem: done.filter((f) => f.fromCompanyId === me.id).length, gotFromThem: done.filter((f) => f.toCompanyId === me.id).length,
        acceptRate: answered.length ? Math.round(answered.filter((f) => ['accepted', 'completed'].includes(f.status)).length / answered.length * 100) : null,
      };
    }
    function balances(me) {
      const by = {};
      for (const f of db.farmouts) {
        if (f.status !== 'completed' || f.settledAt) continue;
        if (f.fromCompanyId === me.id) { const b = by[f.toCompanyId] || (by[f.toCompanyId] = { partnerId: f.toCompanyId, partnerName: f.toName, youOwe: 0, owedToYou: 0, trips: 0 }); b.youOwe = round2(b.youOwe + f.rate); b.trips++; }
        if (f.toCompanyId === me.id) { const b = by[f.fromCompanyId] || (by[f.fromCompanyId] = { partnerId: f.fromCompanyId, partnerName: f.fromName, youOwe: 0, owedToYou: 0, trips: 0 }); b.owedToYou = round2(b.owedToYou + f.rate); b.trips++; }
      }
      return Object.values(by).map((b) => ({ ...b, net: round2(b.owedToYou - b.youOwe) }));
    }
    const unreadFrom = (me) => {
      const read = (me.network && me.network.read) || {};
      const out = {};
      for (const m of db.netMessages) if (m.toCompanyId === me.id && m.at > (read[m.fromCompanyId] || '')) out[m.fromCompanyId] = (out[m.fromCompanyId] || 0) + 1;
      return out;
    };

    // ---- Outside affiliates -------------------------------------------------
    // Companies not on LimoRelay (for example ones dispatching in Limo Anywhere).
    // Trips go out to them by email/text with a no-login page (#aff.<token>)
    // where they accept or decline, add the chauffeur and press status buttons.
    // Trips come in from them on a private page (#affsend.<key>).
    const AFF_STATUS = { offered: 'Waiting for answer', accepted: 'Accepted', declined: 'Declined', expired: 'No answer', cancelled: 'Taken back', completed: 'Completed' };
    const AFF_STEPS = { accepted: 'en_route', en_route: 'arrived', arrived: 'on_board', on_board: 'completed' };
    const siteOf = (c) => (linkBase(c) || 'https://limorelay.com/').replace(/#.*$/, '');
    const affsOf = (c) => (db.outsideAffs || []).filter((x) => x.companyId === c.id && !x.removed);
    const affView = (x) => ({ id: x.id, name: x.name, email: x.email, phone: x.phone, cities: x.cities, software: x.software, notes: x.notes, payPct: x.payPct, passengerMsgs: !!x.passengerMsgs, accountId: x.accountId || '', sendLink: `${siteOf(findCompany(x.companyId))}#affsend.${x.key}` });
    function ownAff(ctx, affId) {
      const x = affsOf(ctx.company).find((y) => y.id === affId);
      if (!x) fail('Affiliate not found.', 404);
      return x;
    }
    // The billing account their farm-in trips go on (Net 30), made once.
    function affAccount(c, x) {
      let acc = x.accountId && findAccount(c, x.accountId);
      if (!acc) {
        acc = { id: id('acct'), companyId: c.id, createdAt: now().toISOString(), name: `${x.name} (affiliate)`, contact: '', billingEmail: x.email, phone: x.phone, address: '', terms: 30, discountPct: 0, reward: 'discount', requirePo: false, notes: 'Outside affiliate: trips they send us.', active: true, affId: x.id };
        db.accounts.push(acc); x.accountId = acc.id;
      }
      return acc;
    }
    const affMail = (c, x, t, kind, body, extra) => {
      const msgs = [];
      if (x.email) msgs.push({ recipient: x.email, channel: 'email' });
      if (extra && extra.sms && x.phone) msgs.push({ recipient: x.phone, channel: 'sms', body: extra.sms });
      for (const m of msgs) db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t ? t.id : null, ref: t ? t.ref : '', at: now().toISOString(), kind, body, ...m });
    };
    const officeMail = (c, t, kind, body) => { const o = officeEmail(c); if (o) db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t ? t.id : null, ref: t ? t.ref : '', at: now().toISOString(), recipient: o, channel: 'email', kind, body }); };
    // The trip in the labeled-lines layout, for the affiliate's emails and PDF.
    function affSheet(t, c, rate) {
      const b = withStops(t, [
        `Pickup Date and Time: ${fmtLocal(t.pickupAt, c, true)}`, `Pickup Address: ${t.pickup}`, ...(t.dropoff ? [`Destination: ${t.dropoff}`] : []),
        ...(t.service === 'hourly' ? [`Service: By the hour, ${t.hours} h`] : []), ...(t.flight ? [`Flight: ${t.flight}`] : []),
        `Vehicle: ${t.vehicleType}`, `Passengers: ${t.passengers}`, ...(t.bags ? [`Suitcases: ${t.bags}`] : []),
        `Passenger: ${t.passengerName || '-'}`, ...(t.passengerPhone ? [`Passenger Mobile: ${t.passengerPhone}`] : []), ...(t.signName ? [`Sign: ${t.signName}`] : []),
        ...(t.childSeats ? [`Car Seats (infant to 5): ${t.childSeats}`] : []), ...(t.boosterSeats ? [`Booster Seats (6 to 8): ${t.boosterSeats}`] : []), ...(t.meetGreet ? ['Meet and Greet: Yes'] : []), ...(t.notes ? [`Notes: ${t.notes.replace(/\n/g, ' ')}`] : []),
        ...(rate != null ? [`You Are Paid: $${money(rate)}`] : []),
      ].join('\n'));
      return b;
    }
    function setAff(o, status, by, note) {
      o.status = status; o.updatedAt = now().toISOString();
      const t = db.trips.find((x) => x.id === o.tripId);
      if (!t) return;
      if (['offered', 'accepted'].includes(status)) t.farmout = { id: o.id, outside: true, toCompanyId: null, toName: o.toName, status, rate: o.rate };
      else if (status === 'completed') t.farmout = { id: o.id, outside: true, toCompanyId: null, toName: o.toName, status, rate: o.rate, done: true };
      else { t.farmout = null; t.affiliate = null; }
      log(t, 'farm_' + status, by, note || o.toName);
    }
    const affOfferBy = (tok) => (db.affOffers || []).find((o) => o.token && o.token === str(tok, 80));
    function affAct(o, by, what, ip) {
      (o.log = o.log || []).push({ at: now().toISOString(), by, what, ...(ip ? { ip: String(ip).slice(0, 60) } : {}) });
    }
    function affRow(o) {
      const t = db.trips.find((x) => x.id === o.tripId);
      return { id: o.id, affId: o.affId, toName: o.toName, ref: o.ref, tripId: o.tripId, rate: o.rate, status: o.status, statusLabel: AFF_STATUS[o.status], answerBy: o.answerBy, confirmNo: o.confirmNo || '', reason: o.reason || '', chauffeur: o.chauffeur || null, extras: o.extras || null, createdAt: o.createdAt, updatedAt: o.updatedAt, settledAt: o.settledAt || null, changeAt: o.changeAt || null, gotItAt: o.gotItAt || null, pickupAt: t ? t.pickupAt : null, tripStatus: t ? t.status : null, link: `${siteOf(findCompany(o.companyId))}#aff.${o.token}` };
    }

    def('aff.list', STAFF, false, (ctx) => {
      const c = ctx.company;
      const offers = (db.affOffers || []).filter((o) => o.companyId === c.id).sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
      const owed = {};
      for (const o of offers) if (o.status === 'completed' && !o.settledAt) owed[o.affId] = round2((owed[o.affId] || 0) + o.rate + (o.extras && o.extras.approved ? o.extras.amount || 0 : 0));
      const inTrips = db.trips.filter((t) => t.companyId === c.id && t.affIn && !t.officeDeleted);
      return {
        affiliates: affsOf(c).map((x) => ({ ...affView(x), owed: owed[x.id] || 0, sent: offers.filter((o) => o.affId === x.id).length, received: inTrips.filter((t) => t.affIn.affId === x.id).length })),
        offers: offers.slice(0, 200).map(affRow),
        incoming: inTrips.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100).map((t) => ({ id: t.id, ref: t.ref, affId: t.affIn.affId, from: t.affIn.name, theirRef: t.affIn.theirRef, pending: !!t.affIn.pending, declined: !!t.affIn.declined, status: t.status, pickupAt: t.pickupAt, pickup: t.pickup, total: t.price.total })),
      };
    });
    def('aff.save', STAFF, true, (ctx, a) => {
      const c = ctx.company;
      if ('adsTag' in a) {
        const g = str(a.adsTag, 80).replace(/\s+/g, '');
        if (g && !/^AW-\d{6,12}\/[A-Za-z0-9_-]{6,40}$/.test(g)) fail('Enter the Google Ads conversion tag like AW-123456789/AbCdEfGh.');
        c.adsTag = g;
      }
      const name = str(a.name, 80);
      if (!name) fail('Enter the company name.');
      const email = str(a.email, 120).toLowerCase();
      if (!emailOk(email)) fail('Enter their dispatch email. Trips are sent there.');
      const pct = num(a.payPct, 80);
      if (!(pct > 0 && pct <= 100)) fail('Pay must be between 1 and 100% of the fare.');
      const fields = { name, email, phone: str(a.phone, 30), cities: str(a.cities, 200), software: str(a.software, 40) || 'Limo Anywhere', notes: str(a.notes, 400), payPct: round2(pct), passengerMsgs: a.passengerMsgs === true || a.passengerMsgs === 'true' || a.passengerMsgs === 'on' };
      db.outsideAffs = db.outsideAffs || [];
      let x;
      if (a.id) { x = ownAff(ctx, a.id); Object.assign(x, fields); }
      else { x = { id: id('aff'), companyId: c.id, key: randomId(16), createdAt: now().toISOString(), ...fields }; db.outsideAffs.push(x); }
      affAccount(c, x);
      return affView(x);
    });
    def('aff.remove', STAFF, true, (ctx, a) => {
      const x = ownAff(ctx, a.id);
      if ((db.affOffers || []).some((o) => o.affId === x.id && ['offered', 'accepted'].includes(o.status))) fail(`${x.name} has trips open. Take them back first.`);
      x.removed = now().toISOString(); x.key = '';
      return true;
    });
    def('aff.resetKey', STAFF, true, (ctx, a) => {
      const x = ownAff(ctx, a.id);
      x.key = randomId(16);
      return affView(x);
    });
    // Send their "Send us a trip" link to the affiliate by email.
    def('aff.sendLink', STAFF, true, (ctx, a) => {
      const c = ctx.company, x = ownAff(ctx, a.id);
      affMail(c, x, null, 'aff_link', [`${c.name}:`, `Hello ${x.name},`, '', `Use this link to send trips to ${c.name}. No login needed. Keep it private: anyone with the link can send us trips for your account.`, '', `${siteOf(c)}#affsend.${x.key}`, '', `We confirm each trip by email with our confirmation number, then send the chauffeur, vehicle and status updates.`, '', `Questions: ${c.phone || c.email || ''}`].join('\n'));
      return true;
    });

    // ---- Send a trip out ----
    def('aff.offer', STAFF, true, (ctx, a) => {
      const c = ctx.company, t = ownTrip(ctx, a.tripId), x = ownAff(ctx, a.affId);
      if (t.farmIn || t.affIn) fail('This trip came from a partner. Hand it back to them instead of passing it on.');
      if (t.farmout) fail(`This trip is already with ${t.farmout.toName}.`);
      if (t.netPost && ['open', 'closed'].includes(t.netPost.status)) fail('This trip is on the trip board. Take the post down first.');
      if (!['confirmed', 'assigned'].includes(t.status)) fail('Only trips that have not started can go to an affiliate.');
      if (t.pickupAt < now().toISOString()) fail('This pickup time has passed.');
      const rate = round2(num(a.rate, 0));
      if (!(rate > 0)) fail('Enter the amount you will pay them.');
      const mins = Math.round(num(a.answerMin, 60));
      if (!(mins >= 5 && mins <= 1440)) fail('Answer time must be between 5 minutes and 24 hours.');
      const answerBy = new Date(Math.min(now().getTime() + mins * 60e3, new Date(t.pickupAt).getTime() - 5 * 60e3)).toISOString();
      if (t.driverId) { t.driverId = null; t.vehicleId = null; t.status = 'confirmed'; log(t, 'unassigned', ctx.user.name); }
      if (t.autoFarm) t.autoFarm.stopped = true;
      db.affOffers = db.affOffers || [];
      const o = { id: id('afo'), companyId: c.id, affId: x.id, toName: x.name, tripId: t.id, ref: t.ref, rate, note: str(a.note, 300), token: randomId(16), status: 'offered', answerBy, createdAt: now().toISOString(), by: ctx.user.name, log: [] };
      db.affOffers.push(o);
      t.needsDriver = null;
      setAff(o, 'offered', ctx.user.name, `Offered to ${x.name} (outside affiliate) for $${money(rate)}`);
      const link = `${siteOf(c)}#aff.${o.token}`;
      affMail(c, x, t, 'aff_offer', [`${c.name}:`, `${c.name} is offering you trip ${t.ref}. Please accept or decline by ${fmtLocal(answerBy, c, true)}.`, '', affSheet(t, c, rate), ...(o.note ? ['', `Note: ${o.note}`] : []), '', `Accept or decline: ${link}`, '', 'On that page you can also add the chauffeur and vehicle, and press On the way, Arrived and Done so our passenger gets updates.'].join('\n'),
        { sms: `${c.name}: trip offer ${t.ref} ${fmtLocal(t.pickupAt, c, true)}, ${t.vehicleType}, ${t.passengers} pax, pays $${money(rate)}. Accept or decline: ${link}` });
      return affRow(o);
    });
    def('aff.takeBack', STAFF, true, (ctx, a) => {
      const c = ctx.company;
      const o = (db.affOffers || []).find((y) => y.id === a.id && y.companyId === c.id);
      if (!o) fail('Offer not found.', 404);
      if (!['offered', 'accepted'].includes(o.status)) fail(`This offer is already ${AFF_STATUS[o.status].toLowerCase()}.`);
      const t = db.trips.find((y) => y.id === o.tripId);
      if (t && ['on_board', 'completed'].includes(t.status)) fail('Their chauffeur has already picked up the passenger.');
      const x = (db.outsideAffs || []).find((y) => y.id === o.affId);
      setAff(o, 'cancelled', ctx.user.name, `Taken back from ${o.toName}`);
      if (t && t.status !== 'cancelled') { t.status = 'confirmed'; delete t.tracking; }
      if (x && t) affMail(c, x, t, 'aff_cancel', [`${c.name}:`, `Trip ${t.ref}${o.confirmNo ? ` (your ${o.confirmNo})` : ''} is cancelled. You don't need to cover it.`, '', affSheet(t, c, null)].join('\n'), { sms: `${c.name}: trip ${t.ref} is cancelled. You don't need to cover it.` });
      return affRow(o);
    });
    def('aff.approveExtras', STAFF, true, (ctx, a) => {
      const o = (db.affOffers || []).find((y) => y.id === a.id && y.companyId === ctx.company.id);
      if (!o || !o.extras) fail('No extras to approve.', 404);
      const t = db.trips.find((y) => y.id === o.tripId);
      const e = o.extras;
      if (a.approve === false) { e.declined = now().toISOString(); log(t, 'aff_extras', ctx.user.name, 'Affiliate extras not approved'); return affRow(o); }
      e.approved = now().toISOString();
      if (t) {
        if (e.waitMin) t.waitMin = Math.min(600, Math.max(0, Math.round(num(t.waitMin, 0) + e.waitMin)));
        const extra = round2(num(e.tolls, 0) + num(e.parking, 0));
        if (extra) t.tolls = Math.min(1000, round2(num(t.tolls, 0) + extra));
        reprice(t, 'office');
        log(t, 'aff_extras', ctx.user.name, `Extras from ${o.toName} approved`);
      }
      return affRow(o);
    });
    def('aff.settle', STAFF, true, (ctx, a) => {
      const list = (db.affOffers || []).filter((o) => o.companyId === ctx.company.id && o.affId === a.affId && o.status === 'completed' && !o.settledAt);
      for (const o of list) o.settledAt = now().toISOString();
      return { settled: list.length };
    });
    // Office changed a trip that's with an outside affiliate: tell them, and
    // they press Got it on their page.
    function affChanged(t, by) {
      const o = t.farmout && t.farmout.outside && (db.affOffers || []).find((y) => y.id === t.farmout.id);
      if (!o) return;
      const c = findCompany(t.companyId), x = (db.outsideAffs || []).find((y) => y.id === o.affId);
      o.changeAt = now().toISOString(); o.gotItAt = null;
      if (x) affMail(c, x, t, 'aff_changed', [`${c.name}:`, `Trip ${t.ref}${o.confirmNo ? ` (your ${o.confirmNo})` : ''} was changed by ${by}. Please check the details and press Got it.`, '', affSheet(t, c, o.rate), '', `Trip page: ${siteOf(c)}#aff.${o.token}`].join('\n'),
        { sms: `${c.name}: trip ${t.ref} was changed. Check it and press Got it: ${siteOf(c)}#aff.${o.token}` });
    }

    // ---- The affiliate's trip page (no login) ----
    function affPage(o, drv) {
      const t = db.trips.find((y) => y.id === o.tripId), c = findCompany(o.companyId);
      if (!t || !c) fail('This trip link is not valid.', 404);
      const closed = new Date(t.pickupAt).getTime() + 7 * 86400e3 < now().getTime();
      if (closed) fail('This trip link has expired.', 404);
      const open = ['offered', 'accepted'].includes(o.status);
      return {
        company: pubCompany(c), ref: t.ref, offerStatus: o.status, offerLabel: AFF_STATUS[o.status], answerBy: o.answerBy, answerByText: o.answerBy ? fmtLocal(o.answerBy, c, true) : '', rate: o.rate, note: o.note || '',
        tripStatus: t.status, tripLabel: t.noShow ? 'No-show' : STATUS_LABELS[t.status], next: o.status === 'accepted' ? (AFF_STEPS[t.status === 'confirmed' ? 'accepted' : t.status] || null) : null,
        sheet: open || o.status === 'completed' ? affSheet(t, c, drv ? null : o.rate) : '', driverView: !!drv, gps: o.gps ? { at: o.gps.at } : null, gpsWanted: o.status === 'accepted' && ['en_route', 'arrived', 'on_board'].includes(t.status),
        driverLink: !drv && o.driverToken ? `${siteOf(c)}#affdrv.${o.driverToken}` : '', pickupAt: t.pickupAt, pickup: t.pickup, dropoff: t.dropoff, tz: c.timezone,
        confirmNo: o.confirmNo || '', chauffeur: o.chauffeur || null, extras: o.extras || null, noShowAsk: t.noShowAsk ? { at: t.noShowAsk.at } : null,
        changeAt: o.changeAt || null, gotItAt: o.gotItAt || null, canExtras: o.status === 'completed' || (o.status === 'accepted' && ['on_board', 'completed'].includes(t.status)),
      };
    }
    // The office link (#aff.<token>) or the chauffeur's own link (#affdrv.<driverToken>),
    // which only presses status buttons and shares GPS.
    function affOpen(a, officeOnly) {
      const tok = str(a.token, 80);
      let o = affOfferBy(tok);
      a.__drv = false;
      if (!o && tok) { o = (db.affOffers || []).find((y) => y.driverToken && y.driverToken === tok); if (o) a.__drv = true; }
      if (!o) fail('This trip link is not valid.', 404);
      if (officeOnly && a.__drv) fail('Ask your dispatch office to do this.', 403);
      return o;
    }
    def('public.affTrip', 'public', false, (ctx, a) => { const o = affOpen(a); return affPage(o, a.__drv); });
    def('public.affAnswer', 'public', true, (ctx, a) => {
      const o = affOpen(a, true);
      if (o.status !== 'offered') fail(`This trip is already ${AFF_STATUS[o.status].toLowerCase()}.`);
      const t = db.trips.find((y) => y.id === o.tripId), c = findCompany(o.companyId);
      if (!t || t.status === 'cancelled') fail(`${c.name} cancelled this trip.`);
      if (a.accept) {
        o.confirmNo = str(a.confirmNo, 40); o.answeredAt = now().toISOString(); o.driverToken = o.driverToken || randomId(16);
        affAct(o, a.by || o.toName, `Accepted${o.confirmNo ? ` (their conf ${o.confirmNo})` : ''}`, a.__ip);
        setAff(o, 'accepted', `${o.toName} (outside affiliate)`, o.confirmNo ? `Their confirmation ${o.confirmNo}` : '');
        t.affiliate = { companyId: null, companyName: o.toName, companyPhone: '', ref: o.confirmNo || '', driver: null, vehicle: null, outside: true };
        officeMail(c, t, 'aff_accepted', [`${o.toName} accepted ${t.ref}${o.confirmNo ? `. Their confirmation number is ${o.confirmNo}` : ''}.`, '', `Pickup: ${fmtLocal(t.pickupAt, c, true)}, ${t.pickup}`, `You pay them: $${money(o.rate)}`].join('\n'));
      } else {
        o.reason = str(a.reason, 200);
        affAct(o, o.toName, `Declined${o.reason ? ': ' + o.reason : ''}`, a.__ip);
        setAff(o, 'declined', `${o.toName} (outside affiliate)`, o.reason);
        if (t.status !== 'cancelled') { t.status = 'confirmed'; t.needsDriver = { at: now().toISOString(), why: `${o.toName} declined${o.reason ? ': ' + o.reason : ''}` }; }
        officeMail(c, t, 'aff_declined', [`${o.toName} declined ${t.ref}${o.reason ? `: ${o.reason}` : '.'}`, '', `Pickup: ${fmtLocal(t.pickupAt, c, true)}, ${t.pickup}`, 'The trip is back with you. Assign a driver or send it to another affiliate.'].join('\n'));
      }
      return affPage(o, a.__drv);
    });
    def('public.affChauffeur', 'public', true, (ctx, a) => {
      const o = affOpen(a, true);
      if (o.status !== 'accepted') fail('Accept the trip first.');
      const t = db.trips.find((y) => y.id === o.tripId);
      const name = str(a.name, 60);
      if (!name) fail('Enter the chauffeur name.');
      const had = !!(o.chauffeur && o.chauffeur.name);
      o.chauffeur = { name, phone: str(a.phone, 30), vehicle: str(a.vehicle, 60) || t.vehicleType, plate: str(a.plate, 15).toUpperCase(), color: str(a.color, 20) };
      t.affiliate = { ...(t.affiliate || {}), companyName: o.toName, ref: o.confirmNo || '', outside: true, driver: { name: o.chauffeur.name, phone: o.chauffeur.phone, photo: '' }, vehicle: { name: o.chauffeur.vehicle, type: t.vehicleType, plate: o.chauffeur.plate, capacity: t.passengers, color: o.chauffeur.color } };
      affAct(o, o.toName, `Chauffeur ${name}${o.chauffeur.plate ? `, plate ${o.chauffeur.plate}` : ''}`, a.__ip);
      log(t, 'aff_chauffeur', `${o.toName} (outside affiliate)`, `${name}, ${o.chauffeur.vehicle}${o.chauffeur.plate ? ' ' + o.chauffeur.plate : ''}`);
      // The passenger hears about the chauffeur once, like when our own driver accepts.
      if (!had && t.status === 'confirmed') { t.status = 'accepted'; notify(t, 'accepted'); }
      return affPage(o, a.__drv);
    });
    def('public.affStatus', 'public', true, (ctx, a) => {
      const o = affOpen(a);
      if (o.status !== 'accepted') fail('Accept the trip first.');
      const t = db.trips.find((y) => y.id === o.tripId);
      if (!o.chauffeur) fail('Add the chauffeur and vehicle first.');
      const want = str(a.status, 20);
      const next = AFF_STEPS[t.status === 'confirmed' ? 'accepted' : t.status];
      if (want !== next) fail('That step is already done. Refresh the page.');
      t.status = want; delete t.noShowAsk;
      log(t, want, `${o.chauffeur.name} (${o.toName})`);
      affAct(o, o.toName, STATUS_LABELS[want], a.__ip);
      if (want === 'en_route') startTracking(t);
      notify(t, want);
      if (want === 'completed') { o.completedAt = now().toISOString(); setAff(o, 'completed', o.toName); }
      return affPage(o, a.__drv);
    });
    // Office link: text the chauffeur their own link (status buttons + GPS).
    def('public.affDriverLink', 'public', true, (ctx, a) => {
      const o = affOpen(a, true);
      if (o.status !== 'accepted') fail('Accept the trip first.');
      const t = db.trips.find((y) => y.id === o.tripId), c = findCompany(o.companyId);
      o.driverToken = o.driverToken || randomId(16);
      const phone = str(a.phone, 30) || (o.chauffeur && o.chauffeur.phone) || '';
      if (phone.replace(/\D/g, '').length < 10) fail('Enter the chauffeur mobile number.');
      const link = `${siteOf(c)}#affdrv.${o.driverToken}`;
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), kind: 'aff_driver', recipient: phone, channel: 'sms',
        body: `${c.name}: trip ${t.ref} ${fmtLocal(t.pickupAt, c, true)}, pickup ${t.pickup}. Open this link, press On the way and allow location: ${link}` });
      affAct(o, o.toName, `Chauffeur link texted to ${phone}`, a.__ip);
      return affPage(o, false);
    });
    def('public.affNoShow', 'public', true, (ctx, a) => {
      const o = affOpen(a);
      const t = db.trips.find((y) => y.id === o.tripId), c = findCompany(o.companyId);
      if (o.status !== 'accepted' || t.status !== 'arrived') fail('Press Arrived first.');
      if (t.noShowAsk) fail('The office already has your no-show request.');
      const w = waitInfo(t);
      const waitedMin = Math.max(0, Math.round((now().getTime() - new Date(w.from).getTime()) / 60e3));
      t.noShowAsk = { at: now().toISOString(), by: `${o.chauffeur ? o.chauffeur.name : o.toName} (${o.toName})`, waitedMin, note: str(a.note, 200) };
      log(t, 'no_show_asked', t.noShowAsk.by, `Waited ${waitedMin} min`);
      affAct(o, o.toName, 'No-show request', a.__ip);
      officeMail(c, t, 'noshow_ask', [`${t.noShowAsk.by} reports a no-show on ${t.ref} and is waiting for your OK.`, '', `Passenger: ${t.passengerName || '-'} (${t.passengerPhone || 'no phone'})`, `Pickup: ${t.pickup}`, `Waited: ${waitedMin} min`, ...(t.noShowAsk.note ? [`Note: ${t.noShowAsk.note}`] : [])].join('\n'));
      return affPage(o, a.__drv);
    });
    def('public.affLocation', 'public', true, (ctx, a) => {
      const o = affOpen(a);
      const t = db.trips.find((y) => y.id === o.tripId);
      if (o.status !== 'accepted' || !t || !['en_route', 'arrived', 'on_board'].includes(t.status)) return { ok: false, stop: true };
      const lat = Number(a.lat), lng = Number(a.lng);
      if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) fail('Bad location.');
      const fix = { lat, lng, acc: Math.round(num(a.accuracy, 0)), at: now().toISOString() };
      o.gps = fix;
      if (!o.gpsFrom) { o.gpsFrom = fix.at; affAct(o, a.__drv ? 'Chauffeur' : o.toName, 'Started sharing GPS (allowed on the phone)', a.__ip); }
      if (t.tracking && t.status === 'en_route') t.tracking.gps = fix;
      return { ok: true };
    });
    def('public.affExtras', 'public', true, (ctx, a) => {
      const o = affOpen(a, true);
      const t = db.trips.find((y) => y.id === o.tripId), c = findCompany(o.companyId);
      if (!(o.status === 'completed' || (o.status === 'accepted' && ['on_board', 'completed'].includes(t.status)))) fail('Extras can be sent once the passenger is in the car.');
      if (o.extras && o.extras.approved) fail('The office already approved your extras.');
      const waitMin = Math.min(600, Math.max(0, Math.round(num(a.waitMin, 0))));
      const tolls = Math.min(1000, Math.max(0, round2(num(a.tolls, 0)))), parking = Math.min(1000, Math.max(0, round2(num(a.parking, 0))));
      const r = findCompany(t.companyId).rates;
      const amount = round2(waitMin * num(r.waitPerMin, 0) + tolls + parking);
      o.extras = { waitMin, tolls, parking, note: str(a.note, 300), amount, at: now().toISOString() };
      affAct(o, o.toName, `Extras sent: $${money(amount)}`, a.__ip);
      log(t, 'aff_extras', `${o.toName} (outside affiliate)`, `Asked for extras: ${waitMin} min wait, $${money(tolls)} tolls, $${money(parking)} parking`);
      officeMail(c, t, 'aff_extras', [`${o.toName} sent extras for ${t.ref}. Approve them in the trip window before the card is charged.`, '', `Extra wait: ${waitMin} min`, `Tolls: $${money(tolls)}`, `Parking: $${money(parking)}`, ...(o.extras.note ? [`Note: ${o.extras.note}`] : [])].join('\n'));
      return affPage(o, a.__drv);
    });
    def('public.affGotIt', 'public', true, (ctx, a) => {
      const o = affOpen(a, true);
      if (!o.changeAt) fail('Nothing to confirm.');
      o.gotItAt = now().toISOString();
      affAct(o, o.toName, 'Got it (trip change)', a.__ip);
      const t = db.trips.find((y) => y.id === o.tripId);
      if (t) log(t, 'aff_gotit', `${o.toName} (outside affiliate)`, 'Saw the trip change');
      return affPage(o, a.__drv);
    });

    // ---- Trips sent to us (farm-in) ----
    const affByKey = (key) => (db.outsideAffs || []).find((x) => x.key && !x.removed && x.key === str(key, 80));
    def('public.affSendInfo', 'public', false, (ctx, a) => {
      const x = affByKey(a.key);
      if (!x) fail('This link is not valid. Ask the company for a new one.', 404);
      const c = findCompany(x.companyId);
      return { company: pubCompany(c), slug: c.slug, affiliate: x.name, vehicleTypes: vehicleTypesFor(c), rates: c.rates, addons: c.pricing.addons };
    });
    def('public.affSend', 'public', true, (ctx, a) => {
      const x = affByKey(a.key);
      if (!x) fail('This link is not valid. Ask the company for a new one.', 404);
      const c = findCompany(x.companyId);
      const acc = affAccount(c, x);
      const theirRef = str(a.theirRef, 40);
      const made = [];
      const raw = { ...(a.booking || {}), accountId: acc.id, payCash: false, landing: null, repeat: null };
      const [b, rb] = bookingPair(c, raw, {});
      if (!b.passengerName) fail('Enter the passenger name.');
      const mb = moreBookings(c, raw, b, {});
      const by = `${x.name} (outside affiliate)`;
      const tag = (t) => { t.affIn = { affId: x.id, name: x.name, theirRef, pending: true, token: randomId(16), passengerMsgs: !!x.passengerMsgs, email: x.email }; made.push(t); return t; };
      const first = tag(newTrip(c, b, null, 'affiliate', by, '', true));
      if (rb) linkReturn(first, tag(newTrip(c, { ...rb, returnOf: first.id }, null, 'affiliate', by, '', true)));
      for (const m of bookMore(c, first, mb, null, 'affiliate', by)) tag(m);
      const lines = made.map((t) => `${t.ref}: ${fmtLocal(t.pickupAt, c, true)}, ${t.pickup}${t.dropoff ? ' to ' + t.dropoff : ''}, ${t.vehicleType}, ${t.passengers} pax`);
      officeMail(c, made[0], 'aff_in', [`${x.name} sent you ${made.length === 1 ? 'a trip' : made.length + ' trips'}${theirRef ? ` (their ref ${theirRef})` : ''}. Accept or decline on the Board.`, '', ...lines].join('\n'));
      affMail(c, x, made[0], 'aff_in_got', [`${c.name}:`, `We received your ${made.length === 1 ? 'trip' : made.length + ' trips'}${theirRef ? ` (your ref ${theirRef})` : ''}. We will confirm shortly.`, '', ...made.map((t) => `${t.ref}: ${fmtLocal(t.pickupAt, c, true)}, ${t.pickup}`), '', ...made.map((t) => `Status page for ${t.ref}: ${siteOf(c)}#affin.${t.affIn.token}`)].join('\n'));
      return { trips: made.map((t) => ({ ref: t.ref, pickupAt: t.pickupAt, pickup: t.pickup, total: t.price.total, statusLink: `${siteOf(c)}#affin.${t.affIn.token}` })) };
    });
    // Office answers a trip an affiliate sent us.
    def('aff.inAnswer', STAFF, true, (ctx, a) => {
      const c = ctx.company, t = ownTrip(ctx, a.id);
      if (!t.affIn || !t.affIn.pending) fail('This trip is not waiting for an answer.');
      const x = (db.outsideAffs || []).find((y) => y.id === t.affIn.affId);
      t.affIn.pending = false;
      if (a.accept) {
        t.affIn.acceptedAt = now().toISOString();
        log(t, 'aff_in_accepted', ctx.user.name, `Accepted from ${t.affIn.name}`);
        if (x) affMail(c, x, t, 'aff_in_ok', [`${c.name}:`, `Confirmed: ${t.ref}${t.affIn.theirRef ? ` (your ref ${t.affIn.theirRef})` : ''}. Our confirmation number is ${t.ref}.`, '', affSheet(t, c, null), `Price: $${money(t.price.total)} (billed to your account)`, '', `Status page: ${siteOf(c)}#affin.${t.affIn.token}`].join('\n'));
        if (t.affIn.passengerMsgs) notify(t, 'booked');
        sweepDispatch(c, true);
      } else {
        t.affIn.declined = now().toISOString();
        t.status = 'cancelled';
        log(t, 'cancelled', ctx.user.name, `Declined trip from ${t.affIn.name}${a.reason ? ': ' + str(a.reason, 200) : ''}`);
        if (x) affMail(c, x, t, 'aff_in_no', [`${c.name}:`, `Sorry, we can't take ${t.affIn.theirRef ? `your trip ${t.affIn.theirRef}` : 'this trip'} on ${fmtLocal(t.pickupAt, c, true)}${a.reason ? `: ${str(a.reason, 200)}` : '.'}`, '', affSheet(t, c, null)].join('\n'));
      }
      return tripView(t);
    });
    def('public.affInTrip', 'public', false, (ctx, a) => {
      const tok = str(a.token, 80);
      const t = tok && db.trips.find((y) => y.affIn && y.affIn.token === tok);
      if (!t) fail('This trip link is not valid.', 404);
      const c = findCompany(t.companyId), v = tripView(t);
      return {
        company: pubCompany(c), ref: t.ref, theirRef: t.affIn.theirRef, state: t.affIn.pending ? 'Waiting for confirmation' : t.affIn.declined ? 'Declined' : t.noShow ? 'No-show' : STATUS_LABELS[t.status],
        status: t.status, pending: !!t.affIn.pending, declined: !!t.affIn.declined, pickupAt: t.pickupAt, pickup: t.pickup, dropoff: t.dropoff, passengerName: t.passengerName, total: t.price.total,
        driver: v.driver && !t.affIn.pending ? { name: v.driver.name, phone: ['accepted', 'en_route', 'arrived', 'on_board'].includes(t.status) ? v.driver.phone : '' } : null,
        vehicle: v.vehicle && !t.affIn.pending ? { name: v.vehicle.name, plate: v.vehicle.plate, color: v.vehicle.color || '' } : null,
        track: t.trackToken && ['en_route', 'arrived'].includes(t.status) ? `${siteOf(c)}#track.${t.trackToken}` : '',
      };
    });
    // Status emails to the affiliate for trips they sent us.
    function affInNotify(t, kind) {
      if (!t.affIn || t.affIn.pending || t.affIn.declined || !t.affIn.email) return;
      const c = findCompany(t.companyId), v = tripView(t);
      const label = { accepted: 'Chauffeur assigned', en_route: 'Chauffeur on the way', arrived: 'Chauffeur arrived', completed: 'Trip completed', cancelled: 'Trip cancelled', no_show: 'Passenger no-show' }[kind];
      if (!label) return;
      const body = [`${c.name}:`, `${label}: ${t.ref}${t.affIn.theirRef ? ` (your ref ${t.affIn.theirRef})` : ''}`, '',
        ...(v.driver ? [`Chauffeur: ${v.driver.name}`, ...(v.driver.phone ? [`Chauffeur Mobile: ${v.driver.phone}`] : [])] : []),
        ...(v.vehicle ? [`Vehicle: ${v.vehicle.name}`, ...(v.vehicle.plate ? [`License Plate: ${v.vehicle.plate}`] : [])] : []),
        `Pickup Date and Time: ${fmtLocal(t.pickupAt, c, true)}`, `Pickup Address: ${t.pickup}`, ...(kind === 'completed' ? [`Total: $${money(t.price.total)}`] : []),
        '', `Status page: ${siteOf(c)}#affin.${t.affIn.token}`].join('\n');
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: t.affIn.email, channel: 'email', kind: 'aff_in_status', body });
    }
    // Runs in the dispatch sweep: an offer nobody answered in time comes back.
    function sweepAffiliates(c) {
      let changed = false;
      const n = now().toISOString();
      for (const o of db.affOffers || []) {
        if (o.companyId !== c.id || o.status !== 'offered') continue;
        const t = db.trips.find((y) => y.id === o.tripId);
        if (!t || t.status === 'cancelled') { setAff(o, 'cancelled', 'System', 'Trip cancelled'); changed = true; continue; }
        if (o.answerBy > n) continue;
        setAff(o, 'expired', 'System', `No answer from ${o.toName}`);
        t.status = 'confirmed';
        t.needsDriver = { at: n, why: `${o.toName} did not answer in time` };
        officeMail(c, t, 'aff_expired', [`${o.toName} did not answer the offer for ${t.ref} in time. The trip is back with you.`, '', `Pickup: ${fmtLocal(t.pickupAt, c, true)}, ${t.pickup}`].join('\n'));
        const x = (db.outsideAffs || []).find((y) => y.id === o.affId);
        if (x) affMail(c, x, t, 'aff_cancel', [`${c.name}:`, `The offer for ${t.ref} has closed. You don't need to cover it.`].join('\n'));
        changed = true;
      }
      // The office cancelled a trip that's with an affiliate: tell them once.
      for (const o of db.affOffers || []) {
        if (o.companyId !== c.id || o.status !== 'accepted') continue;
        const t = db.trips.find((y) => y.id === o.tripId);
        if (!t || t.status !== 'cancelled') continue;
        setAff(o, t.noShow ? 'completed' : 'cancelled', 'System', t.noShow ? 'No-show' : 'Trip cancelled');
        if (t.noShow) o.completedAt = n;
        const x = (db.outsideAffs || []).find((y) => y.id === o.affId);
        if (x && !t.noShow) affMail(c, x, t, 'aff_cancel', [`${c.name}:`, `Trip ${t.ref}${o.confirmNo ? ` (your ${o.confirmNo})` : ''} is cancelled. You don't need to cover it.`].join('\n'), { sms: `${c.name}: trip ${t.ref} is cancelled.` });
        changed = true;
      }
      return changed;
    }

    def('network.overview', STAFF, false, (ctx) => {
      const me = ctx.company;
      const members = db.companies.filter((c) => c.id !== me.id && isMember(c)).map((c) => memberCard(c, me));
      const rows = db.farmouts.filter((f) => f.fromCompanyId === me.id || f.toCompanyId === me.id)
        .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)).map((f) => farmRow(f, me));
      const unread = unreadFrom(me);
      for (const f of db.farmouts) if (f.fromCompanyId === me.id && f.status === 'returned' && !f.seenReturn) { f.seenReturn = true; ctx.dirty = true; }
      return {
        me: { joined: !!me.network.joined, areas: me.network.areas, about: me.network.about, region: REGION_CITY[regionOf(me)], cities: (me.network.cities || []).slice(), airports: (me.network.airports || []).slice() },
        auto: { ...acfg(me), order: autoPartners(me).map((c) => c.id) },
        boardOpen: (db.netPosts || []).filter((p) => p.to.includes(me.id) && p.status === 'open' && !p.bids.some((b) => b.companyId === me.id)).length,
        members, sent: rows.filter((r) => r.direction === 'sent'), incoming: rows.filter((r) => r.direction === 'incoming'),
        balances: balances(me), unread, unreadTotal: Object.values(unread).reduce((s, x) => s + x, 0),
        waiting: rows.filter((r) => r.direction === 'incoming' && r.status === 'offered').length,
      };
    });
    def('network.saveSettings', ['admin'], true, (ctx, a) => {
      const n = ctx.company.network;
      if ('joined' in a) n.joined = a.joined === true || a.joined === 'true' || a.joined === 'on';
      if ('areas' in a) n.areas = str(a.areas, 200);
      if ('about' in a) n.about = str(a.about, 400);
      const list = (x) => (Array.isArray(x) ? x : str(x, 1000).split(/[\n;]+/)).map((y) => str(y, 60).trim()).filter(Boolean);
      if ('cities' in a) {
        const cities = [...new Set(list(a.cities).map(cleanCity).filter(Boolean))].slice(0, 30);
        if (!cities.length) fail('Add at least one city you serve, like Seattle, WA.');
        n.cities = cities;
      }
      if ('airports' in a) {
        const codes = [...new Set((Array.isArray(a.airports) ? a.airports : str(a.airports, 300).split(/[\s,;]+/)).map((x) => str(x, 4).toUpperCase()).filter(Boolean))];
        const bad = codes.find((k) => !AIRPORTS[k]);
        if (bad) fail(`${bad} isn't an airport code we know. Use codes like SEA, LAX or JFK.`);
        n.airports = codes;
      }
      return { joined: n.joined, areas: n.areas, about: n.about, cities: n.cities, airports: n.airports };
    });
    def('network.saveAuto', ['admin'], true, (ctx, a) => {
      const cur = acfg(ctx.company);
      const bool = (k) => (k in a ? a[k] === true || a[k] === 'true' || a[k] === 'on' : cur[k]);
      const whole = (k, lo, hi) => (k in a ? Math.min(hi, Math.max(lo, Math.round(num(a[k], cur[k])))) : cur[k]);
      const partners = Array.isArray(a.partners) ? [...new Set(a.partners.map(String))].filter((pid) => { const c = findCompany(pid); return c && c.id !== ctx.company.id && isMember(c); }) : cur.partners;
      const next = { postToBoard: bool('postToBoard'), on: bool('on'), noDriver: bool('noDriver'), lastCallHours: whole('lastCallHours', 0, 48), ratePct: Math.round(('ratePct' in a ? Math.min(100, Math.max(10, num(a.ratePct, cur.ratePct))) : cur.ratePct) * 2) / 2, answerMin: whole('answerMin', 5, 240), partners };
      if (next.on && !ctx.company.network.joined) fail('Join the network first, under Network settings.');
      if (next.on && Array.isArray(a.partners) && !partners.length) fail('Pick at least one partner to send trips to.');
      if (next.on && !next.noDriver && !next.lastCallHours) fail('Choose when trips should be sent: when no driver is free, or a set time before pickup.');
      ctx.company.network.auto = next;
      // New settings get another try at trips every partner had passed on.
      for (const t of db.trips) if (t.companyId === ctx.company.id && t.autoFarm && t.autoFarm.exhausted && !t.autoFarm.stopped) { t.autoFarm.exhausted = false; t.autoFarm.tried = []; }
      if (next.on) sweepAutoFarm(ctx.company);
      return { ...acfg(ctx.company), order: autoPartners(ctx.company).map((c) => c.id) };
    });
    def('network.offer', STAFF, true, (ctx, a) => {
      const me = ctx.company;
      if (!me.network.joined) fail('Join the network first, under Network settings.');
      const t = ownTrip(ctx, a.tripId);
      if (t.farmIn) fail('This trip came from a partner. Hand it back to them instead of passing it on.');
      if (t.farmout) fail(`This trip is already with ${t.farmout.toName}.`);
      if (t.netPost && ['open', 'closed'].includes(t.netPost.status)) fail('This trip is on the trip board. Take the post down first.');
      if (!['confirmed', 'assigned'].includes(t.status)) fail('Only trips that have not started can go to a partner.');
      if (t.pickupAt < now().toISOString()) fail('This pickup time has passed.');
      const to = findCompany(a.toCompanyId);
      if (!to || to.id === me.id || !isMember(to)) fail('Choose a partner company from the network.');
      const rate = round2(num(a.rate, 0));
      if (!(rate > 0)) fail('Enter the amount you will pay the partner.');
      if (t.driverId) { t.driverId = null; t.vehicleId = null; t.status = 'confirmed'; log(t, 'unassigned', ctx.user.name); }
      // Sending by hand ends any automatic farm-out on this trip.
      if (t.autoFarm) t.autoFarm.stopped = true;
      return farmRow(makeOffer(me, t, to, rate, str(a.note, 300), ctx.user.name), me);
    });
    function makeOffer(me, t, to, rate, note, by, auto) {
      const f = { id: id('farm'), fromCompanyId: me.id, fromName: me.name, toCompanyId: to.id, toName: to.name, tripId: t.id, ref: t.ref, childTripId: null, rate, note, status: 'offered', createdAt: now().toISOString(), by, auto: !!auto };
      db.farmouts.push(f);
      setFarm(f, 'offered', by, `${auto ? 'Sent automatically to' : 'Offered to'} ${to.name} for $${money(rate)}`);
      netNote(me, to, `New trip offer ${t.ref}: ${fmtLocal(t.pickupAt, to, true)}, ${t.vehicleType}, ${t.passengers} pax, from ${t.pickup}. Pays $${money(rate)}.`, f.id);
      db.messages.unshift({ id: id('msg'), companyId: to.id, tripId: null, ref: t.ref, at: now().toISOString(), recipient: to.email || to.phone || 'Dispatch office', channel: 'email', body: `${me.name} offered you a trip on ${fmtLocal(t.pickupAt, to, true)} for $${money(rate)}. Open Network to accept or decline.` });
      return f;
    }
    // Does this partner run a vehicle of the trip's type that seats everyone, or
    // a bigger one (never a mini bus unless that's what was booked)?
    const partnerFits = (c, t) => db.vehicles.some((v) => v.companyId === c.id && v.status === 'active' && v.capacity >= t.passengers
      && (v.type === t.vehicleType || (v.type !== 'Mini Bus' && VEHICLE_TYPES.indexOf(v.type) > VEHICLE_TYPES.indexOf(t.vehicleType))));
    // The company's partner order for automatic farm-out: the chosen list, or
    // every network member serving the trip's pickup city (or the company's own
    // cities) when none is chosen yet.
    function autoPartners(c, t) {
      const cfg = acfg(c);
      const place = t && placeOfAddr(t.pickup);
      const near = (x) => (place ? serves(x, place) : (c.network.cities || []).some((cy) => serves(x, { city: cy })));
      const ids = cfg.partners.length ? cfg.partners : db.companies.filter((x) => x.id !== c.id && isMember(x) && near(x)).map((x) => x.id);
      const list = ids.map(findCompany).filter((x) => x && x.id !== c.id && isMember(x));
      // Nationwide bookings take turns between the companies in a city: fewest sent so far goes first.
      if (c.house) { const sent = (x) => db.farmouts.filter((f) => f.fromCompanyId === c.id && f.toCompanyId === x.id).length; list.sort((x, y) => sent(x) - sent(y)); }
      return list;
    }
    // Runs in the dispatch sweep. Sends trips nobody on staff can cover to the
    // next partner in order, moves on when a partner declines or doesn't answer
    // in time, and flags the trip for the office when every partner has passed.
    function sweepAutoFarm(c) {
      const cfg = acfg(c);
      if (!cfg.on || !(isMember(c) || (c.house && c.status === 'active'))) return false;
      const n = now(), nowMs = n.getTime();
      let changed = false;
      for (const f of db.farmouts) {
        if (f.fromCompanyId !== c.id || !f.auto || f.status !== 'offered') continue;
        if (nowMs - new Date(f.createdAt).getTime() < cfg.answerMin * 60e3) continue;
        setFarm(f, 'expired', 'Auto farm-out', `No answer from ${f.toName} in ${cfg.answerMin} min`);
        netNote(c, findCompany(f.toCompanyId), `${c.name} withdrew the offer for ${f.ref}: no answer in ${cfg.answerMin} minutes.`, f.id);
        changed = true;
      }
      for (const t of db.trips) {
        if (t.companyId !== c.id || t.farmIn || (t.affIn && t.affIn.pending) || t.farmout || t.driverId || t.outOfTown || t.status !== 'confirmed') continue;
        if (t.autoFarm && (t.autoFarm.stopped || t.autoFarm.exhausted)) continue;
        const pickMs = new Date(t.pickupAt).getTime();
        if (pickMs <= nowMs + 15 * 60e3) continue;
        const started = t.autoFarm && t.autoFarm.tried && t.autoFarm.tried.length;
        const noDriver = cfg.noDriver && t.needsDriver && !/office/i.test(t.needsDriver.why || '');
        const lastCall = cfg.lastCallHours > 0 && pickMs - nowMs <= cfg.lastCallHours * 3600e3;
        if (!started && !noDriver && !lastCall && !c.house) continue;
        t.autoFarm = t.autoFarm || { tried: [], at: n.toISOString() };
        const next = autoPartners(c, t).find((p) => !t.autoFarm.tried.includes(p.id) && partnerFits(p, t));
        if (!next) {
          t.autoFarm.exhausted = true;
          // Last resort: the city trip board, first to take it at the same rate.
          const place = cfg.postToBoard && placeOfAddr(t.pickup);
          if (place && !t.netPost && postTargets(c, t, place).some((x) => !t.autoFarm.tried.includes(x.id))) {
            const pickMs2 = new Date(t.pickupAt).getTime();
            makePost(c, t, place, 'take', Math.max(1, round2(t.price.total * cfg.ratePct / 100)), 'Posted automatically: no partner on our list took it.', new Date(Math.max(nowMs + 10 * 60e3, Math.min(pickMs2 - 15 * 60e3, pickMs2 - 2 * 3600e3))).toISOString(), 'Auto farm-out', true);
            changed = true;
            continue;
          }
          t.needsDriver = { at: n.toISOString(), why: t.autoFarm.tried.length ? 'No partner took it' : `No partner runs a ${t.vehicleType} for ${t.passengers}` };
          if (c.house) houseAlarm(c, t);
          log(t, 'auto_farm_none', 'Auto farm-out', t.needsDriver.why);
          changed = true;
          continue;
        }
        t.autoFarm.tried.push(next.id);
        const rate = Math.max(1, round2(t.price.total * cfg.ratePct / 100));
        makeOffer(c, t, next, rate, 'Sent automatically: no free car of our own.', 'Auto farm-out', true);
        t.needsDriver = null;
        changed = true;
      }
      return changed;
    }
    // Nationwide booking with no company to drive it: an urgent email to the
    // LimoRelay dispatch office and the platform owner, plus the Board alert.
    function houseAlarm(c, t) {
      if (t.houseAlarm) return;
      const place = placeOfAddr(t.pickup);
      const city = place ? place.label : 'this city';
      const covered = db.companies.some((x) => isMember(x) && place && serves(x, place));
      t.needsDriver.why = covered ? `URGENT: no ${city} company took it` : `URGENT: no LimoRelay company in ${city}`;
      t.needsDriver.urgent = true;
      t.houseAlarm = now().toISOString();
      const owner = db.users.find((u) => u.role === 'owner' && u.active !== false);
      const to = [...new Set([officeEmail(c), owner && owner.email].filter(Boolean))];
      const body = [`URGENT: ${t.ref} needs a company.`, '', covered ? `Every LimoRelay company in ${city} passed on this ride.` : `No LimoRelay company covers ${city} yet.`, '',
        `Passenger: ${t.passengerName || '-'} (${t.passengerPhone || 'no phone'})`, `Pickup Date and Time: ${fmtLocal(t.pickupAt, t.tz ? { timezone: t.tz } : c, true)}`, `Pickup Address: ${t.pickup}`, ...(t.dropoff ? [`Destination: ${t.dropoff}`] : []),
        `Vehicle: ${t.vehicleType}`, `Passengers: ${t.passengers}`, `Total: $${money(t.price.total)}`, '', 'Open the trip in the LimoRelay dispatch office to send it to a company or call one.'].join('\n');
      for (const r of to) db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), recipient: r, channel: 'email', kind: 'house_alarm', body });
      log(t, 'house_alarm', 'Nationwide booking', t.needsDriver.why);
    }
    function ownFarm(ctx, fid, side) {
      const f = db.farmouts.find((x) => x.id === fid && (side === 'from' ? x.fromCompanyId : x.toCompanyId) === ctx.company.id);
      if (!f) fail('Offer not found.', 404);
      return f;
    }
    def('network.respond', STAFF, true, (ctx, a) => {
      const f = ownFarm(ctx, a.id, 'to');
      if (f.status !== 'offered') fail(`This offer is already ${FARM_LABELS[f.status].toLowerCase()}.`);
      const me = ctx.company, from = findCompany(f.fromCompanyId), parent = db.trips.find((t) => t.id === f.tripId);
      if (!a.accept) {
        f.reason = str(a.reason, 200);
        setFarm(f, 'declined', `${ctx.user.name} (${me.name})`, f.reason || '');
        netNote(me, from, `${me.name} declined ${f.ref}${f.reason ? ': ' + f.reason : '.'}`, f.id);
        return farmRow(f, me);
      }
      if (!parent || parent.status === 'cancelled') fail('The sending company cancelled this trip.');
      const child = acceptFarm(f, me, ctx.user.name);
      return { ...farmRow(f, me), childTripId: child.id };
    });
    // The partner takes the trip: it becomes a trip of their own (their
    // reference, the agreed amount as its price) linked back to the sender's.
    function acceptFarm(f, me, userName) {
      const from = findCompany(f.fromCompanyId), parent = db.trips.find((t) => t.id === f.tripId);
      me.nextRef = (me.nextRef || 1000) + 1;
      const child = {
        ...clone(parent), id: id('trip'), ref: `${me.refPrefix}-${me.nextRef}`, companyId: me.id, customerId: null, passengerEmail: '',
        status: 'confirmed', driverId: null, vehicleId: null, rating: null, affiliate: null, farmout: null, autoFarm: null, outOfTown: null, landingId: null, landingOf: null, needsDriver: null,
        farmIn: { id: f.id, fromCompanyId: from.id, fromName: from.name, fromPhone: from.phone, fromRef: f.ref },
        waitMin: 0, tolls: 0, adjustment: null, priceOverride: f.rate, priceCtx: {},
        payment: { status: 'unpaid', method: null, paidAt: null }, source: 'partner', createdAt: now().toISOString(), history: [],
      };
      reprice(child);
      log(child, 'confirmed', `${userName}`, `From ${from.name} (${f.ref})`);
      db.trips.push(child);
      f.childTripId = child.id;
      setFarm(f, 'accepted', `${userName} (${me.name})`);
      netNote(me, from, `${me.name} accepted ${f.ref}. Their reference is ${child.ref}.`, f.id);
      return child;
    }
    def('network.cancelOffer', STAFF, true, (ctx, a) => {
      const f = ownFarm(ctx, a.id, 'from');
      if (!['offered', 'accepted'].includes(f.status)) fail(`This offer is already ${FARM_LABELS[f.status].toLowerCase()}.`);
      const me = ctx.company, to = findCompany(f.toCompanyId);
      if (f.status === 'accepted') {
        const child = db.trips.find((t) => t.id === f.childTripId);
        if (child && ['on_board', 'completed'].includes(child.status)) fail('The partner has already picked up the passenger.');
        if (child && child.status !== 'cancelled') { child.status = 'cancelled'; log(child, 'cancelled', me.name, 'Taken back by the sending company'); }
      }
      const parent = db.trips.find((t) => t.id === f.tripId);
      if (parent && parent.autoFarm) parent.autoFarm.stopped = true;
      setFarm(f, 'cancelled', ctx.user.name, `Taken back from ${to.name}`);
      if (parent && parent.status !== 'cancelled') parent.status = 'confirmed';
      netNote(me, to, `${me.name} took back ${f.ref}. No need to cover it.`, f.id);
      return farmRow(f, me);
    });
    def('network.handBack', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.tripId);
      if (!t.farmIn) fail('This trip did not come from a partner.');
      if (['on_board', 'completed', 'cancelled'].includes(t.status)) fail('This trip can no longer be handed back.');
      t.status = 'cancelled'; t.driverId = null; t.vehicleId = null;
      log(t, 'cancelled', ctx.user.name, `Handed back to ${t.farmIn.fromName}${a.reason ? ': ' + str(a.reason, 200) : ''}`);
      const f = db.farmouts.find((x) => x.id === t.farmIn.id);
      if (f) f.reason = str(a.reason, 200);
      return tripView(t);
    });
    def('network.settle', STAFF, true, (ctx, a) => {
      const f = db.farmouts.find((x) => x.id === a.id && (x.fromCompanyId === ctx.company.id || x.toCompanyId === ctx.company.id));
      if (!f) fail('Offer not found.', 404);
      if (f.status !== 'completed') fail('Only completed trips can be settled.');
      f.settledAt = a.undo ? null : now().toISOString();
      const child = db.trips.find((t) => t.id === f.childTripId);
      if (child) child.payment = a.undo ? { status: 'unpaid', method: null, paidAt: null } : { status: 'paid', method: 'partner', paidAt: f.settledAt };
      return farmRow(f, ctx.company);
    });
    def('network.thread', STAFF, false, (ctx, a) => {
      const other = findCompany(a.companyId);
      if (!other || other.id === ctx.company.id) fail('Company not found.', 404);
      const me = ctx.company;
      const msgs = db.netMessages.filter((m) => (m.fromCompanyId === me.id && m.toCompanyId === other.id) || (m.fromCompanyId === other.id && m.toCompanyId === me.id)).slice(-200)
        .map((m) => ({ id: m.id, mine: m.fromCompanyId === me.id, text: m.text, by: m.by, system: !!m.system, at: m.at, farmoutId: m.farmoutId }));
      me.network.read = me.network.read || {};
      const last = msgs.length ? msgs[msgs.length - 1].at : '';
      if (last && me.network.read[other.id] !== last) { me.network.read[other.id] = last; ctx.dirty = true; }
      return { partner: { id: other.id, name: other.name, phone: other.phone, email: other.email, member: isMember(other) }, messages: msgs };
    });
    def('network.send', STAFF, true, (ctx, a) => {
      const other = findCompany(a.companyId);
      if (!other || other.id === ctx.company.id || !isMember(other)) fail('Choose a partner company from the network.');
      const text = str(a.text, 1000);
      if (!text) fail('Type a message.');
      netNote(ctx.company, other, text, null, `${ctx.user.name}`);
      ctx.company.network.read[other.id] = now().toISOString();
      return { ok: true };
    });
    def('network.partnersFor', STAFF, false, (ctx, a) => {
      const t = ownTrip(ctx, a.tripId);
      return db.companies.filter((c) => c.id !== ctx.company.id && isMember(c)).map((c) => memberCard(c, ctx.company))
        .map((m) => ({ ...m, fits: m.vehicleTypes.some((v) => v.type === t.vehicleType && v.capacity >= t.passengers) }))
        .sort((x, y) => (y.fits - x.fits) || (y.region === REGION_CITY[regionOf(ctx.company)]) - (x.region === REGION_CITY[regionOf(ctx.company)]));
    });

    // ---- City directory and open trip board ------------------------------------
    // Find operators by city or airport, see a member's profile, and post a
    // trip to every member serving its pickup city: first to take it at a set
    // amount, or members send a price and the sender picks one. After that it's
    // an ordinary accepted farm-out.
    const POST_LABELS = { open: 'Open', closed: 'Choosing a price', taken: 'Taken', awarded: 'Taken', expired: 'Nobody took it', cancelled: 'Cancelled' };
    function placeQuery(q) {
      const x = str(q, 60).trim();
      if (!x) return null;
      const code = x.toUpperCase();
      if (/^[A-Z]{3}$/.test(code) && AIRPORTS[code]) return { airport: code, city: `${AIRPORTS[code][2]}, ${stateOfAirport(code)}`, label: `${AIRPORTS[code][2]} (${code})` };
      return { airport: '', city: cleanCity(x), label: cleanCity(x) };
    }
    // Directory search matches a typed city loosely ("sea" finds Seattle).
    function servesQuery(c, place) {
      if (serves(c, place)) return true;
      if (place.airport) return false;
      const want = fold(cityName(place.city));
      return want.length >= 3 && ((c.network.cities || []).some((x) => fold(cityName(x)).startsWith(want)) || (c.network.airports || []).some((k) => fold(AIRPORTS[k] ? AIRPORTS[k][2] : '').startsWith(want)));
    }
    const fitsFor = (c, vehicleType, passengers) => db.vehicles.some((v) => v.companyId === c.id && v.status === 'active' && v.capacity >= passengers
      && (!vehicleType || v.type === vehicleType || (v.type !== 'Mini Bus' && VEHICLE_TYPES.indexOf(v.type) > VEHICLE_TYPES.indexOf(vehicleType))));
    function tripsDone(c) { return db.farmouts.filter((f) => f.toCompanyId === c.id && f.status === 'completed').length; }
    def('network.directory', STAFF, false, (ctx, a) => {
      const me = ctx.company, place = placeQuery(a.q);
      const type = VEHICLE_TYPES.includes(a.vehicleType) ? a.vehicleType : '';
      const pax = Math.max(1, Math.round(num(a.passengers, 1)));
      const list = db.companies.filter((c) => c.id !== me.id && isMember(c) && (!place || servesQuery(c, place)))
        .map((c) => ({ ...memberCard(c, me), cities: (c.network.cities || []).slice(), airports: (c.network.airports || []).slice(), at: coordsOf(c), fits: fitsFor(c, type, pax), tripsDone: tripsDone(c), logo: c.logo || '' }))
        .filter((m) => !type || m.fits)
        .sort((x, y) => (y.fits - x.fits) || (y.tripsDone - x.tripsDone) || ((y.acceptRate || 0) - (x.acceptRate || 0)) || x.name.localeCompare(y.name));
      return { place, results: list, me: { name: me.name, at: coordsOf(me) } };
    });
    def('network.profile', STAFF, false, (ctx, a) => {
      const c = findCompany(a.id);
      if (!c || c.id === ctx.company.id || !isMember(c)) fail('Company not found.', 404);
      const vp = db.vehiclePhotos || {};
      return {
        ...memberCard(c, ctx.company), logo: c.logo || '', cities: (c.network.cities || []).slice(), airports: (c.network.airports || []).map((k) => ({ code: k, name: AIRPORTS[k] ? AIRPORTS[k][0] : k })),
        memberSince: c.createdAt || null, tripsDone: tripsDone(c),
        fleet: db.vehicles.filter((v) => v.companyId === c.id && v.status === 'active').sort(bySeats).map((v) => ({ id: v.id, name: v.name, type: v.type, capacity: v.capacity, year: v.year || null, color: v.color || '', photo: vp[v.id] || '' })),
      };
    });
    // The pickup place for a trip, and who on the network serves it with a fitting car.
    function postTargets(me, t, place) {
      return db.companies.filter((c) => c.id !== me.id && isMember(c) && serves(c, place) && partnerFits(c, t));
    }
    def('network.placeFor', STAFF, false, (ctx, a) => {
      const t = ownTrip(ctx, a.tripId);
      const place = (a.q ? placeQuery(a.q) : null) || placeOfAddr(t.pickup) || placeQuery(REGION_CITY[regionOf(ctx.company)]);
      const to = postTargets(ctx.company, t, place);
      return { place, count: to.length, names: to.map((c) => c.name), ratePct: acfg(ctx.company).ratePct };
    });
    function postView(p, me) {
      const t = db.trips.find((x) => x.id === p.tripId);
      const mine = p.fromCompanyId === me.id;
      const bid = p.bids.find((b) => b.companyId === me.id);
      return {
        id: p.id, mine, from: p.fromName, ref: p.ref, place: clone(p.place), mode: p.mode, rate: p.rate, note: p.note, status: p.status, statusLabel: POST_LABELS[p.status],
        expiresAt: p.expiresAt, createdAt: p.createdAt, takenBy: p.takenBy || null, tripId: mine ? p.tripId : null, sentTo: mine ? p.to.length : undefined,
        bids: mine ? p.bids.map((b) => { const bc = findCompany(b.companyId); return { ...clone(b), acceptRate: bc ? memberCard(bc, me).acceptRate : null, tripsDone: bc ? tripsDone(bc) : 0 }; }) : undefined, myBid: bid ? clone(bid) : null, bidCount: p.bids.length,
        trip: t ? { pickupAt: t.pickupAt, pickup: t.pickup, dropoff: t.dropoff, serviceLabel: SERVICES[t.service], service: t.service, hours: t.hours, vehicleType: t.vehicleType, passengers: t.passengers, bags: t.bags || 0, flight: t.flight, meetGreet: t.meetGreet, childSeats: t.childSeats, boosterSeats: t.boosterSeats || 0, ...(mine ? { price: t.price.total, passengerName: t.passengerName } : {}) } : null,
      };
    }
    function makePost(me, t, place, mode, rate, note, expiresAt, by, auto) {
      const to = postTargets(me, t, place);
      if (!to.length) fail(`No member serving ${place.label} runs ${/^(SUV|[AEIOU])/.test(t.vehicleType) ? 'an' : 'a'} ${t.vehicleType} for ${t.passengers}.`);
      db.netPosts = db.netPosts || [];
      const p = { id: id('post'), fromCompanyId: me.id, fromName: me.name, tripId: t.id, ref: t.ref, place, mode, rate, note, bids: [], to: to.map((c) => c.id), status: 'open', expiresAt, createdAt: now().toISOString(), by, auto: !!auto };
      db.netPosts.push(p);
      t.netPost = { id: p.id, status: 'open', mode, label: place.label };
      if (t.autoFarm) t.autoFarm.stopped = true;
      t.needsDriver = null;
      log(t, 'posted', by, `Posted to the ${place.label} trip board, ${mode === 'take' ? `first to take it for $${money(rate)}` : 'members send a price'}`);
      for (const c of to) {
        netNote(me, c, `Trip board: ${t.ref} in ${place.label}, ${fmtLocal(t.pickupAt, c, true)}, ${t.vehicleType}, ${t.passengers} pax. ${mode === 'take' ? `First to take it gets $${money(rate)}.` : 'Send your price.'} Open Network > Trip board.`, null);
        db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: t.ref, at: now().toISOString(), recipient: c.email || c.phone || 'Dispatch office', channel: 'email', kind: 'net_post',
          body: `${me.name} posted a trip in ${place.label} on ${fmtLocal(t.pickupAt, c, true)}: ${t.vehicleType}, ${t.passengers} passenger${t.passengers === 1 ? '' : 's'}, from ${t.pickup}. ${mode === 'take' ? `The first company to take it gets $${money(rate)}.` : 'Send your price before the post closes.'} Open Network > Trip board to answer.` });
      }
      return p;
    }
    def('network.post', STAFF, true, (ctx, a) => {
      const me = ctx.company;
      if (!me.network.joined) fail('Join the network first, under Network settings.');
      const t = ownTrip(ctx, a.tripId);
      if (t.farmIn) fail('This trip came from a partner. Hand it back to them instead of passing it on.');
      if (t.farmout) fail(`This trip is already with ${t.farmout.toName}.`);
      if (t.netPost && ['open', 'closed'].includes(t.netPost.status)) fail('This trip is already on the trip board.');
      if (!['confirmed', 'assigned'].includes(t.status)) fail('Only trips that have not started can be posted.');
      const pickMs = new Date(t.pickupAt).getTime(), nowMs = now().getTime();
      if (pickMs <= nowMs + 15 * 60e3) fail('This pickup is too soon to post.');
      const place = placeQuery(a.q) || placeOfAddr(t.pickup);
      if (!place) fail('Enter the city or airport code for the pickup.');
      const mode = a.mode === 'bid' ? 'bid' : 'take';
      const rate = mode === 'take' ? round2(num(a.rate, 0)) : null;
      if (mode === 'take' && !(rate > 0)) fail('Enter the amount you will pay.');
      const hrs = Math.max(0, num(a.closeHours, 2));
      const exp = Math.max(nowMs + 10 * 60e3, Math.min(pickMs - 15 * 60e3, pickMs - hrs * 3600e3));
      if (t.driverId) { t.driverId = null; t.vehicleId = null; t.status = 'confirmed'; log(t, 'unassigned', ctx.user.name); }
      return postView(makePost(me, t, place, mode, rate, str(a.note, 300), new Date(exp).toISOString(), ctx.user.name), me);
    });
    const ownPost = (ctx, pid) => { const p = (db.netPosts || []).find((x) => x.id === pid && x.fromCompanyId === ctx.company.id); if (!p) fail('Post not found.', 404); return p; };
    const seenPost = (ctx, pid) => { const p = (db.netPosts || []).find((x) => x.id === pid && x.to.includes(ctx.company.id)); if (!p) fail('Post not found.', 404); return p; };
    function closePost(p, status, by, note) {
      p.status = status; p.closedAt = now().toISOString();
      const t = db.trips.find((x) => x.id === p.tripId);
      if (t) { t.netPost = { ...(t.netPost || {}), id: p.id, status }; if (note) log(t, 'post_' + status, by, note); }
    }
    // A post becomes an accepted farm-out to the winner at the agreed amount.
    function awardPost(p, winner, rate, by) {
      const t = db.trips.find((x) => x.id === p.tripId), from = findCompany(p.fromCompanyId);
      if (!t || t.status === 'cancelled') fail('The sending company cancelled this trip.');
      const f = { id: id('farm'), fromCompanyId: from.id, fromName: from.name, toCompanyId: winner.id, toName: winner.name, tripId: t.id, ref: t.ref, childTripId: null, rate, note: p.note, status: 'offered', createdAt: now().toISOString(), by, auto: !!p.auto, postId: p.id };
      db.farmouts.push(f);
      setFarm(f, 'offered', by, `From the ${p.place.label} trip board: ${winner.name} for $${money(rate)}`);
      p.farmoutId = f.id; p.takenBy = { id: winner.id, name: winner.name, rate };
      closePost(p, p.mode === 'take' ? 'taken' : 'awarded', by);
      return f;
    }
    def('network.board', STAFF, false, (ctx) => {
      const me = ctx.company, posts = db.netPosts || [], dayAgo = new Date(now().getTime() - 24 * 3600e3).toISOString();
      const open = posts.filter((p) => p.to.includes(me.id) && (['open', 'closed'].includes(p.status) || (p.closedAt || '') > dayAgo)).sort((x, y) => x.expiresAt.localeCompare(y.expiresAt)).map((p) => postView(p, me));
      const mine = posts.filter((p) => p.fromCompanyId === me.id && (['open', 'closed'].includes(p.status) || (p.closedAt || p.createdAt) > dayAgo)).sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map((p) => postView(p, me));
      return { open, mine, cities: (me.network.cities || []).slice(), airports: (me.network.airports || []).slice() };
    });
    def('network.take', STAFF, true, (ctx, a) => {
      const p = seenPost(ctx, a.id), me = ctx.company;
      if (p.mode !== 'take') fail('This post asks for a price. Send yours instead.');
      if (p.status !== 'open') fail(p.takenBy ? `${p.takenBy.id === me.id ? 'You' : 'Another company'} already took this trip.` : 'This post is closed.');
      const f = awardPost(p, me, p.rate, `${ctx.user.name} (${me.name})`);
      const child = acceptFarm(f, me, ctx.user.name);
      return { ...postView(p, me), childTripId: child.id, childRef: child.ref };
    });
    def('network.bid', STAFF, true, (ctx, a) => {
      const p = seenPost(ctx, a.id), me = ctx.company;
      if (p.mode !== 'bid') fail('This trip goes to the first company that takes it.');
      if (p.status !== 'open') fail('This post no longer takes prices.');
      const price = round2(num(a.price, 0));
      if (!(price > 0)) fail('Enter your price.');
      const b = { companyId: me.id, name: me.name, price, note: str(a.note, 200), at: now().toISOString(), by: ctx.user.name };
      const i = p.bids.findIndex((x) => x.companyId === me.id);
      if (i >= 0) p.bids[i] = b; else p.bids.push(b);
      netNote(me, findCompany(p.fromCompanyId), `${me.name} sent a price for ${p.ref}: $${money(price)}${b.note ? ` (${b.note})` : ''}. Open Network > Trip board to choose.`, null);
      return postView(p, me);
    });
    def('network.pickBid', STAFF, true, (ctx, a) => {
      const p = ownPost(ctx, a.id);
      if (!['open', 'closed'].includes(p.status)) fail('This post is already closed.');
      const b = p.bids.find((x) => x.companyId === a.companyId);
      if (!b) fail('Choose one of the prices you received.');
      const winner = findCompany(b.companyId);
      if (!isMember(winner)) fail(`${b.name} has left the network.`);
      const f = awardPost(p, winner, b.price, ctx.user.name);
      acceptFarm(f, winner, b.by || winner.name);
      for (const x of p.bids) if (x.companyId !== winner.id) netNote(ctx.company, findCompany(x.companyId), `${ctx.company.name} chose another company for ${p.ref}. Thanks for your price.`, null);
      return postView(p, ctx.company);
    });
    def('network.cancelPost', STAFF, true, (ctx, a) => {
      const p = ownPost(ctx, a.id);
      if (!['open', 'closed'].includes(p.status)) fail('This post is already closed.');
      closePost(p, 'cancelled', ctx.user.name, 'Taken off the trip board');
      return postView(p, ctx.company);
    });
    // Runs after every change: posts close at their deadline. With prices in,
    // the sender still chooses; with none, the trip is flagged for the office.
    function sweepPosts() {
      const n = now().toISOString();
      for (const p of db.netPosts || []) {
        if (!['open', 'closed'].includes(p.status)) continue;
        const t = db.trips.find((x) => x.id === p.tripId);
        if (!t || t.status === 'cancelled' || t.driverId || t.farmout || !['confirmed', 'assigned'].includes(t.status)) { closePost(p, 'cancelled', 'System', t && t.status !== 'cancelled' ? 'Covered another way' : ''); continue; }
        if (n >= t.pickupAt) { closePost(p, 'expired', 'System'); continue; }
        if (n < p.expiresAt) continue;
        if (p.status === 'open' && p.mode === 'bid' && p.bids.length) { p.status = 'closed'; t.netPost.status = 'closed'; continue; }
        if (p.status === 'open') {
          closePost(p, 'expired', 'Trip board', `Nobody took it on the ${p.place.label} trip board`);
          t.needsDriver = { at: n, why: `Nobody took it on the ${p.place.label} trip board` };
        }
      }
    }
    // Flights
    def('dispatch.flights', STAFF, false, (ctx, a) => {
      const results = monitorFlights(ctx.company, !!a.force);
      if (results) ctx.dirty = true;
      const lo = now().getTime() - 6 * 3600e3;
      const trips = db.trips.filter((t) => t.companyId === ctx.company.id && t.flight && t.status !== 'cancelled' && new Date(t.pickupAt).getTime() >= lo)
        .sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).slice(0, 100).map(tripView);
      return { trips, settings: clone(ctx.company.flight), moved: results ? results.filter((r) => r.moved).map((r) => r.trip.ref) : [] };
    });
    def('dispatch.applyFlight', STAFF, true, (ctx, a) => {
      const t = ownTrip(ctx, a.id);
      if (!t.flightInfo || !t.flightInfo.suggestedPickup) fail('There is no new pickup time to apply.');
      if (!['confirmed', 'assigned', 'accepted', 'en_route'].includes(t.status)) fail('This trip is already under way.');
      t.pickupAt = t.flightInfo.suggestedPickup;
      log(t, 'pickup_moved', ctx.user.name, `Matched to flight ${t.flight}`);
      reprice(t);
      if (t.flightInfo.delayMin) notify(t, 'flight_moved', t.flightInfo);
      return tripView(t);
    });
    def('dispatch.saveFlightSettings', ['admin'], true, (ctx, a) => {
      ctx.company.flight.autoAdjust = !!a.autoAdjust;
      const m = Math.round(num(a.minDelay, 10));
      if (!(m >= 0 && m <= 180)) fail('Minimum delay must be between 0 and 180 minutes.');
      ctx.company.flight.minDelay = m;
      return clone(ctx.company.flight);
    });

    // Customers
    // Corporate accounts and invoices
    const ownAccount = (ctx, aid) => { const a = findAccount(ctx.company, aid); if (!a) fail('Account not found.', 404); return a; };
    const unbilled = (a) => db.trips.filter((t) => t.accountId === a.id && t.status === 'completed' && !t.invoiceId && t.payment.status !== 'paid');
    // An unpaid invoice follows its rides: when the office or the customer changes a
    // ride's time, name, addresses or vehicle, the invoice shows the new details the
    // next time it is opened or sent (Dawit 2026-12-28). Amounts stay as invoiced.
    // A paid or void invoice is a closed record and never changes.
    function syncInvoice(inv) {
      if (!inv || inv.status !== 'open' || inv.extra) return false;
      let changed = false;
      for (const l of inv.lines || []) {
        const t = l.tripId && db.trips.find((x) => x.id === l.tripId);
        if (!t || t.invoiceId !== inv.id) continue;
        const next = { date: t.pickupAt, passenger: t.passengerName, route: t.dropoff ? `${t.pickup} to ${t.dropoff}` : `${t.pickup} (${t.hours} h)`, vehicle: t.vehicleType };
        for (const k of Object.keys(next)) if (next[k] != null && l[k] !== next[k]) { l[k] = next[k]; changed = true; }
      }
      return changed;
    }
    const invView = (inv) => {
      syncInvoice(inv);
      const overdueDays = inv.status === 'open' ? Math.floor((now().getTime() - new Date(inv.dueAt).getTime()) / 86400e3) : 0;
      const c = findCompany(inv.companyId);
      return { ...clone(inv), payToken: undefined, payUrl: inv.status === 'open' && c && cardsOn(c) ? invPayUrl(c, inv) : '', overdue: overdueDays > 0, overdueDays: Math.max(0, overdueDays), accountName: (inv.billTo && inv.billTo.name) || (db.accounts.find((x) => x.id === inv.accountId) || {}).name || '', phone: invPhone(inv) };
    };
    function accountSummary(a) {
      const ub = unbilled(a);
      const inv = db.clientInvoices.filter((i) => i.accountId === a.id && i.status !== 'void').map(invView);
      const open = inv.filter((i) => i.status === 'open');
      return {
        ...clone(a), kind: a.kind === 'family' ? 'family' : 'company', headName: (a.headId && (findUser(a.headId) || {}).name) || '', card: pubCard(a.card), bookers: db.users.filter((u) => u.accountId === a.id && u.role === 'customer').length,
        unbilledCount: ub.length, unbilledTotal: round2(ub.reduce((s, t) => s + t.price.total, 0)),
        openBalance: round2(open.reduce((s, i) => s + i.total, 0)), overdueBalance: round2(open.filter((i) => i.overdue).reduce((s, i) => s + i.total, 0)),
        upcoming: db.trips.filter((t) => t.accountId === a.id && busyStatus(t.status)).length,
      };
    }
    def('dispatch.accounts', STAFF, false, (ctx) => db.accounts.filter((a) => a.companyId === ctx.company.id).map(accountSummary).sort((x, y) => x.name.localeCompare(y.name)));
    def('dispatch.account', STAFF, false, (ctx, a) => {
      const acc = ownAccount(ctx, a.id);
      return {
        account: accountSummary(acc),
        bookers: db.users.filter((u) => u.accountId === acc.id && u.role === 'customer').map((u) => ({ ...pubUser(u), hasLogin: !!u.passHash, head: acc.headId === u.id })),
        unbilled: unbilled(acc).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).map(tripView),
        upcoming: db.trips.filter((t) => t.accountId === acc.id && busyStatus(t.status)).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).map(tripView),
        invoices: db.clientInvoices.filter((i) => i.accountId === acc.id).sort((x, y) => y.issuedAt.localeCompare(x.issuedAt)).map(invView),
      };
    });
    def('dispatch.saveAccount', STAFF, true, (ctx, a) => {
      const family = a.kind === 'family';
      const name = str(a.name, 80);
      if (!name) fail(family ? 'Enter the family name, for example Werede family.' : 'Enter the company name.');
      const dup = db.accounts.find((x) => x.companyId === ctx.company.id && x.id !== a.id && x.name.toLowerCase() === name.toLowerCase());
      if (dup) fail(`There is already an account called ${dup.name}.`);
      const email = str(a.billingEmail, 120).toLowerCase();
      if (email && !emailOk(email)) fail('Enter a valid billing email.');
      const disc = num(a.discountPct, 0);
      if (!(disc >= 0 && disc <= 50)) fail('Discount must be between 0 and 50%.');
      const terms = Number(a.terms);
      const fields = { name, contact: str(a.contact, 80), billingEmail: email, phone: str(a.phone, 30), address: str(a.address, 200), taxId: str(a.taxId, 30), terms: ACCOUNT_TERMS.includes(terms) ? terms : 30, discountPct: round2(disc), reward: a.reward === 'credit' ? 'credit' : 'discount', requirePo: !!a.requirePo && a.requirePo !== 'false', autoInvoice: !!a.autoInvoice && a.autoInvoice !== 'false', directDeposit: !!a.directDeposit && a.directDeposit !== 'false', notes: str(a.notes, 400), active: a.active !== false && a.active !== 'false' };
      // Family account (Dawit 2026-12-09): one monthly bill for everyone on it.
      // The account holder gets the invoice; each member sees only their own rides.
      let head = null;
      if (family) {
        Object.assign(fields, { kind: 'family', requirePo: false, reward: 'discount' });
        const he = str(a.headEmail, 120).toLowerCase();
        if (he) {
          if (!emailOk(he)) fail("Enter the account holder's email.");
          head = db.users.find((x) => x.companyId === ctx.company.id && x.email === he);
          if (head && head.role !== 'customer') fail('That email belongs to a staff login.');
          const other = head && head.accountId && head.accountId !== a.id && db.accounts.find((x) => x.id === head.accountId);
          if (other) fail(`${head.name} is already on ${other.name}. Remove them there first.`);
        } else if (!a.id || !ownAccount(ctx, a.id).headId) fail("Enter the account holder's email.");
        if (!fields.billingEmail) fields.billingEmail = he || (findUser((a.id && ownAccount(ctx, a.id).headId) || '') || {}).email || '';
      } else fields.kind = 'company';
      let acc;
      const was = a.id ? ownAccount(ctx, a.id).reward : null;
      // Credit counts from when it's switched on, not for rides already done.
      if (fields.reward === 'credit' && was !== 'credit') fields.rewardSince = now().toISOString();
      // Switched on now: start with this month, not with old rides.
      const wasAuto = a.id ? !!ownAccount(ctx, a.id).autoInvoice : false;
      if (fields.autoInvoice && !wasAuto) fields.autoInvoiced = prevMonth(localParts(now().toISOString(), ctx.company.timezone).date).key;
      if (a.id) { acc = ownAccount(ctx, a.id); Object.assign(acc, fields); }
      else { acc = { id: id('acct'), companyId: ctx.company.id, createdAt: now().toISOString(), ...fields }; db.accounts.push(acc); }
      if (head || (family && a.headEmail)) {
        let isNew = false;
        if (!head) {
          head = { id: id('usr'), role: 'customer', companyId: ctx.company.id, email: str(a.headEmail, 120).toLowerCase(), name: str(a.headName, 80) || str(a.headEmail, 120).split('@')[0], phone: '', active: true, createdAt: now().toISOString() };
          db.users.push(head); isNew = true;
        }
        const changed = acc.headId !== head.id;
        head.accountId = acc.id; acc.headId = head.id;
        if (changed) familyInvite(ctx.company, acc, head, isNew);
      }
      return accountSummary(acc);
    });
    // Email a family member: what the account is, and how to sign in.
    function familyInvite(c, acc, u, isNew) {
      const isHead = acc.headId === u.id;
      const how = u.passHash ? `Sign in at ${siteOf(c)}#login.${c.slug} with ${u.email}.` : `Set your password here (works for ${WELCOME_DAYS} days): ${loginLink(u, 'welcome')}`;
      mailUser(u, c.id, 'login', [`Hello ${u.name.split(' ')[0]},`, '', isHead
        ? `${acc.name} is set up with ${c.name}. You are the account holder. Rides your family books go on one bill, emailed to you each month. Open the Family tab to add people and see the bill.`
        : `You were added to ${acc.name} with ${c.name}. Your rides go on the family's monthly bill. Others on the account can't see your rides.`,
      '', how, '', `Sincerely, ${c.name}`].join('\n'));
    }
    def('dispatch.accountBooker', STAFF, true, async (ctx, a) => {
      const acc = ownAccount(ctx, a.accountId);
      if (a.remove) {
        const u = db.users.find((x) => x.id === a.remove && x.accountId === acc.id);
        if (u && acc.headId === u.id) fail('That is the account holder. Change the account holder first (Edit account).');
        if (u) delete u.accountId;
        return true;
      }
      const email = str(a.email, 120).toLowerCase();
      if (!emailOk(email)) fail("Enter the booker's email.");
      let u = db.users.find((x) => x.companyId === ctx.company.id && x.email === email);
      if (u && u.role !== 'customer') fail('That email belongs to a staff login.');
      if (!u) {
        // A customer record without a password; they can create a login on the booking page with this email.
        u = { id: id('usr'), role: 'customer', companyId: ctx.company.id, email, name: str(a.name, 80) || email.split('@')[0], phone: str(a.phone, 30), active: true, createdAt: now().toISOString() };
        db.users.push(u);
      }
      const other = u.accountId && u.accountId !== acc.id && db.accounts.find((x) => x.id === u.accountId);
      if (other) fail(`${u.name} already books for ${other.name}. Remove them there first.`);
      const fresh = u.accountId !== acc.id;
      u.accountId = acc.id;
      if (fresh && acc.kind === 'family') familyInvite(ctx.company, acc, u);
      return pubUser(u);
    });
    // Customers asking for business rides (see customer.bizRequest).
    def('dispatch.bizRequests', STAFF, false, (ctx) => db.users.filter((u) => u.companyId === ctx.company.id && u.role === 'customer' && u.bizRequest && u.bizRequest.status === 'pending')
      .map((u) => ({ userId: u.id, name: u.name, email: u.email, phone: u.phone || '', ...clone(u.bizRequest) })).sort((x, y) => y.at.localeCompare(x.at)));
    // Approve: link the customer to an existing account, or open a new one with
    // the company's usual terms. Decline: tell the customer. Both email them.
    def('dispatch.reviewBiz', STAFF, true, (ctx, a) => {
      const c = ctx.company;
      const u = db.users.find((x) => x.id === a.userId && x.companyId === c.id && x.role === 'customer' && x.bizRequest && x.bizRequest.status === 'pending');
      if (!u) fail('That request was already handled.', 404);
      const r = u.bizRequest, stamp = now().toISOString();
      const put = (body) => u.email && db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: '', at: stamp, recipient: u.email, channel: 'email', kind: 'biz_reply', body });
      if (a.approve === false || a.approve === 'false') {
        Object.assign(r, { status: 'declined', decidedAt: stamp, by: ctx.user.name });
        put([`Hello ${u.name.split(' ')[0]},`, '', `${c.name} couldn't set up business rides for ${r.company} right now.${c.phone ? ` Call us at ${c.phone} with any questions.` : ''} You can keep booking personal rides as usual.`, '', `Sincerely, ${c.name}`].join('\n'));
        return { declined: true };
      }
      let acc = a.accountId ? ownAccount(ctx, a.accountId) : db.accounts.find((x) => x.companyId === c.id && x.name.toLowerCase() === r.company.toLowerCase());
      if (!acc) {
        acc = { id: id('acct'), companyId: c.id, createdAt: stamp, name: r.company, contact: u.name, billingEmail: r.billingEmail, phone: r.phone, address: '', taxId: r.taxId || '', terms: 30, discountPct: 0, reward: 'discount', requirePo: false, notes: r.note ? `Request note: ${r.note}` : '', active: true };
        db.accounts.push(acc);
      }
      u.accountId = acc.id;
      Object.assign(r, { status: 'approved', decidedAt: stamp, by: ctx.user.name, accountId: acc.id });
      if (!acc.card && cardsOn(c) && !acc.cardToken) acc.cardToken = randomId(10);
      put([`Hello ${u.name.split(' ')[0]},`, '', `Business rides for ${acc.name} are ready. Sign in, slide the switch to Business, and your rides go on the ${acc.name} monthly invoice instead of your own card.`, ...(!acc.card && acc.cardToken ? ['', `Optional: add a backup card for unpaid invoices here: ${acctCardUrl(c, acc)}`] : []), '', `Sincerely, ${c.name}`].join('\n'));
      return accountSummary(acc);
    });
    // Backup card for a company account: the billing contact saves it from a
    // no-login link (#acard.<token>); the office can charge it for an open invoice.
    const acctCardUrl = (c, acc) => `${linkBase(c)}#acard.${acc.cardToken}`;
    const acctByCardToken = (tok) => { const acc = str(tok, 40) && db.accounts.find((x) => x.cardToken === str(tok, 40)); if (!acc || acc.active === false) fail('This card link is not valid.', 404); return acc; };
    const acctCardPage = (acc) => { const c = findCompany(acc.companyId); return { company: pubCompany(c), account: acc.name, card: pubCard(acc.card) }; };
    def('dispatch.accountCardLink', STAFF, true, (ctx, a) => {
      const acc = ownAccount(ctx, a.id), c = ctx.company;
      if (!cardsOn(c)) fail('Turn on card payments in Connections first.');
      if (!acc.cardToken) acc.cardToken = randomId(10);
      const url = acctCardUrl(c, acc);
      if (a.send) {
        const to = acc.billingEmail;
        if (!to) fail(`${acc.name} has no billing email. Add one to the account.`);
        db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: '', at: now().toISOString(), recipient: to, channel: 'email', kind: 'acct_card',
          body: [`Hello${acc.contact ? ' ' + acc.contact.split(' ')[0] : ''},`, '', `Please add a backup card for the ${acc.name} account with ${c.name}. Invoices are still sent as usual; the card is only used if an invoice goes unpaid.`, '', url, '', `Sincerely, ${c.name}`].join('\n') });
        return { url, sentTo: to };
      }
      return { url };
    });
    def('dispatch.removeAccountCard', STAFF, true, (ctx, a) => { const acc = ownAccount(ctx, a.id); acc.card = null; return accountSummary(acc); });
    def('public.acctCardInfo', 'public', false, (ctx, a) => acctCardPage(acctByCardToken(a.token)));
    def('public.saveAcctCard', 'public', true, (ctx, a) => {
      const acc = acctByCardToken(a.token);
      if (payMode !== 'demo') fail(payMode !== 'off' ? 'Your card is saved on a secure payment page. Reload and try again.' : "Card payments aren't set up yet.");
      acc.card = demoCard(a.card || a, acc.contact || acc.name);
      return acctCardPage(acc);
    });
    def('dispatch.createInvoice', STAFF, true, (ctx, a) => {
      const acc = ownAccount(ctx, a.accountId);
      const through = dateOk(a.through) ? a.through : localParts(now().toISOString(), ctx.company.timezone).date;
      const inv = makeInvoice(ctx.company, acc, through, ctx.user.name, a.send !== false);
      if (!inv) fail(`No completed trips to invoice for ${acc.name} up to that date.`);
      return invView(inv);
    });
    // One invoice for an account's completed, unbilled trips up to a date. Null when there are none.
    function makeInvoice(company, acc, through, by, send) {
      const ctx = { company, user: { name: by } };
      const trips = unbilled(acc).filter((t) => localParts(t.pickupAt, ctx.company.timezone).date <= through).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt));
      if (!trips.length) return null;
      ctx.company.nextInvoice = (ctx.company.nextInvoice || 0) + 1;
      const issued = now();
      const lines = trips.map((t) => ({ tripId: t.id, ref: t.ref, date: t.pickupAt, passenger: t.passengerName, route: t.dropoff ? `${t.pickup} to ${t.dropoff}` : `${t.pickup} (${t.hours} h)`, vehicle: t.vehicleType, po: t.poNumber || '', costCenter: t.costCenter || '', amount: t.price.total }));
      const inv = {
        id: id('cinv'), companyId: ctx.company.id, accountId: acc.id, number: `${ctx.company.refPrefix}-INV-${String(ctx.company.nextInvoice).padStart(4, '0')}`,
        from: lines[0].date, through, lines, total: round2(lines.reduce((s, l) => s + l.amount, 0)), terms: acc.terms,
        issuedAt: issued.toISOString(), dueAt: new Date(issued.getTime() + acc.terms * 86400e3).toISOString(), status: 'open', paidAt: null, sentTo: '', sentAt: null, by: ctx.user.name,
      };
      db.clientInvoices.push(inv);
      for (const t of trips) { t.invoiceId = inv.id; t.payment = { status: 'unpaid', method: 'account', paidAt: null }; }
      if (send) sendInvoice(ctx.company, acc, inv);
      return inv;
    }
    // Month-end invoices (Dawit 2026-11-24): an account with "autoInvoice" on gets
    // one invoice for last month's completed trips, emailed on the 2nd at 8 AM, so a late ride on the last day is not cut off.
    const prevMonth = (date) => { const [y, m] = date.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1, 0)); return { key: d.toISOString().slice(0, 7), last: d.toISOString().slice(0, 10) }; };
    // An invoice made for upcoming rides ("Make one invoice") that is still not
    // paid goes out once more 48 hours before the first pickup on it (Dawit
    // 2026-12-13). Not when the invoice itself was made inside those 48 hours.
    function invoiceRemindTick() {
      let changed = false;
      const nowMs = now().getTime();
      for (const inv of db.clientInvoices || []) {
        if (inv.status !== 'open' || !inv.group || inv.remind48) continue;
        const c = findCompany(inv.companyId);
        if (!c || c.status !== 'active' || cmsg(c).invoiceRemind48 === false) continue;
        const picks = db.trips.filter((t) => t.invoiceId === inv.id && t.status !== 'cancelled').map((t) => new Date(t.pickupAt).getTime()).filter((ms) => ms > nowMs).sort((x, y) => x - y);
        if (!picks.length || nowMs < picks[0] - 48 * 3600e3) continue;
        if (new Date(inv.issuedAt).getTime() >= picks[0] - 48 * 3600e3) { inv.remind48 = 'skipped'; changed = true; continue; }
        const acc = db.accounts.find((x) => x.id === inv.accountId);
        const first = db.trips.find((t) => t.invoiceId === inv.id && new Date(t.pickupAt).getTime() === picks[0]);
        const sent = sendInvoice(c, acc, inv, null, `Your ride is on ${fmtLocal(first.pickupAt, c, true)}.`);
        inv.remind48 = sent ? now().toISOString() : 'skipped';
        if (sent) for (const t of db.trips) if (t.invoiceId === inv.id && t.status !== 'cancelled') log(t, 'invoice', 'System', `Invoice ${inv.number} sent again to ${inv.sentTo}: 48 hours before pickup, not paid yet`);
        changed = true;
      }
      return changed;
    }
    function autoInvoiceTick() {
      let changed = false;
      for (const c of db.companies) {
        if (c.status !== 'active') continue;
        const lp = localParts(now().toISOString(), c.timezone);
        const dom = Number(lp.date.slice(8));
        if (dom < 2 || (dom === 2 && lp.hour < 8)) continue;
        const pm = prevMonth(lp.date);
        for (const acc of db.accounts) {
          if (acc.companyId !== c.id || !acc.autoInvoice || acc.active === false || (acc.autoInvoiced || '') >= pm.key) continue;
          acc.autoInvoiced = pm.key;
          makeInvoice(c, acc, pm.last, 'Month-end invoice', true);
          changed = true;
        }
      }
      return changed;
    }
    // The pay-online link for an invoice (#inv.<token>): no login needed.
    const invPayUrl = (c, inv) => { if (!inv.payToken) inv.payToken = randomId(12); return `${linkBase(c)}#inv.${inv.payToken}`; };
    // The mobile to text an invoice to: the one the office typed last, or the passenger's on its first ride.
    const invPhone = (inv) => (inv.billTo && inv.billTo.phone) || inv.textTo || ((db.trips.find((t) => (inv.lines || []).some((l) => l.tripId === t.id) && t.passengerPhone) || {}).passengerPhone) || '';
    // The invoice as a short text with the pay link, when the customer asks for it by text (Dawit 2026-12-28).
    // Their request is the consent for this one text. A number that texted STOP gets nothing.
    function textInvoice(c, acc, inv, phone, by) {
      syncInvoice(inv);
      const to = str(phone, 30).trim() || invPhone(inv);
      if (phoneKey(to).length !== 10) fail('Enter a 10-digit mobile number to text the invoice to.');
      if ((db.smsOptOut || {})[phoneKey(to)]) fail('This number texted STOP, so texts to it are off. Send the invoice by email instead.');
      const who = (inv.billTo && inv.billTo.name) || (acc && acc.name) || '';
      const refs = inv.extra ? '' : [...new Set(inv.lines.map((l) => l.ref))].join(', ');
      const first = db.trips.find((t) => inv.lines.some((l) => l.tripId === t.id));
      const payLine = inv.status === 'paid' ? 'Paid. Thank you.' : acc && acc.directDeposit ? 'Payment: direct deposit.' : cardsOn(c) ? `Pay here: ${invPayUrl(c, inv)}` : 'Not paid yet.';
      const body = [`${c.name}:`, `Invoice ${inv.number}`, who ? `For: ${who}` : '', refs ? `Ride${inv.lines.length === 1 ? '' : 's'}: ${refs}` : `For ${extraWhat(inv)}`, `Total: $${money(inv.total)}`, payLine, c.phone ? `Questions? Call ${c.phone}.` : ''].filter(Boolean).join('\n');
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: first ? first.id : null, ref: inv.number, at: now().toISOString(), recipient: to, channel: 'sms', kind: 'invoice_text', body, reply: true });
      inv.textTo = to; inv.textAt = now().toISOString();
      if (inv.billTo) inv.billTo.phone = to;
      for (const t of db.trips) if (inv.lines.some((l) => l.tripId === t.id)) log(t, 'invoice', by, `Invoice ${inv.number} texted to ${to}`);
      return true;
    }
    function sendInvoice(c, acc, inv, toEmail, reminder) {
      syncInvoice(inv);
      const to = toEmail || (inv.billTo && inv.billTo.email) || (acc && (acc.billingEmail || (db.users.find((u) => u.accountId === acc.id) || {}).email));
      if (!to) return false;
      const who = (inv.billTo && inv.billTo.name) || (acc && acc.name) || '';
      const due = inv.terms ? fmtLocal(inv.dueAt, c, true).replace(/,? \d+:\d+.*$/, '') : 'On receipt';
      const rides = inv.extra ? inv.lines.map((l) => `${l.route}: $${money(l.amount)}`) : inv.lines.map((l) => `${l.ref}: ${fmtLocal(l.date, c, true)}, ${l.passenger ? `${l.passenger}, ` : ''}${l.route}${l.po ? `, PO ${l.po}` : ''}: $${money(l.amount)}`);
      const pay = acc && acc.directDeposit ? (inv.status === 'open' ? ['', 'Payment: direct deposit.'] : []) : inv.status === 'open' && cardsOn(c) ? ['', inv.group ? PAY_WARNING : 'Pay this invoice online.', `Payment link: ${invPayUrl(c, inv)}`] : [];
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: inv.number, at: now().toISOString(), recipient: to, channel: 'email', kind: 'invoice',
        body: [`${c.name}:`, ...(reminder ? [`Reminder: this invoice is not paid yet. ${reminder}`, ''] : []), `Bill to: ${who}`, ...(inv.extra ? ['', `This invoice is for ${extraWhat(inv)} on your completed ride. It is separate from the fare you booked.`, `Ride: ${inv.lines[0].ref}, ${fmtLocal(inv.lines[0].date, c, true)}`, ...(inv.note ? [`Note: ${inv.note}`] : []), ''] : [`Rides: ${inv.lines.length}`]), `Total: $${money(inv.total)}`, inv.status === 'paid' ? 'Status: Paid' : `Due: ${due}`, '', ...rides, ...pay, '', `${c.phone ? `Questions? Call ${c.phone}.` : ''}`, `Sincerely, ${c.name} Team`].join('\n').replace(/\n{3,}/g, '\n\n') });
      inv.sentTo = to; inv.sentAt = now().toISOString();
      return true;
    }
    // Paid: the invoice and every ride on it (Dawit 2026-11-06).
    function invoicePaid(inv, method, extra) {
      Object.assign(inv, { status: 'paid', paidAt: now().toISOString(), paidMethod: method, ...(extra || {}) });
      const xt = inv.extra && db.trips.find((x) => x.id === inv.extraTripId);
      if (xt) log(xt, 'invoice', inv.paidBy || 'Office', `${upFirst(extraWhat(inv))} paid: invoice ${inv.number}, $${money(inv.total)}`);
      for (const t of db.trips.filter((x) => x.invoiceId === inv.id)) {
        t.payment = { ...t.payment, status: 'paid', method: 'invoice', paidAt: inv.paidAt };
        log(t, 'paid', inv.paidBy || 'Office', `Paid on invoice ${inv.number}${method ? ` (${method})` : ''}`);
      }
    }
    // Email to the office when a customer pays an invoice by card (Dawit
    // 2026-12-13). Not when the office itself marks the invoice paid.
    function officePaidMail(inv) {
      const c = findCompany(inv.companyId), office = officeEmail(c);
      if (!c || !office || cmsg(c).officePaid === false) return;
      const acc = db.accounts.find((x) => x.id === inv.accountId);
      const who = (inv.billTo && inv.billTo.name) || (acc && acc.name) || 'A customer';
      const first = db.trips.find((t) => (inv.extra ? t.id === inv.extraTripId : t.invoiceId === inv.id));
      const lines = [`${who} paid invoice ${inv.number}.`, '', `Amount: $${money(inv.total)}`, `Paid with: ${inv.paidBy || 'Card'}`, `Paid on: ${fmtLocal(inv.paidAt, c, true)}`, '', inv.extra ? `${upFirst(extraWhat(inv))} for ride ${inv.lines[0].ref}:` : 'Rides on this invoice:',
        ...inv.lines.map((l) => (inv.extra ? `${l.route}: $${money(l.amount)}` : `${l.ref}: ${fmtLocal(l.date, c, true)}, ${l.passenger}: $${money(l.amount)}`))];
      db.messages.unshift({ id: id('msg'), companyId: c.id, ...(first ? { tripId: first.id, ref: first.ref } : {}), at: now().toISOString(), recipient: office, channel: 'email', subject: `Paid: invoice ${inv.number}, $${money(inv.total)}, ${who}`, body: lines.join('\n'), kind: 'office_paid' });
    }
    function acctChargeDone(inv, r) {
      if (r.ok) {
        invoicePaid(inv, 'card', { charge: { ...inv.charge, status: 'paid', ref: str(r.ref, 80) } }); officePaidMail(inv);
      } else inv.charge = { ...inv.charge, status: 'failed', error: str(r.error, 200) || 'Card declined' };
    }
    def('dispatch.invoices', STAFF, false, (ctx) => db.clientInvoices.filter((i) => i.companyId === ctx.company.id).sort((x, y) => y.issuedAt.localeCompare(x.issuedAt)).map(invView));
    def('dispatch.invoice', STAFF, false, (ctx, a) => {
      const inv = db.clientInvoices.find((i) => i.id === a.id && i.companyId === ctx.company.id);
      if (!inv) fail('Invoice not found.', 404);
      const acc = db.accounts.find((x) => x.id === inv.accountId);
      return { invoice: invView(inv), account: acc ? { ...clone(acc), card: pubCard(acc.card), cardToken: undefined } : null, company: { ...pubCompany(ctx.company), address: ctx.company.address || '' } };
    });
    def('dispatch.invoiceAction', STAFF, true, (ctx, a) => {
      const inv = db.clientInvoices.find((i) => i.id === a.id && i.companyId === ctx.company.id);
      if (!inv) fail('Invoice not found.', 404);
      const acc = db.accounts.find((x) => x.id === inv.accountId);
      const trips = db.trips.filter((t) => t.invoiceId === inv.id);
      if (a.action === 'paid') {
        if (inv.status !== 'open') fail('Only open invoices can be marked paid.');
        invoicePaid(inv, ['check', 'ach', 'card', 'wire', 'zelle', 'cash'].includes(a.method) ? a.method : 'check', { paidBy: ctx.user.name });
      } else if (a.action === 'unpaid') {
        if (inv.status !== 'paid') fail('This invoice is not marked paid.');
        inv.status = 'open'; inv.paidAt = null; inv.paidBy = ''; inv.paidMethod = '';
        for (const t of trips) t.payment = { ...t.payment, status: 'unpaid', method: inv.group ? 'invoice' : 'account', paidAt: null };
      } else if (a.action === 'void') {
        if (inv.status === 'paid') fail('Mark it unpaid before voiding.');
        inv.status = 'void'; inv.voidedAt = now().toISOString();
        // A one-off invoice gives each ride back the way it was paid before.
        for (const t of trips) { const l = inv.lines.find((x) => x.tripId === t.id); t.invoiceId = null; t.payment = inv.group && l && l.before ? clone(l.before) : { status: 'unpaid', method: 'account', paidAt: null }; }
      } else if (a.action === 'chargecard') {
        if (inv.status !== 'open') fail('Only open invoices can be charged.');
        if (!acc || !acc.card) fail(`${acc ? acc.name : 'This account'} has no backup card on file.`);
        if (inv.charge && inv.charge.status === 'pending') fail('A charge for this invoice is already going through.');
        inv.charge = { id: id('chg'), status: 'pending', at: now().toISOString(), by: ctx.user.name, last4: acc.card.last4, amount: inv.total };
        if (payMode === 'demo') acctChargeDone(inv, acc.card.last4 === '0341' ? { ok: false, error: 'Card declined' } : { ok: true, ref: `demo_${randomId(5)}` });
      } else if (a.action === 'send') {
        if (inv.status === 'void') fail('This invoice is void.');
        // Resend to the same email, or to one the office types in (Dawit 2026-12-09).
        const to = str(a.to, 120).trim().toLowerCase();
        if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) fail('Enter a valid email.');
        if (!sendInvoice(ctx.company, acc, inv, to)) fail(`${(inv.billTo && inv.billTo.name) || (acc && acc.name) || 'This customer'} has no email. Add one first.`);
        // A new email the office typed becomes this invoice's email, so the automatic reminder goes there too (Dawit 2026-12-28).
        if (to && inv.billTo && inv.billTo.email !== to) { inv.billTo.emailBefore = inv.billTo.email || ''; inv.billTo.email = to; }
      } else if (a.action === 'amounts') {
        // New prices for the rides on an invoice, in one step (Dawit 2026-12-31). The rides
        // never show as unpaid in between, so the 24-hour payment rule cannot cancel them.
        // On a paid invoice the difference is kept as a refund still to make, or a balance
        // still to collect. No money moves here.
        if (inv.status === 'void') fail('This invoice is void.');
        if (inv.extra) fail('This invoice is for extra charges. Its amount cannot be changed here.');
        if (inv.charge && inv.charge.status === 'pending') fail('A charge for this invoice is going through. Try again in a minute.');
        const want = a.amounts && typeof a.amounts === 'object' ? a.amounts : {};
        const was = inv.total, changes = [];
        for (const l of inv.lines) {
          if (!l.tripId || !(l.tripId in want) || want[l.tripId] === '' || want[l.tripId] == null) continue;
          if (!/^\d{1,6}(\.\d{1,2})?$/.test(String(want[l.tripId]).trim())) fail(`Enter a valid amount for ${l.ref}, for example 124 or 124.50.`);
          const amt = round2(Number(String(want[l.tripId]).trim()));
          const t = trips.find((x) => x.id === l.tripId);
          if (!t) fail(`${l.ref} is no longer on this invoice.`);
          if (amt === round2(l.amount) && round2(t.price.total) === amt) continue;
          changes.push({ l, t, amt, from: round2(l.amount) });
        }
        if (!changes.length) fail('Type a new amount for at least one ride.');
        for (const ch of changes) {
          ch.t.priceOverride = ch.amt;
          ch.t.price = priceFor(ctx.company, ch.t, ch.t.priceCtx);
          ch.l.amount = round2(ch.t.price.total);
          log(ch.t, 'edited', ctx.user.name, `Price changed from $${money(ch.from)} to $${money(ch.l.amount)} on invoice ${inv.number}`);
        }
        inv.total = round2(inv.lines.reduce((x, l) => x + num(l.amount, 0), 0));
        if (inv.status === 'paid') {
          const paid = round2(num(inv.paidAmount, was) - num(inv.refunded, 0));
          inv.paidAmount = round2(num(inv.paidAmount, was));
          inv.refundDue = paid > inv.total ? round2(paid - inv.total) : 0;
          inv.balanceDue = inv.total > paid ? round2(inv.total - paid) : 0;
        }
        (inv.changes = inv.changes || []).push({ at: now().toISOString(), by: ctx.user.name, from: was, to: inv.total, rides: changes.map((ch) => `${ch.l.ref}: $${money(ch.from)} to $${money(ch.l.amount)}`) });
      } else if (a.action === 'refunded') {
        // The office made the refund at the card company and records it here.
        if (!(num(inv.refundDue, 0) > 0)) fail('No refund is open on this invoice.');
        const amt = round2(num(a.amount, inv.refundDue));
        if (!(amt > 0) || amt > inv.refundDue + 0.005) fail(`Enter an amount up to $${money(inv.refundDue)}.`);
        inv.refunded = round2(num(inv.refunded, 0) + amt); inv.refundDue = round2(inv.refundDue - amt);
        inv.refundedAt = now().toISOString(); inv.refundNote = str(a.note, 120);
        for (const t of trips) log(t, 'invoice', ctx.user.name, `Refund of $${money(amt)} recorded on invoice ${inv.number}${inv.refundNote ? ` (${inv.refundNote})` : ''}`);
        const office = officeEmail(ctx.company);
        const who = (inv.billTo && inv.billTo.name) || (acc && acc.name) || 'the customer';
        const lines = [`Refund receipt`, '', `${ctx.company.name} refunded $${money(amt)} to ${who}.`, '', `Invoice: ${inv.number}`, `Customer paid: $${money(inv.paidAmount)}${inv.paidBy ? ` (${inv.paidBy})` : ''}`, `Refunded in total: $${money(inv.refunded)}`, `Invoice total now: $${money(inv.total)}`, inv.refundNote ? `Note: ${inv.refundNote}` : '', '', 'Rides on this invoice:', ...inv.lines.map((l) => `${l.ref}: ${fmtLocal(l.date, ctx.company, true)}, ${l.passenger || ''}: $${money(l.amount)}`), '', `Recorded by ${ctx.user.name} on ${fmtLocal(now().toISOString(), ctx.company, true)}.`].filter((x) => x !== '' || true);
        const put = (to) => db.messages.unshift({ id: id('msg'), companyId: ctx.company.id, tripId: trips[0] ? trips[0].id : null, ref: inv.number, at: now().toISOString(), recipient: to, channel: 'email', subject: `Refund receipt: $${money(amt)}, invoice ${inv.number}, ${who}`, body: lines.join('\n'), kind: 'refund_receipt' });
        if (office) put(office);
        const cust = a.toCustomer ? (inv.sentTo || (inv.billTo && inv.billTo.email) || '') : '';
        if (cust && cust !== office) put(cust);
      } else if (a.action === 'text') {
        if (inv.status === 'void') fail('This invoice is void.');
        textInvoice(ctx.company, acc, inv, a.phone, ctx.user.name);
      } else fail('Unknown action.');
      return invView(inv);
    });

    // One invoice for several reservations (any customer, upcoming rides too).
    // The customer pays it online from the emailed link, or the office marks it paid.
    const invoiceable = (t) => !t.officeDeleted && t.status !== 'cancelled' && !t.invoiceId && t.payment.status !== 'paid' && !(t.payment.charges || []).some((x) => x.status === 'pending');
    def('dispatch.groupInvoice', STAFF, true, (ctx, a) => {
      const c = ctx.company;
      const ids = Array.isArray(a.ids) ? a.ids.map(String).slice(0, 200) : [];
      const trips = ids.map((tid) => db.trips.find((t) => t.id === tid && t.companyId === c.id)).filter(Boolean).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt));
      if (!trips.length) fail('Pick the reservations to put on the invoice.');
      const bad = trips.filter((t) => !invoiceable(t));
      if (bad.length) fail(`${bad.map((t) => t.ref).join(', ')} can't go on an invoice: ${bad.length === 1 ? 'it is' : 'they are'} cancelled, already paid or already on an invoice.`);
      const name = str(a.name, 80).trim(), email = str(a.email, 120).trim().toLowerCase();
      if (!name) fail('Enter who the invoice is for.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid email for the invoice.');
      const terms = [0, 15, 30, 45].includes(Number(a.terms)) ? Number(a.terms) : 0;
      const accIds = [...new Set(trips.map((t) => t.accountId || ''))];
      c.nextInvoice = (c.nextInvoice || 0) + 1;
      const issued = now();
      const lines = trips.map((t) => ({ tripId: t.id, ref: t.ref, date: t.pickupAt, passenger: t.passengerName, route: t.dropoff ? `${t.pickup} to ${t.dropoff}` : `${t.pickup} (${t.hours} h)`, vehicle: t.vehicleType, po: t.poNumber || '', costCenter: t.costCenter || '', amount: t.price.total, before: clone(t.payment) }));
      const inv = {
        id: id('cinv'), companyId: c.id, accountId: accIds.length === 1 && accIds[0] ? accIds[0] : null, group: true, billTo: { name, email }, payToken: randomId(12),
        number: `${c.refPrefix}-INV-${String(c.nextInvoice).padStart(4, '0')}`, from: lines[0].date, through: lines[lines.length - 1].date.slice(0, 10), lines,
        total: round2(lines.reduce((s2, l) => s2 + l.amount, 0)), terms, issuedAt: issued.toISOString(), dueAt: new Date(issued.getTime() + terms * 86400e3).toISOString(),
        status: 'open', paidAt: null, sentTo: '', sentAt: null, by: ctx.user.name,
      };
      db.clientInvoices.push(inv);
      for (const t of trips) { t.invoiceId = inv.id; t.payment = { ...t.payment, status: 'unpaid', method: 'invoice', paidAt: null }; log(t, 'invoice', ctx.user.name, `On invoice ${inv.number}`); }
      if (a.send !== false) sendInvoice(c, null, inv);
      return invView(inv);
    });
    // What an extra invoice is for, in words: extra charges, gratuity, or both.
    const extraWhat = (inv) => { const tip = (l) => /\b(gratuity|tip)\b/i.test(l.route), n = inv.lines.filter(tip).length; return !n ? 'extra charges' : n === inv.lines.length ? 'gratuity' : 'extra charges and gratuity'; };
    const upFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    // Extra charges and gratuity after a finished ride (Dawit 2026-12-23): a separate invoice for
    // the extras only. The ride's own price, payment and saved card are not touched.
    def('dispatch.extraInvoice', STAFF, true, (ctx, a) => {
      const c = ctx.company, t = ownTrip(ctx, a.id);
      if (t.status !== 'completed') fail('You can invoice extra charges and gratuity after the ride is completed.');
      if (t.farmIn || t.affIn) fail('This ride belongs to a partner company. Settle extra charges with them.');
      const items = (Array.isArray(a.items) ? a.items : []).slice(0, 10).map((x) => ({ what: str(x && x.what, 120).trim(), raw: String((x && x.amount) == null ? '' : x.amount).trim() })).filter((x) => x.what || x.raw);
      if (!items.length) fail('Add at least one charge.');
      for (const x of items) {
        if (!x.what) fail('Write what each charge is for.');
        x.amount = round2(num(x.raw, NaN));
        if (!(x.amount > 0 && x.amount <= 5000)) fail(`${x.what}: enter an amount between $0.01 and $5,000.`);
      }
      const name = str(a.name, 80).trim(), email = str(a.email, 120).trim().toLowerCase();
      if (!name) fail('Enter who the invoice is for.');
      if (!emailOk(email)) fail('Enter a valid email for the invoice.');
      c.nextInvoice = (c.nextInvoice || 0) + 1;
      const issued = now().toISOString();
      const inv = {
        id: id('cinv'), companyId: c.id, accountId: t.accountId || null, extra: true, extraTripId: t.id, billTo: { name, email }, payToken: randomId(12),
        number: `${c.refPrefix}-INV-${String(c.nextInvoice).padStart(4, '0')}`, from: t.pickupAt, through: t.pickupAt.slice(0, 10),
        lines: items.map((x) => ({ tripId: t.id, ref: t.ref, date: t.pickupAt, passenger: t.passengerName, route: x.what, vehicle: t.vehicleType, po: t.poNumber || '', costCenter: t.costCenter || '', amount: x.amount })),
        total: round2(items.reduce((s2, x) => s2 + x.amount, 0)), terms: 0, note: str(a.note, 300).trim(), issuedAt: issued, dueAt: issued,
        status: 'open', paidAt: null, sentTo: '', sentAt: null, by: ctx.user.name,
      };
      db.clientInvoices.push(inv);
      const acc = inv.accountId && db.accounts.find((x) => x.id === inv.accountId);
      sendInvoice(c, acc || null, inv);
      log(t, 'invoice', ctx.user.name, `${upFirst(extraWhat(inv))} $${money(inv.total)} on invoice ${inv.number}, sent to ${email}`);
      return invView(inv);
    });
    // The customer's pay page for an invoice.
    const invByPayToken = (tok) => { const inv = str(tok, 40) && db.clientInvoices.find((x) => x.payToken === str(tok, 40)); if (!inv || inv.status === 'void') fail('This invoice link is not valid.', 404); return inv; };
    const invPayPage = (inv) => {
      syncInvoice(inv);
      const c = findCompany(inv.companyId), acc = inv.accountId && db.accounts.find((x) => x.id === inv.accountId);
      return { company: pubCompany(c), invoice: { extra: !!inv.extra, what: inv.extra ? extraWhat(inv) : '', note: inv.note || '', number: inv.number, status: inv.status, total: inv.total, issuedAt: inv.issuedAt, dueAt: inv.dueAt, terms: inv.terms, paidAt: inv.paidAt, billTo: (inv.billTo && inv.billTo.name) || (acc && acc.name) || '',
        lines: inv.lines.map((l) => ({ ref: l.ref, date: fmtLocal(l.date, c, true), passenger: l.passenger, route: l.route, vehicle: l.vehicle, amount: l.amount })) }, canPay: inv.status === 'open' && cardsOn(c) };
    };
    def('public.invoicePay', 'public', false, (ctx, a) => invPayPage(invByPayToken(a.token)));
    def('public.payInvoice', 'public', true, (ctx, a) => {
      const inv = invByPayToken(a.token), c = findCompany(inv.companyId);
      if (inv.status !== 'open') fail('This invoice is already paid.');
      if (payMode !== 'demo') fail(payMode !== 'off' ? 'You pay on a secure payment page. Reload and try again.' : "Card payments aren't set up yet.");
      if (!cardsOn(c)) fail("Card payments aren't set up yet.");
      const k = demoCard(a.card || a, (inv.billTo && inv.billTo.name) || '');
      if (k.last4 === '0341') fail('The card was declined. Try another card.');
      invoicePaid(inv, 'card', { paidBy: `${k.brand} ending ${k.last4}` }); officePaidMail(inv);
      return invPayPage(inv);
    });

    def('dispatch.customers', STAFF, false, (ctx) => { const lapsedSet = lapsedIds(ctx.company); return db.users.filter((u) => u.companyId === ctx.company.id && u.role === 'customer').map((u) => {
      const trips = db.trips.filter((t) => t.customerId === u.id);
      const done = trips.filter((t) => t.status === 'completed');
      const acc = u.accountId && db.accounts.find((x) => x.id === u.accountId);
      const lastTrip = trips.filter((t) => t.status !== 'cancelled').map((t) => t.pickupAt).sort().pop() || null;
      return { ...pubUser(u), hasLogin: !!u.passHash, discountPct: u.discountPct || 0, accountId: u.accountId || '', account: acc ? acc.name : '', notes: u.notes || '', trips: trips.length, spend: round2(done.reduce((s, t) => s + t.price.total, 0)), lastTrip,
        tags: u.tags || [], birthday: u.birthday || '', followUpOn: u.followUpOn || '', followUpNote: u.followUpNote || '', crmNotes: (u.crmNotes || []).length, noMarketing: !!u.noMarketing,
        lapsed: lapsedSet.has(u.id), agent: !!u.agent, fields: { ...(u.fields || {}) },
        rewardRides: (u.rewards && u.rewards.rides) || 0, referredBy: u.referredBy ? ((findUser(u.referredBy.userId) || {}).name || '') : '', referrals: db.users.filter((x) => x.referredBy && x.referredBy.userId === u.id).length };
    }); });
    // ---- Customer CRM (Dawit 2026-12-02) -------------------------------------
    // Tags, a follow-up date, a notes log and one timeline of trips, notes and
    // messages for each customer. Group emails go through Marketing.
    def('dispatch.customerHistory', STAFF, false, (ctx, a) => {
      const u = db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.role === 'customer');
      if (!u) fail('Customer not found.', 404);
      const trips = db.trips.filter((t) => t.customerId === u.id && t.companyId === ctx.company.id && !t.officeDeleted)
        .sort((x, y) => y.pickupAt.localeCompare(x.pickupAt)).slice(0, 60)
        .map((t) => ({ id: t.id, ref: t.ref, at: t.pickupAt, pickup: t.pickup, dropoff: t.service === 'hourly' ? `${t.hours} h as directed` : t.dropoff, status: t.status, total: t.price ? t.price.total : 0, vehicle: t.vehicleType }));
      const keys = new Set([String(u.email || '').toLowerCase(), String(u.phone || '').replace(/\D/g, '').slice(-10)].filter((x) => x && x.length > 5));
      const msgs = db.messages.filter((m) => m.companyId === ctx.company.id && (keys.has(String(m.recipient || '').toLowerCase()) || keys.has(String(m.recipient || '').replace(/\D/g, '').slice(-10))))
        .slice(0, 40).map((m) => ({ at: m.at, channel: m.channel, kind: m.kind || '', ref: m.ref || '', subject: m.subject || '', text: String(m.body || '').split('\n').find((l) => l.trim()) || '' }));
      return { notes: clone(u.crmNotes || []), trips, messages: msgs };
    });
    // The office adds or takes away ride credit (a goodwill gesture, a correction).
    def('dispatch.adjustCredit', ['admin'], true, (ctx, a) => {
      const u = db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.role === 'customer');
      if (!u) fail('Customer not found.', 404);
      const amount = round2(num(a.amount, NaN));
      if (!(Math.abs(amount) > 0 && Math.abs(amount) <= 1000)) fail('Enter an amount between $1 and $1,000. Use a minus sign to take credit away.');
      if (creditOf(u) + amount < -0.004) fail(`This customer has only $${money(creditOf(u))} credit.`);
      addCredit(u, amount, { kind: 'office', note: str(a.note, 100) || (amount > 0 ? 'Added by the office' : 'Taken away by the office') });
      return { credit: creditOf(u), log: u.credit.log.slice(0, 20).map(clone) };
    });
    def('dispatch.customerNote', STAFF, true, (ctx, a) => {
      const u = db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.role === 'customer');
      if (!u) fail('Customer not found.', 404);
      u.crmNotes = u.crmNotes || [];
      if (a.remove) { u.crmNotes = u.crmNotes.filter((n) => n.id !== a.noteId); return clone(u.crmNotes); }
      const text = str(a.text, 1000);
      if (text.length < 2) fail('Write the note first.');
      const kind = ['note', 'call', 'email', 'text', 'meeting'].includes(a.kind) ? a.kind : 'note';
      u.crmNotes.unshift({ id: id('cn'), at: now().toISOString(), by: ctx.user.name, kind, text });
      if (u.crmNotes.length > 200) u.crmNotes.length = 200;
      return clone(u.crmNotes);
    });
    def('dispatch.followUpDone', STAFF, true, (ctx, a) => {
      const u = db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.role === 'customer');
      if (!u) fail('Customer not found.', 404);
      if (u.followUpOn) {
        u.crmNotes = u.crmNotes || [];
        u.crmNotes.unshift({ id: id('cn'), at: now().toISOString(), by: ctx.user.name, kind: 'note', text: `Follow-up done${u.followUpNote ? ': ' + u.followUpNote : ''}.` });
      }
      delete u.followUpOn; delete u.followUpNote;
      return { ok: true };
    });
    // The office deletes a customer's account: their login, saved card and
    // sessions go. Their trips stay (name and all) in the company's records and
    // reports; upcoming rides stay booked.
    def('dispatch.deleteCustomer', STAFF, true, (ctx, a) => {
      const u = db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.role === 'customer');
      if (!u) fail('Customer not found.', 404);
      for (const t of db.trips) if (t.customerId === u.id) t.customerId = null;
      for (const q of db.quotes || []) if (q.customerId === u.id) q.customerId = null;
      for (const [tok, x] of Object.entries(db.sessions)) if (x.userId === u.id) delete db.sessions[tok];
      db.pushSubs = (db.pushSubs || []).filter((x) => x.userId !== u.id);
      db.users = db.users.filter((x) => x.id !== u.id);
      return { deleted: true, name: u.name };
    });
    def('dispatch.saveCustomer', STAFF, true, (ctx, a) => {
      const u = db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.role === 'customer');
      if (!u) fail('Customer not found.', 404);
      const d = num(a.discountPct, 0);
      if (!(d >= 0 && d <= 50)) fail('Account discount must be between 0 and 50%.');
      u.discountPct = round2(d); u.notes = str(a.notes, 300);
      if ('tags' in a) u.tags = cleanTags(a.tags);
      if (a.fields && typeof a.fields === 'object') u.fields = cleanFieldValues(ctx.company, a.fields);
      if ('birthday' in a) { const b = str(a.birthday, 10); const m = b.match(/^(?:\d{4}-)?(\d{2})-(\d{2})$/); if (b && !m) fail('Choose the birthday.'); if (m) u.birthday = `${m[1]}-${m[2]}`; else delete u.birthday; }
      if ('followUpOn' in a) {
        const f = str(a.followUpOn, 10);
        if (f && !dateOk(f)) fail('Choose a follow-up date.');
        if (f) { u.followUpOn = f; u.followUpNote = str(a.followUpNote, 200); } else { delete u.followUpOn; delete u.followUpNote; }
      }
      if ('accountId' in a) { if (a.accountId) { ownAccount(ctx, a.accountId); u.accountId = a.accountId; } else delete u.accountId; }
      if (str(a.phone)) u.phone = str(a.phone, 30);
      return pubUser(u);
    });

    // ---- Custom fields and saved lists (CRM step 6) --------------------------
    // The office adds its own customer fields (e.g. "Hotel", "Assistant's
    // name", "Wedding date") and saves a filtered customer list to reuse,
    // for example in Marketing.
    const FIELD_TYPES = { text: 'Text', number: 'Number', date: 'Date', choice: 'Choice' };
    function cleanFieldValues(c, vals) {
      const out = {};
      for (const f of c.customFields || []) {
        const v = str(vals[f.id], 200);
        if (!v) continue;
        if (f.type === 'number' && !isFinite(Number(v))) fail(`${f.label}: enter a number.`);
        if (f.type === 'date' && !dateOk(v)) fail(`${f.label}: choose a date.`);
        if (f.type === 'choice' && !(f.options || []).includes(v)) fail(`${f.label}: choose one of the options.`);
        out[f.id] = f.type === 'number' ? String(Number(v)) : v;
      }
      return out;
    }
    // Does a customer match a saved list? Same rules as the Customers page filters.
    function listMatcher(c, l) {
      const lapsedSet = l.show === 'lapsed' ? lapsedIds(c) : null;
      const today = todayIn(c), q = String(l.q || '').toLowerCase();
      const f = l.fieldId && (c.customFields || []).find((x) => x.id === l.fieldId);
      return (u) => {
        if (l.show === 'due' && !(u.followUpOn && u.followUpOn <= today)) return false;
        if (l.show === 'lapsed' && !lapsedSet.has(u.id)) return false;
        if (/^tag:/.test(l.show || '') && !(u.tags || []).includes(l.show.slice(4))) return false;
        if (q) { const acc = u.accountId && db.accounts.find((x) => x.id === u.accountId); if (![u.name, u.email, u.phone, acc ? acc.name : '', (u.tags || []).join(' ')].join(' ').toLowerCase().includes(q)) return false; }
        if (f) { const v = String((u.fields || {})[f.id] || '').toLowerCase(), want = String(l.fieldValue || '').toLowerCase(); if (want ? (f.type === 'choice' ? v !== want : !v.includes(want)) : !v) return false; }
        return true;
      };
    }
    def('dispatch.customFields', STAFF, false, (ctx) => ({ fields: clone(ctx.company.customFields || []), lists: clone(ctx.company.savedLists || []), types: FIELD_TYPES }));
    def('dispatch.saveCustomFields', ['admin'], true, (ctx, a) => {
      const list = Array.isArray(a.fields) ? a.fields.slice(0, 13) : [];
      if (list.length > 12) fail('Up to 12 custom fields.');
      const old = ctx.company.customFields || [], seen = new Set();
      ctx.company.customFields = list.map((f) => {
        const label = str(f && f.label, 40);
        if (!label) fail('Give each field a name.');
        if (seen.has(label.toLowerCase())) fail(`"${label}" is used twice.`);
        seen.add(label.toLowerCase());
        const type = FIELD_TYPES[f.type] ? f.type : 'text';
        const options = type === 'choice' ? [...new Set((Array.isArray(f.options) ? f.options : String(f.options || '').split(',')).map((o) => str(o, 40)).filter(Boolean))].slice(0, 20) : [];
        if (type === 'choice' && options.length < 2) fail(`${label}: enter at least 2 choices, separated by commas.`);
        const keep = f.id && old.find((x) => x.id === f.id);
        return { id: keep ? keep.id : id('cf'), label, type, options };
      });
      return { fields: clone(ctx.company.customFields) };
    });
    def('dispatch.saveList', STAFF, true, (ctx, a) => {
      const c = ctx.company, name = str(a.name, 40);
      if (name.length < 2) fail('Name the list.');
      c.savedLists = c.savedLists || [];
      if (c.savedLists.length >= 30 && !a.id) fail('Up to 30 saved lists. Delete one first.');
      const show = ['', 'due', 'lapsed'].includes(a.show || '') || /^tag:.{1,24}$/.test(a.show || '') ? str(a.show, 28) : '';
      const fieldId = a.fieldId && (c.customFields || []).some((f) => f.id === a.fieldId) ? a.fieldId : '';
      const l = { id: id('sl'), name, show, q: str(a.q, 60), fieldId, fieldValue: fieldId ? str(a.fieldValue, 60) : '', by: ctx.user.name, at: now().toISOString() };
      if (!l.show && !l.q && !l.fieldId) fail('Choose a filter first, then save it as a list.');
      if (c.savedLists.some((x) => x.name.toLowerCase() === name.toLowerCase())) fail('A list with that name already exists.');
      c.savedLists.push(l);
      return clone(l);
    });
    def('dispatch.deleteList', STAFF, true, (ctx, a) => {
      const c = ctx.company, l = (c.savedLists || []).find((x) => x.id === a.id);
      if (!l) fail('List not found.', 404);
      c.savedLists = c.savedLists.filter((x) => x !== l);
      return { ok: true };
    });

    // Drivers
    const driverFull = (u) => ({
      ...pubUser(u), licenseNumber: u.licenseNumber || '', licenseExp: u.licenseExp || '', permitExp: u.permitExp || '', hireDate: u.hireDate || '',
      payType: u.payType || 'percent', payRate: u.payRate == null ? 35 : u.payRate, notes: u.notes || '',
    });
    def('dispatch.drivers', STAFF, false, (ctx) => db.users.filter((u) => u.companyId === ctx.company.id && u.role === 'driver').map((u) => {
      const s = driverStats(u, 30);
      return { ...driverFull(u), completed30: s.completed30, rating: s.rating, acceptance: s.acceptance, onTime: s.onTime };
    }));
    // Delete a driver who never drove a trip. One with trips stays, so past rides keep their driver: turn their login off instead.
    def('dispatch.deleteDriver', STAFF, true, (ctx, a) => {
      const u = ownDriver(ctx, a.id);
      const n = db.trips.filter((t) => t.driverId === u.id).length;
      if (n) fail(`${u.name} has ${n} trip${n === 1 ? '' : 's'} on record, so the driver cannot be deleted. Open the driver and turn off "Login enabled" instead. They stay in past trips and cannot sign in or get new trips.`);
      for (const [tok, x] of Object.entries(db.sessions)) if (x.userId === u.id) delete db.sessions[tok];
      db.pushSubs = (db.pushSubs || []).filter((x) => x.userId !== u.id);
      db.users = db.users.filter((x) => x.id !== u.id);
      return { deleted: true, name: u.name };
    });
    def('dispatch.driver', STAFF, false, (ctx, a) => {
      const u = ownDriver(ctx, a.id);
      return {
        driver: driverFull(u), stats: driverStats(u, 30),
        recent: db.trips.filter((t) => t.driverId === u.id).sort((x, y) => y.pickupAt.localeCompare(x.pickupAt)).slice(0, 8).map(tripView),
      };
    });
    def('dispatch.saveDriver', STAFF, true, async (ctx, a) => saveStaffUser(ctx, a, 'driver'));
    def('dispatch.setDriverPhoto', STAFF, true, (ctx, a) => { const u = ownDriver(ctx, a.id); u.photo = cleanPhoto(a.photo); return driverFull(u); });
    def('dispatch.payroll', STAFF, false, (ctx, a) => {
      if (!dateOk(a.from) || !dateOk(a.to)) fail('Choose a pay period.');
      const drivers = db.users.filter((u) => u.companyId === ctx.company.id && u.role === 'driver');
      return drivers.map((u) => {
        const trips = db.trips.filter((t) => t.driverId === u.id && t.status === 'completed' && (() => { const d = localParts(t.pickupAt, ctx.company.timezone).date; return d >= a.from && d <= a.to; })());
        const paid = db.payouts.find((p) => p.driverId === u.id && p.from === a.from && p.to === a.to);
        return { driverId: u.id, name: u.name, payType: u.payType || 'percent', payRate: u.payRate == null ? 35 : u.payRate, ...driverPay(u, trips), paidAt: paid ? paid.paidAt : null, paidAmount: paid ? paid.amount : null };
      });
    });
    // One driver's pay month by month for a year (for 1099s and yearly totals).
    def('dispatch.payrollMonths', STAFF, false, (ctx, a) => {
      const u = ownDriver(ctx, a.driverId);
      const year = Math.round(num(a.year, NaN));
      if (!(year >= 2000 && year <= 2100)) fail('Choose a year.');
      const tz = ctx.company.timezone;
      const mine = db.trips.filter((t) => t.driverId === u.id && t.status === 'completed' && localParts(t.pickupAt, tz).date.slice(0, 4) === String(year));
      const months = [];
      for (let m = 1; m <= 12; m++) {
        const key = `${year}-${String(m).padStart(2, '0')}`;
        months.push({ month: key, ...driverPay(u, mine.filter((t) => localParts(t.pickupAt, tz).date.slice(0, 7) === key)) });
      }
      return { driverId: u.id, name: u.name, payType: u.payType || 'percent', payRate: u.payRate == null ? 35 : u.payRate, year, months, total: driverPay(u, mine) };
    });
    def('dispatch.markPayout', STAFF, true, (ctx, a) => {
      const u = ownDriver(ctx, a.driverId);
      if (!dateOk(a.from) || !dateOk(a.to)) fail('Choose a pay period.');
      const i = db.payouts.findIndex((p) => p.driverId === u.id && p.from === a.from && p.to === a.to);
      if (a.undo) { if (i >= 0) db.payouts.splice(i, 1); return true; }
      if (i >= 0) fail('This period is already marked paid.');
      const p = { id: id('pay'), companyId: ctx.company.id, driverId: u.id, from: a.from, to: a.to, amount: round2(num(a.amount, 0)), paidAt: now().toISOString(), by: ctx.user.name };
      db.payouts.push(p); return clone(p);
    });

    // Fleet
    function vehicleStats(v) {
      const m = now().toISOString().slice(0, 7);
      const trips = db.trips.filter((t) => t.vehicleId === v.id && t.status === 'completed' && t.pickupAt.slice(0, 7) === m);
      const costs = db.maintenance.filter((x) => x.vehicleId === v.id && x.date.slice(0, 7) === m);
      return { tripsMonth: trips.length, revenueMonth: round2(trips.reduce((s, t) => s + t.price.total, 0)), costMonth: round2(costs.reduce((s, x) => s + x.cost, 0)), serviceDueIn: v.serviceEvery ? v.serviceEvery - ((v.odometer || 0) - (v.lastServiceOdometer || 0)) : null };
    }
    // Reports: completed trips by pickup date (company time zone) between from and to, inclusive.
    // Where a booking or lead came from: the ad click, the website that sent
    // them, or the widget on the company's own site. Kept small on the record.
    function cleanSrc(x) {
      if (!x || typeof x !== 'object') return null;
      const w = (v, n) => str(v, n).replace(/[^\w .:/@+-]/g, '');
      const s = { utm: w(x.utm, 60).toLowerCase(), medium: w(x.medium, 60).toLowerCase(), campaign: w(x.campaign, 100), ref: w(x.ref, 120).toLowerCase().replace(/^www\./, ''), site: w(x.site, 120).toLowerCase().replace(/^www\./, ''), page: w(x.page, 120) };
      for (const k of Object.keys(s)) if (!s[k]) delete s[k];
      if (x.gclid) s.gclid = true;
      if (x.fbclid) s.fbclid = true;
      if (x.widget) s.widget = true;
      return s;
    }
    const SEARCH_RE = /(^|\.)(google|bing|yahoo|duckduckgo|ecosia|baidu|yandex|search\.brave)\./;
    const SOCIAL_RE = /(^|\.)(facebook|instagram|fb|messenger)\.|^(l|lm|m)\.facebook\./;
    const PAID_RE = /^(cpc|ppc|paid|paidsearch|sem|ads?)$/;
    const capWord = (w) => w.charAt(0).toUpperCase() + w.slice(1);
    // The company's own website: the booking address without its first word
    // (reserve.carinaride.com belongs to carinaride.com), and any address under it.
    function ownSite(c, host) {
      const d = String((c && c.domain) || '').toLowerCase().replace(/^www\./, ''), p = d.split('.');
      const root = p.length > 2 ? p.slice(1).join('.') : d, h = String(host || '').toLowerCase().replace(/^www\./, '');
      return !!root && root.includes('.') && !!h && h !== d && (h === root || h.endsWith('.' + root));
    }
    const chatBooked = (x) => !!(x.webChat || (x.byAgent && (x.history || []).some((h) => h.by === 'Website chat')));
    // Came through the company's own website: a Book button, the widget or the website chat.
    function fromSite(x) {
      if (chatBooked(x)) return true;
      if (x.farmIn || !x.src || x.source === 'phone') return false;
      const c = coOf(x), s = x.src;
      return !!(s.widget || ownSite(c, s.site) || ownSite(c, s.ref));
    }
    // How a website visitor found the website.
    function foundBy(x) {
      const s = x.src || {}, r = ownSite(coOf(x), s.ref) ? '' : s.ref || '';
      if (chatBooked(x)) return 'Website chat';
      if (s.gclid || (/^(google|adwords)$/.test(s.utm || '') && PAID_RE.test(s.medium || ''))) return 'Google Ads';
      if (s.fbclid || /^(facebook|instagram|fb|ig|meta)$/.test(s.utm || '') || (r && SOCIAL_RE.test(r))) return 'Facebook and Instagram';
      // The QR code on the cars and window stickers: reserve...?utm_source=qr (Dawit 2026-12-29).
      if (/^(qr|car-?qr|car-?sticker|sticker)$/.test(s.utm || '')) return 'QR code on the car';
      if (s.utm) return capWord(s.utm);
      if (r && SEARCH_RE.test(r)) return 'Google and other search';
      if (r) return r;
      return s.page ? 'Came straight to the website' : 'Not recorded';
    }
    function siteBookings(c, from, to) {
      const tz = c.timezone, inR = (iso) => { const d = localParts(iso, tz).date; return d >= from && d <= to; };
      const all = db.trips.filter((t) => t.companyId === c.id && !t.officeDeleted && t.status !== 'cancelled' && inR(t.createdAt) && fromSite(t));
      const main = all.filter((t) => !(t.returnOf || t.groupOf || t.landingOf || (t.series && t.series.n > 1)));
      const count = (f) => { const m = {}; for (const t of main) { const k = f(t); m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([label, n]) => ({ label, n })); };
      const pageOf = (t) => chatBooked(t) ? 'Website chat' : t.src.site || t.src.page ? (t.src.site || '') + (t.src.page || '') : t.src.ref || 'Not recorded';
      return { bookings: main.length, revenue: round2(all.reduce((s, t) => s + t.price.total, 0)), found: count(foundBy), pages: count(pageOf).slice(0, 10),
        rows: main.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 200).map((t) => ({ id: t.id, ref: t.ref, booked: localParts(t.createdAt, tz).date, passenger: t.passengerName || '', page: pageOf(t), found: foundBy(t), total: t.price.total })) };
    }
    // One plain name per source, used on the Leads board and in Reports.
    function channelOf(x) {
      if (!x) return 'Online (not tracked)';
      if (x.farmIn || x.source === 'partner' || x.source === 'affiliate') return 'Partner companies';
      if (x.agent) return 'Travel agents';
      if (chatBooked(x)) return 'Your website';
      if (x.source === 'import') return 'Imported';
      if (x.source === 'highlevel') return 'HighLevel';
      if (x.source === 'phone' || x.source === 'Added by the office' || x.source === 'Quote by the office') return 'Phone and office';
      const s = x.src;
      if (!s) return 'Online (not tracked)';
      if (s.gclid || (/^(google|adwords)$/.test(s.utm || '') && PAID_RE.test(s.medium || ''))) return 'Google Ads';
      if (s.fbclid || /^(facebook|instagram|fb|ig|meta)$/.test(s.utm || '')) return 'Facebook and Instagram';
      if (/^(qr|car-?qr|car-?sticker|sticker)$/.test(s.utm || '')) return 'QR code on the car';
      if (s.utm) return capWord(s.utm);
      if (fromSite(x)) return 'Your website';
      if (s.ref && SEARCH_RE.test(s.ref)) return 'Google and other search';
      if (s.ref && SOCIAL_RE.test(s.ref)) return 'Facebook and Instagram';
      if (s.widget) return 'Your website';
      if (s.ref) return 'Other websites';
      return 'Booking link';
    }
    function leadSources(c, from, to) {
      const tz = c.timezone, day = (iso) => localParts(iso, tz).date, inR = (iso) => { const d = day(iso); return d >= from && d <= to; };
      const m = new Map(), row = (k) => { if (!m.has(k)) m.set(k, { channel: k, leads: 0, leadsBooked: 0, quotes: 0, quotesBooked: 0, bookings: 0, newCustomers: 0, revenue: 0, sites: {} }); return m.get(k); };
      const quotes = db.quotes.filter((q) => q.companyId === c.id);
      const qById = new Map(quotes.map((q) => [q.id, q]));
      for (const o of db.opps || []) {
        if (o.companyId !== c.id || o.hidden || !inR(o.createdAt)) continue;
        const r = row(channelOf(o.quoteId ? qById.get(o.quoteId) || o : o)); r.leads++; if (o.stage === 'booked') r.leadsBooked++;
      }
      let qSent = 0, qWon = 0;
      for (const q of quotes) {
        if (!inR(q.createdAt)) continue;
        const r = row(channelOf(q)); r.quotes++;
        if (q.status !== 'new') qSent++;
        if (q.status === 'accepted') { r.quotesBooked++; qWon++; }
      }
      const mine = db.trips.filter((t) => t.companyId === c.id && !t.officeDeleted);
      const firstOf = new Map();
      for (const t of mine) { const k = t.customerId || phoneKey(t.passengerPhone || ''); if (!k) continue; const f = firstOf.get(k); if (!f || t.createdAt < f.createdAt) firstOf.set(k, t); }
      for (const t of mine) {
        if (t.status === 'cancelled' || !inR(t.createdAt)) continue;
        const r = row(channelOf(t));
        r.revenue = round2(r.revenue + t.price.total);
        if (t.returnOf || t.groupOf || t.landingOf || (t.series && t.series.n > 1)) continue;
        r.bookings++;
        const k = t.customerId || phoneKey(t.passengerPhone || '');
        if (k && firstOf.get(k) === t) r.newCustomers++;
        if (t.src && (t.src.site || t.src.ref)) { const h = t.src.site || t.src.ref; r.sites[h] = (r.sites[h] || 0) + 1; }
      }
      const rows = [...m.values()].map((r) => ({ ...r, sites: Object.entries(r.sites).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([host, n]) => ({ host, n })), rate: r.leads ? Math.round(r.leadsBooked / r.leads * 100) : null }))
        .sort((x, y) => y.revenue - x.revenue || y.bookings - x.bookings || y.leads - x.leads);
      return { rows, quotesSent: qSent, quotesBooked: qWon, quoteRate: qSent ? Math.round(qWon / qSent * 100) : null };
    }
    def('dispatch.reports', STAFF, false, (ctx, a) => {
      const c = ctx.company, tz = c.timezone;
      const from = dateOk(a.from) ? a.from : localParts(now().toISOString(), tz).date.slice(0, 8) + '01';
      const to = dateOk(a.to) ? a.to : localParts(now().toISOString(), tz).date;
      if (to < from) fail('The end date must be on or after the start date.');
      const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400e3) + 1;
      if (days > 400) fail('Choose a range of up to 13 months.');
      const group = ['day', 'week', 'month'].includes(a.group) ? a.group : days <= 31 ? 'day' : days <= 120 ? 'week' : 'month';
      const dayOf = (t) => localParts(t.pickupAt, tz).date;
      const inRange = db.trips.filter((t) => t.companyId === c.id && (() => { const d = dayOf(t); return d >= from && d <= to; })());
      const done = inRange.filter((t) => t.status === 'completed');
      const cancelled = inRange.filter((t) => t.status === 'cancelled');
      const sum = (arr, f) => round2(arr.reduce((x, t) => x + f(t), 0));
      // Money we keep: trips sent to partners only earn the margin.
      const kept = (t) => t.farmout ? t.price.total - (t.farmout.rate || 0) : t.price.total;
      // Buckets
      const keyOf = (d) => {
        if (group === 'month') return d.slice(0, 7);
        if (group === 'week') { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); }
        return d;
      };
      const buckets = [];
      for (let i = 0; i < days; i++) { const d = new Date(Date.parse(from + 'T12:00:00Z') + i * 86400e3).toISOString().slice(0, 10); const k = keyOf(d); if (!buckets.length || buckets[buckets.length - 1].key !== k) buckets.push({ key: k, trips: 0, revenue: 0 }); }
      const bIdx = Object.fromEntries(buckets.map((b, i) => [b.key, i]));
      for (const t of done) { const b = buckets[bIdx[keyOf(dayOf(t))]]; if (b) { b.trips++; b.revenue = round2(b.revenue + t.price.total); } }
      const by = (keyFn, labelFn) => {
        const m = new Map();
        for (const t of done) { const k = keyFn(t); if (k == null) continue; const r = m.get(k) || { key: k, label: labelFn ? labelFn(t) : k, trips: 0, revenue: 0 }; r.trips++; r.revenue = round2(r.revenue + t.price.total); m.set(k, r); }
        return [...m.values()].sort((x, y) => y.revenue - x.revenue);
      };
      const srcLabel = channelOf;
      const customers = by((t) => t.accountId ? 'a:' + t.accountId : t.customerId ? 'c:' + t.customerId : 'p:' + (t.passengerName || '').toLowerCase(), (t) => {
        if (t.accountId) { const acc = db.accounts.find((x) => x.id === t.accountId); return (acc ? acc.name : 'Account') + ' (account)'; }
        const u = t.customerId && findUser(t.customerId); return u ? u.name : t.passengerName || 'Walk-in';
      }).slice(0, 10);
      const drivers = db.users.filter((u) => u.companyId === c.id && u.role === 'driver').map((u) => {
        const mine = done.filter((t) => t.driverId === u.id);
        const pay = driverPay(u, mine);
        const rated = mine.filter((t) => t.rating);
        let late = 0, arrivals = 0;
        for (const t of mine) { const h = t.history.find((x) => x.status === 'arrived'); if (h) { arrivals++; if (new Date(h.at) > new Date(new Date(t.pickupAt).getTime() + 5 * 60e3)) late++; } }
        return { id: u.id, name: u.name, trips: mine.length, revenue: sum(mine, (t) => t.price.total), hours: pay.hours, pay: pay.total, tips: pay.tips, rating: rated.length ? round2(rated.reduce((x, t) => x + t.rating.stars, 0) / rated.length) : null, onTime: arrivals ? Math.round((arrivals - late) / arrivals * 100) : null };
      }).sort((x, y) => y.revenue - x.revenue);
      const vehicles = db.vehicles.filter((v) => v.companyId === c.id && v.status !== 'retired').map((v) => {
        const mine = done.filter((t) => t.vehicleId === v.id);
        const hours = round2(mine.reduce((x, t) => x + tripHours(t), 0));
        // Use against a 12-hour working day.
        return { id: v.id, name: v.name, type: v.type, trips: mine.length, revenue: sum(mine, (t) => t.price.total), hours, use: Math.min(100, Math.round(hours / (days * 12) * 100)) };
      }).sort((x, y) => y.revenue - x.revenue);
      const paid = done.filter((t) => t.payment.status === 'paid');
      const onAccount = done.filter((t) => t.payment.status !== 'paid' && t.payment.method === 'account');
      const unpaid = done.filter((t) => t.payment.status !== 'paid' && t.payment.method !== 'account' && !t.farmIn);
      const farmedOut = done.filter((t) => t.farmout);
      return {
        from, to, days, group, timezone: tz,
        totals: {
          trips: done.length, revenue: sum(done, (t) => t.price.total), kept: sum(done, kept), fares: sum(done, (t) => t.price.subtotal), gratuity: sum(done, (t) => t.price.gratuity), tolls: sum(done, (t) => t.tolls || 0),
          avgTrip: done.length ? round2(sum(done, (t) => t.price.total) / done.length) : 0, cancelled: cancelled.length,
          cancelRate: done.length + cancelled.length ? Math.round(cancelled.length / (done.length + cancelled.length) * 100) : 0,
          paid: sum(paid, (t) => t.price.total), onAccount: sum(onAccount, (t) => t.price.total), unpaid: sum(unpaid, (t) => t.price.total),
          farmedOut: farmedOut.length, partnerMargin: sum(farmedOut, kept), upcoming: db.trips.filter((t) => t.companyId === c.id && busyStatus(t.status)).length,
        },
        series: buckets,
        bySource: by(srcLabel), byService: by((t) => SERVICES[t.service] || t.service), byVehicleType: by((t) => t.vehicleType),
        byPayment: [['Paid', paid], ['On company account', onAccount], ['Not paid yet', unpaid]].map(([label, arr]) => ({ key: label, label, trips: arr.length, revenue: sum(arr, (t) => t.price.total) })).filter((r) => r.trips),
        customers, drivers, vehicles, sources: leadSources(c, from, to), website: siteBookings(c, from, to),
        rows: done.concat(cancelled).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).map((t) => {
          const v = tripView(t);
          return { date: dayOf(t), time: localParts(t.pickupAt, tz).hour + ':' + String(localParts(t.pickupAt, tz).minute).padStart(2, '0'), ref: t.ref, status: STATUS_LABELS[t.status], service: SERVICES[t.service], passenger: t.passengerName, account: v.account ? v.account.name : '', po: t.poNumber || '', costCenter: t.costCenter || '',
            pickup: t.pickup, dropoff: t.dropoff, vehicleType: t.vehicleType, vehicle: v.vehicle ? v.vehicle.name : '', driver: v.driver ? v.driver.name : '', source: srcLabel(t), partner: t.farmout ? t.farmout.toName : '',
            fare: t.price.subtotal, gratuity: t.price.gratuity, tolls: t.tolls || 0, total: t.price.total, payment: t.payment.status === 'paid' ? `Paid (${t.payment.method === 'card_on_file' ? 'card' : t.payment.method || ''})` : t.payment.method === 'account' ? 'On account' : 'Unpaid', rating: t.rating ? t.rating.stars : '' };
        }),
      };
    });
    // ---- Money: income and expenses (Dawit 2026-12-30) ------------------------
    // Income comes from completed rides by itself. The office adds what the app
    // can't see: fuel, insurance, car payments, rent, cash jobs. Driver pay,
    // partner payouts, the Fleet service log and card fees are counted for them
    // (each can be switched off so nothing is counted twice).
    const MONEY_IN = ['Rides paid outside the app', 'Affiliate payment', 'Tips', 'Refund received', 'Other income'];
    const MONEY_OUT = ['Fuel', 'Insurance', 'Vehicle payment or lease', 'Repairs and maintenance', 'Car wash and detailing', 'Tolls and parking', 'Airport fees', 'Driver pay (not in the app)', 'Office rent', 'Phone and internet', 'Software', 'Marketing and ads', 'Licenses and permits', 'Bank and card fees', 'Meals', 'Taxes', 'Other expense'];
    const MONEY_PAID_WITH = ['Card', 'Cash', 'Bank transfer', 'Check', 'Zelle', 'Other'];
    const DEFAULT_BOOKS = { driverPay: true, partners: true, maintenance: true, cardFees: true, cardPct: 2.9, cardFixed: 0.3 };
    const booksOf = (c) => ({ ...DEFAULT_BOOKS, ...(c.books || {}) });
    // The days in from..to that a money entry falls on: once, or the same day every month.
    function moneyDates(e, from, to) {
      if (e.repeat !== 'monthly') return e.date >= from && e.date <= to ? [e.date] : [];
      const out = [], day = +e.date.slice(8, 10), end = e.until && e.until < to ? e.until : to;
      let y = +e.date.slice(0, 4), m = +e.date.slice(5, 7);
      for (let i = 0; i < 1200; i++) {
        const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const d = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
        if (d > end) break;
        if (d >= from) out.push(d);
        m++; if (m > 12) { m = 1; y++; }
      }
      return out;
    }
    function moneyView(e) {
      const v = e.vehicleId && findVehicle(e.vehicleId);
      return { ...clone(e), vehicle: v ? v.name : '' };
    }
    def('dispatch.money', STAFF, false, (ctx, a) => {
      const c = ctx.company, tz = c.timezone, B = booksOf(c);
      const today = localParts(now().toISOString(), tz).date;
      const from = dateOk(a.from) ? a.from : today.slice(0, 8) + '01';
      const to = dateOk(a.to) ? a.to : today;
      if (to < from) fail('The end date must be on or after the start date.');
      if ((Date.parse(to) - Date.parse(from)) / 86400e3 > 3700) fail('Choose a range of up to 10 years.');
      const dayOf = (iso) => localParts(iso, tz).date;
      const lines = [];
      const add = (date, type, category, amount, label, extra) => { amount = round2(amount); if (amount) lines.push({ date, type, category, amount, label, ...extra }); };
      const trips = db.trips.filter((t) => t.companyId === c.id && (() => { const d = dayOf(t.pickupAt); return d >= from && d <= to; })());
      for (const t of trips) {
        const d = dayOf(t.pickupAt), who = t.passengerName || 'Walk-in';
        if (t.status === 'completed') {
          add(d, 'income', 'Rides', t.price.total, `${t.ref} · ${who}`, { auto: true, vehicleId: t.vehicleId || '', ref: t.ref });
          if (B.partners && t.farmout && t.farmout.rate) add(d, 'expense', 'Paid to partners', t.farmout.rate, `${t.ref} · ${t.farmout.toName || 'Partner'}`, { auto: true, ref: t.ref });
          const u = t.driverId && findUser(t.driverId);
          if (B.driverPay && u) add(d, 'expense', 'Driver pay', driverPay(u, [t]).total, `${t.ref} · ${u.name}`, { auto: true, vehicleId: t.vehicleId || '', ref: t.ref, driver: u.name });
        } else if (t.status === 'cancelled') {
          const fee = t.noShow ? t.noShow.fee || 0 : t.cancelFee || 0;
          if (fee > 0) add(d, 'income', 'Cancellation and no-show fees', fee, `${t.ref} · ${who}`, { auto: true, ref: t.ref });
        }
        if (B.cardFees && t.payment && t.payment.status === 'paid' && /card/.test(t.payment.method || '')) {
          const paid = t.status === 'completed' ? t.price.total : t.status === 'cancelled' ? (t.noShow ? t.noShow.fee || 0 : t.cancelFee || 0) : 0;
          if (paid > 0) add(d, 'expense', 'Card fees (estimate)', paid * B.cardPct / 100 + B.cardFixed, `${t.ref} · ${who}`, { auto: true, ref: t.ref });
        }
      }
      if (B.maintenance) for (const m of db.maintenance) {
        if (m.companyId !== c.id || !(m.cost > 0) || m.date < from || m.date > to) continue;
        const v = findVehicle(m.vehicleId);
        add(m.date, 'expense', 'Repairs and maintenance', m.cost, `${m.kind}${v ? ' · ' + v.name : ''}${m.vendor ? ' · ' + m.vendor : ''} (Fleet service log)`, { auto: true, vehicleId: m.vehicleId });
      }
      const entries = [];
      for (const e of db.expenses) {
        if (e.companyId !== c.id) continue;
        for (const d of moneyDates(e, from, to)) {
          add(d, e.type, e.category, e.amount, [e.vendor, e.note].filter(Boolean).join(' · ') || e.category, { entryId: e.id, vehicleId: e.vehicleId || '', paidWith: e.paidWith || '' });
          entries.push({ ...moneyView(e), on: d });
        }
      }
      lines.sort((x, y) => x.date.localeCompare(y.date) || x.type.localeCompare(y.type));
      const sum = (arr) => round2(arr.reduce((s, l) => s + l.amount, 0));
      const group = (type) => {
        const m = new Map();
        for (const l of lines) { if (l.type !== type) continue; const r = m.get(l.category) || { category: l.category, amount: 0, n: 0, auto: !!l.auto }; r.amount = round2(r.amount + l.amount); r.n++; if (!l.auto) r.auto = false; m.set(l.category, r); }
        return [...m.values()].sort((x, y) => y.amount - x.amount);
      };
      const income = sum(lines.filter((l) => l.type === 'income')), expenses = sum(lines.filter((l) => l.type === 'expense'));
      const months = [];
      for (let y = +from.slice(0, 4), mo = +from.slice(5, 7); `${y}-${String(mo).padStart(2, '0')}` <= to.slice(0, 7); mo === 12 ? (mo = 1, y++) : mo++) months.push({ month: `${y}-${String(mo).padStart(2, '0')}`, income: 0, expenses: 0, profit: 0 });
      const mIdx = Object.fromEntries(months.map((x, i) => [x.month, i]));
      for (const l of lines) { const r = months[mIdx[l.date.slice(0, 7)]]; if (r) r[l.type === 'income' ? 'income' : 'expenses'] = round2(r[l.type === 'income' ? 'income' : 'expenses'] + l.amount); }
      for (const r of months) r.profit = round2(r.income - r.expenses);
      const vehicles = db.vehicles.filter((v) => v.companyId === c.id).map((v) => {
        const mine = lines.filter((l) => l.vehicleId === v.id);
        const inc = sum(mine.filter((l) => l.type === 'income')), exp = sum(mine.filter((l) => l.type === 'expense'));
        return { id: v.id, name: v.name, type: v.type, retired: v.status === 'retired', income: inc, expenses: exp, profit: round2(inc - exp) };
      }).filter((v) => !v.retired || v.income || v.expenses).sort((x, y) => y.profit - x.profit);
      return {
        from, to, timezone: tz,
        totals: { income, expenses, profit: round2(income - expenses), margin: income ? Math.round((income - expenses) / income * 100) : null },
        income: group('income'), expenses: group('expense'), months, vehicles,
        entries: entries.sort((x, y) => y.on.localeCompare(x.on)),
        monthly: db.expenses.filter((e) => e.companyId === c.id && e.repeat === 'monthly' && (!e.until || e.until >= today)).map(moneyView),
        lines, books: B, kinds: { income: MONEY_IN, expense: MONEY_OUT, paidWith: MONEY_PAID_WITH },
        cars: db.vehicles.filter((v) => v.companyId === c.id && v.status !== 'retired').sort(bySeats).map((v) => ({ id: v.id, name: v.name })),
      };
    });
    def('dispatch.saveMoney', STAFF, true, (ctx, a) => {
      const c = ctx.company;
      const type = a.type === 'income' ? 'income' : 'expense';
      const kinds = type === 'income' ? MONEY_IN : MONEY_OUT;
      if (!dateOk(a.date)) fail('Choose the date.');
      const amount = round2(num(a.amount, NaN));
      if (!(amount > 0)) fail('Enter the amount, for example 45.50.');
      if (amount > 10000000) fail('That amount is too large.');
      if (!kinds.includes(a.category)) fail('Choose a category.');
      if (a.vehicleId && !db.vehicles.some((v) => v.id === a.vehicleId && v.companyId === c.id)) fail('That car was not found.');
      if (a.until && !dateOk(a.until)) fail('Use a real date for the last month.');
      let e = a.id ? db.expenses.find((x) => x.id === a.id && x.companyId === c.id) : null;
      if (a.id && !e) fail('Entry not found.', 404);
      if (!e) { e = { id: id('mny'), companyId: c.id, createdAt: now().toISOString(), by: ctx.user.name }; db.expenses.push(e); }
      Object.assign(e, {
        type, date: a.date, amount, category: a.category, vendor: str(a.vendor, 80), note: str(a.note, 300),
        vehicleId: a.vehicleId || '', paidWith: MONEY_PAID_WITH.includes(a.paidWith) ? a.paidWith : '',
        repeat: a.repeat === 'monthly' ? 'monthly' : '', until: a.repeat === 'monthly' && a.until ? a.until : '',
        updatedAt: now().toISOString(),
      });
      return moneyView(e);
    });
    def('dispatch.deleteMoney', STAFF, true, (ctx, a) => {
      const i = db.expenses.findIndex((x) => x.id === a.id && x.companyId === ctx.company.id);
      if (i < 0) fail('Entry not found.', 404);
      db.expenses.splice(i, 1); return true;
    });
    // A monthly cost ends: it still counts up to and including the month given.
    def('dispatch.stopMoney', STAFF, true, (ctx, a) => {
      const e = db.expenses.find((x) => x.id === a.id && x.companyId === ctx.company.id);
      if (!e) fail('Entry not found.', 404);
      if (!dateOk(a.until)) fail('Choose the last month it counts.');
      e.until = a.until < e.date ? e.date : a.until;
      return moneyView(e);
    });
    def('dispatch.moneySettings', STAFF, true, (ctx, a) => {
      const c = ctx.company, B = booksOf(c);
      for (const k of ['driverPay', 'partners', 'maintenance', 'cardFees']) if (k in a) B[k] = !!a[k];
      if ('cardPct' in a) { const p = num(a.cardPct, NaN); if (!(p >= 0 && p <= 10)) fail('Card fee percent must be between 0 and 10.'); B.cardPct = round2(p); }
      if ('cardFixed' in a) { const f = num(a.cardFixed, NaN); if (!(f >= 0 && f <= 5)) fail('Card fee per payment must be between $0 and $5.'); B.cardFixed = round2(f); }
      c.books = B;
      return B;
    });
    def('dispatch.vehicles', STAFF, false, (ctx) => db.vehicles.filter((v) => v.companyId === ctx.company.id).sort(bySeats).map((v) => ({ ...clone(v), ...vehicleStats(v) })));
    def('dispatch.vehicle', STAFF, false, (ctx, a) => {
      const v = ownVehicle(ctx, a.id);
      return { vehicle: { ...clone(v), ...vehicleStats(v), photo: (db.vehiclePhotos || {})[v.id] || '' }, log: db.maintenance.filter((x) => x.vehicleId === v.id).sort((x, y) => y.date.localeCompare(x.date)).map(clone),
        upcoming: db.trips.filter((t) => t.vehicleId === v.id && !['completed', 'cancelled'].includes(t.status)).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt)).slice(0, 6).map(tripView) };
    });
    // Vehicle photos live apart from the vehicles so the board and lists stay small.
    def('dispatch.setVehiclePhoto', STAFF, true, (ctx, a) => {
      const v = ownVehicle(ctx, a.id), photo = cleanPhoto(a.photo);
      db.vehiclePhotos = db.vehiclePhotos || {};
      if (photo) db.vehiclePhotos[v.id] = photo; else delete db.vehiclePhotos[v.id];
      return { id: v.id, photo };
    });
    def('dispatch.saveVehicle', STAFF, true, (ctx, a) => {
      const name = str(a.name, 60), plate = str(a.plate, 15).toUpperCase();
      if (!name) fail('Enter a vehicle name, for example "Lincoln Navigator".');
      if (!VEHICLE_TYPES.includes(a.type)) fail('Choose a vehicle type.');
      const capacity = Math.round(num(a.capacity, 0));
      if (!(capacity >= 1 && capacity <= 60)) fail('Seats must be between 1 and 60.');
      const status = VEHICLE_STATUS[a.status] ? a.status : (a.active === false ? 'retired' : 'active');
      for (const k of ['registrationExp', 'insuranceExp', 'inspectionExp']) if (a[k] && !dateOk(a[k])) fail('Use real dates for the documents.');
      let v = a.id ? ownVehicle(ctx, a.id) : null;
      if (!v) { v = { id: id('veh'), companyId: ctx.company.id, odometer: 0, lastServiceOdometer: 0 }; db.vehicles.push(v); }
      const year = a.year ? Math.round(num(a.year, 0)) : null;
      Object.assign(v, {
        name, plate, type: a.type, capacity, color: str(a.color, 30), status, active: status === 'active',
        year: year && year > 1950 && year < 2100 ? year : null, vin: str(a.vin, 20).toUpperCase(),
        registrationExp: a.registrationExp || '', insuranceExp: a.insuranceExp || '', inspectionExp: a.inspectionExp || '',
        serviceEvery: Math.max(0, Math.round(num(a.serviceEvery, v.serviceEvery || 5000))),
      });
      if (a.odometer !== undefined && a.odometer !== '') v.odometer = Math.max(0, Math.round(num(a.odometer, v.odometer)));
      return clone(v);
    });
    def('dispatch.addMaintenance', STAFF, true, (ctx, a) => {
      const v = ownVehicle(ctx, a.vehicleId);
      if (!dateOk(a.date)) fail('Choose the service date.');
      const kind = MAINT_KINDS.includes(a.kind) ? a.kind : 'Other';
      const odo = a.odometer === '' || a.odometer == null ? v.odometer : Math.max(0, Math.round(num(a.odometer, v.odometer)));
      const e = { id: id('mnt'), companyId: ctx.company.id, vehicleId: v.id, date: a.date, kind, odometer: odo, cost: Math.max(0, round2(num(a.cost, 0))), vendor: str(a.vendor, 80), notes: str(a.notes, 300), by: ctx.user.name };
      db.maintenance.push(e);
      if (odo > (v.odometer || 0)) v.odometer = odo;
      if (kind === 'Oil change' || kind === 'Scheduled service') v.lastServiceOdometer = Math.max(v.lastServiceOdometer || 0, odo);
      if (a.backInService && v.status === 'maintenance') { v.status = 'active'; v.active = true; }
      return clone(e);
    });
    def('dispatch.deleteMaintenance', STAFF, true, (ctx, a) => {
      const i = db.maintenance.findIndex((x) => x.id === a.id && x.companyId === ctx.company.id);
      if (i < 0) fail('Entry not found.', 404);
      db.maintenance.splice(i, 1); return true;
    });

    // Team, settings and pricing
    def('dispatch.team', ['admin'], false, (ctx) => db.users.filter((u) => u.companyId === ctx.company.id && STAFF.includes(u.role)).map(pubUser));
    def('dispatch.staffPerms', ['admin'], false, () => Object.entries(STAFF_PERMS).map(([key, d]) => ({ key, label: d.label, on: d.on })));
    def('dispatch.saveStaff', ['admin'], true, async (ctx, a) => {
      const role = a.role === 'admin' ? 'admin' : 'dispatcher';
      const cur = a.id ? db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && STAFF.includes(x.role)) : null;
      if (a.id && !cur) fail('Person not found.', 404);
      if (cur && cur.role !== role && cur.id === ctx.user.id) fail("You can't change your own access level. Ask another admin.");
      const res = await saveStaffUser(ctx, a, cur ? cur.role : role);
      const who = db.users.find((x) => x.id === res.id);
      who.role = role;
      if (role === 'admin') delete who.perms;
      else if (a.perms && typeof a.perms === 'object') {
        who.perms = {};
        for (const k of Object.keys(STAFF_PERMS)) who.perms[k] = !!a.perms[k];
      }
      return pubUser(who);
    });
    // The company's card gateway as the office sees it (never the keys).
    const gwPub = (c) => ({ kind: gwKind(c), name: GATEWAYS[gwKind(c)], squareOn: payMode === 'demo' || !!opts.squareOn, ...Object.fromEntries(OTHER_GW.map((k) => [k, c[k] ? { ready: !!c[k].ready, sandbox: !!c[k].sandbox, hint: c[k].hint || '', since: c[k].connectedAt || null } : null])) });
    // Authorize.net or PayPal: the master login enters the company's own keys.
    // They are checked with the gateway, then kept sealed on the server.
    def('company.connectGateway', ['admin'], true, async (ctx, a) => {
      payGate(ctx.user, ctx.token);
      const c = ctx.company, kind = a.kind;
      if (kind === 'square') {
        // Square connects by signing in at Square (server route /pay/sq-connect);
        // the sample-data copy pretends.
        if (payMode !== 'demo') fail('Use the Connect Square button.');
        c.square = { ready: true, sandbox: true, sealed: '', hint: c.name, connectedAt: now().toISOString(), by: ctx.user.name };
        c.gateway = 'square';
        return gwPub(c);
      }
      if (kind !== 'authnet' && kind !== 'paypal') fail('Pick Authorize.net or PayPal.');
      const id = str(kind === 'authnet' ? a.loginId : a.clientId, 200).trim(), key = str(kind === 'authnet' ? a.key : a.secret, 300).trim();
      if (!id) fail(kind === 'authnet' ? 'Enter the API Login ID.' : 'Enter the Client ID.');
      if (!key) fail(kind === 'authnet' ? 'Enter the Transaction Key.' : 'Enter the Secret.');
      const sandbox = a.sandbox === true || a.sandbox === 'true' || a.sandbox === 'on';
      const cred = kind === 'authnet' ? { loginId: id, key } : { clientId: id, secret: key };
      if (payMode !== 'demo') {
        if (!opts.verifyGateway || !opts.seal) fail('This server cannot connect other payment services yet.');
        await opts.verifyGateway({ kind, cred: { ...cred, sandbox } });
      }
      c[kind] = { ready: true, sandbox, sealed: opts.seal ? opts.seal(cred) : '', hint: id.slice(-4), connectedAt: now().toISOString(), by: ctx.user.name };
      c.gateway = kind;
      return gwPub(c);
    });
    // Back to Stripe (the saved keys are removed). Cards saved with the old gateway
    // need adding again; their charges fail with a message saying so.
    def('company.useStripe', ['admin'], true, (ctx) => {
      payGate(ctx.user, ctx.token);
      const c = ctx.company;
      for (const k of OTHER_GW) delete c[k];
      delete c.gateway;
      return gwPub(c);
    });
    def('dispatch.settings', STAFF, false, (ctx) => ({ carTypes: vehicleTypesFor(ctx.company), typeOrder: typesBySize(db.vehicles.filter((v) => v.companyId === ctx.company.id)), company: { ...pubCompany(ctx.company), refPrefix: ctx.company.refPrefix, plan: ctx.company.plan, planInfo: planInfo(ctx.company), terms: ctx.company.terms || '', policy: pcfg(ctx.company), bags: bagsCfg(ctx.company), stripe: ctx.company.stripe ? { ready: !!ctx.company.stripe.ready, since: ctx.company.stripe.connectedAt || null } : null, gateway: gwPub(ctx.company) }, rates: clone(ctx.company.rates), addons: clone(ctx.company.pricing.addons), vehicleTypes: VEHICLE_TYPES }));
    // The company's logo (a small picture, shown in the header and on its booking pages).
    // A wide banner picture: shown across the top of emails (inside the email,
    // so mail apps don't block it) and the booking page, in place of the logo.
    def('dispatch.setBanner', ['admin'], true, (ctx, a) => {
      const banner = cleanPhoto(a.banner, 450000);
      if (banner) ctx.company.banner = banner; else delete ctx.company.banner;
      return { company: pubCompany(ctx.company) };
    });
    def('dispatch.setLogo', ['admin'], true, (ctx, a) => {
      const logo = cleanPhoto(a.logo);
      if (logo) ctx.company.logo = logo; else delete ctx.company.logo;
      return { company: pubCompany(ctx.company) };
    });
    // A company's own booking address (book.carinaride.com): the app opens
    // that company's booking page when it is reached on that host.
    function cleanHost(h) { return str(h, 120).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, ''); }
    function slugForHost(h) {
      const host = cleanHost(h || '');
      if (!host) return '';
      const c = db.companies.find((x) => x.domain && x.status === 'active' && (x.domain === host || 'www.' + x.domain === host));
      return c ? c.slug : '';
    }
    def('dispatch.saveSettings', ['admin'], true, (ctx, a) => {
      const c = ctx.company;
      if ('domain' in a) {
        const d = cleanHost(a.domain);
        if (d && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(d)) fail('Enter a web address like book.yourcompany.com.');
        if (d && /(^|\.)limorelay\.com$/.test(d)) fail('Use your own domain, for example book.yourcompany.com.');
        if (d && db.companies.some((x) => x !== c && x.domain === d)) fail('Another company already uses that address.');
        c.domain = d;
      }
      if ('gReviews' in a) c.gReviewsOff = !(a.gReviews === true || a.gReviews === 'on' || a.gReviews === 'true');
      if ('gPlace' in a) { const g = str(a.gPlace, 120); if (g !== (c.gPlace || '')) { c.gPlace = g; delete c.gRating; } }
      if ('gaTag' in a) {
        const g = str(a.gaTag, 40).replace(/\s+/g, '').toUpperCase();
        if (g && !/^G-[A-Z0-9]{6,14}$/.test(g)) fail('Enter the Google Analytics ID like G-ABC123DEF4.');
        c.gaTag = g;
      }
      const name = str(a.name, 80);
      if (!name) fail('Enter the company name.');
      const color = /^#[0-9a-f]{6}$/i.test(a.color || '') ? a.color : c.color;
      Object.assign(c, { name, tagline: str(a.tagline, 120), color, phone: str(a.phone, 30), email: str(a.email, 120) });
      if ('pageStyle' in a) c.pageStyle = a.pageStyle === 'dark' ? 'dark' : 'light';
      if (Array.isArray(a.watchReminders)) {
        c.watchReminders = a.watchReminders.slice(0, 10).map((w) => ({ name: str(w.name, 80).trim().toLowerCase(), phone: str(w.phone, 30).replace(/[^\d+]/g, ''), minutes: Math.min(240, Math.max(10, Math.round(num(w.minutes, 60)))) })).filter((w) => w.name && w.phone);
      }
      if ('payDeadline' in a) { if (a.payDeadline && !c.payDeadline) c.payDeadlineSince = now().toISOString(); c.payDeadline = !!a.payDeadline; }
      if ('terms' in a) c.terms = str(a.terms, 6000);
      if (a.payOptions) {
        const po = { card: a.payOptions.card !== false, cash: !!a.payOptions.cash };
        if (!po.card && !po.cash) fail('Turn on at least one way to pay: card or cash.');
        c.payOptions = po;
      }
      const r = a.rates || {};
      if (a.rates && c.setup) c.setup.rates = true;
      const pos = (k, max) => { if (k in r) { const n = num(r[k], NaN); if (!(n >= 0 && n <= max)) fail(`Check the value for ${k}.`); c.rates[k] = round2(n); } };
      pos('base', 1000); pos('perMile', 100); pos('minFare', 5000); pos('hourly', 2000); pos('minHours', 24);
      pos('gratuityPct', 50); pos('taxPct', 30); pos('waitPerMin', 20);
      // Long-trip price: blank means off (0 miles) and the full price (100%).
      if ('hourlyMiles' in r) { const n = String(r.hourlyMiles == null ? '' : r.hourlyMiles).trim() === '' ? 0 : num(r.hourlyMiles, NaN); if (!(n >= 0 && n <= 200)) fail('Check the miles included per hour.'); c.rates.hourlyMiles = round2(n); }
      if ('longMiles' in r) { const n = String(r.longMiles == null ? '' : r.longMiles).trim() === '' ? 0 : num(r.longMiles, NaN); if (!(n >= 0 && n <= 3000)) fail('Check the miles where the long-trip price starts.'); c.rates.longMiles = round2(n); }
      if ('longPct' in r) { const n = String(r.longPct == null ? '' : r.longPct).trim() === '' ? 100 : num(r.longPct, NaN); if (!(n >= 0 && n <= 300)) fail('The long-trip price must be between 0 and 300 percent of the per-mile price.'); c.rates.longPct = round2(n); }
      if (r.multipliers) for (const t of VEHICLE_TYPES) if (t in r.multipliers) {
        const n = num(r.multipliers[t], NaN); if (!(n > 0 && n <= 10)) fail(`Check the multiplier for ${t}.`); c.rates.multipliers[t] = round2(n);
      }
      const RATE_NAME = { base: 'base fare', perMile: 'per-mile rate', hourly: 'hourly rate', minFare: 'minimum fare' };
      for (const key of RATE_BY) {
        const given = r[key + 'By'];
        if (!given) continue;
        const hb = {};
        for (const t of VEHICLE_TYPES) if (t in given && String(given[t]).trim() !== '') { const n = num(given[t], NaN); if (!(n >= 0 && n <= 5000)) fail(`Check the ${RATE_NAME[key]} for ${t}.`); if (n > 0) hb[t] = round2(n); }
        c.rates[key + 'By'] = hb;
        // The Sedan's own rate is also the plain rate other vehicles fall back on.
        if (hb.Sedan) c.rates[key] = hb.Sedan;
      }
      if (Array.isArray(r.flatRates)) {
        const had = c.rates.flatRates || [];
        c.rates.flatRates = r.flatRates.slice(0, 20).map((z) => {
          const name = str(z && z.name, 60);
          if (!name) fail('Give each flat-rate area a name, for example Downtown Seattle.');
          const was = had.find((y) => y.id === z.id);
          const mode = ['airport', 'any', 'within'].includes(z.mode) || (z.mode === 'between' && was && was.other) ? z.mode : 'airport';
          const airport = str(z.airport, 4).toUpperCase();
          if (mode === 'airport' && !/^[A-Z]{3}$/.test(airport)) fail(`${name}: enter the 3-letter airport code, for example SEA.`);
          const words = (Array.isArray(z.words) ? z.words : String(z.words || '').split(/[,\n]/)).map((w) => str(w, 40)).filter(Boolean).slice(0, 40);
          if (!words.length) fail(`${name}: list the ZIP codes or place names in the area.`);
          const prices = {};
          for (const t of VEHICLE_TYPES) if (z.prices && z.prices[t] != null && String(z.prices[t]).trim() !== '') { const n = num(z.prices[t], NaN); if (!(n >= 0 && n <= 10000)) fail(`${name}: check the price for ${t}.`); if (n > 0) prices[t] = round2(n); }
          const old = had.find((y) => y.id === z.id);
          return { id: (old && old.id) || id('flat'), name, mode, airport, words, prices, center: old ? old.center || null : null, radiusMi: old ? old.radiusMi || 0 : 0, ...(old && old.other ? { other: old.other } : {}), off: !!z.off };
        });
        c.rates.flatSeeded = true;
      }
      if (r.bags) {
        c.rates.bags = bagsCfg(c);
        for (const t of VEHICLE_TYPES) if (t in r.bags) { const n = Math.round(num(r.bags[t], NaN)); if (!(n >= 0 && n <= 40)) fail(`Check the suitcases for ${t}.`); c.rates.bags[t] = n; }
      }
      if (a.policy) {
        const pol = pcfg(c), pa = a.policy;
        const whole = (k, max, label) => { if (k in pa) { const n = Math.round(num(pa[k], NaN)); if (!(n >= 0 && n <= max)) fail(`Check the ${label}.`); pol[k] = n; } };
        whole('editHours', 168, 'hours before pickup customers can change a ride'); whole('cancelHours', 168, 'free cancellation hours'); whole('cancelFeePct', 100, 'late cancellation fee');
        whole('waitAirport', 180, 'free waiting at airports'); whole('waitOther', 120, 'free waiting elsewhere'); whole('noShowFeePct', 100, 'no-show fee');
        whole('chargeHours', 168, 'hours before pickup to charge the card');
        if ('chargeWhen' in pa) pol.chargeWhen = pa.chargeWhen === 'before' ? 'before' : 'booking';
        c.policy = pol;
      }
      return { company: pubCompany(c), rates: clone(c.rates), policy: pcfg(c) };
    });
    def('dispatch.pricing', STAFF, false, (ctx) => ({ pricing: clone(ctx.company.pricing), flight: clone(ctx.company.flight), timezone: ctx.company.timezone || 'America/New_York' }));
    def('dispatch.savePricing', ['admin'], true, (ctx, a) => {
      const p = ctx.company.pricing;
      const pct = (v, label, max) => { const n = num(v, NaN); if (!(n >= 0 && n <= (max || 200))) fail(`Check the ${label}.`); return round2(n); };
      const hr = (v, label) => { const n = Math.round(num(v, NaN)); if (!(n >= 0 && n <= 23)) fail(`Check the ${label} (0 to 23).`); return n; };
      if ('nightPct' in a) p.nightPct = pct(a.nightPct, 'late night surcharge');
      if ('nightStart' in a) p.nightStart = hr(a.nightStart, 'late night start hour');
      if ('nightEnd' in a) p.nightEnd = hr(a.nightEnd, 'late night end hour');
      if ('weekendPct' in a) p.weekendPct = pct(a.weekendPct, 'weekend surcharge');
      if ('bizPct' in a) p.bizPct = pct(a.bizPct, 'business discount', 50);
      if (a.rewards) {
        const r = a.rewards, old = rwCfg(ctx.company), on = (v) => v === true || v === 'true' || v === 'on';
        const dollars = (v, label) => { const n = num(v, NaN); if (!(n >= 0 && n <= 500)) fail(`Check the ${label} ($0 to $500).`); return round2(n); };
        const every = Math.round(num(r.every, NaN));
        if (!(every >= 1 && every <= 100)) fail('Check the number of rides for a reward (1 to 100).');
        const next = { ...old, on: on(r.on), every, amount: dollars(r.amount, 'reward amount'), referOn: on(r.referOn), referNew: dollars(r.referNew, 'credit for the new rider'), referFriend: dollars(r.referFriend, 'credit for the rider who invites') };
        // Turning it on counts rides from now on, not rides from before.
        if (next.on && !old.on) next.since = now().toISOString();
        if (next.referOn && !old.referOn) next.referSince = now().toISOString();
        p.rewards = next;
      }
      if (Array.isArray(a.locationFees)) {
        p.locationFees = a.locationFees.filter((x) => x && (str(x.name) || str(x.words))).map((x) => {
          const name = str(x.name, 60), words = str(x.words, 300).toLowerCase();
          if (!name) fail('Give each pickup location fee a name, for example "Lumen Field".');
          if (!words.replace(/[,\s]/g, '')) fail(`Enter the address words for ${name}, for example "lumen field, 800 occidental".`);
          return { id: x.id || id('loc'), name, words, pct: pct(x.pct, `fee for ${name}`), active: x.active !== false };
        });
      }
      if ('busyPct' in a) p.busyPct = pct(a.busyPct, 'busy-time surcharge');
      if ('busyThreshold' in a) p.busyThreshold = pct(a.busyThreshold, 'busy-time trigger', 100);
      if (a.addons) for (const k of ['childSeat', 'boosterSeat', 'meetGreet', 'extraStop', 'stopWait']) if (k in a.addons) p.addons[k] = k === 'stopWait' ? Math.round(pct(a.addons[k], 'wait booked at each stop', 240)) : pct(a.addons[k], 'add-on price', 1000);
      if (Array.isArray(a.peakDates)) {
        p.peakDates = a.peakDates.filter((d) => d && (d.date || d.label)).map((d) => {
          if (!dateOk(d.date)) fail('Each busy date needs a real date.');
          if (!str(d.label)) fail('Give each busy date a name, for example "New Year\'s Eve".');
          return { id: d.id || id('peak'), date: d.date, label: str(d.label, 60), pct: pct(d.pct, 'busy date surcharge') };
        }).sort((x, y) => x.date.localeCompare(y.date));
      }
      if (Array.isArray(a.promos)) {
        const seen = new Set();
        p.promos = a.promos.filter((x) => x && str(x.code)).map((x) => {
          const code = str(x.code, 30).toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (!code) fail('Promo codes can use letters and numbers only.');
          if (seen.has(code)) fail(`Promo code ${code} is listed twice.`);
          seen.add(code);
          const type = x.type === 'amount' ? 'amount' : 'percent';
          const value = num(x.value, NaN);
          if (!(value > 0 && (type === 'amount' ? value <= 1000 : value <= 100))) fail(`Check the discount for ${code}.`);
          if (x.expires && !dateOk(x.expires)) fail(`Check the end date for ${code}.`);
          const old = (ctx.company.pricing.promos || []).find((o) => o.code === code);
          return { id: x.id || id('promo'), code, type, value: round2(value), active: x.active !== false, expires: x.expires || '', maxUses: Math.max(0, Math.round(num(x.maxUses, 0))), uses: old ? old.uses || 0 : 0 };
        });
      }
      return clone(p);
    });

    async function saveStaffUser(ctx, a, role) {
      const email = str(a.email, 120).toLowerCase();
      const name = str(a.name, 80);
      if (!name) fail('Enter a name.');
      if (!emailOk(email)) fail('Enter a valid email address.');
      let u = a.id ? db.users.find((x) => x.id === a.id && x.companyId === ctx.company.id && x.role === role) : null;
      if (a.id && !u) fail('Person not found.', 404);
      const clash = db.users.find((x) => x.email === email && x.companyId === ctx.company.id && x !== u);
      if (clash) fail('Someone at this company already uses that email.');
      if (!u) {
        if (String(a.password || '').length < 8) fail('Set a password of at least 8 characters.');
        u = { id: id('usr'), role, companyId: ctx.company.id, createdAt: now().toISOString(), available: role === 'driver' };
        if (role === 'driver') Object.assign(u, { payType: 'percent', payRate: 35 });
        db.users.push(u);
      }
      if (u.id === ctx.user.id && a.active === false) fail("You can't deactivate your own login.");
      Object.assign(u, { name, email, phone: str(a.phone, 30), active: a.active !== false });
      if (role === 'driver') {
        u.vehicleId = a.vehicleId && db.vehicles.find((v) => v.id === a.vehicleId && v.companyId === ctx.company.id) ? a.vehicleId : (a.vehicleId === undefined ? u.vehicleId || null : null);
        for (const k of ['licenseExp', 'permitExp', 'hireDate']) if (k in a) { if (a[k] && !dateOk(a[k])) fail('Use real dates for license, permit and hire date.'); u[k] = a[k] || ''; }
        if ('licenseNumber' in a) u.licenseNumber = str(a.licenseNumber, 30).toUpperCase();
        if ('notes' in a) u.notes = str(a.notes, 300);
        if ('payType' in a) u.payType = PAY_TYPES[a.payType] ? a.payType : 'percent';
        if ('payRate' in a) { const r = num(a.payRate, NaN); if (!(r >= 0 && r <= 1000)) fail('Check the pay rate.'); u.payRate = round2(r); }
      }
      if (a.password) {
        if (String(a.password).length < 8) fail('Use a password of at least 8 characters.');
        await setPassword(u, a.password);
      }
      return pubUser(u);
    }

    // Platform owner
    function monthKey(d) { return d.toISOString().slice(0, 7); }
    const inTrial = (c, at) => !!(c.trialEnds && (at || now().toISOString().slice(0, 10)) < c.trialEnds);
    // Every company is on the Free plan. The owner can still set a fee for one
    // company by hand (Edit company), billed monthly or yearly.
    function setPlan(c, plan, billing) {
      if (!PLANS[plan]) fail('Unknown plan.');
      if (billing && !['monthly', 'yearly'].includes(billing)) fail('Choose monthly or yearly billing.');
      if (plan !== c.plan) { c.plan = plan; c.monthlyFee = PLANS[plan].monthly; c.setupFee = PLANS[plan].setup; c.priceLockedUntil = null; }
      if (billing) c.billing = billing;
    }
    function planInfo(c) {
      const yearly = c.billing === 'yearly';
      return {
        plan: c.plan, planLabel: PLANS[c.plan].label, billing: yearly ? 'yearly' : 'monthly', monthlyFee: c.monthlyFee,
        yearlyFee: round2(c.monthlyFee * YEARLY_MONTHS), monthlyEquivalent: yearly ? round2(c.monthlyFee * YEARLY_MONTHS / 12) : c.monthlyFee,
        setupFee: 0, setupBilled: !!c.setupBilled, trialEnds: c.trialEnds || null, inTrial: inTrial(c),
        priceLockedUntil: c.priceLockedUntil || null, paidThrough: c.paidThrough || null,
      };
    }
    // Free-trial requests from the home page. The platform owner follows up
    // and adds the company (Companies > Add company).
    // ---- Login links: set or reset a password from an emailed link --------
    const WELCOME_DAYS = 7, RESET_HOURS = 2;
    const loginUrl = (tok, c) => `${linkBase(c)}#setpw.${tok}`;
    function loginLink(u, purpose) {
      const t = now().getTime();
      db.pwTokens = (db.pwTokens || []).filter((x) => x.userId !== u.id && new Date(x.expires).getTime() > t);
      const token = randomId(24);
      db.pwTokens.push({ token, userId: u.id, purpose, expires: new Date(t + (purpose === 'reset' ? RESET_HOURS * 3600e3 : WELCOME_DAYS * 864e5)).toISOString() });
      return loginUrl(token, u.role === 'customer' ? coOf(u) : null);
    }
    function linkUser(token) {
      const x = (db.pwTokens || []).find((r) => r.token === String(token || ''));
      const u = x && new Date(x.expires).getTime() > now().getTime() && findUser(x.userId);
      if (!u || u.active === false) fail('This link has expired or was already used. Ask for a new one.', 404);
      return { x, u };
    }
    function mailUser(u, companyId, kind, body) {
      db.messages.unshift({ id: id('msg'), companyId, tripId: null, ref: '', at: now().toISOString(), recipient: u.email, channel: 'email', kind, metered: true, body });
    }
    // Welcome email for a company admin, from LimoRelay, with a set-your-password link.
    function sendWelcome(c, u) {
      const link = loginLink(u, 'welcome');
      const site = (opts.publicUrl || 'https://limorelay.com/').replace(/#.*$/, '');
      mailUser(u, null, 'login', `Welcome to LimoRelay, ${u.name.split(' ')[0]}. ${c.name} is set up on LimoRelay. Your sign-in email is ${u.email}. Set your password with this link (it works for ${WELCOME_DAYS} days): ${link} After that, sign in any time at ${site} to add your drivers, cars and dispatchers. Questions? Reply to this email or write to ${PLATFORM_EMAIL}.`);
      return link;
    }
    // Message logs show these emails without the link inside.
    const hideLink = (m) => (m.kind === 'login' || m.kind === 'reset' ? { ...m, body: String(m.body).replace(/https?:\/\/\S*#setpw\.\S+|#setpw\.\S+/g, '[private link]') } : m);
    def('public.forgotPassword', 'public', true, (ctx, a) => {
      const email = str(a.email, 120).toLowerCase();
      if (!emailOk(email)) fail('Enter the email you sign in with.');
      for (const u of db.users.filter((x) => x.email === email && x.active !== false)) {
        const c = u.companyId && findCompany(u.companyId);
        mailUser(u, c ? c.id : null, 'reset', `${c ? c.name + ': r' : 'R'}eset your password with this link (it works for ${RESET_HOURS} hours): ${loginLink(u, 'reset')} If you didn't ask for this, ignore this email and your password stays the same.`);
      }
      return { ok: true };
    });
    def('public.loginLink', 'public', false, (ctx, a) => {
      const { x, u } = linkUser(a.token);
      const c = u.companyId && findCompany(u.companyId);
      return { email: u.email, name: u.name.split(' ')[0], purpose: x.purpose, company: c ? c.name : '' };
    });
    def('public.setPassword', 'public', true, async (ctx, a) => {
      const { u } = linkUser(a.token);
      const pw = String(a.password || '');
      if (pw.length < 8) fail('Choose a password of at least 8 characters.');
      if (u.companyId) { const c = findCompany(u.companyId); if (c && c.status !== 'active') fail(closedMsg(c), 403); }
      await setPassword(u, pw);
      db.pwTokens = db.pwTokens.filter((r) => r.userId !== u.id);
      for (const [k, sx] of Object.entries(db.sessions)) if (sx.userId === u.id) delete db.sessions[k];
      const token = randomId(24);
      db.sessions[token] = { userId: u.id, at: now().toISOString() };
      return { token, user: pubUser(u), company: pubCompany(findCompany(u.companyId)) };
    });
    // Login email for a customer, from their limo company: a link to set (or
    // reset) their password, then sign in to book and see their rides.
    function sendCustomerLogin(c, u) {
      const link = loginLink(u, 'welcome');
      const site = `${(opts.publicUrl || 'https://limorelay.com/').replace(/#.*$/, '').replace(/\/?$/, '/')}book/${c.slug}`;
      mailUser(u, c.id, 'login', `Hi ${u.name.split(' ')[0]}, here are your ${c.name} login details. Your sign-in email is ${u.email}. ${u.passHash ? 'Choose a new password' : 'Set your password'} with this link (it works for ${WELCOME_DAYS} days): ${link} Then sign in any time at ${site} to book rides, see your trips and keep your card on file.${c.phone ? ` Questions? Call ${c.phone}.` : ''}`);
      return link;
    }
    // Driver login email from the office: turns the login back on if it was off
    // and sends a link to choose a new password for the driver app.
    def('dispatch.sendDriverLogin', STAFF, true, (ctx, a) => {
      const c = ctx.company, u = ownDriver(ctx, a.id);
      if (!emailOk(u.email)) fail('This driver has no email address. Add one first.');
      const reactivated = u.active === false;
      if (reactivated) { u.active = true; u.available = true; }
      const link = loginLink(u, 'welcome');
      const site = (opts.publicUrl || 'https://limorelay.com/').replace(/#.*$/, '');
      mailUser(u, c.id, 'login', `Hi ${u.name.split(' ')[0]}, ${reactivated ? `your ${c.name} driver login is active again.` : `here are your ${c.name} driver login details.`} Your sign-in email is ${u.email}. Choose a ${u.passHash ? 'new ' : ''}password with this link (it works for ${WELCOME_DAYS} days): ${link} Then sign in at ${site} to see and accept your trips in the driver app.${c.phone ? ` Questions? Call ${c.phone}.` : ''}`);
      return { sent: u.email, reactivated, emailOn: !!live.email, link: live.email ? '' : link };
    });
    def('dispatch.sendCustomerLogin', STAFF, true, (ctx, a) => {
      const c = ctx.company;
      const pick = a.all ? db.users.filter((u) => u.companyId === c.id && u.role === 'customer' && u.active !== false && !u.passHash)
        : db.users.filter((u) => u.id === a.id && u.companyId === c.id && u.role === 'customer' && u.active !== false);
      if (!a.all && !pick.length) fail('Customer not found.', 404);
      const ok = pick.filter((u) => emailOk(u.email));
      if (!a.all && !ok.length) fail('This customer has no email address. Add one first.');
      const links = ok.map((u) => ({ email: u.email, link: sendCustomerLogin(c, u) }));
      return { sent: ok.map((u) => u.email), emailOn: !!live.email, links: live.email ? [] : links };
    });
    def('owner.sendLogin', ['owner'], true, (ctx, a) => {
      const c = findCompany(a.id);
      if (!c) fail('Company not found.', 404);
      const admins = db.users.filter((u) => u.companyId === c.id && u.role === 'admin' && u.active !== false);
      if (!admins.length) fail(`${c.name} has no admin login.`);
      const links = admins.map((u) => ({ email: u.email, link: sendWelcome(c, u) }));
      return { sent: admins.map((u) => u.email), emailOn: !!live.email, links: live.email ? [] : links };
    });
    const closedMsg = (c) => c.status === 'pending'
      ? `${c.name} is waiting for approval. We'll email you as soon as it's approved.`
      : `${c.name}'s account is paused. Contact the platform owner.`;
    // A new company record with LimoRelay's default rates and settings.
    const plat = () => db.platform || (db.platform = { approveSignups: false });
    // LimoRelay's own Google Ads (Dawit 2026-12-02): the tag runs on the home
    // page and a conversion is counted when a limo company signs up. The owner
    // can change the ID and label under Sales > Google Ads.
    const GADS_DEFAULT = { on: true, tagId: 'AW-774934890', label: 'TX5mCKKWv8MdEOqiwvEC' };
    const gads = () => ({ ...GADS_DEFAULT, ...(plat().gads || {}) });
    const gadsPublic = () => { const g = gads(); return g.on && g.tagId ? { tagId: g.tagId, label: g.label || '' } : null; };
    // Where a sign-up came from: the Google click id and the utm_ words kept
    // from the first page they landed on.
    function cleanAd(x) {
      if (!x || typeof x !== 'object') return null;
      const word = (v, n) => str(v, n).replace(/[^\w .:\/@+-]/g, '').trim();
      const ad = { gclid: str(x.gclid, 200).replace(/[^\w-]/g, ''), gbraid: str(x.gbraid, 200).replace(/[^\w-]/g, ''), wbraid: str(x.wbraid, 200).replace(/[^\w-]/g, ''),
        source: word(x.source, 60), medium: word(x.medium, 60), campaign: word(x.campaign, 100), term: word(x.term, 100), content: word(x.content, 100), landing: str(x.landing, 200), at: dateOk(String(x.at || '').slice(0, 10)) ? str(x.at, 30) : '' };
      for (const k of Object.keys(ad)) if (!ad[k]) delete ad[k];
      return ad.gclid || ad.gbraid || ad.wbraid || ad.source || ad.campaign ? ad : null;
    }
    const fromGoogleAds = (ad) => !!(ad && (ad.gclid || ad.gbraid || ad.wbraid || (/^(google|adwords)$/i.test(ad.source || '') && /^(cpc|ppc|paid|paidsearch|sem)$/i.test(ad.medium || ''))));
    // The Sales source line: "Google Ads · <campaign>", or the utm source.
    function adSourceLabel(ad) {
      if (!ad) return '';
      const name = fromGoogleAds(ad) ? 'Google Ads' : ad.source ? ad.source.charAt(0).toUpperCase() + ad.source.slice(1) : 'Ad';
      return str(ad.campaign ? `${name} · ${ad.campaign}` : name, 60);
    }
    const SIGNUP_TZ = ['America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/New_York', 'America/Anchorage', 'Pacific/Honolulu'];
    function makeCompany(f) {
      const plan = PLANS[f.plan] ? f.plan : 'free';
      const prefix = (f.name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'TRP').padEnd(3, 'X');
      return {
        id: id('co'), slug: f.slug, name: f.name, tagline: str(f.tagline, 120), color: /^#[0-9a-f]{6}$/i.test(f.color || '') ? f.color : '#3d4f7c',
        phone: str(f.phone, 30), email: f.email, status: f.status || 'active', plan,
        monthlyFee: f.monthlyFee != null && f.monthlyFee !== '' ? round2(num(f.monthlyFee, PLANS[plan].monthly)) : PLANS[plan].monthly,
        setupFee: 0,
        billing: f.billing === 'yearly' ? 'yearly' : 'monthly', trialEnds: f.trial ? new Date(now().getTime() + TRIAL_DAYS * 864e5).toISOString().slice(0, 10) : null,
        priceLockedUntil: null,
        setupBilled: false, refPrefix: prefix, timezone: str(f.timezone, 40) || 'America/Los_Angeles', nextRef: 1000, network: defaultNetwork(null),
        rates: clone(DEFAULT_RATES), pricing: clone(DEFAULT_PRICING), flight: clone(DEFAULT_FLIGHT), createdAt: now().toISOString(),
      };
    }
    const siteUrl = () => (opts.publicUrl || 'https://limorelay.com/').replace(/#.*$/, '');
    const loginTaken = (email) => db.users.some((u) => u.email === email && u.role !== 'customer');
    // Companies sign themselves up from the home page. They can't sign in
    // until the platform owner approves them; it's free.
    def('public.companySignup', 'public', true, async (ctx, a) => {
      const company = str(a.company, 80), name = str(a.name, 80), email = str(a.email, 120).toLowerCase();
      const phone = str(a.phone, 30), city = str(a.city, 80), fleet = str(a.fleet, 20), note = str(a.note, 600);
      const pw = String(a.password || '');
      // Every field is required (Dawit 2026-10-27); the form checks the same first.
      if (company.length < 2) fail('Enter your company name.');
      if (name.split(/\s+/).filter((w) => w.length > 0).length < 2) fail('Enter your first and last name.');
      if (!emailOk(email)) fail('Enter a valid email address.');
      const digits = phone.replace(/\D/g, '');
      if (!(digits.length === 10 || (digits.length === 11 && digits[0] === '1'))) fail('Enter a 10-digit mobile phone number.');
      if (pw.length < 8) fail('Choose a password of at least 8 characters.');
      if (city.length < 2) fail('Enter your city.');
      if (!['1-3', '4-10', '11-25', '26+'].includes(fleet)) fail('Choose how many vehicles are in your fleet.');
      if (!SIGNUP_TZ.includes(a.timezone)) fail('Choose your time zone.');
      if (note.length < 3) fail('Tell us a little about your company.');
      if (!a.terms) fail('Please agree to the Terms to continue.');
      if (loginTaken(email)) fail('That email already has a login. Sign in, or use Forgot password.');
      const slug = slugify(a.slug || company);
      if (!slug || slug.length < 3) fail('Choose a booking link name of at least 3 letters.');
      if (db.companies.some((c) => c.slug === slug)) fail('That booking link name is taken. Choose another.');
      if (db.companies.filter((c) => c.status === 'pending' && new Date(c.createdAt).getTime() > now().getTime() - 3600e3).length >= 20) fail('Too many sign-ups right now. Please try again later.', 429);
      const plan = 'free';
      // Unless the owner approves sign-ups by hand, the company starts right
      // away and is signed in to a setup guide.
      const instant = !plat().approveSignups;
      const tz = SIGNUP_TZ.includes(a.timezone) ? a.timezone : 'America/Los_Angeles';
      const c = makeCompany({ name: company, slug, plan, phone, email, status: instant ? 'active' : 'pending', timezone: tz });
      c.signup = { city, fleet, note, at: c.createdAt };
      const ad = cleanAd(a.ad);
      if (ad) c.signup.ad = ad;
      if (a.setupHelp) c.setupHelp = { askedAt: c.createdAt, price: SETUP_HELP_PRICE, invoiceId: null };
      c.setup = {};
      if (instant) c.approvedAt = c.createdAt;
      db.companies.push(c);
      const u = { id: id('usr'), role: 'admin', companyId: c.id, name, email, phone, active: true, createdAt: now().toISOString() };
      await setPassword(u, pw);
      db.users.push(u);
      prospectSignedUp(c, u);
      if (instant) {
        mailUser(u, null, 'approved', `Welcome aboard, ${name.split(' ')[0]}! ${company} is on LimoRelay. It's free, with no card needed. Sign in at ${siteUrl()} with ${email}. The setup guide on your Board walks you through adding cars, prices and your first booking. Questions? Reply to this email or write to ${PLATFORM_EMAIL}.`);
        const owner = db.users.find((x) => x.role === 'owner' && x.active !== false);
        if (owner && owner.email) db.messages.unshift({ id: id('msg'), companyId: null, tripId: null, ref: '', at: c.createdAt, recipient: owner.email, channel: 'email', kind: 'signup', metered: true, replyTo: email,
          body: `New company on LimoRelay: ${company}${city ? ', ' + city : ''}. ${name}, ${email}, ${phone}${fleet ? '. Fleet: ' + fleet + ' vehicles' : ''}. They can start right away.${c.setupHelp ? ` They want setup help ($${SETUP_HELP_PRICE}): load their cars, rates and customers.` : ''}${note ? ' Note: ' + note : ''}` });
        const token = randomId(24);
        db.sessions[token] = { userId: u.id, at: now().toISOString() };
        return { ok: true, started: true, email, token, user: pubUser(u), company: pubCompany(c), signupId: c.id };
      }
      mailUser(u, null, 'signup', `Welcome aboard, ${name.split(' ')[0]}! We've received the sign-up for ${company} on LimoRelay. We welcome every new member personally and will email you at ${email} as soon as you're approved, within 3 to 7 business days. LimoRelay is free, with no card needed. Questions? Reply to this email or write to ${PLATFORM_EMAIL}.`);
      const owner = db.users.find((x) => x.role === 'owner' && x.active !== false);
      if (owner && owner.email) db.messages.unshift({ id: id('msg'), companyId: null, tripId: null, ref: '', at: c.createdAt, recipient: owner.email, channel: 'email', kind: 'signup', metered: true, replyTo: email,
        body: `New company sign-up waiting for your approval: ${company}${city ? ', ' + city : ''}. ${name}, ${email}, ${phone}${fleet ? '. Fleet: ' + fleet + ' vehicles' : ''}.${c.setupHelp ? ` They want setup help ($${SETUP_HELP_PRICE}).` : ''}${note ? ' Note: ' + note : ''} Approve or decline it at ${siteUrl()} under Companies.` });
      return { ok: true, company, email, signupId: c.id };
    });
    def('public.signupInfo', 'public', false, () => ({ instant: !plat().approveSignups, ads: gadsPublic() }));
    def('owner.platform', ['owner'], false, () => ({ approveSignups: !!plat().approveSignups }));
    def('owner.savePlatform', ['owner'], true, (ctx, a) => { plat().approveSignups = !!a.approveSignups; return { approveSignups: plat().approveSignups }; });
    def('owner.reviewSignup', ['owner'], true, (ctx, a) => {
      const c = findCompany(a.id);
      if (!c || c.status !== 'pending') fail('That sign-up was not found or was already reviewed.', 404);
      const admins = db.users.filter((u) => u.companyId === c.id);
      if (a.approve) {
        c.status = 'active';
        c.approvedAt = now().toISOString();
        for (const u of admins) mailUser(u, null, 'approved', `Good news, ${u.name.split(' ')[0]}: ${c.name} is approved on LimoRelay. It's free, with no card needed. Sign in at ${siteUrl()} with ${u.email} and the password you chose, then add your drivers, cars and rates. Your booking page is ${siteUrl()}#book.${c.slug}. Questions? Reply to this email or write to ${PLATFORM_EMAIL}.`);
        return { ...pubCompany(c), approved: true };
      }
      for (const u of admins) mailUser(u, null, 'declined', `Hello ${u.name.split(' ')[0]}, thank you for signing up ${c.name} for LimoRelay. We weren't able to approve this account. If you think this is a mistake, reply to this email or write to ${PLATFORM_EMAIL}.`);
      for (const p of db.prospects || []) if (p.companyId === c.id) { p.companyId = null; p.stage = 'lost'; logProspect(p, ctx.user.name, 'stage', 'Sign-up declined.'); }
      const ids = new Set(admins.map((u) => u.id));
      db.users = db.users.filter((u) => !ids.has(u.id));
      db.pwTokens = (db.pwTokens || []).filter((r) => !ids.has(r.userId));
      db.companies = db.companies.filter((x) => x !== c);
      return { declined: true, name: c.name };
    });
    def('public.requestTrial', 'public', true, (ctx, a) => {
      const name = str(a.name, 80), company = str(a.company, 100), email = str(a.email, 120).toLowerCase();
      const phone = str(a.phone, 30), city = str(a.city, 80), fleet = str(a.fleet, 20), note = str(a.note, 600);
      if (!name) fail('Enter your name.');
      if (!company) fail('Enter your company name.');
      if (!emailOk(email)) fail('Enter a valid email address.');
      if (phone && phone.replace(/\D/g, '').length < 7) fail('Check the phone number.');
      const day = now().getTime() - 86400e3;
      db.leads = db.leads || [];
      if (db.leads.some((l) => l.email === email && new Date(l.at).getTime() > day)) return { ok: true, again: true };
      if (db.leads.filter((l) => new Date(l.at).getTime() > now().getTime() - 3600e3).length >= 30) fail('Too many requests right now. Please try again later.', 429);
      const ad = cleanAd(a.ad);
      const lead = { id: id('lead'), at: now().toISOString(), name, company, email, phone, city, fleet, note, status: 'new', ...(ad ? { ad } : {}) };
      db.leads.unshift(lead);
      const pr = findProspectFor(email, company);
      if (pr) { logProspect(pr, 'Website', 'note', `Asked to join from the home page.${note ? ' ' + note : ''}`); prospectAd(pr, ad); }
      else { const np = addProspect({ company, contact: name, email, phone, city, fleet, source: adSourceLabel(ad) || 'Home page form', note }, 'Website'); if (ad) np.ad = ad; }
      const owner = db.users.find((u) => u.role === 'owner' && u.active !== false);
      if (owner && owner.email) db.messages.unshift({ id: id('msg'), companyId: null, tripId: null, ref: 'Trial', at: lead.at, recipient: owner.email, channel: 'email', kind: 'lead', metered: true, replyTo: email,
        body: `New free-trial request: ${name}, ${company}${city ? ', ' + city : ''}. Email ${email}${phone ? ', phone ' + phone : ''}${fleet ? '. Fleet: ' + fleet + ' vehicles' : ''}.${note ? ' Note: ' + note : ''}` });
      return { ok: true };
    });
    def('owner.leads', ['owner'], false, () => clone(db.leads || []));
    def('owner.leadAction', ['owner'], true, (ctx, a) => {
      const l = (db.leads || []).find((x) => x.id === a.id);
      if (!l) fail('Request not found.', 404);
      if (a.action === 'delete') db.leads = db.leads.filter((x) => x !== l);
      else if (['new', 'contacted', 'signed'].includes(a.action)) l.status = a.action;
      else fail('Unknown action.');
      return clone(db.leads);
    });
    // ---- Sales CRM for the platform owner (Dawit 2026-12-02) ---------------------
    // Limo companies LimoRelay is pitching: stage, city, notes log, follow-up
    // date and emails sent from here. Goal: 2 member companies per US city.
    const PROSPECT_STAGES = ['new', 'contacted', 'demo', 'signed', 'lost'];
    const CITY_GOAL = 2;
    const cityKey = (x) => str(x).split(',')[0].trim().toLowerCase().replace(/\s+/g, ' ');
    const coCity = (c) => cleanCity((c.signup && c.signup.city) || (c.network && (c.network.cities || [])[0]) || '');
    const prospectView = (x) => ({ ...clone(x), notes: undefined, activity: clone(x.activity || []), lastAt: (x.activity && x.activity[0] && x.activity[0].at) || x.createdAt });
    function findProspectFor(email, company) {
      const e = String(email || '').toLowerCase(), n = String(company || '').trim().toLowerCase();
      return (db.prospects || []).find((p) => (e && p.email === e) || (n && p.company.toLowerCase() === n)) || null;
    }
    function addProspect(f, by) {
      db.prospects = db.prospects || [];
      const p = { id: id('pr'), createdAt: now().toISOString(), company: str(f.company, 100), contact: str(f.contact, 80), email: str(f.email, 120).toLowerCase(), phone: str(f.phone, 30), city: cleanCity(f.city), fleet: str(f.fleet, 20), website: str(f.website, 160),
        source: str(f.source, 60) || 'Added by hand', stage: PROSPECT_STAGES.includes(f.stage) ? f.stage : 'new', followUpOn: dateOk(f.followUpOn) ? f.followUpOn : '', followUpNote: str(f.followUpNote, 200), companyId: f.companyId || null, activity: [] };
      if (f.note) p.activity.push({ id: id('pa'), at: p.createdAt, by: by || 'Website', kind: 'note', text: str(f.note, 1000) });
      db.prospects.unshift(p);
      return p;
    }
    const logProspect = (p, by, kind, text) => { p.activity = p.activity || []; p.activity.unshift({ id: id('pa'), at: now().toISOString(), by, kind, text: str(text, 2000) }); if (p.activity.length > 300) p.activity.length = 300; p.updatedAt = now().toISOString(); };
    // A company that signs up on the website moves its prospect to Signed (or gets one).
    // An ad click on an existing prospect: note it, and show it as the source
    // unless the owner set the source by hand.
    function prospectAd(p, ad) {
      if (!ad) return;
      p.ad = ad;
      const label = adSourceLabel(ad);
      if (['Home page form', 'Signed up on the website', 'Added by hand', ''].includes(p.source || '')) p.source = label;
      logProspect(p, 'Website', 'note', `Came from ${label}${ad.gclid ? ' (Google ad click)' : ''}.`);
    }
    function prospectSignedUp(c, admin) {
      const ad = c.signup && c.signup.ad;
      const p = findProspectFor(admin.email, c.name);
      if (p) { if (p.stage !== 'signed') logProspect(p, 'Website', 'stage', 'Signed up on limorelay.com.'); p.stage = 'signed'; p.companyId = c.id; p.followUpOn = ''; prospectAd(p, ad); return; }
      const np = addProspect({ company: c.name, contact: admin.name, email: admin.email, phone: admin.phone, city: c.signup && c.signup.city, fleet: c.signup && c.signup.fleet, source: adSourceLabel(ad) || 'Signed up on the website', stage: 'signed', companyId: c.id, note: c.signup && c.signup.note }, 'Website');
      if (ad) np.ad = ad;
    }
    function crmOverview() {
      const list = db.prospects || [];
      const today = localParts(now().toISOString(), 'America/Los_Angeles').date;
      const cities = {};
      const city = (name) => { const k = cityKey(name); if (!k) return null; return cities[k] || (cities[k] = { city: cleanCity(name), members: [], prospects: 0, open: 0 }); };
      const linked = new Set();
      for (const c of db.companies) {
        if (c.house || c.status === 'pending' || c.sample) continue;
        const x = city(coCity(c)); if (x) { x.members.push(c.name); linked.add(c.id); }
      }
      for (const p of list) {
        const x = city(p.city); if (!x) continue;
        x.prospects++;
        if (!['signed', 'lost'].includes(p.stage)) x.open++;
        if (p.stage === 'signed' && !(p.companyId && linked.has(p.companyId)) && !x.members.includes(p.company)) x.members.push(p.company);
      }
      return {
        stages: PROSPECT_STAGES, goal: CITY_GOAL, today,
        prospects: list.map(prospectView),
        cities: Object.values(cities).map((x) => ({ ...x, signed: x.members.length })).sort((a, b) => b.signed - a.signed || b.open - a.open || a.city.localeCompare(b.city)),
        due: list.filter((p) => p.followUpOn && p.followUpOn <= today && !['signed', 'lost'].includes(p.stage)).length,
        digest: plat().crmDigest !== false,
        ads: gads(),
      };
    }
    def('owner.crm', ['owner'], false, () => crmOverview());
    def('owner.saveProspect', ['owner'], true, (ctx, a) => {
      const company = str(a.company, 100);
      if (company.length < 2) fail('Enter the company name.');
      const email = str(a.email, 120).toLowerCase();
      if (email && !emailOk(email)) fail('Check the email address.');
      if (a.followUpOn && !dateOk(a.followUpOn)) fail('Choose a follow-up date.');
      if (a.stage && !PROSPECT_STAGES.includes(a.stage)) fail('Choose a stage.');
      let p = a.id ? (db.prospects || []).find((x) => x.id === a.id) : null;
      if (a.id && !p) fail('Prospect not found.', 404);
      if (!p) {
        const dup = findProspectFor(email, '') || (db.prospects || []).find((x) => x.company.toLowerCase() === company.toLowerCase() && cityKey(x.city) === cityKey(a.city));
        if (dup) fail(`${dup.company} is already in your list.`);
        p = addProspect({ ...a, company, email }, ctx.user.name);
        return prospectView(p);
      }
      if (a.stage && a.stage !== p.stage) logProspect(p, ctx.user.name, 'stage', `Stage: ${p.stage} to ${a.stage}.`);
      Object.assign(p, { company, contact: str(a.contact, 80), email, phone: str(a.phone, 30), city: cleanCity(a.city), fleet: str(a.fleet, 20), website: str(a.website, 160), stage: a.stage || p.stage,
        followUpOn: a.followUpOn || '', followUpNote: a.followUpOn ? str(a.followUpNote, 200) : '', updatedAt: now().toISOString() });
      if (['signed', 'lost'].includes(p.stage)) p.followUpOn = '';
      return prospectView(p);
    });
    def('owner.prospectStage', ['owner'], true, (ctx, a) => {
      const p = (db.prospects || []).find((x) => x.id === a.id);
      if (!p) fail('Prospect not found.', 404);
      if (!PROSPECT_STAGES.includes(a.stage)) fail('Choose a stage.');
      if (a.stage !== p.stage) { logProspect(p, ctx.user.name, 'stage', `Stage: ${p.stage} to ${a.stage}.`); p.stage = a.stage; }
      if (['signed', 'lost'].includes(p.stage)) p.followUpOn = '';
      return prospectView(p);
    });
    def('owner.prospectNote', ['owner'], true, (ctx, a) => {
      const p = (db.prospects || []).find((x) => x.id === a.id);
      if (!p) fail('Prospect not found.', 404);
      if (a.remove) { p.activity = (p.activity || []).filter((x) => x.id !== a.noteId); return prospectView(p); }
      const text = str(a.text, 2000);
      if (text.length < 2) fail('Write the note first.');
      logProspect(p, ctx.user.name, ['call', 'email', 'text', 'meeting', 'note'].includes(a.kind) ? a.kind : 'note', text);
      if (['call', 'email', 'text', 'meeting'].includes(a.kind) && p.stage === 'new') { p.stage = 'contacted'; }
      if ('followUpOn' in a) { if (a.followUpOn && !dateOk(a.followUpOn)) fail('Choose a follow-up date.'); p.followUpOn = a.followUpOn || ''; p.followUpNote = a.followUpOn ? str(a.followUpNote, 200) : ''; }
      return prospectView(p);
    });
    def('owner.prospectEmail', ['owner'], true, (ctx, a) => {
      const p = (db.prospects || []).find((x) => x.id === a.id);
      if (!p) fail('Prospect not found.', 404);
      if (!emailOk(p.email || '')) fail('Add an email address for this company first.');
      const subject = str(a.subject, 120).replace(/\s+/g, ' ');
      const body = String(a.body == null ? '' : a.body).replace(/\r/g, '').trim().slice(0, 5000);
      if (subject.length < 3) fail('Enter the email subject.');
      if (body.length < 10) fail('Write the email text.');
      db.messages.unshift({ id: id('msg'), companyId: null, tripId: null, ref: '', at: now().toISOString(), recipient: p.email, channel: 'email', kind: 'prospect', metered: true, subject, body,
        ...(emailOk(ctx.user.email || '') ? { replyTo: ctx.user.email } : {}) });
      logProspect(p, ctx.user.name, 'email', `Email sent: ${subject}\n\n${body}`);
      if (!p.series) p.series = { start: now().toISOString(), step: 0 };
      if (p.stage === 'new') p.stage = 'contacted';
      if ('followUpOn' in a && dateOk(a.followUpOn)) { p.followUpOn = a.followUpOn; p.followUpNote = str(a.followUpNote, 200) || 'Check for a reply'; }
      return prospectView(p);
    });
    def('owner.deleteProspect', ['owner'], true, (ctx, a) => {
      const before = (db.prospects || []).length;
      db.prospects = (db.prospects || []).filter((x) => x.id !== a.id);
      if (db.prospects.length === before) fail('Prospect not found.', 404);
      return { ok: true };
    });
    // Rows from a spreadsheet. Rows already in the list (same email, or same name and city) are skipped.
    def('owner.importProspects', ['owner'], true, (ctx, a) => {
      const rows = Array.isArray(a.rows) ? a.rows.slice(0, 2000) : [];
      if (!rows.length) fail('No rows to add.');
      let added = 0, skipped = 0;
      for (const r of rows) {
        const company = str(r.company, 100), email = str(r.email, 120).toLowerCase();
        if (company.length < 2) { skipped++; continue; }
        const dup = (email && findProspectFor(email, '')) || (db.prospects || []).find((x) => x.company.toLowerCase() === company.toLowerCase() && cityKey(x.city) === cityKey(r.city));
        if (dup) { skipped++; continue; }
        addProspect({ ...r, company, email: emailOk(email) ? email : '', source: str(r.source, 60) || 'Spreadsheet', stage: PROSPECT_STAGES.includes(String(r.stage || '').toLowerCase()) ? String(r.stage).toLowerCase() : 'new' }, ctx.user.name);
        added++;
      }
      return { added, skipped };
    });
    def('owner.adsSettings', ['owner'], true, (ctx, a) => {
      const tagId = str(a.tagId, 40).replace(/\s+/g, '').toUpperCase(), label = str(a.label, 80).replace(/\s+/g, '');
      const on = a.on !== false && a.on !== 'false';
      if (on && !/^AW-\d{6,15}$/.test(tagId)) fail('The tag ID looks like AW-123456789.');
      if (label && !/^[\w-]{4,64}$/.test(label)) fail('The conversion label is letters and numbers only, like AbCdEf123.');
      if (on && !label) fail('Enter the conversion label for sign-ups.');
      plat().gads = { on, tagId: tagId || GADS_DEFAULT.tagId, label: label || GADS_DEFAULT.label };
      return gads();
    });
    def('owner.crmSettings', ['owner'], true, (ctx, a) => { plat().crmDigest = a.digest !== false && a.digest !== 'false'; return { digest: plat().crmDigest }; });
    // Morning email to the owner (Pacific time, from 8 AM) listing today's follow-ups.
    function crmDigestTick() {
      if (!db.prospects || !db.prospects.length || plat().crmDigest === false) return false;
      const lp = localParts(now().toISOString(), 'America/Los_Angeles');
      if (lp.hour < 8 || plat().crmDigestDay === lp.date) return false;
      plat().crmDigestDay = lp.date;
      const due = db.prospects.filter((p) => p.followUpOn && p.followUpOn <= lp.date && !['signed', 'lost'].includes(p.stage));
      const owner = db.users.find((u) => u.role === 'owner' && u.active !== false);
      if (!due.length || !owner || !emailOk(owner.email || '')) return true;
      const lines = due.slice(0, 40).map((p) => `- ${p.company}${p.city ? ' (' + p.city + ')' : ''}${p.followUpNote ? ': ' + p.followUpNote : ''}${p.phone ? ', ' + p.phone : ''}${p.followUpOn < lp.date ? ' [late]' : ''}`);
      db.messages.unshift({ id: id('msg'), companyId: null, tripId: null, ref: '', at: now().toISOString(), recipient: owner.email, channel: 'email', kind: 'crm_digest', metered: true,
        subject: `Follow up today: ${due.length} compan${due.length === 1 ? 'y' : 'ies'}`,
        body: `Good morning. These companies are due for a follow-up today:\n\n${lines.join('\n')}${due.length > 40 ? `\n...and ${due.length - 40} more.` : ''}\n\nOpen Sales in your LimoRelay owner login: ${siteUrl()}` });
      return true;
    }
    // ---- Automations (Dawit 2026-12-04, HighLevel-style) ----------------------
    // Ready-made follow-ups each company switches on and words itself. Emails
    // only for now; texts join once the texting number is approved.
    const AUTOMATIONS = [
      { key: 'quote1', name: 'Quote not booked: first reminder', when: 'hours after the quote is sent', delay: 24, unit: 'h', marketing: false,
        subject: 'Your quote from {company}', body: 'Hi {first},\n\nJust checking in on your quote {quote}. You can see it and book here:\n{link}\n\nQuestions? Call us at {phone}.\n\n{company}' },
      { key: 'quote2', name: 'Quote not booked: second reminder', when: 'hours after the quote is sent', delay: 72, unit: 'h', marketing: false,
        subject: 'Your quote {quote} is still open', body: 'Hi {first},\n\nYour quote {quote} is still open, but our cars book up fast. Book here to keep your date:\n{link}\n\nOr call us at {phone}.\n\n{company}' },
      { key: 'unfinished', name: 'Unfinished online booking', when: 'minutes after they stop', delay: 60, unit: 'm', marketing: false,
        subject: 'Finish your booking with {company}', body: 'Hi {first},\n\nYou started booking a ride with us but did not finish:\n{ride}\n\nFinish your booking here:\n{link}\n\nOr call us at {phone} and we will book it for you.\n\n{company}' },
      { key: 'unfinished2', name: 'Unfinished online booking: second reminder', when: 'hours after the first email (only if the ride date is still ahead)', delay: 24, unit: 'h', marketing: false,
        subject: 'Still need your ride? {company}', body: 'Hi {first},\n\nDo you still need this ride?\n{ride}\n\nBook it here in a minute:\n{link}\n\nOr call us at {phone} and we will book it for you.\n\n{company}' },
      { key: 'winback', name: 'Win back: no ride in a while', when: 'days after their last ride', delay: 90, unit: 'd', marketing: true,
        subject: 'We miss you at {company}', body: 'Hi {first},\n\nIt has been a while since your last ride with us. We would love to drive you again.\n\nBook your next ride online, or call us at {phone}.\n\n{company}' },
      { key: 'birthday', name: 'Happy birthday', when: 'on their birthday (set it on the customer)', delay: 0, unit: '', marketing: true,
        subject: 'Happy birthday from {company}', body: 'Hi {first},\n\nHappy birthday from all of us at {company}! Celebrating tonight? Book your ride and enjoy the evening.\n\n{company}' },
    ];
    const autoCfg = (c) => {
      const saved = c.automations || {};
      return AUTOMATIONS.map((r) => ({ ...r, on: !!(saved[r.key] && saved[r.key].on), delay: saved[r.key] && saved[r.key].delay != null ? saved[r.key].delay : r.delay,
        subject: (saved[r.key] && saved[r.key].subject) || r.subject, body: (saved[r.key] && saved[r.key].body) || r.body }));
    };
    function autoText(c, tpl, vars) {
      return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : k === 'company' ? c.name : k === 'phone' ? c.phone || '' : m));
    }
    function autoSend(c, rule, to, vars, extra) {
      if (!emailOk(String(to || ''))) return false;
      const first = String(vars.name || '').trim().split(/\s+/)[0] || 'there';
      const v = { first, company: c.name, phone: c.phone || '', ...vars };
      let body = autoText(c, rule.body, v);
      if (rule.marketing) {
        if (!mkAddress(c) || !extra || !extra.user) return false;
        const u = extra.user; if (!u.mkToken) u.mkToken = randomId(10);
        body += `\n\nBook now link: ${siteOf(c)}#book.${c.slug}\n\nSender address: ${c.name}, ${mkAddress(c)}\nUnsubscribe link: ${siteOf(c)}#unsub.${u.mkToken}`;
      }
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: (extra && extra.ref) || '', at: now().toISOString(), recipient: to, channel: 'email', kind: `auto_${rule.key}`, subject: autoText(c, rule.subject, v).replace(/\s+/g, ' ').slice(0, 140), body });
      return true;
    }
    function automationTick() {
      let changed = false;
      const n = now(), ms = n.getTime();
      for (const c of db.companies) {
        if (c.status !== 'active' || !c.automations) continue;
        const R = Object.fromEntries(autoCfg(c).filter((r) => r.on).map((r) => [r.key, r]));
        if (!Object.keys(R).length) continue;
        // Quotes sent but not booked.
        for (const q of db.quotes) {
          if (q.companyId !== c.id || q.status !== 'sent' || !q.sentAt || !q.contact || !emailOk(q.contact.email || '')) continue;
          if (qStatus(q, c) !== 'sent') continue;
          q.auto = q.auto || {};
          for (const k of ['quote1', 'quote2']) {
            const r = R[k]; if (!r || q.auto[k] || ms - new Date(q.sentAt).getTime() < r.delay * 3600e3) continue;
            if (ms - new Date(q.sentAt).getTime() > (r.delay + 48) * 3600e3) { q.auto[k] = 'skipped'; changed = true; continue; }
            q.auto[k] = n.toISOString(); changed = true;
            autoSend(c, r, q.contact.email, { name: q.contact.name, quote: q.number, link: `${siteOf(c)}#quote.${q.token}` }, { ref: q.number });
            qlog(q, `Automatic reminder emailed (${r.name})`, 'System');
          }
        }
        // Unfinished online bookings.
        if (R.unfinished) for (const o of db.opps || []) {
          if (o.companyId !== c.id || o.source !== 'Unfinished booking' || o.stage !== 'new' || (o.auto && o.auto.unfinished) || !emailOk(o.email || '')) continue;
          const idle = ms - new Date(o.updatedAt || o.createdAt).getTime();
          if (idle < R.unfinished.delay * 60e3) continue;
          o.auto = { ...(o.auto || {}), unfinished: n.toISOString() }; changed = true;
          if (idle > 3 * 86400e3 || (o.ride && o.ride.pickupAt && new Date(o.ride.pickupAt).getTime() < ms)) continue;
          const r = o.ride || {};
          const ride = [r.vehicleType, r.pickupAt && fmtLocal(r.pickupAt, c, true), r.pickup && `from ${r.pickup}`, r.dropoff && `to ${r.dropoff}`].filter(Boolean).join(', ');
          if (autoSend(c, R.unfinished, o.email, { name: o.name, ride: ride || 'your ride', link: `${siteOf(c)}#book.${c.slug}` })) {
            o.notes = o.notes || []; o.notes.unshift({ id: id('on'), at: n.toISOString(), by: 'System', kind: 'email', text: 'Automatic email sent: finish your booking.' });
          }
        }
        // Second reminder, a set time after the first email, while the ride date is still ahead.
        if (R.unfinished2) for (const o of db.opps || []) {
          if (o.companyId !== c.id || o.hidden || o.quoteId || !['new', 'quoted'].includes(o.stage) || (o.auto && o.auto.unfinished2) || !emailOk(o.email || '')) continue;
          const first = Math.max(...['unfinished', 'followUp'].map((k) => (o.auto && o.auto[k] && !isNaN(new Date(o.auto[k])) ? new Date(o.auto[k]).getTime() : 0)));
          if (!first || ms - first < R.unfinished2.delay * 3600e3) continue;
          o.auto = { ...(o.auto || {}), unfinished2: n.toISOString() }; changed = true;
          if (!(oppRideMs(o) > ms + 2 * 3600e3) || ms - first > (R.unfinished2.delay + 48) * 3600e3) continue;
          if (autoSend(c, R.unfinished2, o.email, { name: o.name, ride: oppRideText(c, o) || 'your ride', link: `${siteOf(c)}#book.${c.slug}` })) {
            oppLog(o, 'System', 'email', 'Automatic email sent: second reminder.');
          }
        }
        // Win back and birthdays: customers with an email who did not unsubscribe.
        if (R.winback || R.birthday) {
          const lp = localParts(n.toISOString(), c.timezone);
          const last = {};
          if (R.winback) for (const t of db.trips) if (t.companyId === c.id && t.customerId && t.status !== 'cancelled' && (!last[t.customerId] || t.pickupAt > last[t.customerId].pickupAt)) last[t.customerId] = t;
          for (const u of db.users) {
            if (u.companyId !== c.id || u.role !== 'customer' || u.agent || u.active === false || u.noMarketing || !emailOk(String(u.email || ''))) continue;
            u.auto = u.auto || {};
            const lt = last[u.id];
            if (R.winback && lt && lt.status === 'completed' && u.auto.winback !== lt.id) {
              const age = ms - new Date(lt.pickupAt).getTime();
              if (age >= R.winback.delay * 86400e3 && lp.hour >= 9 && lp.hour < 18) {
                u.auto.winback = lt.id; changed = true;
                if (age < (R.winback.delay + 14) * 86400e3) autoSend(c, R.winback, u.email, { name: u.name, link: `${siteOf(c)}#book.${c.slug}` }, { user: u });
              }
            }
            if (R.birthday && u.birthday && u.birthday === lp.date.slice(5) && u.auto.birthday !== lp.date.slice(0, 4) && lp.hour >= 9) {
              u.auto.birthday = lp.date.slice(0, 4); changed = true;
              autoSend(c, R.birthday, u.email, { name: u.name, link: `${siteOf(c)}#book.${c.slug}` }, { user: u });
            }
          }
        }
      }
      return changed;
    }
    def('dispatch.automations', ['admin'], false, (ctx) => {
      const c = ctx.company, since = now().getTime() - 30 * 86400e3;
      const sent = {};
      for (const m of db.messages) if (m.companyId === c.id && /^auto_/.test(m.kind || '') && new Date(m.at).getTime() >= since) sent[m.kind.slice(5)] = (sent[m.kind.slice(5)] || 0) + 1;
      return { address: mkAddress(c), rules: autoCfg(c).map((r) => ({ ...r, sent30: sent[r.key] || 0, defSubject: AUTOMATIONS.find((x) => x.key === r.key).subject, defBody: AUTOMATIONS.find((x) => x.key === r.key).body })) };
    });
    def('dispatch.saveAutomation', ['admin'], true, (ctx, a) => {
      const r = AUTOMATIONS.find((x) => x.key === a.key);
      if (!r) fail('Automation not found.', 404);
      const c = ctx.company; c.automations = c.automations || {};
      const cur = c.automations[r.key] || {};
      const next = { ...cur };
      if ('on' in a) next.on = a.on === true || a.on === 'true';
      if ('delay' in a && r.unit) {
        const d = Math.round(num(a.delay, r.delay));
        const lim = r.unit === 'm' ? [15, 1440] : r.unit === 'h' ? [1, 720] : [14, 730];
        if (!(d >= lim[0] && d <= lim[1])) fail(`Choose between ${lim[0]} and ${lim[1]}.`);
        next.delay = d;
      }
      if ('subject' in a) { const s = str(a.subject, 140).replace(/\s+/g, ' '); if (s.length < 3) fail('Enter the email subject.'); next.subject = s === r.subject ? '' : s; }
      if ('body' in a) { const b = String(a.body == null ? '' : a.body).replace(/\r/g, '').trim().slice(0, 3000); if (b.length < 10) fail('Write the email text.'); next.body = b === r.body ? '' : b; }
      if (next.on && r.marketing && !mkAddress(c)) fail('Add your business mailing address in Marketing first. The law requires it in marketing emails.');
      c.automations[r.key] = next;
      // Switching on never mails old records: anything already past its time is marked done.
      if (next.on && !cur.on) {
        const ms = now().getTime();
        if (r.key === 'quote1' || r.key === 'quote2') for (const q of db.quotes) if (q.companyId === c.id && q.sentAt && ms - new Date(q.sentAt).getTime() > (next.delay || r.delay) * 3600e3) { q.auto = q.auto || {}; q.auto[r.key] = q.auto[r.key] || 'before'; }
        if (r.key === 'unfinished2') for (const o of db.opps || []) if (o.companyId === c.id && !(o.auto && o.auto.unfinished2)) { const f = Math.max(...['unfinished', 'followUp'].map((k) => (o.auto && o.auto[k] && !isNaN(new Date(o.auto[k])) ? new Date(o.auto[k]).getTime() : 0))); if (f && ms - f > (next.delay || r.delay) * 3600e3) o.auto = { ...(o.auto || {}), unfinished2: 'before' }; }
        if (r.key === 'unfinished') for (const o of db.opps || []) if (o.companyId === c.id && ms - new Date(o.updatedAt || o.createdAt).getTime() > (next.delay || r.delay) * 60e3) o.auto = { unfinished: 'before', ...(o.auto || {}) };
      }
      return autoCfg(c).find((x) => x.key === r.key);
    });
    def('dispatch.testAutomation', ['admin'], true, (ctx, a) => {
      const r = autoCfg(ctx.company).find((x) => x.key === a.key);
      if (!r) fail('Automation not found.', 404);
      if (!emailOk(String(ctx.user.email || ''))) fail('Your login has no email address.');
      const c = ctx.company;
      const ok = autoSend(c, { ...r, subject: `[Test] ${r.subject}`, marketing: false }, ctx.user.email, { name: ctx.user.name, quote: `${c.refPrefix}-Q-0001`, link: `${siteOf(c)}#book.${c.slug}`, ride: 'SUV, Fri 10:00 AM, from your hotel to the airport' });
      if (!ok) fail('Could not send the test.');
      return { to: ctx.user.email };
    });

    // ---- Owner: follow-up email series to prospects ---------------------------
    // After the owner's first email to a company from Sales, up to two follow-ups
    // go out if nothing else was logged and the stage is still Contacted.
    const SALES_SERIES = [
      { days: 3, subject: 'Following up: free software for {company}', body: 'Hi {first},\n\nI wanted to follow up on my email about LimoRelay. It gives {company} an online booking page, a dispatch board and a driver app for free. You only pay 5 cents per text.\n\nWould 15 minutes this week work to show you?\n\n{me}\nLimoRelay' },
      { days: 7, subject: 'Last note about LimoRelay', body: 'Hi {first},\n\nI will not keep filling your inbox. If you ever want free booking and dispatch software, or more rides from other companies in our network, just reply to this email.\n\nYou can also sign up yourself in 5 minutes at limorelay.com.\n\n{me}\nLimoRelay' },
    ];
    const seriesCfg = () => { const s = plat().salesSeries || {}; return { on: !!s.on, steps: SALES_SERIES.map((d, i) => ({ ...d, ...((s.steps || [])[i] || {}) })) }; };
    function salesSeriesTick() {
      const cfg = seriesCfg(); if (!cfg.on) return false;
      let changed = false;
      const ms = now().getTime();
      const owner = db.users.find((u) => u.role === 'owner' && u.active !== false);
      for (const p of db.prospects || []) {
        if (!p.series || p.series.done || p.stage !== 'contacted' || !emailOk(p.email || '')) continue;
        const start = new Date(p.series.start).getTime();
        // Anything logged by hand after the first email means a person took over.
        if ((p.activity || []).some((x) => new Date(x.at).getTime() > start + 1000 && x.by !== 'Automatic' && x.kind !== 'stage')) { p.series.done = true; changed = true; continue; }
        const step = cfg.steps[p.series.step || 0];
        if (!step) { p.series.done = true; changed = true; continue; }
        if (ms - start < step.days * 86400e3) continue;
        const first = String(p.contact || '').trim().split(/\s+/)[0] || 'there';
        const fill = (t) => String(t).replace(/\{first\}/g, first).replace(/\{company\}/g, p.company).replace(/\{me\}/g, (owner && owner.name) || 'LimoRelay');
        db.messages.unshift({ id: id('msg'), companyId: null, tripId: null, ref: '', at: now().toISOString(), recipient: p.email, channel: 'email', kind: 'prospect', metered: true, subject: fill(step.subject).slice(0, 140), body: fill(step.body),
          ...(owner && emailOk(owner.email || '') ? { replyTo: owner.email } : {}) });
        logProspect(p, 'Automatic', 'email', `Follow-up email ${(p.series.step || 0) + 1} sent: ${fill(step.subject)}`);
        p.series.step = (p.series.step || 0) + 1; changed = true;
      }
      return changed;
    }
    def('owner.salesSeries', ['owner'], false, () => seriesCfg());
    def('owner.saveSalesSeries', ['owner'], true, (ctx, a) => {
      const steps = (Array.isArray(a.steps) ? a.steps : []).slice(0, SALES_SERIES.length).map((s, i) => {
        const days = Math.round(num(s.days, SALES_SERIES[i].days));
        if (!(days >= 1 && days <= 60)) fail('Choose 1 to 60 days.');
        const subject = str(s.subject, 140), body = String(s.body || '').replace(/\r/g, '').trim().slice(0, 3000);
        if (subject.length < 3 || body.length < 10) fail('Fill in each email subject and text.');
        return { days, subject, body };
      });
      plat().salesSeries = { on: a.on === true || a.on === 'true', steps };
      return seriesCfg();
    });
    def('owner.plans', ['owner'], false, () => ({ plans: clone(PLANS), yearlyMonths: YEARLY_MONTHS, trialDays: TRIAL_DAYS, texts: textPlan().plans }));
    def('owner.companies', ['owner'], false, () => {
      const m = monthKey(now());
      return db.companies.map((c) => {
        const trips = db.trips.filter((t) => t.companyId === c.id && t.pickupAt.slice(0, 7) === m);
        const admin = db.users.find((u) => u.companyId === c.id && u.role === 'admin');
        return {
          ...pubCompany(c), ...planInfo(c), setupHelp: c.setupHelp ? clone(c.setupHelp) : null, createdAt: c.createdAt, signup: c.signup ? clone(c.signup) : null, adminPhone: admin ? admin.phone || '' : '', masterName: masterOf(c) ? masterOf(c).name : '', pinSet: !!c.paymentPin,
          adminEmail: admin ? admin.email : '', adminName: admin ? admin.name : '', adminId: admin ? admin.id : '', drivers: db.users.filter((u) => u.companyId === c.id && u.role === 'driver' && u.active !== false).length,
          vehicles: db.vehicles.filter((v) => v.companyId === c.id && v.status !== 'retired').length,
          tripsMonth: trips.filter((t) => t.status !== 'cancelled').length,
          bookedMonth: round2(trips.filter((t) => t.status !== 'cancelled').reduce((s, t) => s + t.price.total, 0)),
          texts: (({ used, included, credits, left, low, out, held, fromPacks, payAsYouGo, billable, cost }) => ({ used, included, credits, left, low, out, held, fromPacks, payAsYouGo: !!payAsYouGo, billable: billable || 0, cost: cost || 0, custom: c.textsIncluded != null }))(textStatus(c)),
        };
      });
    });
    def('owner.createCompany', ['owner'], true, async (ctx, a) => {
      const name = str(a.name, 80);
      if (!name) fail('Enter the company name.');
      const slug = slugify(a.slug || name);
      if (!slug || slug.length < 3) fail('Choose a booking link name of at least 3 letters.');
      if (db.companies.some((c) => c.slug === slug)) fail('That booking link name is taken. Choose another.');
      const plan = PLANS[a.plan] ? a.plan : 'free';
      const billing = a.billing === 'yearly' ? 'yearly' : 'monthly';
      const adminEmail = str(a.adminEmail, 120).toLowerCase();
      if (!str(a.adminName, 80)) fail("Enter the company admin's name.");
      if (!emailOk(adminEmail)) fail("Enter the company admin's email.");
      if (a.adminPassword && String(a.adminPassword).length < 8) fail('Make the temporary password at least 8 characters, or leave it blank.');
      const c = makeCompany({ ...a, name, slug, plan, billing, email: adminEmail, status: 'active' });
      c.setup = {};
      db.companies.push(c);
      const u = { id: id('usr'), role: 'admin', companyId: c.id, name: str(a.adminName, 80), email: adminEmail, phone: c.phone, active: true, createdAt: now().toISOString() };
      if (a.adminPassword) await setPassword(u, a.adminPassword);
      db.users.push(u);
      const link = sendWelcome(c, u);
      return { ...pubCompany(c), emailOn: !!live.email, loginLink: live.email ? '' : link };
    });
    def('owner.updateCompany', ['owner'], true, (ctx, a) => {
      const c = findCompany(a.id);
      if (!c) fail('Company not found.', 404);
      if (a.plan || a.billing) setPlan(c, a.plan || c.plan, a.billing);
      if (a.endTrial) c.trialEnds = null;
      // Setup help: the owner adds or removes it until it is invoiced.
      if (a.setupHelp !== undefined && !(c.setupHelp && c.setupHelp.invoiceId)) {
        const price = a.setupHelpPrice != null && a.setupHelpPrice !== '' ? Math.max(0, round2(num(a.setupHelpPrice, SETUP_HELP_PRICE))) : (c.setupHelp ? c.setupHelp.price : SETUP_HELP_PRICE);
        c.setupHelp = a.setupHelp ? { askedAt: (c.setupHelp && c.setupHelp.askedAt) || now().toISOString(), price, invoiceId: null } : null;
      }
      // A forgotten payment PIN: only the platform owner can clear it.
      if (a.resetPin) { delete c.paymentPin; delete c.pinFails; delete c.pinLockUntil; for (const s of Object.values(db.sessions)) delete s.payUnlockedUntil; }
      // The company's details and its admin login, edited by the platform owner.
      if (a.info) {
        const x = a.info;
        const name = str(x.name, 80);
        if (!name) fail('Enter the company name.');
        const slug = slugify(x.slug || c.slug);
        if (!slug || slug.length < 3) fail('Choose a booking link name of at least 3 letters.');
        if (db.companies.some((o) => o !== c && o.slug === slug)) fail('That booking link name is taken. Choose another.');
        const email = str(x.email, 120).toLowerCase();
        if (email && !emailOk(email)) fail('Enter a valid company email.');
        const admin = db.users.find((u) => u.companyId === c.id && u.role === 'admin');
        const adminEmail = str(x.adminEmail, 120).toLowerCase();
        if (admin) {
          if (!str(x.adminName, 80)) fail("Enter the company admin's name.");
          if (!emailOk(adminEmail)) fail("Enter the company admin's email.");
          if (db.users.some((u) => u !== admin && u.email === adminEmail && (u.role !== 'customer' || u.companyId === c.id))) fail('Another login already uses that email.');
          admin.name = str(x.adminName, 80);
          if (admin.email !== adminEmail) admin.email = adminEmail;
        }
        Object.assign(c, { name, slug, email, phone: str(x.phone, 30), tagline: str(x.tagline, 120), ...(/^#[0-9a-f]{6}$/i.test(x.color || '') ? { color: x.color } : {}), ...(str(x.timezone, 40) ? { timezone: str(x.timezone, 40) } : {}) });
      }
      if (a.monthlyFee != null && a.monthlyFee !== '') c.monthlyFee = Math.max(0, round2(num(a.monthlyFee, c.monthlyFee)));
      if (a.textsIncluded !== undefined) {
        if (a.textsIncluded === '' || a.textsIncluded === null) delete c.textsIncluded;
        else { const n = Math.round(num(a.textsIncluded, -1)); if (n < 0 || n > 100000) fail('Texts per month must be between 0 and 100,000.'); c.textsIncluded = n; }
      }
      if (a.giftPacks) {
        const n = Math.round(num(a.giftPacks, 0));
        if (n < 1 || n > 20) fail('Give between 1 and 20 free packs.');
        buyTexts(c, n, ctx.user.name, false, true);
      }
      if (a.status) {
        if (!['active', 'suspended'].includes(a.status)) fail('Unknown status.');
        c.status = a.status;
        if (a.status === 'suspended') for (const [tok, s] of Object.entries(db.sessions)) {
          const u = findUser(s.userId); if (u && u.companyId === c.id) delete db.sessions[tok];
        }
      }
      return pubCompany(c);
    });
    // ---- Nationwide booking site (booking.limorelay.com) ----------------------
    // LimoRelay's own booking company: it has no cars. Each booking goes to a
    // member company serving the pickup city (taking turns), which keeps the
    // fare less LimoRelay's commission. If none takes it, LimoRelay's dispatch
    // and the owner get an urgent alert.
    const houseCo = () => db.companies.find((c) => c.house);
    function nationalView() {
      const c = houseCo();
      if (!c) return { set: false, commission: 12.5, answerMin: 15 };
      const admin = db.users.find((u) => u.companyId === c.id && u.role === 'admin');
      const cfg = acfg(c), mine = db.trips.filter((t) => t.companyId === c.id);
      const cities = [...new Set(db.companies.filter(isMember).flatMap((x) => x.network.cities || []))].sort();
      return { set: true, id: c.id, slug: c.slug, name: c.name, phone: c.phone, email: c.email, status: c.status, adminName: admin ? admin.name : '', adminEmail: admin ? admin.email : '',
        commission: round2(100 - cfg.ratePct), answerMin: cfg.answerMin, bookings: mine.filter((t) => t.status !== 'cancelled').length,
        urgent: mine.filter((t) => t.needsDriver && t.needsDriver.urgent && t.status === 'confirmed').length, cities };
    }
    def('owner.national', ['owner'], false, () => nationalView());
    def('owner.saveNational', ['owner'], true, async (ctx, a) => {
      const pct = num(a.commission, 12.5);
      if (!(pct >= 0 && pct <= 50)) fail('Set the commission between 0% and 50%.');
      const answerMin = Math.round(num(a.answerMin, 15));
      if (!(answerMin >= 5 && answerMin <= 240)) fail('Give companies 5 to 240 minutes to answer.');
      let c = houseCo(), link = '';
      if (!c) {
        const adminEmail = str(a.adminEmail, 120).toLowerCase();
        if (!str(a.adminName, 80)) fail('Enter the name of the person who runs LimoRelay dispatch.');
        if (!emailOk(adminEmail)) fail('Enter the email for the LimoRelay dispatch login.');
        if (loginTaken(adminEmail)) fail('That email already has a login. Use another email for LimoRelay dispatch.');
        const slug = slugify(a.slug || 'nationwide');
        if (db.companies.some((x) => x.slug === slug)) fail('That booking link name is taken. Choose another.');
        c = makeCompany({ name: str(a.name, 80) || 'LimoRelay', slug, plan: 'free', monthlyFee: 0, email: adminEmail, phone: str(a.phone, 30), tagline: 'Chauffeured cars in cities across the US', color: '#14161b', timezone: 'America/Los_Angeles', status: 'active' });
        c.house = true; c.setup = {}; c.refPrefix = 'LRN';
        c.network.joined = true; c.network.cities = [];
        c.dispatch = { ...DEFAULT_DISPATCH, autoAssign: false };
        db.companies.push(c);
        const u = { id: id('usr'), role: 'admin', companyId: c.id, name: str(a.adminName, 80), email: adminEmail, phone: c.phone, active: true, createdAt: now().toISOString() };
        db.users.push(u);
        link = sendWelcome(c, u);
      }
      c.network.auto = { ...acfg(c), on: true, noDriver: true, lastCallHours: 0, postToBoard: false, partners: [], ratePct: round2(100 - pct), answerMin };
      return { ...nationalView(), emailOn: !!live.email, loginLink: link && !live.email ? link : '' };
    });
    def('owner.textPlan', ['owner'], false, () => textPlan());
    def('owner.saveTextPlan', ['owner'], true, (ctx, a) => {
      const n = (k, lo, hi, label) => { const v = num(a[k], NaN); if (!(v >= lo && v <= hi)) fail(`${label} must be between ${lo} and ${hi}.`); return v; };
      const cur = textPlan();
      const plans = { ...cur.plans };
      for (const k of Object.keys(PLANS)) if (a.plans && a.plans[k] !== undefined && a.plans[k] !== '') { const v = Math.round(num(a.plans[k], NaN)); if (!(v >= 0 && v <= 100000)) fail(`${PLANS[k].label} texts per month must be between 0 and 100000.`); plans[k] = v; }
      const keep = (k) => (a[k] === undefined || a[k] === '' ? cur[k] : a[k]);
      a = { ...a, packSize: keep('packSize'), packPrice: keep('packPrice'), warnPct: keep('warnPct'), perText: keep('perText') };
      db.textPlan = { plans, included: a.included !== undefined ? Math.round(n('included', 0, 100000, 'Texts per month')) : cur.included, packSize: Math.round(n('packSize', 50, 100000, 'Pack size')), packPrice: round2(n('packPrice', 0, 10000, 'Pack price')), warnPct: Math.round(n('warnPct', 50, 99, 'Warning point')),
        payAsYouGo: a.payAsYouGo === undefined ? cur.payAsYouGo : !!a.payAsYouGo, perText: Math.round(n('perText', 0, 10, 'Price per text') * 10000) / 10000 };
      return textPlan();
    });
    def('owner.invoices', ['owner'], false, () => db.invoices.slice().sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map((i) => ({ ...clone(i), companyName: (findCompany(i.companyId) || {}).name })));
    // ---- Membership billing: each company pays LimoRelay for its plan ---------
    // Invoices are made on the 1st of each month (and the day a free trial
    // ends). A company with a card on file is charged automatically; the others
    // get an email with a link to pay.
    const companyAdmins = (c) => db.users.filter((u) => u.companyId === c.id && u.role === 'admin' && u.active !== false);
    const billingCfg = () => ({ autoBill: false, ...(db.billing || {}) });
    function chargeInvoice(inv, c) {
      if (inv.status !== 'open' || !c.billingCard || inv.total <= 0) return;
      if (inv.charge && inv.charge.status === 'pending') return;
      if (payMode === 'demo') {
        const bad = c.billingCard.last4 === '0341';
        inv.charge = { id: id('ich'), status: bad ? 'failed' : 'paid', at: now().toISOString(), last4: c.billingCard.last4, ...(bad ? { error: 'Card declined' } : { ref: `demo_${randomId(5)}` }) };
        if (!bad) { inv.status = 'paid'; inv.paidAt = now().toISOString(); inv.paidBy = `${c.billingCard.brand} ending ${c.billingCard.last4}`; }
        else billingMail(c, 'billing', `we couldn't charge your card ending ${c.billingCard.last4} for LimoRelay invoice ${inv.number} ($${money(inv.total)}). Please add another card under My account, Membership, at ${siteUrl()}#account.`);
      } else if (payMode === 'stripe' && c.billingCard.stripe) {
        inv.charge = { id: id('ich'), status: 'pending', at: now().toISOString(), last4: c.billingCard.last4 };
      }
    }
    function billingMail(c, kind, body) { for (const u of companyAdmins(c)) mailUser(u, null, kind, `Hello ${u.name.split(' ')[0]}, ${body} Questions? Reply to this email or write to ${PLATFORM_EMAIL}.`); }
    function billCompanies(period, trialAt) {
      const made = [];
      for (const c of db.companies) {
        if (c.status !== 'active' || c.house) continue;
        if (db.invoices.some((i) => i.companyId === c.id && i.period === period)) continue;
        // Old free trials: nothing is billed until it ends.
        if (inTrial(c, trialAt || `${period}-28`)) continue;
        const items = [];
        if (!(c.monthlyFee > 0)) { /* Free plan: only text packs are billed. */ }
        else if (c.billing === 'yearly') {
          // One invoice covers 12 months for the price of 10.
          if (!(c.paidThrough && c.paidThrough >= period)) {
            const through = addMonths(`${period}-15T12:00:00Z`, 11).slice(0, 7);
            items.push({ label: `${PLANS[c.plan].label} plan, yearly ${period} to ${through} (2 months free)`, amount: round2(c.monthlyFee * YEARLY_MONTHS) });
            c.paidThrough = through;
          }
          if (!c.setupBilled) c.setupBilled = true;
        } else {
          items.push({ label: `${PLANS[c.plan].label} plan, ${period}`, amount: c.monthlyFee });
          c.setupBilled = true;
        }
        // Texts used in earlier months, past the free ones (pay as you go).
        const tp = textPlan(), tx = texts(c);
        const used = (tx.past || []).filter((m) => m.billable > 0 && !m.invoiceId && m.month < period);
        for (const m of used.slice().reverse()) items.push({ label: `${m.billable.toLocaleString('en-US')} text${m.billable === 1 ? '' : 's'} used in ${m.month} at $${tp.perText} each`, amount: round2(m.billable * tp.perText) });
        const help = c.setupHelp && !c.setupHelp.invoiceId && c.setupHelp.price > 0 ? c.setupHelp : null;
        if (help) items.push({ label: 'Setup help, one time: we loaded your cars, rates and customers', amount: help.price });
        const packs = ((c.texts && c.texts.packs) || []).filter((p) => !p.invoiceId && !p.free && p.price > 0);
        for (const p of packs.slice().reverse()) items.push({ label: `${p.texts} extra texts, bought ${p.at.slice(0, 10)}${p.auto ? ' (automatic)' : ''}`, amount: p.price });
        const total = round2(items.reduce((sum, i) => sum + i.amount, 0));
        // Under 50 cents (the smallest card charge) waits and goes on a later invoice.
        if (!items.length || total < 0.5) continue;
        const inv = { id: id('inv'), number: `INV-${period.replace('-', '')}-${String(db.seq.inv).padStart(3, '0')}`, companyId: c.id, period, items, total, status: 'open', createdAt: now().toISOString(), paidAt: null };
        for (const p of packs) p.invoiceId = inv.id;
        for (const m of used) m.invoiceId = inv.id;
        if (help) help.invoiceId = inv.id;
        db.invoices.push(inv); made.push(inv);
        chargeInvoice(inv, c);
        if (inv.status === 'open' && !(inv.charge && inv.charge.status === 'failed')) {
          billingMail(c, 'planinvoice', inv.charge && inv.charge.status === 'pending'
            ? `your LimoRelay invoice ${inv.number} for $${money(inv.total)} is ready. We're charging your card ending ${c.billingCard.last4}, so there's nothing to do.`
            : `your LimoRelay invoice ${inv.number} for $${money(inv.total)} is ready. Pay it or add a card for automatic payments under My account, Membership, at ${siteUrl()}#account.`);
        }
      }
      return made;
    }
    def('owner.runBilling', ['owner'], true, (ctx, a) => {
      const period = /^\d{4}-\d{2}$/.test(a.period || '') ? a.period : monthKey(now());
      return { created: billCompanies(period).length, period };
    });
    def('owner.billingSettings', ['owner'], true, (ctx, a) => {
      db.billing = { ...billingCfg(), autoBill: a.autoBill !== false };
      return billingCfg();
    });
    def('owner.billingInfo', ['owner'], false, () => ({ ...billingCfg(), payMode }));
    const memberInv = (i) => ({ id: i.id, number: i.number, period: i.period, items: clone(i.items), total: i.total, status: i.status, createdAt: i.createdAt, paidAt: i.paidAt, paidBy: i.paidBy || '', charge: i.charge ? { status: i.charge.status, error: i.charge.error || '', last4: i.charge.last4 || '' } : null });
    // The company admin's view of their own LimoRelay membership.
    def('company.membership', ['admin'], false, (ctx) => {
      payGate(ctx.user, ctx.token);
      const c = ctx.company, k = c.billingCard;
      return {
        ...planInfo(c), payMode, cardsOn: payMode === 'demo' || payMode === 'stripe', autoBill: billingCfg().autoBill,
        card: k ? { brand: k.brand, last4: k.last4, exp: k.exp, savedAt: k.savedAt } : null,
        invoices: db.invoices.filter((i) => i.companyId === c.id).sort((x, y) => y.createdAt.localeCompare(x.createdAt)).map(memberInv),
      };
    });
    // Demo only: the live site saves cards and takes payment on Stripe's page.
    def('company.saveBillingCard', ['admin'], true, (ctx, a) => {
      payGate(ctx.user, ctx.token);
      if (payMode !== 'demo') fail(payMode === 'stripe' ? 'Your card is saved on a secure Stripe page. Reload and try again.' : "Card payments aren't set up yet.");
      ctx.company.billingCard = demoCard(a, ctx.user.name);
      for (const inv of db.invoices.filter((i) => i.companyId === ctx.company.id && i.status === 'open')) { delete inv.charge; chargeInvoice(inv, ctx.company); }
      return { ok: true };
    });
    def('company.payInvoice', ['admin'], true, (ctx, a) => {
      payGate(ctx.user, ctx.token);
      if (payMode !== 'demo') fail(payMode === 'stripe' ? 'Payments open a secure Stripe page. Reload and tap Pay again.' : "Card payments aren't set up yet.");
      const inv = db.invoices.find((i) => i.id === a.id && i.companyId === ctx.company.id);
      if (!inv) fail('Invoice not found.', 404);
      if (inv.status === 'paid') fail('This invoice is already paid.');
      const k = demoCard(a, ctx.user.name);
      if (k.last4 === '0341') fail('Card declined. Try another card.');
      Object.assign(inv, { status: 'paid', paidAt: now().toISOString(), paidBy: `${k.brand} ending ${k.last4}` });
      return memberInv(inv);
    });
    // Master login and payment PIN.
    def('company.payLock', ['admin'], false, (ctx) => payLockState(ctx.user, ctx.token));
    const pinOk = (pin) => /^\d{4,6}$/.test(String(pin || ''));
    async function pinMatches(c, pin) { return !!c.paymentPin && (await hashPw(String(pin || ''), c.paymentPin.salt)) === c.paymentPin.hash; }
    function openPayments(ctx) { const s = db.sessions[ctx.token]; if (s) s.payUnlockedUntil = new Date(now().getTime() + PIN_OPEN_MIN * 6e4).toISOString(); }
    async function checkPin(ctx, pin) {
      const c = ctx.company;
      if (c.pinLockUntil && c.pinLockUntil > now().toISOString()) fail(`Too many wrong PINs. Try again after ${fmtLocal(c.pinLockUntil, c)}.`, 429);
      if (await pinMatches(c, pin)) { delete c.pinFails; delete c.pinLockUntil; return; }
      c.pinFails = (c.pinFails || 0) + 1;
      if (c.pinFails >= PIN_TRIES) {
        c.pinFails = 0; c.pinLockUntil = new Date(now().getTime() + PIN_LOCK_MIN * 6e4).toISOString();
        ctx.dirty = true; save(db);
        fail(`Too many wrong PINs. Payments are locked for ${PIN_LOCK_MIN} minutes.`, 429);
      }
      ctx.dirty = true; save(db);
      fail(`Wrong PIN. ${PIN_TRIES - c.pinFails} ${PIN_TRIES - c.pinFails === 1 ? 'try' : 'tries'} left.`, 400);
    }
    async function checkPassword(ctx, pw) {
      const c = ctx.company, u = ctx.user;
      if (c.pinLockUntil && c.pinLockUntil > now().toISOString()) fail(`Too many wrong tries. Try again after ${fmtLocal(c.pinLockUntil, c)}.`, 429);
      if (u.passHash && (await hashPw(String(pw || ''), u.salt)) === u.passHash) { delete c.pinFails; delete c.pinLockUntil; return; }
      c.pinFails = (c.pinFails || 0) + 1;
      if (c.pinFails >= PIN_TRIES) { c.pinFails = 0; c.pinLockUntil = new Date(now().getTime() + PIN_LOCK_MIN * 6e4).toISOString(); save(db); fail(`Too many wrong tries. Payments are locked for ${PIN_LOCK_MIN} minutes.`, 429); }
      save(db);
      fail('That password is not right.', 400);
    }
    def('company.setPayPin', ['admin'], true, async (ctx, a) => {
      const c = ctx.company;
      if (!isMaster(ctx.user)) fail('Only the master login can set the payment PIN.', 403);
      if (!pinOk(a.pin)) fail('Choose a PIN of 4 to 6 digits.');
      // Forgot the PIN: the master proves who they are with their login password.
      if (c.paymentPin && a.password != null) await checkPassword(ctx, a.password);
      else if (c.paymentPin) await checkPin(ctx, a.current);
      const salt = randomId(8);
      c.paymentPin = { salt, hash: await hashPw(String(a.pin), salt), setAt: now().toISOString(), by: ctx.user.name };
      openPayments(ctx);
      return payLockState(ctx.user, ctx.token);
    });
    def('company.unlockPayments', ['admin'], true, async (ctx, a) => {
      if (!isMaster(ctx.user)) fail('Only the master login can open payment settings.', 403);
      if (!ctx.company.paymentPin) fail('Set a payment PIN first.');
      await checkPin(ctx, a.pin);
      openPayments(ctx);
      return payLockState(ctx.user, ctx.token);
    });
    def('company.lockPayments', ['admin'], true, (ctx) => {
      const s = db.sessions[ctx.token]; if (s) delete s.payUnlockedUntil;
      return payLockState(ctx.user, ctx.token);
    });
    // The master hands the master login to another admin. The PIN is cleared
    // so the new master chooses their own.
    def('dispatch.makeMaster', ['admin'], true, (ctx, a) => {
      const c = ctx.company;
      payGate(ctx.user, ctx.token);
      const to = db.users.find((u) => u.id === a.id && u.companyId === c.id && u.role === 'admin' && u.active !== false);
      if (!to) fail('Only an active admin can be the master login.');
      if (to === ctx.user) fail('You are already the master login.');
      c.masterId = to.id;
      delete c.paymentPin; delete c.pinFails; delete c.pinLockUntil;
      for (const s of Object.values(db.sessions)) delete s.payUnlockedUntil;
      return { masterId: to.id };
    });
    // Runs from the server clock: invoices on the 1st and when a trial ends,
    // and a reminder 3 days before a trial ends for companies with no card.
    function billingTick() {
      let changed = false;
      const today = now().toISOString().slice(0, 10);
      if (billingCfg().autoBill && billCompanies(monthKey(now()), today).length) changed = true;
      for (const c of db.companies) {
        if (c.status !== 'active' || !c.trialEnds || c.billingCard || c.trialReminded === c.trialEnds) continue;
        const days = (new Date(c.trialEnds + 'T12:00:00Z').getTime() - new Date(today + 'T12:00:00Z').getTime()) / 864e5;
        if (days > 3 || days < 0) continue;
        c.trialReminded = c.trialEnds;
        const fee = c.billing === 'yearly' ? `$${money(c.monthlyFee * YEARLY_MONTHS)} a year` : `$${money(c.monthlyFee)} a month`;
        if (!(c.monthlyFee > 0)) continue;
        billingMail(c, 'billing', `your free LimoRelay trial for ${c.name} ends on ${c.trialEnds}. To keep going without a break, add a card under My account, Membership, at ${siteUrl()}#account. Your ${PLANS[c.plan].label} plan is ${fee}.`);
        changed = true;
      }
      return changed;
    }
    def('owner.markInvoice', ['owner'], true, (ctx, a) => {
      const inv = db.invoices.find((i) => i.id === a.id);
      if (!inv) fail('Invoice not found.', 404);
      inv.status = a.paid === false ? 'open' : 'paid';
      inv.paidAt = inv.status === 'paid' ? now().toISOString() : null;
      return clone(inv);
    });

    // ---- Dispatcher ---------------------------------------------------------
    const SHORT_SESSION_H = 12, LONG_SESSION_DAYS = 90;
    async function call(token, method, args) {
      const m = M[method];
      if (!m) throw new ApiError('Unknown action.', 404);
      await ensure();
      // A page or phone app opened before the rename still sends the old name.
      if (args && typeof args === 'object') { const j = JSON.stringify(args); if (j && j.includes('"22 PAX Mini Bus"')) args = JSON.parse(j.split('"22 PAX Mini Bus"').join('"Mini Bus"')); }
      const ctx = { token, user: null, company: null, dirty: false };
      if (m.roles !== 'public') {
        const s = token && db.sessions[token];
        // "Keep me signed in" off: the sign-in ends after 12 hours without use; on: after 90 days.
        if (s && now().getTime() - new Date(s.seen || s.at).getTime() > (s.remember === false ? SHORT_SESSION_H * 3600e3 : LONG_SESSION_DAYS * 864e5)) { delete db.sessions[token]; save(db); throw new ApiError('Please sign in again.', 401); }
        if (s) s.seen = now().toISOString();
        const u = s && findUser(s.userId);
        if (!u || u.active === false) throw new ApiError('Please sign in again.', 401);
        ctx.user = u;
        ctx.company = u.companyId ? findCompany(u.companyId) : null;
        if (ctx.company && ctx.company.status !== 'active') throw new ApiError(`${ctx.company.name}'s account is paused.`, 403);
        if (m.roles !== 'any' && !m.roles.includes(u.role)) throw new ApiError("Your login can't do that.", 403);
        if (u.role === 'dispatcher' && PERM_OF[method] && !staffPerms(u)[PERM_OF[method]]) throw new ApiError(`Your access level doesn't include “${STAFF_PERMS[PERM_OF[method]].label.toLowerCase()}”. Ask your company admin.`, 403);
      }
      if (ctx.company && sweepDispatch(ctx.company)) ctx.dirty = true;
      const result = await m.fn(ctx, args || {});
      if (m.write) { if (ctx.company) sweepDispatch(ctx.company, true); syncFarmouts(); }
      if (m.write || ctx.dirty) { syncCredits(); meterTexts(); save(db); }
      return result;
    }

    // ---- Demo data ----------------------------------------------------------
    // A real business starts empty with just the platform owner's login.
    async function seedBlank() {
      const o = opts.owner || {};
      if (!o.email || !o.password) throw new Error('Set the owner email and password before the first start.');
      db = { version: SCHEMA_VERSION, seq: {}, sample: false, companies: [], users: [], vehicles: [], trips: [], messages: [], invoices: [], maintenance: [], expenses: [], timeOff: [], payouts: [], farmouts: [], netMessages: [], netPosts: [], accounts: [], clientInvoices: [], quotes: [], sessions: {} };
      const u = { id: id('usr'), role: 'owner', companyId: null, name: str(o.name, 80) || 'Platform owner', email: str(o.email, 120).toLowerCase(), phone: '', active: true, createdAt: now().toISOString() };
      await setPassword(u, o.password);
      db.users.push(u);
      return db;
    }
    // Drawn stand-in portraits for the sample chauffeurs (real ones upload a photo).
    function sampleFace(bg, skin, hair, suit, long) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="${bg}"/>`
        + (long ? `<path d="M34 58c0-22 11-34 26-34s26 12 26 34v26H34z" fill="${hair}"/>` : '')
        + `<path d="M18 120c2-24 18-36 42-36s40 12 42 36z" fill="${suit}"/><path d="M50 84l10 18 10-18z" fill="#f4f4f4"/><path d="M58 88l2 14 2-14z" fill="#2b2f38"/>`
        + `<rect x="52" y="68" width="16" height="18" rx="6" fill="${skin}"/><ellipse cx="60" cy="54" rx="19" ry="22" fill="${skin}"/>`
        + `<path d="M40 52c0-16 9-24 20-24s20 8 20 24c-4-8-10-12-20-12s-16 4-20 12z" fill="${hair}"/></svg>`;
      return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }
    async function seed() {
      if (opts.blank) return seedBlank();
      db = { version: SCHEMA_VERSION, seq: {}, companies: [], users: [], vehicles: [], trips: [], messages: [], invoices: [], maintenance: [], expenses: [], timeOff: [], payouts: [], farmouts: [], netMessages: [], netPosts: [], accounts: [], clientInvoices: [], sessions: {} };
      const t0 = now();
      const base = new Date(Math.round(t0.getTime() / (5 * 60000)) * 5 * 60000);
      const at = (mins) => new Date(base.getTime() + mins * 60000).toISOString();
      const day = (d) => new Date(base.getTime() + d * 86400000).toISOString().slice(0, 10);
      const PW = 'demo1234';
      const mkUser = async (o) => { const u = { id: id('usr'), active: true, createdAt: at(-60 * 24 * 40), ...o }; await setPassword(u, PW); db.users.push(u); return u; };
      const mkDriver = (o) => mkUser({ role: 'driver', payType: 'percent', payRate: 35, available: true, ...o });
      const mkCo = (o) => { const c = { id: id('co'), status: 'active', setupBilled: true, nextRef: 1000, rates: clone(DEFAULT_RATES), pricing: clone(DEFAULT_PRICING), flight: clone(DEFAULT_FLIGHT), network: { joined: true, areas: '', about: o.tagline || '', read: {} }, createdAt: at(-60 * 24 * 75), ...o }; db.companies.push(c); return c; };
      const mkVeh = (c, o) => { const v = { id: id('veh'), companyId: c.id, status: 'active', active: true, serviceEvery: 5000, registrationExp: day(240), insuranceExp: day(150), inspectionExp: day(200), ...o }; v.active = v.status === 'active'; db.vehicles.push(v); return v; };
      const mnt = (v, o) => db.maintenance.push({ id: id('mnt'), companyId: v.companyId, vehicleId: v.id, by: 'Nadia Hassan', vendor: '', notes: '', ...o });

      await mkUser({ role: 'owner', companyId: null, name: 'Platform Owner', email: 'owner@demo.com', phone: '' });

      const cap = mkCo({ slug: 'carina', name: 'Carina Ride', tagline: 'Chauffeured cars across Seattle, the Eastside and all three airports', color: '#7a2433', phone: '(206) 555-0147', email: 'book@carina.demo', plan: 'free', monthlyFee: 0, setupFee: 0, billing: 'monthly', refPrefix: 'CR', timezone: 'America/Los_Angeles' });
      cap.pricing.peakDates = [
        { id: id('peak'), date: day(3), label: 'Marathon weekend', pct: 25 },
        { id: id('peak'), date: `${base.getFullYear()}-12-31`, label: "New Year's Eve", pct: 50 },
      ];
      cap.pricing.promos = [
        { id: id('promo'), code: 'WELCOME10', type: 'percent', value: 10, active: true, expires: '', maxUses: 0, uses: 4 },
        { id: id('promo'), code: 'PROM25', type: 'amount', value: 25, active: true, expires: day(60), maxUses: 50, uses: 7 },
      ];
      const sClass = mkVeh(cap, { name: 'Cadillac CT6', type: 'Sedan', capacity: 3, plate: 'WA 4417', color: 'Black', year: 2020, vin: '1G6KB5RS4LU184417', odometer: 38210, lastServiceOdometer: 35400 });
      const esc = mkVeh(cap, { name: 'Lincoln Navigator', type: 'SUV', capacity: 6, plate: 'WA 8820', color: 'Black', year: 2024, vin: '5LMJJ3LT2REL08820', odometer: 21480, lastServiceOdometer: 20100, insuranceExp: day(12) });
      const yuk = mkVeh(cap, { name: 'Lincoln Navigator', type: 'SUV', capacity: 6, plate: 'WA 3091', color: 'Black', year: 2022, vin: '5LMJJ2LT8NEL03091', odometer: 61950, lastServiceOdometer: 56700, inspectionExp: day(-4) });
      const str8 = mkVeh(cap, { name: 'Ford Transit', type: 'Business Van', capacity: 10, plate: 'WA 1200', color: 'Black', year: 2023, vin: '1FBAX2CG5PKA01200', odometer: 74300, lastServiceOdometer: 71000 });
      const spr = mkVeh(cap, { name: 'Sprinter or Transit', type: 'Sprinter Van', capacity: 14, plate: 'WA 7764', color: 'Black', year: 2023, vin: 'W1W4EBHY3PT127764', odometer: 44820, lastServiceOdometer: 40100 });
      db.vehiclePhotos = db.vehiclePhotos || {};
      for (const v of [sClass, esc, str8, spr]) db.vehiclePhotos[v.id] = samplePhoto(SAMPLE_PHOTO_OF[v.vin]);
      const c300 = mkVeh(cap, { name: 'Cadillac CT6', type: 'Sedan', capacity: 3, plate: 'WA 5512', color: 'Silver', year: 2020, vin: '1G6KA5RS3LU105512', odometer: 98400, lastServiceOdometer: 95600, status: 'maintenance' });
      mnt(sClass, { date: day(-40), kind: 'Oil change', odometer: 35400, cost: 189, vendor: 'Mercedes-Benz of Seattle' });
      mnt(yuk, { date: day(-75), kind: 'Scheduled service', odometer: 56700, cost: 640, vendor: 'Lithia GMC Renton' });
      mnt(yuk, { date: day(-12), kind: 'Tires', odometer: 61200, cost: 1180, vendor: 'Tire Rack install', notes: 'Four new all-season tires' });
      mnt(spr, { date: day(-55), kind: 'Oil change', odometer: 40100, cost: 245, vendor: 'Mercedes-Benz Vans of Seattle' });
      mnt(c300, { date: day(-1), kind: 'Repair', odometer: 98400, cost: 2350, vendor: 'Cadillac of Bellevue', notes: 'Transmission service, back on Friday' });
      mnt(esc, { date: day(-20), kind: 'Detailing', odometer: 21200, cost: 160, vendor: 'Prestige Detail' });
      // Money tab samples: monthly costs and a few one-off expenses and income.
      const mny = (o) => db.expenses.push({ id: id('mny'), companyId: cap.id, createdAt: at(-60 * 24 * 100), by: 'Nadia Hassan', vendor: '', note: '', vehicleId: '', paidWith: 'Card', repeat: '', until: '', ...o });
      mny({ type: 'expense', category: 'Insurance', amount: 1450, date: day(-118), vendor: 'Progressive Commercial', repeat: 'monthly', paidWith: 'Bank transfer' });
      mny({ type: 'expense', category: 'Vehicle payment or lease', amount: 980, date: day(-110), vendor: 'Ford Credit', vehicleId: spr.id, repeat: 'monthly', paidWith: 'Bank transfer' });
      mny({ type: 'expense', category: 'Phone and internet', amount: 140, date: day(-115), vendor: 'T-Mobile Business', repeat: 'monthly' });
      mny({ type: 'expense', category: 'Fuel', amount: 92.4, date: day(-3), vendor: 'Costco Gas', vehicleId: yuk.id });
      mny({ type: 'expense', category: 'Fuel', amount: 118.75, date: day(-9), vendor: 'Shell', vehicleId: spr.id });
      mny({ type: 'expense', category: 'Car wash and detailing', amount: 45, date: day(-6), vendor: 'Brown Bear Car Wash', vehicleId: esc.id });
      mny({ type: 'expense', category: 'Airport fees', amount: 210, date: day(-14), vendor: 'Port of Seattle', note: 'Monthly ground transport trip fees' });
      mny({ type: 'expense', category: 'Marketing and ads', amount: 300, date: day(-17), vendor: 'Google Ads' });
      mny({ type: 'income', category: 'Rides paid outside the app', amount: 260, date: day(-8), vendor: 'Cash job', note: 'Wedding shuttle, paid in cash', paidWith: 'Cash' });

      await mkUser({ role: 'admin', companyId: cap.id, name: 'Nadia Hassan', email: 'dispatch@carina.demo', phone: '(206) 555-0147' });
      // A night-shift dispatcher on the standard access level (everything but reports).
      await mkUser({ role: 'dispatcher', companyId: cap.id, name: 'Omar Haddad', email: 'nights@carina.demo', phone: '(206) 555-0149' });
      const marcus = await mkDriver({ companyId: cap.id, name: 'Marcus Bell', photo: sampleFace('#c9d6ea', '#8d5a3b', '#1d1612', '#1f2a44'), email: 'marcus@carina.demo', phone: '(206) 555-0181', vehicleId: sClass.id, licenseNumber: 'WA-B4471920', licenseExp: day(410), permitExp: day(190), hireDate: day(-900), payType: 'percent', payRate: 35 });
      const elena = await mkDriver({ companyId: cap.id, name: 'Elena Ruiz', photo: sampleFace('#ead9c9', '#d9a77f', '#3a2418', '#2b2f38', true), email: 'elena@carina.demo', phone: '(206) 555-0119', vehicleId: spr.id, licenseNumber: 'WA-T88213004', licenseExp: day(700), permitExp: day(320), hireDate: day(-420), payType: 'hourly', payRate: 28 });
      const tom = await mkDriver({ companyId: cap.id, name: 'Tom Okafor', photo: sampleFace('#d4e4d8', '#5c3a26', '#141010', '#22262e'), email: 'tom@carina.demo', phone: '(206) 555-0133', vehicleId: esc.id, licenseNumber: 'WA-O5521980', licenseExp: day(250), permitExp: day(19), hireDate: day(-200), payType: 'percent', payRate: 32 });
      const sam = await mkDriver({ companyId: cap.id, name: 'Sam Whitfield', email: 'sam@carina.demo', phone: '(206) 555-0166', vehicleId: str8.id, available: false, licenseNumber: 'WA-W2209381', licenseExp: day(90), permitExp: day(-6), hireDate: day(-1500), payType: 'perTrip', payRate: 60 });
      const jane = await mkUser({ role: 'customer', companyId: cap.id, name: 'Jane Porter', email: 'jane@demo.com', phone: '(206) 555-0102' });
      jane.prefs = { temp: 'cool', music: 'soft', quiet: true, signName: 'J. Porter' };
      const robert = await mkUser({ role: 'customer', companyId: cap.id, name: 'Robert Chen', email: 'robert@demo.com', phone: '(206) 555-0190' });
      const priya = await mkUser({ role: 'customer', companyId: cap.id, name: 'Priya Shah', email: 'travel@acme.demo', phone: '(206) 555-0175', account: 'Acme Corp', discountPct: 10, notes: 'Corporate account, invoice monthly' });

      const sum = mkCo({ slug: 'summit', name: 'Summit Black Car', tagline: 'Denver airport and mountain transfers', color: '#24584a', phone: '(303) 555-0120', email: 'rides@summit.demo', plan: 'free', monthlyFee: 0, setupFee: 0, billing: 'monthly', refPrefix: 'SUM', timezone: 'America/Denver' });
      const sub = mkVeh(sum, { name: 'Chevrolet Suburban', type: 'SUV', capacity: 6, plate: 'CO 552-KRT', color: 'Black', year: 2023, odometer: 30500, lastServiceOdometer: 28000 });
      mkVeh(sum, { name: 'Lincoln Aviator', type: 'Sedan', capacity: 3, plate: 'CO 118-LMV', color: 'Grey', year: 2022, odometer: 41200, lastServiceOdometer: 40000 });
      await mkUser({ role: 'admin', companyId: sum.id, name: 'Greg Lindqvist', email: 'dispatch@summit.demo', phone: '(303) 555-0120' });
      const ana = await mkDriver({ companyId: sum.id, name: 'Ana Morales', photo: sampleFace('#e8d3dc', '#c68e66', '#2a1a12', '#1f2a44', true), email: 'ana@summit.demo', phone: '(303) 555-0144', vehicleId: sub.id, licenseExp: day(500), permitExp: day(300), hireDate: day(-300) });
      const kyle = await mkUser({ role: 'customer', companyId: sum.id, name: 'Kyle Dunn', email: 'kyle@demo.com', phone: '(720) 555-0108' });

      const trip = (c, cust, b, state) => {
        const t = newTrip(c, { service: 'transfer', hours: 3, passengers: 1, vehicleType: 'Sedan', flight: '', notes: '', passengerName: '', passengerPhone: '', passengerEmail: '', childSeats: 0, meetGreet: false, stops: 0, ...b, flight: normFlight(b.flight) || '' }, cust, state.source || 'online', cust ? cust.name : 'Office');
        t.createdAt = at(state.createdMin || -60 * 24);
        t.history[0].at = t.createdAt;
        const tl = (k) => at((state.createdMin || -1440) + 30 + k * 20);
        if (state.driver) { t.driverId = state.driver.id; t.vehicleId = state.vehicle.id; t.status = 'assigned'; t.history.push({ at: tl(0), status: 'assigned', by: 'Nadia Hassan' }); }
        const steps = ['accepted', 'en_route', 'arrived', 'on_board', 'completed'];
        const target = state.status || t.status;
        for (const s of steps) {
          if (t.status === target) break;
          t.status = s;
          // Arrivals land a few minutes before pickup so on-time stats look real.
          const when = s === 'arrived' ? new Date(new Date(t.pickupAt).getTime() - (state.late ? -12 : 6) * 60000).toISOString()
            : s === 'en_route' ? new Date(new Date(t.pickupAt).getTime() - 35 * 60000).toISOString()
            : s === 'on_board' ? new Date(new Date(t.pickupAt).getTime() + 4 * 60000).toISOString()
            : s === 'completed' ? new Date(new Date(t.pickupAt).getTime() + ((t.price.minutes || 40) + 5) * 60000).toISOString() : tl(1);
          t.history.push({ at: when, status: s, by: state.driver ? state.driver.name : '' });
        }
        if (state.cancel) { t.status = 'cancelled'; t.history.push({ at: at(-600), status: 'cancelled', by: cust ? cust.name : 'Office' }); }
        if (state.paid) t.payment = { status: 'paid', method: state.paid, paidAt: at(state.paidMin || -60) };
        if (state.waitMin || state.tolls) { t.waitMin = state.waitMin || 0; t.tolls = state.tolls || 0; reprice(t); }
        if (state.rating) t.rating = { stars: state.rating[0], comment: state.rating[1] || '', at: t.pickupAt };
        if (state.declinedBy) t.history.push({ at: tl(0), status: 'declined', by: state.declinedBy.name });
        return t;
      };

      // History for pay, ratings and on-time figures
      const pastRoutes = [
        ['Fairmont Olympic Hotel, 411 University St, Seattle, WA', 'Seattle-Tacoma International Airport (SEA)', 'Sedan', jane, marcus, sClass, [5, 'Marcus was early and the car was spotless.']],
        ['10500 NE 8th St, Bellevue, WA', 'Benaroya Hall, 200 University St, Seattle, WA', 'SUV', robert, elena, yuk, [4, '']],
        ['Acme Corp, 1201 3rd Ave, Seattle, WA', 'Seattle-Tacoma International Airport (SEA)', 'SUV', priya, tom, esc, [5, 'Smooth ride to the airport.']],
        ['Pike Place Market, 85 Pike St', 'King Street Station, 303 S Jackson St', 'Sedan', robert, marcus, sClass, [5, '']],
        ['Four Seasons Hotel Seattle, 99 Union St', 'Paine Field Airport (PAE), Everett', 'Sprinter Van', priya, elena, spr, [3, 'Driver took a long route.']],
        ['4210 E Madison St, Seattle, WA', 'Chateau Ste. Michelle, 14111 NE 145th St, Woodinville, WA', 'SUV', jane, tom, esc, null],
        ['The Westin Bellevue, 600 Bellevue Way NE, Bellevue', 'Seattle-Tacoma International Airport (SEA)', 'Sedan', jane, marcus, sClass, [5, 'Always reliable.']],
      ];
      pastRoutes.forEach(([pu, dr, vt, cust, drv, veh, rating], i) => {
        trip(cap, cust, { pickup: pu, dropoff: dr, pickupAt: at(-60 * 24 * (i + 1) - 60 * (2 + i)), vehicleType: vt, passengers: 2 }, { createdMin: -60 * 24 * (i + 4), driver: drv, vehicle: veh, status: 'completed', paid: 'card', paidMin: -60 * 24 * (i + 1), rating, late: i === 4, tolls: i % 2 ? 0 : 6.5 });
      });

      trip(cap, robert, { pickup: '10500 NE 8th St, Bellevue, WA', dropoff: 'Benaroya Hall, 200 University St, Seattle, WA', pickupAt: at(-185), vehicleType: 'SUV', passengers: 4 }, { createdMin: -60 * 30, driver: elena, vehicle: yuk, status: 'completed', paid: 'card', paidMin: -120, rating: [5, 'Elena was wonderful.'] });
      trip(cap, priya, { service: 'hourly', hours: 4, pickup: 'Acme Corp, 1201 3rd Ave, Seattle, WA', dropoff: '', pickupAt: at(-35), vehicleType: 'SUV', passengers: 3, notes: 'Client meetings downtown. Bill to Acme corporate account.' }, { createdMin: -60 * 48, driver: tom, vehicle: esc, status: 'on_board', source: 'phone' });
      trip(cap, jane, { pickup: 'Seattle-Tacoma International Airport (SEA), baggage claim 12', dropoff: '4210 E Madison St, Seattle, WA', pickupAt: at(25), vehicleType: 'Sedan', passengers: 1, bags: 2, flight: 'AS 1342', meetGreet: true, signName: 'J. Porter', prefs: { temp: 'cool', music: 'soft', quiet: true }, notes: 'Meet at baggage claim with a name sign.' }, { createdMin: -60 * 26, driver: marcus, vehicle: sClass, status: 'en_route' });
      trip(cap, null, { pickup: 'The Edgewater Hotel, 2411 Alaskan Way, Seattle, WA', dropoff: 'The Woodmark Hotel, 1200 Carillon Point, Kirkland, WA', pickupAt: at(95), vehicleType: 'Sprinter Van', passengers: 12, stops: 1, stopList: ['St. James Cathedral, 804 9th Ave, Seattle, WA'], bags: 0, passengerName: 'David & Amara wedding party', passengerPhone: '(425) 555-0157', notes: 'Wedding guests. Water and ice on board.' }, { createdMin: -60 * 24 * 20, driver: elena, vehicle: spr, source: 'phone' });
      trip(cap, robert, { service: 'hourly', hours: 4, pickup: '10500 NE 8th St, Bellevue, WA', dropoff: '', pickupAt: at(150), vehicleType: 'Business Van', passengers: 8, notes: 'Anniversary dinner and city lights tour.' }, { createdMin: -60 * 10, declinedBy: sam });
      trip(cap, null, { pickup: 'Seattle-Tacoma International Airport (SEA), main terminal', dropoff: 'Four Seasons Hotel Seattle, 99 Union St', pickupAt: at(140), vehicleType: 'SUV', passengers: 2, passengerName: 'Mr. & Mrs. Alvarez', passengerPhone: '(206) 555-0193', flight: 'BA 293', childSeats: 1 }, { createdMin: -60 * 3, source: 'phone' });
      trip(cap, null, { pickup: 'Seattle-Tacoma International Airport (SEA), arrivals', dropoff: 'Hotel Max, 620 Stewart St', pickupAt: at(200), vehicleType: 'Sedan', passengers: 1, passengerName: 'Dr. Lena Okoye', passengerPhone: '(617) 555-0122', flight: 'AS 331' }, { createdMin: -60 * 7, source: 'phone' });
      trip(cap, null, { pickup: 'Inn at the Market, 86 Pine St, Seattle, WA', dropoff: 'Seattle-Tacoma International Airport (SEA), arrivals', pickupAt: at(150), vehicleType: 'Sedan', passengers: 1, passengerName: 'Michael Chen', passengerPhone: '(206) 555-0166', notes: 'Booked online. Auto-dispatch picks the driver.' }, { createdMin: -12 });
      trip(cap, jane, { pickup: '4210 E Madison St, Seattle, WA', dropoff: 'King Street Station, 303 S Jackson St, Seattle, WA', pickupAt: at(300), vehicleType: 'Sedan', passengers: 1 }, { createdMin: -40, driver: marcus, vehicle: sClass });
      trip(cap, priya, { pickup: 'Paine Field Airport (PAE), Everett', dropoff: 'Acme Corp, 1201 3rd Ave, Seattle, WA', pickupAt: at(60 * 24 + 120), vehicleType: 'SUV', passengers: 4, flight: 'AS 2207' }, { createdMin: -60 * 5, driver: marcus, vehicle: esc, status: 'accepted', source: 'phone' });
      trip(cap, jane, { pickup: '4210 E Madison St, Seattle, WA', dropoff: 'The Herbfarm, 14590 NE 145th St, Woodinville, WA', pickupAt: at(60 * 24 + 480), vehicleType: 'SUV', passengers: 4, notes: 'Dinner reservation at 7:30.' }, { createdMin: -30 });
      trip(cap, robert, { pickup: '10500 NE 8th St, Bellevue, WA', dropoff: 'Climate Pledge Arena, 334 1st Ave N', pickupAt: at(-60 * 24 * 2), vehicleType: 'SUV', passengers: 3 }, { createdMin: -60 * 24 * 4, cancel: true });

      // Four months of older trips so reports have something to show.
      {
        let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
        const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
        const spots = ['Fairmont Olympic Hotel, 411 University St, Seattle, WA', '10500 NE 8th St, Bellevue, WA', 'Pike Place Market, 85 Pike St', 'Four Seasons Hotel Seattle, 99 Union St', 'The Westin Bellevue, 600 Bellevue Way NE, Bellevue', 'King Street Station, 303 S Jackson St', 'Benaroya Hall, 200 University St, Seattle, WA', '4210 E Madison St, Seattle, WA'];
        const airports = ['Seattle-Tacoma International Airport (SEA)', 'Seattle-Tacoma International Airport (SEA)', 'Paine Field Airport (PAE), Everett'];
        const crew = [[marcus, sClass, 'Sedan'], [marcus, sClass, 'Sedan'], [elena, spr, 'Sprinter Van'], [tom, esc, 'SUV'], [tom, esc, 'SUV'], [sam, str8, 'Business Van'], [elena, yuk, 'SUV']];
        const walkIns = ['Karen Mills', 'Ahmed Saleh', 'Olivia Grant', 'Peter Novak', 'Hannah Lee', 'Carlos Vega', 'Rachel Stone', 'Victor Osei'];
        for (let d = 120; d >= 8; d--) {
          const wd = new Date(base.getTime() - d * 86400000).getDay();
          // Busier on Thursday to Saturday, and business grows over time.
          const n = Math.floor(rnd() * 2.2 + (wd >= 4 && wd <= 6 ? 1.2 : 0.4) + (120 - d) / 90);
          for (let k = 0; k < n; k++) {
            const [drv, veh, vt] = pick(crew);
            const cust = rnd() < 0.35 ? pick([jane, robert]) : null;
            const toAir = rnd() < 0.55, hourly = !toAir && rnd() < 0.18;
            const pu = pick(spots), when = -60 * 24 * d + 60 * (7 + Math.floor(rnd() * 13) - 12) + 5 * Math.floor(rnd() * 12);
            const roll = rnd();
            trip(cap, cust, { service: hourly ? 'hourly' : 'transfer', hours: hourly ? 3 + Math.floor(rnd() * 3) : 3, pickup: pu, dropoff: hourly ? '' : toAir ? pick(airports) : pick(spots.filter((x) => x !== pu)), pickupAt: at(when), vehicleType: vt, passengers: vt === 'Sedan' ? 1 + Math.floor(rnd() * 3) : 2 + Math.floor(rnd() * 6), passengerName: cust ? '' : pick(walkIns), passengerPhone: cust ? '' : '(206) 555-01' + String(10 + Math.floor(rnd() * 89)) },
              roll < 0.04 ? { createdMin: when - 60 * 24 * 2, cancel: true }
                : { createdMin: when - 60 * 24 * (1 + Math.floor(rnd() * 6)), source: rnd() < 0.3 ? 'phone' : 'online', driver: drv, vehicle: veh, status: 'completed', paid: 'card', paidMin: when + 90, late: rnd() < 0.08, tolls: toAir && rnd() < 0.5 ? 6.5 : 0, rating: rnd() < 0.45 ? [rnd() < 0.8 ? 5 : 4, ''] : null });
          }
        }
      }

      trip(sum, kyle, { pickup: 'Denver International Airport (DEN), East terminal', dropoff: 'The Little Nell, 675 E Durant Ave, Aspen, CO', pickupAt: at(70), vehicleType: 'SUV', passengers: 4, flight: 'WN 3381' }, { createdMin: -60 * 24, driver: ana, vehicle: sub, status: 'accepted' });
      trip(sum, kyle, { pickup: 'The Little Nell, 675 E Durant Ave, Aspen, CO', dropoff: 'Denver International Airport (DEN)', pickupAt: at(60 * 24 * 4), vehicleType: 'SUV', passengers: 4 }, { createdMin: -60 * 24 });


      // A second Seattle-area company so the network has a local partner.
      const pot = mkCo({ slug: 'pugetsound', name: 'Puget Sound Executive Cars', tagline: 'Executive sedans and SUVs for Seattle, the Eastside and Tacoma', color: '#1f4e79', phone: '(425) 555-0188', email: 'ops@pugetsound.demo', plan: 'free', monthlyFee: 0, setupFee: 0, billing: 'monthly', refPrefix: 'PSE', timezone: 'America/Los_Angeles' });
      const eCls = mkVeh(pot, { name: 'Mercedes-Benz E-Class', type: 'Sedan', capacity: 3, plate: 'WA 7Y2031', color: 'Black', year: 2023, odometer: 27400, lastServiceOdometer: 25000 });
      const tahoe = mkVeh(pot, { name: 'Chevrolet Tahoe', type: 'SUV', capacity: 6, plate: 'WA 9K4410', color: 'Black', year: 2024, odometer: 15800, lastServiceOdometer: 15000 });
      mkVeh(pot, { name: 'Ford Transit Executive', type: 'Sprinter Van', capacity: 12, plate: 'WA TRN-88', color: 'Black', year: 2022, odometer: 52100, lastServiceOdometer: 50000 });
      mkVeh(pot, { name: 'Ford E-450 Mini Bus', type: 'Mini Bus', capacity: 22, plate: 'WA BUS-30', color: 'White', year: 2020, odometer: 88200, lastServiceOdometer: 86000 });
      await mkUser({ role: 'admin', companyId: pot.id, name: 'Grace Lin', email: 'dispatch@pugetsound.demo', phone: '(425) 555-0188' });
      const james = await mkDriver({ companyId: pot.id, name: 'James Carter', photo: sampleFace('#dcdcef', '#f0c8a8', '#7a5532', '#2b2f38'), email: 'james@pugetsound.demo', phone: '(425) 555-0124', vehicleId: tahoe.id, licenseExp: day(600), permitExp: day(240), hireDate: day(-700) });
      const omar = await mkDriver({ companyId: pot.id, name: 'Omar Haddad', photo: sampleFace('#efe2c8', '#b9835c', '#1a1410', '#1d2230'), email: 'omar@pugetsound.demo', phone: '(425) 555-0139', vehicleId: eCls.id, licenseExp: day(380), permitExp: day(150), hireDate: day(-260) });
      cap.network.areas = 'Seattle, Bellevue, Redmond, Tacoma and Everett; SEA, Boeing Field and Paine Field';
      pot.network.areas = 'Seattle, Bellevue, Tacoma, Everett and SEA airport';
      sum.network.areas = 'Denver, Boulder, Vail, Aspen, Breckenridge, DEN airport';
      Object.assign(cap.network, { cities: ['Seattle, WA', 'Bellevue, WA', 'Redmond, WA', 'Tacoma, WA', 'Everett, WA'], airports: ['SEA', 'BFI', 'PAE'] });
      Object.assign(pot.network, { cities: ['Seattle, WA', 'Bellevue, WA', 'Tacoma, WA', 'Everett, WA'], airports: ['SEA'] });
      Object.assign(sum.network, { cities: ['Denver, CO', 'Boulder, CO', 'Vail, CO', 'Aspen, CO', 'Breckenridge, CO'], airports: ['DEN'] });

      // Farm-outs between the companies, in different stages.
      const farm = (parent, to, rate, note, stage, o = {}) => {
        const from = findCompany(parent.companyId);
        const f = { id: id('farm'), fromCompanyId: from.id, fromName: from.name, toCompanyId: to.id, toName: to.name, tripId: parent.id, ref: parent.ref, childTripId: null, rate, note, status: 'offered', createdAt: parent.createdAt, by: o.by || 'Office' };
        db.farmouts.push(f);
        setFarm(f, 'offered', f.by, `Offered to ${to.name} for $${money(rate)}`);
        netNote(from, to, `New trip offer ${parent.ref}: ${fmtLocal(parent.pickupAt, to, true)}, ${parent.vehicleType}, ${parent.passengers} pax, from ${parent.pickup}. Pays $${money(rate)}.`, f.id);
        if (stage === 'declined') { f.reason = o.reason || ''; setFarm(f, 'declined', to.name, f.reason); netNote(to, from, `${to.name} declined ${f.ref}: ${f.reason}`, f.id); }
        if (stage === 'accepted' || stage === 'completed') {
          to.nextRef = (to.nextRef || 1000) + 1;
          const child = { ...clone(parent), id: id('trip'), ref: `${to.refPrefix}-${to.nextRef}`, companyId: to.id, customerId: null, passengerEmail: '', status: 'confirmed', driverId: null, vehicleId: null, rating: null, farmout: null, affiliate: null, autoFarm: null,
            farmIn: { id: f.id, fromCompanyId: from.id, fromName: from.name, fromPhone: from.phone, fromRef: f.ref }, waitMin: 0, tolls: 0, adjustment: null, priceOverride: rate, priceCtx: {}, payment: { status: 'unpaid', method: null, paidAt: null }, source: 'partner', history: [] };
          reprice(child); log(child, 'confirmed', to.name, `From ${from.name} (${f.ref})`);
          db.trips.push(child); f.childTripId = child.id;
          setFarm(f, 'accepted', to.name);
          netNote(to, from, `${to.name} accepted ${f.ref}. Their reference is ${child.ref}.`, f.id);
          if (o.driver) { child.driverId = o.driver.id; child.vehicleId = o.vehicle.id; child.status = o.childStatus || 'assigned'; log(child, child.status, o.driver.name); }
          if (stage === 'completed') { child.status = 'completed'; }
          syncFarmouts();
          if (o.settled) { f.settledAt = at(-60 * 24); child.payment = { status: 'paid', method: 'partner', paidAt: f.settledAt }; }
        }
        return f;
      };
      const fo1 = trip(cap, robert, { pickup: '10500 NE 8th St, Bellevue, WA', dropoff: 'Paine Field Airport (PAE), Everett', pickupAt: at(240), vehicleType: 'SUV', passengers: 3 }, { createdMin: -60 * 20 });
      farm(fo1, pot, 120, 'All our SUVs are out this afternoon. Customer prefers a quiet ride.', 'accepted', { driver: james, vehicle: tahoe, childStatus: 'accepted', by: 'Nadia Hassan' });
      const fo2 = trip(cap, jane, { pickup: 'King Street Station, 303 S Jackson St, Seattle, WA', dropoff: 'Tulalip Resort Casino, 10200 Quil Ceda Blvd, Tulalip, WA', pickupAt: at(-60 * 24 * 3), vehicleType: 'Sedan', passengers: 2 }, { createdMin: -60 * 24 * 5, paid: 'card', paidMin: -60 * 24 * 3 });
      farm(fo2, pot, 95, '', 'completed', { driver: omar, vehicle: eCls, by: 'Nadia Hassan' });
      const fo3 = trip(pot, null, { pickup: 'Seattle-Tacoma International Airport (SEA)', dropoff: 'Hotel Sorrento, 900 Madison St, Seattle, WA', pickupAt: at(-60 * 24 * 6), vehicleType: 'Business Van', passengers: 8, flight: 'DL 2041', passengerName: 'Okafor anniversary party', passengerPhone: '(425) 555-0170' }, { createdMin: -60 * 24 * 9, source: 'phone' });
      farm(fo3, cap, 260, 'We do not have a 10-seat van free. Thank you!', 'completed', { driver: sam, vehicle: str8, settled: true, by: 'Grace Lin' });
      const fo4 = trip(sum, kyle, { pickup: 'Seattle-Tacoma International Airport (SEA), arrivals', dropoff: 'Four Seasons Hotel Seattle, 99 Union St, Seattle, WA', pickupAt: at(60 * 24 + 300), vehicleType: 'SUV', passengers: 2, flight: 'UA 1517', meetGreet: true, notes: 'Our regular client from Denver, travelling for work.' }, { createdMin: -90 });
      farm(fo4, cap, 140, 'Our client is flying into Seattle tomorrow. Could you cover the airport pickup?', 'offered', { by: 'Greg Lindqvist' });
      const fo5 = trip(cap, priya, { service: 'hourly', hours: 6, pickup: 'Acme Corp, 1201 3rd Ave, Seattle, WA', dropoff: '', pickupAt: at(60 * 24 * 2), vehicleType: 'Mini Bus', passengers: 24 }, { createdMin: -60 * 30, source: 'phone' });
      farm(fo5, pot, Math.round(fo5.price.total * 0.8), 'Company offsite, mini bus for the day.', 'declined', { reason: 'Our mini bus is booked for a wedding that day.', by: 'Nadia Hassan' });
      db.netMessages.push({ id: id('nm'), fromCompanyId: pot.id, toCompanyId: cap.id, farmoutId: null, text: 'Hi Nadia, we have two Tahoes free this weekend if you need cover for the marathon.', by: 'Grace Lin', system: false, at: at(-60 * 5) });
      db.netMessages.push({ id: id('nm'), fromCompanyId: cap.id, toCompanyId: pot.id, farmoutId: null, text: 'Thanks Grace, I will send anything we cannot cover. Same rates as last month?', by: 'Nadia Hassan', system: false, at: at(-60 * 4) });
      db.netMessages.push({ id: id('nm'), fromCompanyId: pot.id, toCompanyId: cap.id, farmoutId: null, text: 'Yes, same rates. SUV airport runs at $120.', by: 'Grace Lin', system: false, at: at(-60 * 3) });
      cap.network.read = { [pot.id]: at(-60 * 4) };

      // Trips already on the way get a tracking session that started when the driver set off.
      for (const t of db.trips) if (t.status === 'en_route') { startTracking(t); const h = t.history.filter((x) => x.status === 'en_route').pop(); if (h) t.tracking.startedAt = h.at; }

      // Carina Ride uses auto-dispatch for trips in the next 3 hours; drivers waiting
      // to accept get a running timer.
      cap.dispatch = { ...DEFAULT_DISPATCH, autoAssign: true, horizonHours: 3 };
      // Corporate accounts. Acme's past trips are on an invoice that's now overdue;
      // the latest ones are waiting for the next invoice.
      normalize(db);
      const acme = db.accounts.find((x) => x.companyId === cap.id && x.name === 'Acme Corp');
      Object.assign(acme, { contact: 'Accounts Payable', billingEmail: 'ap@acme.demo', address: '1201 3rd Ave, Seattle, WA 98101', terms: 30, notes: 'Monthly invoice. PO optional.' });
      db.accounts.push({ id: id('acct'), companyId: cap.id, name: 'Seattle U Law Events', contact: 'Maria Lopez', billingEmail: 'events@gtlaw.demo', phone: '(206) 555-0133', address: '901 12th Ave, Seattle, WA 98122', terms: 15, discountPct: 5, requirePo: true, notes: 'PO required on every trip.', active: true, createdAt: at(-60 * 24 * 40) });
      const dan = await mkUser({ role: 'customer', companyId: cap.id, name: 'Daniel Kim', email: 'dkim@acme.demo', phone: '(206) 555-0182', accountId: acme.id });
      const acmeTrip = (who, b, st) => { const t = trip(cap, who, { vehicleType: 'Sedan', passengers: 1, ...b }, { source: 'online', ...st }); return t; };
      acmeTrip(dan, { pickup: 'Acme Corp, 1201 3rd Ave, Seattle, WA', dropoff: 'Seattle-Tacoma International Airport (SEA), arrivals', pickupAt: at(-60 * 24 * 46 - 300) }, { createdMin: -60 * 24 * 48, driver: marcus, vehicle: sClass, status: 'completed' });
      acmeTrip(priya, { pickup: 'Seattle-Tacoma International Airport (SEA), main terminal', dropoff: 'Acme Corp, 1201 3rd Ave, Seattle, WA', pickupAt: at(-60 * 24 * 43 - 120), vehicleType: 'SUV', passengers: 3, flight: 'UA 921' }, { createdMin: -60 * 24 * 45, driver: elena, vehicle: yuk, status: 'completed' });
      acmeTrip(dan, { service: 'hourly', hours: 3, pickup: 'Acme Corp, 1201 3rd Ave, Seattle, WA', dropoff: '', pickupAt: at(-60 * 24 * 40 - 240), vehicleType: 'SUV', passengers: 4 }, { createdMin: -60 * 24 * 41, driver: tom, vehicle: esc, status: 'completed' });
      acmeTrip(dan, { pickup: 'King Street Station, 303 S Jackson St, Seattle, WA', dropoff: 'Acme Corp, 1201 3rd Ave, Seattle, WA', pickupAt: at(-60 * 24 * 4 - 200) }, { createdMin: -60 * 24 * 5, driver: marcus, vehicle: sClass, status: 'completed' });
      acmeTrip(priya, { pickup: 'Acme Corp, 1201 3rd Ave, Seattle, WA', dropoff: 'Paine Field Airport (PAE), Everett', pickupAt: at(-60 * 24 * 2 - 90), vehicleType: 'SUV', passengers: 2 }, { createdMin: -60 * 24 * 3, driver: elena, vehicle: yuk, status: 'completed' });
      for (const t of db.trips) if (t.companyId === cap.id && (t.customerId === priya.id || t.customerId === dan.id)) {
        t.accountId = acme.id; t.costCenter = t.customerId === dan.id ? 'Business development' : 'Sales'; t.poNumber = t.service === 'hourly' ? 'PO-44120' : '';
        t.payment = { status: 'unpaid', method: 'account', paidAt: null };
      }
      const issued = new Date(t0.getTime() - 38 * 86400e3);
      const oldOnes = db.trips.filter((t) => t.accountId === acme.id && t.status === 'completed' && new Date(t.pickupAt) < issued).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt));
      if (oldOnes.length) {
        cap.nextInvoice = 1;
        const lines = oldOnes.map((t) => ({ tripId: t.id, ref: t.ref, date: t.pickupAt, passenger: t.passengerName, route: t.dropoff ? `${t.pickup} to ${t.dropoff}` : `${t.pickup} (${t.hours} h)`, vehicle: t.vehicleType, po: t.poNumber, costCenter: t.costCenter, amount: t.price.total }));
        const inv = { id: id('cinv'), companyId: cap.id, accountId: acme.id, number: `${cap.refPrefix}-INV-0001`, from: lines[0].date, through: lines[lines.length - 1].date.slice(0, 10), lines, total: round2(lines.reduce((s, l) => s + l.amount, 0)), terms: 30, issuedAt: issued.toISOString(), dueAt: new Date(issued.getTime() + 30 * 86400e3).toISOString(), status: 'open', paidAt: null, sentTo: 'ap@acme.demo', sentAt: issued.toISOString(), by: 'Nadia Hassan' };
        db.clientInvoices.push(inv);
        for (const t of oldOnes) { t.invoiceId = inv.id; t.payment = { status: 'unpaid', method: 'account', paidAt: null }; }
      }
      // Event quotes in each stage: a new wedding request, a prom quote sent to
      // Jane, a corporate event already booked, and one the customer turned down.
      {
        const dayAt = (d, hh, mm) => { const x = new Date(base.getTime() + d * 86400000); x.setHours(hh, mm || 0, 0, 0); return x.toISOString(); };
        const priceUp = (q) => { const v = quoteView(q, true); q.lines.forEach((l, i) => { l.unitPrice = Math.round((v.lines[i].suggested || 200) / 5) * 5; }); };
        const stamp = (q, mins) => { q.createdAt = at(mins); q.history.forEach((h) => { h.at = q.createdAt; }); };
        const wed = newQuote(cap, { contact: { name: 'Emily Hughes', phone: '(206) 555-0161', email: 'emily.hughes@example.com' }, eventType: 'Wedding', eventName: 'Hughes & Patel wedding', notes: 'Ceremony at 3 pm, reception until 11. Would love a white car for the couple if you have one.',
          lines: [
            { service: 'transfer', pickup: 'Fairmont Olympic Hotel, 411 University St, Seattle, WA', dropoff: 'St. James Cathedral, 804 9th Ave, Seattle', pickupAt: dayAt(23, 14, 15), vehicleType: 'SUV', count: 2, passengers: 8, notes: 'Bridal party', phone: '(206) 555-0148' },
            { service: 'hourly', hours: 5, pickup: 'St. James Cathedral, 804 9th Ave, Seattle', pickupAt: dayAt(23, 16, 30), vehicleType: 'Sprinter Van', count: 2, passengers: 26, notes: 'Guests to the reception and back to hotels' },
          ] }, 'online', null, null);
        stamp(wed, -95);
        const prom = newQuote(cap, { contact: { name: jane.name, phone: jane.phone, email: jane.email }, eventType: 'Prom or homecoming', eventName: 'Garfield High prom', notes: 'Eight students, pickup at our house for photos first.',
          lines: [{ service: 'hourly', hours: 5, pickup: '4210 E Madison St, Seattle, WA', pickupAt: dayAt(16, 17, 30), vehicleType: 'Business Van', count: 1, passengers: 8 }] }, 'online', jane, null);
        stamp(prom, -60 * 30); priceUp(prom);
        prom.message = 'Includes a red carpet at pickup and soft drinks on board. No alcohol for under-21 riders.';
        prom.status = 'sent'; prom.sentAt = at(-60 * 26); prom.validUntil = day(5);
        prom.history.push({ at: prom.sentAt, what: 'Sent to the customer', by: 'Nadia Hassan' });
        const corp = newQuote(cap, { contact: { name: 'Marcus Dlamini', phone: '(206) 555-0177', email: 'events@hartwell.demo', org: 'Hartwell Capital' }, eventType: 'Corporate event', eventName: 'Hartwell Capital partner offsite', notes: 'Partners arriving by train, then dinner.',
          lines: [
            { service: 'transfer', pickup: 'King Street Station, 303 S Jackson St, Seattle, WA', dropoff: 'Salish Lodge & Spa, 6501 Railroad Ave SE, Snoqualmie, WA', pickupAt: dayAt(9, 10, 0), vehicleType: 'SUV', count: 2, passengers: 9 },
            { service: 'transfer', pickup: 'Salish Lodge & Spa, 6501 Railroad Ave SE, Snoqualmie, WA', dropoff: 'King Street Station, 303 S Jackson St, Seattle, WA', pickupAt: dayAt(10, 15, 0), vehicleType: 'SUV', count: 2, passengers: 9 },
          ] }, 'phone', null, 'Nadia Hassan');
        stamp(corp, -60 * 24 * 6); priceUp(corp); corp.validUntil = day(1); corp.sentAt = at(-60 * 24 * 5);
        corp.history.push({ at: corp.sentAt, what: 'Sent to the customer', by: 'Nadia Hassan' });
        corp.status = 'sent';
        corp.decidedAt = at(-60 * 24 * 4);
        bookQuote(corp, 'Marcus Dlamini', { brand: 'Visa', last4: '1881', exp: '08/28', savedAt: corp.decidedAt, by: 'Marcus Dlamini' });
        corp.decidedAt = at(-60 * 24 * 4);
        corp.history.push({ at: corp.decidedAt, what: 'Accepted online by Marcus Dlamini, card ending 1881 saved', by: 'Marcus Dlamini' });
        for (const tid of corp.tripIds) { const t = db.trips.find((x) => x.id === tid); t.createdAt = corp.decidedAt; t.history[0].at = corp.decidedAt; }
        const night = newQuote(cap, { contact: { name: 'Tyler Brooks', phone: '(206) 555-0109', email: '' }, eventType: 'Night out', eventName: 'Birthday bar crawl',
          lines: [{ service: 'hourly', hours: 4, pickup: '10500 NE 8th St, Bellevue, WA', pickupAt: dayAt(4, 20, 0), vehicleType: 'Sprinter Van', count: 1, passengers: 12 }] }, 'online', null, null);
        stamp(night, -60 * 24 * 3); priceUp(night); night.status = 'declined'; night.sentAt = at(-60 * 24 * 3 + 120); night.decidedAt = at(-60 * 24 * 2); night.declineReason = 'A bit over budget for us this time.';
        night.history.push({ at: night.sentAt, what: 'Sent to the customer', by: 'Nadia Hassan' }, { at: night.decidedAt, what: 'Declined by the customer: A bit over budget for us this time.', by: 'Tyler Brooks' });
        // The request texts were for the live flow; keep the log tidy with the ones that matter.
        db.messages = db.messages.filter((m) => !(m.kind === 'quote' && m.quoteId !== corp.id));
      }
      // A business account that saves its 6% as credit for the booker's personal rides.
      {
        const nl = { id: id('acct'), companyId: cap.id, name: 'Northlake Architects', contact: 'Owen Park', billingEmail: 'accounts@northlake.demo', phone: '(206) 555-0124', address: '3400 Stone Way N, Seattle, WA 98103', terms: 30, discountPct: 6, reward: 'credit', rewardSince: at(-60 * 24 * 60), requirePo: false, notes: 'Owen books client visits; his 6% goes to credit.', active: true, createdAt: at(-60 * 24 * 60) };
        db.accounts.push(nl);
        const owen = await mkUser({ role: 'customer', companyId: cap.id, name: 'Owen Park', email: 'owen@northlake.demo', phone: '(206) 555-0124', accountId: nl.id });
        for (const [d, pu, dr, vt] of [[21, 'Northlake Architects, 3400 Stone Way N, Seattle, WA', 'Seattle-Tacoma International Airport (SEA), main terminal', 'Sedan'], [12, 'Seattle-Tacoma International Airport (SEA), main terminal', 'Northlake Architects, 3400 Stone Way N, Seattle, WA', 'Sedan'], [5, 'Northlake Architects, 3400 Stone Way N, Seattle, WA', 'Bellevue Square, 575 Bellevue Square, Bellevue, WA', 'SUV']]) {
          const t = trip(cap, owen, { pickup: pu, dropoff: dr, pickupAt: at(-60 * 24 * d), vehicleType: vt, passengers: 1 }, { createdMin: -60 * 24 * (d + 2), driver: marcus, vehicle: sClass, status: 'completed', source: 'online' });
          t.accountId = nl.id; t.payment = { status: 'unpaid', method: 'account', paidAt: null };
        }
        syncCredits();
      }
      // Booked days ahead for tomorrow morning, so the 24-hour reminder goes out.
      trip(cap, null, { pickup: 'Hotel Sorrento, 900 Madison St, Seattle, WA', dropoff: 'Seattle-Tacoma International Airport (SEA), main terminal', pickupAt: at(60 * 22), vehicleType: 'SUV', passengers: 2, passengerName: 'Laura Bennett', passengerPhone: '(206) 555-0148', passengerEmail: 'laura.bennett@example.com', notes: 'Two large suitcases.' }, { createdMin: -60 * 24 * 3, source: 'phone' });
      // The latest finished trip without a rating gets its review request.
      const lastDone = db.trips.filter((t) => t.companyId === cap.id && t.status === 'completed' && !t.rating && !t.farmIn).sort((x, y) => y.pickupAt.localeCompare(x.pickupAt))[0];
      if (lastDone) notify(lastDone, 'completed');
      for (const t of db.trips) if (t.status === 'assigned' && t.driverId) t.offer = { driverId: t.driverId, sentAt: at(-6), expiresAt: at(14) };

      // Run the flight monitor once so delays show up straight away.
      for (const c of [cap, sum, pot]) monitorFlights(c, true);

      // Last month's platform invoices, already paid. LimoRelay is free, so
      // they hold only the texts each company used.
      const last = new Date(base.getFullYear(), base.getMonth() - 1, 1);
      const period = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}`;
      for (const [c, n] of [[cap, 412], [sum, 236]]) {
        const amt = round2(n * DEFAULT_TEXTS.perText);
        const inv = { id: id('inv'), number: `INV-${period.replace('-', '')}-${String((db.seq.inv || 0) + 1).padStart(3, '0')}`, companyId: c.id, period, items: [{ label: `${n} texts used in ${period} at $${DEFAULT_TEXTS.perText} each`, amount: amt }], total: amt, status: 'paid', createdAt: new Date(last.getFullYear(), last.getMonth() + 1, 1, 9).toISOString(), paidAt: new Date(last.getFullYear(), last.getMonth() + 1, 2, 9).toISOString() };
        id('inv');
        db.invoices.push(inv);
      }
      // Cards on file: every sample customer has one and fares inside the charge
      // window were already charged. One phone booking still needs a card and
      // one card was declined, so the office sees both cases.
      const brands = [['Visa', '4242'], ['Mastercard', '4444'], ['Amex', '0005'], ['Visa', '1117']];
      const seedCard = (who, k, when) => ({ brand: brands[k % 4][0], last4: brands[k % 4][1], exp: '09/29', savedAt: when, by: who });
      let needCard = false, declined = false;
      for (const t of db.trips.slice().sort((x, y) => x.pickupAt.localeCompare(y.pickupAt))) {
        if (!onFile(t) || t.companyId !== cap.id) continue;
        const cu = t.customerId && findUser(t.customerId);
        if (cu && !cu.card) cu.card = seedCard(cu.name, fnv(cu.id), at(-60 * 24 * 40));
        const open = !['completed', 'cancelled'].includes(t.status), due = new Date(chargeAt(t)).getTime() <= now().getTime();
        if (!t.card && !cu && open && !due && !needCard) { needCard = true; continue; }
        if (!t.card) t.card = cu ? clone(cu.card) : seedCard(t.passengerName || 'Passenger', fnv(t.id), t.createdAt);
        if (!t.card.savedAt) t.card.savedAt = t.createdAt;
        const owe = payState(t).due;
        if (!(owe > 0) || (open && !due)) continue;
        const when = new Date(Math.max(new Date(t.createdAt).getTime(), new Date(chargeAt(t)).getTime())).toISOString();
        if (open && !cu && !declined && t.status === 'confirmed') {
          declined = true; t.card = { ...t.card, brand: 'Visa', last4: '0341' };
          t.payment.charges = [{ id: id('chg'), kind: 'fare', amount: owe, status: 'failed', error: 'Card declined', at: when, doneAt: when, by: 'System', last4: '0341' }];
          t.history.push({ at: when, status: 'card_failed', by: 'Card', note: `Charge of $${money(owe)} failed: Card declined` });
        } else {
          t.payment.charges = [{ id: id('chg'), kind: t.status === 'cancelled' ? 'fee' : 'fare', amount: owe, status: 'paid', ref: `demo_${randomId(5)}`, at: when, doneAt: when, by: 'System', last4: t.card.last4 }];
        }
        settle(t);
      }
      // A travel agent who books for her clients: commission paid for last
      // month, owed for this month, and two upcoming rides (one the client pays).
      {
        const sofia = await mkUser({ role: 'customer', companyId: cap.id, name: 'Sofia Reyes', email: 'sofia@travel.demo', phone: '(206) 555-0128' });
        sofia.agent = { agency: 'Emerald City Travel', since: at(-60 * 24 * 70) };
        sofia.card = seedCard(sofia.name, 1, at(-60 * 24 * 70));
        const ag = (t, payBy, paid) => { t.agent = { id: sofia.id, name: sofia.name, agency: 'Emerald City Travel', pct: 10, payBy: payBy || 'agent', ...(paid ? { paidAt: at(-60 * 24 * 8), paidBy: 'Nadia Hassan' } : {}) }; return t; };
        const done = (t) => { t.card = clone(sofia.card); t.payment.charges = [{ id: id('chg'), kind: 'fare', amount: t.price.total, status: 'paid', ref: `demo_${randomId(5)}`, at: t.pickupAt, doneAt: t.pickupAt, by: 'System', last4: sofia.card.last4 }]; settle(t); return t; };
        const thisMonth = new Date(now().getFullYear(), now().getMonth(), 1).getTime();
        const ago = (d) => -60 * 24 * d;
        [
          [38, 'Seattle-Tacoma International Airport (SEA)', 'Fairmont Olympic Hotel, 411 University St, Seattle, WA', 'SUV', 'Mr. & Mrs. Tanaka', '(415) 555-0161', 'AS 1077', marcus, sClass],
          [33, 'Four Seasons Hotel Seattle, 99 Union St', 'Seattle-Tacoma International Airport (SEA)', 'Sedan', 'David Okoro', '(312) 555-0144', '', marcus, sClass],
          [Math.min(6, new Date(now()).getDate() - 1) || 1, 'Seattle-Tacoma International Airport (SEA)', 'The Edgewater Hotel, 2411 Alaskan Way, Seattle, WA', 'Sedan', 'Hannah Weiss', '(646) 555-0170', 'DL 2412', tom, esc],
          [Math.min(3, new Date(now()).getDate() - 1) || 1, 'Inn at the Market, 86 Pine St, Seattle, WA', 'Chateau Ste. Michelle, 14111 NE 145th St, Woodinville, WA', 'SUV', 'Mr. & Mrs. Tanaka', '(415) 555-0161', '', tom, esc],
        ].forEach(([d, pu, dr, vt, name, phone, fl, drv, veh]) => {
          const t = trip(cap, sofia, { pickup: pu, dropoff: dr, pickupAt: at(ago(d)), vehicleType: vt, passengers: 2, passengerName: name, passengerPhone: phone, flight: fl }, { createdMin: ago(d) - 60 * 24 * 5, driver: drv, vehicle: veh, status: 'completed', rating: [5, ''] });
          ag(done(t), 'agent', new Date(t.pickupAt).getTime() < thisMonth);
        });
        ag(trip(cap, sofia, { pickup: 'Seattle-Tacoma International Airport (SEA)', dropoff: 'Hotel Sorrento, 900 Madison St, Seattle, WA', pickupAt: at(60 * 24 * 3 + 120), vehicleType: 'Sedan', passengers: 1, passengerName: 'Lucas Moreau', passengerPhone: '(917) 555-0136', passengerEmail: 'lucas@example.com', flight: 'AF 338', meetGreet: true, signName: 'Mr. Moreau' }, { createdMin: -60 * 26 }), 'agent').card = clone(sofia.card);
        const pp = ag(trip(cap, sofia, { pickup: 'Hotel Sorrento, 900 Madison St, Seattle, WA', dropoff: 'Seattle-Tacoma International Airport (SEA)', pickupAt: at(60 * 24 * 6 + 300), vehicleType: 'Sedan', passengers: 1, passengerName: 'Lucas Moreau', passengerPhone: '(917) 555-0136', passengerEmail: 'lucas@example.com' }, { createdMin: -60 * 26 }), 'passenger');
        delete pp.card;
      }
      // Sample text conversations in Carina's inbox.
      {
        const live = db.trips.filter((t) => t.companyId === cap.id && t.passengerPhone && LIVE_STATUS.includes(t.status)).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt));
        const [t1, t2] = [...new Map(live.map((t) => [phoneKey(t.passengerPhone), t])).values()];
        if (t2) {
          takeInbound({ from: t2.passengerPhone, body: 'Hi, could we bring one more suitcase? We have 3 now.', at: at(-185) }); inboxOf()[0].read = true;
          const body = `Carina Ride: No problem, ${String(t2.passengerName).split(' ')[0]}. The car has room for 3 suitcases. See you then!`, msgId = id('msg');
          db.messages.unshift({ id: msgId, companyId: cap.id, tripId: t2.id, ref: t2.ref, at: at(-178), recipient: t2.passengerPhone, channel: 'sms', body, kind: 'chat', reply: true });
          inboxOf().unshift({ id: id('sms'), companyId: cap.id, key: phoneKey(t2.passengerPhone), phone: t2.passengerPhone, dir: 'out', body, at: at(-178), by: 'Nadia Hassan', tripId: t2.id, ref: t2.ref, msgId });
          takeInbound({ from: t2.passengerPhone, body: 'Perfect, thank you!', at: at(-176) }); inboxOf()[0].read = true;
        }
        if (t1) takeInbound({ from: t1.passengerPhone, body: 'Hello, is it ok if the driver picks us up at the side entrance instead? The front is under construction.', at: new Date(now().getTime() + 1000).toISOString() });
      }
      // Sample messages are history, never sent out.
      for (const m of db.messages) { m.delivery = { status: 'logged' }; m.metered = true; }
      // Sample text usage: Carina is close to its monthly allowance.
      const prevMonth = monthKey(new Date(now().getFullYear(), now().getMonth() - 1, 15));
      for (const [c, used, past] of [[cap, 412, 468], [pot, 96, 121], [sum, 37, 52]]) Object.assign(texts(c), { used, past: [{ month: prevMonth, used: past, held: 0 }], warned: c === cap ? ' low' : '' });
      db.sample = true;
      return db;
    }

    // ---- Server-only hooks ------------------------------------------------------
    // Not reachable through call(): the server uses these to deliver messages,
    // take Stripe payments and keep maps and flight data warm.
    function sessionUser(token) {
      const s = token && db.sessions[token];
      const u = s && findUser(s.userId);
      if (!u || u.active === false) fail('Please sign in again.', 401);
      return u;
    }
    const cents = (n) => Math.round(round2(n) * 100);
    const pay = {
      // Checks a payment can be taken and says what to charge.
      async prepare(token, a) {
        await ensure();
        if (payMode === 'demo') fail('Card payments are not switched on.');
        if ((a.kind === 'plancard' || a.kind === 'invoice') && payMode !== 'stripe') fail('Card payments are not switched on.');
        const via = (c) => ({ account: acctRef(c), gw: gwFor(c) });
        // The company admin's LimoRelay membership: on the platform's own Stripe account.
        if (a.kind === 'plancard' || a.kind === 'invoice') {
          const u = sessionUser(token);
          if (u.role !== 'admin') fail('Only the company admin can manage the membership.', 403);
          payGate(u, token);
          const c = findCompany(u.companyId);
          if (a.kind === 'plancard') return { mode: 'setup', account: 'platform', description: `LimoRelay membership, ${c.name}`, email: u.email, name: c.name, meta: { kind: 'plancard', company: c.id }, back: '#account' };
          const inv = db.invoices.find((i) => i.id === a.id && i.companyId === c.id);
          if (!inv) fail('Invoice not found.', 404);
          if (inv.status === 'paid') fail('This invoice is already paid.');
          return { account: 'platform', amount: cents(inv.total), description: `LimoRelay ${inv.number}, ${c.name}`, email: u.email, meta: { kind: 'invoice', id: inv.id, ref: inv.number }, back: '#account' };
        }
        if (a.kind === 'trip') {
          const u = sessionUser(token);
          const t = db.trips.find((x) => x.id === a.id && x.customerId === u.id);
          if (!t) fail('Trip not found.', 404);
          if (t.status === 'cancelled') fail('This trip was cancelled.');
          if (t.payment.status === 'paid') fail('This trip is already paid.');
          if (t.accountId) fail('This trip is billed to your company account.');
          if (t.invoiceId) fail('This ride is on an invoice. Pay it from the invoice email.');
          if (onFile(t)) fail('This trip goes on your saved card automatically.');
          const c = findCompany(t.companyId);
          if (!cardsOn(c)) fail(`Online card payment isn't set up yet. Call ${c.name} to pay.`);
          const due = round2(t.price.total - (t.payment.deposit || 0));
          return { ...via(c), amount: cents(due), description: `${c.name}, ride ${t.ref}${t.payment.deposit ? ' (balance)' : ''}`, email: u.email, meta: { kind: 'trip', id: t.id, ref: t.ref }, back: '' };
        }
        // The customer saving a card on their profile, for future bookings.
        if (a.kind === 'mycard') {
          const u = sessionUser(token);
          if (u.role !== 'customer') fail('Only customers save a card here.', 403);
          const c = findCompany(u.companyId);
          if (!cardsOn(c)) fail(`${c.name} doesn't take cards online yet.`);
          return { mode: 'setup', ...via(c), description: `${c.name}, card on file`, email: u.email, name: u.name, meta: { kind: 'mycard', user: u.id }, back: '#account' };
        }
        // A company account's backup card, from the link the office sent.
        if (a.kind === 'acctcard') {
          const acc = acctByCardToken(a.token), c = findCompany(acc.companyId);
          if (!cardsOn(c)) fail("Card payments aren't set up yet.");
          return { mode: 'setup', ...via(c), description: `${c.name}, backup card for ${acc.name}`, email: acc.billingEmail || '', name: acc.name, meta: { kind: 'acctcard', token: acc.cardToken }, back: `#acard.${acc.cardToken}` };
        }
        // Paying an invoice from its emailed link.
        if (a.kind === 'cinv') {
          const inv = invByPayToken(a.token), c = findCompany(inv.companyId);
          if (inv.status !== 'open') fail('This invoice is already paid.');
          if (!cardsOn(c)) fail("Card payments aren't set up yet.");
          return { ...via(c), amount: cents(inv.total), description: `${c.name}, invoice ${inv.number}`, email: (inv.billTo && inv.billTo.email) || '', meta: { kind: 'cinv', token: inv.payToken, ref: inv.number }, back: `#inv.${inv.payToken}` };
        }
        // Saving a card for a ride: from the booking form, the card link, or after a decline.
        if (a.kind === 'card') {
          const t = str(a.token, 40) && db.trips.find((x) => x.cardToken === str(a.token, 40));
          if (!t || !onFile(t)) fail('This card link is not valid.', 404);
          if (t.status === 'cancelled' || (t.status === 'completed' && t.payment.status === 'paid')) fail('This ride is closed.');
          const c = findCompany(t.companyId);
          if (!cardsOn(c)) fail("Card payments aren't set up yet.");
          return { mode: 'setup', ...via(c), description: `${c.name}, card for ride ${t.ref}`, email: t.passengerEmail || '', name: t.passengerName || '', meta: { kind: 'card', token: t.cardToken, ref: t.ref }, back: `#card.${t.cardToken}` };
        }
        if (a.kind === 'quote') {
          const q = quoteByToken(a.token);
          const c = findCompany(q.companyId);
          const qs = qStatus(q, c);
          if (qs !== 'sent' && !(qs === 'accepted' && !q.card)) fail(qs === 'accepted' ? 'This quote is already booked.' : 'This quote is not open for booking.');
          if (!cardsOn(c)) fail("Card payments aren't set up yet.");
          const base = { mode: 'setup', ...via(c), description: `${c.name}, card for quote ${q.number}`, email: q.contact.email || '', name: q.contact.name, back: `#quote.${q.token}` };
          if (qStatus(q, c) === 'accepted') return { ...base, meta: { kind: 'quotecard', token: q.token, ref: q.number } };
          const { name, phone, smsOk } = bookingContact(a);
          const agreed = agreeTerms(c, a, name);
          return { ...base, name, meta: { kind: 'quote', token: q.token, name, phone, ref: q.number, ...(agreed ? { terms: agreed.version } : {}), ...(smsOk === undefined ? {} : { sms: smsOk ? '1' : '0' }) } };
        }
        fail('Unknown payment.');
      },
      // Records a payment Stripe confirmed. Safe to call twice for one session.
      async complete(p) {
        await ensure();
        const m = p.meta || {};
        let out = null;
        if (p.setup) {
          // A card saved on Stripe's page (setup mode): nothing was charged.
          const k = p.setup;
          // stripe: where the card lives at the gateway (field name kept from the Stripe-only days); gw says which gateway.
          const card = (by) => ({ brand: str(k.brand, 20) || 'Card', last4: str(k.last4, 4), exp: str(k.exp, 7), ...(str(k.label, 120) ? { label: str(k.label, 120) } : {}), savedAt: now().toISOString(), by: str(by, 80), stripe: { customer: str(k.customer, 80), pm: str(k.pm, 80), session: str(p.sessionId, 120), ...(GATEWAYS[k.gw] && k.gw !== 'stripe' ? { gw: k.gw } : {}) } });
          const same = (x) => x && x.stripe && x.stripe.session === p.sessionId;
          if (m.kind === 'plancard') {
            if (p.account !== 'platform') fail('Payment account does not match.', 403);
            const c = findCompany(m.company);
            if (!c) fail('Company not found.', 404);
            if (!same(c.billingCard)) {
              c.billingCard = card('Company admin');
              for (const inv of db.invoices.filter((i) => i.companyId === c.id && i.status === 'open')) { if (!(inv.charge && inv.charge.status === 'pending')) delete inv.charge; chargeInvoice(inv, c); }
            }
            meterTexts(); save(db);
            return { back: '#account', ref: 'your LimoRelay membership' };
          }
          if (m.kind === 'mycard') {
            const u = findUser(m.user);
            if (!u || u.role !== 'customer') fail('Customer not found.', 404);
            const c = findCompany(u.companyId);
            if (!acctRef(c) || acctRef(c) !== p.account) fail('Payment account does not match.', 403);
            if (!same(u.card)) saveCustomerCard(u, card(u.name));
            out = { back: '#account', ref: 'your card' };
          } else if (m.kind === 'acctcard') {
            const acc = db.accounts.find((x) => x.cardToken === m.token);
            if (!acc) fail('Account not found.', 404);
            const c = findCompany(acc.companyId);
            if (!acctRef(c) || acctRef(c) !== p.account) fail('Payment account does not match.', 403);
            if (!same(acc.card)) acc.card = card(acc.contact || acc.name);
            out = { back: `#acard.${acc.cardToken}`, ref: `the ${acc.name} account` };
          } else if (m.kind === 'card') {
            const t = db.trips.find((x) => x.cardToken === m.token);
            if (!t) fail('Trip not found.', 404);
            const c = findCompany(t.companyId);
            if (!acctRef(c) || acctRef(c) !== p.account) fail('Payment account does not match.', 403);
            if (!same(t.card)) {
              const cu = t.customerId && findUser(t.customerId);
              const k2 = card(cu ? cu.name : t.passengerName);
              if (cu) saveCustomerCard(cu, k2);
              if (!same(t.card)) attachCard(t, k2);
            }
            out = { back: `#card.${t.cardToken}`, ref: t.ref };
          } else if (m.kind === 'quote' || m.kind === 'quotecard') {
            const q = db.quotes.find((x) => x.token === m.token);
            if (!q) fail('Quote not found.', 404);
            const c = findCompany(q.companyId);
            if (!acctRef(c) || acctRef(c) !== p.account) fail('Payment account does not match.', 403);
            if (!same(q.card)) {
              const st = qStatus(q, c);
              if (m.kind === 'quote' && (st === 'sent' || st === 'expired')) {
                if (str(m.name, 80)) q.contact.name = str(m.name, 80);
                if (str(m.phone, 30)) q.contact.phone = str(m.phone, 30);
                if (m.sms === '1' || m.sms === '0') q.contact.smsOk = m.sms === '1';
                if (m.terms) q.termsAgreed = { version: str(m.terms, 20), at: now().toISOString(), by: str(m.name, 80) };
                bookQuote(q, str(m.name, 80), card(m.name));
                qlog(q, `Accepted online by ${str(m.name, 80)}, card ending ${str(k.last4, 4)} saved`, str(m.name, 80));
              } else if (st === 'accepted') quoteCard(q, card(m.name || q.contact.name));
              else qlog(q, `A card was saved after the quote was ${st}. Nothing was charged.`, 'Stripe');
            }
            out = { back: `#quote.${q.token}`, ref: q.number };
          } else fail('Unknown card.');
          syncFarmouts(); meterTexts(); save(db);
          return out;
        }
        if (m.kind === 'invoice') {
          if (p.account !== 'platform') fail('Payment account does not match.', 403);
          const inv = db.invoices.find((i) => i.id === m.id);
          if (!inv) fail('Invoice not found.', 404);
          if (inv.status !== 'paid') Object.assign(inv, { status: 'paid', paidAt: now().toISOString(), paidBy: `Card ending ${str(p.last4, 4) || '••••'}`, stripeSession: p.sessionId });
          meterTexts(); save(db);
          return { back: '#account', ref: inv.number };
        }
        if (m.kind === 'trip') {
          const t = db.trips.find((x) => x.id === m.id);
          if (!t) fail('Trip not found.', 404);
          const c = findCompany(t.companyId);
          if (!acctRef(c) || acctRef(c) !== p.account) fail('Payment account does not match.', 403);
          if (t.payment.stripeSession === p.sessionId) return { back: '', ref: t.ref };
          if (t.payment.status !== 'paid') {
            t.payment = { ...t.payment, status: 'paid', method: 'card', paidAt: now().toISOString(), last4: str(p.last4, 4), amount: round2(p.amount / 100), stripeSession: p.sessionId };
            log(t, 'paid', GATEWAYS[gwKind(c)], `Card payment $${money(p.amount / 100)}`);
          }
          out = { back: '', ref: t.ref };
        } else if (m.kind === 'cinv') {
          const inv = db.clientInvoices.find((x) => x.payToken === m.token);
          if (!inv) fail('Invoice not found.', 404);
          const c = findCompany(inv.companyId);
          if (!acctRef(c) || acctRef(c) !== p.account) fail('Payment account does not match.', 403);
          if (inv.stripeSession !== p.sessionId) {
            if (inv.status === 'open') { invoicePaid(inv, 'card', { paidBy: `Card ending ${str(p.last4, 4) || '••••'}`, stripeSession: p.sessionId, paidAmount: round2(p.amount / 100) }); officePaidMail(inv); }
            // Paid twice (or after it was voided): keep a note so the office refunds it.
            else inv.extraPayments = [...(inv.extraPayments || []), { at: now().toISOString(), amount: round2(p.amount / 100), session: p.sessionId }];
          }
          out = { back: `#inv.${inv.payToken}`, ref: inv.number };
        } else if (m.kind === 'quote') {
          const q = db.quotes.find((x) => x.token === m.token);
          if (!q) fail('Quote not found.', 404);
          const c = findCompany(q.companyId);
          if (!acctRef(c) || acctRef(c) !== p.account) fail('Payment account does not match.', 403);
          if (q.depositPaid && q.depositPaid.stripeSession === p.sessionId) return { back: `#quote.${q.token}`, ref: q.number };
          const st = qStatus(q, c);
          if (st === 'sent' || st === 'expired') {
            if (str(m.name, 80)) q.contact.name = str(m.name, 80);
            if (str(m.phone, 30)) q.contact.phone = str(m.phone, 30);
            if (m.sms === '1' || m.sms === '0') q.contact.smsOk = m.sms === '1';
            if (m.terms) q.termsAgreed = { version: str(m.terms, 20), at: now().toISOString(), by: str(m.name, 80) };
            bookQuote(q, str(m.name, 80), { method: 'card', last4: str(p.last4, 4) });
            q.depositPaid.stripeSession = p.sessionId; q.depositPaid.amount = round2(p.amount / 100);
            qlog(q, `Accepted online by ${str(m.name, 80)}, deposit $${money(p.amount / 100)} paid by card`, str(m.name, 80));
          } else {
            // Paid after the quote closed: keep a record so the office refunds it.
            qlog(q, `Deposit of $${money(p.amount / 100)} came in after the quote was ${st}. Refund it in Stripe if the event is off.`, 'Stripe');
          }
          out = { back: `#quote.${q.token}`, ref: q.number };
        } else fail('Unknown payment.');
        syncFarmouts(); meterTexts(); save(db);
        return out;
      },
      // Saved-card charges and refunds waiting for Stripe. The server runs each
      // one and reports back through chargeResult.
      async pendingCharges() {
        await ensure();
        if (payMode === 'demo') return [];
        const out = [];
        let dirty = false;
        for (const t of db.trips) {
          for (const x of (t.payment && t.payment.charges) || []) {
            if (x.status !== 'pending') continue;
            const c = findCompany(t.companyId), k = t.card && t.card.stripe;
            const orig = x.kind === 'refund' && t.payment.charges.find((y) => y.id === x.of);
            const gk = gwKind(c), name = GATEWAYS[gk];
            if (gk === 'stripe' && payMode !== 'stripe') continue;
            // A card saved with one gateway can't be charged through another one.
            const sameGw = !k || (k.gw || 'stripe') === gk;
            if (!acctRef(c) || !gwReady(c) || !sameGw || (x.kind === 'refund' ? !(orig && orig.ref) : !(k && k.customer && k.pm))) { finishCharge(t, x, { ok: false, error: !sameGw ? `This card was saved with ${GATEWAYS[k.gw || 'stripe']}. Add the card again` : x.kind === 'refund' ? `Refund it in ${name}` : `No card saved with ${name}` }); dirty = true; continue; }
            out.push({ tripId: t.id, id: x.id, kind: x.kind, amount: cents(x.amount), account: acctRef(c), gw: gwFor(c), customer: k && k.customer, pm: k && k.pm, refundOf: orig ? orig.ref : '', origAmount: orig ? cents(orig.amount) : 0,
              description: `${c.name}, ${x.kind === 'refund' ? 'refund for' : x.kind === 'extra' ? 'extras on' : x.kind === 'fee' ? 'fee for' : 'ride'} ${t.ref}`, meta: { kind: x.kind, trip: t.ref } });
          }
        }
        for (const inv of db.invoices) {
          if (!inv.charge || inv.charge.status !== 'pending' || payMode !== 'stripe') continue;
          const c = findCompany(inv.companyId), k = c && c.billingCard && c.billingCard.stripe;
          if (inv.status === 'paid') { inv.charge.status = 'paid'; dirty = true; continue; }
          if (!k || !k.customer || !k.pm) { inv.charge = { ...inv.charge, status: 'failed', error: 'No card saved with Stripe' }; dirty = true; continue; }
          out.push({ invoiceId: inv.id, id: inv.charge.id, kind: 'invoice', amount: cents(inv.total), account: null, gw: { kind: 'stripe' }, customer: k.customer, pm: k.pm, description: `LimoRelay ${inv.number}, ${c.name}`, meta: { kind: 'invoice', invoice: inv.number } });
        }
        for (const inv of db.clientInvoices) {
          if (!inv.charge || inv.charge.status !== 'pending') continue;
          const c = findCompany(inv.companyId), acc = db.accounts.find((x) => x.id === inv.accountId), k = acc && acc.card && acc.card.stripe;
          if (gwKind(c) === 'stripe' && payMode !== 'stripe') continue;
          const sameGw = !k || (k.gw || 'stripe') === gwKind(c);
          if (inv.status !== 'open' || !acctRef(c) || !gwReady(c) || !sameGw || !k || !k.customer || !k.pm) { inv.charge = { ...inv.charge, status: 'failed', error: inv.status !== 'open' ? 'Invoice no longer open' : !sameGw ? `The card was saved with ${GATEWAYS[k.gw || 'stripe']}. Ask for the card again` : `No card saved with ${GATEWAYS[gwKind(c)]}` }; dirty = true; continue; }
          out.push({ clientInvoiceId: inv.id, id: inv.charge.id, kind: 'acctinvoice', amount: cents(inv.total), account: acctRef(c), gw: gwFor(c), customer: k.customer, pm: k.pm, description: `${c.name}, invoice ${inv.number}`, meta: { kind: 'acctinvoice', invoice: inv.number } });
        }
        if (dirty) { syncFarmouts(); meterTexts(); save(db); }
        return out;
      },
      async chargeResult(r) {
        await ensure();
        if (r.clientInvoiceId) {
          const inv = db.clientInvoices.find((i) => i.id === r.clientInvoiceId);
          if (!inv || !inv.charge || inv.charge.id !== r.id || inv.charge.status !== 'pending' || r.retry) return false;
          acctChargeDone(inv, r);
          save(db);
          return true;
        }
        if (r.invoiceId) {
          const inv = db.invoices.find((i) => i.id === r.invoiceId);
          if (!inv || !inv.charge || inv.charge.id !== r.id || inv.charge.status !== 'pending' || r.retry) return false;
          const c = findCompany(inv.companyId);
          if (r.ok) Object.assign(inv, { status: 'paid', paidAt: now().toISOString(), paidBy: `Card ending ${inv.charge.last4}`, charge: { ...inv.charge, status: 'paid', ref: str(r.ref, 80) } });
          else {
            inv.charge = { ...inv.charge, status: 'failed', error: str(r.error, 200) || 'Card declined' };
            billingMail(c, 'billing', `we couldn't charge your card ending ${inv.charge.last4} for LimoRelay invoice ${inv.number} ($${money(inv.total)}): ${inv.charge.error}. Please add another card under My account, Membership, at ${siteUrl()}#account.`);
          }
          meterTexts(); save(db);
          return true;
        }
        const t = db.trips.find((x) => x.id === r.tripId);
        const x = t && (t.payment.charges || []).find((y) => y.id === r.id);
        if (!x || x.status !== 'pending' || r.retry) return false;
        finishCharge(t, x, { ok: !!r.ok, ref: r.ref, error: r.error });
        syncFarmouts(); meterTexts(); save(db);
        return true;
      },
      // The company admin connecting their Stripe account.
      async company(token) {
        await ensure();
        const u = sessionUser(token);
        if (u.role !== 'admin') fail('Only the company admin can connect card payments.', 403);
        payGate(u, token);
        const c = findCompany(u.companyId);
        return { id: c.id, name: c.name, email: c.email || u.email, stripe: c.stripe ? clone(c.stripe) : null };
      },
      // Square signed in (OAuth done on the server): keep the tokens sealed.
      async setGateway(companyId, kind, g) {
        await ensure();
        const c = findCompany(companyId);
        if (!c || !GATEWAYS[kind] || kind === 'stripe') fail('Company not found.', 404);
        c[kind] = { ready: true, sandbox: !!g.sandbox, sealed: opts.seal ? opts.seal(g.cred) : '', hint: str(g.hint, 60), connectedAt: now().toISOString(), by: str(g.by, 80) };
        c.gateway = kind;
        save(db);
        return gwPub(c);
      },
      // Renewed Square tokens.
      async updateGatewayCred(companyId, kind, cred) {
        await ensure();
        const c = findCompany(companyId);
        if (!c || !c[kind] || !opts.seal) return false;
        c[kind].sealed = opts.seal(cred);
        save(db);
        return true;
      },
      async setStripe(companyId, patch) {
        await ensure();
        const c = findCompany(companyId);
        if (!c) fail('Company not found.', 404);
        c.stripe = { ...(c.stripe || {}), ...patch };
        if (patch.ready && !c.stripe.connectedAt) c.stripe.connectedAt = now().toISOString();
        save(db);
        return clone(c.stripe);
      },
    };

    // What search engines see: the companies with an open booking page.
    const seoCo = (c) => ({ slug: c.slug, name: c.name, tagline: c.tagline || '', phone: c.phone || '', email: c.email || '', city: (c.signup && c.signup.city) || '', logo: !!(c.logo || c.banner), iconLogo: /^data:image\/\w+;base64,/.test(c.logo || ''), domain: c.domain || '', updated: c.updatedAt || c.createdAt || '' });
    const seoOpen = (c) => c && c.status === 'active' && !c.house && db.vehicles.some((v) => v.companyId === c.id && v.status === 'active');
    const seo = {
      async companies() { await ensure(); return db.companies.filter(seoOpen).map(seoCo); },
      async company(slug) { await ensure(); const c = db.companies.find((x) => x.slug === str(slug, 60)); return seoOpen(c) ? seoCo(c) : null; },
      async hostSlug(host) { await ensure(); return slugForHost(host); },
    };

    // ---- Phone agent ----------------------------------------------------------
    // An AI agent answers a company's phone (Twilio voice, see phoneagent.js).
    // It quotes from the company's own rates, books rides like an office phone
    // booking, tells callers where their ride is, cancels, and passes change
    // requests and anything else to the office. It only ever reads or changes
    // rides booked with the caller's own phone number.
    // What callers say when they book or ask about a ride, grouped by service.
    // The phone agent reads these (with each company's own additions) so it
    // understands every way of asking; the Phone agent tab shows them.
    const CALLER_PHRASES = [
      { group: 'Airport shuttle', means: 'Book an airport ride (get_quote, then book_ride). Ask the flight number for pickups.', phrases: [
        'I need a ride to the airport', 'I need a shuttle to SeaTac', 'Can you pick me up from the airport?', 'I am landing tomorrow at 6, can someone pick me up?',
        'Airport shuttle for 4 people', 'I need a ride from Sea-Tac to my hotel', 'Do you do airport drop-offs?', 'Shared shuttle or private shuttle?',
        'My flight is Alaska 331, arriving at 5', 'I need a ride to Paine Field', 'Can you take us from the cruise terminal to the airport?', 'Pier 66 to SeaTac',
        'Pier 91 pickup after our cruise', 'Do you meet us inside at baggage claim?', 'Curbside pickup please', 'We have 6 bags and 2 car seats',
      ] },
      { group: 'Black car service', means: 'Book a sedan or SUV ride (get_quote, then book_ride).', phrases: [
        'I need a black car', 'I need a car service', 'Book me a sedan', 'I need an SUV for 5 people', 'Can you send a car to my house at 5 am?',
        'I need a ride downtown', 'Point to point ride from Bellevue to Seattle', 'I need a driver for a business meeting', 'Corporate car for my client',
        'I need a car by the hour', 'Can I have a driver for 4 hours?', 'Round trip to Bellevue and back', 'I need a Tesla', 'Do you have a car with a car seat?',
        'I need a ride to Vancouver', 'How much to Portland?', 'I need a ride to the stadium for the game', 'Pick me up after the concert',
      ] },
      { group: 'Limousine and groups', means: 'Book a large vehicle (SUV, van, Sprinter, mini bus) or hourly ride. Weddings and events are bookings; custom tours go to the office.', phrases: [
        'I need a limo', 'I need a limousine for a wedding', 'Limo for prom', 'Party bus for a birthday', 'Sprinter van for 12 people', 'Van for a group of 10',
        'Bachelorette party ride', 'Night out downtown for 6 hours', 'Wedding transportation for the bridal party', 'Shuttle for wedding guests from the hotel',
        'Funeral transportation', 'Quinceañera limo', 'Anniversary dinner, something fancy', 'We need two cars for a group of 20',
        'Wine tour in Woodinville', 'Tour of Mount Rainier', 'City tour of Seattle',
      ] },
      { group: 'Prices and questions', means: 'Answer from the company details, or quote with get_quote.', phrases: [
        'How much is it to the airport?', 'What is your rate?', 'Do you charge by the hour?', 'Is gratuity included?', 'Are there any extra fees?',
        'What cars do you have?', 'How many people fit in the SUV?', 'How many bags can I bring?', 'Do you have car seats?', 'What areas do you serve?',
        'Are you open 24 hours?', 'How far ahead do I need to book?', 'Can I pay with card?', 'What is your cancellation policy?', 'Do you track my flight?',
        'What if my flight is late?', 'How long will the driver wait?',
      ] },
      { group: 'My reservation', means: 'Use find_rides, change_ride, cancel_ride or request_change for the caller\'s own rides.', phrases: [
        'I want to edit my reservation', 'Change my pickup time', 'My flight changed', 'Add a stop', 'Change the address', 'Add one more passenger',
        'Upgrade to an SUV', 'I want to cancel my ride', 'Did my booking go through?', 'Can you resend my confirmation?', 'I did not get the payment link',
      ] },
      { group: 'My chauffeur', means: 'Use find_rides for status; help_find_driver when they cannot find the car.', phrases: [
        'Where is my driver?', 'What is the status of my driver?', 'Is my car on the way?', 'How far away is my chauffeur?', 'What car is picking me up?',
        'I can\'t find my driver', 'I\'m at baggage claim and don\'t see anyone', 'The driver is not here yet', 'Can I talk to my driver?',
        'I left something in the car', 'I want to give feedback about my driver',
      ] },
    ];
    const DEFAULT_PHONE = { on: false, number: '', transferTo: '', greeting: '', notes: '', phrases: '', canCancel: true, onPage: true, chat: false, chatBook: false, fastVoice: false };
    const phcfg = (c) => ({ ...DEFAULT_PHONE, ...(c.phoneAgent || {}) });
    const callsOf = () => db.calls || (db.calls = []);
    // The agent acts as an office login named "Phone agent" (it is not stored as a user).
    const agentCtx = (c) => ({ token: null, user: { id: 'phone_agent', role: 'admin', name: 'Phone agent', companyId: c.id, active: true }, company: c, dirty: false });
    function asAgent(c, method, args) {
      const ctx = agentCtx(c);
      sweepDispatch(c);
      return M[method].fn(ctx, args || {});
    }
    const sayTime = (iso, c) => fmtLocal(iso, c, true);
    function callerTrips(c, key) {
      if (!key) return [];
      const since = now().getTime() - 12 * 3600e3;
      return db.trips.filter((t) => t.companyId === c.id && !t.officeDeleted && phoneKey(t.passengerPhone) === key && new Date(t.pickupAt).getTime() > since)
        .sort((a, b) => a.pickupAt.localeCompare(b.pickupAt)).slice(0, 8);
    }
    function rideBrief(t, c) {
      const v = tripView(t);
      return {
        ref: t.ref, status: t.noShow ? 'No-show' : STATUS_LABELS[t.status], pickupTime: sayTime(t.pickupAt, c), pickup: t.pickup, dropoff: t.dropoff || '',
        service: SERVICES[t.service], vehicleType: t.vehicleType, passengers: t.passengers, flight: t.flight || '', passengerName: t.passengerName,
        total: t.price ? t.price.total : null,
        chauffeur: v.driver ? v.driver.name.split(' ')[0] : null,
        car: v.vehicle ? [v.vehicle.color, v.vehicle.year, v.vehicle.name].filter(Boolean).join(' ') + (v.vehicle.plate ? `, plate ${v.vehicle.plate}` : '') : null,
        minutesAway: v.live ? v.live.etaMin : null,
        trackingLink: t.trackToken && ['en_route', 'arrived'].includes(t.status) ? trackUrl(t) : '',
      };
    }
    // Callers say "tomorrow at 6 pm"; the agent turns that into a date and a time.
    function agentPickup(c, a) {
      const iso = localToIso(str(a.date, 20), str(a.time, 20), c);
      if (!iso) fail('Give the pickup date as YYYY-MM-DD and the time as HH:MM (24-hour clock).');
      if (new Date(iso) < now()) fail('That pickup time has already passed. Ask for the date and time again.');
      return iso;
    }
    function agentBooking(c, a, from) {
      return {
        service: a.service === 'hourly' ? 'hourly' : 'transfer',
        pickup: str(a.pickup, 200), dropoff: str(a.dropoff, 200),
        pickupAt: agentPickup(c, a), hours: a.hours, passengers: Math.max(1, Math.round(num(a.passengers, 1))),
        vehicleType: a.vehicleType, flight: str(a.flight, 20), childSeats: a.childSeats || 0, boosterSeats: a.boosterSeats || 0, meetGreet: !!a.meetGreet,
        passengerName: str(a.passengerName, 80), passengerPhone: str(a.passengerPhone, 30) || str(from, 30), passengerEmail: str(a.passengerEmail, 120),
        notes: str(a.notes, 400), promoCode: str(a.promoCode, 30),
        ...(a.returnDate && a.returnTime && a.service !== 'hourly' ? { returnAt: agentPickup(c, { date: a.returnDate, time: a.returnTime }), returnFlight: str(a.returnFlight, 20) } : {}),
        ...(typeof a.textsOk === 'boolean' ? { smsOk: a.textsOk } : {}),
      };
    }
    const refKey = (r) => String(r || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const byRef = (c, r) => refKey(r) && db.trips.find((x) => x.companyId === c.id && refKey(x.ref) === refKey(r));
    function callerCanSee(call, t) { return !!call.key && phoneKey(t.passengerPhone) === call.key; }
    const AGENT_TOOLS = {
      // Prices for one vehicle type, or every type that seats the party.
      get_quote(c, call, a) {
        const b = agentBooking(c, a, call.from);
        const types = vehicleTypesFor(c).filter((x) => x.capacity >= b.passengers);
        if (!types.length) return { error: `No single vehicle seats ${b.passengers}. Offer to have the office call back about a group booking.` };
        const pick = a.vehicleType ? types.filter((x) => x.type === a.vehicleType) : types;
        if (!pick.length) return { error: `${a.vehicleType} does not seat ${b.passengers}. Options: ${types.map((x) => x.type).join(', ')}.` };
        // A website visitor asking for a price may not know the flight yet: the price does not depend on it.
        if (call.chat) { try { cleanBooking(c, { ...b, vehicleType: pick[0].type }, {}); } catch (e) { if (!(e instanceof ApiError) || !/flight/i.test(e.message)) throw e; b.flight = ''; b.returnFlight = ''; cleanBooking(c, { ...b, vehicleType: pick[0].type, flight: 'AA 100', ...(b.returnAt ? { returnFlight: 'AA 100' } : {}) }, {}); } }
        else cleanBooking(c, { ...b, vehicleType: pick[0].type }, {});
        const quotes = pick.map((x) => {
          const q = quoteFor(c, { ...b, vehicleType: x.type }, null);
          const o = { vehicleType: x.type, models: x.models, seats: x.capacity, bags: x.bags, total: q.total, gratuityIncluded: q.gratuity, miles: q.miles || null };
          if (b.returnAt) {
            const rq = quoteFor(c, { ...b, vehicleType: x.type, pickup: b.dropoff, dropoff: b.pickup, pickupAt: b.returnAt, flight: b.returnFlight || '', returnAt: undefined }, null);
            o.returnTotal = rq.total; o.roundTripTotal = round2(q.total + rq.total);
          }
          return o;
        });
        return { pickupTime: sayTime(b.pickupAt, c), service: SERVICES[b.service === 'hourly' ? 'hourly' : (isAirport(b.pickup) || isAirport(b.dropoff) ? 'airport' : 'transfer')], quotes, currency: c.rates.currency || 'USD', note: 'Totals include gratuity and fees. Tolls and extra waiting are added after the ride.' };
      },
      async book_ride(c, call, a) {
        const b = agentBooking(c, a, call.from);
        // No email given on the call: use the one this passenger gave us before, so the confirmation email still goes out.
        if (!/@/.test(b.passengerEmail || '')) {
          const k = phoneKey(b.passengerPhone);
          const u = k && db.users.find((x) => x.companyId === c.id && x.role === 'customer' && phoneKey(x.phone) === k && /@/.test(x.email || ''));
          const past = k && !u && db.trips.filter((x) => x.companyId === c.id && phoneKey(x.passengerPhone) === k && /@/.test(x.passengerEmail || '')).sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || '')))[0];
          if (u || past) b.passengerEmail = u ? u.email : past.passengerEmail;
        }
        if (call.chat) {
          b.passengerPhone = str(a.passengerPhone, 30);
          if ((call.booked || 0) >= CHAT_BOOK_PER_CHAT || chatBooksToday(c) >= CHAT_BOOK_PER_DAY) fail(`No more bookings can be made in this chat. Ask them to book on the booking page${c.phone ? ` or call ${c.phone}` : ''}.`);
        }
        if (!b.passengerName) fail("Ask for the passenger's name.");
        if (!phoneKey(b.passengerPhone)) fail("Ask for the passenger's mobile number.");
        if (!a.vehicleType) fail('Ask which vehicle they want.');
        checkNotice(c, b.pickupAt);
        const r = await asAgent(c, 'dispatch.createTrip', { booking: b });
        const t = db.trips.find((x) => x.id === r.id);
        t.byAgent = true;
        if (call.chat) t.webChat = true;
        log(t, 'note', call.chat ? 'Website chat' : 'Phone agent', call.chat ? 'Booked in the website chat' : `Booked on a call from ${call.from || 'a hidden number'}`);
        if (call.chat) { call.booked = (call.booked || 0) + 1; if (!call.callerName) call.callerName = t.passengerName; }
        let cardLink = false;
        if (onFile(t) && !t.card && (t.passengerPhone || t.passengerEmail)) { asAgent(c, 'dispatch.sendCardLink', { id: t.id }); cardLink = true; }
        call.refs = [...new Set([...(call.refs || []), t.ref])];
        call.outcome = 'booked';
        const rt = t.returnId && db.trips.find((x) => x.id === t.returnId);
        if (rt) { rt.byAgent = true; if (call.chat) rt.webChat = true; log(rt, 'note', 'Phone agent', `Return booked on a call from ${call.from || 'a hidden number'}`); call.refs = [...new Set([...(call.refs || []), rt.ref])]; }
        return { booked: true, ref: t.ref, ...(rt ? { returnRef: rt.ref, returnPickupTime: sayTime(rt.pickupAt, c), returnTotal: rt.price.total } : {}), pickupTime: sayTime(t.pickupAt, c), vehicleType: t.vehicleType, total: t.price.total, cardLinkTexted: cardLink, payNote: cardLink ? `A link to add a card was sent. ${chargeNote(c)}.` : t.accountId ? 'Billed to the company account.' : '' };
      },
      find_rides(c, call, a) {
        let list = callerTrips(c, call.key);
        if (refKey(a.ref)) {
          const t = byRef(c, a.ref);
          if (t && !callerCanSee(call, t)) return { error: 'That ride was booked with a different phone number. For privacy, offer to transfer the caller to the office.' };
          list = t ? [t] : [];
        }
        return { callerNumberKnown: !!call.key, rides: list.map((t) => rideBrief(t, c)) };
      },
      text_confirmation(c, call, a) {
        let t = a.ref ? byRef(c, a.ref) : null;
        if (a.ref && (!t || !callerCanSee(call, t))) return { error: 'No ride with that number was booked from this phone. For privacy, offer to transfer the caller to the office.' };
        if (!t) t = callerTrips(c, call.key).filter((x) => !['cancelled', 'completed', 'no_show'].includes(x.status)).sort((x, y) => x.pickupAt.localeCompare(y.pickupAt))[0];
        if (!t) return { error: 'No upcoming ride was booked from this phone. Ask for the booking number.' };
        const r = textConfirmation(t, 'Phone agent', 'the caller asked for it');
        return r.ok ? { sent: true, ref: t.ref, to: 'the mobile number on the ride' } : { error: `The text could not be sent: ${r.why}. Offer to read the details instead.` };
      },
      cancel_ride(c, call, a) {
        const t = byRef(c, a.ref);
        if (!t || !callerCanSee(call, t)) return { error: 'No ride with that number was booked from this phone. Offer to transfer to the office.' };
        if (!phcfg(c).canCancel) return { error: 'This company takes cancellations only from the office. Offer to transfer.' };
        if (!['confirmed', 'assigned', 'accepted'].includes(t.status)) return { error: 'This ride is already under way and cannot be cancelled by phone agent. Transfer to the office.' };
        const ct = cancelTerms(t);
        if (ct.fee > 0 && !a.acceptFee) return { needsFeeOk: true, fee: ct.fee, message: `Free cancellation ended ${sayTime(ct.freeUntil, c)}. Cancelling now costs $${money(ct.fee)}. Ask if they still want to cancel.` };
        t.status = 'cancelled';
        if (ct.fee > 0) t.cancelFee = ct.fee;
        setCancel(t, 'Passenger', 'Phone agent', str(a.reason, 300) || 'Cancelled on a phone call');
        log(t, 'cancelled', 'Phone agent', ct.fee > 0 ? `Cancelled on a call, late fee $${money(ct.fee)}` : 'Cancelled on a call');
        notify(t, 'cancelled');
        payStep(t);
        call.refs = [...new Set([...(call.refs || []), t.ref])];
        call.outcome = 'cancelled';
        return { cancelled: true, ref: t.ref, fee: ct.fee };
      },
      // Changes a ride like the office would. Call with preview first to get the new price.
      change_ride(c, call, a) {
        const t = byRef(c, a.ref);
        if (!t || !callerCanSee(call, t)) return { error: 'No ride with that number was booked from this phone. Ask for the booking number again, or take a message with request_change.' };
        const booking = {};
        if (a.date || a.time) {
          const lp = localParts(t.pickupAt, c.timezone);
          booking.pickupAt = agentPickup(c, { date: a.date || lp.date, time: a.time || `${String(lp.hour).padStart(2, '0')}:${String(lp.minute).padStart(2, '0')}` });
        }
        for (const k of ['pickup', 'dropoff', 'hours', 'passengers', 'vehicleType', 'flight', 'notes', 'childSeats', 'boosterSeats', 'meetGreet', 'passengerName']) if (a[k] != null && a[k] !== '') booking[k] = a[k];
        if (a.service) booking.service = a.service === 'hourly' ? 'hourly' : 'transfer';
        if (!Object.keys(booking).length) fail('Say what to change.');
        if (booking.vehicleType || booking.passengers) {
          const type = booking.vehicleType || t.vehicleType, pax = Math.round(num(booking.passengers, t.passengers));
          const vt = vehicleTypesFor(c).find((x) => x.type === type);
          if (!vt) fail(`${type} is not a vehicle this company runs.`);
          if (vt.capacity < pax) fail(`${type} seats ${vt.capacity}. Suggest a bigger vehicle.`);
        }
        const r = editTrip(agentCtx(c), t, { booking, preview: !!a.preview }, true);
        if (a.preview) return { preview: true, newTotal: r.price.total, oldTotal: t.price.total, difference: r.diff, note: r.diff > 0 && r.fareCharged ? 'The difference goes on the card on file.' : r.diff < 0 && r.fareCharged ? 'The difference is refunded to the card.' : '' };
        call.refs = [...new Set([...(call.refs || []), t.ref])];
        call.outcome = 'changed';
        log(t, 'note', 'Phone agent', `Changed on a call: ${r.changed.join(', ')}`);
        return { changed: r.changed, ref: t.ref, pickupTime: sayTime(t.pickupAt, c), newTotal: t.price.total, difference: r.diff, confirmationTexted: !!(t.passengerPhone && t.smsOk !== false) };
      },
      // The caller is at the pickup and cannot find the chauffeur: text the chauffeur
      // where they are, text the caller the car and tracking link, alert the office.
      help_find_driver(c, call, a) {
        let t = a.ref ? byRef(c, a.ref) : null;
        if (a.ref && (!t || !callerCanSee(call, t))) return { error: 'No ride with that number was booked from this phone. Ask for the booking number again.' };
        if (!t) {
          const soon = callerTrips(c, call.key).filter((x) => ['assigned', 'accepted', 'en_route', 'arrived', 'confirmed'].includes(x.status))
            .sort((x, y) => Math.abs(new Date(x.pickupAt) - now()) - Math.abs(new Date(y.pickupAt) - now()));
          t = soon[0];
        }
        if (!t) return { error: 'No ride today was booked from this phone. Ask for the booking number.' };
        const brief = rideBrief(t, c);
        const aff = !t.driverId && t.affiliate;
        const driver = t.driverId ? findUser(t.driverId) : aff && aff.driver ? aff.driver : null;
        const where = str(a.where, 200), who = t.passengerName || 'Your passenger', back = call.key ? call.from : t.passengerPhone;
        const msgs = [];
        if (driver && driver.phone) msgs.push({ recipient: driver.phone, channel: 'sms', kind: 'agent', body: `${c.name}: ${who} (${t.ref}) cannot find you.${where ? ` They are at: ${where}.` : ''}${back ? ` Call or text them at ${back}.` : ''}` });
        if (t.passengerPhone && (brief.car || brief.trackingLink)) msgs.push({ recipient: t.passengerPhone, channel: 'sms', kind: 'agent', body: `${c.name}: your chauffeur${brief.chauffeur ? ` ${brief.chauffeur}` : ''}${brief.car ? ` is in a ${brief.car}` : ''}.${brief.trackingLink ? ` See where the car is: ${brief.trackingLink}` : ''}` });
        for (const m of msgs) db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: t.id, ref: t.ref, at: now().toISOString(), ...m });
        inboxOf().unshift({ id: id('sms'), companyId: c.id, key: call.key || 'call-' + call.id, phone: str(call.from, 30), dir: 'in', body: `[Phone call] Passenger cannot find the chauffeur for ${t.ref}.${where ? ` Passenger is at: ${where}.` : ''}`, at: now().toISOString(), read: false, tripId: t.id, ref: t.ref, call: call.id });
        log(t, 'note', 'Phone agent', `Caller could not find the chauffeur${where ? ` (at ${where})` : ''}`);
        call.refs = [...new Set([...(call.refs || []), t.ref])];
        call.outcome = call.outcome || 'message';
        return { ...brief, chauffeurTexted: !!(driver && driver.phone), callerTexted: msgs.some((m) => m.recipient === t.passengerPhone), officeAlerted: true, chauffeurAssigned: !!driver };
      },
      // Messages for the office (lost items, complaints, billing, custom tours) land in the Inbox.
      request_change(c, call, a) {
        const what = str(a.details, 600);
        if (!what) fail('Say what the caller wants changed.');
        const t = a.ref ? byRef(c, a.ref) : null;
        const trip = t && callerCanSee(call, t) ? t : null;
        inboxOf().unshift({ id: id('sms'), companyId: c.id, key: call.key || 'call-' + call.id, phone: str(call.from, 30), dir: 'in', body: `[Phone call] ${str(a.callerName, 80) ? str(a.callerName, 80) + ': ' : ''}${what}`, at: now().toISOString(), read: false,
          tripId: trip ? trip.id : null, ref: trip ? trip.ref : '', call: call.id });
        if (trip) { log(trip, 'note', 'Phone agent', `Change asked on a call: ${what}`); call.refs = [...new Set([...(call.refs || []), trip.ref])]; }
        call.outcome = call.outcome || 'message';
        return { sent: true, message: 'The office has the request and will confirm by text or call.' };
      },
    };
    // Website chat (Dawit 2026-11-25): the visitor leaves a message for the office.
    AGENT_TOOLS.leave_message = (c, call, a) => {
      const what = str(a.details, 600), name = str(a.name, 80), phone = str(a.phone, 30), email = str(a.email, 120).toLowerCase();
      if (!what) fail('Say what the visitor needs.');
      if (!phoneKey(phone) && !emailOk(email)) fail('Ask for a phone number or an email address so the office can reply.');
      inboxOf().unshift({ id: id('sms'), companyId: c.id, key: phoneKey(phone) || 'chat-' + call.id, phone, dir: 'in', body: `[Website chat] ${name ? name + ': ' : ''}${what}${email ? ` (email ${email})` : ''}`, at: now().toISOString(), read: false, tripId: null, ref: '', call: call.id });
      if (name) call.callerName = name;
      call.outcome = 'message';
      return { sent: true, message: 'The office has the message and will reply by phone, text or email.' };
    };
    const CHAT_TOOLS = ['get_quote', 'leave_message'];
    // Bookings made in the chat: the visitor's phone is not verified, so they are capped.
    const CHAT_BOOK_PER_CHAT = 2, CHAT_BOOK_PER_DAY = 30;
    const chatBooksToday = (c) => { const day = now().toISOString().slice(0, 10); return callsOf().filter((x) => x.chat && x.companyId === c.id && String(x.at).slice(0, 10) === day).reduce((n, x) => n + (x.booked || 0), 0); };
    const chatCompany = (slug, host) => db.companies.find((x) => x.status === 'active' && x.phoneAgent && x.phoneAgent.chat && ((slug && x.slug === str(slug, 80)) || (host && x.domain && x.domain === str(host, 120).toLowerCase())));
    function voiceContext(c, call) {
      const pol = pcfg(c), r = c.rates, cfg = phcfg(c);
      const types = vehicleTypesFor(c).map((x) => `${x.type}: up to ${x.capacity} passengers, ${x.bags || '?'} bags (${x.models})`);
      const mine = callerTrips(c, call.key).filter((t) => LIVE_STATUS.includes(t.status));
      const p = localParts(now().toISOString(), c.timezone);
      return [
        `Company: ${c.name}${c.tagline ? ` (${c.tagline})` : ''}. Office phone: ${c.phone || 'not set'}. Email: ${c.email || 'not set'}. Time zone: ${c.timezone}.`,
        `Right now it is ${sayTime(now().toISOString(), c)} (${p.date}, ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} local).`,
        `Services: point-to-point transfers, airport rides, and by the hour (minimum ${r.minHours} hours).`,
        `Vehicles:\n- ${types.join('\n- ') || 'No vehicles listed yet.'}`,
        (() => {
          const ad = (c.pricing && c.pricing.addons) || {}, money = (n) => `$${Math.round(Number(n) * 100) / 100}`;
          const hourly = vehicleTypesFor(c).map((x) => `${x.type} ${money(r.hourly * (x.multiplier || 1))} an hour`).join(', ');
          return `Prices (for exact fares always use get_quote): by the hour ${hourly || `from ${money(r.hourly)} an hour`}, minimum ${r.minHours} hours. The shortest ride costs at least ${money(r.minFare)}. ${r.gratuityPct ? `A ${r.gratuityPct}% gratuity is included in quotes.` : ''} ${ad.childSeat ? `Car seat (infant to 5 years): ${money(ad.childSeat)} each, up to 3.` : ''} Booster seat (6 to 8 years): ${num(ad.boosterSeat, 0) ? `${money(ad.boosterSeat)} each` : 'free'}, up to 3. ${ad.meetGreet ? `Meet and greet inside the airport: ${money(ad.meetGreet)}.` : ''} Waiting time: ${money(r.waitPerMin)} a minute.`.replace(/\s+/g, ' ').trim();
        })(),
        ...(c.terms ? [`Company terms (for questions about policy):\n${str(c.terms, 1500)}`] : []),
        `Minimum notice for a booking: ${dcfg(c).minNoticeHours || 0} hours. Free cancellation until ${pol.cancelHours} hours before pickup; after that the fee is ${pol.cancelFeePct}% of the fare. Payment: ${cardsOn(c) ? `card, by a secure link we text after booking. ${chargeNote(c)}.` : 'the office arranges payment.'} Chauffeurs never take payment.`,
        `Caller's number: ${call.key ? call.from : 'hidden'}. ${mine.length ? `Their upcoming rides: ${mine.map((t) => `${t.ref} on ${sayTime(t.pickupAt, c)} from ${t.pickup} (${STATUS_LABELS[t.status]})`).join('; ')}.` : 'No upcoming rides booked from this number.'}`,
        ...(call.chat ? [`This is a written chat on the website, not a phone call. Booking page: ${linkBase(c)} . ${cfg.on && cfg.number ? `Phone line for bookings, changes and cancellations, answered day and night: ${cfg.number}.` : ''}`] : []),
        ...(cfg.notes ? [`Notes from the office (follow these):\n${str(cfg.notes, 3000)}`] : []),
        `Things callers say, and what they mean (callers use many other words too; go by the meaning):\n${CALLER_PHRASES.map((g) => `${g.group}: ${g.phrases.map((x) => `"${x}"`).join(', ')}. ${g.means}`).join('\n')}${cfg.phrases ? `\nMore phrases from the office: ${str(cfg.phrases, 2000).split(/\n+/).map((x) => x.trim()).filter(Boolean).map((x) => `"${x}"`).join(', ')}.` : ''}`,
      ].join('\n\n');
    }
    function callView(x) { return { ...clone(x), transcript: undefined, turns: (x.transcript || []).length }; }
    // Office: the agent's settings and the call log.
    def('dispatch.phoneAgent', STAFF, false, (ctx) => ({ settings: phcfg(ctx.company), phrases: CALLER_PHRASES, live: !!(live.voiceAgent), calls: callsOf().filter((x) => x.companyId === ctx.company.id).slice(0, 100).map(callView) }));
    def('dispatch.callDetail', STAFF, false, (ctx, a) => {
      const x = callsOf().find((y) => y.id === a.id && y.companyId === ctx.company.id);
      if (!x) fail('Call not found.', 404);
      return clone(x);
    });
    // ---- Missed-call text back (Dawit 2026-12-04) ------------------------------
    // A caller to the company's LimoRelay phone number who hangs up before
    // anyone talks, or whose call the office could not pick up, gets one text.
    const DEFAULT_MISSED = 'Sorry we missed your call! Book online at {link} or reply to this text and we will get right back to you.';
    const missedCfg = (c) => ({ on: !!(c.missedText && c.missedText.on), body: (c.missedText && c.missedText.body) || DEFAULT_MISSED });
    function missedTextBack(call) {
      const c = call && findCompany(call.companyId);
      if (!c || call.chat || call.missedSent) return false;
      const cfg = missedCfg(c);
      const key = phoneKey(call.from);
      if (!cfg.on || !key || key.length !== 10 || (db.smsOptOut || {})[key]) return false;
      const since = now().getTime() - 12 * 3600e3;
      if (db.messages.some((m) => m.kind === 'missed_call' && m.companyId === c.id && phoneKey(m.recipient) === key && new Date(m.at).getTime() > since)) return false;
      call.missedSent = now().toISOString();
      const body = `${c.name}: ${cfg.body.replace(/\{link\}/g, `${siteOf(c)}#book.${c.slug}`).replace(/\{company\}/g, c.name)} Reply STOP to opt out.`;
      db.messages.unshift({ id: id('msg'), companyId: c.id, tripId: null, ref: 'Missed call', at: now().toISOString(), recipient: call.from, channel: 'sms', kind: 'missed_call', body });
      return true;
    }
    def('dispatch.missedText', STAFF, false, (ctx) => {
      const since = now().getTime() - 30 * 86400e3;
      return { ...missedCfg(ctx.company), def: DEFAULT_MISSED, number: (ctx.company.phoneAgent && ctx.company.phoneAgent.number) || '', sent30: db.messages.filter((m) => m.companyId === ctx.company.id && m.kind === 'missed_call' && new Date(m.at).getTime() > since).length };
    });
    def('dispatch.saveMissedText', ['admin'], true, (ctx, a) => {
      const body = str(a.body, 300).replace(/\s+/g, ' ');
      if (body.length < 10) fail('Write the text.');
      if ((a.on === true || a.on === 'true') && !(ctx.company.phoneAgent && phoneKey(ctx.company.phoneAgent.number))) fail('Set up your LimoRelay phone number on this page first.');
      ctx.company.missedText = { on: a.on === true || a.on === 'true', body: body === DEFAULT_MISSED ? '' : body };
      return missedCfg(ctx.company);
    });
    def('dispatch.savePhoneAgent', STAFF, true, (ctx, a) => {
      if (ctx.user.role !== 'admin') fail('Only a company admin can change the phone agent.', 403);
      const s = a.settings || {};
      const number = str(s.number, 30), key = phoneKey(number);
      if (number && !key) fail('Enter the phone number the agent answers, for example (206) 555-0100.');
      if (key && db.companies.some((x) => x.id !== ctx.company.id && x.phoneAgent && phoneKey(x.phoneAgent.number) === key)) fail('Another company already uses that number for its phone agent.');
      const transferTo = str(s.transferTo, 30);
      if (transferTo && !phoneKey(transferTo)) fail('Enter a phone number to transfer calls to, or leave it blank.');
      if (s.on && !key) fail('Enter the phone number the agent answers before switching it on.');
      ctx.company.phoneAgent = { on: !!s.on, number, transferTo, greeting: str(s.greeting, 300), notes: str(s.notes, 3000), phrases: str(s.phrases, 2000), notesSeeded: true, canCancel: s.canCancel !== false, onPage: s.onPage !== false, chat: !!s.chat && s.chat !== 'false', chatBook: !!s.chatBook && s.chatBook !== 'false', fastVoice: !!s.fastVoice && s.fastVoice !== 'false' };
      return phcfg(ctx.company);
    });
    // Server side (phoneagent.js); never reachable from the browser API.
    const voice = {
      // A call came in to `to`. Returns null when no company's agent answers that number.
      async start({ to, from, sid }) {
        await ensure();
        const key = phoneKey(to);
        const c = key && db.companies.find((x) => x.status === 'active' && x.phoneAgent && (x.phoneAgent.on || (x.missedText && x.missedText.on)) && phoneKey(x.phoneAgent.number) === key);
        if (!c) return null;
        const cfg = phcfg(c);
        let call = callsOf().find((x) => x.sid && x.sid === str(sid, 64));
        if (!call) {
          call = { id: id('call'), companyId: c.id, sid: str(sid, 64), from: str(from, 30), key: phoneKey(from), at: now().toISOString(), endedAt: null, seconds: 0, outcome: '', refs: [], transcript: [] };
          const p = personForPhone(c.id, call.key);
          if (p.name) call.callerName = p.name;
          callsOf().unshift(call);
          if (db.calls.length > 2000) db.calls.length = 2000;
          save(db);
        }
        return {
          callId: call.id, company: { id: c.id, name: c.name, phone: c.phone || '' },
          greeting: cfg.greeting || `Thank you for calling ${c.name}. This is the virtual assistant. How can I help you today?`,
          transferTo: cfg.transferTo || c.phone || '', context: voiceContext(c, call), fastVoice: !!cfg.fastVoice, agentOn: !!cfg.on,
        };
      },
      // A visitor opened the chat on the booking page or the company's website.
      async chatStart({ slug, host, sid }) {
        await ensure();
        const c = chatCompany(slug, host);
        if (!c) return null;
        const call = { id: id('call'), companyId: c.id, sid: 'chat-' + str(sid, 60), chat: true, from: 'Website chat', key: '', at: now().toISOString(), endedAt: null, seconds: 0, outcome: '', refs: [], transcript: [] };
        callsOf().unshift(call);
        if (db.calls.length > 2000) db.calls.length = 2000;
        save(db);
        return { callId: call.id, company: { id: c.id, name: c.name, phone: c.phone || '' }, bookUrl: linkBase(c), canBook: !!phcfg(c).chatBook, context: voiceContext(c, call) };
      },
      // Which websites may show a company's chat (its own domain and the pages on the same site name).
      async chatInfo({ slug, host }) {
        await ensure();
        const c = chatCompany(slug, host);
        return c ? { slug: c.slug, name: c.name, domain: c.domain || '', color: c.color || '' } : null;
      },
      // Runs one of the agent's tools. Errors come back as { error } for the agent to explain.
      async tool(callId, name, input) {
        await ensure();
        const call = callsOf().find((x) => x.id === callId);
        const c = call && findCompany(call.companyId);
        if (!c || !AGENT_TOOLS[name]) return { error: 'Unknown tool.' };
        if (call.chat && !CHAT_TOOLS.includes(name) && !(name === 'book_ride' && phcfg(c).chatBook)) return { error: 'Not available in the website chat.' };
        if (!call.chat && name === 'leave_message') return { error: 'Unknown tool.' };
        try {
          const out = await AGENT_TOOLS[name](c, call, input || {});
          sweepDispatch(c, true); syncFarmouts(); syncCredits(); meterTexts(); save(db);
          return out;
        } catch (e) {
          if (e instanceof ApiError) return { error: e.message };
          throw e;
        }
      },
      async say(callId, who, text) {
        await ensure();
        const call = callsOf().find((x) => x.id === callId);
        if (!call || !str(text)) return;
        call.transcript.push({ at: now().toISOString(), who: ['agent', 'system'].includes(who) ? who : 'caller', text: str(text, 2000) });
        if (call.transcript.length > 300) call.transcript.splice(0, call.transcript.length - 300);
        save(db);
      },
      // The call ended (hung up, transferred or timed out).
      async end(callId, { outcome, seconds, sid } = {}) {
        await ensure();
        const call = callsOf().find((x) => (callId && x.id === callId) || (sid && x.sid === str(sid, 64)));
        if (!call) return;
        if (!call.endedAt) call.endedAt = now().toISOString();
        if (seconds) call.seconds = Math.round(num(seconds, 0));
        if (outcome && (!call.outcome || outcome === 'transferred' || outcome === 'missed')) call.outcome = str(outcome, 30);
        if (!call.outcome) call.outcome = call.transcript.some((x) => x.who === 'caller') ? 'answered' : 'hung up';
        if (call.outcome === 'hung up' || outcome === 'missed') missedTextBack(call);
        save(db);
      },
    };

    return {
      call,
      seo,
      voice,
      pay,
      hl,
      // A text someone sent to the platform's Twilio number.
      // The driver pressed a key on the wake-up call.
      async wakeAnswer({ key, digits }) {
        await ensure();
        const t = str(key, 40) && db.trips.find((x) => x.wake && x.wake.key === str(key, 40));
        if (!t) return { ok: false };
        if (String(digits || '').trim() !== '1') return { ok: false, found: true };
        wakeConfirm(t, 'Phone'); save(db);
        return { ok: true };
      },
      async inboundSms(msg) {
        await ensure();
        const r = takeInbound(msg || {});
        if (r.ok && !r.duplicate) save(db);
        return r;
      },
      // Texts and emails waiting to go out, marked as sending. Anything older
      // than olderThanMin is only logged (old data, or a restart mid-send).
      async outbox(olderThanMin) {
        await ensure();
        const out = [];
        const cutoff = now().getTime() - (olderThanMin || 15) * 60e3;
        let changed = db.messages.some((m) => !m.metered);
        meterTexts();
        for (const m of db.messages) {
          if (m.delivery) continue;
          changed = true;
          if (new Date(m.at).getTime() < cutoff) { m.delivery = { status: 'logged' }; continue; }
          m.delivery = { status: 'sending' };
          const c = m.companyId ? findCompany(m.companyId) || {} : { name: 'LimoRelay', email: PLATFORM_EMAIL };
          const base = (opts.publicUrl || '').replace(/#.*$/, '');
          // Passenger emails about a trip end with the company's terms (Dawit 2026-10-29).
          const t = m.tripId && m.channel === 'email' && db.trips.find((x) => x.id === m.tripId);
          const toPassenger = t && String(t.passengerEmail || '').toLowerCase() === String(m.recipient || '').toLowerCase();
          const body = toPassenger && c.slug && !/#terms\./.test(m.body) ? `${m.body}\n\nTerms and Conditions: ${base}#terms.${c.slug}` : m.body;
          out.push({ id: m.id, channel: m.channel, recipient: m.recipient, body, ...(m.wakeKey ? { answerUrl: `${(opts.publicUrl || '').replace(/#.*$/, '')}twilio/wake?k=${m.wakeKey}` } : {}), ...(m.bridgeTo ? { bridgeTo: m.bridgeTo } : {}), kind: m.kind || '', subject: m.subject || '', ref: m.ref || '', replyTo: m.replyTo || '', company: { name: c.name || '', email: c.email || '', phone: c.phone || '', color: c.color || '', logoData: m.channel === 'email' ? c.logo || '' : '', bannerData: m.channel === 'email' ? c.banner || '' : '', logoUrl: c.logo && c.slug && base ? `${base}logo/${c.slug}.${(c.logo.match(/^data:image\/(\w+)/) || [])[1] || 'png'}?v=${fnv(c.logo).toString(36)}` : '', termsUrl: c.slug && base ? `${base}#terms.${c.slug}` : '' } });
        }
        if (changed) save(db);
        return out;
      },
      // A company's logo as a file, for emails (email apps don't show data: pictures).
      async logo(slug) {
        await ensure();
        const c = db.companies.find((x) => x.slug === String(slug || ''));
        const m = c && c.logo && c.logo.match(/^data:(image\/\w+);base64,(.+)$/);
        return m ? { type: m[1], buf: Buffer.from(m[2], 'base64') } : null;
      },
      async delivered(results) {
        await ensure();
        for (const r of results) {
          const m = db.messages.find((x) => x.id === r.id);
          if (m) m.delivery = { status: r.status, at: now().toISOString(), ...(r.via ? { via: r.via } : {}), ...(r.error ? { error: str(r.error, 200) } : {}) };
        }
        if (results.length) save(db);
      },
      // Web Push messages to send: anything new in each subscribed person's feed.
      async pushOutbox() {
        await ensure();
        const subs = db.pushSubs || [], out = [];
        if (!subs.length) return out;
        let changed = false;
        for (const userId of [...new Set(subs.map((x) => x.userId))]) {
          const u = findUser(userId), c = u && u.companyId ? findCompany(u.companyId) : null;
          if (!u || u.active === false || (c && c.status !== 'active')) {
            if (!u || u.active === false) { db.pushSubs = db.pushSubs.filter((x) => x.userId !== userId); changed = true; }
            continue;
          }
          const feed = feedFor(u), seen = new Set(u.pushSeen || []);
          const fresh = feed.filter((n) => !seen.has(n.key));
          if (!fresh.length) continue;
          for (const n of fresh) seen.add(n.key);
          u.pushSeen = [...seen].slice(-80); changed = true;
          const mine = db.pushSubs.filter((x) => x.userId === userId);
          for (const n of fresh.slice(0, 3).reverse()) for (const sub of mine) out.push({ endpoint: sub.endpoint, keys: sub.keys ? clone(sub.keys) : null, payload: { title: n.title, body: n.body, hash: n.hash, tag: n.key } });
        }
        if (changed) save(db);
        return out;
      },
      // Subscriptions the push service says are gone (app removed, permission revoked).
      async pushGone(endpoints) {
        await ensure();
        const before = (db.pushSubs || []).length;
        db.pushSubs = (db.pushSubs || []).filter((x) => !endpoints.includes(x.endpoint));
        if (db.pushSubs.length !== before) save(db);
      },
      // Upcoming trips, for warming the maps and flight caches.
      async upcoming(hours) {
        await ensure();
        const n = now().getTime();
        return db.trips.filter((t) => !['completed', 'cancelled'].includes(t.status) && Math.abs(new Date(t.pickupAt).getTime() - n) < (hours || 36) * 3600e3).map((t) => {
          const kind = flightKind(t);
          return { pickup: t.pickup, dropoff: t.dropoff || '', stops: t.stopList || [], flight: t.flight ? normFlight(t.flight) : '', kind, sched: t.flight ? flightSched(t, kind) : null, airport: airportCode(kind === 'arrival' ? t.pickup : t.dropoff) };
        });
      },
      async reset() { db = null; save(null); seeding = seed().then((d) => { db = d; save(db); seeding = null; return d; }); await seeding; },
      reload() { if (!reloadEachCall) db = null; },
      // Runs the dispatch timers (accept deadlines, reminders) without a request.
      async tick() {
        await ensure();
        let changed = false;
        // Unpaid rides first, so a ride cancelled now gets no reminder.
        if (payDeadlineTick()) changed = true;
        for (const c of db.companies) if (c.status === 'active' && sweepDispatch(c, true)) changed = true;
        if (billingTick()) changed = true;
        if (autoInvoiceTick()) changed = true;
        if (invoiceRemindTick()) changed = true;
        if (purgeDeleted()) changed = true;
        if (marketingTick()) changed = true;
        if (crmDigestTick()) changed = true;
        if (leadTick()) changed = true;
        if (automationTick()) changed = true;
        if (salesSeriesTick()) changed = true;
        if (changed) { syncFarmouts(); syncCredits(); meterTexts(); save(db); }
        return changed;
      },
    };
  }

  const TEXT_PRICE = DEFAULT_TEXTS.perText.toFixed(2);
  return { TEXT_PRICE, SETUP_HELP_PRICE, createCore, bagFits, exactAddress, typesBySize, MSG_TEMPLATES, INCIDENT_KINDS, setProviders, routeVia, TEMPS, MUSIC, MAX_STOPS, STOP_WAITS, DEFAULT_POLICY, quote, estimateRoute, suggestPlaces, isAirport, flightStatus, normFlight, ApiError, CANCEL_WHO, VEHICLE_TYPES, SERVICES, EVENT_TYPES, STATUS_LABELS, DRIVER_FLOW, PLANS, PLATFORM_EMAIL, DEFAULT_AUTOFARM, DEFAULT_DISPATCH, DEFAULT_RATES, DEFAULT_PRICING, VEHICLE_STATUS, MAINT_KINDS, PAY_TYPES, DAYS, AIRLINES };
});
