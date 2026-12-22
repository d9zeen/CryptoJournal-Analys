-- 0045 (владелец 22.12.2026: «Засчитывать и обратно»)
-- Остаток оплаченного тарифа не сгорает при переходе в любую сторону: Pro → Pro Plus (было в 0044) и Pro Plus → Pro.
-- Одно правило: дни × цена старого тарифа в месяц / цена нового ($12 и $19), вверх до целого дня: 19 дней Pro = 12 дней Pro Plus, и наоборот.
-- Пробные 7 дней Pro Plus в дни Pro не пересчитываются: за них не платили. Та же формула на сайте — creditDays в src/lib/plans.ts.

create or replace function public.plan_credit_days(p_from public.plan_type, p_to public.plan_type, p_until timestamptz, p_now timestamptz default now())
returns int
language sql
stable
set search_path = ''
as $$
  select case when p_until > p_now and p_from <> p_to
    then coalesce(ceil(extract(epoch from p_until - p_now) * public.plan_price(p_from, 1) / (86400 * public.plan_price(p_to, 1)))::int, 0)
    else 0 end;
$$;
revoke execute on function public.plan_credit_days(public.plan_type, public.plan_type, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.plan_credit_days(public.plan_type, public.plan_type, timestamptz, timestamptz) to service_role;

-- провести оплату счёта (0044; изменилось одно: остаток пересчитывается в обе стороны)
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
  bonus int := 0;
  until timestamptz;
begin
  select * into inv from public.payment_invoices where id = p_invoice for update;
  if not found then raise exception 'INVOICE_NOT_FOUND' using errcode = 'P0002'; end if;
  if inv.status = 'paid' then return inv.paid_until; end if;
  select * into p from public.profiles where id = inv.user_id for update;
  -- тот же тариф ещё действует (и пробный тоже) — продлеваем от его конца, иначе — от сейчас
  base := case when p.plan = inv.plan and p.plan_until is not null and p.plan_until > now() then p.plan_until else now() end;
  -- действует другой оплаченный тариф — его остаток становится днями нового
  if p.plan in ('pro', 'pro_plus') and not coalesce(p.plan_trial, false) then
    bonus := public.plan_credit_days(p.plan, inv.plan, p.plan_until);
  end if;
  until := base + make_interval(months => inv.months, days => bonus);
  update public.profiles set plan = inv.plan, plan_until = until, plan_trial = false where id = inv.user_id;
  update public.payment_invoices set status = 'paid', paid_at = now(), tx_hash = p_tx, paid_until = until where id = inv.id;
  return until;
end;
$$;
revoke execute on function public.apply_invoice(uuid, text) from public, anon, authenticated;

drop function public.upgrade_days(timestamptz, timestamptz);
