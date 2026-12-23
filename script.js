/* ==========================================================================
   Smart Library Seat Booking System (student portal) — script.js
   Vanilla JavaScript + browser LocalStorage. No framework, no backend.

   Sections, in order:
     1. STORAGE        LocalStorage data layer, demo data, helpers
     2. NOTIFICATIONS  toasts, browser notifications, notification centre
     3. BOOKING        booking rules, expiry, seat-QR verification, My Bookings
     4. WAITING LIST   queue, seat offers with a 10-minute claim time
     5. BOOK A SEAT    calendar, floor map, filters, favourites, recommendations
     6. QR CODES       booking QR, seat QR, scanner, manual fallback
     7. DASHBOARD
     8. STUDY ANALYTICS
     9. REPORT A PROBLEM (complaints, local only)
    10. APP            UI helpers, router, My Profile, start-up
   ========================================================================== */
'use strict';

/* ###################  STORAGE  ################### */
/* ==========================================================================
   storage.js — LocalStorage data layer + shared helpers
   Keys: library_seats, library_bookings, library_student,
         library_waiting_list, library_notifications, library_settings
   ========================================================================== */

/* ---- Library zones (50 seats in total) ---- */
const ZONES = {
  silent:   { name: 'Silent Study Zone',   prefix: 'A', count: 14, cluster: 0, features: ['Quiet desk', 'Desk lamp', 'Power outlet'] },
  general:  { name: 'General Study Zone',  prefix: 'B', count: 12, cluster: 6, features: ['Shared table', 'Natural light', 'Power outlet'] },
  group:    { name: 'Group Study Zone',    prefix: 'C', count: 12, cluster: 4, features: ['Group table', 'Whiteboard nearby', 'Power outlet'] },
  computer: { name: 'Computer Study Zone', prefix: 'D', count: 12, cluster: 0, features: ['Desktop PC', 'Dual monitor', 'Power outlet'] }
};
const STATUSES = ['reserved', 'checked_in', 'completed', 'expired', 'cancelled'];

/* ---- Small helpers used everywhere ---- */
const Util = {
  pad: n => String(n).padStart(2, '0'),
  time(ts) { const d = new Date(ts); return Util.pad(d.getHours()) + ':' + Util.pad(d.getMinutes()); },
  date(ts) { return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); },
  dateTime(ts) { return ts ? Util.date(ts) + ', ' + Util.time(ts) : '—'; },
  dateKey(ts) { const d = new Date(ts); return d.getFullYear() + '-' + Util.pad(d.getMonth() + 1) + '-' + Util.pad(d.getDate()); },
  /* 'YYYY-MM-DD' + minutes after midnight -> local timestamp */
  fromDateTime(key, minutes) { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 0, minutes).getTime(); },
  duration(ms) {
    const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60);
    return h ? h + 'h ' + Util.pad(m % 60) + 'm' : m + 'm';
  },
  hours: ms => (ms / 3600000).toFixed(1),
  clock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return (h ? h + ':' + Util.pad(m) : Util.pad(m)) + ':' + Util.pad(s % 60);
  },
  esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  uid(n = 6) { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, x => (x % 36).toString(36)).join('').toUpperCase(); },
  ago(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return Util.date(ts);
  }
};

const Store = (() => {
  const KEYS = {
    seats: 'library_seats', bookings: 'library_bookings', student: 'library_student',
    waiting: 'library_waiting_list', notifications: 'library_notifications', settings: 'library_settings',
    complaints: 'library_complaints'
  };
  const SCHEMA = 4;   // bump when the stored data layout changes (old data is replaced)
  const DEFAULT_SETTINGS = { graceMinutes: 15, durationHours: 2, offerMinutes: 10, openHour: 8, closeHour: 22, maxActive: 2, maxDailyHours: 6, schema: SCHEMA };
  const DEMO_STUDENT = { name: 'Sara Ahmed', studentId: 'BSCS-2024-014', department: 'Computer Science', semester: '5', email: 'sara.ahmed@student.example.edu', favoriteZone: 'silent', favoriteSeats: ['A-06'] };
  /** Student ID of the saved profile (history samples are attached to it). */
  function profileId() { try { const s = JSON.parse(localStorage.getItem(KEYS.student)); if (s && s.studentId) return s.studentId; } catch (e) { /* ignore */ } return DEMO_STUDENT.studentId; }

  /* ---------- default / sample data ---------- */
  function buildSeats() {
    const out = [];
    const notes = { 'A-14': 'Under maintenance', 'B-12': 'Reserved for library staff', 'D-12': 'Computer out of order' };
    Object.entries(ZONES).forEach(([zone, z]) => {
      for (let i = 1; i <= z.count; i++) {
        const id = z.prefix + '-' + Util.pad(i);
        const features = z.features.slice();
        if (i % 4 === 1) features.push('Window side');
        out.push({ id, zone, number: i, features, unavailable: !!notes[id], note: notes[id] || '', qrToken: Util.uid(10) });
      }
    });
    return out;
  }

  /* Sample bookings by other (demo) students so the map shows every colour. */
  function buildSeedBookings() {
    const now = Date.now(), M = 60000, grace = DEFAULT_SETTINGS.graceMinutes;
    const names = ['Ayesha Khan', 'Bilal Ahmed', 'Hamza Raza', 'Sana Malik', 'Usman Tariq', 'Maryam Noor', 'Zain Ali', 'Hira Shah',
      'Omar Farooq', 'Iqra Siddiqui', 'Daniyal Mirza', 'Laiba Qureshi', 'Talha Memon', 'Nimra Baloch', 'Fahad Soomro'];
    const occupied = ['A-02', 'A-05', 'A-09', 'B-03', 'B-04', 'C-02', 'C-05', 'D-03', 'D-07', 'D-08'];
    const reserved = ['A-03', 'B-01', 'C-07', 'D-01', 'D-05'];
    const list = [];
    const make = (seatId, i, start, hours, status) => ({
      id: 'LSB-D' + Util.pad(i + 1), seatId, studentId: 'DEMO-' + Util.pad(i + 1), studentName: names[i],
      start, end: start + hours * 60 * M, checkInDeadline: start + grace * M, status,
      createdAt: now - 40 * M, checkedInAt: status === 'checked_in' ? start + 4 * M : null, checkedOutAt: null,
      studyMs: 0, qrToken: Util.uid(12), reminded: true, remindedLast: true, endingSoon: true, overstay: false, demo: true
    });
    occupied.forEach((s, i) => list.push(make(s, i, now - (20 + i * 7) * M, 2 + (i % 3), 'checked_in')));
    reserved.forEach((s, i) => list.push(make(s, occupied.length + i, now + (15 + i * 12) * M, 2, 'reserved')));

    // realistic study history for the demo student (days ago, seat, start hour, status, minutes studied)
    const me = profileId();
    [[1, 'A-06', 10, 'completed', 112], [2, 'D-03', 14, 'completed', 95], [3, 'A-06', 9, 'completed', 124], [4, 'C-02', 16, 'completed', 58],
     [5, 'B-04', 11, 'expired', 0], [6, 'A-08', 10, 'completed', 101], [8, 'D-05', 13, 'completed', 88], [9, 'A-06', 10, 'cancelled', 0],
     [11, 'C-07', 15, 'completed', 116], [14, 'A-06', 9, 'completed', 119], [16, 'B-02', 12, 'completed', 70], [20, 'D-09', 14, 'completed', 104]
    ].forEach(([ago, seatId, hour, status, mins], i) => {
      const day = new Date(); day.setDate(day.getDate() - ago); day.setHours(hour, 0, 0, 0);
      const start = day.getTime(), done = status === 'completed';
      list.push({
        id: 'LSB-H' + Util.pad(i + 1), seatId, studentId: me, studentName: DEMO_STUDENT.name, start, end: start + 2 * 60 * M,
        checkInDeadline: start + grace * M, status, createdAt: start - 86400000,
        checkedInAt: done ? start + 4 * M : null, checkedOutAt: done ? start + (4 + mins) * M : null, studyMs: done ? mins * M : 0,
        qrToken: Util.uid(12), reminded: true, remindedLast: true, endingSoon: true, overstay: false, history: true
      });
    });
    return list;
  }

  const defaults = {   // (functions below may use profileId())
    seats: buildSeats, bookings: buildSeedBookings,
    student: () => ({ ...DEMO_STUDENT, favoriteSeats: DEMO_STUDENT.favoriteSeats.slice() }),
    waiting: () => [], settings: () => ({ ...DEFAULT_SETTINGS }),
    notifications: () => [{ id: Util.uid(8), type: 'info', title: 'Welcome', message: 'Demo data is loaded. Reserve a seat from Book a Seat to get started.', level: 'info', time: Date.now(), read: false }],
    complaints: () => {
      const me = profileId(), now = Date.now(), D = 86400000;
      return [
        { id: 'CMP-D1', studentId: me, category: 'wifi', seatId: 'D-04', description: 'The Wi-Fi disconnects every few minutes near the computer desks.', image: null, status: 'resolved', createdAt: now - 6 * D,
          timeline: [{ at: now - 6 * D, text: 'Report saved on this device' }, { at: now - 4 * D, text: 'Marked as resolved by you' }] },
        { id: 'CMP-D2', studentId: me, category: 'light', seatId: 'A-11', description: 'The desk lamp at A-11 flickers and goes off after a while.', image: null, status: 'open', createdAt: now - 1 * D,
          timeline: [{ at: now - 1 * D, text: 'Report saved on this device' }] }
      ];
    }
  };

  /* ---------- validation of stored data ---------- */
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const valid = {
    seats: a => Array.isArray(a) && a.length > 0 && a.every(s => isObj(s) && typeof s.id === 'string' && ZONES[s.zone] && typeof s.qrToken === 'string'),
    bookings: a => Array.isArray(a) && a.every(b => isObj(b) && typeof b.id === 'string' && typeof b.seatId === 'string' &&
      Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start && STATUSES.includes(b.status) && typeof b.qrToken === 'string'),
    student: v => v === null || (isObj(v) && typeof v.studentId === 'string' && typeof v.name === 'string'),
    waiting: a => Array.isArray(a) && a.every(e => isObj(e) && typeof e.id === 'string' && Number.isFinite(e.start) && Number.isFinite(e.end)),
    notifications: a => Array.isArray(a) && a.every(n => isObj(n) && typeof n.id === 'string'),
    complaints: a => Array.isArray(a) && a.every(c => isObj(c) && typeof c.id === 'string' && typeof c.studentId === 'string'),
    settings: v => isObj(v) && v.schema === SCHEMA && ['graceMinutes', 'durationHours', 'offerMinutes', 'openHour', 'closeHour', 'maxActive', 'maxDailyHours'].every(k => Number.isFinite(v[k]))
  };

  /* ---------- CRUD ---------- */
  function write(name, value) {
    try { localStorage.setItem(KEYS[name], JSON.stringify(value)); return true; }
    catch (e) { console.error('[Store] could not save ' + KEYS[name], e); return false; }
  }
  function read(name) {
    let value;
    try {
      const raw = localStorage.getItem(KEYS[name]);
      if (raw !== null) {
        value = JSON.parse(raw);
        if (valid[name](value)) return value;
        console.warn('[Store] invalid data in ' + KEYS[name] + ' — restoring defaults');
      }
    } catch (e) { console.warn('[Store] unreadable data in ' + KEYS[name] + ' — restoring defaults'); }
    value = defaults[name]();
    write(name, value);
    return value;
  }
  function update(name, fn) {
    const value = read(name), result = fn(value);
    const next = result === undefined ? value : result;
    write(name, next);
    return next;
  }
  function remove(name) { try { localStorage.removeItem(KEYS[name]); } catch (e) { /* ignore */ } }

  /** Create every key on first visit (sample seats load automatically). */
  function init() {
    try {   // data from an older version of this app is replaced (the student profile is kept)
      const old = JSON.parse(localStorage.getItem(KEYS.settings));
      if (old && old.schema !== SCHEMA) ['seats', 'bookings', 'waiting', 'notifications', 'settings', 'complaints'].forEach(remove);
    } catch (e) { /* unreadable settings are restored by read() */ }
    Object.keys(KEYS).forEach(read);
  }

  /** Reset demo data. The student profile is kept unless keepProfile is false. */
  function resetDemo(keepProfile = true) {
    Object.keys(KEYS).forEach(k => { if (!(keepProfile && k === 'student')) remove(k); });
    init();
  }

  return { KEYS, read, write, update, remove, init, resetDemo, defaultSettings: DEFAULT_SETTINGS };
})();

/* ###################  NOTIFICATIONS  ################### */
/* ==========================================================================
   notifications.js — in-app notifications, toasts and browser notifications
   ========================================================================== */

