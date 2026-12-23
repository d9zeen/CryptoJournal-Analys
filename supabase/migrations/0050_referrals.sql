-- =====================================================================
-- 0050 — «Пригласите друга» (владелец 23.12.2026). Дни начисляет только база.
--  * у каждого своя постоянная ссылка: …/register?ref=КОД (referral_codes, код создаёт my_referral при первом открытии);
--  * друг регистрируется по ней — сразу +7 дней Pro Plus к пробным (итого 14). Почтой — код в raw_user_meta_data.ref (триггер на auth.users),
--    через Google — claim_referral(код) в первые 24 часа после регистрации;
--  * пригласившему +7 дней Pro Plus — только когда друг подтвердил почту И записал хотя бы одну сделку (триггеры на trades и auth.users), один раз за друга;
--  * защита от накрутки: гостю демо нельзя ни приглашать, ни быть приглашённым; своя же почта (в т.ч. имя+1@…, у Gmail — и точки) — нельзя;
--    одну почту — один раз за всё время (friend_email_key: хеш почты остаётся и после удаления аккаунта друга);
--    потолок — 10 засчитанных друзей за 365 дней; сверх — друг свои дни получает, пригласивший нет (status capped);
--  * как дни ложатся на тариф (referral_grant): Basic / тариф кончился — 7 дней Pro Plus с сегодня (подарочные, как пробные: plan_trial);
--    Pro Plus (пробный или оплаченный) — +7 дней к концу; оплаченный Pro — тариф не меняется, +12 дней Pro (7 дней Pro Plus по цене $19 : $12,
--    то же правило, что при смене тарифа — plan_credit_days, 0045); бессрочный тариф и админ — без изменений.
--
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run. Один раз.
-- =====================================================================

-- ---------- таблицы ----------
create table public.referral_codes (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  code       text not null unique check (code ~ '^[A-Z0-9]{8}$'),
  created_at timestamptz not null default now()
);
alter table public.referral_codes enable row level security;
create policy referral_codes_select on public.referral_codes for select to authenticated using (user_id = (select auth.uid()));
create policy referral_codes_mfa on public.referral_codes
  as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
revoke all on public.referral_codes from anon, authenticated;
grant select on public.referral_codes to authenticated;

create table public.referrals (
  id               uuid primary key default gen_random_uuid(),
  referrer_id      uuid not null references auth.users (id) on delete cascade,
  -- друг удалил аккаунт — строка остаётся (по ней его почту второй раз не пригласить)
  friend_id        uuid unique references auth.users (id) on delete set null,
  -- хеш почты друга после нормализации (referral_email_key): одна почта — одно приглашение за всё время
  friend_email_key text not null unique,
  created_at       timestamptz not null default now(),
  status           text not null default 'pending' check (status in ('pending', 'rewarded', 'capped')),
  rewarded_at      timestamptz
);
create index referrals_referrer on public.referrals (referrer_id, status, rewarded_at);
alter table public.referrals enable row level security;
-- читать и писать — только функциями ниже; свои цифры человек получает из my_referral
create policy referrals_mfa on public.referrals
  as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
revoke all on public.referrals from anon, authenticated;

