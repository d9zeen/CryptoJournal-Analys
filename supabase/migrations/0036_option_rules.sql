-- =====================================================================
-- 0036 — Опционы Bybit: сделка = закрытая позиция по опциону (BTC-27DEC24-100000-C, …-C-USDT).
--  * вход — средняя премия покупки (продажи у шорта), выход — средняя премия закрытия или стоимость на экспирации;
--  * опцион, истёкший «вне денег», погашается по 0 — у опционов, как у предсказаний, цена выхода может быть 0;
--  * монета для логотипа и цены — базовая (BTC-27DEC24-100000-C → BTC), как lib/coin.ts на сайте.
-- =====================================================================

alter table public.trades drop constraint if exists trades_exit_price_check;
alter table public.trades add constraint trades_exit_price_check
  check (exit_price > 0 or (market_type in ('prediction', 'option') and exit_price = 0));

-- тикер пары → тикер монеты в coins (как coinKey на сайте): + опционы «МОНЕТА-27DEC24-100000-C[-USDT]» → МОНЕТА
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
  s := regexp_replace(s, '^([A-Z0-9]+)-[0-9]{1,2}[A-Z]{3}[0-9]{2}-[0-9.]+-[CP](-(USDT|USDC))?$', '\1');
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
revoke execute on function public.coin_symbol(text) from public, anon;
grant execute on function public.coin_symbol(text) to authenticated, service_role;
