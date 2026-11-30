-- Hengyi Shift 2027 — Supabase setup. Run in Dashboard → SQL Editor → New query → Run.
-- Safe to run again: it creates what is missing and upgrades a v1 database in place (requests are kept).
-- Public site uses the publishable ("anon") key: it can READ published months, requests and settings,
-- and ADD pending requests. Everything else goes through Admin functions that check the PIN inside the database.
-- Wrong PINs are counted: after 5 wrong tries in 15 minutes, Admin is locked for 15 minutes.

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table if not exists public.requests (
  id          text primary key check (char_length(id) between 4 and 40),
  created     timestamptz not null default now(),
  type        text not null,
  status      text not null default 'pending' check (status in ('pending','approved','rejected','void')),
  staff_a     text not null check (staff_a ~ '^\d{8}$'),
  shift_a     text check (shift_a ~ '^2027-\d\d-\d\d\|[DN]$'),
  staff_b     text check (staff_b ~ '^\d{8}$'),
  shift_b     text check (shift_b ~ '^2027-\d\d-\d\d\|[DN]$'),
  leave_from  date,
  leave_to    date,
  note        text check (char_length(note) <= 160),   -- unused since v2: reasons go to Admin by WhatsApp only
  decided     timestamptz
);
-- v2: "other" requests (a message to Admin)
alter table public.requests drop constraint if exists requests_type_check;
alter table public.requests add constraint requests_type_check check (type in ('swap','cover','give','leave','other'));

create table if not exists public.app_state (
  id       int primary key default 1 check (id = 1),
  regen    jsonb,                          -- v1 only (re-shuffled full-year roster); unused since v2
  leaves   jsonb not null default '[]',    -- [{id, from, to}]
  updated  timestamptz not null default now()
);
insert into public.app_state (id) values (1) on conflict do nothing;
alter table public.app_state add column if not exists settings jsonb;   -- {dayStart, dayEnd, nightStart, nightEnd, minRestH, leaveMode}
alter table public.app_state add column if not exists holidays jsonb;   -- [{date, name, p}] — null = built-in list

-- v2: one row per month. Staff can only read PUBLISHED months; drafts stay hidden.
create table if not exists public.months (
  key        text primary key check (key ~ '^2027-(0[1-9]|1[0-2])$'),
  status     text not null default 'draft' check (status in ('draft','published')),
  assign     jsonb not null check (jsonb_typeof(assign) = 'object'),
  updated    timestamptz not null default now(),
  published  timestamptz
);

create table if not exists public.change_log (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  action  text not null,
  detail  text
);

create table if not exists public.admin_secret (
  id        int primary key default 1 check (id = 1),
  pin_hash  text not null
);
-- First install only: a random PIN nobody knows. Set your own with the line in README ("Set the Admin PIN").
insert into public.admin_secret (id, pin_hash) values (1, extensions.crypt(gen_random_uuid()::text, extensions.gen_salt('bf')))
  on conflict do nothing;

create table if not exists public.admin_attempts (
  at  timestamptz not null default now(),
  ok  boolean not null
);

-- ---------- row level security ----------
alter table public.requests       enable row level security;
alter table public.app_state      enable row level security;
alter table public.months         enable row level security;
alter table public.change_log     enable row level security;   -- no policies: Admin reads it through admin_load
alter table public.admin_secret   enable row level security;   -- no policies: unreadable from the site
alter table public.admin_attempts enable row level security;   -- no policies: unreadable from the site

drop policy if exists "read requests" on public.requests;
create policy "read requests" on public.requests for select to anon, authenticated using (true);
drop policy if exists "add pending request" on public.requests;
create policy "add pending request" on public.requests for insert to anon, authenticated
  with check (status = 'pending' and decided is null and note is null and created > now() - interval '5 minutes');
drop policy if exists "read state" on public.app_state;
create policy "read state" on public.app_state for select to anon, authenticated using (true);
drop policy if exists "read published months" on public.months;
create policy "read published months" on public.months for select to anon, authenticated using (status = 'published');

