-- 0027 — логотипы и цены для ЛЮБОЙ монеты из сделок, а не только из портфеля (28.11.2026, проверка «у каждой монеты — аватарка»;
-- владелец: «монет будет 1141, недоработка может стоить денег»).
-- Было: prices-worker искал у CoinGecko только монеты, которые держат (holdings); монета, которой только торговали (NIL),
-- оставалась без строки в coins — без логотипа и цвета. Теперь те же две функции (имена прежние — prices-worker менять не нужно)
-- берут и монеты из сделок: тикер пары → монета по тем же правилам, что на сайте (src/lib/coin.ts coinKey):
-- BTCUSDT → BTC, ETH-USDT-SWAP → ETH, 1000PEPEUSDT / kPEPEUSDC → PEPE, SHIB1000USDT → SHIB, TONUSDT → GRAM, PUMPFUNUSDT → PUMP.
-- Новые монеты ищутся по популярности (чем больше сделок, тем раньше).

-- тикер пары → тикер монеты в coins (как coinKey на сайте; список переименований — COIN_ALIAS)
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
  s := regexp_replace(s, '-SWAP$', '');
  s := regexp_replace(s, '[-_/]?PERP$', '');
  cut := regexp_replace(regexp_replace(s, '[-_/:]?(USDT|USDC|FDUSD|BUSD|USDE|USD)$', ''), '[-_/:]$', '');
  if cut <> '' then s := cut; end if;
  if raw ~ '^k[A-Z]{2,}' then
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
grant execute on function public.coin_symbol(text) to authenticated, service_role;

-- быстрый список разных тикеров сделок (иначе каждые 10 минут — полный проход по всем сделкам)
create index if not exists trades_symbol_idx on public.trades (symbol);

-- монеты, которые держат ИЛИ которыми торговали (не Polymarket): символ и сколько раз встречается
create or replace function public.tracked_coin_symbols()
returns table (symbol text, n bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select s, sum(c)::bigint
    from (
      select public.coin_symbol(h.symbol) s, count(*) c from public.holdings h group by 1
      union all
      select public.coin_symbol(t.symbol), count(*) from public.trades t where t.market_type is distinct from 'prediction' group by t.symbol
    ) x
   where s is not null
   group by s;
$$;
revoke execute on function public.tracked_coin_symbols() from public, anon, authenticated;
grant execute on function public.tracked_coin_symbols() to service_role;

-- id монет (лучший rank на символ) из портфелей и сделок — их цены обновляем, даже если они не в топ-500
create or replace function public.held_coin_ids()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (c.symbol) c.id
    from public.coins c
   where c.symbol in (select t.symbol from public.tracked_coin_symbols() t)
   order by c.symbol, c.rank nulls last;
$$;
revoke execute on function public.held_coin_ids() from public, anon, authenticated;
grant execute on function public.held_coin_ids() to service_role;

-- символы из портфелей и сделок, а монеты в coins нет (и не искали последние сутки) — сервер поищет у CoinGecko; самые частые — первыми
create or replace function public.held_missing_symbols(p_limit int default 10)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select t.symbol
    from public.tracked_coin_symbols() t
   where not exists (select 1 from public.coins c where c.symbol = t.symbol)
     and not exists (select 1 from public.coin_misses m where m.symbol = t.symbol and m.checked_at > now() - interval '1 day')
   order by t.n desc, t.symbol
   limit least(greatest(p_limit, 1), 50);
$$;
revoke execute on function public.held_missing_symbols(int) from public, anon, authenticated;
grant execute on function public.held_missing_symbols(int) to service_role;