const Notify = (() => {
  const ICON = { success: 'check', info: 'bell', warning: 'clock', error: 'x' };

  function toast(message, level = 'info') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast ' + level;
    el.setAttribute('role', 'status');
    el.innerHTML = UI.icon(ICON[level] || 'bell') + '<span>' + Util.esc(message) + '</span>';
    root.appendChild(el);
    while (root.children.length > 4) root.firstChild.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, 4500);
  }

  /** Save a notification, show a toast and (if allowed) a browser notification. */
  function push(type, title, message, level = 'info') {
    Store.update('notifications', list => {
      list.unshift({ id: Util.uid(8), type, title, message, level, time: Date.now(), read: false });
      return list.slice(0, 100);
    });
    toast(title + ' — ' + message, level);
    try {
      if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body: message });
    } catch (e) { /* some mobile browsers only allow service-worker notifications */ }
    UI.updateChrome();
    if (UI.current() === 'notifications') render();
  }

  const unread = () => Store.read('notifications').filter(n => !n.read).length;
  function markAllRead() { Store.update('notifications', l => l.map(n => ({ ...n, read: true }))); UI.updateChrome(); }
  function clearAll() { Store.write('notifications', []); UI.updateChrome(); render(); }

  function requestPermission() {
    if ('Notification' in window && Notification.permission === 'default') {
      try { Notification.requestPermission().then(render); } catch (e) { /* ignore */ }
    }
  }

  const TYPE_ICON = {
    booking_success: 'check', qr_generated: 'qr', reminder: 'clock', expired: 'x', released: 'seat',
    waiting_offer: 'list', position: 'list', completed: 'check', checkin: 'check', checkout: 'check', cancelled: 'x', ending: 'clock', overstay: 'clock', complaint: 'flag', info: 'bell'
  };

  /** Notifications page. */
  function render() {
    const box = document.getElementById('view-notifications');
    if (!box) return;
    const list = Store.read('notifications');
    const canAsk = 'Notification' in window && Notification.permission === 'default';
    box.innerHTML = `
      <div class="toolbar">
        <p class="muted">${list.length ? unread() + ' unread of ' + list.length : 'Nothing here yet.'}</p>
        <div class="row">
          ${canAsk ? '<button class="btn ghost" data-act="perm">Enable browser notifications</button>' : ''}
          <button class="btn ghost" data-act="read" ${list.length ? '' : 'disabled'}>Mark all as read</button>
          <button class="btn ghost danger" data-act="clear" ${list.length ? '' : 'disabled'}>Clear all</button>
        </div>
      </div>
      ${list.length ? '<ul class="notif-list">' + list.map(n => `
        <li class="notif ${n.level} ${n.read ? '' : 'unread'}">
          <span class="notif-ico">${UI.icon(TYPE_ICON[n.type] || 'bell')}</span>
          <div><strong>${Util.esc(n.title)}</strong><p>${Util.esc(n.message)}</p></div>
          <time title="${Util.esc(Util.dateTime(n.time))}">${Util.ago(n.time)}</time>
        </li>`).join('') + '</ul>'
        : '<div class="empty"><p>Booking updates, reminders and seat offers will appear here.</p></div>'}`;
  }

  function init() {
    document.getElementById('view-notifications').addEventListener('click', e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'read') { markAllRead(); render(); }
      if (a.dataset.act === 'clear') clearAll();
      if (a.dataset.act === 'perm') requestPermission();
    });
  }

  /** Open the page: show unread highlights first, then mark them read. */
  function open() { render(); markAllRead(); }

  return { push, toast, render, open, init, unread, markAllRead, requestPermission };
})();

/* ###################  BOOKING  ################### */
/* ==========================================================================
   BOOKING RULES — create, expire, seat-QR check-in/out, cancel, limits
   plus the "My bookings" page.
   ========================================================================== */
const Booking = (() => {
  const MIN = 60000;
  const ACTIVE = ['reserved', 'checked_in'];
  const EARLY_CHECKIN = 10 * MIN;            // check-in opens 10 minutes before the start time

  const all = () => Store.read('bookings');
  const me = () => Store.read('student');
  const settings = () => Store.read('settings');
  const mine = () => { const s = me(); return s ? all().filter(b => b.studentId === s.studentId) : []; };
  const byId = id => all().find(b => b.id === id);
  const seatOf = id => Store.read('seats').find(s => s.id === id);
  const fail = (code, message) => ({ ok: false, code, message });
  const changed = () => document.dispatchEvent(new CustomEvent('library:changed'));
  const overlaps = (aS, aE, bS, bE) => aS < bE && bS < aE;

  /** Snapshot of everything that can block a seat (read once, reused for all seats). */
  const context = () => ({ bookings: all(), holds: WaitingList.holds() });

  /**
   * State of one seat for the time window [start, end):
   * unavailable | occupied | reserved | available
   * A checked-in student who overstays still occupies the seat until check-out.
   */
  function seatState(seat, start, end, ctx, ignoreEntry) {
    if (seat.unavailable) return { state: 'unavailable' };
    let result = { state: 'available' };
    for (const b of ctx.bookings) {
      if (b.seatId !== seat.id || !ACTIVE.includes(b.status)) continue;
      const bEnd = b.status === 'checked_in' ? Math.max(b.end, Date.now() + 1) : b.end;
      if (!overlaps(start, end, b.start, bEnd)) continue;
      if (b.status === 'checked_in') return { state: 'occupied', booking: b };
      result = { state: 'reserved', booking: b };
    }
    if (result.state === 'available') {
      const hold = ctx.holds.find(h => h.seatId === seat.id && h.entryId !== ignoreEntry && overlaps(start, end, h.start, h.end));
      if (hold) return { state: 'reserved', hold };
    }
    return result;
  }

  function newId(list) {
    const d = new Date(), stamp = String(d.getFullYear()).slice(2) + Util.pad(d.getMonth() + 1) + Util.pad(d.getDate());
    let id;
    do { id = 'LSB-' + stamp + '-' + Util.uid(4); } while (list.some(b => b.id === id));
    return id;
  }

  /**
   * Create a booking. The list is read fresh and written back in the same
   * synchronous step, so two tabs cannot both take the same seat.
   */
  function create({ seatId, start, end, ignoreEntry }) {
    expireCheck();
    const st = me();
    if (!st) return fail('profile', 'Complete your student profile before booking a seat.');
    const seat = seatOf(seatId);
    if (!seat) return fail('seat', 'That seat does not exist.');
    if (seat.unavailable) return fail('seat', 'Seat ' + seat.id + ' is not available (' + (seat.note || 'closed') + ').');
    const now = Date.now(), cfg = settings();
    if (!(end > start)) return fail('time', 'Choose a valid time slot and duration.');
    if (start < now - MIN) return fail('past', 'That start time has already passed. Pick a later slot.');
    if (start > now + 7 * 86400000) return fail('time', 'Seats can be booked up to 7 days ahead.');
    const d = new Date(start);
    const open = new Date(d.getFullYear(), d.getMonth(), d.getDate(), cfg.openHour).getTime();
    const close = new Date(d.getFullYear(), d.getMonth(), d.getDate(), cfg.closeHour).getTime();
    if (start < open || end > close) return fail('hours', 'The library is open ' + Util.pad(cfg.openHour) + ':00–' + Util.pad(cfg.closeHour) + ':00. Your booking must finish before closing.');
    const hrs = (end - start) / 3600000;
    if (hrs < 0.5 || hrs > 4) return fail('time', 'Bookings can last between 30 minutes and 4 hours.');

    const list = all();
    const state = seatState(seat, start, end, { bookings: list, holds: WaitingList.holds() }, ignoreEntry);
    if (state.state !== 'available') return fail('taken', 'Seat ' + seat.id + ' was just taken for that time. Please choose another seat.');
    const mineList = list.filter(b => b.studentId === st.studentId);
    const clash = mineList.find(b => ACTIVE.includes(b.status) && overlaps(start, end, b.start, b.end));
    if (clash) return fail('overlap', 'You already have booking ' + clash.id + ' (seat ' + clash.seatId + ', ' + Util.time(clash.start) + '–' + Util.time(clash.end) + ') that overlaps this time.');

    // fair-use limits
    if (mineList.filter(b => ACTIVE.includes(b.status)).length >= cfg.maxActive)
      return fail('limit', 'Fair-use limit: you can hold at most ' + cfg.maxActive + ' active or upcoming bookings. Cancel or finish one first.');
    const dayKey = Util.dateKey(start);
    const booked = mineList.filter(b => ['reserved', 'checked_in', 'completed'].includes(b.status) && Util.dateKey(b.start) === dayKey)
      .reduce((t, b) => t + (b.status === 'completed' ? b.studyMs : b.end - b.start), 0);
    if (booked + (end - start) > cfg.maxDailyHours * 3600000)
      return fail('limit', 'Fair-use limit: ' + cfg.maxDailyHours + ' hours of seat time per day. You already have ' + Util.hours(booked) + ' h on ' + Util.date(start) + '.');

    const b = {
      id: newId(list), seatId: seat.id, studentId: st.studentId, studentName: st.name,
      start, end, checkInDeadline: start + cfg.graceMinutes * MIN, status: 'reserved', createdAt: now,
      checkedInAt: null, checkedOutAt: null, studyMs: 0, qrToken: Util.uid(12),
      reminded: start - now < 5 * MIN, remindedLast: false, endingSoon: false, overstay: false
    };
    list.push(b);
    Store.write('bookings', list);
    Notify.push('booking_success', 'Booking confirmed', 'Seat ' + seat.id + ', ' + Util.date(start) + ' ' + Util.time(start) + '–' + Util.time(end) + '. Check in by ' + Util.time(b.checkInDeadline) + '.', 'success');
    changed();
    return { ok: true, booking: b };
  }

  /**
   * Server-less "scheduler": expires missed check-ins, releases their seats,
   * sends reminders / ending-soon / overstay warnings, releases demo students
   * at the end of their time and hands freed seats to the waiting list.
   * Runs on page load, every 5 seconds, when the tab becomes visible again
   * and before every booking / scan / cancel action.
   */
  function expireCheck() {
    const now = Date.now(), st = me(), list = all(), events = [];
    let dirty = false;
    for (const b of list) {
      if (b.status === 'reserved') {
        if (now > b.checkInDeadline) {
          b.status = 'expired'; b.expiredAt = now; dirty = true; events.push(['expired', b]);
        } else {
          if (!b.reminded && now >= b.start - 5 * MIN) { b.reminded = true; dirty = true; events.push(['remind', b]); }
          if (!b.remindedLast && now >= b.start && now >= b.checkInDeadline - 5 * MIN) { b.remindedLast = true; dirty = true; events.push(['remindLast', b]); }
        }
      } else if (b.status === 'checked_in') {
        if (b.breakUntil && now > b.breakUntil) {   // break limit passed: release the seat
          b.status = 'completed'; b.checkedOutAt = b.breakUntil; b.studyMs = Math.max(0, b.breakStart - b.checkedInAt - (b.breakMs || 0));
          delete b.breakUntil; delete b.breakStart; dirty = true; events.push(['breakOver', b]);
        } else if (now >= b.end) {
          if (b.demo) {            // simulated students leave when their time is over
            b.status = 'completed'; b.checkedOutAt = b.end; b.studyMs = Math.max(0, b.end - b.checkedInAt); dirty = true;
          } else if (!b.overstay) { b.overstay = true; b.lastOverstayAt = now; dirty = true; events.push(['overstay', b]); }
          else if (now - (b.lastOverstayAt || b.end) >= 15 * MIN) { b.lastOverstayAt = now; dirty = true; events.push(['checkoutRemind', b]); }
        } else if (!b.endingSoon && now >= b.end - 10 * MIN) { b.endingSoon = true; dirty = true; events.push(['ending', b]); }
      }
    }
    if (dirty) Store.write('bookings', list);
    events.filter(([, b]) => st && b.studentId === st.studentId).forEach(([type, b]) => {
      if (type === 'breakOver') {
        Notify.push('expired', 'Break expired', 'You did not return in time, so seat ' + b.seatId + ' was released.', 'warning');
      } else if (type === 'expired') {
        Notify.push('expired', 'Booking expired', 'Seat ' + b.seatId + ' was not checked in by ' + Util.time(b.checkInDeadline) + '. It has been released.', 'warning');
      } else if (type === 'remind') {
        Notify.push('reminder', 'Check-in reminder', 'Seat ' + b.seatId + ' starts at ' + Util.time(b.start) + '. Check in by ' + Util.time(b.checkInDeadline) + '.', 'warning');
      } else if (type === 'remindLast') {
        const left = Math.max(1, Math.ceil((b.checkInDeadline - now) / MIN));
        Notify.push('reminder', 'Check in now', 'Only ' + left + ' min left. Seat ' + b.seatId + ' is released at ' + Util.time(b.checkInDeadline) + '.', 'warning');
      } else if (type === 'ending') {
        Notify.push('ending', 'Booking ending soon', 'Your booking for seat ' + b.seatId + ' ends at ' + Util.time(b.end) + '.', 'warning');
      } else if (type === 'checkoutRemind') {
        Notify.push('overstay', 'Checkout reminder', 'You are ' + Util.duration(now - b.end) + ' over your booking for seat ' + b.seatId + '. Please check out.', 'error');
      } else if (type === 'overstay') {
        Notify.push('overstay', 'Your time is up', 'Your booking for seat ' + b.seatId + ' ended at ' + Util.time(b.end) + '. Please check out so others can use the seat.', 'error');
      }
    });
    const waitingChanged = WaitingList.process();
    if (dirty || waitingChanged) changed();
    return dirty || waitingChanged;
  }

  /* ---------- seat-QR verification ---------- */
  const normaliseSeat = text => { const m = /^([A-Z])-?(\d{1,2})$/i.exec(String(text || '').trim()); return m ? m[1].toUpperCase() + '-' + Util.pad(Number(m[2])) : null; };

  /** Which of my bookings does a scan of this seat belong to? */
  function bookingForSeat(seatId, mode) {
    const m = mine().filter(b => b.seatId === seatId), now = Date.now();
    const first = s => m.filter(b => b.status === s).sort((a, b) => a.start - b.start)[0];
    const recent = m.filter(b => b.start > now - 12 * 3600000).sort((a, b) => b.start - a.start)[0];
    return (mode === 'out' ? first('checked_in') || first('reserved') : first('reserved') || first('checked_in')) || recent || null;
  }

  const CHECK_ROWS = [['identity', 'Student identity'], ['booking', 'Booking ID'], ['seat', 'Booked seat = entered seat'],
    ['status', 'Booking status'], ['checkin', 'Check-in status'], ['time', 'Booking date and time']];

  /**
   * Check in / out at a seat. The seat that was scanned MUST be the seat of the
   * student's booking. bookingId is optional (set when a booking QR / ID was given first).
   * Every result carries a checklist ("checks") showing what was verified.
   */
  function verify(mode, { seatId, bookingId }) {
    expireCheck();
    const R = {}, set = (k, ok, detail) => { R[k] = { ok, detail }; };
    const report = () => CHECK_ROWS.map(([k, label]) => ({ label, state: R[k] ? (R[k].ok ? 'ok' : 'fail') : 'skip', detail: R[k] ? R[k].detail : 'not checked' }));
    const bad = (code, message) => ({ ok: false, code, message, checks: report() });
    const st = me();
    if (!st) return bad('profile', 'Complete your student profile first.');
    const seat = seatOf(seatId);
    if (!seat) return bad('invalid', 'Unknown seat. Check the seat number printed on your seat.');

    // 1. which booking is being verified?
    let b;
    if (bookingId) {
      b = all().find(x => x.id === bookingId);
      set('booking', !!b, b ? b.id : bookingId + ' not found');
      if (!b) return bad('invalid', 'Booking ' + bookingId + ' was not found.');
    } else {
      b = bookingForSeat(seat.id, mode);
      set('booking', !!b, b ? b.id : 'no booking for seat ' + seat.id);
      if (!b) {
        const other = mine().find(x => mode === 'out' ? x.status === 'checked_in' : ACTIVE.includes(x.status));
        if (other) set('seat', false, 'booked ' + other.seatId + ', entered ' + seat.id);
        return bad('wrong_seat', other
          ? 'Wrong seat. You entered seat ' + seat.id + ', but your booking is for seat ' + other.seatId + '.'
          : 'You have no booking for seat ' + seat.id + '.');
      }
    }
    // 2. student identity
    const own = b.studentId === st.studentId;
    set('identity', own, own ? st.name + ' (' + st.studentId + ')' : 'booking belongs to ' + b.studentId);
    if (!own) return bad('owner', 'This booking belongs to another student.');
    // 3. seat match
    const match = b.seatId === seat.id;
    set('seat', match, 'booked ' + b.seatId + ', entered ' + seat.id);
    if (!match) return bad('wrong_seat', 'Wrong seat. You entered seat ' + seat.id + ', but booking ' + b.id + ' is for seat ' + b.seatId + '.');

    const list = all(), rec = list.find(x => x.id === b.id), now = Date.now();
    const label = rec.status.replace('_', ' ');
    if (mode === 'in') {
      set('status', rec.status === 'reserved' || rec.status === 'checked_in' || rec.status === 'completed', label);
      if (rec.status === 'expired') { R.status.ok = false; return bad('expired', 'This booking expired because check-in was not completed by ' + Util.time(rec.checkInDeadline) + '.'); }
      if (rec.status === 'cancelled') { R.status.ok = false; return bad('cancelled', 'This booking was cancelled, so it cannot be checked in.'); }
      if (rec.status !== 'reserved') { set('checkin', false, 'already checked in at ' + Util.time(rec.checkedInAt)); return bad('used', 'Already checked in. A booking can be checked in only once.'); }
      set('checkin', true, 'not checked in yet');
      const early = now < rec.start - EARLY_CHECKIN;
      set('time', !early, early ? 'opens at ' + Util.time(rec.start - EARLY_CHECKIN) : Util.date(rec.start) + ', deadline ' + Util.time(rec.checkInDeadline));
      if (early) return bad('early', 'Too early. Check-in for seat ' + rec.seatId + ' opens at ' + Util.time(rec.start - EARLY_CHECKIN) + '.');
      rec.status = 'checked_in'; rec.checkedInAt = now;
      Store.write('bookings', list);
      Notify.push('checkin', 'Checked in', 'Seat ' + rec.seatId + ' is yours until ' + Util.time(rec.end) + '.', 'success');
      changed();
      return { ok: true, kind: 'done', booking: rec, checks: report(), message: 'Checked in at seat ' + rec.seatId + '. Your booking runs until ' + Util.time(rec.end) + '.' };
    }

    set('status', rec.status === 'checked_in' || rec.status === 'reserved' || rec.status === 'completed', label);
    if (rec.status === 'expired' || rec.status === 'cancelled') { R.status.ok = false; return bad('inactive', 'This booking is ' + label + ', so there is nothing to check out.'); }
    if (rec.status === 'reserved') { set('checkin', false, 'no check-in recorded'); return bad('not_in', 'This booking is not checked in yet. Check in first.'); }
    if (rec.status === 'completed') { set('checkin', false, 'already checked out at ' + Util.time(rec.checkedOutAt)); return bad('used', 'Already checked out. A booking can be checked out only once.'); }
    set('checkin', true, 'checked in at ' + Util.time(rec.checkedInAt));
    set('time', true, Util.time(rec.start) + '–' + Util.time(rec.end) + (now > rec.end ? ' (overstayed ' + Util.duration(now - rec.end) + ')' : ''));
    rec.status = 'completed'; rec.checkedOutAt = now; rec.studyMs = Math.max(0, (rec.breakStart || now) - rec.checkedInAt - (rec.breakMs || 0)); delete rec.breakUntil; delete rec.breakStart;
    Store.write('bookings', list);
    Notify.push('checkout', 'Checked out', 'You studied for ' + Util.duration(rec.studyMs) + ' at seat ' + rec.seatId + '. The seat is released.', 'success');
    WaitingList.process();
    changed();
    return { ok: true, kind: 'done', booking: rec, checks: report(), message: 'Checked out. Study time ' + Util.duration(rec.studyMs) + '. Seat ' + rec.seatId + ' is available again.' };
  }

  /** Manual fallback: booking ID + the seat number printed on the seat. */
  function manual(mode, bookingText, seatText) {
    const id = String(bookingText || '').trim().toUpperCase(), seatId = normaliseSeat(seatText);
    if (!/^LSB-[A-Z0-9-]+$/.test(id)) return fail('invalid', 'Enter a booking ID like LSB-261219-AB12.');
    if (!seatId) return fail('invalid', 'Enter the seat number printed on your seat, for example A-12.');
    return verify(mode, { seatId, bookingId: id });
  }

  function cancel(id) {
    expireCheck();
    const st = me(), list = all(), b = list.find(x => x.id === id);
    if (!b || !st || b.studentId !== st.studentId) return fail('invalid', 'Booking not found.');
    if (b.status !== 'reserved') return fail('state', 'Only bookings that are not checked in can be cancelled. Use QR check-out to finish a session.');
    b.status = 'cancelled'; b.cancelledAt = Date.now();
    Store.write('bookings', list);
    Notify.push('cancelled', 'Booking cancelled', 'Booking ' + b.id + ' was cancelled and seat ' + b.seatId + ' is released.', 'info');
    WaitingList.process();
    changed();
    return { ok: true };
  }

  /** Actual time spent at the seat (checked-in time only; reserved time never counts). */
  const actualMs = b => b.status === 'completed' ? b.studyMs : b.status === 'checked_in' ? Math.max(0, (b.breakStart || Date.now()) - b.checkedInAt - (b.breakMs || 0)) : 0;
  const studyMs = () => mine().reduce((t, b) => t + actualMs(b), 0);

  const isOverstay = b => b.status === 'checked_in' && Date.now() >= b.end;

  /** Label + css class for a booking's status badge. */
  function statusInfo(b) {
    switch (b.status) {
      case 'reserved': return b.start > Date.now() ? ['upcoming', 'Upcoming'] : ['reserved', 'Awaiting check-in'];
      case 'checked_in': return b.breakUntil ? ['reserved', 'On break'] : isOverstay(b) ? ['overstay', 'Overstay'] : ['checked', 'Checked in'];
      case 'completed': return ['completed', 'Completed'];
      case 'expired': return ['expired', 'Expired'];
      default: return ['cancelled', 'Cancelled'];
    }
  }
  const badge = b => { const [c, l] = statusInfo(b); return '<span class="badge b-' + c + '">' + l + '</span>'; };

  return { all, mine, byId, seatOf, context, seatState, create, expireCheck, verify, manual, cancel, studyMs, actualMs, isOverstay, statusInfo, badge, settings, normaliseSeat };
})();

