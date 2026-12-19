-- Lighter. Публичный адрес и индекс счёта в api_key, необязательный токен только в Vault.
create unique index exchange_connections_lighter_index on public.exchange_connections
  (user_id, split_part(api_key, ':', 2)) where exchange = 'lighter';

create or replace function public.connection_kind(p_exchange text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_exchange
    when 'bybit' then 'cex'
    when 'binance' then 'cex'
    when 'okx' then 'cex'
    when 'bingx' then 'cex'
    when 'bitget' then 'cex'
    when 'lighter' then 'wallet'
    when 'hyperliquid' then 'wallet'
    when 'polymarket' then 'wallet'
    when 'evm' then 'wallet'
    when 'solana' then 'wallet'
    else null
  end;
$$;
revoke execute on function public.connection_kind(text) from public, anon;
grant  execute on function public.connection_kind(text) to authenticated;


create or replace function public.add_exchange_connection(
  p_exchange   text,
  p_api_key    text,
  p_secret     text default null,
  p_label      text default null,
  p_passphrase text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := auth.uid();
  kind text := public.connection_kind(p_exchange);
  key  text := btrim(coalesce(p_api_key, ''));
  sec  text := btrim(coalesce(p_secret, ''));
  needs_phrase boolean := p_exchange in ('okx', 'bitget');
  plan public.plan_type;
  admin boolean;
  sid  uuid;
  new_id uuid;
begin
  if uid is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if not public.mfa_ok() then
    raise exception 'MFA_REQUIRED' using errcode = '42501';
  end if;
  if kind is null then
    raise exception 'EXCHANGE_NOT_SUPPORTED' using errcode = '22023';
  end if;
  plan  := coalesce(public.effective_plan(uid), 'free');
  admin := exists (select 1 from public.admins a where a.user_id = uid);
  if not public.connection_plan_ok(p_exchange, plan) then
    raise exception 'PLAN_REQUIRED' using errcode = '42501';
  end if;
  if p_exchange = 'lighter' then
    if key !~ '^0x[0-9a-fA-F]{40}:(0|[1-9][0-9]{0,14})$' then
      raise exception 'BAD_WALLET' using errcode = '22023';
    end if;
    key := lower(key);
    if sec <> '' then
      if length(sec) > 1024 or sec !~ '^ro:[0-9]+:single:[0-9]{10}:[a-fA-F0-9]+$'
        or split_part(sec, ':', 2) <> split_part(key, ':', 2) then
        raise exception 'LIGHTER_TOKEN' using errcode = '22023';
      end if;
      if split_part(sec, ':', 4)::bigint <= extract(epoch from now()) then
        raise exception 'LIGHTER_TOKEN' using errcode = '22023';
      end if;
    end if;
  elsif p_exchange = 'solana' then
    -- адрес Solana: base58 (без 0, O, I, l), 32–44 символа; регистр важен — не меняем
    if key !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then
      raise exception 'BAD_WALLET' using errcode = '22023';
    end if;
  elsif kind = 'wallet' then
    if key !~ '^0x[0-9a-fA-F]{40}$' then
      raise exception 'BAD_WALLET' using errcode = '22023';
    end if;
    key := lower(key);
  else
    -- ключ: латиница, цифры, дефис, подчёркивание; секрет — без пробелов и управляющих символов
    if key !~ '^[A-Za-z0-9_-]{8,128}$' or char_length(sec) not between 8 and 256 or sec ~ '[[:space:][:cntrl:]]' then
      raise exception 'BAD_API_KEY' using errcode = '22023';
    end if;
    if needs_phrase and (p_passphrase is null or char_length(p_passphrase) not between 1 and 64 or p_passphrase ~ '[[:cntrl:]]') then
      raise exception 'PASSPHRASE_REQUIRED' using errcode = '22023';
    end if;
  end if;
  if exists (select 1 from public.exchange_connections where user_id = uid and exchange = p_exchange and
      (api_key = key or (p_exchange = 'lighter' and split_part(api_key, ':', 2) = split_part(key, ':', 2)))) then
    raise exception 'CONNECTION_EXISTS' using errcode = '23505';
  end if;
  -- лимит тарифа (все подключения, в том числе «на паузе»); у админа — только технический потолок 10
  if not admin and (select count(*) from public.exchange_connections where user_id = uid) >= public.plan_connection_limit(plan) then
    raise exception 'CONNECTION_LIMIT_REACHED'
      using errcode = 'P0001',
            detail  = format('Лимит тарифа: %s подключений', public.plan_connection_limit(plan));
  end if;
  if (select count(*) from public.exchange_connections where user_id = uid) >= 10 then
    raise exception 'TOO_MANY_CONNECTIONS' using errcode = 'P0001';
  end if;

  if kind = 'cex' or (p_exchange = 'lighter' and sec <> '') then
    sid := vault.create_secret(
      case when needs_phrase then jsonb_build_object('s', sec, 'p', p_passphrase)::text else sec end,
      'cj_' || gen_random_uuid()::text,
      'CryptoJournal: ключ API ' || p_exchange
    );
  end if;

  insert into public.exchange_connections (user_id, exchange, label, api_key, secret_id)
  values (uid, p_exchange, nullif(btrim(coalesce(p_label, '')), ''), key, sid)
  returning id into new_id;
  return new_id;
end;
$$;
revoke execute on function public.add_exchange_connection(text, text, text, text, text) from public, anon;
grant  execute on function public.add_exchange_connection(text, text, text, text, text) to authenticated;

-- Один слот на все экземпляры exchange-proxy и sync-worker. Ожидание вне транзакции.
create table public.lighter_queue (
  singleton boolean primary key check (singleton),
  next_at timestamptz not null
);
insert into public.lighter_queue values (true, clock_timestamp());
alter table public.lighter_queue enable row level security;
revoke all on public.lighter_queue from public, anon, authenticated;
create policy lighter_queue_mfa on public.lighter_queue
  as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
create policy lighter_queue_server_only on public.lighter_queue
  as restrictive for all to authenticated using (false) with check (false);

create function public.reserve_lighter_request()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  slot timestamptz;
begin
  select next_at into strict slot from public.lighter_queue where singleton for update;
  slot := greatest(slot, clock_timestamp());
  if slot > clock_timestamp() + interval '30 seconds' then
    return -1;
  end if;
  update public.lighter_queue set next_at = slot + interval '1050 milliseconds' where singleton;
  return greatest(0, ceil(extract(epoch from (slot - clock_timestamp())) * 1000)::integer);
end;
$$;
revoke execute on function public.reserve_lighter_request() from public, anon, authenticated;
grant execute on function public.reserve_lighter_request() to service_role;
