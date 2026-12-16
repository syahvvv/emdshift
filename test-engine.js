// Engine tests. Usage: node --test test-engine.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const E = require('./engine.js');

const staff = E.prepStaff(JSON.parse(fs.readFileSync(__dirname + '/staff.json', 'utf8')));
const days = E.buildCalendar(2027, E.HOLIDAYS_2027);
const byId = Object.fromEntries(staff.map(s => [s.id, s]));
const hardBreaks = v => v.underfilled.length + v.mix.length + v.team.length + v.rest.length + v.doubleDay.length + v.leave.length + v.lieu.length;
const range = a => Math.max(...a) - Math.min(...a);

// Build the whole year month by month, each month publishing on top of the earlier ones
function buildYear(opts = {}) {
  let history = {};
  const perMonth = [];
  for (let m = 0; m < 12; m++) {
    const r = E.generateMonth(Object.assign({ staff, year: 2027, month: m, history, seed: 100 + m * 7, tries: 6 }, opts));
    perMonth.push(r);
    history = Object.assign({}, history, r.assign);
  }
  return { history, perMonth };
}
const YEAR = buildYear();

test('staff list: 35 people, 20 Fitter in 4 teams, 15 Maintenance in 4 teams', () => {
  assert.equal(staff.length, 35);
  assert.equal(staff.filter(s => s.role === 'F').length, 20);
  assert.equal(staff.filter(s => s.role === 'M').length, 15);
  assert.equal(new Set(staff.map(s => s.team)).size, 8);
  assert.equal(new Set(staff.map(s => s.id)).size, 35, 'staff IDs are unique');
});

test('holidays: 20 Brunei 2027 public holidays, matching the two checked sources', () => {
  const want = ['01-01', '01-06', '02-06', '02-08', '02-23', '02-24', '03-10', '03-11', '03-12', '03-13', '05-17', '05-31',
    '06-06', '06-07', '07-15', '08-15', '08-16', '12-25', '12-26', '12-27'].map(d => '2027-' + d);
  assert.deepEqual(E.HOLIDAYS_2027.map(h => h.date), want);
  const fixed = ['2027-01-01', '2027-02-06', '2027-02-23', '2027-05-31', '2027-07-15', '2027-12-25'];
  E.HOLIDAYS_2027.forEach(h => assert.equal(!h.p, fixed.includes(h.date), h.date + ' provisional flag'));
});

test('calendar: weekdays Night only; weekends and holidays Day + Night', () => {
  const thu = days.find(d => d.date === '2027-01-14'), sat = days.find(d => d.date === '2027-01-16'), ph = days.find(d => d.date === '2027-01-06');
  assert.deepEqual(thu.shifts, ['N']);
  assert.deepEqual(sat.shifts, ['D', 'N']);
  assert.deepEqual(ph.shifts, ['D', 'N']);
  assert.equal(days.length, 365);
});

test('each month on its own passes every hard rule', () => {
  YEAR.perMonth.forEach((r, m) => {
    assert.equal(r.errors.length, 0, 'month ' + (m + 1) + ' errors: ' + r.errors.join(', '));
    const { v } = E.validate(staff, days, r.assign);
    assert.equal(hardBreaks(v), 0, 'month ' + (m + 1) + ' ' + JSON.stringify(v).slice(0, 300));
  });
});

test('whole year built month by month passes every rule, including 24h rest across month ends', () => {
  const { v } = E.validate(staff, days, YEAR.history);
  assert.equal(v.slots, days.reduce((t, d) => t + d.shifts.length * 3, 0));
  assert.equal(hardBreaks(v), 0, JSON.stringify(v).slice(0, 400));
});

test('every shift: 3 staff, at least 1 Fitter and 1 Maintenance, 3 different teams', () => {
  Object.entries(YEAR.history).forEach(([k, ids]) => {
    assert.equal(ids.length, 3, k);
    const roles = ids.map(id => byId[id].role);
    assert.ok(roles.includes('F') && roles.includes('M'), k + ' mix');
    assert.equal(new Set(ids.map(id => byId[id].team)).size, 3, k + ' teams');
  });
});