/* ==========================================================================
   MY BOOKINGS PAGE
   ========================================================================== */
const Bookings = (() => {
  const TABS = [['active', 'Active'], ['upcoming', 'Upcoming'], ['completed', 'Completed'], ['expired', 'Expired'], ['cancelled', 'Cancelled']];
  let tab = 'active';

  const groupOf = (b, now) => b.status === 'checked_in' ? 'active' : b.status === 'reserved' ? (b.start <= now ? 'active' : 'upcoming') : b.status;
  const zoneName = seatId => { const s = Booking.seatOf(seatId); return s ? ZONES[s.zone].name : ''; };

  /** Countdown / status line shared by the booking card and dashboard. */
  function timerHtml(b, now) {
    if (b.status === 'reserved') return b.start > now
      ? 'Starts in <span class="cd" data-cd="' + b.start + '">--:--</span>'
      : 'Check in within <span class="cd urgent" data-cd="' + b.checkInDeadline + '">--:--</span>';
    if (b.breakUntil) return 'Return from break within <span class="cd urgent" data-cd="' + b.breakUntil + '">--:--</span>';
    if (b.status === 'checked_in') return b.end > now
      ? 'Time left <span class="cd" data-cd="' + b.end + '">--:--</span>'
      : 'Overstayed by <span class="cd urgent" data-up="' + b.end + '">--:--</span>';
    if (b.status === 'completed') return 'Studied ' + Util.duration(b.studyMs);
    return '';
  }

  function card(b, now) {
    const live = b.status === 'reserved' || b.status === 'checked_in';
    return `<article class="bk-card ${Booking.isOverstay(b) ? 'overstay' : ''}">
      <div class="bk-seat"><strong>${Util.esc(b.seatId)}</strong><span>${Util.esc(zoneName(b.seatId))}</span></div>
      <div class="bk-info">
        <div class="bk-id">${Util.esc(b.id)} ${Booking.badge(b)}</div>
        <div>${Util.date(b.start)} · ${Util.time(b.start)}–${Util.time(b.end)}</div>
        <div class="bk-timer">${timerHtml(b, now)}</div>${Features.session(b)}
      </div>
      <div class="bk-actions">
        ${live ? `<button class="btn primary sm" data-act="qr" data-id="${b.id}">Booking pass</button>` : ''}
        <button class="btn ghost sm" data-act="details" data-id="${b.id}">Details</button>
        ${b.status === 'reserved' ? `<button class="btn ghost danger sm" data-act="cancel" data-id="${b.id}">Cancel</button>` : ''}
      </div></article>`;
  }

  function renderMine() {
    const box = document.getElementById('view-bookings'), now = Date.now();
    const list = Booking.mine().sort((a, b) => b.start - a.start), counts = {};
    TABS.forEach(([k]) => counts[k] = 0);
    list.forEach(b => counts[groupOf(b, now)]++);
    const shown = list.filter(b => groupOf(b, now) === tab);
    box.innerHTML = `<div class="tabs" role="tablist">${TABS.map(([k, l]) =>
      `<button role="tab" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}" data-tab="${k}">${l} <span>${counts[k]}</span></button>`).join('')}</div>` +
      (shown.length ? '<div class="bk-list">' + shown.map(b => card(b, now)).join('') + '</div>'
        : `<div class="empty"><p>No ${tab} bookings.</p><a class="btn primary" href="#seats">Reserve a seat</a></div>`);
    UI.tickCountdowns();
  }

  function details(id) {
    const b = Booking.byId(id); if (!b) return;
    const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    UI.openModal({
      title: 'Booking details',
      body: `<dl class="dl">${row('Booking ID', Util.esc(b.id))}${row('Status', Booking.badge(b))}
        ${row('Seat', Util.esc(b.seatId) + ' · ' + Util.esc(zoneName(b.seatId)))}${row('Student', Util.esc(b.studentName) + ' (' + Util.esc(b.studentId) + ')')}
        ${row('Date', Util.date(b.start))}${row('Start – end', Util.time(b.start) + ' – ' + Util.time(b.end))}
        ${row('Check-in deadline', Util.time(b.checkInDeadline))}${row('Checked in', Util.dateTime(b.checkedInAt))}
        ${row('Checked out', Util.dateTime(b.checkedOutAt))}${row('Study duration', b.studyMs ? Util.duration(b.studyMs) : '—')}
        ${row('Booked on', Util.dateTime(b.createdAt))}</dl>`,
      actions: [{ label: 'Close', cls: 'ghost' }]
    });
  }

  async function cancelFlow(id) {
    const b = Booking.byId(id); if (!b) return;
    const ok = await UI.confirm({ title: 'Cancel this booking?', message: 'Seat ' + b.seatId + ' on ' + Util.date(b.start) + ' at ' + Util.time(b.start) + ' will be released for other students.', confirmText: 'Cancel booking', danger: true });
    if (!ok) return;
    const r = Booking.cancel(id);
    if (!r.ok) Notify.toast(r.message, 'error');
  }

  function init() {
    document.getElementById('view-bookings').addEventListener('click', e => {
      const t = e.target.closest('[data-tab]');
      if (t) { tab = t.dataset.tab; renderMine(); return; }
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'qr') QR.showModal(a.dataset.id);
      if (a.dataset.act === 'details') details(a.dataset.id);
      if (a.dataset.act === 'cancel') cancelFlow(a.dataset.id);
    });
  }

  return { renderMine, details, init, zoneName, timerHtml };
})();

/* ###################  WAITING LIST  ################### */
/* ==========================================================================
   waiting-list.js — queue for a seat when every seat is taken, seat offers
   with a claim deadline, and the Waiting list page.
   Entry status: waiting -> offered -> claimed | offer_expired | declined
                 waiting -> expired | left
   ========================================================================== */

