-- 0046 — «Портфель»: история продаж монет, которых на балансе уже нет (аудит 22.12.2026).
--
-- Binance и BingX отдают историю сделок только по конкретной паре, и сайт спрашивал пары монет с баланса.
-- Продали монету целиком — на балансе её нет, последняя продажа не загружалась: средняя цена и «Зафиксировано» врали.
-- Теперь спрашиваем ещё и монеты, которые по нашей истории не проданы (still_open), — их отдаёт spot_assets.
--
-- Применять ПОСЛЕ выкладки сайта и sync-worker: ниже сбрасывается «откуда продолжать», и пропущенные продажи
-- докачает уже новый код (повторы база отбрасывает: unique (connection_id, external_id)).

-- Тикеры, по которым у подключения есть история. still_open — куплено больше, чем продано (остаток от комиссий до 0,5 % не в счёт):
-- такие спрашиваем у биржи, даже если на балансе их нет; проданные полностью и записанные — нет, чтобы не тратить лимит запросов.
-- Права — вызывающего (RLS: только свои; sync-worker — service_role).
create or replace function public.spot_assets(p_connection uuid)
returns table (asset text, still_open boolean)
language sql
stable
security invoker
set search_path = ''
as $$
  select f.asset,
         sum(case when f.side = 'buy' then f.qty else -f.qty end - case when f.fee_asset = f.asset then f.fee else 0 end)
           > 0.005 * coalesce(sum(f.qty) filter (where f.side = 'buy'), 0)
    from public.spot_fills f
   where f.connection_id = p_connection
   group by f.asset
   order by f.asset
$$;
revoke execute on function public.spot_assets(uuid) from public, anon;
grant execute on function public.spot_assets(uuid) to authenticated, service_role;

-- Один раз перечитать историю Binance и BingX: Binance — всю, BingX — последние 7 дней (больше биржа не хранит)
delete from public.spot_sync s
 using public.exchange_connections c
 where c.id = s.connection_id and c.exchange in ('binance', 'bingx');
