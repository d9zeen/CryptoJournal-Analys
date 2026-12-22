-- =====================================================================
-- 0040 — удалённая сделка не возвращается с биржи (аудит 22.12.2026).
-- Синхронизация каждый раз перечитывает последние дни (Bybit — 2 дня, опционы — 30 дней, Polymarket — всю историю):
-- удалил сделку в дневнике — она приходила снова, потому что база не помнила, что её удалили.
--  * deleted_trades — номера удалённых сделок биржи; пишет только триггер при удалении, хозяин может читать (нужно синхронизации в браузере);
--  * синхронизация такие номера пропускает (lib/sync/run.ts, deletedIds). Загрузка файла — нет: файл человек выбирает сам;
--  * подключил биржу заново — память очищается у того, что стирали целиком: сделок этой биржи в дневнике не осталось («Начать с нуля»)
--    или отменили весь импорт. Иначе история не загрузилась бы. Удалённые по одной так и не вернутся (ключ Bybit меняют каждые 90 дней).
--
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run. Один раз. Применить ДО выкладки сайта и sync-worker.
-- =====================================================================

create table public.deleted_trades (
  user_id     uuid not null references auth.users (id) on delete cascade,
  exchange    text not null,
  external_id text not null,
  import_id   uuid,                                  -- из какой загрузки была сделка (без внешнего ключа: загрузку тоже могут удалить)
  deleted_at  timestamptz not null default now(),
  primary key (user_id, exchange, external_id)
);

alter table public.deleted_trades enable row level security;
create policy deleted_trades_select on public.deleted_trades for select to authenticated using (user_id = (select auth.uid()));
create policy deleted_trades_mfa on public.deleted_trades
  as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
revoke all on public.deleted_trades from anon, authenticated;
grant select on public.deleted_trades to authenticated, service_role;

-- Запомнить удалённые. Один раз на запрос: «Начать с нуля» удаляет тысячи строк сразу.
-- Удаляют сам аккаунт — пользователя уже нет, запоминать нечего. Больше 100 000 на человека не храним (как и сделок, 0004).
create or replace function public.remember_deleted_trades()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.deleted_trades (user_id, exchange, external_id, import_id)
  select g.user_id, g.exchange, g.external_id, g.import_id
    from gone g
    join auth.users u on u.id = g.user_id
    left join (
      select d.user_id, count(*) as n
        from public.deleted_trades d
       where d.user_id in (select x.user_id from gone x)
       group by d.user_id
    ) c on c.user_id = g.user_id
   where g.external_id is not null
     and coalesce(c.n, 0) < 100000
  on conflict (user_id, exchange, external_id)
    do update set deleted_at = now(), import_id = excluded.import_id;
  return null;
end;
$$;
revoke execute on function public.remember_deleted_trades() from public, anon, authenticated;

create trigger trades_remember_deleted after delete on public.trades
  referencing old table as gone
  for each statement execute function public.remember_deleted_trades();

-- Биржу подключили заново: стёртое целиком (вся биржа или весь импорт) снова можно загрузить
create or replace function public.forget_deleted_on_connect()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.deleted_trades d
   where d.user_id = new.user_id
     and d.exchange = new.exchange
     and (
       not exists (select 1 from public.trades t where t.user_id = new.user_id and t.exchange = new.exchange)
       or not exists (select 1 from public.imports i where i.id = d.import_id)
     );
  return null;
end;
$$;
revoke execute on function public.forget_deleted_on_connect() from public, anon, authenticated;

create trigger exchange_connections_forget_deleted after insert on public.exchange_connections
  for each row execute function public.forget_deleted_on_connect();
