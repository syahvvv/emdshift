/* Hengyi Monthly Shift 2027 — roster engine (shared by Node build + browser) */
(function (root) {
  'use strict';

  const SHORT = {
    1: 'Iqbal Solihin', 2: 'Nur Syakirin', 3: 'Amiruddin Mesri', 4: 'Amiruddin Aiman',
    5: 'Pg Habri Afiq', 6: 'Firas Hanafi', 7: 'Wafiuddin Ali', 8: 'Firdaus Abdin',
    9: 'Zaki Zulfadhly', 10: 'Awg Syaffie', 11: 'Afif Waqiuddin', 12: 'Hj Faiq',
    13: "Nur Syafi'ie", 14: "Zainal A'rifin", 15: "Arif'ubaidullah", 16: 'Azzam Khairan',
    17: 'Awg Iskandar', 18: "Mui'zadin", 19: 'Eldy Zulnizam', 20: "Rafi Rifa'ie",
    21: 'Norhazrin Sundar', 22: 'Nicholas Danstan', 23: 'Amir Ridhuan', 24: 'Hafiz Panjang',
    25: 'Ahmad Afif', 26: 'Faizul Muiz', 27: 'Ak Zahir', 28: "'Irfan Syahmi",
    29: 'Hakim Lim', 30: 'Syarifuddin Daud', 31: 'Alif Aiman', 32: 'Adhwa Ibrahim',
    33: "Za'imuddin", 34: 'Abdul Hafiz Armi', 35: 'Syafiq Syahiran'
  };

  // Brunei public holidays 2027. p = provisional (moon sighting), r = replacement day.
  // Checked 2026-11-29 against timeanddate.com/holidays/brunei/2027 and get.clockit.io/holidays/brunei:
  // all 20 dates match both sources. Moon-based dates stay provisional until the official announcement;
  // Admin can edit them on the Holidays screen.
  const HOLIDAYS_2027 = [
    { date: '2027-01-01', name: "New Year's Day" },
    { date: '2027-01-06', name: "Israk Mikraj", p: 1 },
    { date: '2027-02-06', name: 'Chinese New Year' },
    { date: '2027-02-08', name: 'Awal Ramadhan', p: 1 },
    { date: '2027-02-23', name: 'National Day' },
    { date: '2027-02-24', name: "Nuzul Al-Quran", p: 1 },
    { date: '2027-03-10', name: 'Hari Raya Aidilfitri', p: 1 },
    { date: '2027-03-11', name: 'Hari Raya Aidilfitri (2nd day)', p: 1 },
    { date: '2027-03-12', name: 'Hari Raya Aidilfitri (3rd day)', p: 1 },
    { date: '2027-03-13', name: 'Hari Raya Aidilfitri (replacement)', p: 1, r: 1 },
    { date: '2027-05-17', name: 'Hari Raya Aidiladha', p: 1 },
    { date: '2027-05-31', name: 'Royal Brunei Armed Forces Day' },
    { date: '2027-06-06', name: 'Awal Tahun Hijrah', p: 1 },
    { date: '2027-06-07', name: 'Awal Tahun Hijrah (replacement)', p: 1, r: 1 },
    { date: '2027-07-15', name: "His Majesty the Sultan's Birthday" },
    { date: '2027-08-15', name: 'Maulidur Rasul', p: 1 },
    { date: '2027-08-16', name: 'Maulidur Rasul (replacement)', p: 1, r: 1 },
    { date: '2027-12-25', name: 'Christmas Day' },
    { date: '2027-12-26', name: 'Israk Mikraj', p: 1 },
    { date: '2027-12-27', name: 'Israk Mikraj (replacement)', p: 1, r: 1 }
  ];

  // Shift times in minutes from the start of the shift's date
  const SHIFTS = {
    D: { label: 'Day', start: 8 * 60, end: 17 * 60 + 30, time: '08:00 – 17:30' },
    N: { label: 'Night', start: 17 * 60 + 30, end: 32 * 60, time: '17:30 – 08:00' }
  };
  const PER_SHIFT = 3;
  const MIN_REST = 24 * 60; // minutes between end of one shift and start of the next

  // Admin-editable settings -> shift table + rest. Times are "HH:MM"; night may end next day.
  // leaveMode: 'prorate' = leave lowers a person's fair share, nothing owed later (default);
  //            'catchup' / 'ignore' = shifts missed on leave are made up in later months.
  const DEFAULT_SETTINGS = { dayStart: '08:00', dayEnd: '17:30', nightStart: '17:30', nightEnd: '08:00', minRestH: 24, leaveMode: 'prorate' };
  const toMin = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('Bad time: ' + t); return +m[1] * 60 + +m[2]; };
  // In-lieu: a duty on these weekdays earns one day off on one of these later days (first = default).
  // Monday night -> Tuesday. Friday -> next Tuesday or Wednesday. Saturday -> next Wednesday or Tuesday. Sunday -> Monday.
  const LIEU_OFFSETS = { 1: [1], 2: [1], 3: [1], 4: [1], 5: [4, 5], 6: [4, 3], 0: [1] };   // Mon-Thu night -> next day, Fri -> Tue/Wed, Sat -> Wed/Tue, Sun -> Mon
  const isoPlus = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  function lieuOptions(date) {
    const o = LIEU_OFFSETS[new Date(date + 'T00:00:00Z').getUTCDay()];
    return o ? o.map(n => isoPlus(date, n)) : [];
  }

  function shiftTable(settings) {
    const c = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    const ds = toMin(c.dayStart), de = toMin(c.dayEnd), ns = toMin(c.nightStart);
    let ne = toMin(c.nightEnd); if (ne <= ns) ne += 1440;
    if (de <= ds) throw new Error('Day shift must end after it starts');
    if (!(c.minRestH >= 0 && c.minRestH <= 96)) throw new Error('Rest must be 0–96 hours');
    const fmt = m => pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60);
    return {
      D: { label: 'Day', start: ds, end: de, time: fmt(ds) + ' – ' + fmt(de) },
      N: { label: 'Night', start: ns, end: ne, time: fmt(ns) + ' – ' + fmt(ne) },
      minRest: Math.round(c.minRestH * 60)
    };
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const dayIndex = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5);

  function prepStaff(raw) {
    return raw.map(s => ({
      no: s.no, id: s.id, name: s.name, team: s.team,
      short: SHORT[s.no] || s.name.split(' Bin ')[0],
      role: /^Fitter/i.test(s.team) ? 'F' : 'M'
    }));
  }

  // Build the list of days + shifts for a year
  function buildCalendar(year, holidays) {
    const hmap = {};
    holidays.forEach(h => { hmap[h.date] = h; });
    const days = [];
    for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d.setUTCDate(d.getUTCDate() + 1)) {
      const date = iso(d), dow = d.getUTCDay();
      const weekend = dow === 0 || dow === 6;
      const hol = hmap[date] || null;
      const special = weekend || !!hol;
      days.push({ date, dow, month: d.getUTCMonth(), weekend, holiday: hol, special, shifts: special ? ['D', 'N'] : ['N'] });
    }
    return days;
  }

  /*
   * generate({staff, year, holidays, leaves, seed, keepBefore, existing})
   *  leaves: [{id, from, to}] inclusive ISO dates — person unavailable
   *  keepBefore + existing: keep assignments before this date (re-shuffle from a date)
   * returns { days, assign: { 'YYYY-MM-DD|D': [staffId,...] }, errors: [] }
   */
  function generate(opts) {
    const staff = opts.staff, year = opts.year || 2027;
    const T = shiftTable(opts.settings), REST = T.minRest;
    const days = buildCalendar(year, opts.holidays || HOLIDAYS_2027);
    const leaves = opts.leaves || [];
    const rand = mulberry32(opts.seed || 2027);
    const byId = {}; staff.forEach(s => { byId[s.id] = s; });
    const onLeave = (id, date) => leaves.some(l => l.id === id && date >= l.from && date <= l.to);

    // per-person state
    const st = {};
    staff.forEach(s => {
      st[s.id] = { lieu: [], last: -1e9, lastDay: -1e9, dates: new Set(), year: 0, month: new Array(12).fill(0), special: 0, dayShift: 0, night: 0, avail: new Array(12).fill(0) };
    });
    // availability per month (days not on leave) — used to scale fair share for people on leave
    const monthDays = new Array(12).fill(0);
    days.forEach(d => {
      monthDays[d.month]++;
      staff.forEach(s => { if (!onLeave(s.id, d.date)) st[s.id].avail[d.month]++; });
    });

    const assign = {}, errors = [];
    const record = (id, d, sh) => {
      const p = st[id], di = dayIndex(d.date);
      p.last = di * 1440 + T[sh].end; p.lastDay = di;
      if (!p.dates.has(d.date)) { const o = lieuOptions(d.date); if (o.length) p.lieu.push(o); }
      p.dates.add(d.date); p.year++; p.month[d.month]++;
      if (d.special) p.special++;
      if (sh === 'D') p.dayShift++; else p.night++;
    };

    for (const d of days) {
      if (opts.until && d.date >= opts.until) break;
      for (const sh of d.shifts) {
        const key = d.date + '|' + sh;
        if (opts.keepBefore && d.date < opts.keepBefore && opts.existing && opts.existing[key]) {
          assign[key] = opts.existing[key].slice();
          assign[key].forEach(id => byId[id] && record(id, d, sh));
          continue;
        }
        const di = dayIndex(d.date), start = di * 1440 + T[sh].start;
        // individual score: lower = should work next
        const meanYear = staff.reduce((t, s) => t + st[s.id].year, 0) / staff.length;
        const cands = staff.filter(s => {
          const p = st[s.id];
          if (onLeave(s.id, d.date) || p.dates.has(d.date) || start - p.last < REST) return false;
          // working on d must leave every earned in-lieu with at least one free day
          return p.lieu.every(o => !o.includes(d.date) || o.some(x => x !== d.date && !p.dates.has(x) && !onLeave(s.id, x)));
        }).map(s => {
          const p = st[s.id];
          const prorate = !opts.settings || !opts.settings.leaveMode || opts.settings.leaveMode === 'prorate';
          const scale = prorate ? Math.max(st[s.id].avail[d.month] / monthDays[d.month], 0.15) : 1;
          const yScale = prorate ? Math.max(st[s.id].avail.reduce((a, b) => a + b, 0) / days.length, 0.15) : 1;
          let score = (p.month[d.month] / scale) * 1000 + (p.year / yScale) * 60;
          // catch-up: shifts missed earlier in the year (e.g. on leave) are made up, spread over the next months
          if (!prorate) score += (p.year - meanYear) * 500;
          if (d.special) score += p.special * 120 + (sh === 'D' ? p.dayShift : p.night) * 15;
          const gap = di - p.lastDay;
          if (gap < 4) score += (4 - gap) * 80; // spread shifts out
          score += rand() * 5;
          return { s, score };
        }).sort((a, b) => a.score - b.score).slice(0, 16);

        let best = null;
        for (let i = 0; i < cands.length; i++) for (let j = i + 1; j < cands.length; j++) for (let k = j + 1; k < cands.length; k++) {
          const c = [cands[i], cands[j], cands[k]];
          const f = c.filter(x => x.s.role === 'F').length;
          if (f === 0 || f === 3) continue;
          const teams = new Set(c.map(x => x.s.team));
          if (teams.size < 3) continue;
          const tot = c[0].score + c[1].score + c[2].score;
          if (!best || tot < best.tot) best = { c, tot };
        }
        if (!best) { errors.push(`${key}: could not fill shift`); assign[key] = []; continue; }
        assign[key] = best.c.map(x => x.s.id);
        assign[key].forEach(id => record(id, d, sh));
      }
    }
    return { days, assign, errors };
  }

  // Independent rule checker — re-derives everything from the final roster
  function validate(staff, days, assign, leaves, settings) {
    leaves = leaves || [];
    const T = shiftTable(settings);
    const byId = {}; staff.forEach(s => { byId[s.id] = s; });
    const v = { slots: 0, underfilled: [], mix: [], team: [], rest: [], doubleDay: [], leave: [], lieu: [] };
    const shifts = {}; staff.forEach(s => { shifts[s.id] = []; });
    // Only check the months this roster covers (one month or the whole year); a missing slot in such a month is unfilled.
    const months = new Set(Object.keys(assign).map(k => k.slice(0, 7)));
    for (const d of days) for (const sh of d.shifts) {
      const key = d.date + '|' + sh;
      if (!months.has(d.date.slice(0, 7))) continue;
      const ids = assign[key] || [];
      v.slots += PER_SHIFT;
      if (ids.length !== PER_SHIFT) v.underfilled.push(key);
      const f = ids.filter(id => byId[id].role === 'F').length, m = ids.length - f;
      if (f < 1 || m < 1) v.mix.push(key);
      if (new Set(ids.map(id => byId[id].team)).size !== ids.length) v.team.push(key);
      ids.forEach(id => {
        if (leaves.some(l => l.id === id && d.date >= l.from && d.date <= l.to)) v.leave.push(key + ' ' + id);
        const di = dayIndex(d.date);
        shifts[id].push({ date: d.date, month: d.month, special: d.special, holiday: !!d.holiday, weekend: d.weekend, sh, s: di * 1440 + T[sh].start, e: di * 1440 + T[sh].end });
      });
    }
    const stats = staff.map(s => {
      const list = shifts[s.id].sort((a, b) => a.s - b.s);
      for (let i = 1; i < list.length; i++) {
        if (list[i].date === list[i - 1].date) v.doubleDay.push(s.id + ' ' + list[i].date);
        else if (list[i].s - list[i - 1].e < T.minRest) v.rest.push(`${s.short} ${list[i - 1].date}${list[i - 1].sh}→${list[i].date}${list[i].sh}`);
      }
      const worked = new Set(list.map(x => x.date));
      worked.forEach(dt => {
        const o = lieuOptions(dt).filter(x => x.slice(0, 4) === dt.slice(0, 4));
        if (o.length && o.every(x => worked.has(x) || leaves.some(l => l.id === s.id && x >= l.from && x <= l.to))) v.lieu.push(s.id + ' ' + dt);
      });
      const month = new Array(12).fill(0); list.forEach(x => month[x.month]++);
      return {
        id: s.id, short: s.short, role: s.role, team: s.team, total: list.length, month,
        special: list.filter(x => x.special).length,
        day: list.filter(x => x.sh === 'D').length, night: list.filter(x => x.sh === 'N').length
      };
    });
    return { v, stats };
  }

  // Score a roster: hard-rule breaks first, then fairness spread (people on leave excluded)
  function cost(staff, r, leaves) {
    const { v, stats } = validate(staff, r.days, r.assign, leaves);
    const rg = a => a.length ? Math.max(...a) - Math.min(...a) : 0;
    const pool = stats.filter(x => !(leaves || []).some(l => l.id === x.id));
    const hard = r.errors.length + v.underfilled.length + v.mix.length + v.team.length + v.rest.length + v.doubleDay.length + v.leave.length;
    const monthR = Math.max(...[...Array(12).keys()].map(m => rg(pool.map(s => s.month[m]))));
    return hard * 1e6 + monthR * 1e4 + rg(pool.map(s => s.total)) * 1e3 + rg(pool.map(s => s.special)) * 100 + rg(pool.map(s => s.day)) * 10;
  }
  // Try several seeds, keep the fairest
  function generateBest(opts, tries) {
    let best = null;
    for (let i = 0; i < (tries || 12); i++) {
      const r = generate(Object.assign({}, opts, { seed: (opts.seed || 1) + i }));
      const c = cost(opts.staff, r, opts.leaves);
      if (!best || c < best.cost) best = Object.assign(r, { cost: c, seed: (opts.seed || 1) + i });
    }
    return best;
  }

  const monthStart = (year, month) => year + '-' + pad(month + 1) + '-01';
  const nextMonthStart = (year, month) => month === 11 ? (year + 1) + '-01-01' : monthStart(year, month + 1);

  /*
   * generateMonth({staff, year, month (0-11), holidays, leaves, history, settings, seed, tries})
   *  history: assignments of earlier PUBLISHED months { key: [ids] } — fairness and rest carry forward from them.
   *  Returns { assign (this month only), errors, cost, seed }.
   */
  function generateMonth(opts) {
    const from = monthStart(opts.year || 2027, opts.month), until = nextMonthStart(opts.year || 2027, opts.month);
    const hist = {};
    Object.keys(opts.history || {}).forEach(k => { if (k < from) hist[k] = opts.history[k]; });
    let best = null;
    for (let i = 0; i < (opts.tries || 12); i++) {
      const seed = (opts.seed || 1) + i;
      const r = generate(Object.assign({}, opts, { seed, keepBefore: from, existing: hist, until }));
      const assign = {};
      Object.keys(r.assign).forEach(k => { if (k >= from && k < until) assign[k] = r.assign[k]; });
      const c = monthCost(opts.staff, r.days, Object.assign({}, hist, assign), r.errors, opts.leaves, opts.settings, opts.month);
      if (!best || c < best.cost) best = { assign, errors: r.errors, cost: c, seed };
    }
    return best;
  }
  function monthCost(staff, days, assign, errors, leaves, settings, month) {
    const { v, stats } = validate(staff, days, assign, leaves, settings);
    const rg = a => a.length ? Math.max(...a) - Math.min(...a) : 0;
    const pool = stats.filter(x => !(leaves || []).some(l => l.id === x.id));
    const hard = errors.length + v.underfilled.length + v.mix.length + v.team.length + v.rest.length + v.doubleDay.length + v.leave.length + v.lieu.length;
    return hard * 1e6 + rg(pool.map(s => s.month[month])) * 1e4 + rg(pool.map(s => s.total)) * 1e3 + rg(pool.map(s => s.special)) * 100 + rg(pool.map(s => s.day)) * 10;
  }

  /*
   * suggestReplacements({staff, days, assign, key, outId, leaves, settings})
   *  Who can take outId's place on shift `key` without breaking any rule.
   *  Sorted: fewest shifts this year first, then fewest this month.
   */
  function suggestReplacements(o) {
    const T = shiftTable(o.settings), byId = {};
    o.staff.forEach(s => { byId[s.id] = s; });
    const date = o.key.slice(0, 10), sh = o.key.slice(-1), di = dayIndex(date), month = +date.slice(5, 7) - 1;
    const s0 = di * 1440 + T[sh].start, e0 = di * 1440 + T[sh].end;
    const crew = (o.assign[o.key] || []).filter(id => id !== o.outId);
    const leaves = o.leaves || [];
    const mine = {};
    o.staff.forEach(s => { mine[s.id] = []; });
    Object.keys(o.assign).forEach(k => (o.assign[k] || []).forEach(id => {
      if (!mine[id]) return; const d = k.slice(0, 10), x = dayIndex(d), t = k.slice(-1);
      mine[id].push({ k, date: d, s: x * 1440 + T[t].start, e: x * 1440 + T[t].end });
    }));
    return o.staff.filter(s => {
      if (s.id === o.outId || crew.includes(s.id)) return false;
      if (leaves.some(l => l.id === s.id && date >= l.from && date <= l.to)) return false;
      const team = crew.map(id => byId[id].team).concat(s.team);
      if (new Set(team).size !== team.length) return false;
      const roles = crew.map(id => byId[id].role).concat(s.role);
      if (!roles.includes('F') || !roles.includes('M')) return false;
      if (!mine[s.id].every(x => x.k !== o.key && x.date !== date && (x.e + T.minRest <= s0 || e0 + T.minRest <= x.s))) return false;
      const worked = new Set(mine[s.id].map(x => x.date).concat(date));
      const off = x => worked.has(x) || leaves.some(l => l.id === s.id && x >= l.from && x <= l.to);
      return [...worked].every(dt => { const op = lieuOptions(dt); return !op.length || !op.every(off); });
    }).map(s => ({
      id: s.id, short: s.short, team: s.team, role: s.role,
      year: mine[s.id].length, month: mine[s.id].filter(x => +x.date.slice(5, 7) - 1 === month).length
    })).sort((a, b) => a.year - b.year || a.month - b.month || a.short.localeCompare(b.short));
  }

  // One person's month, for the "tap a name" summary box
  function personMonth(days, assign, id, year, month, todayIso) {
    const out = { total: 0, night: 0, day: 0, weekend: 0, holiday: 0, shifts: [], next: null };
    days.forEach(d => {
      if (d.month !== month || +d.date.slice(0, 4) !== year) return;
      d.shifts.forEach(sh => {
        if (!(assign[d.date + '|' + sh] || []).includes(id)) return;
        out.total++; if (sh === 'N') out.night++; else out.day++;
        if (d.holiday) out.holiday++; else if (d.weekend) out.weekend++;
        out.shifts.push({ date: d.date, sh });
        if (!out.next && (!todayIso || d.date >= todayIso)) out.next = { date: d.date, sh };
      });
    });
    return out;
  }

  const api = { lieuOptions, LIEU_OFFSETS, cost, generateBest, generateMonth, suggestReplacements, personMonth, shiftTable, DEFAULT_SETTINGS, monthStart, SHORT, HOLIDAYS_2027, SHIFTS, PER_SHIFT, MIN_REST, prepStaff, buildCalendar, generate, validate, dayIndex };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RosterEngine = api;
})(typeof self !== 'undefined' ? self : this);
