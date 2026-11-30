# Shift 2027 — Hengyi Equipment Maintenance (Local Staff)

The website shows the monthly 2027 shift roster for all 35 local staff. Staff use it to see who is on duty, check their own month, and send a swap, take-over, leave or other request (it also opens WhatsApp to Admin). Admin builds and publishes each month, approves requests, records leave and edits holidays and shift hours.

- **Website:** `docs/index.html`, served by GitHub Pages. It's one self-contained file built from `site.src.html` by `build-site.js`.
- **Shared data:** a free Supabase database (`supabase.sql`): requests, published months, leave, settings, change log, Admin PIN.
- **Without a database** (`config.json` empty), the site runs in *preview mode*: everything is saved only in that browser, and the preview Admin PIN is shown on the sign-in screen.

## Roster rules (enforced by `engine.js`, checked again before every publish)
- **Mon–Fri:** Night only, 3 staff. **Weekends and public holidays:** Day + Night, 3 staff each.
- **Every shift:** at least 1 Fitter and 1 Maintenance, all three from different teams.
- **Hours and rest:** Day 08:00–17:30, Night 17:30–08:00, at least 24 hours between shifts. Admin can change these under **Settings**.
- **Even workload:** each month is built on top of the published months before it, so totals stay within about 2 shifts per person over the year.
- **Leave:** nobody is rostered on approved leave. The leave rule (pro-rate, catch up, or ignore) is an Admin setting and can be changed any time.

## Months: draft, then publish
Admin builds a month with **Auto-generate**, fixes anything flagged, and taps **Publish** twice. Drafts are hidden from staff by the database itself. Staff see the current month, plus next month once it is published.

## One-time setup

### 1. Supabase (the shared database)
1. Go to supabase.com and choose **Continue with GitHub**. Create a **New project** in region *Southeast Asia (Singapore)*. Save the database password somewhere safe; the website doesn't need it.
2. Open **SQL Editor → New query**, paste all of `supabase.sql`, and click **Run**. It's safe to run again, and it upgrades a v1 database in place without losing requests or leave.
3. Open **Project Settings → API Keys**. Copy the project URL and the **publishable** key into `config.json`:
   ```json
   { "url": "https://xxxx.supabase.co", "key": "sb_publishable_..." }
   ```
   The publishable key is meant to be public. Never use the secret key here. With it, the site can only read published months and add *pending* requests. Everything else needs the Admin PIN, which is checked inside the database.
4. Rebuild: `node build-site.js`. The output should say `LIVE`.

### 2. Set the Admin PIN (do this yourself, in Supabase)
The PIN is never stored in this repository. In **SQL Editor → New query**, type the line below with your own 6–8 digit PIN in place of `YOUR-PIN`, then click **Run**:
```sql
update public.admin_secret set pin_hash = extensions.crypt('YOUR-PIN', extensions.gen_salt('bf'));
```
Then delete the query text from the editor. You can change the PIN later in the Admin panel under **Settings → Change PIN**. A new database starts with a random PIN nobody knows, so this step is required. An upgraded v1 database keeps its old PIN until you change it.

### 3. GitHub Pages (the website)
Go to repository **Settings → Pages → Deploy from a branch**, choose branch `main` and folder `/docs`, and save. The site appears at `https://<username>.github.io/<repo>/`.

### 4. Before staff use it
Open **Admin**, build and publish the first month, and under **Settings → Before launch** delete any test requests and leave.

## Admin
- **5 wrong PINs in 15 minutes** lock Admin for 15 minutes. Admin also locks itself after 15 minutes without use.
- Anything staff will see (publish, approve, delete) needs a second tap to confirm.
- Approving **leave** adds it to the leave list; any already-built shifts that fall in the leave are listed under **Leave** with a *Suggest replacement* button that offers only people who keep every rule.
- Changing **holidays** may add day shifts to months already built; those months then show the new shifts to fill before they can be published again.
- Every Admin change is recorded under **Change log**.
- **Backups:** the free plan has none. Export the tables from the Supabase dashboard (Table editor → Export to CSV) once a month.

## Keeping the database awake
Free Supabase projects pause after 7 days without activity. Staff opening the site keeps the database awake, and `.github/workflows/keepalive.yml` reads it every 3 days as a backup. If it ever pauses, open the Supabase dashboard and click **Resume project**; no data is lost. GitHub switches off scheduled jobs in repositories with no commits for 60 days, so re-enable the job under **Actions** if it stops.

## Common changes
| Change | Where |
|---|---|
| Holidays, shift hours, rest, leave rule | Admin panel (no rebuild needed) |
| Admin name, phone, WhatsApp, photo | `ADMIN` in `site.src.html`, photo in `img/admin-photo.webp`, then `node build-site.js` |
| Header photos | `img/roster-hero.webp`, `img/contact-hero.webp`, then `node build-site.js` |
| Staff list | `staff.json`, then `node build-site.js` |
| Built-in holiday list (used until Admin saves holidays) | `HOLIDAYS_2027` in `engine.js` |

`roster2027.json` (made by `node build.js 300`) is the sample plan used by preview mode and by a database that hasn't been upgraded yet. Live months come from the Admin panel.

## Build and test
```bash
node --test test-engine.js # 14 engine tests: rules, month-by-month build, leave rule, replacements, settings
node build-site.js         # build docs/index.html (LIVE if config.json is filled)
node test-site.js          # 55 browser tests in preview mode: staff pages and the Admin panel
node test-live.js          # 24 tests against a local Postgres running supabase.sql (database rules, staff + Admin)
```