const WaitingList = (() => {
  const MIN = 60000;
  const LIVE = ['waiting', 'offered'];
  const all = () => Store.read('waiting');
  const me = () => Store.read('student');
  const fail = message => ({ ok: false, message });
  const changed = () => document.dispatchEvent(new CustomEvent('library:changed'));

  const mine = () => { const s = me(); return s ? all().find(e => e.studentId === s.studentId && LIVE.includes(e.status)) || null : null; };
  const closeOf = ts => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Store.read('settings').closeHour).getTime(); };

  const holdsFrom = (list, now) => list.filter(e => e.status === 'offered' && e.offer && e.offer.expiresAt > now)
    .map(e => ({ entryId: e.id, seatId: e.offer.seatId, start: e.offer.start, end: e.offer.end }));
  /** Seats currently held for a student who was offered them. */
  const holds = () => holdsFrom(all(), Date.now());

  function position(entry) {
    const q = all().filter(x => LIVE.includes(x.status)).sort((a, b) => a.joinedAt - b.joinedAt);
    return q.findIndex(x => x.id === entry.id) + 1;
  }

  function join({ start, end, zone }) {
    Booking.expireCheck();
    const st = me();
    if (!st) return fail('Complete your student profile first.');
    if (mine()) return fail('You are already on the waiting list.');
    if (Seats.availableIn(start, end, zone).length) return fail('Seats are free for that time. Reserve one instead of waiting.');
    const entry = {
      id: 'WL-' + Util.uid(5), studentId: st.studentId, name: st.name, zone: zone || 'any',
      start, end, durationMs: end - start, joinedAt: Date.now(), status: 'waiting', offer: null
    };
    Store.update('waiting', l => { l.push(entry); });
    process();
    changed();
    return { ok: true, entry };
  }

  /** Expire old offers, then offer freed seats to the queue in first-come order. */
  function process() {
    const now = Date.now(), cfg = Store.read('settings'), st = me(), list = all(), ev = [];
    let dirty = false;
    for (const e of list) {   // (simulated demo students ignore offers after 20 s)
      if (e.status === 'offered' && (e.offer.expiresAt <= now || (e.demo && now - e.offer.at >= 20000))) { e.status = 'offer_expired'; dirty = true; ev.push(['offer_expired', e]); }
      else if (e.status === 'waiting' && e.end <= now) { e.status = 'expired'; dirty = true; ev.push(['wait_expired', e]); }
    }
    const queue = list.filter(e => e.status === 'waiting').sort((a, b) => a.joinedAt - b.joinedAt);
    if (queue.length) {
      const seats = Store.read('seats'), bookings = Booking.all();
      for (const e of queue) {
        const start = Math.max(e.start, now), end = Math.min(start + e.durationMs, closeOf(start));
        if (end - start < 30 * MIN) { e.status = 'expired'; dirty = true; ev.push(['wait_expired', e]); continue; }
        const ctx = { bookings, holds: holdsFrom(list, now) };
        const seat = seats.find(s => (e.zone === 'any' || s.zone === e.zone) && Booking.seatState(s, start, end, ctx).state === 'available');
        if (seat) {
          e.status = 'offered'; dirty = true;
          e.offer = { seatId: seat.id, start, end, at: now, expiresAt: now + cfg.offerMinutes * MIN };
          ev.push(['offered', e]);
        }
      }
    }
    // tell the student their queue position whenever it changes
    const mineE = st && list.find(e => e.studentId === st.studentId && e.status === 'waiting');
    let pos = 0;
    if (mineE) {
      pos = list.filter(x => LIVE.includes(x.status)).sort((a, b) => a.joinedAt - b.joinedAt).indexOf(mineE) + 1;
      if (mineE.notifiedPos !== pos) { mineE.notifiedPos = pos; dirty = true; } else pos = 0;
    }
    if (dirty) Store.write('waiting', list);
    if (pos) Notify.push('position', 'Waiting list position', 'You are number ' + pos + ' in the queue for a seat.', 'info');
    ev.filter(([, e]) => st && e.studentId === st.studentId).forEach(([type, e]) => {
      if (type === 'offered') Notify.push('waiting_offer', 'A seat is available', 'Seat ' + e.offer.seatId + ' is held for you for ' + cfg.offerMinutes + ' minutes. Claim it on the Waiting list page.', 'success');
      if (type === 'offer_expired') Notify.push('waiting_offer', 'Seat offer expired', 'The seat offer was not claimed in time and went to the next student.', 'warning');
      if (type === 'wait_expired') Notify.push('waiting_offer', 'Waiting list ended', 'Your requested time has passed, so you were removed from the queue.', 'info');
    });
    return dirty;
  }

  function claim(id) {
    Booking.expireCheck();
    const e = all().find(x => x.id === id), now = Date.now();
    if (!e || e.status !== 'offered') return fail('This offer is no longer available.');
    if (e.offer.expiresAt <= now) { process(); return fail('This offer has expired.'); }
    const start = now, end = Math.min(start + (e.offer.end - e.offer.start), closeOf(start));
    const r = Booking.create({ seatId: e.offer.seatId, start, end, ignoreEntry: e.id });
    if (!r.ok) return r;
    Store.update('waiting', l => { const x = l.find(y => y.id === id); x.status = 'claimed'; x.bookingId = r.booking.id; });
    changed();
    return r;
  }

  function close(id, status) {
    Store.update('waiting', l => { const x = l.find(y => y.id === id); if (x && LIVE.includes(x.status)) x.status = status; });
    process();
    changed();
  }

  /* ---------- page ---------- */
  function render() {
    const box = document.getElementById('view-waiting'), e = mine(), now = Date.now();
    const past = all().filter(x => me() && x.studentId === me().studentId && !LIVE.includes(x.status)).sort((a, b) => b.joinedAt - a.joinedAt).slice(0, 5);
    const zoneLabel = z => z === 'any' ? 'Any zone' : ZONES[z].name;
    const when = x => Util.date(x.start) + ', ' + Util.time(x.start) + '–' + Util.time(x.end);
    let main;
    if (!e) {
      main = `<div class="panel empty"><h3>You are not on the waiting list</h3>
        <p>When every seat is taken for the time you pick on the seat map, a “Join waiting list” button appears. You will get a seat offer as soon as one frees up.</p>
        <a class="btn primary" href="#seats">Open seat map</a></div>`;
    } else if (e.status === 'offered') {
      main = `<div class="panel offer"><h3>Seat ${Util.esc(e.offer.seatId)} is ready for you</h3>
        <p>${Util.esc(ZONES[Booking.seatOf(e.offer.seatId).zone].name)} · ${Util.time(e.offer.start)}–${Util.time(e.offer.end)}</p>
        <p class="big-timer">Claim within <span class="cd urgent" data-cd="${e.offer.expiresAt}">--:--</span></p>
        <div class="row"><button class="btn primary" data-act="claim" data-id="${e.id}">Claim seat</button>
        <button class="btn ghost" data-act="decline" data-id="${e.id}">Pass to next student</button></div>
        <p class="muted">If you do not claim it in time, the seat is offered to the next student.</p></div>`;
    } else {
      main = `<div class="panel"><h3>Waiting for a seat</h3>
        <p class="queue-pos">Position <strong>${position(e)}</strong> in the queue</p>
        <dl class="dl"><div><dt>Requested time</dt><dd>${when(e)}</dd></div><div><dt>Zone</dt><dd>${zoneLabel(e.zone)}</dd></div>
        <div><dt>Joined</dt><dd>${Util.ago(e.joinedAt)}</dd></div></dl>
        <button class="btn ghost danger" data-act="leave" data-id="${e.id}">Leave waiting list</button></div>`;
    }
    const labels = { claimed: 'Seat claimed', offer_expired: 'Offer expired', declined: 'Passed on offer', expired: 'Time passed', left: 'Left queue' };
    box.innerHTML = main + (past.length ? `<h3 class="sect">Earlier requests</h3><ul class="plain-list">${past.map(x =>
      `<li><span>${when(x)}</span><span class="badge b-cancelled">${labels[x.status] || x.status}</span></li>`).join('')}</ul>` : '');
    UI.tickCountdowns();
  }

  function init() {
    document.getElementById('view-waiting').addEventListener('click', ev => {
      const a = ev.target.closest('[data-act]'); if (!a) return;
      const id = a.dataset.id;
      if (a.dataset.act === 'claim') {
        const r = claim(id);
        if (r.ok) { QR.showModal(r.booking.id, { fresh: true }); UI.go('bookings'); } else Notify.toast(r.message, 'error');
      }
      if (a.dataset.act === 'decline') { close(id, 'declined'); Notify.toast('Seat passed to the next student.', 'info'); }
      if (a.dataset.act === 'leave') { close(id, 'left'); Notify.toast('You left the waiting list.', 'info'); }
    });
  }

  /** Demo helper: two simulated students join the queue ahead of the student. */
  function addDemoStudents() {
    const now = Date.now();
    if (Seats.availableIn(now, now + 2 * 3600000, 'any').length) return fail('Seats are still free. Use "Fill every free seat" first.');
    Store.update('waiting', l => {
      ['Demo Student A', 'Demo Student B'].forEach((n, i) => l.push({
        id: 'WL-D' + Util.uid(4), studentId: 'DEMO-WL-' + i, name: n, zone: 'any', start: now, end: now + 2 * 3600000,
        durationMs: 2 * 3600000, joinedAt: now - (2 - i) * 1000, status: 'waiting', offer: null, demo: true
      }));
    });
    changed();
    return { ok: true };
  }

  return { mine, holds, position, join, process, claim, render, init, addDemoStudents };
})();

/* ###################  SEATS  ################### */
/* ==========================================================================
   BOOK A SEAT — floor map, booking calendar, filters, favourites,
   recommendations, seat details and the reservation flow
   ========================================================================== */
