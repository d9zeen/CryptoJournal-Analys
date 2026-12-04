-- 0031: допуск «биржа удержала комиссию» — не больше 1 USDT / USDC (в 0030 было 2).
-- Проверка безопасности 03.12.2026: допуском мог пользоваться любой — нарочно переводить на 2 меньше (тот же хвост),
-- и тариф включался: Pro за месяц за 10 вместо 12. Комиссия бирж за вывод USDT / USDC обычно не больше ~1, поэтому
-- честные оплаты по-прежнему проходят сами; не хватает больше 1 — перевод ждёт админа («Переводы без счёта» → «Привязать»).
-- Остальное — как в 0030 (точная сумма, один подходящий счёт, перевод не засчитывается дважды).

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

  -- 2) биржа удержала комиссию: тот же хвост, разница — целые центы, не больше 1 (0031: было 2); только если такой счёт один
  if iid is null then
    select array_agg(i.id) into ids from public.payment_invoices i
     where i.network = p_network and i.token = p_token and i.status = 'pending'
       and lower(i.address) = lower(p_to)
       and i.expires_at > coalesce(p_at, now()) - interval '2 hours'
       and (p_at is null or i.created_at <= p_at + interval '5 minutes')
       and i.amount <> round(i.amount, 2)
       and abs(i.amount - amt) <= 1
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
