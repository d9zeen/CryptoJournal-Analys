-- =====================================================================
-- 0040 — пополнения и выводы (владелец 22.12.2026, «Настройки → Торговля», часть 2).
--  * cash_flows: сумма > 0 — пополнение, < 0 — вывод, время — когда деньги пришли / ушли (UTC), заметка до 200 символов;
--  * от них сайт считает вложенный капитал на момент (стартовый депозит + пополнения − выводы до этой даты):
--    проценты к депозиту, просадка в %, кривая капитала в %, риск «% от депозита» — честно, если деньги заводили и выводили;
--  * свои строки видит и меняет только хозяин (RLS) + 2FA (restrictive cash_flows_mfa), не больше 1000 строк (CASHFLOW_LIMIT);
--  * удаление аккаунта удаляет и их (on delete cascade). Работает на любом тарифе.
--
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run. Один раз.
-- =====================================================================

create table public.cash_flows (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  at         timestamptz not null,
  amount     numeric not null check (amount <> 0 and abs(amount) < 1e12),
  note       text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);
create index cash_flows_user_at_idx on public.cash_flows (user_id, at);

alter table public.cash_flows enable row level security;
create policy cash_flows_select on public.cash_flows for select to authenticated using (user_id = (select auth.uid()));
create policy cash_flows_insert on public.cash_flows for insert to authenticated with check (user_id = (select auth.uid()));
create policy cash_flows_update on public.cash_flows for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy cash_flows_delete on public.cash_flows for delete to authenticated using (user_id = (select auth.uid()));
create policy cash_flows_mfa on public.cash_flows
  as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));

grant select, insert, update, delete on public.cash_flows to authenticated;
revoke all on public.cash_flows from anon;

-- Не больше 1000 строк у человека (защита от засорения базы)
create or replace function public.cash_flows_cap()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.cash_flows where user_id = new.user_id) >= 1000 then
    raise exception 'CASHFLOW_LIMIT' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.cash_flows_cap() from public, anon, authenticated;

create trigger cash_flows_cap
  before insert on public.cash_flows
  for each row execute function public.cash_flows_cap();