const Seats = (() => {
  const HOUR = 3600000;
  const st = { date: Util.dateKey(Date.now()), slot: 'now', duration: 2, zone: 'all', status: 'all', search: '', favOnly: false, selected: null };
  let built = false, lastSig = '';
  const $ = id => document.getElementById(id);
  const student = () => Store.read('student') || {};
  const favs = () => student().favoriteSeats || [];

  /* ---------- time window chosen on the calendar ---------- */
  /** All start-time chips for the chosen day: {value,label,enabled}. */
  function slotList() {
    const cfg = Store.read('settings'), now = Date.now(), out = [];
    const open = Util.fromDateTime(st.date, cfg.openHour * 60), close = Util.fromDateTime(st.date, cfg.closeHour * 60);
    const fits = start => start + st.duration * HOUR <= close;
    if (st.date === Util.dateKey(now)) out.push({ value: 'now', label: 'Now', enabled: now >= open && fits(now) });
    for (let m = cfg.openHour * 60; m < cfg.closeHour * 60; m += 30) {
      const start = Util.fromDateTime(st.date, m);
      out.push({ value: String(m), label: Util.time(start), enabled: start > now && fits(start) });
    }
    return out;
  }
  /** Current {start,end} or null when the day has no slot left. "Now" is evaluated at call time. */
  function windowNow() {
    const slots = slotList();
    if (!slots.some(o => o.value === st.slot && o.enabled)) { const f = slots.find(o => o.enabled); if (!f) return null; st.slot = f.value; }
    const start = st.slot === 'now' ? Date.now() : Util.fromDateTime(st.date, Number(st.slot));
    return { start, end: start + st.duration * HOUR };
  }

  /** Seats free for a window (used by the waiting list). zone: 'any' | zone key */
  function availableIn(start, end, zone) {
    const ctx = Booking.context();
    return Store.read('seats').filter(s => (!zone || zone === 'any' || s.zone === zone) && Booking.seatState(s, start, end, ctx).state === 'available');
  }

  /** Best free seats for a window, scored by the student's favourites. */
  function recommend(w, limit = 3, zone = 'all') {
    const me = student(), ctx = Booking.context();
    const free = Store.read('seats').filter(s => (zone === 'all' || s.zone === zone) && Booking.seatState(s, w.start, w.end, ctx).state === 'available' && Features.matches(s));
    const zoneFree = {}; free.forEach(s => { zoneFree[s.zone] = (zoneFree[s.zone] || 0) + 1; });
    return free.map(seat => {
      let score = zoneFree[seat.zone] / 100; const why = [];
      if (favs().includes(seat.id)) { score += 10; why.push('Your favourite seat'); }
      if (me.favoriteZone === seat.zone) { score += 5; why.push('In your favourite zone'); }
      if (seat.features.includes('Window side')) { score += 1; why.push('Window side'); }
      Features.prefs().forEach(k => why.push(Features.FAC[k][0]));
      return { seat, score, why: why.slice(0, 4).join(' · ') || 'Free for your whole booking' };
    }).sort((a, b) => b.score - a.score || a.seat.id.localeCompare(b.seat.id)).slice(0, limit);
  }

  function syncDefaults() {
    st.duration = Store.read('settings').durationHours;
    const sel = $('seat-duration'); if (sel) sel.value = String(st.duration);
    lastSig = '';
  }

  /* ---------- page skeleton (built once so inputs keep focus) ---------- */
  function build() {
    st.duration = Store.read('settings').durationHours;
    st.zone = 'all';
    if (!slotList().some(o => o.enabled)) st.date = Util.dateKey(Date.now() + 86400000);   // library closed for today: start on tomorrow
    $('view-seats').innerHTML = `
      <div class="panel">
        <div class="cal-head"><h3>1. Pick a day and a start time</h3><p class="muted">Library hours 08:00–22:00</p></div>
        <div class="days" id="seat-days" role="group" aria-label="Choose a day"></div>
        <div class="slots" id="seat-slots" role="group" aria-label="Choose a start time"></div>
      </div>
      <div class="panel seat-controls">
        <label>Duration <select id="seat-duration">${[1, 2, 3, 4].map(h => `<option value="${h}" ${h === st.duration ? 'selected' : ''}>${h} hour${h > 1 ? 's' : ''}</option>`).join('')}</select></label>
        <label>Zone <select id="seat-zone"><option value="all">All zones</option>${Object.entries(ZONES).map(([k, z]) => `<option value="${k}">${z.name}</option>`).join('')}</select></label>
        <label>Status <select id="seat-status"><option value="all">Any status</option><option value="available">Available</option><option value="reserved">Reserved</option><option value="occupied">Occupied</option><option value="unavailable">Unavailable</option></select></label>
        <label class="grow">Search <input type="search" id="seat-search" placeholder="Seat number, zone or feature"></label>
        <label class="check"><input type="checkbox" id="seat-fav"> Favourites only</label>
        ${Object.entries(Features.FAC).map(([k, f]) => `<label class="check"><input type="checkbox" data-fac="${k}" ${Features.prefs().includes(k) ? 'checked' : ''}> ${f[0]}</label>`).join('')}
      </div>
      <div id="seat-reco"></div>
      <div id="seat-summary"></div>
      <ul class="legend" aria-label="Seat colours">
        <li><i class="dot s-available"></i>Available</li><li><i class="dot s-occupied"></i>Occupied</li><li><i class="dot s-reserved"></i>Reserved</li>
        <li><i class="dot s-selected"></i>Selected</li><li><i class="dot s-unavailable"></i>Unavailable</li><li><span class="fav-key">★</span>Favourite</li></ul>
      <div id="seat-map"></div>`;
    const root = $('view-seats');
    root.addEventListener('input', e => { if (e.target.id === 'seat-search') { st.search = e.target.value.trim().toLowerCase(); renderMap(true); } });
    root.addEventListener('change', e => {
      const id = e.target.id;
      if (e.target.dataset.fac) Features.toggle(e.target.dataset.fac, e.target.checked);
      if (id === 'seat-duration') { st.duration = Number(e.target.value); st.selected = null; }
      if (id === 'seat-zone') st.zone = e.target.value;
      if (id === 'seat-status') st.status = e.target.value;
      if (id === 'seat-fav') st.favOnly = e.target.checked;
      renderMap(true);
    });
    root.addEventListener('click', e => {
      const day = e.target.closest('[data-day]');
      if (day) { st.date = day.dataset.day; st.slot = 'now'; st.selected = null; return renderMap(true); }
      const slot = e.target.closest('[data-slot]');
      if (slot && !slot.disabled) { st.slot = slot.dataset.slot; return renderMap(true); }
      const reco = e.target.closest('[data-reco]');
      if (reco) { st.selected = reco.dataset.reco; renderMap(true); return confirmReservation(reco.dataset.reco); }
      const seat = e.target.closest('[data-seat]');
      if (seat) return showDetail(seat.dataset.seat);
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'reserve') confirmReservation(st.selected);
      if (a.dataset.act === 'clear') { st.selected = null; renderMap(true); }
      if (a.dataset.act === 'join') joinWaiting();
    });
    built = true;
  }

  function renderCalendar() {
    const mine = Booking.mine().filter(b => ['reserved', 'checked_in'].includes(b.status)).map(b => Util.dateKey(b.start));
    let days = '';
    for (let i = 0; i < 8; i++) {
      const ts = Date.now() + i * 86400000, key = Util.dateKey(ts), d = new Date(ts), on = key === st.date;
      days += `<button class="day ${on ? 'on' : ''}" data-day="${key}" aria-pressed="${on}" aria-label="${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}">
        <span>${i === 0 ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'short' })}</span><strong>${d.getDate()}</strong><small>${d.toLocaleDateString('en-GB', { month: 'short' })}</small>${mine.includes(key) ? '<i class="has-booking" title="You have a booking"></i>' : ''}</button>`;
    }
    const slots = slotList(), w = windowNow();
    const chips = slots.map(o => `<button class="slot ${o.value === st.slot && w ? 'on' : ''}" data-slot="${o.value}" aria-pressed="${o.value === st.slot && !!w}" ${o.enabled ? '' : 'disabled'}>${o.label}</button>`).join('');
    const dEl = $('seat-days'), sEl = $('seat-slots');
    if (dEl.dataset.sig !== days) { dEl.innerHTML = days; dEl.dataset.sig = days; }
    if (sEl.dataset.sig !== chips) { sEl.innerHTML = chips; sEl.dataset.sig = chips; }
  }

  /* ---------- map ---------- */
  function renderMap(force) {
    if (!built) build();
    renderCalendar();
    const w = windowNow(), seats = Store.read('seats'), ctx = Booking.context();
    const states = seats.map(s => ({ s, r: w ? Booking.seatState(s, w.start, w.end, ctx) : { state: 'unavailable' } }));
    const sel = states.find(x => x.s.id === st.selected);
    if (st.selected && (!sel || sel.r.state !== 'available')) { st.selected = null; Notify.toast('Your selected seat is no longer available.', 'warning'); }

    const entry = WaitingList.mine(), fv = favs();
    const sig = JSON.stringify([states.map(x => x.s.id + x.r.state), st, w && [w.start - w.start % 60000], entry && entry.status, fv]);
    if (!force && sig === lastSig) return;
    lastSig = sig;

    const count = k => states.filter(x => x.r.state === k).length;
    const zoneFree = st.zone === 'all' ? count('available') : states.filter(x => x.s.zone === st.zone && x.r.state === 'available').length;

    // recommendations
    const recos = w && zoneFree ? recommend(w, 3, st.zone) : [];
    $('seat-reco').innerHTML = recos.length ? `<div class="panel"><h3>Recommended for you</h3><div class="recos">${recos.map(x => `
      <div class="reco"><strong>${x.seat.id}</strong><span>${ZONES[x.seat.zone].name}</span><small>${Util.esc(x.why)}</small>
      <button class="btn primary sm" data-reco="${x.seat.id}">Reserve</button></div>`).join('')}</div></div>` : '';

    let banner = '';
    if (!w) banner = '<div class="notice warn">No time slots are left on this day for that duration. Choose another day or a shorter duration.</div>';
    else if (zoneFree === 0) banner = `<div class="notice warn"><span>No seats are free ${st.zone === 'all' ? '' : 'in the ' + ZONES[st.zone].name + ' '}for this time.</span>
      ${entry ? '<a class="btn ghost sm" href="#waiting">You are in the queue — view</a>' : '<button class="btn primary sm" data-act="join">Join waiting list</button>'}</div>`;
    const selBar = st.selected ? `<div class="notice sel"><span>Selected seat <strong>${st.selected}</strong> · ${ZONES[Booking.seatOf(st.selected).zone].name}</span>
      <span class="row"><button class="btn primary sm" data-act="reserve">Reserve this seat</button><button class="btn ghost sm" data-act="clear">Clear</button></span></div>` : '';
    $('seat-summary').innerHTML = `
      <div class="summary"><div class="chips">
        <span class="chip s-available">${count('available')} available</span><span class="chip s-reserved">${count('reserved')} reserved</span>
        <span class="chip s-occupied">${count('occupied')} occupied</span><span class="chip s-unavailable">${count('unavailable')} unavailable</span></div>
        <p class="muted">${w ? 'Showing ' + Util.date(w.start) + ', ' + Util.time(w.start) + '–' + Util.time(w.end) : ''}</p></div>${banner}${selBar}`;

    const match = x => {
      if (st.zone !== 'all' && x.s.zone !== st.zone) return false;
      if (st.status !== 'all' && x.r.state !== st.status) return false;
      if (st.favOnly && !fv.includes(x.s.id)) return false;
      if (!Features.matches(x.s)) return false;
      if (!st.search) return true;
      return (x.s.id + ' ' + ZONES[x.s.zone].name + ' ' + x.s.features.join(' ')).toLowerCase().includes(st.search);
    };
    let html = '';
    Object.entries(ZONES).forEach(([key, z]) => {
      const inZone = states.filter(x => x.s.zone === key), shown = inZone.filter(match);
      if (!shown.length) return;
      const btn = x => {
        const stateName = x.s.id === st.selected ? 'selected' : x.r.state, isFav = fv.includes(x.s.id);
        const label = 'Seat ' + x.s.id + ', ' + stateName + (isFav ? ', favourite' : '');
        return `<button class="seat s-${stateName}" data-seat="${x.s.id}" aria-label="${label}" title="${label}">${x.s.id}${isFav ? '<b class="fav" aria-hidden="true">★</b>' : ''}</button>`;
      };
      let floor;
      if (z.cluster) {
        const tables = [];
        for (let i = 0; i < shown.length; i += z.cluster) tables.push(shown.slice(i, i + z.cluster));
        const cols = z.cluster === 4 ? 2 : 3;
        floor = `<div class="floor tables">${tables.map(t => `<div class="table-cluster" style="--cols:${cols}">${t.map(btn).join('')}</div>`).join('')}</div>`;
      } else floor = `<div class="floor desks">${shown.map(btn).join('')}</div>`;
      html += `<section class="zone z-${key}" aria-label="${z.name}"><header><h3>${z.name}</h3><span>${inZone.filter(x => x.r.state === 'available').length} of ${inZone.length} free</span></header>${floor}</section>`;
    });
    $('seat-map').innerHTML = html || '<div class="empty"><p>No seats match your filters.</p></div>';
  }

  /* ---------- seat details popup ---------- */
  function toggleFavourite(id) {
    const on = favs().includes(id);
    Store.update('student', s => { s.favoriteSeats = on ? s.favoriteSeats.filter(x => x !== id) : [...(s.favoriteSeats || []), id]; });
    Notify.toast(on ? 'Seat ' + id + ' removed from favourites.' : 'Seat ' + id + ' added to favourites.', 'info');
    lastSig = ''; renderMap(true);
  }

  function showDetail(id) {
    const w = windowNow(), s = Booking.seatOf(id), ctx = Booking.context();
    if (!w || !s) return Notify.toast('Choose a day with an available time slot first.', 'warning');
    const r = Booking.seatState(s, w.start, w.end, ctx);
    const reason = {
      available: 'Free for your chosen time.',
      unavailable: s.note || 'Closed for use.',
      occupied: r.booking ? 'In use until ' + Util.time(Math.max(r.booking.end, Date.now())) + '.' : '',
      reserved: r.booking ? 'Reserved ' + Util.time(r.booking.start) + '–' + Util.time(r.booking.end) + '.' : 'Held for a student on the waiting list.'
    }[r.state];
    const dayKey = Util.dateKey(w.start);
    const today = ctx.bookings.filter(b => b.seatId === id && ['reserved', 'checked_in'].includes(b.status) && Util.dateKey(b.start) === dayKey).sort((a, b) => a.start - b.start);
    if (r.state === 'available') { st.selected = id; renderMap(true); }
    const isFav = favs().includes(id);
    const actions = [{ label: 'Close', cls: 'ghost' }, { label: isFav ? '★ Remove favourite' : '☆ Add favourite', cls: 'ghost', onClick: () => toggleFavourite(id) }];
    if (r.state === 'available') actions.push({ label: 'Reserve this seat', cls: 'primary', onClick: () => { setTimeout(() => confirmReservation(id), 0); } });
    UI.openModal({
      title: 'Seat ' + id,
      body: `<dl class="dl"><div><dt>Zone</dt><dd>${ZONES[s.zone].name}</dd></div>
        <div><dt>Status</dt><dd><span class="badge sb-${r.state}">${r.state[0].toUpperCase() + r.state.slice(1)}</span> ${Util.esc(reason)}</dd></div>
        <div><dt>Features</dt><dd class="chips">${s.features.map(f => `<span class="chip">${Util.esc(f)}</span>`).join('')}</dd></div>
        <div><dt>Booked on ${Util.date(w.start)}</dt><dd>${today.length ? today.map(b => Util.time(b.start) + '–' + Util.time(b.end)).join(', ') : 'No bookings yet'}</dd></div></dl>`,
      actions
    });
  }

  /* ---------- reservation ---------- */
  /** custom = {now:true, hours} books "right now" (used by Quick booking on the dashboard). */
  function confirmReservation(id, custom) {
    if (!id) return;
    if (!Store.read('student')) { Notify.toast('Add your name and student ID in My Profile before booking.', 'warning'); UI.go('profile'); return; }
    const win = () => custom ? { start: Date.now(), end: Date.now() + custom.hours * HOUR } : windowNow();
    const w = win(), s = Booking.seatOf(id), cfg = Store.read('settings');
    if (!w) return Notify.toast('Choose a day with an available time slot.', 'error');
    const hours = (w.end - w.start) / HOUR, startsNow = custom || st.slot === 'now';
    UI.openModal({
      title: 'Confirm reservation',
      body: `<dl class="dl"><div><dt>Seat</dt><dd><strong>${id}</strong> · ${ZONES[s.zone].name}</dd></div>
        <div><dt>Date</dt><dd>${Util.date(w.start)}</dd></div>
        <div><dt>Time</dt><dd>${startsNow ? 'Starts now' : Util.time(w.start)} · until ${Util.time(w.end)} (${hours} h)</dd></div>
        <div><dt>Check-in deadline</dt><dd>${cfg.graceMinutes} minutes after the start time</dd></div></dl>
        <p class="muted">Check in within ${cfg.graceMinutes} minutes of the start time, or the booking expires and the seat is released automatically.</p>`,
      actions: [{ label: 'Back', cls: 'ghost' }, {
        label: 'Confirm booking', cls: 'primary', keepOpen: true, onClick: () => {
          const w2 = win();                        // "Now" moves forward, so recalculate
          const r = w2 && Booking.create({ seatId: id, start: w2.start, end: w2.end });
          if (!r || !r.ok) { UI.closeModal(); Notify.toast(r ? r.message : 'No time slot selected.', 'error'); st.selected = null; renderMap(true); return; }
          UI.closeModal(); st.selected = null; Notify.requestPermission();
          QR.showModal(r.booking.id, { fresh: true }); renderMap(true);
        }
      }]
    });
  }

  /** Dashboard "Quick booking": best seat for right now, default duration. */
  function quickPick() {
    const cfg = Store.read('settings'), now = Date.now(), hours = cfg.durationHours;
    const d = new Date(), open = new Date(d.getFullYear(), d.getMonth(), d.getDate(), cfg.openHour).getTime(), close = new Date(d.getFullYear(), d.getMonth(), d.getDate(), cfg.closeHour).getTime();
    if (now < open || now + hours * HOUR > close) return { closed: true, hours };
    const best = recommend({ start: now, end: now + hours * HOUR }, 1)[0];
    return { best, hours };
  }

  function joinWaiting() {
    const w = windowNow(); if (!w) return;
    const r = WaitingList.join({ start: w.start, end: w.end, zone: st.zone === 'all' ? 'any' : st.zone });
    if (r.ok) { Notify.toast('You joined the waiting list. We will offer you the first free seat.', 'success'); UI.go('waiting'); }
    else Notify.toast(r.message, 'error');
  }

  return { renderMap, availableIn, recommend, quickPick, reserve: confirmReservation, syncDefaults };
})();

/* ###################  QR  ################### */
/* ==========================================================================
   QR CODES — booking QR, seat QR, camera scanner, manual fallback,
   printable seat labels and the "QR verification" page.
   Booking pass content: LSB|<booking id>|<token>   (identifies the booking only)
   Seat QR content:    LSS|<seat id>|<token>      (stuck on the real seat)
   ========================================================================== */
