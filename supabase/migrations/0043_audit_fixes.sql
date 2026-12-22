-- 0043 (аудит 22.12.2026)
-- 1) Поздняя оплата. Сервер искал переводы только 2 часа после того, как счёт истёк: заплатил через 3 часа и позже — ни тарифа,
--    ни строки у админа. Теперь счёт ждёт перевод ещё 3 дня (pay_grace): первые 2 часа проверка каждую минуту, дальше — раз в 10 минут.
--    Пока счёт ждёт, его сумму никому другому не выдаём — поздний перевод не попадёт в чужой счёт.
-- 2) Монеты «×1000» у Hyperliquid: в дневнике пара записана KPEPEUSDC (заглавными), и монета выходила «KPEPE» — без логотипа и цены.
--    Те же правила, что baseCoin в src/lib/coin.ts.
-- 3) pnl_before — сколько заработано по дневнику до даты: просадка месяца считалась от одного депозита, без прошлой прибыли (200 % вместо 20 %).

-- ---------- сколько ждём перевод после того, как счёт истёк ----------
create or replace function public.pay_grace()
returns interval
language sql
immutable
set search_path = ''
as $$ select interval '3 days' $$;
revoke execute on function public.pay_grace() from public, anon, authenticated;
grant execute on function public.pay_grace() to service_role;

-- ---------- создать счёт (0030; изменилось одно: сумма занята, пока счёт ещё может быть оплачен) ----------
create or replace function public.create_invoice(p_plan public.plan_type, p_months int, p_network text, p_token text)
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
  price := public.plan_price(p_plan, p_months);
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
   where user_id = uid and status = 'pending' and plan = p_plan and months = p_months and network = p_network and token = p_token
     and expires_at > now() + interval '10 minutes' and address = addr
   order by created_at desc limit 1;
  if found then return inv; end if;
  if (select count(*) from public.payment_invoices where user_id = uid and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'TOO_MANY_INVOICES' using errcode = 'P0001';
  end if;

  -- хвост: сумма не повторяется ни у одного счёта в этой сети и монете, который ещё могут оплатить;
  -- первые 60 попыток ещё и без совпадения последних двух знаков с соседями ближе 4 USDT (иначе — как в 0029)
  loop
    tries := tries + 1;
    amt := price + (1 + floor(random() * 9999))::numeric / 10000;
    continue when amt = round(amt, 2) and tries <= 90; -- целые центы — не хвост
    exit when not exists (
      select 1 from public.payment_invoices
       where network = p_network and token = p_token and status = 'pending' and expires_at > now() - public.pay_grace() - interval '1 hour'
         and (amount = amt
              or (tries <= 60 and abs(amount - amt) <= 4 and (amount - amt) = round(amount - amt, 2)))
    );
    if tries > 90 then raise exception 'NO_FREE_AMOUNT' using errcode = 'P0001'; end if;
  end loop;

  insert into public.payment_invoices (user_id, plan, months, network, token, amount, address)
  values (uid, p_plan, p_months, p_network, p_token, amt, addr)
  returning * into inv;
  return inv;
end;
$$;
revoke execute on function public.create_invoice(public.plan_type, int, text, text) from public, anon;
grant execute on function public.create_invoice(public.plan_type, int, text, text) to authenticated;

-- ---------- сервер увидел входящий перевод (0031; изменилось одно: счёт ждёт pay_grace, а не 2 часа) ----------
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
  amt numeric(18, 6) := round(p_amount, 6);
  ids uuid[];
begin
  insert into public.payment_transfers (network, token, tx_hash, log_index, from_addr, to_addr, amount)
  values (p_network, p_token, p_tx, coalesce(p_log, 0), p_from, p_to, amt)
  on conflict (network, tx_hash, log_index) do nothing
  returning id into tid;
  if tid is null then return null; end if; -- уже видели этот перевод

  -- 1) точная сумма
  select i.id into iid from public.payment_invoices i
   where i.network = p_network and i.token = p_token and i.amount = amt and i.status = 'pending'
     and lower(i.address) = lower(p_to)
     and i.expires_at > coalesce(p_at, now()) - public.pay_grace()
     and (p_at is null or i.created_at <= p_at + interval '5 minutes')
   order by i.created_at desc
   limit 1;

  -- 2) биржа удержала комиссию: тот же хвост, разница — целые центы, не больше 1; только если такой счёт один
  if iid is null then
    select array_agg(i.id) into ids from public.payment_invoices i
     where i.network = p_network and i.token = p_token and i.status = 'pending'
       and lower(i.address) = lower(p_to)
       and i.expires_at > coalesce(p_at, now()) - public.pay_grace()
       and (p_at is null or i.created_at <= p_at + interval '5 minutes')
       and i.amount <> round(i.amount, 2)
       and abs(i.amount - amt) <= 1
       and (i.amount - amt) = round(i.amount - amt, 2);
    if coalesce(array_length(ids, 1), 0) = 1 then iid := ids[1]; end if;
  end if;

  if iid is null then return null; end if;
  perform public.apply_invoice(iid, p_tx);
  update public.payment_transfers set invoice_id = iid where id = tid;
  return iid;
