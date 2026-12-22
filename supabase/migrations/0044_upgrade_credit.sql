-- 0044 (владелец 22.12.2026: «Засчитывать остаток»)
-- Оплачен Pro, а человек покупает Pro Plus: раньше остаток Pro сгорал (новый тариф — от сегодня). Теперь он становится днями Pro Plus
-- по цене тарифов в месяц ($12 : $19 → 19 дней Pro = 12 дней Pro Plus, до целого дня в пользу человека) и прибавляется к купленному сроку.
-- Та же формула на сайте — upgradeDays в src/lib/plans.ts (окно «Купить» показывает дни до оплаты).
-- Обратно (Pro Plus → Pro) — как было: Pro от сегодня, остаток Pro Plus не пересчитывается (окно «Купить» об этом предупреждает).

create or replace function public.upgrade_days(p_until timestamptz, p_now timestamptz default now())
returns int
language sql
stable
set search_path = ''
as $$
  select case when p_until > p_now
    then ceil(extract(epoch from p_until - p_now) * public.plan_price('pro', 1) / (86400 * public.plan_price('pro_plus', 1)))::int
    else 0 end;
$$;
revoke execute on function public.upgrade_days(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.upgrade_days(timestamptz, timestamptz) to service_role;

-- провести оплату счёта (0029; добавилось одно: остаток Pro → дни Pro Plus)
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
  -- действует Pro, купили Pro Plus — остаток не сгорает
  if p.plan = 'pro' and inv.plan = 'pro_plus' and not coalesce(p.plan_trial, false) and p.plan_until > now() then
    bonus := public.upgrade_days(p.plan_until);
  end if;
  until := base + make_interval(months => inv.months, days => bonus);
  update public.profiles set plan = inv.plan, plan_until = until, plan_trial = false where id = inv.user_id;
  update public.payment_invoices set status = 'paid', paid_at = now(), tx_hash = p_tx, paid_until = until where id = inv.id;
  return until;
end;
$$;
revoke execute on function public.apply_invoice(uuid, text) from public, anon, authenticated;