const QR = (() => {   // booking pass + check in / out (no camera or QR scanning)
  let mode = 'in';
  const $ = id => document.getElementById(id);
  function showModal(id, opts = {}) {
    const b = Booking.byId(id); if (!b) return;
    UI.openModal({
      title: opts.fresh ? 'Seat reserved' : 'Booking pass',
      body: `<dl class="dl"><div><dt>Booking ID</dt><dd><strong>${Util.esc(b.id)}</strong></dd></div><div><dt>Seat</dt><dd>${Util.esc(b.seatId)}</dd></div>
        <div><dt>Time</dt><dd>${Util.date(b.start)}, ${Util.time(b.start)}–${Util.time(b.end)}</dd></div><div><dt>Check in by</dt><dd>${Util.time(b.checkInDeadline)}</dd></div></dl>`,
      actions: [{ label: 'Close', cls: 'ghost' }, { label: 'Go to check-in', cls: 'primary', onClick: () => UI.go('scan') }]
    });
  }
  function renderMine() {
    const el = $('scan-mine'); if (!el) return;
    const live = Booking.mine().filter(b => ['reserved', 'checked_in'].includes(b.status)).sort((a, b) => a.start - b.start);
    el.innerHTML = live.length ? '<h3 class="sect">Your bookings</h3><ul class="plain-list">' + live.map(b =>
      `<li><span><strong>${Util.esc(b.seatId)}</strong> · ${Util.time(b.start)}–${Util.time(b.end)} ${Booking.badge(b)}<br><code>${Util.esc(b.id)}</code></span>
       <button class="btn ghost sm" data-use="${b.id}">Use this booking</button></li>`).join('') + '</ul>' : '<p class="muted">No active booking.</p>';
  }
  function renderPage() {
    $('view-scan').innerHTML = `<div class="panel">
      <div class="seg" role="group" aria-label="Mode"><button class="${mode === 'in' ? 'on' : ''}" data-mode="in">Check in</button><button class="${mode === 'out' ? 'on' : ''}" data-mode="out">Check out</button></div>
      <p class="muted">Enter your booking ID and seat number.</p>
      <form id="scan-form" class="form compact">
        <label>Booking ID<input id="scan-booking" autocomplete="off" required></label>
        <label>Seat number<input id="scan-seat" placeholder="A-12" autocomplete="off" required></label>
        <button class="btn primary" type="submit">Confirm</button></form>
      <div id="scan-result" class="scan-result" aria-live="polite"></div><div id="scan-mine"></div></div>`;
    renderMine();
  }
  function init() {
    const box = $('view-scan');
    box.addEventListener('click', e => {
      const m = e.target.closest('[data-mode]');
      if (m) { mode = m.dataset.mode; box.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b === m)); return; }
      const u = e.target.closest('[data-use]');
      if (u) { const b = Booking.byId(u.dataset.use); $('scan-booking').value = b.id; $('scan-seat').value = b.seatId; }
    });
    box.addEventListener('submit', e => {
      e.preventDefault();
      const r = Booking.manual(mode, $('scan-booking').value, $('scan-seat').value);
      $('scan-result').className = 'scan-result ' + (r.ok ? 'ok' : 'bad');
      $('scan-result').textContent = r.message;
      Notify.toast(r.message, r.ok ? 'success' : 'error');
    });
    document.addEventListener('library:changed', () => { if (UI.current() === 'scan') renderMine(); });
  }
  return { showModal, renderPage, init };
})();

/* ###################  DASHBOARD  ################### */
/* ==========================================================================
   DASHBOARD — all values are computed live from LocalStorage
   ========================================================================== */
const Dashboard = (() => {
  const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
  const initials = n => String(n || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

  /** Seat counts for "right now", in total and per zone. */
  function counts() {
    const now = Date.now(), ctx = Booking.context(), seats = Store.read('seats');
    const c = { total: seats.length, available: 0, reserved: 0, occupied: 0, unavailable: 0, zones: {} };
    Object.keys(ZONES).forEach(k => c.zones[k] = { free: 0, total: 0 });
    seats.forEach(s => {
      const state = Booking.seatState(s, now, now + 60000, ctx).state;
      c[state]++;
      if (state !== 'unavailable') c.zones[s.zone].total++;
      if (state === 'available') c.zones[s.zone].free++;
    });
    return c;
  }

  /** Library open/closed pill from the opening hours. */
  function hoursPill() {
    const cfg = Store.read('settings'), d = new Date(), h = d.getHours() + d.getMinutes() / 60;
    const open = h >= cfg.openHour && h < cfg.closeHour, p = Util.pad;
    return `<span class="hours ${open ? 'open' : 'closed'}">${open ? 'Open now' : 'Closed now'}</span> ${p(cfg.openHour)}:00–${p(cfg.closeHour)}:00`;
  }

  function bookingRow(b, now) {
    return `<li class="bk-row ${Booking.isOverstay(b) ? 'overstay' : ''}">
      <div><strong>${Util.esc(b.seatId)}</strong> <span class="muted">${Util.esc(Bookings.zoneName(b.seatId))}</span> ${Booking.badge(b)}
        <div class="muted">${Util.date(b.start)} · ${Util.time(b.start)}–${Util.time(b.end)}</div>
        <div class="bk-timer">${Bookings.timerHtml(b, now)}</div>${Features.session(b)}</div>
      <div class="row"><button class="btn ghost sm" data-act="qr" data-id="${b.id}">Booking pass</button>
        <a class="btn primary sm" href="#scan">${b.status === 'checked_in' ? 'Check out' : 'Check in'}</a></div></li>`;
  }

  function quickCard() {
    const q = Seats.quickPick();
    if (q.closed) return `<div class="panel"><h3>Quick booking</h3><p class="muted">The library is closed for a ${q.hours}-hour booking right now. Pick a day and time instead.</p><a class="btn primary" href="#seats">Book a seat</a></div>`;
    if (!q.best) return `<div class="panel"><h3>Quick booking</h3><p class="muted">No seat is free for the next ${q.hours} hours.</p><a class="btn primary" href="#seats">See the seat map</a></div>`;
    return `<div class="panel quick"><h3>Quick booking</h3>
      <p>Best seat for the next <strong>${q.hours} h</strong>:</p>
      <div class="active-seat"><strong>${q.best.seat.id}</strong><span>${ZONES[q.best.seat.zone].name}</span></div>
      <p class="muted">${Util.esc(q.best.why)}</p>
      <div class="row"><button class="btn primary" data-act="quick" data-seat="${q.best.seat.id}" data-hours="${q.hours}">Book it now</button><a class="btn ghost" href="#seats">Choose another</a></div></div>`;
  }

  function render() {
    const box = document.getElementById('view-dashboard'), c = counts(), me = Store.read('student');
    const now = Date.now(), mine = Booking.mine(), A = Analytics.summary();
    const live = mine.filter(b => b.status === 'checked_in' || (b.status === 'reserved' && b.start <= now)).sort((a, b) => a.start - b.start);
    const upcoming = mine.filter(b => b.status === 'reserved' && b.start > now).sort((a, b) => a.start - b.start);
    const recent = mine.slice().sort((a, b) => b.start - a.start).filter(b => b.start <= now + 86400000).slice(0, 5);
    const notes = Store.read('notifications').slice(0, 4);
    const over = mine.find(b => Booking.isOverstay(b)), entry = WaitingList.mine();
    box.innerHTML = `
      <div class="hero">
        <div class="hero-id"><span class="avatar" aria-hidden="true">${Util.esc(initials(me && me.name))}</span>
          <div><h2>${greeting()}, ${Util.esc(me ? me.name.split(' ')[0] : 'student')}</h2>
          <p class="muted">${me ? [me.studentId, me.section && 'Section ' + me.section, me.batch && 'Batch ' + me.batch].filter(Boolean).map(Util.esc).join(' · ') : 'Add your details in My Profile.'}</p></div></div>
        <p class="hours-line">${hoursPill()}</p>
      </div>
      ${over ? `<div class="notice warn"><span><strong>Your time is up</strong> for seat ${Util.esc(over.seatId)} (ended ${Util.time(over.end)}). Please check out so others can use it.</span><a class="btn primary sm" href="#scan">Check out</a></div>` : ''}
      <div class="cards">
        <div class="card ok"><span class="card-n">${c.available}</span><span>Available seats</span></div>
        <div class="card bad"><span class="card-n">${c.occupied}</span><span>Occupied seats</span></div>
        <div class="card warn"><span class="card-n">${c.reserved}</span><span>Reserved (of ${c.total})</span></div>
        <div class="card"><span class="card-n">${Util.hours(A.todayMs)}<small> h</small></span><span>Studied today</span></div>
        <div class="card"><span class="card-n">${Util.hours(A.weekMs)}<small> h</small></span><span>Studied this week</span></div>
      </div>
      <div class="grid-2">
        <div class="panel"><div class="panel-head"><h3>My active bookings</h3><a href="#bookings">All bookings</a></div>
          ${live.length ? `<ul class="plain-list">${live.map(b => bookingRow(b, now)).join('')}</ul>` : `<p class="muted">${entry ? 'You are waiting for a seat.' : 'No active booking right now.'}</p>`}</div>
        <div class="panel"><div class="panel-head"><h3>Upcoming bookings</h3></div>
          ${upcoming.length ? `<ul class="plain-list">${upcoming.map(b => bookingRow(b, now)).join('')}</ul>` : '<p class="muted">Nothing booked ahead. Plan your next session.</p>'}</div>
      </div>
      <div class="grid-2">
        ${quickCard()}
        <div class="panel"><h3>Available seats by zone</h3>${Features.crowd(c)}
          <ul class="zone-bars">${Object.entries(ZONES).map(([k, z]) => {
            const v = c.zones[k], pct = v.total ? Math.round(v.free / v.total * 100) : 0;
            return `<li><div><span>${z.name}</span><span>${v.free} of ${v.total} free · ${v.total ? 100 - pct : 0}% occupied</span></div><div class="bar"><i style="width:${pct}%"></i></div></li>`;
          }).join('')}</ul>
          ${c.unavailable ? `<p class="muted">${c.unavailable} seats are out of service.</p>` : ''}</div>
      </div>
      <div class="grid-2">
        <div class="panel"><div class="panel-head"><h3>Recent booking history</h3><a href="#analytics">Analytics</a></div>
          ${recent.length ? `<ul class="plain-list">${recent.map(b => `<li><span><strong>${Util.esc(b.seatId)}</strong> · ${Util.date(b.start)}, ${Util.time(b.start)}–${Util.time(b.end)}</span>${Booking.badge(b)}</li>`).join('')}</ul>`
            : '<p class="muted">No bookings yet. Reserve a seat to see it here.</p>'}</div>
        <div class="panel"><div class="panel-head"><h3>Notifications</h3><a href="#notifications">Open</a></div>
          ${notes.length ? `<ul class="plain-list">${notes.map(n => `<li class="${n.read ? '' : 'unread-row'}"><span><strong>${Util.esc(n.title)}</strong><br><span class="muted">${Util.esc(n.message)}</span></span><time class="muted">${Util.ago(n.time)}</time></li>`).join('')}</ul>`
            : '<p class="muted">You are all caught up.</p>'}</div>
      </div>`;
    UI.tickCountdowns();
  }

  function init() {
    document.getElementById('view-dashboard').addEventListener('click', e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'qr') QR.showModal(a.dataset.id);
      if (a.dataset.act === 'quick') Seats.reserve(a.dataset.seat, { now: true, hours: Number(a.dataset.hours) });
    });
  }
  return { render, counts, init };
})();

/* ###################  ANALYTICS  ################### */
/* ==========================================================================
   STUDY ANALYTICS — only checked-in time counts as study time.
   Reserved time that was never used is never counted.
   ========================================================================== */