-- ---------- почта → ключ: имя+метка@… = имя@…; у Gmail и точки в имени не считаются ----------
create or replace function public.referral_email_key(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  e      text := lower(btrim(coalesce(p_email, '')));
  local  text := split_part(e, '@', 1);
  domain text := split_part(e, '@', 2);
begin
  if local = '' or domain = '' then return null; end if;
  local := split_part(local, '+', 1);
  if domain in ('gmail.com', 'googlemail.com') then
    local := replace(local, '.', '');
    domain := 'gmail.com';
  end if;
  return md5(local || '@' || domain);
end;
$$;
revoke execute on function public.referral_email_key(text) from public, anon, authenticated;

-- ---------- начислить дни Pro Plus (как они ложатся на тариф — в шапке) ----------
create or replace function public.referral_grant(p_user uuid, p_days int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.profiles;
begin
  if exists (select 1 from public.admins a where a.user_id = p_user) then return; end if;
  select * into p from public.profiles where id = p_user for update;
  if not found then return; end if;
  if p.plan in ('pro', 'pro_plus') and p.plan_until is null then
    return; -- бессрочный тариф
  elsif p.plan = 'pro_plus' and p.plan_until > now() then
    update public.profiles set plan_until = plan_until + make_interval(days => p_days) where id = p_user;
  elsif p.plan = 'pro' and p.plan_until > now() then
    -- оплаченный Pro не сбиваем на Pro Plus: те же деньги днями Pro (7 дней Pro Plus = 12 дней Pro)
    update public.profiles
      set plan_until = plan_until + make_interval(days => public.plan_credit_days('pro_plus', 'pro', now() + make_interval(days => p_days)))
      where id = p_user;
  else
    update public.profiles set plan = 'pro_plus', plan_until = now() + make_interval(days => p_days), plan_trial = true where id = p_user;
  end if;
end;
$$;
revoke execute on function public.referral_grant(uuid, int) from public, anon, authenticated;

-- ---------- засчитать друга пригласившему: почта подтверждена и есть сделка ----------
create or replace function public.referral_check(p_friend uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.referrals;
begin
  select * into r from public.referrals where friend_id = p_friend and status = 'pending' for update;
  if not found then return; end if;
  if (select email_confirmed_at from auth.users where id = p_friend) is null then return; end if;
  if not exists (select 1 from public.trades t where t.user_id = p_friend) then return; end if;
  -- два друга сразу не обойдут потолок
  perform pg_advisory_xact_lock(hashtextextended('referrals:' || r.referrer_id::text, 0));
  if (select count(*) from public.referrals
      where referrer_id = r.referrer_id and status = 'rewarded' and rewarded_at > now() - interval '365 days') >= 10 then
    update public.referrals set status = 'capped', rewarded_at = now() where id = r.id;
    return;
  end if;
  update public.referrals set status = 'rewarded', rewarded_at = now() where id = r.id;
  perform public.referral_grant(r.referrer_id, 7);
end;
$$;
revoke execute on function public.referral_check(uuid) from public, anon, authenticated;

-- ---------- привязать друга к коду (регистрация почтой или claim_referral) ----------
create or replace function public.referral_attach(p_friend uuid, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ref   uuid;
  f     record;
  fkey  text;
begin
  select user_id into ref from public.referral_codes where code = upper(btrim(coalesce(p_code, '')));
  if ref is null or ref = p_friend then return false; end if;
  select email, is_anonymous into f from auth.users where id = p_friend;
  if not found or f.is_anonymous then return false; end if;
  fkey := public.referral_email_key(f.email);
  if fkey is null then return false; end if;
  -- сам себя: та же почта (имя+1@…, точки у Gmail); пригласивший — гость демо
  if exists (select 1 from auth.users u where u.id = ref and (u.is_anonymous or public.referral_email_key(u.email) = fkey)) then return false; end if;
  if exists (select 1 from public.referrals where friend_id = p_friend or friend_email_key = fkey) then return false; end if;
  insert into public.referrals (referrer_id, friend_id, friend_email_key) values (ref, p_friend, fkey);
  perform public.referral_grant(p_friend, 7);
  perform public.referral_check(p_friend);
  return true;
end;
$$;
revoke execute on function public.referral_attach(uuid, text) from public, anon, authenticated;

-- ---------- триггеры: регистрация по ссылке, подтверждение почты, первая сделка ----------
-- регистрация: после handle_new_user (триггеры одного события идут по имени: on_auth_user_created < referral_…)
create or replace function public.referral_on_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if nullif(btrim(new.raw_user_meta_data ->> 'ref'), '') is not null then
    begin
      perform public.referral_attach(new.id, new.raw_user_meta_data ->> 'ref');
    exception when others then
      raise warning 'referral_on_signup: %', sqlerrm; -- регистрация важнее подарка
    end;
  end if;
  return new;
end;
$$;
revoke execute on function public.referral_on_signup() from public, anon, authenticated;
create trigger referral_signup after insert on auth.users for each row execute function public.referral_on_signup();

create or replace function public.referral_on_confirm()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.referral_check(new.id);
  exception when others then
    raise warning 'referral_on_confirm: %', sqlerrm;
  end;
  return new;
end;
$$;
revoke execute on function public.referral_on_confirm() from public, anon, authenticated;
create trigger referral_confirm after update of email_confirmed_at on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.referral_on_confirm();

-- сделка: быстрый выход, если человек не ждёт засчёта (одна проверка по уникальному индексу)
create or replace function public.referral_on_trade()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.referrals where friend_id = new.user_id and status = 'pending') then
    begin
      perform public.referral_check(new.user_id);
    exception when others then
      raise warning 'referral_on_trade: %', sqlerrm; -- сделка важнее подарка
    end;
  end if;
  return new;
end;
$$;
revoke execute on function public.referral_on_trade() from public, anon, authenticated;
create trigger referral_trade after insert on public.trades for each row execute function public.referral_on_trade();

-- ---------- для сайта ----------
-- своя ссылка и цифры: код (создаётся при первом вызове), сколько пришло по ссылке, сколько засчитано
create or replace function public.my_referral()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := auth.uid();
  c    text;
begin
  if uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if public.is_guest() then raise exception 'GUEST_FORBIDDEN' using errcode = '42501'; end if;
  if not public.mfa_ok() then raise exception 'MFA_REQUIRED' using errcode = '42501'; end if;
  select code into c from public.referral_codes where user_id = uid;
  while c is null loop
    begin
      c := upper(substr(md5(gen_random_uuid()::text), 1, 8));
      insert into public.referral_codes (user_id, code) values (uid, c);
    exception when unique_violation then
      -- совпал код (или второй вызов уже создал свой) — берём свой, если есть, иначе новый
      select code into c from public.referral_codes where user_id = uid;
    end;
  end loop;
  return jsonb_build_object(
    'code', c,
    'invited', (select count(*) from public.referrals where referrer_id = uid),
    'rewarded', (select count(*) from public.referrals where referrer_id = uid and status = 'rewarded')
  );
end;
$$;
revoke execute on function public.my_referral() from public, anon;
grant  execute on function public.my_referral() to authenticated;

-- вход через Google: код из ссылки сайт отдаёт сам, только в первые 24 часа после регистрации
create or replace function public.claim_referral(p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null or public.is_guest() then return false; end if;
  if (select created_at from auth.users where id = uid) < now() - interval '24 hours' then return false; end if;
  return public.referral_attach(uid, p_code);
end;
$$;
revoke execute on function public.claim_referral(text) from public, anon;
grant  execute on function public.claim_referral(text) to authenticated;
