// Generate + validate the 2027 roster. Usage: node build.js [seeds]
const fs = require('fs');
const E = require('./engine.js');
const staff = E.prepStaff(JSON.parse(fs.readFileSync(__dirname + '/staff.json', 'utf8')));
const range = a => Math.max(...a) - Math.min(...a);

function evaluate(seed) {
  const r = E.generate({ staff, year: 2027, seed });
  const { v, stats } = E.validate(staff, r.days, r.assign);
  return { seed, r, v, stats, cost: E.cost(staff, r, []) };
}

const N = +(process.argv[2] || 40);
let best = null;
for (let seed = 1; seed <= N; seed++) { const e = evaluate(seed); if (!best || e.cost < best.cost) best = e; }

const { r, v, stats } = best;
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const out = [];
out.push(`Best seed ${best.seed} of ${N}`);
out.push(`Days: ${r.days.length} | weekend/holiday days: ${r.days.filter(d => d.special).length} | weekday days: ${r.days.filter(d => !d.special).length} | total slots: ${v.slots}`);
out.push('');
out.push('HARD RULES (0 = pass)');
out.push(`  unfilled shifts ............ ${v.underfilled.length + r.errors.length}`);
out.push(`  missing Fitter or Maint .... ${v.mix.length}`);
out.push(`  same team twice on a shift . ${v.team.length}`);
out.push(`  two shifts same date ....... ${v.doubleDay.length}`);
out.push(`  rest < 24h ................. ${v.rest.length}`);
out.push('');
out.push('FAIRNESS (min–max across 35 staff)');
M.forEach((m, i) => {
  const a = stats.map(s => s.month[i]);
  const slots = r.days.filter(d => d.month === i).reduce((t, d) => t + d.shifts.length * 3, 0);
  out.push(`  ${m}: ${slots} slots → ${Math.min(...a)}–${Math.max(...a)} shifts each`);
});
const t = stats.map(s => s.total), sp = stats.map(s => s.special), dy = stats.map(s => s.day);
out.push(`  Year total ............... ${Math.min(...t)}–${Math.max(...t)}`);
out.push(`  Weekend/holiday shifts ... ${Math.min(...sp)}–${Math.max(...sp)}`);
out.push(`  Day shifts ............... ${Math.min(...dy)}–${Math.max(...dy)}`);
console.log(out.join('\n'));

fs.writeFileSync(__dirname + '/roster2027.json', JSON.stringify({ seed: best.seed, generated: new Date().toISOString(), assign: r.assign }));
fs.writeFileSync(__dirname + '/stats.csv', ['No,Staff ID,Name,Team,' + M.join(',') + ',Total,Wknd/Hol,Day,Night']
  .concat(stats.map((s, i) => [i + 1, s.id, s.short, s.team, ...s.month, s.total, s.special, s.day, s.night].join(','))).join('\n'));