const Analytics = (() => {
  let histFilter = 'all';
  const DAY = 86400000;
  const startOfDay = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

  /** Totals for today / 7 days / 30 days, visits, per-day and per-zone figures. */
  function summary() {
    const now = Date.now(), today = startOfDay(now), mine = Booking.mine().filter(b => b.checkedInAt);
    const within = days => mine.filter(b => b.checkedInAt >= today - (days - 1) * DAY).reduce((t, b) => t + Booking.actualMs(b), 0);
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const from = today - i * DAY;
      days.push({ label: i === 0 ? 'Today' : new Date(from).toLocaleDateString('en-GB', { weekday: 'short' }),
        ms: mine.filter(b => b.checkedInAt >= from && b.checkedInAt < from + DAY).reduce((t, b) => t + Booking.actualMs(b), 0) });
    }
    const zones = {};
    Object.keys(ZONES).forEach(k => zones[k] = { ms: 0, visits: 0 });
    mine.forEach(b => { const s = Booking.seatOf(b.seatId); if (s) { zones[s.zone].ms += Booking.actualMs(b); zones[s.zone].visits++; } });
    return { todayMs: within(1), weekMs: within(7), monthMs: within(30), visits: mine.length, days, zones };
  }

  function render() {
    const box = document.getElementById('view-analytics'), A = summary();
    const max = Math.max(...A.days.map(d => d.ms), 1), zmax = Math.max(...Object.values(A.zones).map(z => z.ms), 1);
    const ranked = Object.entries(A.zones).sort((a, b) => b[1].ms - a[1].ms);
    let list = Booking.mine().sort((a, b) => b.start - a.start);
    if (histFilter !== 'all') list = list.filter(b => b.status === histFilter);
    const opts = [['all', 'All statuses'], ['reserved', 'Reserved'], ['checked_in', 'Checked in'], ['completed', 'Completed'], ['expired', 'Expired'], ['cancelled', 'Cancelled']];
    box.innerHTML = `
      <div class="cards">
        <div class="card"><span class="card-n">${Util.hours(A.todayMs)}<small> h</small></span><span>Daily study hours</span></div>
        <div class="card"><span class="card-n">${Util.hours(A.weekMs)}<small> h</small></span><span>Weekly (7 days)</span></div>
        <div class="card"><span class="card-n">${Util.hours(A.monthMs)}<small> h</small></span><span>Monthly (30 days)</span></div>
        <div class="card ok"><span class="card-n">${A.visits}</span><span>Total library visits</span></div>
      </div>
      <p class="muted">Study time is the time between check-in and check-out, minus breaks. Reserved time you did not use is not counted.</p>
      <div class="grid-2">
        <div class="panel"><h3>Study hours, last 7 days</h3>
          <div class="bars" role="img" aria-label="Study hours per day">${A.days.map(d => `<div class="bar-col"><em>${d.ms ? Util.hours(d.ms) : ''}</em><i style="height:${Math.round(d.ms / max * 100)}%" title="${Util.duration(d.ms)}"></i><span>${d.label}</span></div>`).join('')}</div></div>
        <div class="panel"><h3>Most-used study zones</h3>
          ${A.visits ? `<ul class="zone-bars">${ranked.map(([k, z], i) => `<li><div><span>${i === 0 && z.ms ? '★ ' : ''}${ZONES[k].name}</span><span>${Util.hours(z.ms)} h · ${z.visits} visit${z.visits === 1 ? '' : 's'}</span></div><div class="bar"><i style="width:${Math.round(z.ms / zmax * 100)}%"></i></div></li>`).join('')}</ul>`
            : '<p class="muted">Check in to a seat to see which zones you use most.</p>'}</div>
      </div>
      <div class="panel"><div class="toolbar"><h3>Booking history</h3>
        <label class="inline">Status <select id="hist-filter">${opts.map(([v, l]) => `<option value="${v}" ${v === histFilter ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
        ${list.length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>Booking ID</th><th>Seat</th><th>Zone</th><th>Date</th><th>Booked</th><th>Check-in</th><th>Check-out</th><th>Status</th><th>Actual study</th></tr></thead>
          <tbody>${list.map(b => `<tr>
            <td data-l="Booking ID"><code>${Util.esc(b.id)}</code></td><td data-l="Seat">${Util.esc(b.seatId)}</td><td data-l="Zone">${Util.esc(Bookings.zoneName(b.seatId))}</td>
            <td data-l="Date">${Util.date(b.start)}</td><td data-l="Booked">${Util.time(b.start)}–${Util.time(b.end)}</td>
            <td data-l="Check-in">${b.checkedInAt ? Util.time(b.checkedInAt) : '—'}</td><td data-l="Check-out">${b.checkedOutAt ? Util.time(b.checkedOutAt) : '—'}</td>
            <td data-l="Status">${Booking.badge(b)}</td><td data-l="Actual study">${Booking.actualMs(b) ? Util.duration(Booking.actualMs(b)) : '—'}</td></tr>`).join('')}</tbody></table></div>`
          : '<div class="empty"><p>No bookings match this filter.</p></div>'}</div>`;
  }

  function init() {
    document.getElementById('view-analytics').addEventListener('change', e => {
      if (e.target.id === 'hist-filter') { histFilter = e.target.value; render(); }
    });
  }
  return { summary, render, init };
})();

/* ###################  COMPLAINTS  ################### */
/* ==========================================================================
   REPORT A PROBLEM — complaints are saved and tracked ON THIS DEVICE ONLY.
   Nothing is sent to library staff or a maintenance team.
   ========================================================================== */
const Complaints = (() => {
  const CATS = { chair: 'Broken chair', table: 'Damaged table', light: 'Light problem', fan: 'Fan problem', ac: 'AC problem', wifi: 'Wi-Fi problem', computer: 'Computer problem', other: 'Other problem' };
  const STATUS = { open: ['Open', 'b-reserved'], resolved: ['Resolved', 'b-completed'], withdrawn: ['Withdrawn', 'b-cancelled'] };
  let image = null;                                            // data URL of the attached photo
  const $ = id => document.getElementById(id);
  const me = () => Store.read('student');
  const mine = () => { const s = me(); return Store.read('complaints').filter(c => s && c.studentId === s.studentId).sort((a, b) => b.createdAt - a.createdAt); };

  function render() {
    const my = Booking.mine().find(b => b.status === 'checked_in' || b.status === 'reserved');
    const seats = Store.read('seats'), list = mine();
    $('view-report').innerHTML = `
      <div class="notice"><span><strong>Saved on this device only.</strong> This prototype has no connection to library staff or a maintenance team, so reports are not sent anywhere. Use this list to track problems yourself.</span></div>
      <form class="panel form" id="cmp-form" novalidate>
        <h3>New problem report</h3>
        <label>Problem type<select name="category" required>${Object.entries(CATS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label>Seat or area <select name="seatId"><option value="">Not about one seat</option>${seats.map(s => `<option value="${s.id}" ${my && my.seatId === s.id ? 'selected' : ''}>${s.id} · ${ZONES[s.zone].name}</option>`).join('')}</select></label>
        <label>Description<textarea name="description" rows="4" maxlength="500" required placeholder="What is wrong, and where exactly?"></textarea><small class="err"></small></label>
        <label>Photo (optional)<input type="file" name="photo" accept="image/*"><small class="muted" id="cmp-photo-info">Images are shrunk and stored in this browser.</small></label>
        <div id="cmp-preview"></div>
        <div class="row"><button class="btn primary" type="submit">Save report</button></div>
      </form>
      <h3 class="sect">My reports</h3>
      ${list.length ? '<div class="bk-list">' + list.map(card).join('') + '</div>' : '<div class="empty"><p>No reports yet. Problems you save will be tracked here.</p></div>'}`;
  }

  function card(c) {
    const [label, cls] = STATUS[c.status];
    return `<article class="cmp-card">
      <div class="cmp-head"><strong>${CATS[c.category] || 'Problem'}</strong> ${c.seatId ? '<span class="chip">Seat ' + Util.esc(c.seatId) + '</span>' : ''}
        <span class="badge ${cls}">${label}</span><span class="muted">${c.id} · ${Util.date(c.createdAt)}</span></div>
      <p>${Util.esc(c.description)}</p>
      ${c.image ? `<img class="cmp-img" src="${c.image}" alt="Photo attached to report ${c.id}" data-view="${c.id}">` : ''}
      <ol class="timeline">${c.timeline.map(t => `<li><time>${Util.dateTime(t.at)}</time> ${Util.esc(t.text)}</li>`).join('')}</ol>
      <div class="row">
        <button class="btn ghost sm" data-act="note" data-id="${c.id}" ${c.status === 'withdrawn' ? 'disabled' : ''}>Add note</button>
        ${c.status === 'open' ? `<button class="btn ghost sm" data-act="resolve" data-id="${c.id}">Mark resolved</button>` : ''}
        ${c.status === 'resolved' ? `<button class="btn ghost sm" data-act="reopen" data-id="${c.id}">Reopen</button>` : ''}
        ${c.status !== 'withdrawn' ? `<button class="btn ghost danger sm" data-act="withdraw" data-id="${c.id}">Withdraw</button>` : `<button class="btn ghost danger sm" data-act="delete" data-id="${c.id}">Delete</button>`}
      </div></article>`;
  }

  /** Update one complaint, add a timeline line and notify. */
  function change(id, text, fn) {
    Store.update('complaints', l => { const c = l.find(x => x.id === id); if (c) { fn(c); c.timeline.push({ at: Date.now(), text }); } });
    Notify.push('complaint', 'Complaint updated', id + ': ' + text + '.', 'info');
    render();
  }

  /** Shrink a photo so it fits in LocalStorage. */
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('image'));
        img.onload = () => {
          const k = Math.min(1, 700 / Math.max(img.width, img.height)), c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.7));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function init() {
    const box = $('view-report');
    box.addEventListener('change', async e => {
      if (e.target.name !== 'photo') return;
      const info = $('cmp-photo-info'), file = e.target.files[0];
      image = null; $('cmp-preview').innerHTML = '';
      if (!file) return;
      if (!file.type.startsWith('image/')) { info.textContent = 'Please choose an image file.'; e.target.value = ''; return; }
      info.innerHTML = '<span class="spinner" aria-hidden="true"></span> Processing image…';
      try { image = await shrink(file); info.textContent = 'Photo attached.'; $('cmp-preview').innerHTML = `<img class="cmp-img" src="${image}" alt="Preview of the attached photo">`; }
      catch (err) { info.textContent = 'That image could not be read. Try another one.'; e.target.value = ''; }
    });
    box.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target, desc = f.elements.description.value.trim(), label = f.elements.description.closest('label');
      const bad = desc.length < 10;
      label.classList.toggle('invalid', bad);
      label.querySelector('.err').textContent = bad ? 'Please describe the problem in at least 10 characters.' : '';
      if (bad) return Notify.toast('Please fix the highlighted field.', 'error');
      const c = { id: 'CMP-' + Util.uid(5), studentId: me().studentId, category: f.elements.category.value, seatId: f.elements.seatId.value,
        description: desc, image, status: 'open', createdAt: Date.now(), timeline: [{ at: Date.now(), text: 'Report saved on this device' }] };
      const list = Store.read('complaints'); list.push(c);
      if (!Store.write('complaints', list)) return Notify.toast('Browser storage is full. Remove the photo or old reports and try again.', 'error');
      image = null;
      Notify.push('complaint', 'Problem report saved', c.id + ' (' + CATS[c.category] + ') was saved on this device. It has not been sent to staff.', 'success');
      render();
    });
    box.addEventListener('click', async e => {
      const img = e.target.closest('[data-view]');
      if (img) { const c = Store.read('complaints').find(x => x.id === img.dataset.view); return UI.openModal({ title: 'Photo for ' + c.id, body: `<img class="cmp-full" src="${c.image}" alt="Photo attached to report ${c.id}">`, actions: [{ label: 'Close', cls: 'ghost' }] }); }
      const a = e.target.closest('[data-act]'); if (!a) return;
      const id = a.dataset.id;
      if (a.dataset.act === 'resolve') change(id, 'Marked as resolved by you', c => { c.status = 'resolved'; });
      if (a.dataset.act === 'reopen') change(id, 'Reopened by you', c => { c.status = 'open'; });
      if (a.dataset.act === 'withdraw') {
        if (await UI.confirm({ title: 'Withdraw this report?', message: 'It stays in your list as withdrawn.', confirmText: 'Withdraw', danger: true })) change(id, 'Withdrawn by you', c => { c.status = 'withdrawn'; });
      }
      if (a.dataset.act === 'delete') {
        if (await UI.confirm({ title: 'Delete this report?', message: 'It will be removed from this device.', confirmText: 'Delete', danger: true })) { Store.update('complaints', l => l.filter(x => x.id !== id)); render(); }
      }
      if (a.dataset.act === 'note') {
        UI.openModal({ title: 'Add a note', body: '<label>Note<textarea id="cmp-note" rows="3" maxlength="300"></textarea></label>',
          actions: [{ label: 'Cancel', cls: 'ghost' }, { label: 'Save note', cls: 'primary', keepOpen: true, onClick: () => {
            const t = document.getElementById('cmp-note').value.trim();
            if (!t) return Notify.toast('Write a note first.', 'error');
            UI.closeModal(); change(id, 'Note added: ' + t.slice(0, 120), () => {});
          } }] });
      }
    });
  }
  return { render, init };
})();

/* ###################  APP  ################### */
/* ==========================================================================
   APP — UI helpers (modal, icons, countdowns), router, profile, settings,
   start-up and the background expiry loop.
   ========================================================================== */

