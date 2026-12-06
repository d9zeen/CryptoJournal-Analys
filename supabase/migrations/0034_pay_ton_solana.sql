-- 0034: оплата тарифов ещё в двух сетях (владелец 06.12.2026): USDT в TON и USDT / USDC в Solana.
--  * payment_settings: ton_address (дружелюбный адрес EQ… / UQ…, как показывают Tonkeeper / Ledger Live) и sol_address (base58, 32–44 символа).
--  * payment_invoices.network: + 'ton', 'solana'.
--  * create_invoice — как в 0030 (хвост суммы, повтор открытого счёта, «соседям не близкие хвосты»), плюс пары ton:USDT, solana:USDT, solana:USDC.
--  * admin_set_payment_settings — новая подпись (p_tron, p_evm, p_ton, p_sol, p_enabled), старая (3 параметра) удаляется.
-- pay_record_transfer (0031), pay_watch_targets, dispatch_pay_watch — общие для всех сетей, не меняются:
-- адрес получателя pay-watcher передаёт ровно тот, что записан в счёте (для TON — дружелюбный, не raw 0:…).

alter table public.payment_settings
  add column ton_address text check (ton_address ~ '^(EQ|UQ)[A-Za-z0-9_-]{46}$'),
  add column sol_address text check (sol_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$');

alter table public.payment_invoices drop constraint payment_invoices_network_check;
alter table public.payment_invoices add constraint payment_invoices_network_check
  check (network in ('tron', 'bsc', 'base', 'ton', 'solana'));

-- ---------- создать счёт ----------
create or replace function public.create_invoice(p_plan public.plan_type, p_months int, p_network text, p_token text)
returns public.payment_invoices
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid   uuid := auth.uid();
  s     public.payment_settings;
  addr  text;
  price numeric;
  amt   numeric(18, 6);
  inv   public.payment_invoices;
  tries int := 0;
begin
  if uid is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  if public.is_guest() then raise exception 'GUEST_FORBIDDEN' using errcode = '42501'; end if;
  price := public.plan_price(p_plan, p_months);
  if price is null then raise exception 'BAD_PLAN' using errcode = '22023'; end if;
  if not ((p_network = 'tron' and p_token = 'USDT')
       or (p_network = 'ton' and p_token = 'USDT')
       or (p_network = 'solana' and p_token in ('USDT', 'USDC'))
       or (p_network = 'bsc' and p_token in ('USDT', 'USDC'))
       or (p_network = 'base' and p_token = 'USDC')) then
    raise exception 'BAD_NETWORK' using errcode = '22023';
  end if;
  select * into s from public.payment_settings where id = 1;
  addr := case p_network
            when 'tron' then s.tron_address
            when 'ton' then s.ton_address
            when 'solana' then s.sol_address
            else s.evm_address
          end;
  if not coalesce(s.enabled, false) or addr is null then raise exception 'PAY_DISABLED' using errcode = 'P0001'; end if;

  -- тот же открытый счёт — отдаём его же (обновил страницу, нажал ещё раз)
  select * into inv from public.payment_invoices
   where user_id = uid and status = 'pending' and plan = p_plan and months = p_months and network = p_network and token = p_token
     and expires_at > now() + interval '10 minutes' and address = addr
   order by created_at desc limit 1;
  if found then return inv; end if;
  if (select count(*) from public.payment_invoices where user_id = uid and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'TOO_MANY_INVOICES' using errcode = 'P0001';
  end if;

  -- хвост: сумма не повторяется ни у одного открытого (или недавно истёкшего) счёта в этой сети и монете;
  -- первые 60 попыток ещё и без совпадения последних двух знаков с соседями ближе 4 USDT (иначе — как в 0029)
  loop
    tries := tries + 1;
    amt := price + (1 + floor(random() * 9999))::numeric / 10000;
    continue when amt = round(amt, 2) and tries <= 90; -- целые центы — не хвост
    exit when not exists (
      select 1 from public.payment_invoices
       where network = p_network and token = p_token and status = 'pending' and expires_at > now() - interval '3 hours'
         and (amount = amt
              or (tries <= 60 and abs(amount - amt) <= 4 and (amount - amt) = round(amount - amt, 2)))
    );
    if tries > 90 then raise exception 'NO_FREE_AMOUNT' using errcode = 'P0001'; end if;
  end loop;

  insert into public.payment_invoices (user_id, plan, months, network, token, amount, address)
  values (uid, p_plan, p_months, p_network, p_token, amt, addr)
  returning * into inv;
  return inv;
end;
$$;
revoke execute on function public.create_invoice(public.plan_type, int, text, text) from public, anon;
grant execute on function public.create_invoice(public.plan_type, int, text, text) to authenticated;

-- ---------- админ: адреса всех сетей ----------
drop function if exists public.admin_set_payment_settings(text, text, boolean);
create or replace function public.admin_set_payment_settings(p_tron text, p_evm text, p_ton text, p_sol text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'NOT_ADMIN' using errcode = '42501'; end if;
  update public.payment_settings
     set tron_address = nullif(btrim(p_tron), ''),
         evm_address = nullif(btrim(p_evm), ''),
         ton_address = nullif(btrim(p_ton), ''),
         sol_address = nullif(btrim(p_sol), ''),
         enabled = coalesce(p_enabled, false),
         updated_at = now()
   where id = 1;
end;
$$;
revoke execute on function public.admin_set_payment_settings(text, text, text, text, boolean) from public, anon;
grant execute on function public.admin_set_payment_settings(text, text, text, text, boolean) to authenticated;