-- explicit grants (required for new Supabase projects)
grant usage on schema public to anon, authenticated;
revoke all on public.requests, public.app_state, public.months, public.change_log, public.admin_secret, public.admin_attempts from anon, authenticated;
grant select, insert on public.requests to anon, authenticated;
grant select (id, leaves, settings, holidays, updated) on public.app_state to anon, authenticated;
grant select on public.months to anon, authenticated;

-- ---------- PIN check + log ----------
create or replace function public._pin_ok(pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare fails int; good boolean;
begin
  select count(*) into fails from admin_attempts where not ok and at > now() - interval '15 minutes';
  if fails >= 5 then return jsonb_build_object('ok', false, 'locked', true, 'error', 'Too many wrong PINs. Admin is locked for 15 minutes.'); end if;
  select (pin_hash = extensions.crypt(coalesce(pin, ''), pin_hash)) into good from admin_secret where id = 1;
  insert into admin_attempts (ok) values (coalesce(good, false));
  delete from admin_attempts where at < now() - interval '1 day';
  if not coalesce(good, false) then return jsonb_build_object('ok', false, 'error', 'Wrong PIN. ' || greatest(0, 4 - fails) || ' tries left before a 15-minute lock.'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public._pin_ok(text) from public, anon, authenticated;

create or replace function public._log(a text, d text) returns void
language sql security definer set search_path = public as $$
  insert into change_log (action, detail) values (a, left(d, 500));
  delete from change_log where at < now() - interval '400 days';
$$;
revoke all on function public._log(text, text) from public, anon, authenticated;

-- ---------- Admin functions (each checks the PIN first) ----------
create or replace function public.admin_check(pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin return _pin_ok(pin); end $$;

-- everything Admin needs that staff can't see: draft months and the change log
create or replace function public.admin_load(pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare chk jsonb;
begin
  chk := _pin_ok(pin); if not (chk->>'ok')::boolean then return chk; end if;
  return jsonb_build_object('ok', true,
    'months', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'status', status, 'assign', assign, 'updated', updated, 'published', published) order by key) from months), '[]'),
    'log', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'action', action, 'detail', detail) order by at desc) from (select * from change_log order by at desc limit 200) l), '[]'));
end $$;