const UI = (() => {
  const $ = id => document.getElementById(id);
  let current = 'dashboard', lastFocus = null, onCloseCb = null;

  const icon = n => '<svg class="i" aria-hidden="true"><use href="#i-' + n + '"/></svg>';

  /* ---------- modal ---------- */
  function openModal({ title, body, actions = [], size = '', onClose }) {
    closeModal();
    lastFocus = document.activeElement; onCloseCb = onClose || null;
    const root = $('modal-root');
    root.innerHTML = `<div class="overlay"><div class="dialog ${size}" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
      <header><h2 id="dlg-title">${Util.esc(title)}</h2><button class="icon-btn" data-x aria-label="Close">${icon('x')}</button></header>
      <div class="dlg-body">${body}</div>
      <footer>${actions.map((a, i) => `<button class="btn ${a.cls || 'ghost'}" data-i="${i}">${a.icon ? icon(a.icon) : ''}${Util.esc(a.label)}</button>`).join('')}</footer></div></div>`;
    root.onclick = e => {
      if (e.target.classList.contains('overlay') || e.target.closest('[data-x]')) return closeModal();
      const b = e.target.closest('[data-i]'); if (!b) return;
      const a = actions[Number(b.dataset.i)];
      if (a.onClick) a.onClick();
      if (!a.keepOpen) closeModal();
    };
    const first = root.querySelector('.btn.primary') || root.querySelector('.btn');
    if (first) first.focus();
  }
  function closeModal() {
    const root = $('modal-root');
    if (!root.firstChild) return;
    root.innerHTML = '';
    const cb = onCloseCb; onCloseCb = null;
    if (cb) cb();
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) { /* ignore */ } }
  }
  function confirm({ title, message, confirmText = 'Confirm', danger = false }) {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (!done) { done = true; resolve(v); } };
      openModal({
        title, body: '<p>' + Util.esc(message) + '</p>', onClose: () => finish(false),
        actions: [{ label: 'Keep it', cls: 'ghost' }, { label: confirmText, cls: danger ? 'danger-solid' : 'primary', onClick: () => finish(true) }]
      });
    });
  }

  /* ---------- countdowns + header ---------- */
  function tickCountdowns() {
    const now = Date.now();
    document.querySelectorAll('[data-cd]').forEach(el => { el.textContent = Util.clock(Number(el.dataset.cd) - now); });
    document.querySelectorAll('[data-up]').forEach(el => { el.textContent = Util.clock(now - Number(el.dataset.up)); });   // overstay counter
    const c = $('clock'); if (c) c.textContent = new Date().toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function updateChrome() {
    const n = Notify.unread(), b = $('bell-badge');
    b.textContent = n > 99 ? '99+' : n; b.hidden = !n;
    const e = WaitingList.mine(), w = $('nav-waiting-badge');
    w.hidden = !(e && e.status === 'offered');
    const s = Store.read('student');
    $('profile-chip').textContent = s ? s.name : 'Add profile';
    $('profile-chip').setAttribute('aria-label', 'My profile: ' + (s ? s.name : 'not set'));
  }

  /* ---------- router ---------- */
  const VIEWS = {
    dashboard: { title: 'Dashboard', render: () => Dashboard.render() },
    seats: { title: 'Book a Seat', render: () => Seats.renderMap(true) },
    bookings: { title: 'My bookings', render: () => Bookings.renderMine() },
    waiting: { title: 'Waiting list', render: () => WaitingList.render() },
    scan: { title: 'Check in / out', render: () => QR.renderPage() },
    notifications: { title: 'Notifications', render: () => Notify.open() },
    analytics: { title: 'Study Analytics', render: () => Analytics.render() },
    report: { title: 'Report a Problem', render: () => Complaints.render() },
    profile: { title: 'My Profile', render: () => Profile.render() }
  };
  function show(v) {
    
    current = v;
    document.querySelectorAll('.view').forEach(s => { s.hidden = s.id !== 'view-' + v; });
    document.querySelectorAll('#nav a').forEach(a => { const on = a.dataset.view === v; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
    $('page-title').textContent = VIEWS[v].title;
    document.title = VIEWS[v].title + ' · Library seats';
    document.body.classList.remove('drawer-open');
    VIEWS[v].render();
    updateChrome();
    window.scrollTo(0, 0);
  }
  function route() { const v = location.hash.slice(1); show(VIEWS[v] ? v : 'dashboard'); }
  function go(v) { if (location.hash === '#' + v) show(v); else location.hash = v; }

  /** Re-draw whatever page is open after data changed (never wipes form inputs). */
  function refresh() {
    updateChrome();
    if (['dashboard', 'bookings', 'waiting', 'analytics'].includes(current)) VIEWS[current].render();
    else if (current === 'seats') Seats.renderMap();
    else if (current === 'notifications') Notify.render();
    tickCountdowns();
  }

  return { icon, openModal, closeModal, confirm, tickCountdowns, updateChrome, show, route, go, refresh, current: () => current, VIEWS };
})();

/* ==========================================================================
   MY PROFILE — details, booking preferences, favourites, account settings,
   data tools and simulated-student testing tools
   ========================================================================== */
const Profile = (() => {
  const DEPARTMENTS = ['Computer Science', 'Software Engineering', 'Electrical Engineering', 'Mechanical Engineering', 'Business Administration', 'Mathematics', 'Physics', 'English', 'Other'];
  const FIELDS = [   // key, label, test, error
    ['name', 'Name', /^[A-Za-z][A-Za-z .'-]{2,59}$/, 'Enter your full name (at least 3 letters).'],
    ['studentId', 'Roll no', /^[A-Za-z0-9][A-Za-z0-9\/-]{2,19}$/, 'Use 3–20 letters, numbers, / or -.'],
    ['section', 'Section', /^[A-Za-z0-9 -]{1,10}$/, 'Enter your section, for example A.'],
    ['batch', 'Batch', /^[A-Za-z0-9 -]{2,15}$/, 'Enter your batch, for example 2024.'],
    ['contact', 'Contact no', /^\+?[0-9][0-9 -]{9,15}$/, 'Enter a valid contact number.']
  ];
  const changed = () => document.dispatchEvent(new CustomEvent('library:changed'));
  const $ = id => document.getElementById(id);

  function render() {
    const s = Store.read('student') || {};
    $('view-profile').innerHTML = `<form class="panel form" id="profile-form" novalidate><h3>Student details</h3>
      ${FIELDS.map(([k, label]) => `<label>${label}<input name="${k}" value="${Util.esc(s[k] || '')}" required><small class="err"></small></label>`).join('')}
      <div class="row"><button class="btn primary" type="submit">Save</button></div></form>`;
  }

  /* ----- simulated students (testing only) ----- */
  function fillSeats() {
    Booking.expireCheck();
    const now = Date.now(), list = Booking.all(), ctx = { bookings: list, holds: WaitingList.holds() };
    let n = 0;
    Store.read('seats').forEach(s => {
      if (Booking.seatState(s, now, now + 60000, ctx).state !== 'available') return;
      const next = list.filter(b => b.seatId === s.id && ['reserved', 'checked_in'].includes(b.status) && b.start > now).map(b => b.start).sort((a, b) => a - b)[0];
      const end = Math.min(now + 4 * 3600000, next || Infinity);
      if (end - now < 5 * 60000) return;
      list.push({
        id: 'LSB-F' + Util.uid(5), seatId: s.id, studentId: 'DEMO-FILL', studentName: 'Simulated student', start: now - 60000, end,
        checkInDeadline: now + 15 * 60000, status: 'checked_in', createdAt: now, checkedInAt: now - 30000, checkedOutAt: null,
        studyMs: 0, qrToken: Util.uid(12), reminded: true, remindedLast: true, endingSoon: true, overstay: false, demo: true
      });
      n++;
    });
    Store.write('bookings', list); changed();
    Notify.toast(n ? n + ' seats are now occupied by simulated students.' : 'No free seats to fill.', 'info');
  }
  function freeSeat() {
    const st = Store.read('student'), list = Booking.all();
    const pool = list.filter(b => b.status === 'checked_in' && (!st || b.studentId !== st.studentId));
    if (!pool.length) return Notify.toast('No simulated student is occupying a seat.', 'warning');
    const b = pool[Math.floor(Math.random() * pool.length)], now = Date.now();
    b.status = 'completed'; b.checkedOutAt = now; b.studyMs = Math.max(0, now - b.checkedInAt);
    Store.write('bookings', list);
    WaitingList.process(); changed();
    Notify.toast('Seat ' + b.seatId + ' was released by a simulated student.', 'info');
  }

  function exportData() {
    const out = {};
    Object.entries(Store.KEYS).forEach(([k, key]) => { out[key] = Store.read(k); });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    a.download = 'library-data.json'; document.body.appendChild(a); a.click(); a.remove();
  }

  function init() {
    const box = $('view-profile');
    box.addEventListener('submit', e => {
      e.preventDefault();
      const form = e.target, data = {}; let ok = true;
      FIELDS.forEach(([k, , re, msg]) => {
        const el = form.elements[k]; data[k] = el.value.trim();
        const bad = !re.test(data[k]);
        el.closest('label').classList.toggle('invalid', bad);
        el.closest('label').querySelector('.err').textContent = bad ? msg : '';
        if (bad) ok = false;
      });
      if (!ok) return Notify.toast('Please fix the highlighted fields.', 'error');
      data.studentId = data.studentId.toUpperCase();
      const old = Store.read('student') || {};
      Store.write('student', { ...old, ...data, favoriteSeats: old.favoriteSeats || [], updatedAt: Date.now() });
      Notify.toast('Details saved.', 'success');
      UI.updateChrome(); render();
    });
    box.addEventListener('click', async e => {
      const un = e.target.closest('[data-unfav]');
      if (un) { Store.update('student', s => { s.favoriteSeats = (s.favoriteSeats || []).filter(x => x !== un.dataset.unfav); }); render(); return Notify.toast('Removed from favourites.', 'info'); }
      const a = e.target.closest('[data-act]'); if (!a) return;
      const act = a.dataset.act;
      if (act === 'perm') { Notify.requestPermission(); setTimeout(render, 800); }
      if (act === 'fill') fillSeats();
      if (act === 'free') freeSeat();
      if (act === 'export') exportData();
      if (act === 'queue') { const r = WaitingList.addDemoStudents(); Notify.toast(r.ok ? 'Two simulated students are now in the queue.' : r.message, r.ok ? 'info' : 'warning'); }
      if (act === 'clear') {
        if (!await UI.confirm({ title: 'Clear finished bookings?', message: 'Completed, expired and cancelled bookings (including your history and analytics) will be deleted from this browser.', confirmText: 'Clear', danger: true })) return;
        Store.update('bookings', l => l.filter(b => ['reserved', 'checked_in'].includes(b.status)));
        changed(); Notify.toast('Finished bookings cleared.', 'success');
      }
      if (act === 'reset') {
        UI.openModal({
          title: 'Reset demo data?',
          body: '<p>Seats, bookings, history, waiting list, complaints, notifications and settings go back to the sample data.</p><label class="check"><input type="checkbox" id="keep-profile" checked> Keep my profile and favourites</label>',
          actions: [{ label: 'Cancel', cls: 'ghost' }, { label: 'Reset', cls: 'danger-solid', onClick: () => {
            Store.resetDemo(document.getElementById('keep-profile').checked);
            Notify.toast('Demo data restored. Reloading…', 'success');
            setTimeout(() => { location.hash = 'dashboard'; location.reload(); }, 700);
          } }]
        });
      }
    });
  }
  return { render, init, fillSeats, freeSeat };
})();

/* ==========================================================================
   FEATURES — extension, break mode, facility filter, crowd level, study goals
   ========================================================================== */
const Features = (() => {
  const MIN = 60000, DAY = 86400000, BREAK_MIN = 15, MAX_BREAKS = 2, MAX_EXT = 2;
  const has = f => s => s.features.includes(f);
  const FAC = {   // [label, test]. 'Comfortable seating' is sample data: every third seat.
    socket: ['Charging socket', has('Power outlet')], computer: ['Computer', has('Desktop PC')],
    window: ['Window seat', has('Window side')], quiet: ['Quiet area', s => s.zone === 'silent'],
    comfort: ['Comfortable seating', s => s.number % 3 === 0]
  };
  const student = () => Store.read('student') || {};
  const prefs = () => (student().prefs || []).filter(k => FAC[k]);
  const matches = seat => prefs().every(k => FAC[k][1](seat));
  const changed = () => document.dispatchEvent(new CustomEvent('library:changed'));
  function toggle(k, on) {
    Store.update('student', s => { if (s) s.prefs = on ? [...new Set([...(s.prefs || []), k])] : (s.prefs || []).filter(x => x !== k); });
  }

  /** Why booking b cannot be extended by `mins`, or '' when it can. */
  function blocked(b, mins, list = Booking.all()) {
    const cfg = Booking.settings(), end = b.end + mins * MIN, d = new Date(b.start);
    if (!['reserved', 'checked_in'].includes(b.status) || Date.now() >= b.end) return 'this booking has ended';
    if (b.breakUntil) return 'return from your break first';
    if ((b.extensions || 0) >= MAX_EXT) return 'extension limit reached';
    if (end > new Date(d.getFullYear(), d.getMonth(), d.getDate(), cfg.closeHour).getTime()) return 'the library will be closed';
    if (end - b.start > 4 * 3600000) return 'a booking can last at most 4 hours';
    const others = list.filter(x => x.id !== b.id);
    if (Booking.seatState(Booking.seatOf(b.seatId), b.end, end, { bookings: others, holds: WaitingList.holds() }).state !== 'available') return 'the seat is taken after your booking';
    const mine = others.filter(x => x.studentId === b.studentId);
    if (mine.some(x => ['reserved', 'checked_in'].includes(x.status) && x.start < end && b.end < x.end)) return 'it overlaps another of your bookings';
    const used = mine.filter(x => ['reserved', 'checked_in', 'completed'].includes(x.status) && Util.dateKey(x.start) === Util.dateKey(b.start))
      .reduce((t, x) => t + (x.status === 'completed' ? x.studyMs : x.end - x.start), 0);
    return used + end - b.start > cfg.maxDailyHours * 3600000 ? 'daily hour limit reached' : '';
  }

  function act(name, id) {
    Booking.expireCheck();
    const list = Booking.all(), b = list.find(x => x.id === id), now = Date.now();
    if (!b || b.studentId !== student().studentId) return Notify.toast('Booking not found.', 'error');
    let msg;
    if (name === 'extend') {
      const why = blocked(b, 30, list);
      if (why) return Notify.toast('Cannot extend: ' + why + '.', 'error');
      b.end += 30 * MIN; b.extensions = (b.extensions || 0) + 1; b.endingSoon = false;
      msg = ['Booking extended', 'Seat ' + b.seatId + ' is now yours until ' + Util.time(b.end) + '.'];
    } else if (name === 'break') {
      if (b.status !== 'checked_in' || b.breakUntil || now >= b.end || (b.breaks || 0) >= MAX_BREAKS) return Notify.toast('A break is not available for this booking.', 'error');
      b.breakStart = now; b.breakUntil = Math.min(now + BREAK_MIN * MIN, b.end); b.breaks = (b.breaks || 0) + 1;
      msg = ['Break started', 'Seat ' + b.seatId + ' is held until ' + Util.time(b.breakUntil) + '.'];
    } else {
      if (!b.breakUntil) return Notify.toast('This break has already ended.', 'warning');
      b.breakMs = (b.breakMs || 0) + now - b.breakStart; delete b.breakStart; delete b.breakUntil;
      msg = ['Welcome back', 'You are back at seat ' + b.seatId + '.'];
    }
    Store.write('bookings', list);
    Notify.push('reminder', msg[0], msg[1], 'success');
    changed();
  }

  /** Buttons and extension status under a live booking. */
  function session(b) {
    if (!['reserved', 'checked_in'].includes(b.status)) return '';
    const why = blocked(b, 30), used = b.extensions || 0;
    const btn = (a, label, off) => `<button class="btn ghost sm" data-feat="${a}" data-id="${b.id}" ${off ? 'disabled' : ''}>${label}</button>`;
    let out = btn('extend', 'Extend 30 min', why);
    if (b.breakUntil) out += btn('return', 'I’m back');
    else if (b.status === 'checked_in' && Date.now() < b.end) out += btn('break', `Take a break (${MAX_BREAKS - (b.breaks || 0)} left)`, (b.breaks || 0) >= MAX_BREAKS);
    return `<div class="row">${out}</div><small class="muted">Extended ${used} of ${MAX_EXT} times. ${why ? 'Cannot extend: ' + why : 'Extension available'}.</small>`;
  }

  function crowd(c) {
    const total = c.total - c.unavailable, pct = total ? Math.round((c.reserved + c.occupied) / total * 100) : 0;
    const level = pct < 40 ? 'Low' : pct < 75 ? 'Medium' : 'High';
    return `<p>Crowd level: <strong>${level}</strong> (${pct}% in use). ${c.available} available, ${c.reserved} booked, ${c.occupied} occupied.</p>`;
  }

  document.addEventListener('click', e => {
    const a = e.target.closest('[data-feat]'); if (!a) return;
    act(a.dataset.feat, a.dataset.id);
  });

  return { FAC, prefs, matches, toggle, session, crowd, act, blocked };
})();

/* ==========================================================================
   START-UP
   ========================================================================== */
document.addEventListener('DOMContentLoaded', () => {
  Store.init();
  Booking.expireCheck();                       // expire anything that lapsed while the site was closed
  [Notify, Bookings, WaitingList, QR, Dashboard, Analytics, Complaints, Profile].forEach(m => m.init());   // attach page listeners

  document.getElementById('menu-btn').addEventListener('click', () => { const o = document.body.classList.toggle('drawer-open'); document.getElementById('menu-btn').setAttribute('aria-expanded', o); });
  document.getElementById('scrim').addEventListener('click', () => document.body.classList.remove('drawer-open'));
  document.getElementById('bell-btn').addEventListener('click', () => UI.go('notifications'));
  document.getElementById('profile-chip').addEventListener('click', () => UI.go('profile'));
  document.querySelector('.skip').addEventListener('click', e => { e.preventDefault(); document.getElementById('view-root').focus(); });   // skip link must not change the page
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { UI.closeModal(); document.body.classList.remove('drawer-open'); } });
  window.addEventListener('hashchange', UI.route);
  document.addEventListener('library:changed', UI.refresh);
  window.addEventListener('storage', e => { if (e.key && e.key.startsWith('library_')) UI.refresh(); });   // another tab changed data
  document.addEventListener('visibilitychange', () => { if (!document.hidden) Booking.expireCheck(); });

  UI.route();
  UI.tickCountdowns();
  setInterval(UI.tickCountdowns, 1000);        // countdown timers
  setInterval(Booking.expireCheck, 5000);      // automatic seat release, overstay checks, waiting-list offers
});
