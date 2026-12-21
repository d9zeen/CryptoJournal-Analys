-- =====================================================================
-- 0039 — настройки в четырёх вкладках (владелец 21.12.2026), часть 1: правила риска, безубыток, стоп и тейк для новой сделки,
-- комиссия к старым сделкам.
--  * breakeven_usd — сделки с |PnL| не больше этой суммы не считаются ни плюсом, ни минусом (считается на сайте, в базе ничего не меняем);
--  * max_loss_per_trade — убыток на сделку не больше (в risk_unit: % от депозита или $), max_leverage — плечо не больше:
--    нарушившие сделки сайт отмечает в списке;
--  * default_stop_pct / default_take_pct — стоп и тейк в % от цены входа, подставляются в форму НОВОЙ сделки;
--  * apply_default_fees(p_dry) — комиссия по ставкам из настроек к закрытым сделкам, где её нет.
-- =====================================================================

alter table public.profiles
  add column if not exists breakeven_usd numeric check (breakeven_usd >= 0 and breakeven_usd < 1e9),
  add column if not exists max_loss_per_trade numeric check (max_loss_per_trade > 0 and max_loss_per_trade < 1e9),
  add column if not exists max_leverage numeric check (max_leverage >= 1 and max_leverage <= 1000),
  add column if not exists default_stop_pct numeric check (default_stop_pct > 0 and default_stop_pct < 100),
  add column if not exists default_take_pct numeric check (default_take_pct > 0 and default_take_pct <= 1000);

-- % от депозита — не больше 100 (как у риска и дневного лимита, 0028)
alter table public.profiles drop constraint if exists profiles_max_loss_pct_range;
alter table public.profiles
  add constraint profiles_max_loss_pct_range check (risk_unit <> 'pct' or max_loss_per_trade is null or max_loss_per_trade <= 100);

grant update (breakeven_usd, max_loss_per_trade, max_leverage, default_stop_pct, default_take_pct)
  on public.profiles to authenticated;

/*
 * Комиссия к старым сделкам. Берём только свои закрытые сделки, записанные руками или из файла, с пустой комиссией,
 * у которых PnL — это чистая разница цен (+ фандинг): значит, комиссии в нём точно нет и второй раз её не вычтем.
 * Сделки по API не трогаем (биржа сама присылает комиссию, ноль — значит ноль), PnL «руками» — тоже, предсказания и опционы — тоже.
 * p_dry = true — только посчитать, сколько сделок подходит. Права — обычные права пользователя (RLS, 2FA).
 */
create or replace function public.apply_default_fees(p_dry boolean default true)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rate numeric;
  v_n integer;
begin
  select (case p.fee_entry when 'maker' then p.fee_maker else p.fee_taker end)
       + (case p.fee_exit when 'maker' then p.fee_maker else p.fee_taker end)
    into v_rate
    from public.profiles p
   where p.id = auth.uid();
  if v_rate is null or v_rate <= 0 then
    return 0;
  end if;

  with fit as (
    select t.id,
           round(t.size_usd * v_rate / 100, 2) as new_fee,
           t.size_usd * abs(t.stop_loss - t.entry_price) / t.entry_price as risk
      from public.trades t
     where t.user_id = auth.uid()
       and t.source in ('manual', 'import')
       and t.market_type in ('linear', 'inverse', 'spot')
       and t.exit_at is not null
       and t.pnl is not null
       and not t.pnl_manual
       and t.fee = 0
       and t.entry_price > 0
       and t.exit_price > 0
       and round(t.size_usd * v_rate / 100, 2) > 0
       and abs(
             t.pnl - t.funding
             - (case t.side when 'long' then 1 else -1 end)
               * (case t.market_type
                    when 'inverse' then t.size_usd * (1 / t.entry_price - 1 / t.exit_price) * t.exit_price
                    else (t.exit_price - t.entry_price) * t.size_usd / t.entry_price
                  end)
           ) <= greatest(0.01, t.size_usd * 0.00005)
  ), upd as (
    update public.trades t
       set fee = f.new_fee,
           pnl = t.pnl - f.new_fee,
           r_multiple = case when f.risk > 0 then round((t.pnl - f.new_fee) / f.risk, 4) else t.r_multiple end
      from fit f
     where t.id = f.id
       and not p_dry
    returning 1
  )
  select case when p_dry then (select count(*) from fit) else (select count(*) from upd) end into v_n;
  return v_n;
end;
$$;

revoke all on function public.apply_default_fees(boolean) from public, anon;
grant execute on function public.apply_default_fees(boolean) to authenticated;