-- save a month as draft or published (publishing makes it visible to staff)
create or replace function public.admin_save_month(pin text, month_key text, new_assign jsonb, new_status text, what text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare chk jsonb;
begin
  chk := _pin_ok(pin); if not (chk->>'ok')::boolean then return chk; end if;
  if new_status not in ('draft','published') then return jsonb_build_object('ok', false, 'error', 'Bad status'); end if;
  if month_key !~ '^2027-(0[1-9]|1[0-2])$' or coalesce(jsonb_typeof(new_assign), '') <> 'object' then return jsonb_build_object('ok', false, 'error', 'Bad month'); end if;
  if exists (select 1 from jsonb_object_keys(new_assign) k where k !~ ('^' || month_key || '-\d\d\|[DN]$')) then
    return jsonb_build_object('ok', false, 'error', 'Shifts must belong to ' || month_key); end if;
  insert into months (key, status, assign, updated, published) values (month_key, new_status, new_assign, now(), case when new_status = 'published' then now() end)
    on conflict (key) do update set status = excluded.status, assign = excluded.assign, updated = now(),
      published = case when excluded.status = 'published' then now() else months.published end;
  perform _log(case when new_status = 'published' then 'PUBLISHED' else 'DRAFT SAVED' end, month_key || coalesce(' · ' || what, ''));
  return jsonb_build_object('ok', true);
end $$;

-- approve / reject one request; approving leave also saves the new leave list
create or replace function public.admin_decide(pin text, req_id text, new_status text, new_leaves jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare chk jsonb; n int;
begin
  chk := _pin_ok(pin); if not (chk->>'ok')::boolean then return chk; end if;
  if new_status not in ('approved','rejected') then return jsonb_build_object('ok', false, 'error', 'Bad status'); end if;
  update requests set status = new_status, decided = now() where id = req_id and status = 'pending';
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', false, 'error', 'This request was already decided. Refreshing.'); end if;
  if new_status = 'approved' and new_leaves is not null and jsonb_typeof(new_leaves) = 'array' then
    update app_state set leaves = new_leaves, updated = now() where id = 1;
  end if;
  perform _log(upper(new_status), req_id);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_set_leaves(pin text, new_leaves jsonb, what text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare chk jsonb;
begin
  chk := _pin_ok(pin); if not (chk->>'ok')::boolean then return chk; end if;
  if coalesce(jsonb_typeof(new_leaves), '') <> 'array' then return jsonb_build_object('ok', false, 'error', 'Bad leave list'); end if;
  update app_state set leaves = new_leaves, updated = now() where id = 1;
  perform _log('LEAVE', coalesce(what, 'leave list updated'));
  return jsonb_build_object('ok', true);
end $$;

-- hours, rest, leave rule and holiday dates
create or replace function public.admin_set_config(pin text, new_settings jsonb, new_holidays jsonb, what text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare chk jsonb;
begin
  chk := _pin_ok(pin); if not (chk->>'ok')::boolean then return chk; end if;
  new_settings := nullif(new_settings, 'null'::jsonb); new_holidays := nullif(new_holidays, 'null'::jsonb);   -- "leave unchanged"
  if new_settings is not null and jsonb_typeof(new_settings) <> 'object' then return jsonb_build_object('ok', false, 'error', 'Bad settings'); end if;
  if new_holidays is not null and jsonb_typeof(new_holidays) <> 'array' then return jsonb_build_object('ok', false, 'error', 'Bad holidays'); end if;
  update app_state set settings = coalesce(new_settings, settings), holidays = coalesce(new_holidays, holidays), updated = now() where id = 1;
  perform _log('SETTINGS', coalesce(what, 'settings updated'));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_set_pin(pin text, new_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare chk jsonb;
begin
  chk := _pin_ok(pin); if not (chk->>'ok')::boolean then return chk; end if;
  if new_pin !~ '^\d{6,8}$' then return jsonb_build_object('ok', false, 'error', 'Use 6 to 8 digits.'); end if;
  update admin_secret set pin_hash = extensions.crypt(new_pin, extensions.gen_salt('bf')) where id = 1;
  perform _log('PIN CHANGED', null);
  return jsonb_build_object('ok', true);
end $$;

-- wipe test requests and leave before launch (months are kept)
create or replace function public.admin_clear(pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare chk jsonb;
begin
  chk := _pin_ok(pin); if not (chk->>'ok')::boolean then return chk; end if;
  delete from requests where true;
  update app_state set regen = null, leaves = '[]', updated = now() where id = 1;
  perform _log('CLEARED', 'all requests and leave deleted');
  return jsonb_build_object('ok', true);
end $$;

-- v1 version of admin_decide had a different signature; remove it
drop function if exists public.admin_decide(text, text, text, jsonb, jsonb, text[]);

revoke all on function public.admin_check(text), public.admin_load(text), public.admin_save_month(text, text, jsonb, text, text),
  public.admin_decide(text, text, text, jsonb), public.admin_set_leaves(text, jsonb, text), public.admin_set_config(text, jsonb, jsonb, text),
  public.admin_set_pin(text, text), public.admin_clear(text) from public;
grant execute on function public.admin_check(text), public.admin_load(text), public.admin_save_month(text, text, jsonb, text, text),
  public.admin_decide(text, text, text, jsonb), public.admin_set_leaves(text, jsonb, text), public.admin_set_config(text, jsonb, jsonb, text),
  public.admin_set_pin(text, text), public.admin_clear(text) to anon, authenticated;
