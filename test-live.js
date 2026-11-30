// Live-mode test: the page's Supabase REST calls go to a real local Postgres running supabase.sql, through a small
// PostgREST stand-in that runs every query as the "anon" role (same table, column and function rights as production).
// Two browser contexts = a staff phone and the Admin's laptop.
// Usage: node test-live.js   (expects Postgres on /tmp/pg:55432 with an "extensions" schema holding pgcrypto,
// and roles anon + authenticated; the test loads supabase.sql itself)
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');

const MOCK = 'https://mock-project.supabase.co', KEY = 'sb_publishable_test';
const TEST_PIN = '864209';   // test database only
fs.writeFileSync('/tmp/live-config.json', JSON.stringify({ url: MOCK, key: KEY }));
execFileSync('node', [path.join(__dirname, 'build-site.js')], { env: Object.assign({}, process.env, { API_CONFIG: '/tmp/live-config.json', OUT: '/tmp/live-test/index.html' }) });
const URL0 = 'file:///tmp/live-test/index.html';

const PSQL = ['-h', '/tmp/pg', '-p', '55432', '-U', 'postgres', '-qtA', '-v', 'ON_ERROR_STOP=1'];
const psql = (input, vars = {}, role) => execFileSync('psql', PSQL.concat(...Object.entries(vars).map(([k, v]) => ['-v', k + '=' + v])),
  { input: (role ? 'set role ' + role + ';\n' : '') + input + '\n', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const db = q => psql(q);

// ---- database: (re)load supabase.sql twice (must be idempotent), then reset to a known state
psql(fs.readFileSync(path.join(__dirname, 'supabase.sql'), 'utf8'));
psql(fs.readFileSync(path.join(__dirname, 'supabase.sql'), 'utf8'));
const roster = JSON.parse(fs.readFileSync(path.join(__dirname, 'roster2027.json'), 'utf8')).assign;
const monthOf = m => JSON.stringify(Object.fromEntries(Object.entries(roster).filter(([k]) => k.startsWith(m))));
psql(`delete from requests; delete from months; delete from change_log; delete from admin_attempts;
  update app_state set regen = null, leaves = '[]', settings = null, holidays = null;
  update admin_secret set pin_hash = extensions.crypt(:'pin', extensions.gen_salt('bf'));
  insert into months (key, status, assign, published) values ('2027-01', 'published', :'jan'::jsonb, now()), ('2027-02', 'draft', :'feb'::jsonb, null);`,
  { pin: TEST_PIN, jan: monthOf('2027-01'), feb: monthOf('2027-02') });

// ---- PostgREST stand-in (only what the site uses)
const ident = s => { if (!/^[a-z_]+$/.test(s)) throw new Error('bad identifier ' + s); return s; };
const fnArgs = {};
const argsOf = fn => fnArgs[fn] || (fnArgs[fn] = JSON.parse(db(`select json_agg(json_build_object('n', n, 't', format_type(t, null)) order by o) from pg_proc p,
  unnest(p.proargnames, p.proargtypes::oid[]) with ordinality as a(n, t, o) where p.oid = 'public.${ident(fn)}'::regproc`)));
let offline = false, calls = 0, missingKey = 0;
const seen = [];
async function handler(route) {
  const req = route.request(); calls++;
  if (offline) return route.abort();
  if (req.headers()['apikey'] !== KEY) missingKey++;
  const u = new URL(req.url()), p = u.pathname.replace('/rest/v1/', ''), body = req.postData() || '{}';
  seen.push(req.method() + ' ' + p + u.search);
  try {
    let res;
    if (p.startsWith('rpc/')) {
      const fn = ident(p.slice(4)), j = JSON.parse(body);
      const args = argsOf(fn).filter(a => a.n in j).map(a => `${ident(a.n)} => ` + (a.t === 'jsonb' ? `nullif(:'body'::jsonb -> '${a.n}', 'null'::jsonb)` : `(:'body'::jsonb ->> '${a.n}')::${a.t}`));
      res = psql(`select to_jsonb(public.${fn}(${args.join(', ')}));`, { body }, 'anon');
    } else if (req.method() === 'GET') {
      const t = ident(p), sel = (u.searchParams.get('select') || '*').split(',').map(c => c === '*' ? '*' : ident(c)).join(', ');
      const where = [], vars = {}; let order = '';
      [...u.searchParams].forEach(([k, v], i) => {
        if (k === 'select') return;
        if (k === 'order') { const [c, d] = v.split('.'); order = ` order by ${ident(c)} ${d === 'desc' ? 'desc' : 'asc'}`; return; }
        const m = /^eq\.(.*)$/.exec(v); if (!m) throw new Error('unsupported filter ' + v);
        where.push(`${ident(k)}::text = :'v${i}'`); vars['v' + i] = m[1];
      });
      res = psql(`select coalesce(json_agg(x), '[]') from (select ${sel} from public.${t}${where.length ? ' where ' + where.join(' and ') : ''}${order}) x;`, vars, 'anon');
    } else if (req.method() === 'POST') {
      const t = ident(p), cols = Object.keys(JSON.parse(body)).map(ident).join(', ');
      psql(`insert into public.${t} (${cols}) select ${cols} from json_populate_record(null::public.${t}, :'body'::json);`, { body }, 'anon');
      res = '';
    } else return route.fulfill({ status: 405, body: 'method' });
    return route.fulfill({ status: res === '' ? 201 : 200, contentType: 'application/json', body: res });
  } catch (e) {
    const msg = String(e.stderr || e.message);
    return route.fulfill({ status: /permission denied|row-level security/.test(msg) ? 401 : 400, contentType: 'application/json', body: JSON.stringify({ message: msg.slice(0, 300) }) });
  }
}

const results = [];
const check = (name, ok, info) => { results.push(!!ok); console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (info ? '  — ' + info : '')); };
const asAnon = q => { try { psql(q, {}, 'anon'); return 'allowed'; } catch (e) { return 'denied'; } };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const device = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.route(MOCK + '/**', handler);
    await ctx.addInitScript(() => { window.open = () => ({}); });
    return ctx;
  };
  const open = async (ctx, hash, today = '2027-01-14T21:10') => {
    const pg = await ctx.newPage();
    pg.on('pageerror', e => errors.push(e.message));
    pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await pg.goto(URL0 + '?today=' + today + hash); await pg.waitForSelector('#view > *'); await pg.waitForTimeout(300);
    return pg;
  };
  const tap2 = async (pg, sel) => { await pg.click(sel); await pg.click(sel); await pg.waitForTimeout(600); };
  const phone = await device(), laptop = await device();

  // ---- database rules, checked directly as the public (anon) role
  check('Public key cannot read drafts, the change log, the PIN, or the old regen column',
    db("set role anon; select count(*) from months;") === '1' && asAnon('select * from change_log') === 'denied' && asAnon('select * from admin_secret') === 'denied' && asAnon('select regen from app_state') === 'denied');
  check('Public key cannot change months or approve requests directly',
    asAnon(`update months set status = 'published'`) === 'denied' && asAnon(`update requests set status = 'approved'`) === 'denied' && asAnon(`insert into requests (id, type, staff_a, status) values ('R-X', 'other', '60000287', 'approved')`) === 'denied');

  // ---- staff phone
  let s = await open(phone, '#/roster');
  check('Staff: January loads from the database (129 names)', (await s.locator('.cal .nm').count()) === 129);
  check('Staff: February draft stays hidden', await s.locator('#m-next').isDisabled());
  check('Staff: no "can\'t reach the server" banner', !(await s.locator('#banner').textContent()).includes("CAN'T REACH"));
  await s.close();

  s = await open(phone, '#/requests');
  const ZAIM = await s.evaluate(() => [...document.querySelectorAll('#f-who option')].find(o => o.textContent.includes("Za'imuddin")).value);
  await s.selectOption('#f-who', ZAIM);
  const mine = await s.locator('#f-a option').evaluateAll(os => os.map(o => o.value).filter(Boolean));
  await s.selectOption('#f-a', mine[0]);
  const withOpts = await s.locator('#f-w option').evaluateAll(os => os.map(o => o.value).filter(Boolean));
  await s.selectOption('#f-w', withOpts[0]); await s.fill('#f-r', 'Private reason');
  await s.click('button[type=submit]'); await s.waitForTimeout(800);
  check('Staff: swap request stored as pending, reason not stored', db("select type || ':' || status || ':' || coalesce(note, '-') from requests") === 'swap:pending:-', db("select type || ':' || status from requests"));
  await s.close();

  // ---- Admin laptop
  let a = await open(laptop, '#/admin');
  await a.fill('#pin', '000000'); await a.click('#pinf button'); await a.waitForTimeout(500);
  check('Admin: wrong PIN refused by the database', (await a.textContent('#pin-err')).length > 0 && (await a.locator('.mtiles').count()) === 0, await a.textContent('#pin-err'));
  await a.fill('#pin', TEST_PIN); await a.click('#pinf button'); await a.waitForSelector('.mtiles');
  const tiles = await a.locator('.mtile').allTextContents();
  check('Admin: sees January published and the February draft', tiles[0].includes('PUBLISHED') && tiles[1].includes('DRAFT'), tiles.slice(0, 2).join(' / '));
  await a.click('.mtile[data-month="1"]'); await a.waitForTimeout(200);
  check('Admin: February draft has nothing to fix', (await a.locator('.issue').count()) === 0);
  await tap2(a, 'button[data-act="publish"]');
  check('Admin: publishing February is saved in the database', db("select status from months where key = '2027-02'") === 'published');

  await a.click('a[href="#/admin/requests"]'); await a.waitForTimeout(200);
  const ok = await a.locator('button[data-act^="ok:"]').first().getAttribute('data-act');
  await tap2(a, `button[data-act="${ok}"]`);
  check('Admin: approval saved in the database', db('select status from requests') === 'approved');

  const fk = Object.keys(roster).filter(k => k.startsWith('2027-02') && k > '2027-02-10').sort()[0], fid = roster[fk][0];
  await a.click('a[href="#/admin/leave"]'); await a.waitForTimeout(200);
  await a.selectOption('#lv-who', fid); await a.fill('#lv-from', fk.slice(0, 10)); await a.fill('#lv-to', fk.slice(0, 10));
  await a.click('#lvf button[type=submit]'); await a.waitForTimeout(600);
  check('Admin: leave saved in the database and its shift listed for replacement', db("select jsonb_array_length(leaves) from app_state") === '1' && (await a.locator('button[data-goto]').count()) >= 1);
  await a.locator('button[data-goto]').first().click(); await a.waitForSelector('#selp');
  await a.locator('#selp [data-rep]').first().click(); await tap2(a, 'button[data-act="publish"]');
  const febNow = JSON.parse(db("select assign from months where key = '2027-02'"));
  check('Admin: replacement published (person on leave is off that shift)', !febNow[fk].includes(fid) && febNow[fk].length === 3);

  await a.click('a[href="#/admin/settings"]'); await a.waitForTimeout(200);
  await a.check('input[name=lm][value=catchup]'); await a.click('#sf button[type=submit]'); await a.waitForTimeout(600);
  check('Admin: leave rule setting saved in the database', db("select settings->>'leaveMode' from app_state") === 'catchup');
  await a.check('input[name=lm][value=prorate]'); await a.click('#sf button[type=submit]'); await a.waitForTimeout(600);

  await a.click('a[href="#/admin/log"]'); await a.waitForTimeout(200);
  const nLog = +db('select count(*) from change_log');
  check('Admin: change log written by the database and shown', nLog >= 5 && (await a.locator('#view .list-r').count()) === nLog, nLog + ' entries');

  await a.click('a[href="#/admin/settings"]'); await a.waitForTimeout(200);
  await a.fill('#p1', '13572468'); await a.fill('#p2', '13572468'); await a.click('#pf button'); await a.waitForTimeout(600);
  check('Admin: PIN change stored (hashed) in the database', db("select (pin_hash = extensions.crypt('13572468', pin_hash))::text from admin_secret") === 'true' && db('select pin_hash from admin_secret') !== '13572468');
  await a.click('a[href="#/admin/rosters"]'); await a.waitForTimeout(300);
  check('Admin: stays signed in after the PIN change', (await a.locator('.mtiles').count()) === 1);
  await a.close();

  // ---- staff phone sees the Admin's work
  s = await open(phone, '#/roster');
  check('Staff: approved swap shows, no pending marks', (await s.locator('.cal .tag.pend').count()) === 0);
  await s.click('#m-next'); await s.waitForTimeout(200);
  check('Staff: February visible after publishing', (await s.locator('.mnav span').textContent()).includes('FEBRUARY'));
  await s.close();

  // ---- lockout after 5 wrong PINs
  a = await open(laptop, '#/admin');
  for (let i = 0; i < 5; i++) { await a.fill('#pin', '99999' + i); await a.click('#pinf button'); await a.waitForTimeout(300); }
  await a.fill('#pin', '13572468'); await a.click('#pinf button'); await a.waitForTimeout(500);
  check('Admin: 5 wrong PINs lock Admin, even for the right PIN', (await a.locator('.mtiles').count()) === 0 && /lock/i.test(await a.textContent('#pin-err')), await a.textContent('#pin-err'));
  db('delete from admin_attempts');
  await a.close();

  // ---- offline phone
  offline = true;
  s = await open(phone, '#/roster');
  check('Offline: banner shown and the last loaded roster still displays', (await s.locator('#banner').textContent()).includes('SHOWING THE LAST ROSTER') && (await s.locator('.cal .nm').count()) === 129);
  await s.close();
  offline = false;

  check('Site asks only for app_state columns it may read', seen.some(x => x.includes('app_state?select=leaves,settings,holidays')) && !seen.some(x => x.includes('app_state?select=*')));
  check('Every call sent the public key', missingKey === 0, calls + ' calls');
  check('No JavaScript errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  // put the test PIN back for the next run
  db(`update admin_secret set pin_hash = extensions.crypt('${TEST_PIN}', extensions.gen_salt('bf'))`);
  await browser.close();
  const failed = results.filter(x => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
