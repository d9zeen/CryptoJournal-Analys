-- 0030: оплата дошла не копейка в копейку — биржа удержала комиссию сети из суммы (владелец 03.12.2026)
--
-- Биржи берут комиссию за вывод круглой суммой (1 USDT, 0,8, 0,29 …), поэтому «хвост» счёта — третий и четвёртый
-- знаки после точки — доходит целым: счёт 194,4321, пришло 193,4321. Правило:
--   1) сначала — точная сумма, как в 0029;
--   2) нет точной — разница с суммой счёта ровно в целых центах и не больше 2 (в обе стороны), тот же хвост,
--      та же сеть, монета, адрес и время — и такой счёт ровно один. Иначе перевод ждёт админа («Переводы без счёта»).
-- Чтобы два счёта не спорили за один перевод, create_invoice не выдаёт хвост, который совпадает по последним
-- двум знакам с другим открытым счётом ближе 4 USDT. И хвосты на целые центы (…,4300) не выдаём: тогда круглая
-- сумма без хвоста (ровно 194 или 194,43) никогда не попадёт в чужой счёт.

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
       or (p_network = 'bsc' and p_token in ('USDT', 'USDC'))
       or (p_network = 'base' and p_token = 'USDC')) then
    raise exception 'BAD_NETWORK' using errcode = '22023';
  end if;
  select * into s from public.payment_settings where id = 1;
  addr := case when p_network = 'tron' then s.tron_address else s.evm_address end;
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

-- ---------- сервер увидел входящий перевод: записать, найти счёт, провести ----------
create or replace function public.pay_record_transfer(
  p_network text, p_token text, p_tx text, p_log int, p_from text, p_to text, p_amount numeric, p_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  tid uuid;
  iid uuid;
  amt numeric(18, 6) := round(p_amount, 6);
  ids uuid[];
begin
  insert into public.payment_transfers (network, token, tx_hash, log_index, from_addr, to_addr, amount)
  values (p_network, p_token, p_tx, coalesce(p_log, 0), p_from, p_to, amt)
  on conflict (network, tx_hash, log_index) do nothing
  returning id into tid;
  if tid is null then return null; end if; -- уже видели этот перевод

  -- 1) точная сумма
  select i.id into iid from public.payment_invoices i
   where i.network = p_network and i.token = p_token and i.amount = amt and i.status = 'pending'
     and lower(i.address) = lower(p_to)
     and i.expires_at > coalesce(p_at, now()) - interval '2 hours'
     and (p_at is null or i.created_at <= p_at + interval '5 minutes')
   order by i.created_at desc
   limit 1;

  -- 2) биржа удержала комиссию: тот же хвост, разница — целые центы, не больше 2; только если такой счёт один
  if iid is null then
    select array_agg(i.id) into ids from public.payment_invoices i
     where i.network = p_network and i.token = p_token and i.status = 'pending'
       and lower(i.address) = lower(p_to)
       and i.expires_at > coalesce(p_at, now()) - interval '2 hours'
       and (p_at is null or i.created_at <= p_at + interval '5 minutes')
       and i.amount <> round(i.amount, 2)
       and abs(i.amount - amt) <= 2
       and (i.amount - amt) = round(i.amount - amt, 2);
    if coalesce(array_length(ids, 1), 0) = 1 then iid := ids[1]; end if;
  end if;

  if iid is null then return null; end if;
  perform public.apply_invoice(iid, p_tx);
  update public.payment_transfers set invoice_id = iid where id = tid;
  return iid;
end;
$$;
revoke execute on function public.pay_record_transfer(text, text, text, int, text, text, numeric, timestamptz) from public, anon, authenticated;
grant execute on function public.pay_record_transfer(text, text, text, int, text, text, numeric, timestamptz) to service_role;