end;
$$;
revoke execute on function public.pay_record_transfer(text, text, text, int, text, text, numeric, timestamptz) from public, anon, authenticated;
grant execute on function public.pay_record_transfer(text, text, text, int, text, text, numeric, timestamptz) to service_role;

-- ---------- что смотреть серверу: счета, которые ещё могут оплатить ----------
create or replace function public.pay_watch_targets()
returns table (network text, token text, address text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct i.network, i.token, i.address
    from public.payment_invoices i
   where i.status = 'pending' and i.expires_at > now() - public.pay_grace();
$$;
revoke execute on function public.pay_watch_targets() from public, anon, authenticated;
grant execute on function public.pay_watch_targets() to service_role;

-- ---------- пора ли смотреть сети: свежий счёт — каждую минуту, истёкший больше 2 часов назад — раз в 10 минут ----------
create or replace function public.pay_watch_due(p_now timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.payment_invoices i
     where i.status = 'pending'
       and i.expires_at > p_now - case when extract(minute from p_now)::int % 10 = 0 then public.pay_grace() else interval '2 hours' end
  );
$$;
revoke execute on function public.pay_watch_due(timestamptz) from public, anon, authenticated;
grant execute on function public.pay_watch_due(timestamptz) to service_role;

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
  if not public.pay_watch_due() then return; end if;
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

-- ---------- монета из тикера (0037 + монеты «×1000» Hyperliquid заглавными) ----------
create or replace function public.coin_symbol(p_symbol text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  raw text := btrim(coalesce(p_symbol, ''));
  s text := upper(raw);
  cut text;
begin
  if s = '' then return null; end if;
  s := regexp_replace(s, '^([A-Z0-9]+)-([0-9]{1,2}[A-Z]{3}[0-9]{2}|[0-9]{6})-[0-9.]+-[CP](-(USDT|USDC))?$', '\1');
  s := regexp_replace(s, '-SWAP$', '');
  s := regexp_replace(s, '-([0-9]{6}|[0-9]{1,2}[A-Z]{3}[0-9]{2})$', '');
  s := regexp_replace(s, '[-_/]?PERP$', '');
  cut := regexp_replace(regexp_replace(s, '[-_/:]?(USDT|USDC|FDUSD|BUSD|USDE|USD)$', ''), '[-_/:]$', '');
  if cut <> '' then s := cut; end if;
  if raw ~ '^k[A-Z]{2,}' or s ~ '^K(PEPE|SHIB|BONK|FLOKI|LUNC|NEIRO|DOGS)$' then
    s := substr(s, 2);
  else
    s := regexp_replace(s, '^(1000000|100000|10000|1000|100)([A-Z]{2,})', '\2');
  end if;
  s := regexp_replace(s, '^([A-Z]{2,})(1000000|1000)$', '\1');
  s := case s when 'TON' then 'GRAM' when 'PUMPFUN' then 'PUMP' else s end;
  if s !~ '^[A-Z0-9._-]{1,24}$' then return null; end if;
  return s;
end;
$$;
revoke execute on function public.coin_symbol(text) from public, anon;
grant execute on function public.coin_symbol(text) to authenticated, service_role;

-- ---------- заработано по дневнику до момента (null — до сих пор): своя сумма, RLS trades ----------
create or replace function public.pnl_before(p_at timestamptz default null)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(t.pnl), 0)
    from public.trades t
   where t.user_id = (select auth.uid()) and t.exit_at is not null and (p_at is null or t.exit_at < p_at);
$$;
revoke execute on function public.pnl_before(timestamptz) from public, anon;
grant execute on function public.pnl_before(timestamptz) to authenticated;