test('fairness carries forward: year totals within 2 shifts, each month within 2', () => {
  const { stats } = E.validate(staff, days, YEAR.history);
  assert.ok(range(stats.map(s => s.total)) <= 2, 'year range ' + range(stats.map(s => s.total)));
  for (let m = 0; m < 12; m++) assert.ok(range(stats.map(s => s.month[m])) <= 2, 'month ' + (m + 1));
  assert.ok(range(stats.map(s => s.special)) <= 3, 'weekend/holiday range ' + range(stats.map(s => s.special)));
});

test('generating a month never changes earlier published months', () => {
  const jan = YEAR.perMonth[0].assign;
  const feb = E.generateMonth({ staff, year: 2027, month: 1, history: jan, seed: 5, tries: 3 });
  Object.keys(feb.assign).forEach(k => assert.ok(k.startsWith('2027-02'), k));
});

test('leave: a person on leave for all of February gets no shifts then, and is pro-rated (no catch-up)', () => {
  const who = staff[4].id;
  const leaves = [{ id: who, from: '2027-02-01', to: '2027-02-28' }];
  const jan = YEAR.perMonth[0].assign;
  const feb = E.generateMonth({ staff, year: 2027, month: 1, history: jan, leaves, seed: 9, tries: 6 });
  const { v } = E.validate(staff, days, feb.assign, leaves);
  assert.equal(hardBreaks(v), 0, JSON.stringify(v).slice(0, 300));
  assert.ok(!Object.values(feb.assign).some(ids => ids.includes(who)), 'no February shifts');
  // March after leave: no catch-up pile-on, they get a normal month (within 1 of the median)
  const hist = Object.assign({}, jan, feb.assign);
  const mar = E.generateMonth({ staff, year: 2027, month: 2, history: hist, leaves, seed: 11, tries: 6 });
  const counts = staff.map(s => Object.values(mar.assign).filter(ids => ids.includes(s.id)).length).sort((a, b) => a - b);
  const mine = Object.values(mar.assign).filter(ids => ids.includes(who)).length;
  assert.ok(Math.abs(mine - counts[17]) <= 1, 'March shifts ' + mine + ' vs median ' + counts[17]);
});

test('leave rule setting: catch-up gives extra shifts after leave, pro-rate does not', () => {
  const who = staff[4].id;
  const leaves = [{ id: who, from: '2027-02-01', to: '2027-02-28' }];
  const jan = YEAR.perMonth[0].assign;
  const run = mode => {
    const settings = { leaveMode: mode };
    const feb = E.generateMonth({ staff, year: 2027, month: 1, history: jan, leaves, settings, seed: 9, tries: 6 });
    const mar = E.generateMonth({ staff, year: 2027, month: 2, history: Object.assign({}, jan, feb.assign), leaves, settings, seed: 11, tries: 6 });
    const { v } = E.validate(staff, days, mar.assign, leaves, settings);
    assert.equal(hardBreaks(v), 0);
    return Object.values(mar.assign).filter(ids => ids.includes(who)).length;
  };
  const pro = run('prorate'), catchup = run('catchup');
  assert.ok(catchup > pro, `catch-up March ${catchup} should be more than pro-rate March ${pro}`);
});

test('suggestReplacements: every suggestion keeps the roster legal', () => {
  const jan = YEAR.perMonth[0].assign;
  const key = '2027-01-16|D', outId = jan[key][0];
  const list = E.suggestReplacements({ staff, days, assign: jan, key, outId });
  assert.ok(list.length > 0, 'has suggestions');
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].year <= list[i].year, 'sorted by fewest shifts');
  list.forEach(c => {
    const a = Object.assign({}, jan, { [key]: jan[key].map(id => id === outId ? c.id : id) });
    const { v } = E.validate(staff, days, a);
    assert.equal(hardBreaks(v), 0, c.short + ' ' + JSON.stringify(v).slice(0, 200));
  });
  // someone on leave that day is never suggested
  const blocked = list[0].id;
  const again = E.suggestReplacements({ staff, days, assign: jan, key, outId, leaves: [{ id: blocked, from: '2027-01-16', to: '2027-01-16' }] });
  assert.ok(!again.some(c => c.id === blocked));
});

