// Browser tests for the staff pages (preview mode). Usage: node test-site.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const E = require('./engine.js');

const OUT = '/tmp/shift2027-preview/index.html';
require('child_process').execFileSync('node', [path.join(__dirname, 'build-site.js')], { env: Object.assign({}, process.env, { API_CONFIG: '/nonexistent', OUT }) });
const URL0 = 'file://' + OUT;
const staff = E.prepStaff(JSON.parse(fs.readFileSync(path.join(__dirname, 'staff.json'), 'utf8')));
const BY = Object.fromEntries(staff.map(s => [s.id, s]));
const days = E.buildCalendar(2027, E.HOLIDAYS_2027);
const roster = JSON.parse(fs.readFileSync(path.join(__dirname, 'roster2027.json'), 'utf8')).assign;
const jan = Object.fromEntries(Object.entries(roster).filter(([k]) => k.startsWith('2027-01')));
const ZAIM = staff.find(s => s.short === "Za'imuddin").id;

const results = [];
const check = (name, ok, info) => { results.push({ name, ok: !!ok }); console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (info ? '  — ' + info : '')); };
const breaks = v => v.underfilled.length + v.mix.length + v.team.length + v.rest.length + v.doubleDay.length + v.leave.length + (v.lieu || []).length;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();   // one context, so this device's saved requests carry across pages
  const errors = [];
  const page = async (hash, today = '2027-01-14T21:10', vp = { width: 1440, height: 900 }) => {
    const p = await ctx.newPage(); await p.setViewportSize(vp);
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await p.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return {}; }; });
    await p.goto(URL0 + '?today=' + today + hash);
    await p.waitForSelector('#view > *');
    return p;
  };

  // ---- Roster
  let p = await page('#/roster');
  check('Roster: 31 day cells for January', (await p.locator('.cal .cell:not(.blank)').count()) === 31);
  check('Roster: 129 names (43 shifts × 3)', (await p.locator('.cal .nm').count()) === 129);
  const duty = await p.locator('.duty .crew-n').allTextContents();
  check('On duty now = Thu 14 Jan night crew', JSON.stringify(duty) === JSON.stringify(jan['2027-01-14|N'].map(id => BY[id].short)), duty.join(', '));
  check('Conflicts tile shows 0', (await p.locator('.kpis > div').nth(3).locator('.kpi-v').textContent()) === '0');
  // popover
  const first = p.locator('.cal .nm', { hasText: 'Firas Hanafi' }).first();
  await first.click();
  const want = E.personMonth(days, jan, staff.find(s => s.short === 'Firas Hanafi').id, 2027, 0, '2027-01-14');
  const st = await p.locator('.sumpop .sp-st b').allTextContents();
  check('Name box opens with correct month numbers', JSON.stringify(st) === JSON.stringify([want.total, want.night, want.day, want.weekend + want.holiday].map(String)), st.join('/'));
  check('Name box has a 31-day strip', (await p.locator('.sumpop .sp-strip i').count()) === 31);
  await p.keyboard.press('Escape');
  check('Name box closes with Esc', (await p.locator('.sumpop').count()) === 0);
  // find me
  await p.fill('#who', "Za'imuddin"); await p.press('#who', 'Enter');
  const mine = Object.keys(jan).filter(k => jan[k].includes(ZAIM)).length;
  check('Find me highlights all of my shifts', (await p.locator('.cal .nm.hl').count()) === mine, mine + ' shifts');
  // month nav: Jan + Feb published in preview
  await p.click('#m-next');
  check('Next month (February, published) opens', (await p.locator('.mnav span').textContent()).includes('FEBRUARY'));
  check('No month after February (not published)', await p.locator('#m-next').isDisabled());
  await p.close();

  // ---- Visibility rule
  p = await page('#/roster', '2027-03-05T10:00');
  check('March not published yet: staff see a notice, not a roster', (await p.locator('#view').textContent()).includes("isn't published yet"));
  await p.close();
  p = await page('#/roster', '2027-02-10T10:00');
  check('In February, staff see February only (March unpublished)', (await p.locator('.mnav span').textContent()).includes('FEBRUARY') && await p.locator('#m-next').isDisabled() && await p.locator('#m-prev').isDisabled());
  await p.close();

  // ---- My month
  p = await page('#/me/' + ZAIM);
  const tot = await p.locator('.stat').first().locator('.stat-v').textContent();
  check('My month: total matches the roster', +tot === mine, tot);
  check('My month: next shift is shown', (await p.locator('#view').textContent()).includes('NEXT SHIFT'));
  check('My month: only upcoming shifts offer Swap', (await p.locator('a:has-text("Swap / change")').count()) === Object.keys(jan).filter(k => jan[k].includes(ZAIM) && k > '2027-01-14|N').length);
  await p.close();

  // ---- Requests: swap
  p = await page('#/requests');
  await p.selectOption('#f-who', ZAIM);
  const myUp = Object.keys(jan).filter(k => jan[k].includes(ZAIM) && k > '2027-01-15').sort();
  await p.selectOption('#f-a', myUp[0]);
  const opts = await p.locator('#f-w option').evaluateAll(os => os.map(o => o.value).filter(Boolean));
  let legal = opts.length > 0;
  const feb = Object.fromEntries(Object.entries(roster).filter(([k]) => k.startsWith('2027-02')));
  const both = Object.assign({}, jan, feb);
  opts.forEach(v => {
    const [b, x] = v.split('@'), a = JSON.parse(JSON.stringify(both));
    a[myUp[0]] = a[myUp[0]].map(id => id === ZAIM ? b : id); a[x] = a[x].map(id => id === b ? ZAIM : id);
    if (breaks(E.validate(staff, days, a).v)) legal = false;
  });
  check('Swap options all keep every rule', legal, opts.length + ' options');
  await p.selectOption('#f-w', opts[0]);
  check('Rule check shows OK', (await p.locator('.chk.ok').count()) === 1);
  await p.fill('#f-r', 'Family event');
  const prev = await p.locator('#wa-prev').textContent();
  check('WhatsApp preview has no "Rule check" line and includes the reason', !/rule check/i.test(prev) && prev.includes('Reason: Family event'));
  await p.click('button[type=submit]');
  const q = await p.locator('#cq').textContent();
  check('Submit asks "Are you sure you want to SWAP?" before anything is sent', /Are you sure you want to SWAP\?/.test(q) && (await p.evaluate(() => window.__opened.length)) === 0 && (await p.locator('.cbox').textContent()).includes('YOU GIVE'));
  await p.click('#c-no');
  check('NO closes the box and sends nothing', (await p.locator('.cdim').count()) === 0 && (await p.evaluate(() => window.__opened.length)) === 0 && (await p.locator('.cols .rq').count()) === 0);
  await p.click('button[type=submit]');
  await p.click('#c-yes');
  await p.waitForSelector('.cols .rq');
  const opened = await p.evaluate(() => window.__opened);
  check('Submit opens WhatsApp to +673 811 6262 with the request', opened.length === 1 && opened[0].startsWith('https://wa.me/6738116262?text=') && decodeURIComponent(opened[0]).includes('Type: Swap'), opened[0] && opened[0].slice(0, 60));
  check('Request appears on the board as Pending', (await p.locator('.col-h', { hasText: 'PENDING' }).textContent()).trim().endsWith('1'));
  check('Reason is not shown on the public board', !(await p.locator('.cols').textContent()).includes('Family event'));
  await p.close();
  p = await page('#/roster');
  const reqShifts = [myUp[0], opts[0].split('@')[1]].filter(k => k.startsWith('2027-01')).length;
  check('Pending request is marked on the roster after reload', (await p.locator('.cal .tag.pend').count()) === reqShifts, reqShifts + ' January shift(s)');
  await p.close();

  // ---- Requests: take over + leave
  p = await page('#/requests');
  await p.selectOption('#f-who', ZAIM);
  await p.check('input[value=cover]', { force: true });
  const tko = await p.locator('#f-w option').evaluateAll(os => os.map(o => o.value).filter(Boolean));
  check('Take-over offers legal shifts', tko.length > 0, tko.length + ' options');
  await p.check('input[value=leave]', { force: true });
  await p.fill('#f-from', '2027-01-20'); await p.dispatchEvent('#f-from', 'change');
  await p.fill('#f-to', '2027-01-18'); await p.dispatchEvent('#f-to', 'change');
  check('Leave: last day before first day is refused', (await p.locator('.chk.bad').count()) === 1 && await p.locator('button[type=submit]').isDisabled());
  await p.fill('#f-to', '2027-01-25'); await p.dispatchEvent('#f-to', 'change');
  check('Leave: valid dates pass', (await p.locator('.chk.ok').count()) === 1 && !(await p.locator('button[type=submit]').isDisabled()));
  await p.click('button[type=submit]');
  check('Leave: confirm box asks about LEAVE and shows first and last day', /LEAVE\?/.test(await p.locator('#cq').textContent()) && (await p.locator('.cbox').textContent()).includes('LAST DAY'));
  await p.keyboard.press('Escape');
  check('Leave: Escape closes the box without sending', (await p.locator('.cdim').count()) === 0 && (await p.evaluate(() => window.__opened.length)) === 0);
  await p.close();
  p = await page('#/requests', '2027-01-14T21:10', { width: 390, height: 844 });
  const fy = (await p.locator('.reqform').boundingBox()).y, by = (await p.locator('.cols').boundingBox()).y;
  check('Phone: New Request form is above the board and starts on the first screen', fy < by && fy < 844, Math.round(fy) + 'px');
  await p.close();

  // ---- Summary
  p = await page('#/summary');
  await p.waitForTimeout(900);   // let the numbers finish counting up
  const totals = await p.locator('.srow .sbar b').allTextContents();
  check('Summary: per-person totals add up to 129', totals.reduce((a, b) => a + +b, 0) === 129 && totals.length === 35);
  check('Summary: no "Fairness" wording', !/fairness/i.test(await p.evaluate(() => document.body.innerText)));
  await p.selectOption('#sum-m', 'year'); await p.waitForTimeout(900);
  const ytot = await p.locator('.srow .sbar b').allTextContents();
  check('Summary: 2027 so far adds January + February', ytot.reduce((a, b) => a + +b, 0) === Object.keys(both).length * 3);
  await p.close();

  // ---- In-lieu / off tab
  p = await page('#/inlieu');
  check('In-lieu tab: one row per January day with off-day chips', (await p.locator('.lrow').count()) === 31 && (await p.locator('.lchip.lieu').count()) > 0);
  await p.close();

  // ---- Contact
  p = await page('#/contact');
  const hrefs = await p.locator('a[href^="https://wa.me/"]').evaluateAll(as => as.map(a => a.href));
  check('Contact: every WhatsApp link goes to 6738116262', hrefs.length >= 5 && hrefs.every(h => h.startsWith('https://wa.me/6738116262')), hrefs.length + ' links');
  check('Contact: Admin photo and number shown', (await p.locator('img[alt^="Angguk Lee"]').count()) === 1 && (await p.locator('#view').textContent()).includes('+673 811 6262'));
  await p.close();

  // ---- Live clock
  p = await browser.newPage(); p.on('pageerror', e => errors.push(e.message));
  await p.goto(URL0 + '#/roster'); await p.waitForTimeout(1200);
  const c1 = await p.textContent('#clock'); await p.waitForTimeout(1100); const c2 = await p.textContent('#clock');
  check('Header clock ticks every second', c1 !== c2 && /\d\d:\d\d:\d\d$/.test(c2), c1 + ' → ' + c2);
  await p.close();

  // ---- Mobile
  let wide = [];
  for (const h of ['#/roster', '#/me/' + ZAIM, '#/requests', '#/summary', '#/inlieu', '#/contact']) {
    p = await page(h, '2027-01-14T21:10', { width: 390, height: 844 });
    const w = await p.evaluate(() => document.documentElement.scrollWidth);
    if (w > 390) wide.push(h + ':' + w);
    await p.close();
  }
  check('Mobile (390px): no sideways scroll on any page', wide.length === 0, wide.join(' '));

  // ---- Admin (preview PIN; the real PIN lives only in the database)
  const A = '#/admin';
  const tap2 = async (pg, sel) => { await pg.click(sel); await pg.click(sel); await pg.waitForTimeout(250); };
  p = await page(A);
  await p.fill('#pin', '111111'); await p.click('#pinf button'); await p.waitForTimeout(200);
  check('Admin: wrong PIN is refused', (await p.textContent('#pin-err')).includes('Wrong PIN') && (await p.locator('.mtiles').count()) === 0);
  await p.fill('#pin', '202727'); await p.click('#pinf button'); await p.waitForSelector('.mtiles');
  const tl = await p.locator('.mtile').allTextContents();
  check('Admin: Jan + Feb published, March not built (opens on March)', tl[0].includes('PUBLISHED') && tl[1].includes('PUBLISHED') && tl[2].includes('NOT BUILT') && (await p.locator('#view h2').first().textContent()).includes('MARCH'));
  await p.click('button[data-act="gen"]'); await p.waitForSelector('.aslot');
  check('Admin: auto-generate builds March with nothing to fix', (await p.locator('.issue').count()) === 0 && (await p.locator('.tag', { hasText: 'NEW DRAFT' }).count()) === 1);
  await p.click('button[data-act="publish"]');
  check('Admin: publish asks for a second tap', (await p.locator('button[data-act="publish"]').textContent()).includes('Tap again') && (await p.locator('.mtile').nth(2).textContent()).includes('NOT BUILT'));
  await p.click('button[data-act="publish"]'); await p.waitForTimeout(300);
  check('Admin: second tap publishes March', (await p.locator('.mtile').nth(2).textContent()).includes('PUBLISHED'));
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('button[data-act="xlsx"]')]);
  await dl.saveAs('/tmp/shift-export.xlsx');
  const xl = require('child_process').execFileSync('python3', ['-I', '-c', `
import openpyxl, json; wb = openpyxl.load_workbook('/tmp/shift-export.xlsx'); out = {'sheets': wb.sheetnames}
for n in wb.sheetnames[1:]:
    ws = wb[n]; out[n] = sum(1 for r in ws.iter_rows(min_row=2, min_col=3, max_col=4, values_only=True) if r[0])
ws = wb['Jan 2027']; out['first'] = [ws['A2'].value, ws['B2'].value, ws['C2'].value, ws['D2'].value]; out['merged'] = len(ws.merged_cells.ranges)
out['names'] = wb['Name list'].max_row - 1; print(json.dumps(out))`]).toString();
  const X = JSON.parse(xl), jan1 = jan['2027-01-01|D'][0];
  check('Admin: Excel downloads one file with Name list + Jan, Feb, Mar', JSON.stringify(X.sheets) === JSON.stringify(['Name list', 'Jan 2027', 'Feb 2027', 'Mar 2027']) && X.names === 35, X.sheets.join(', '));
  check('Admin: Excel has every rostered person with ID and full name, date and shift merged', X['Jan 2027'] === 129 && X.first[0] === "01.01.2027\nFriday\nPH · New Year's Day" && X.first[1] === 'Day' && X.first[2] === jan1 && X.first[3] === staff.find(x => x.id === jan1).name && X.merged === 86, JSON.stringify(X.first).slice(0, 120));
  // replacement suggestions
  await p.locator('.aslot .nm[data-id]').nth(5).click();
  const nSug = await p.locator('#selp [data-rep]').count();
  await p.locator('#selp [data-rep]').first().click();
  check('Admin: tapping a name offers legal replacements and marks unsaved', nSug > 0 && (await p.locator('.tag.pend', { hasText: 'UNSAVED' }).count()) === 1 && (await p.locator('.issue').count()) === 0, nSug + ' suggestions');
  await tap2(p, 'button[data-act="publish"]');
  check('Admin: publish changes clears unsaved', (await p.locator('.tag.pend', { hasText: 'UNSAVED' }).count()) === 0);
  // approve the swap sent earlier
  await p.click('a[href="#/admin/requests"]'); await p.waitForTimeout(200);
  const okBtn = p.locator('button[data-act^="ok:"]').first();
  check('Admin: the earlier swap is waiting, with a rule check', (await okBtn.count()) === 1 && (await p.locator('.chk.ok').count()) === 1);
  const okSel = 'button[data-act="' + await okBtn.getAttribute('data-act') + '"]';
  await tap2(p, okSel);
  check('Admin: approve moves it to Recently decided', (await p.locator('button[data-act^="ok:"]').count()) === 0 && (await p.locator('#view').innerText()).includes('APPROVED'));
  // leave on a rostered February day
  const fk = Object.keys(feb).sort().find(k => k > '2027-02-10'), fid = feb[fk][0], fdate = fk.slice(0, 10);
  await p.click('a[href="#/admin/leave"]'); await p.waitForTimeout(200);
  await p.selectOption('#lv-who', fid); await p.fill('#lv-from', fdate); await p.fill('#lv-to', fdate);
  await p.click('#lvf button[type=submit]'); await p.waitForTimeout(300);
  const hitBtn = p.locator('button[data-goto]').first();
  check('Admin: leave on a rostered day lists the shift to replace', (await hitBtn.count()) >= 1 && (await p.locator('#view').innerText()).includes('APPROVED LEAVE · 1'));
  await hitBtn.click(); await p.waitForSelector('#selp');
  check('Admin: "Suggest replacement" jumps to February with suggestions', (await p.locator('#view h2').first().textContent()).includes('FEBRUARY') && (await p.locator('#selp [data-rep]').count()) > 0);
  await p.locator('#selp [data-rep]').first().click(); await tap2(p, 'button[data-act="publish"]');
  await p.click('a[href="#/admin/leave"]'); await p.waitForTimeout(200);
  check('Admin: after replacing, no shifts need a replacement', (await p.locator('button[data-goto]').count()) === 0);
  // add a holiday on a March weekday -> March needs a day shift
  await p.click('a[href="#/admin/holidays"]'); await p.waitForTimeout(200);
  const nh = await p.locator('input[data-f="date"]').count();
  await p.click('button[data-act="hadd"]');
  await p.locator('input[data-f="date"]').nth(nh).fill('2027-03-02');
  await p.locator('input[data-f="name"]').nth(nh).fill('Test holiday');
  await tap2(p, 'button[data-act="hsave"]');
  check('Admin: holiday saved', (await p.locator('input[data-f="date"]').count()) === nh + 1);
  await p.click('a[href="#/admin/rosters"]'); await p.waitForTimeout(200);
  await p.click('.mtile[data-month="2"]'); await p.waitForTimeout(200);
  check('Admin: March now shows the new day shift to fill, publish blocked', (await p.locator('.issue').count()) === 1 && await p.locator('button[data-act="publish"]').isDisabled());
  await p.click('.issue button[data-slot]'); await p.click('button[data-act="fill"]');
  await p.waitForFunction(() => !document.querySelector('.issue'), null, { timeout: 5000 }).catch(() => {});
  check('Admin: auto-fill fixes it', (await p.locator('.issue').count()) === 0, (await p.locator('.issue').allTextContents()).join(' / ').slice(0, 300));
  await tap2(p, 'button[data-act="publish"]');
  // settings
  await p.click('a[href="#/admin/settings"]'); await p.waitForTimeout(200);
  await p.check('input[name=lm][value=catchup]'); await p.click('#sf button[type=submit]'); await p.waitForTimeout(300);
  await p.click('a[href="#/admin/leave"]'); await p.waitForTimeout(150);
  check('Admin: leave rule setting saves (Catch up)', (await p.locator('#view').innerText()).includes('Catch up after return'));
  await p.click('a[href="#/admin/settings"]'); await p.waitForTimeout(150);
  await p.fill('#s-dayStart', '18:00'); await p.click('#sf button[type=submit]'); await p.waitForTimeout(200);
  check('Admin: impossible hours are refused', (await p.locator('#toast.bad').count()) === 1);
  await p.check('input[name=lm][value=prorate]'); await p.fill('#s-dayStart', '08:00'); await p.click('#sf button[type=submit]'); await p.waitForTimeout(300);
  // PIN change
  await p.fill('#p1', '654321'); await p.fill('#p2', '654320'); await p.click('#pf button'); await p.waitForTimeout(150);
  const mism = (await p.textContent('#toast')).includes("don't match");
  await p.fill('#p1', '654321'); await p.fill('#p2', '654321'); await p.click('#pf button'); await p.waitForTimeout(300);
  await p.click('a[href="#/admin/log"]'); await p.waitForTimeout(150);
  const logN = await p.locator('#view .list-r').count();
  check('Admin: change log records the work', logN >= 6, logN + ' entries');
  await p.click('a[href="#/admin/inlieu"]'); await p.waitForTimeout(200);
  check('Admin: In-lieu lists duty days with an allowed day picked', (await p.locator('select[data-lieu]').count()) > 0);
  const lsel = p.locator('select[data-lieu]').filter({ has: p.locator('option:nth-child(2)') }).first();
  const lkey = await lsel.getAttribute('data-lieu'), lalt = await lsel.locator('option').nth(1).getAttribute('value');
  await lsel.selectOption(lalt); await p.waitForTimeout(300);
  check('Admin: changing an in-lieu day is saved', (await p.locator('select[data-lieu="' + lkey + '"]').inputValue()) === lalt);
  await p.click('button[data-act="lock"]'); await p.waitForTimeout(150);
  const locked = (await p.locator('#pin').count()) === 1;
  await p.fill('#pin', '202727'); await p.click('#pinf button'); await p.waitForTimeout(200);
  const oldRef = (await p.locator('.mtiles').count()) === 0;
  await p.fill('#pin', '654321'); await p.click('#pinf button'); await p.waitForTimeout(300);
  check('Admin: PIN change works (mismatch refused, lock, old PIN refused, new PIN works)', mism && locked && oldRef && (await p.locator('.adm-bar').count()) === 1);
  await p.close();
  // staff side sees the admin's work
  p = await page('#/roster', '2027-03-05T10:00');
  const marN = days.filter(d => d.date.startsWith('2027-03')).reduce((t, d) => t + d.shifts.length, 0) + 1;
  check('Staff: March is visible once published, with the new holiday day shift', (await p.locator('.cal .nm').count()) === marN * 3, marN + ' shifts expected, names found ' + (await p.locator('.cal .nm').count()));
  await p.close();
  p = await page('#/roster');
  check('Staff: approved swap no longer shows as pending', (await p.locator('.cal .tag.pend').count()) === 0);
  await p.close();
  p = await page(A, '2027-01-14T21:10', { width: 390, height: 844 });
  await p.fill('#pin', '654321'); await p.click('#pinf button'); await p.waitForSelector('.mtiles');
  check('Admin on mobile (390px): no sideways scroll', (await p.evaluate(() => document.documentElement.scrollWidth)) <= 390, '' + await p.evaluate(() => document.documentElement.scrollWidth));
  await p.close();

  check('No JavaScript errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
