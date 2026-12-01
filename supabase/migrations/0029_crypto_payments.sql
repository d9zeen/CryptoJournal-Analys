-- =====================================================================
-- 0029 — оплата тарифов криптой прямо на кошелёк владельца (владелец 30.11.2026: «мой кошелёк»; без касс, регистраций и комиссий).
--  * payment_settings — адреса кошельков владельца (TRON — USDT TRC-20; EVM 0x… — BNB Chain (USDT, USDC), Base (USDC); Arbitrum — публичный узел не отдаёт переводы, позже) и «оплата включена»;
--    адреса публичные (их видит покупатель), меняет только админ (admin_set_payment_settings).
--  * payment_invoices — счёт: тариф, срок, сеть, монета и ТОЧНАЯ сумма с уникальным хвостом (15,0047 USDT) — по ней сервер
--    понимает, кто заплатил. Создаёт только create_invoice (цена — из базы, не из браузера), живёт 1 час.
--  * pay-watcher (серверная функция, pg_cron каждую минуту, только пока есть открытые счета) смотрит входящие переводы на адреса
--    и отдаёт каждый в pay_record_transfer: нашёлся счёт с этой суммой — тариф включается / продлевается сам; не нашёлся —
--    перевод остаётся в payment_transfers, админ привязывает его к счёту (admin_attach_transfer).
--  * Продление: тот же тариф ещё действует — срок прибавляется к его концу; иначе — от сейчас. Месяц = 30 дней, год = 365.
-- =====================================================================

-- ---------- настройки: кошельки владельца ----------
create table public.payment_settings (
  id           int primary key default 1 check (id = 1),
  tron_address text check (tron_address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'),
  evm_address  text check (evm_address ~ '^0x[0-9a-fA-F]{40}$'),
  enabled      boolean not null default false,
  updated_at   timestamptz not null default now()
);
insert into public.payment_settings (id) values (1);
alter table public.payment_settings enable row level security;
-- адреса публичные: покупатель их видит в окне оплаты
create policy payment_settings_read on public.payment_settings for select to authenticated using (true);
create policy payment_settings_mfa on public.payment_settings as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
grant select on public.payment_settings to authenticated;

-- ---------- счета ----------
create table public.payment_invoices (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  plan        public.plan_type not null check (plan in ('pro', 'pro_plus')),
  period      text not null check (period in ('month', 'year')),
  network     text not null check (network in ('tron', 'bsc', 'base')),
  token       text not null check (token in ('USDT', 'USDC')),
  amount      numeric(18, 6) not null check (amount > 0),
  address     text not null,
  status      text not null default 'pending' check (status in ('pending', 'paid')),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '1 hour',
  paid_at     timestamptz,
  tx_hash     text,
  paid_until  timestamptz
);
create index payment_invoices_user_idx on public.payment_invoices (user_id, created_at desc);
create index payment_invoices_open_idx on public.payment_invoices (network, token, amount) where status = 'pending';
alter table public.payment_invoices enable row level security;
create policy payment_invoices_own on public.payment_invoices for select to authenticated using (user_id = (select auth.uid()));
create policy payment_invoices_mfa on public.payment_invoices as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
-- писать из браузера нельзя: только create_invoice / pay_record_transfer
grant select on public.payment_invoices to authenticated;

-- ---------- входящие переводы (все, что увидел сервер; без счёта — ждут админа) ----------
create table public.payment_transfers (
  id         uuid primary key default gen_random_uuid(),
  network    text not null,
  token      text not null,
  tx_hash    text not null,
  log_index  int not null default 0,
  from_addr  text,
  to_addr    text not null,
  amount     numeric(18, 6) not null,
  seen_at    timestamptz not null default now(),
  invoice_id uuid references public.payment_invoices(id) on delete set null,
  unique (network, tx_hash, log_index)
);
alter table public.payment_transfers enable row level security;
create policy payment_transfers_mfa on public.payment_transfers as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
-- прав у браузера нет совсем: только админ через admin_list_payments

-- ---------- докуда сервер уже просмотрел каждую сеть ----------
create table public.payment_cursor (
  network    text primary key,
  cursor     text not null,
  updated_at timestamptz not null default now()
);
alter table public.payment_cursor enable row level security;
create policy payment_cursor_mfa on public.payment_cursor as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));

-- права: всё закрыто, кроме чтения настроек и своих счетов (писать — только функциями ниже)
revoke all on public.payment_settings, public.payment_invoices, public.payment_transfers, public.payment_cursor from anon, authenticated;
grant select on public.payment_settings, public.payment_invoices to authenticated;