test('settings: Admin-edited hours and rest are enforced', () => {
  const t = E.shiftTable({ dayStart: '07:00', dayEnd: '19:00', nightStart: '19:00', nightEnd: '07:00', minRestH: 36 });
  assert.equal(t.D.time, '07:00 – 19:00');
  assert.equal(t.N.end, 31 * 60);
  assert.equal(t.minRest, 36 * 60);
  const settings = { minRestH: 36 };
  const jan = E.generateMonth({ staff, year: 2027, month: 0, settings, seed: 3, tries: 4 });
  const { v } = E.validate(staff, days, jan.assign, [], settings);
  assert.equal(hardBreaks(v), 0, JSON.stringify(v).slice(0, 300));
  assert.throws(() => E.shiftTable({ dayStart: '25:00' }));
  assert.throws(() => E.shiftTable({ dayStart: '17:00', dayEnd: '08:00' }));
});

test('in-lieu: Mon-Thu night -> next day, Fri -> Tue/Wed, Sat -> Wed/Tue, Sun -> Mon', () => {
  assert.deepEqual(E.lieuOptions('2027-01-04'), ['2027-01-05']);              // Monday
  assert.deepEqual(E.lieuOptions('2027-01-08'), ['2027-01-12', '2027-01-13']); // Friday
  assert.deepEqual(E.lieuOptions('2027-01-09'), ['2027-01-13', '2027-01-12']); // Saturday (Wednesday first)
  assert.deepEqual(E.lieuOptions('2027-01-10'), ['2027-01-11']);              // Sunday
  assert.deepEqual(E.lieuOptions('2027-01-05'), ['2027-01-06']);              // Tuesday -> Wednesday
  assert.deepEqual(E.lieuOptions('2027-01-06'), ['2027-01-07']);              // Wednesday -> Thursday
  assert.deepEqual(E.lieuOptions('2027-01-07'), ['2027-01-08']);              // Thursday -> Friday
});

test('in-lieu: the whole year never rosters anyone on their only free in-lieu day', () => {
  const { v } = E.validate(staff, days, YEAR.history);
  assert.equal(v.lieu.length, 0, v.lieu.slice(0, 5).join(', '));
  // and validate catches a clash: Sunday day shift + Monday night for the same person
  const a = { '2027-01-10|D': ['X'], '2027-01-11|N': ['X'] };
  const one = [{ id: 'X', short: 'X', role: 'F', team: 'Fitter 1' }];
  assert.ok(E.validate(one, days, a).v.lieu.includes('X 2027-01-10'));
});

test('validate catches broken rosters', () => {
  const jan = Object.assign({}, YEAR.perMonth[0].assign);
  const key = '2027-01-14|N';
  const fitters = staff.filter(s => s.role === 'F');
  jan[key] = [fitters[0].id, fitters[1].id];
  const { v } = E.validate(staff, days, jan);
  assert.ok(v.underfilled.includes(key) && v.mix.includes(key));
  const missing = Object.assign({}, YEAR.perMonth[0].assign); delete missing['2027-01-20|N'];
  assert.ok(E.validate(staff, days, missing).v.underfilled.includes('2027-01-20|N'));
});

test('personMonth matches the roster for every person in January', () => {
  const jan = YEAR.perMonth[0].assign;
  staff.forEach(s => {
    const p = E.personMonth(days, jan, s.id, 2027, 0, '2027-01-14');
    const mine = Object.keys(jan).filter(k => jan[k].includes(s.id));
    assert.equal(p.total, mine.length);
    assert.equal(p.night + p.day, p.total);
    assert.equal(p.night, mine.filter(k => k.endsWith('|N')).length);
    if (p.next) assert.ok(p.next.date >= '2027-01-14');
  });
});
