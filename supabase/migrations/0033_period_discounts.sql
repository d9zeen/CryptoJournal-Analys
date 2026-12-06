-- 0033: скидка за срок подписки 4 / 8 / 12 % вместо 5 / 10 / 15 % (владелец 06.12.2026).
-- Как src/lib/plans.ts periodTotal: Pro $12, Pro Plus $19 в месяц; 3 / 6 / 12 мес — скидка 4 / 8 / 12 %, до целого доллара.
-- Pro: 12 / 35 / 66 / 127, Pro Plus: 19 / 55 / 105 / 201. Уже выставленные счета не меняются (сумма записана в счёте).
create or replace function public.plan_price(p_plan public.plan_type, p_months int)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select round(
    (case p_plan when 'pro' then 12 when 'pro_plus' then 19 end)::numeric * p_months
    * (1 - case p_months when 1 then 0 when 3 then 0.04 when 6 then 0.08 when 12 then 0.12 end)
  );
$$;
revoke all on function public.plan_price(public.plan_type, int) from public, anon;
grant execute on function public.plan_price(public.plan_type, int) to authenticated, service_role;
