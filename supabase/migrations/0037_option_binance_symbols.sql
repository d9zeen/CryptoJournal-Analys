-- 0037: монета из тикера — опционы Binance и срочные фьючерсы (09.12.2026, владелец: «проверь опционы на всех биржах»).
-- Опцион Binance: BTC-241227-100000-C (дата ГГММДД) → BTC; срочный фьючерс: BTCUSDT-26DEC25 (Bybit), BTCUSDT-261225 (OKX) → BTC.
-- Те же правила, что baseCoin в src/lib/coin.ts (сервер цен ищет логотип и цену монет из сделок).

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
revoke execute on function public.coin_symbol(text) from public, anon;
grant execute on function public.coin_symbol(text) to authenticated, service_role;