-- ---------- цена тарифа (как src/lib/plans.ts: Pro 10 $ / 96 $, Pro Plus 15 $ / 144 $) ----------
create or replace function public.plan_price(p_plan public.plan_type, p_period text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when p_plan = 'pro' and p_period = 'month' then 10
    when p_plan = 'pro' and p_period = 'year' then 96
    when p_plan = 'pro_plus' and p_period = 'month' then 15
    when p_plan = 'pro_plus' and p_period = 'year' then 144
  end::numeric;
$$;
grant execute on function public.plan_price(public.plan_type, text) to authenticated, service_role;

-- ---------- создать счёт ----------
create or replace function public.create_invoice(p_plan public.plan_type, p_period text, p_network text, p_token text)
returns public.payment_invoices
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid   uuid := auth.uid();
  s     public.payment_settings;
  addr  text;
  price numeric;
  amt   numeric(18, 6);
  inv   public.payment_invoices;
  tries int := 0;
begin
  if uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if public.is_guest() then raise exception 'GUEST_FORBIDDEN' using errcode = '42501'; end if;
  price := public.plan_price(p_plan, p_period);
  if price is null then raise exception 'BAD_PLAN' using errcode = '22023'; end if;
  if not ((p_network = 'tron' and p_token = 'USDT')
       or (p_network = 'bsc' and p_token in ('USDT', 'USDC'))
       or (p_network = 'base' and p_token = 'USDC')) then
    raise exception 'BAD_NETWORK' using errcode = '22023';
  end if;
  select * into s from public.payment_settings where id = 1;
  addr := case when p_network = 'tron' then s.tron_address else s.evm_address end;
  if not coalesce(s.enabled, false) or addr is null then raise exception 'PAY_DISABLED' using errcode = 'P0001'; end if;

  -- тот же открытый счёт — отдаём его же (обновил страницу, нажал ещё раз)
  select * into inv from public.payment_invoices
   where user_id = uid and status = 'pending' and plan = p_plan and period = p_period and network = p_network and token = p_token
     and expires_at > now() + interval '10 minutes' and address = addr
   order by created_at desc limit 1;
  if found then return inv; end if;
  if (select count(*) from public.payment_invoices where user_id = uid and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'TOO_MANY_INVOICES' using errcode = 'P0001';
  end if;

  -- уникальный хвост: ни у одного открытого (или недавно истёкшего) счёта в этой сети и монете нет такой же суммы
  loop
    tries := tries + 1;
    amt := price + (1 + floor(random() * 9999))::numeric / 10000;
    exit when not exists (
      select 1 from public.payment_invoices
       where network = p_network and token = p_token and amount = amt and status = 'pending' and expires_at > now() - interval '3 hours'
    );
    if tries > 30 then raise exception 'NO_FREE_AMOUNT' using errcode = 'P0001'; end if;
  end loop;

  insert into public.payment_invoices (user_id, plan, period, network, token, amount, address)
  values (uid, p_plan, p_period, p_network, p_token, amt, addr)
  returning * into inv;
  return inv;
end;
$$;
revoke execute on function public.create_invoice(public.plan_type, text, text, text) from public, anon;
grant execute on function public.create_invoice(public.plan_type, text, text, text) to authenticated;

-- ---------- провести оплату счёта: включить / продлить тариф ----------
create or replace function public.apply_invoice(p_invoice uuid, p_tx text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv   public.payment_invoices;
  p     public.profiles;
  base  timestamptz;
  until timestamptz;
begin
  select * into inv from public.payment_invoices where id = p_invoice for update;
  if not found then raise exception 'INVOICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if inv.status = 'paid' then return inv.paid_until; end if;
  select * into p from public.profiles where id = inv.user_id for update;
  -- тот же тариф ещё действует (и пробный тоже) — продлеваем от его конца, иначе — от сейчас
  base := case when p.plan = inv.plan and p.plan_until is not null and p.plan_until > now() then p.plan_until else now() end;
  until := base + case when inv.period = 'year' then interval '365 days' else interval '30 days' end;
  update public.profiles set plan = inv.plan, plan_until = until, plan_trial = false where id = inv.user_id;
  update public.payment_invoices set status = 'paid', paid_at = now(), tx_hash = p_tx, paid_until = until where id = inv.id;
  return until;
end;
$$;
revoke execute on function public.apply_invoice(uuid, text) from public, anon, authenticated;

-- ---------- сервер увидел входящий перевод: записать, найти счёт по сумме, провести ----------
-- p_at — время перевода, если сеть его даёт (TRON); счёт должен быть создан не позже (с запасом 5 мин) и не истечь больше чем на 2 часа
create or replace function public.pay_record_transfer(
  p_network text, p_token text, p_tx text, p_log int, p_from text, p_to text, p_amount numeric, p_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  tid uuid;
  iid uuid;
begin
  insert into public.payment_transfers (network, token, tx_hash, log_index, from_addr, to_addr, amount)
  values (p_network, p_token, p_tx, coalesce(p_log, 0), p_from, p_to, round(p_amount, 6))
  on conflict (network, tx_hash, log_index) do nothing
  returning id into tid;
  if tid is null then return null; end if; -- уже видели этот перевод
  select i.id into iid from public.payment_invoices i
   where i.network = p_network and i.token = p_token and i.amount = round(p_amount, 6) and i.status = 'pending'
     and lower(i.address) = lower(p_to)
     and i.expires_at > coalesce(p_at, now()) - interval '2 hours'
     and (p_at is null or i.created_at <= p_at + interval '5 minutes')
   order by i.created_at desc
   limit 1;
  if iid is null then return null; end if;
  perform public.apply_invoice(iid, p_tx);
  update public.payment_transfers set invoice_id = iid where id = tid;
  return iid;
end;
$$;
revoke execute on function public.pay_record_transfer(text, text, text, int, text, text, numeric, timestamptz) from public, anon, authenticated;
grant execute on function public.pay_record_transfer(text, text, text, int, text, text, numeric, timestamptz) to service_role;

-- что смотреть серверу: открытые счета (и истёкшие не больше 2 часов назад) по сетям
create or replace function public.pay_watch_targets()
returns table (network text, token text, address text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct i.network, i.token, i.address
    from public.payment_invoices i
   where i.status = 'pending' and i.expires_at > now() - interval '2 hours';
$$;
revoke execute on function public.pay_watch_targets() from public, anon, authenticated;
grant execute on function public.pay_watch_targets() to service_role;
grant select, insert, update on public.payment_cursor to service_role;

-- ---------- админ ----------
create or replace function public.admin_set_payment_settings(p_tron text, p_evm text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = '42501'; end if;
  update public.payment_settings
     set tron_address = nullif(btrim(p_tron), ''),
         evm_address = nullif(btrim(p_evm), ''),
         enabled = coalesce(p_enabled, false),
         updated_at = now()
   where id = 1;
end;
$$;
revoke execute on function public.admin_set_payment_settings(text, text, boolean) from public, anon;
grant execute on function public.admin_set_payment_settings(text, text, boolean) to authenticated;

-- последние счета (с почтой) и переводы без счёта
create or replace function public.admin_list_payments()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = '42501'; end if;
  return jsonb_build_object(
    'invoices', coalesce((
      select jsonb_agg(x order by x.created_at desc) from (
        select i.id, i.user_id, u.email::text as email, i.plan, i.period, i.network, i.token, i.amount, i.status,
               i.created_at, i.expires_at, i.paid_at, i.tx_hash, i.paid_until
          from public.payment_invoices i join auth.users u on u.id = i.user_id
         order by i.created_at desc limit 200
      ) x), '[]'::jsonb),
    'orphans', coalesce((
      select jsonb_agg(t order by t.seen_at desc) from (
        select id, network, token, tx_hash, from_addr, to_addr, amount, seen_at
          from public.payment_transfers where invoice_id is null
         order by seen_at desc limit 100
      ) t), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.admin_list_payments() from public, anon;
grant execute on function public.admin_list_payments() to authenticated;

-- перевод пришёл не той суммой — админ привязывает его к счёту, тариф включается
create or replace function public.admin_attach_transfer(p_transfer uuid, p_invoice uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.payment_transfers;
  until timestamptz;
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = '42501'; end if;
  select * into t from public.payment_transfers where id = p_transfer for update;
  if not found or t.invoice_id is not null then raise exception 'TRANSFER_NOT_FOUND' using errcode = 'P0002'; end if;
  until := public.apply_invoice(p_invoice, t.tx_hash);
  update public.payment_transfers set invoice_id = p_invoice where id = p_transfer;
  return until;
end;
$$;
revoke execute on function public.admin_attach_transfer(uuid, uuid) from public, anon;
grant execute on function public.admin_attach_transfer(uuid, uuid) to authenticated;

-- ---------- расписание: каждую минуту, но pay-watcher зовём только когда есть открытые счета ----------
create or replace function public.dispatch_pay_watch()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  base   text;
  secret text;
begin
  if not exists (select 1 from public.payment_invoices where status = 'pending' and expires_at > now() - interval '2 hours') then
    return;
  end if;
  select decrypted_secret into base from vault.decrypted_secrets where name = 'cj_project_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'cj_sync_secret';
  if base is null or secret is null then
    raise notice 'dispatch_pay_watch: нет cj_project_url или cj_sync_secret в Vault';
    return;
  end if;
  perform net.http_post(
    url := rtrim(base, '/') || '/functions/v1/pay-watcher',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-secret', secret, 'x-region', 'eu-central-1'),
    timeout_milliseconds := 55000
  );
end;
$$;
revoke execute on function public.dispatch_pay_watch() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('cj-pay', '* * * * *', 'select public.dispatch_pay_watch()');
  end if;
end $$;
