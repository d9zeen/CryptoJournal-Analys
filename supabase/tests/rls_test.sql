-- Тесты безопасности и бизнес-правил схемы. Запуск: scripts/test-db.sh
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null

create function pg_temp.expect_error(q text, pattern text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'ОЖИДАЛАСЬ ОШИБКА (%), но запрос прошёл: %', pattern, q;
exception when others then
  if sqlerrm !~* pattern then
    raise exception 'Не та ошибка. Ждали %, получили: %', pattern, sqlerrm;
  end if;
end $$;

create function pg_temp.check(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'ПРОВАЛ: %', msg; end if;
  raise notice 'ok — %', msg;
end $$;


-- Два пользователя
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a@test', '{"timezone":"Europe/Moscow"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b@test', '{"timezone":"Not/AZone"}');

select pg_temp.check((select timezone from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'Europe/Moscow', 'профиль создан с часовым поясом из регистрации');
select pg_temp.check((select timezone from profiles where id = 'bbbbbbbb-0000-0000-0000-000000000002') = 'UTC', 'неверный часовой пояс → UTC');
select pg_temp.check((select count(*) from setups where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 6, 'созданы стартовые сетапы');
select pg_temp.check((select count(*) from mistake_tags where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 10, 'созданы стартовые теги ошибок');
select pg_temp.check((select count(*) from emotions where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 8, 'созданы стартовые эмоции');
-- Пробный период (0016): новый пользователь — 7 дней Pro Plus
select pg_temp.check((select plan = 'pro_plus' and plan_trial and plan_until between now() + interval '6 days 23 hours' and now() + interval '7 days 1 minute'
  from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'новый пользователь получает пробный Pro Plus на 7 дней');
select pg_temp.check(effective_plan('aaaaaaaa-0000-0000-0000-000000000001') = 'pro_plus', 'во время пробного периода тариф — Pro Plus');
-- пробный период закончился → Basic, ничего чистить не нужно
update profiles set plan_until = now() - interval '1 second';
select pg_temp.check(effective_plan('aaaaaaaa-0000-0000-0000-000000000001') = 'free' and effective_plan('bbbbbbbb-0000-0000-0000-000000000002') = 'free', 'после 7 дней пробного — сам Basic');
update profiles set plan = 'free', plan_until = null, plan_trial = false;

-- Сделка пользователя B (от его имени)
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
insert into trades (id, exchange, symbol, side, entry_at, entry_price, size_usd)
values ('bbbbbbbb-1111-0000-0000-000000000000', 'bybit', 'ETHUSDT', 'short', now(), 3000, 500);
insert into storage.objects (bucket_id, name) values ('screenshots', 'bbbbbbbb-0000-0000-0000-000000000002/bbbbbbbb-1111-0000-0000-000000000000/x.webp');

-- Дальше работаем как A
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';

select pg_temp.check((select count(*) from profiles) = 1, 'A видит только свой профиль');
select pg_temp.check((select count(*) from trades) = 0, 'A не видит сделки B');
select pg_temp.check((select count(*) from setups) = 6, 'A видит только свои сетапы');
select pg_temp.check((select count(*) from storage.objects) = 0, 'A не видит скриншоты B');

select pg_temp.expect_error($$update profiles set plan = 'pro'$$, 'permission denied');
select pg_temp.check(true, 'A не может сам включить себе Pro');
select pg_temp.expect_error($$update profiles set plan_until = now() + interval '1 year'$$, 'permission denied');
select pg_temp.check(true, 'A не может продлить Pro');
select pg_temp.expect_error($$update profiles set plan_trial = true$$, 'permission denied');
select pg_temp.check(true, 'A не может сам включить пробный период');
update profiles set timezone = 'Asia/Almaty', starting_balance = 1000;
select pg_temp.check((select timezone from profiles) = 'Asia/Almaty', 'A меняет часовой пояс и депозит');
select pg_temp.expect_error($$update profiles set timezone = 'Mars/Base'$$, 'check constraint');
select pg_temp.check(true, 'несуществующий часовой пояс отклоняется');
-- 0028: «Настройки → Торговля» — свои поля менять можно, мусор — нет, чужой профиль — нет
update profiles set risk_unit = 'usd', risk_per_trade = 50, daily_loss_limit = 150, fee_maker = 0.02, fee_taker = 0.055, fee_entry = 'maker', fee_exit = 'taker', default_exchange = 'bybit', default_leverage = 10;
select pg_temp.check((select risk_per_trade = 50 and fee_taker = 0.055 and default_exchange = 'bybit' and default_leverage = 10 from profiles), 'A сохраняет настройки торговли');
select pg_temp.expect_error($$update profiles set risk_unit = 'pct', risk_per_trade = 150$$, 'profiles_risk_pct_range');
select pg_temp.check(true, 'риск больше 100 % депозита отклоняется');
select pg_temp.expect_error($$update profiles set fee_taker = 7$$, 'check constraint');
select pg_temp.check(true, 'комиссия больше 5 % отклоняется');
select pg_temp.expect_error($$update profiles set fee_entry = 'market'$$, 'check constraint');
select pg_temp.check(true, 'неизвестный тип ордера отклоняется');
select pg_temp.expect_error($$update profiles set default_leverage = 0$$, 'check constraint');
select pg_temp.check(true, 'плечо меньше 1 отклоняется');
select pg_temp.expect_error($$update profiles set default_exchange = 'Bybit; drop'$$, 'check constraint');
select pg_temp.check(true, 'биржа — только код из букв и цифр');
select pg_temp.expect_error($$update profiles set risk_per_trade = -1$$, 'check constraint');
select pg_temp.check(true, 'отрицательный риск отклоняется');
update profiles set risk_per_trade = 77 where id = 'bbbbbbbb-0000-0000-0000-000000000002';
reset role;
select pg_temp.check((select risk_per_trade from profiles where id = 'bbbbbbbb-0000-0000-0000-000000000002') is null, 'A не меняет настройки торговли B');
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
update profiles set risk_unit = 'pct', risk_per_trade = null, daily_loss_limit = null, fee_maker = null, fee_taker = null, fee_entry = 'taker', fee_exit = 'taker', default_exchange = null, default_leverage = null;
-- 0039: правила риска, безубыток, стоп и тейк — свои менять можно, мусор — нет
update profiles set breakeven_usd = 5, max_loss_per_trade = 2, max_leverage = 10, default_stop_pct = 2, default_take_pct = 4;
select pg_temp.check((select breakeven_usd = 5 and max_loss_per_trade = 2 and max_leverage = 10 and default_stop_pct = 2 and default_take_pct = 4 from profiles), '0039: A сохраняет правила риска и стоп / тейк');
select pg_temp.expect_error($$update profiles set max_loss_per_trade = 150$$, 'profiles_max_loss_pct_range');
select pg_temp.expect_error($$update profiles set breakeven_usd = -1$$, 'check constraint');
select pg_temp.expect_error($$update profiles set max_leverage = 0$$, 'check constraint');
select pg_temp.expect_error($$update profiles set default_stop_pct = 100$$, 'check constraint');
select pg_temp.expect_error($$update profiles set default_take_pct = 0$$, 'check constraint');
select pg_temp.check(true, '0039: неверные значения отклоняются');
update profiles set breakeven_usd = 9 where id = 'bbbbbbbb-0000-0000-0000-000000000002';
reset role;
select pg_temp.check((select breakeven_usd from profiles where id = 'bbbbbbbb-0000-0000-0000-000000000002') is null, '0039: A не меняет правила B');
set role authenticated;
update profiles set breakeven_usd = null, max_loss_per_trade = null, max_leverage = null, default_stop_pct = null, default_take_pct = null;

-- 0039: комиссия к старым сделкам — всё в savepoint, данные теста не меняются
begin;
select pg_temp.check((select apply_default_fees(false)) = 0, '0039: ставки не заданы — ничего не меняем');
update profiles set fee_maker = 0.02, fee_taker = 0.05, fee_entry = 'taker', fee_exit = 'taker';
reset role;
insert into trades (id, user_id, exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, fee, pnl, pnl_manual, stop_loss, r_multiple, source, market_type) values
  -- лонг 100 → 110 на 1000 $: +100 $, стоп 95 (риск 50 $)
  ('cccccccc-0039-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'AUSDT', 'long',  now() - interval '1 day', now(), 100, 110, 1000, 0, 100, false, 95, 2, 'manual', 'linear'),
  -- шорт 100 → 90 из файла: +100 $
  ('cccccccc-0039-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'BUSDT', 'short', now() - interval '1 day', now(), 100, 90, 1000, 0, 100, false, null, null, 'import', 'linear'),
  -- комиссия уже есть
  ('cccccccc-0039-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'CUSDT', 'long',  now() - interval '1 day', now(), 100, 110, 1000, 2, 98, false, null, null, 'manual', 'linear'),
  -- комиссия уже вычтена из PnL (в файле колонки комиссии не было)
  ('cccccccc-0039-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'DUSDT', 'long',  now() - interval '1 day', now(), 100, 110, 1000, 0, 98.9, false, null, null, 'import', 'linear'),
  -- PnL поправлен руками
  ('cccccccc-0039-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'EUSDT', 'long',  now() - interval '1 day', now(), 100, 110, 1000, 0, 100, true, null, null, 'manual', 'linear'),
  -- открытая
  ('cccccccc-0039-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'FUSDT', 'long',  now() - interval '1 day', null, 100, null, 1000, 0, null, false, null, null, 'manual', 'linear'),
  -- чужая
  ('cccccccc-0039-0000-0000-000000000007', 'bbbbbbbb-0000-0000-0000-000000000002', 'okx', 'GUSDT', 'long',  now() - interval '1 day', now(), 100, 110, 1000, 0, 100, false, null, null, 'manual', 'linear');
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select apply_default_fees(true) as dry_n \gset
select pg_temp.check((select fee = 0 and pnl = 100 from trades where id = 'cccccccc-0039-0000-0000-000000000001'), '0039: подсчёт ничего не меняет');
select pg_temp.check((select apply_default_fees(false)) = :dry_n and :dry_n >= 2, '0039: меняем ровно столько, сколько посчитали');
select pg_temp.check((select fee = 1 and pnl = 99 and r_multiple = 1.98 from trades where id = 'cccccccc-0039-0000-0000-000000000001'), '0039: комиссия, PnL и R пересчитаны');
select pg_temp.check((select fee = 1 and pnl = 99 and r_multiple is null from trades where id = 'cccccccc-0039-0000-0000-000000000002'), '0039: шорт из файла — тоже');
select pg_temp.check((select bool_and((fee, pnl) in ((2, 98), (0, 98.9), (0, 100))) from trades where id in
  ('cccccccc-0039-0000-0000-000000000003', 'cccccccc-0039-0000-0000-000000000004', 'cccccccc-0039-0000-0000-000000000005')), '0039: где комиссия есть, уже вычтена или PnL руками — не трогаем');
select pg_temp.check((select apply_default_fees(false)) = 0, '0039: второй раз комиссия не вычитается');
reset role;
select pg_temp.check((select fee = 0 and pnl = 100 from trades where id = 'cccccccc-0039-0000-0000-000000000007'), '0039: чужая сделка не изменилась');
rollback;

-- 0043: заработано до даты — только свои закрытые сделки
begin;
reset role;
insert into trades (user_id, exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'PBUSDT', 'long', '2001-01-01', '2001-01-02', 100, 110, 1000, 700),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'PBUSDT', 'long', '2001-01-03', '2001-01-05', 100, 90, 1000, -200),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'okx', 'PBUSDT', 'long', '2001-01-01', '2001-01-02', 100, 110, 1000, 5000);
insert into trades (user_id, exchange, symbol, side, entry_at, entry_price, size_usd) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'PBUSDT', 'long', '2001-01-01', 100, 1000);
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select pnl_before('2001-01-05')) = 700, '0043: заработано до даты — без сделок этой даты, открытых и чужих');
select pg_temp.check((select pnl_before('2001-01-06')) = 500, '0043: убытки вычитаются');
select pg_temp.check((select pnl_before('2000-01-01')) = 0, '0043: сделок раньше не было — ноль');
select pg_temp.check((select pnl_before()) = (select coalesce(sum(pnl), 0) from trades where exit_at is not null), '0043: без даты — за всё время');
rollback;
begin;
set role anon;
select pg_temp.expect_error('select public.pnl_before()', 'permission denied');
rollback;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
-- Палитра (0015): на Basic — три бесплатные, остальные под замком
select pg_temp.expect_error($$update profiles set palette = 'cyan_wine'$$, 'PALETTE_NEEDS_PRO');
select pg_temp.check(true, 'на Basic платную палитру выбрать нельзя');
update profiles set palette = 'sky_coral';
select pg_temp.check((select palette from profiles) = 'sky_coral', 'на Basic бесплатная палитра сохраняется');
-- «Зелёный и серый» и своя пара (0051) — тоже Pro
select pg_temp.expect_error($$update profiles set palette = 'green_grey'$$, 'PALETTE_NEEDS_PRO');
select pg_temp.expect_error($$update profiles set palette = 'own', palette_own = '155-80-50:20-80-50'$$, 'PALETTE_NEEDS_PRO');
select pg_temp.check((select palette = 'sky_coral' and palette_own is null from profiles), 'на Basic новая пара и своя — под замком (0051)');
-- Заметки дня (0017) — функция Pro Plus
select pg_temp.expect_error($$insert into day_notes (day, text) values (current_date, 'план на день')$$, 'PLAN_FEATURE');
select pg_temp.check(true, 'на Basic заметку дня записать нельзя');
update profiles set palette = 'classic';

update trades set note = 'взлом' where id = 'bbbbbbbb-1111-0000-0000-000000000000';
delete from trades where id = 'bbbbbbbb-1111-0000-0000-000000000000';
reset role;
select pg_temp.check((select note is null from trades where id = 'bbbbbbbb-1111-0000-0000-000000000000'), 'A не может изменить или удалить сделку B');
set role authenticated;

select pg_temp.expect_error($$insert into trades (user_id, exchange, symbol, side, entry_at, entry_price, size_usd)
  values ('bbbbbbbb-0000-0000-0000-000000000002', 'bybit', 'BTCUSDT', 'long', now(), 1, 1)$$, 'row-level security');
select pg_temp.check(true, 'A не может создать сделку от имени B');

-- чужой сетап: берём id суперпользователем
reset role;
select id as b_setup from setups where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' limit 1 \gset
select id as b_tag from mistake_tags where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' limit 1 \gset
set role authenticated;
select pg_temp.expect_error(format($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd, setup_id)
  values ('bybit', 'BTCUSDT', 'long', now(), 1, 1, %L)$$, :'b_setup'), 'foreign key');
select pg_temp.check(true, 'нельзя привязать чужой сетап');

-- Правила целостности
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd, pnl)
  values ('bybit', 'BTCUSDT', 'long', now(), 1, 1, 10)$$, 'trades_pnl_only_closed');
select pg_temp.check(true, 'у открытой сделки не может быть PnL');
select pg_temp.expect_error($$insert into trades (exchange, market_type, symbol, side, entry_at, entry_price, size_usd)
  values ('bybit', 'spot', 'BTCUSDT', 'short', now(), 1, 1)$$, 'trades_spot_rules');
select pg_temp.check(true, 'спот short запрещён');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl)
  values ('bybit', 'BTCUSDT', 'long', now(), now() - interval '1 hour', 1, 2, 1, 1)$$, 'trades_exit_after_entry');
select pg_temp.check(true, 'выход раньше входа запрещён');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd)
  values ('bybit', 'btc usdt', 'long', now(), 1, 1)$$, 'check constraint');
select pg_temp.check(true, 'кривой тикер отклоняется');

-- Нормальная сделка + теги + скриншот
insert into trades (id, exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, leverage, fee, pnl, setup_id, emotion_id)
values ('aaaaaaaa-1111-0000-0000-000000000000', 'bybit', 'BTCUSDT', 'long', now() - interval '2 hour', now(), 60000, 61000, 6000, 10, 6, 94,
        (select id from setups order by sort_order limit 1), (select id from emotions order by sort_order limit 1));
insert into trade_mistakes (trade_id, tag_id) select 'aaaaaaaa-1111-0000-0000-000000000000', id from mistake_tags order by sort_order limit 2;
select pg_temp.check((select count(*) from trade_mistakes) = 2, 'теги ошибок привязываются');
select pg_temp.expect_error(format($$insert into trade_mistakes (trade_id, tag_id) values ('aaaaaaaa-1111-0000-0000-000000000000', %L)$$, :'b_tag'), 'foreign key');
select pg_temp.check(true, 'нельзя привязать чужой тег');
select pg_temp.expect_error($$insert into trade_mistakes (trade_id, tag_id, user_id) select 'bbbbbbbb-1111-0000-0000-000000000000', id, 'bbbbbbbb-0000-0000-0000-000000000002' from mistake_tags limit 1$$, 'row-level security|foreign key');
select pg_temp.check(true, 'нельзя повесить тег на чужую сделку');

insert into storage.objects (bucket_id, name) values ('screenshots', 'aaaaaaaa-0000-0000-0000-000000000001/aaaaaaaa-1111-0000-0000-000000000000/1.webp');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name) values ('screenshots', 'bbbbbbbb-0000-0000-0000-000000000002/bbbbbbbb-1111-0000-0000-000000000000/evil.webp')$$, 'row-level security');
select pg_temp.check(true, 'нельзя загрузить файл в папку другого пользователя');

-- Удаление сетапа не удаляет сделку
delete from setups where id = (select setup_id from trades where id = 'aaaaaaaa-1111-0000-0000-000000000000');
select pg_temp.check((select setup_id is null and user_id is not null from trades where id = 'aaaaaaaa-1111-0000-0000-000000000000'), 'удаление сетапа обнуляет ссылку, сделка остаётся');

-- Лимит Basic (Free): 50 в месяц (1 уже создана)
select pg_temp.check((select trade_limit = 50 and plan = 'free' from get_my_usage()), 'на Basic лимит 50 сделок в месяц');
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd)
select 'bybit', 'SOLUSDT', 'long', now(), 150, 100 from generate_series(1, 49);
select pg_temp.check((select trades_created from get_my_usage()) = 50, 'счётчик: 50 сделок за месяц');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('bybit', 'SOLUSDT', 'long', now(), 150, 100)$$, 'FREE_LIMIT_REACHED');
select pg_temp.check(true, '51-я сделка на Basic отклоняется');
delete from trades where symbol = 'SOLUSDT' and ctid = (select min(ctid) from trades where symbol = 'SOLUSDT');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('bybit', 'SOLUSDT', 'long', now(), 150, 100)$$, 'FREE_LIMIT_REACHED');
select pg_temp.check(true, 'удаление сделки не возвращает лимит');
select pg_temp.expect_error($$update usage_counters set trades_created = 0$$, 'permission denied');
select pg_temp.check(true, 'счётчик нельзя сбросить из браузера');
select pg_temp.expect_error($$select effective_plan('bbbbbbbb-0000-0000-0000-000000000002')$$, 'permission denied');
select pg_temp.check(true, 'нельзя подсмотреть тариф другого пользователя');

-- Pro (выдаёт админ)
reset role;
update profiles set plan = 'pro', plan_until = now() + interval '30 days' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
set role authenticated;
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('okx', 'SOLUSDT', 'long', now(), 150, 100);
select pg_temp.check((select trade_limit is null and plan = 'pro' from get_my_usage()), 'на Pro сделки без лимита (51-я прошла)');
update profiles set palette = 'cyan_wine';
select pg_temp.check((select palette from profiles) = 'cyan_wine', 'на Pro палитру выбрать можно');
select pg_temp.expect_error($$insert into day_notes (day, text) values (current_date, 'план на день')$$, 'PLAN_FEATURE');
select pg_temp.check(true, 'на Pro заметку дня записать нельзя (только Pro Plus)');
select pg_temp.expect_error($$update profiles set palette = 'rainbow'$$, 'check constraint');
select pg_temp.check(true, 'неизвестная палитра отклоняется и на Pro');
update profiles set palette = 'green_grey';
update profiles set palette = 'tone_grey';
update profiles set palette = 'quiet';
select pg_temp.expect_error($$update profiles set palette = 'own'$$, 'profiles_palette_own_set');
select pg_temp.expect_error($$update profiles set palette_own = 'red;}'$$, 'check constraint');
update profiles set palette = 'own', palette_own = '155-80-50:20-80-50';
select pg_temp.check((select palette = 'own' and palette_own = '155-80-50:20-80-50' from profiles), 'на Pro своя пара сохраняется, мусор — нет (0051)');
update profiles set palette = 'cyan_wine';
select pg_temp.check((select palette_own is not null from profiles), 'выбрал готовую пару — своя не потерялась (0051)');
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd)
select 'okx', 'SOLUSDT', 'long', now(), 150, 100 from generate_series(1, 19);
select pg_temp.check((select trades_created from get_my_usage()) = 70, 'на Pro счётчик идёт дальше 50');

-- Pro Plus — без лимита
reset role;
update profiles set plan = 'pro_plus', plan_until = now() + interval '30 days' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
set role authenticated;
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('okx', 'SOLUSDT', 'long', now(), 150, 100);
select pg_temp.check((select trade_limit is null and plan = 'pro_plus' from get_my_usage()), 'на Pro Plus лимита нет');

-- Заметки дня на Pro Plus
insert into day_notes (day, text) values ('2026-11-10', 'план: только пробои');
select pg_temp.check((select count(*) from day_notes where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1, 'на Pro Plus заметка дня записывается (user_id — свой сам)');
insert into day_notes (day, text) values ('2026-11-10', 'итог: два стопа') on conflict (user_id, day) do update set text = excluded.text;
select pg_temp.check((select text from day_notes where day = '2026-11-10') = 'итог: два стопа', 'одна заметка на день: повторная запись обновляет её');
select pg_temp.expect_error($$insert into day_notes (day, text) values ('2026-11-11', repeat('x', 2001))$$, 'check constraint');
select pg_temp.check(true, 'заметка длиннее 2000 символов отклоняется');
reset role;
update profiles set plan = 'pro_plus', plan_until = now() + interval '30 days' where id = 'bbbbbbbb-0000-0000-0000-000000000002';
set role authenticated;
select pg_temp.expect_error($$insert into day_notes (user_id, day, text) values ('bbbbbbbb-0000-0000-0000-000000000002', '2026-11-12', 'чужая')$$, 'row-level security');
select pg_temp.check(true, 'нельзя записать заметку от имени другого');
-- B не видит и не меняет заметку A
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from day_notes) = 0, 'B не видит заметки A');
update day_notes set text = 'взлом';
delete from day_notes;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select text from day_notes where day = '2026-11-10') = 'итог: два стопа', 'B не может изменить или удалить заметку A');
reset role;
update profiles set plan = 'free', plan_until = null where id = 'bbbbbbbb-0000-0000-0000-000000000002';
set role authenticated;
set role anon;
select pg_temp.expect_error($$select * from public.day_notes$$, 'permission denied');
set role authenticated;
select pg_temp.check(true, 'anon не читает заметки');

-- Импорт CSV (этап 4). Делаем на Pro Plus, чтобы не упираться в лимит.
insert into imports (id, exchange, filename, rows_total) values ('aaaaaaaa-2222-0000-0000-000000000000', 'bybit', 'closed_pnl.csv', 2);
insert into trades (exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, fee, pnl, source, import_id, external_id) values
  ('bybit', 'BTCUSDT', 'long',  now() - interval '1 hour', now(), 60000, 61000, 600,  0.66, 9.34, 'import', 'aaaaaaaa-2222-0000-0000-000000000000', 'o:a1'),
  ('bybit', 'ETHUSDT', 'short', now() - interval '1 hour', now(), 3000,  2900,  3000, 0.5,  99.5, 'import', 'aaaaaaaa-2222-0000-0000-000000000000', 'o:a2');
select pg_temp.check((select count(*) from trades where import_id = 'aaaaaaaa-2222-0000-0000-000000000000') = 2, 'импорт: сделки привязаны к записи импорта');
select trades_created as used_before from get_my_usage() \gset
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl, source, external_id)
  values ('bybit', 'BTCUSDT', 'long', now() - interval '1 hour', now(), 60000, 61000, 600, 9.34, 'import', 'o:a1')$$, 'duplicate key');
select pg_temp.check((select trades_created from get_my_usage()) = :used_before, 'повторный импорт той же сделки отклоняется и не расходует лимит');
insert into trades (exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl, source, external_id)
  values ('okx', 'BTCUSDT', 'long', now() - interval '1 hour', now(), 60000, 61000, 600, 10, 'import', 'o:a1');
select pg_temp.check(true, 'тот же id сделки на другой бирже — не дубль');
reset role;
insert into imports (id, user_id, exchange) values ('bbbbbbbb-2222-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002', 'bybit');
set role authenticated;
select pg_temp.check((select count(*) from imports) = 1, 'A видит только свои импорты');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd, import_id)
  values ('bybit', 'BTCUSDT', 'long', now(), 1, 1, 'bbbbbbbb-2222-0000-0000-000000000000')$$, 'foreign key');
select pg_temp.check(true, 'нельзя привязать сделку к чужому импорту');
-- Отмена импорта: удалить его сделки, затем запись
delete from trades where import_id = 'aaaaaaaa-2222-0000-0000-000000000000';
delete from imports where id = 'aaaaaaaa-2222-0000-0000-000000000000';
select pg_temp.check((select count(*) from trades where source = 'import') = 1 and (select count(*) from imports) = 0, 'отмена импорта удаляет только его сделки');
reset role;
update profiles set plan_until = now() - interval '1 day' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
set role authenticated;
select pg_temp.check((select plan = 'free' from get_my_usage()), 'истёкший Pro Plus = Free');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('okx', 'SOLUSDT', 'long', now(), 150, 100)$$, 'FREE_LIMIT_REACHED');
select pg_temp.check(true, 'после окончания Pro снова действует лимит');

-- Аноним
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect_error($$select * from trades$$, 'permission denied');
select pg_temp.check(true, 'аноним не имеет доступа к сделкам');
select pg_temp.expect_error($$select * from profiles$$, 'permission denied');
select pg_temp.check(true, 'аноним не имеет доступа к профилям');
select pg_temp.check((select count(*) from storage.objects) = 0, 'аноним не видит скриншоты');

-- Усиление защиты (0004)
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
set request.jwt.claims = '{"aal":"aal1"}';
select pg_temp.expect_error($$truncate trades$$, 'permission denied');
select pg_temp.check(true, 'TRUNCATE (обходит RLS) запрещён');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name) values ('screenshots', 'aaaaaaaa-0000-0000-0000-000000000001/x.webp')$$, 'row-level security');
select pg_temp.check(true, 'файл только в папку сделки {user}/{trade}/');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name) values ('screenshots', 'aaaaaaaa-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000000/x.webp')$$, 'row-level security');
select pg_temp.check(true, 'файл нельзя загрузить к несуществующей сделке');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name) values ('screenshots', 'aaaaaaaa-0000-0000-0000-000000000001/bbbbbbbb-1111-0000-0000-000000000000/x.webp')$$, 'row-level security');
select pg_temp.check(true, 'файл нельзя прикрепить к чужой сделке через свою папку');
reset role;
select id as a_trade from trades where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' order by created_at limit 1 \gset
set role authenticated;
insert into storage.objects (bucket_id, name)
select 'screenshots', 'aaaaaaaa-0000-0000-0000-000000000001/' || :'a_trade' || '/f' || g || '.webp' from generate_series(1, 20) g;
select pg_temp.expect_error(format($$insert into storage.objects (bucket_id, name) values ('screenshots', 'aaaaaaaa-0000-0000-0000-000000000001/%s/f21.webp')$$, :'a_trade'), 'row-level security');
select pg_temp.check(true, 'не больше 20 файлов на сделку');
update storage.objects set name = name || '.x' where name like 'aaaaaaaa-0000-0000-0000-000000000001/%';
reset role;
select pg_temp.check((select count(*) from storage.objects where name like '%.x') = 0, 'файлы нельзя перезаписать / переименовать');
delete from storage.objects where name like 'aaaaaaaa-0000-0000-0000-000000000001/' || :'a_trade' || '/f%';
set role authenticated;
select pg_temp.expect_error($$insert into imports (exchange) values ('../../etc')$$, 'imports_exchange_format');
select pg_temp.check(true, 'журнал импортов проверяет данные');
insert into emotions (name) select 'e' || g from generate_series(1, 92) g;
select pg_temp.expect_error($$insert into emotions (name) values ('лишняя')$$, 'ROW_LIMIT_REACHED');
select pg_temp.check(true, 'не больше 100 эмоций (и сетапов, тегов) у пользователя');
delete from emotions where name ~ '^e\d+$';
select pg_temp.expect_error($$select plan_trade_limit('free')$$, 'permission denied');
select pg_temp.check(true, 'служебные функции снаружи не вызываются');

-- 2FA: включённый второй фактор без подтверждения кодом закрывает все данные
reset role;
insert into auth.mfa_factors (user_id, status) values ('aaaaaaaa-0000-0000-0000-000000000001', 'verified');
set role authenticated;
select pg_temp.check((select count(*) from trades) = 0 and (select count(*) from profiles) = 0 and (select count(*) from setups) = 0, '2FA включена, вход без кода (aal1) — данных не видно');
select pg_temp.expect_error($$insert into setups (name) values ('взлом')$$, 'row-level security');
select pg_temp.check(true, '2FA включена, без кода — записать нельзя');
select pg_temp.expect_error($$select delete_my_account()$$, 'MFA_REQUIRED');
select pg_temp.check(true, '2FA включена, без кода — удалить аккаунт нельзя');
set request.jwt.claims = '{"aal":"aal2"}';
select pg_temp.check((select count(*) from trades) > 0 and (select count(*) from profiles) = 1, 'после подтверждения кодом (aal2) — всё доступно');
reset role;
delete from auth.mfa_factors;
set request.jwt.claims = '';

-- Несколько скриншотов на сделку (0003); лимит по тарифу (0016): Basic — 2, Pro — 10
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
insert into trade_screenshots (trade_id, path) values
  ('bbbbbbbb-1111-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002/bbbbbbbb-1111-0000-0000-000000000000/1.webp'),
  ('bbbbbbbb-1111-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002/bbbbbbbb-1111-0000-0000-000000000000/2.webp');
select pg_temp.check((select count(*) from trade_screenshots) = 2, 'B прикрепляет несколько скриншотов к своей сделке');
select pg_temp.expect_error($$insert into trade_screenshots (trade_id, path) values ('bbbbbbbb-1111-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002/bbbbbbbb-1111-0000-0000-000000000000/3.webp')$$, 'SCREENSHOT_LIMIT_REACHED');
select pg_temp.check(true, 'на Basic третий скриншот к сделке не прикрепить');
reset role;
update profiles set plan = 'pro', plan_until = null where id = 'bbbbbbbb-0000-0000-0000-000000000002';
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.expect_error($$insert into trade_screenshots (trade_id, path) values ('bbbbbbbb-1111-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000001/x.webp')$$, 'trade_screenshots_path_owner');
select pg_temp.check(true, 'путь скриншота должен быть в своей папке');
insert into trade_screenshots (trade_id, path)
select 'bbbbbbbb-1111-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002/bbbbbbbb-1111-0000-0000-000000000000/n' || g || '.webp' from generate_series(3, 10) g;
select pg_temp.expect_error($$insert into trade_screenshots (trade_id, path) values ('bbbbbbbb-1111-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002/bbbbbbbb-1111-0000-0000-000000000000/11.webp')$$, 'SCREENSHOT_LIMIT_REACHED');
select pg_temp.check(true, 'на Pro не больше 10 скриншотов на сделку');
reset role;
update profiles set plan = 'free', plan_until = null where id = 'bbbbbbbb-0000-0000-0000-000000000002';
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select count(*) from trade_screenshots) = 0, 'A не видит скриншоты B');
select pg_temp.expect_error($$insert into trade_screenshots (trade_id, path) values ('bbbbbbbb-1111-0000-0000-000000000000', 'aaaaaaaa-0000-0000-0000-000000000001/y.webp')$$, 'foreign key|row-level security');
select pg_temp.check(true, 'A не может прикрепить скриншот к сделке B');
delete from trade_screenshots;
reset role;
select pg_temp.check((select count(*) from trade_screenshots) = 10, 'A не может удалить скриншоты B');
delete from trades where id = 'bbbbbbbb-1111-0000-0000-000000000000';
select pg_temp.check((select count(*) from trade_screenshots) = 0, 'удаление сделки удаляет записи её скриншотов');
insert into trades (id, user_id, exchange, symbol, side, entry_at, entry_price, size_usd)
values ('bbbbbbbb-1111-0000-0000-000000000000', 'bbbbbbbb-0000-0000-0000-000000000002', 'bybit', 'ETHUSDT', 'short', now(), 3000, 500);

-- Удаление своего аккаунта (0002)
reset role;
insert into auth.users (id, email) values ('cccccccc-0000-0000-0000-000000000003', 'c@test');
set role authenticated;
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('bybit', 'BTCUSDT', 'long', now(), 1, 1);
select pg_temp.check((select count(*) from setups) = 6 and (select count(*) from trades) = 1, 'C создан со своими данными');
select delete_my_account();
reset role;
select pg_temp.check(not exists (select 1 from auth.users where id = 'cccccccc-0000-0000-0000-000000000003')
  and not exists (select 1 from profiles where id = 'cccccccc-0000-0000-0000-000000000003')
  and not exists (select 1 from trades where user_id = 'cccccccc-0000-0000-0000-000000000003')
  and not exists (select 1 from setups where user_id = 'cccccccc-0000-0000-0000-000000000003')
  and not exists (select 1 from usage_counters where user_id = 'cccccccc-0000-0000-0000-000000000003'), 'delete_my_account удаляет пользователя и все его данные');
select pg_temp.check(exists (select 1 from auth.users where id = 'bbbbbbbb-0000-0000-0000-000000000002')
  and exists (select 1 from trades where user_id = 'bbbbbbbb-0000-0000-0000-000000000002'), 'чужие данные при этом не тронуты');
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect_error($$select delete_my_account()$$, 'permission denied');
select pg_temp.check(true, 'аноним не может вызвать delete_my_account');
set role authenticated;
select pg_temp.expect_error($$select delete_my_account()$$, 'NOT_AUTHENTICATED');
select pg_temp.check(true, 'без входа delete_my_account ничего не удаляет');
reset role;

-- Админка (0005, 0014, 0016, 0029)
reset role;
-- Ловим именно отказ базы. Успешный вызов, другая ошибка или пустой ответ провалят тест.
create function pg_temp.check_admin_denied() returns void language plpgsql as $$
declare
  q text;
begin
  if public.is_admin() is not false then raise exception 'Ожидался отказ is_admin'; end if;
  foreach q in array array[
    'select * from public.admin_list_users()',
    'select public.admin_set_plan(auth.uid(), ''pro'', null)',
    'select public.admin_reset_usage(auth.uid())',
    'select public.admin_set_admin(auth.uid(), true)',
    'select public.admin_list_payments()',
    'select public.admin_set_payment_settings(null, null, false)',
    'select public.admin_attach_transfer(null, null)',
    'select * from public.admin_list_reports()',
    'select public.admin_set_report_status(gen_random_uuid(), ''solved'')'
  ] loop
    begin
      execute q;
      raise exception 'Разрешён вызов %', q;
    exception when insufficient_privilege then
      if sqlerrm <> 'NOT_ADMIN' then raise; end if;
    end;
  end loop;
end $$;

insert into admins (user_id) values ('aaaaaaaa-0000-0000-0000-000000000001');
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check_admin_denied();
select pg_temp.check(true, 'обычному пользователю закрыты все девять admin-функций');
select pg_temp.expect_error($$insert into admins (user_id) values ('bbbbbbbb-0000-0000-0000-000000000002')$$, 'permission denied');
select pg_temp.check(true, 'добавить себя в админы из браузера нельзя');
select pg_temp.check((select count(*) from admins) = 0, 'B не видит список админов');

set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check(is_admin(), 'A — админ');
select pg_temp.check((select count(*) from admins) = 1, 'админ видит только свою строку в admins');
select pg_temp.check((select count(*) from admin_list_users()) >= 2, 'админ видит всех пользователей');
select pg_temp.check((select trades_total from admin_list_users() where id = 'bbbbbbbb-0000-0000-0000-000000000002') >= 1, 'в списке видно число сделок');
select admin_set_plan('bbbbbbbb-0000-0000-0000-000000000002', 'pro', now() + interval '30 days');
select pg_temp.check((select effective_plan from admin_list_users() where id = 'bbbbbbbb-0000-0000-0000-000000000002') = 'pro', 'админ выдал Pro на 30 дней');
select admin_set_plan('bbbbbbbb-0000-0000-0000-000000000002', 'free', now());
reset role;
select pg_temp.check((select plan = 'free' and plan_until is null from profiles where id = 'bbbbbbbb-0000-0000-0000-000000000002'), 'админ снял Pro, дата очищена');
select pg_temp.check((select trades_created from usage_counters where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' and month = (date_trunc('month', now() at time zone 'utc'))::date) >= 1, 'у B есть счётчик лимита');
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select admin_reset_usage('bbbbbbbb-0000-0000-0000-000000000002');
reset role;
select pg_temp.check((select trades_created from usage_counters where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' and month = (date_trunc('month', now() at time zone 'utc'))::date) = 0, 'админ сбросил лимит B');

-- Выдача админки на сайте (0014)
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.expect_error($$select admin_set_admin('bbbbbbbb-0000-0000-0000-000000000002', true)$$, 'NOT_ADMIN');
select pg_temp.check(true, 'не-админ не может сделать себя админом');
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.expect_error($$select admin_set_admin('aaaaaaaa-0000-0000-0000-000000000001', false)$$, 'CANNOT_REMOVE_SELF');
select pg_temp.check(true, 'админ не может снять админку с себя');
select admin_set_admin('bbbbbbbb-0000-0000-0000-000000000002', true);
select pg_temp.check((select is_admin from admin_list_users() where id = 'bbbbbbbb-0000-0000-0000-000000000002'), 'админ выдал админку B');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check(is_admin(), 'B теперь админ');
select admin_set_admin('aaaaaaaa-0000-0000-0000-000000000001', false);
select pg_temp.check((select count(*) from admins) = 1, 'B снял админку с A');
select pg_temp.expect_error($$select admin_set_admin('bbbbbbbb-0000-0000-0000-000000000002', false)$$, 'CANNOT_REMOVE_SELF');
select pg_temp.check(true, 'последний админ не остаётся без доступа');
select admin_set_admin('aaaaaaaa-0000-0000-0000-000000000001', true);
select admin_set_admin('bbbbbbbb-0000-0000-0000-000000000002', true);
select pg_temp.expect_error($$select admin_set_admin('00000000-0000-0000-0000-000000000000', true)$$, 'USER_NOT_FOUND');
select pg_temp.check(true, 'несуществующего пользователя админом не сделать');
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select admin_set_admin('bbbbbbbb-0000-0000-0000-000000000002', false);
select pg_temp.check((select count(*) from admin_list_users() where is_admin) = 1, 'A снял админку с B — снова один админ');
reset role;
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect_error($$select admin_set_admin('bbbbbbbb-0000-0000-0000-000000000002', true)$$, 'permission denied');
select pg_temp.check(true, 'аноним не может выдавать админку');
reset role;

-- Админ без лимитов (0009)
update profiles set plan = 'free', plan_until = null where id = 'aaaaaaaa-0000-0000-0000-000000000001';
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select plan = 'pro_plus' and trade_limit is null from get_my_usage()), 'админ — всегда Pro Plus без лимита, даже если в профиле Free');
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd)
  select 'bybit', 'BTCUSDT', 'long', now(), 100, 10 from generate_series(1, 35);
select pg_temp.check(true, 'админ добавляет сделки сверх лимита Free');
insert into setups (name) select 'Сетап ' || g from generate_series(1, 100) g;
select pg_temp.check((select count(*) from setups) > 100, 'у админа нет потолка на число сетапов');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select plan = 'free' and trade_limit = 50 from get_my_usage()), 'у обычного пользователя лимит Basic остаётся');
reset role;

-- Админ с включённой 2FA — только после ввода кода (aal2)
insert into auth.mfa_factors (user_id, status) values ('aaaaaaaa-0000-0000-0000-000000000001', 'verified');
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check_admin_denied();
select pg_temp.check(true, 'до подтверждения 2FA закрыты все девять admin-функций');
set request.jwt.claims = '{"aal":"aal2"}';
select pg_temp.check(is_admin(), 'после кода 2FA — снова админ');
reset request.jwt.claims;
reset role;
delete from auth.mfa_factors where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';

set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect_error($$select is_admin()$$, 'permission denied');
select pg_temp.check(true, 'аноним не может вызвать функции админки');
reset role;

-- Подключения бирж (0006)
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check(add_exchange_connection('hyperliquid', '0x1111111111111111111111111111111111111111') is not null, 'A подключил кошелёк Hyperliquid');
select pg_temp.check((select api_key from exchange_connections where exchange = 'hyperliquid') = '0x1111111111111111111111111111111111111111', 'адрес кошелька сохранён в нижнем регистре');
select pg_temp.expect_error($$select add_exchange_connection('hyperliquid', '0x123')$$, 'BAD_WALLET');
select pg_temp.check(true, 'неверный адрес кошелька отклоняется');
select pg_temp.expect_error($$select add_exchange_connection('hyperliquid', '0x1111111111111111111111111111111111111111')$$, 'CONNECTION_EXISTS');
select pg_temp.check(true, 'то же подключение дважды не добавить');
select pg_temp.expect_error($$select add_exchange_connection('ftx', 'abcdefgh12', 'secretsecret')$$, 'EXCHANGE_NOT_SUPPORTED');
select pg_temp.check(true, 'неизвестная биржа отклоняется');
select pg_temp.expect_error($$select add_exchange_connection('bybit', 'KEY12345678', null)$$, 'BAD_API_KEY');
select pg_temp.check(true, 'ключ Bybit без секрета не принимается');
select pg_temp.check(add_exchange_connection('bybit', 'KEY12345678', 'SuperSecret123', 'Основной') is not null, 'A подключил Bybit по ключу');
reset role;
select pg_temp.check((select count(*) from vault.secrets where description like 'CryptoJournal: ключ API%') = 1, 'секрет Bybit ушёл в Vault');
select pg_temp.check((select secret_id is not null from exchange_connections where exchange = 'bybit'), 'в подключении — только ссылка на секрет');
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.expect_error($$select secret_id from exchange_connections$$, 'permission denied');
select pg_temp.check(true, 'ссылку на секрет из браузера не прочитать');
select pg_temp.expect_error($$select * from vault.secrets$$, 'permission denied');
select pg_temp.check(true, 'Vault из браузера не прочитать');
select pg_temp.expect_error($$select get_connection_secret((select id from exchange_connections where exchange = 'bybit'))$$, 'permission denied');
select pg_temp.check(true, 'секрет не выдаётся даже владельцу ключа');
select pg_temp.expect_error($$insert into exchange_connections (exchange, api_key) values ('bybit', 'HACKHACKHACK')$$, 'permission denied');
select pg_temp.check(true, 'напрямую подключение не добавить (только через функцию)');
select pg_temp.expect_error($$update exchange_connections set api_key = 'X1234567'$$, 'permission denied');
select pg_temp.check(true, 'напрямую подключение не изменить');
select touch_exchange_connection((select id from exchange_connections where exchange = 'hyperliquid'), '2026-11-01T00:00:00Z', null);
select pg_temp.check((select cursor_at = '2026-11-01T00:00:00Z' and last_sync_at is not null from exchange_connections where exchange = 'hyperliquid'), 'отметка синхронизации сохраняется');

set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from exchange_connections) = 0, 'B не видит подключения A');
select delete_exchange_connection((select id from exchange_connections limit 1));
select touch_exchange_connection('00000000-0000-0000-0000-000000000000', now(), 'x');
reset role;
select pg_temp.check((select count(*) from exchange_connections where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 2, 'B не может удалить подключения A');

select id as bybit_conn from exchange_connections where exchange = 'bybit' \gset
set role service_role;
select pg_temp.check(get_connection_secret(:'bybit_conn') = 'SuperSecret123', 'серверная функция (service_role) получает секрет');
reset role;

-- Синхронизация по расписанию (0007)
select pg_temp.check((select count(*) from vault.secrets where name = 'cj_sync_secret' and length(secret) = 64) = 1, 'секрет вызова sync-worker создан');
select pg_temp.check(dispatch_sync() = 0, 'без адреса проекта в Vault ничего не рассылается');
select vault.create_secret('https://proj.example.co', 'cj_project_url', 'адрес проекта');
update profiles set plan = 'pro', plan_until = null where id = 'aaaaaaaa-0000-0000-0000-000000000001';
update exchange_connections set last_sync_at = now() - interval '4 hours' where exchange = 'hyperliquid';
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select add_exchange_connection('hyperliquid', '0x3333333333333333333333333333333333333333', null, 'свежий');
select add_exchange_connection('hyperliquid', '0x4444444444444444444444444444444444444444', null, 'сломан');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.expect_error($$select add_exchange_connection('polymarket', '0x2222222222222222222222222222222222222222')$$, 'PLAN_REQUIRED');
select pg_temp.check(true, 'Basic (Free): подключения недоступны');
reset role;
update profiles set plan = 'pro', plan_until = null where id = 'bbbbbbbb-0000-0000-0000-000000000002';
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.expect_error($$select add_exchange_connection('polymarket', '0x2222222222222222222222222222222222222222')$$, 'PLAN_REQUIRED');
select pg_temp.check(true, 'Pro: Polymarket — только на Pro Plus');
select pg_temp.check(add_exchange_connection('hyperliquid', '0x2222222222222222222222222222222222222222') is not null, 'Pro: кошелёк Hyperliquid подключается');
select pg_temp.expect_error($$select add_exchange_connection('bybit', 'KEYB1234567', 'SecretSecret1')$$, 'CONNECTION_LIMIT_REACHED');
select pg_temp.check(true, 'Pro: второе подключение — сверх лимита (1)');
reset role;
update exchange_connections set last_sync_at = now() - interval '10 minutes' where label in ('свежий', 'Основной');
update exchange_connections set last_error = 'KEY_INVALID | 10003' where label = 'сломан';
select id as hl_due from exchange_connections where api_key = '0x1111111111111111111111111111111111111111' \gset
select pg_temp.check(dispatch_sync() = 1, 'рассылка каждые 3 часа: только Pro Plus (не Pro), давно не обновлялось и без ошибки ключа');
select pg_temp.check((select count(*) from net.calls) = 1
  and (select url from net.calls) = 'https://proj.example.co/functions/v1/sync-worker'
  and (select body ->> 'connectionId' from net.calls) = :'hl_due'
  and (select headers ->> 'x-sync-secret' from net.calls) = (select secret from vault.secrets where name = 'cj_sync_secret'), 'задание ушло в sync-worker с секретом');

set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.expect_error($$select dispatch_sync()$$, 'permission denied');
select pg_temp.check(true, 'рассылку из браузера не запустить');
select pg_temp.expect_error($$select sync_secret_ok('x')$$, 'permission denied');
select pg_temp.check(true, 'секрет вызова из браузера не проверить (не подобрать)');
select set_connection_key_expiry(:'hl_due', '2027-01-01T00:00:00Z');
select pg_temp.check((select key_expires_at = '2027-01-01T00:00:00Z' from exchange_connections where id = :'hl_due'), 'срок ключа сохраняется и виден владельцу');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select set_connection_key_expiry(:'hl_due', '2020-01-01T00:00:00Z');
reset role;
select pg_temp.check((select key_expires_at = '2027-01-01T00:00:00Z' from exchange_connections where id = :'hl_due'), 'B не может изменить срок ключа A');

set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect_error($$select dispatch_sync()$$, 'permission denied');
select pg_temp.check(true, 'аноним не может запустить рассылку');
reset role;

select decrypted_secret as sync_secret from vault.decrypted_secrets where name = 'cj_sync_secret' \gset
set role service_role;
select pg_temp.check(sync_secret_ok(:'sync_secret') and not sync_secret_ok('wrong') and not sync_secret_ok('') and not sync_secret_ok(null), 'sync-worker отличает верный секрет от неверного');
select pg_temp.check(effective_plan('aaaaaaaa-0000-0000-0000-000000000001') = 'pro_plus', 'sync-worker видит тариф владельца');
reset role;
update profiles set plan = 'free' where id = 'aaaaaaaa-0000-0000-0000-000000000001';

set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select delete_exchange_connection((select id from exchange_connections where exchange = 'bybit'));
reset role;
select pg_temp.check((select count(*) from vault.secrets where description like 'CryptoJournal: ключ API%') = 0 and (select count(*) from exchange_connections where exchange = 'bybit') = 0, 'удаление подключения удаляет и секрет');

set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect_error($$select add_exchange_connection('hyperliquid', '0x1111111111111111111111111111111111111111')$$, 'permission denied');
select pg_temp.check(true, 'аноним не может добавить подключение');
reset role;

-- Polymarket: рынок «предсказания» (0010–0011); Polymarket — на Pro Plus (0016)
update profiles set plan = 'pro_plus', plan_until = null where id = 'bbbbbbbb-0000-0000-0000-000000000002';
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check(add_exchange_connection('polymarket', '0x5555555555555555555555555555555555555555') is not null, 'подключение Polymarket по адресу кошелька');
insert into trades (exchange, market_type, symbol, title, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl, external_id)
values ('polymarket', 'prediction', 'PM-0A1B2C3D-YES', 'Will BTC hit 150k in 2026? — Yes', 'long', now() - interval '1 day', now(), 0.42, 0, 42, -42, 'pm:test');
select pg_temp.check((select count(*) from trades where market_type = 'prediction' and exit_price = 0) = 1, 'проигравший исход: цена выхода 0 разрешена у предсказаний');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl) values ('bybit', 'BTCUSDT', 'long', now(), now(), 100, 0, 10, -10)$$, 'trades_exit_price_check');
select pg_temp.check(true, 'у фьючерсов цена выхода 0 по-прежнему запрещена');
select pg_temp.expect_error($$insert into trades (exchange, market_type, symbol, side, entry_at, entry_price, size_usd) values ('polymarket', 'prediction', 'PM-X-NO', 'short', now(), 0.5, 10)$$, 'trades_prediction_rules');
select pg_temp.check(true, 'предсказание — только покупка исхода');
select pg_temp.expect_error($$insert into trades (exchange, market_type, symbol, title, side, entry_at, entry_price, size_usd) values ('polymarket', 'prediction', 'PM-X-NO', repeat('x', 301), 'long', now(), 0.5, 10)$$, 'title');
select pg_temp.check(true, 'слишком длинное название рынка отклоняется');
-- 0035–0036: опционы Bybit — истёкший «вне денег» опцион закрывается по 0, продавать (шорт) можно
insert into trades (exchange, market_type, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl, external_id) values
  ('bybit', 'option', 'BTC-27DEC24-100000-C', 'long', now() - interval '3 day', now(), 450, 0, 45, -45.5, 'opt:test:1'),
  ('bybit', 'option', 'ETH-27DEC24-3000-P-USDT', 'short', now() - interval '3 day', now(), 80, 0, 80, 79, 'opt:test:2');
select pg_temp.check((select count(*) from trades where market_type = 'option' and exit_price = 0) = 2, 'опцион: цена выхода 0 разрешена (истёк вне денег), шорт разрешён');
delete from trades where external_id like 'opt:test:%';
reset role;

-- 0018: Binance, OKX, BingX, Bitget по ключу; у OKX и Bitget — кодовая фраза (в Vault вместе с секретом)
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.expect_error($$select add_exchange_connection('okx', 'a1b2c3d4-0000-4000-8000-123456789abc', 'ABCDEF0123456789ABCDEF0123456789')$$, 'PASSPHRASE_REQUIRED');
select pg_temp.check(true, 'OKX без кодовой фразы не подключается');
select pg_temp.check(add_exchange_connection('okx', 'a1b2c3d4-0000-4000-8000-123456789abc', 'ABCDEF0123456789ABCDEF0123456789', 'OKX', 'Фраза #1') is not null, 'OKX: ключ с дефисами и кодовая фраза');
select pg_temp.check(add_exchange_connection('bitget', 'bg_0123456789abcdef0123456789abcdef', 'f00df00df00df00df00df00df00df00d', null, 'phrase') is not null, 'Bitget: ключ с подчёркиванием');
select pg_temp.expect_error($$select add_exchange_connection('binance', 'KEY12345678', 'secret with spaces')$$, 'BAD_API_KEY');
select pg_temp.check(true, 'секрет с пробелами отклоняется');
select pg_temp.expect_error($$select add_exchange_connection('bingx', 'KEY<script>1', 'SecretSecret1')$$, 'BAD_API_KEY');
select pg_temp.check(true, 'ключ со спецсимволами отклоняется');
select pg_temp.expect_error($$select secret_id from exchange_connections where exchange = 'okx'$$, 'permission denied');
select pg_temp.check(true, 'ссылку на секрет OKX браузер не видит');
reset role;
select pg_temp.check((select get_connection_secret(id)::jsonb = '{"s": "ABCDEF0123456789ABCDEF0123456789", "p": "Фраза #1"}'::jsonb from exchange_connections where exchange = 'okx'), 'в Vault — секрет и кодовая фраза одной строкой JSON');
select pg_temp.check((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'add_exchange_connection') = 1, 'старая add_exchange_connection на 4 параметра удалена');
select pg_temp.check(not has_function_privilege('anon', 'public.add_exchange_connection(text, text, text, text, text)', 'execute'), 'аноним не может вызвать add_exchange_connection');
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select delete_exchange_connection(id) from exchange_connections where exchange in ('okx', 'bitget');
reset role;
select pg_temp.check((select count(*) from vault.secrets where description in ('CryptoJournal: ключ API okx', 'CryptoJournal: ключ API bitget')) = 0, 'отключение OKX / Bitget удаляет секрет из Vault');

-- Тарифы 0016: подключения Pro Plus (до 5, и Polymarket), понижение тарифа, admin_list_users видит пробный период
insert into auth.users (id, email) values ('cccccccc-0000-0000-0000-000000000003', 'c@test');
set role authenticated;
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
select pg_temp.check((select plan = 'pro_plus' and trade_limit is null from get_my_usage()), 'C на пробном Pro Plus');
select pg_temp.check(add_exchange_connection('polymarket', '0xc000000000000000000000000000000000000001') is not null, 'Pro Plus: Polymarket подключается');
select add_exchange_connection('hyperliquid', '0xc000000000000000000000000000000000000002');
select add_exchange_connection('hyperliquid', '0xc000000000000000000000000000000000000003');
select add_exchange_connection('polymarket', '0xc000000000000000000000000000000000000004');
select pg_temp.check(add_exchange_connection('bybit', 'KEYC1234567', 'SecretSecretC') is not null, 'Pro Plus: пятое подключение (в любом сочетании) проходит');
select pg_temp.expect_error($$select add_exchange_connection('hyperliquid', '0xc000000000000000000000000000000000000005')$$, 'CONNECTION_LIMIT_REACHED');
select pg_temp.check(true, 'Pro Plus: шестое подключение — сверх лимита (5)');
select pg_temp.check((select bool_and(connection_active(id)) from exchange_connections), 'на Pro Plus работают все 5 подключений');
reset role;
-- разные даты подключения: так порядок «кто первый» однозначен
update exchange_connections ec set created_at = now() - (x.n || ' minutes')::interval
  from (select id, 10 - row_number() over (order by api_key) as n from exchange_connections where user_id = 'cccccccc-0000-0000-0000-000000000003') x
 where ec.id = x.id;
update profiles set plan = 'pro', plan_until = null, plan_trial = false where id = 'cccccccc-0000-0000-0000-000000000003';
set role authenticated;
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
select pg_temp.check((select count(*) from exchange_connections) = 5, 'при переходе на Pro подключения не удаляются');
select pg_temp.check((select count(*) filter (where connection_active(id)) from exchange_connections) = 1
  and (select connection_active(id) from exchange_connections where api_key = '0xc000000000000000000000000000000000000002'), 'на Pro работает одно — первое разрешённое (кошелёк, не Polymarket)');
select pg_temp.check(not (select bool_or(connection_active(id)) from exchange_connections where exchange = 'polymarket'), 'Polymarket на Pro — на паузе');
select pg_temp.expect_error($$select add_exchange_connection('hyperliquid', '0xc000000000000000000000000000000000000006')$$, 'CONNECTION_LIMIT_REACHED');
select pg_temp.check(true, 'на Pro с уже лишними подключениями новое не добавить');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check(not coalesce((select connection_active(id) from exchange_connections where user_id = 'cccccccc-0000-0000-0000-000000000003' limit 1), false)
  and connection_active((select id from exchange_connections where user_id is not null limit 1)) is not null, 'про чужое подключение connection_active не отвечает «да»');
reset role;
select id as c_conn from exchange_connections where user_id = 'cccccccc-0000-0000-0000-000000000003' and exchange = 'polymarket' limit 1 \gset
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check(not connection_active(:'c_conn'), 'B не узнаёт статус подключения C');
reset role;
set role anon;
select pg_temp.expect_error($$select connection_active('00000000-0000-0000-0000-000000000000')$$, 'permission denied');
select pg_temp.check(true, 'аноним не вызывает connection_active');
reset role;
update exchange_connections set last_sync_at = null where user_id = 'cccccccc-0000-0000-0000-000000000003';
update profiles set plan = 'pro_plus', plan_until = null where id = 'cccccccc-0000-0000-0000-000000000003';
delete from net.calls;
select dispatch_sync();
select pg_temp.check((select count(*) from net.calls where body ->> 'connectionId' in (select id::text from exchange_connections where user_id = 'cccccccc-0000-0000-0000-000000000003')) = 5, 'рассылка на сервере: все 5 подключений Pro Plus');
update profiles set plan = 'pro' where id = 'cccccccc-0000-0000-0000-000000000003';
delete from net.calls;
update exchange_connections set last_sync_at = null where user_id = 'cccccccc-0000-0000-0000-000000000003';
select dispatch_sync();
select pg_temp.check((select count(*) from net.calls where body ->> 'connectionId' in (select id::text from exchange_connections where user_id = 'cccccccc-0000-0000-0000-000000000003')) = 0, 'на Pro синхронизации на сервере нет');
-- Админка видит пробный период; выдача тарифа его снимает
insert into auth.users (id, email) values ('dddddddd-0000-0000-0000-000000000004', 'd@test');
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
set request.jwt.claims = '{"aal":"aal2"}';
select pg_temp.check((select plan_trial and plan = 'pro_plus' from admin_list_users() where email = 'd@test'), 'админ видит, что у D пробный период');
select admin_set_plan('dddddddd-0000-0000-0000-000000000004', 'pro', now() + interval '1 year');
select pg_temp.check((select not plan_trial and plan = 'pro' and plan_until > now() + interval '364 days' from admin_list_users() where email = 'd@test'), 'выдача тарифа на год снимает «пробный»');
reset request.jwt.claims;
reset role;

-- Портфель (0019): монеты, балансы, цены входа, снимки
insert into coins (id, symbol, name, rank, price, change_24h, image_src) values
  ('bitcoin', 'BTC', 'Bitcoin', 1, 100000, 1.5, 'https://example.com/btc.png'),
  ('ethereum', 'ETH', 'Ethereum', 2, 3000, -2, null),
  ('fake-btc', 'BTC', 'Fake Bitcoin', 900, 5, 0, null);
insert into auth.users (id, email) values ('eeeeeeee-0000-0000-0000-000000000005', 'e@test');
update profiles set plan = 'pro_plus', plan_until = null, plan_trial = false where id = 'eeeeeeee-0000-0000-0000-000000000005';
set role authenticated;
set request.jwt.claim.sub = 'eeeeeeee-0000-0000-0000-000000000005';
select pg_temp.check((select count(*) from coins) = 3, 'монеты видны всем вошедшим');
select pg_temp.expect_error($$select image_src from coins$$, 'permission denied');
select pg_temp.check(true, 'откуда качается иконка — браузеру не видно');
select pg_temp.expect_error($$update coins set price = 1$$, 'permission denied');
select pg_temp.check(true, 'цены монет не изменить из браузера');
select pg_temp.expect_error($$insert into coins (id, symbol, name) values ('x', 'X', 'X')$$, 'permission denied');
select pg_temp.check(true, 'монету не добавить из браузера');
-- вручную
insert into holdings (account, symbol, amount) values ('manual', 'BTC', 0.5);
select pg_temp.check((select count(*) from holdings) = 1, 'монета вручную добавлена');
select pg_temp.expect_error($$insert into holdings (account, symbol, amount) values ('spot', 'ETH', 1)$$, 'row-level security');
select pg_temp.check(true, 'вручную нельзя выдать монету за баланс биржи');
select pg_temp.expect_error($$insert into holdings (account, symbol, amount) values ('manual', 'BTC', -1)$$, 'holdings_amount_check');
select pg_temp.check(true, 'отрицательное количество не записать');
select pg_temp.expect_error($$insert into holdings (account, symbol, amount) values ('manual', 'bt c<script>', 1)$$, 'holdings_symbol_check');
select pg_temp.check(true, 'символ монеты — только буквы и цифры');
-- баланс биржи: только через replace_holdings и только своё подключение
select add_exchange_connection('hyperliquid', '0x6666666666666666666666666666666666666666') as e_conn \gset
select pg_temp.check(replace_holdings(:'e_conn', '[{"account":"spot","symbol":"eth","amount":2},{"account":"perp","symbol":"USDC","amount":0}]') = 1, 'балансы биржи записаны (нули отброшены, символ — заглавными)');
select pg_temp.check((select symbol from holdings where connection_id = :'e_conn') = 'ETH', 'символ из ответа биржи приведён к заглавным');
select replace_holdings(:'e_conn', '[{"account":"spot","symbol":"ETH","amount":3}]');
select pg_temp.check((select count(*) from holdings where connection_id = :'e_conn') = 1 and (select amount from holdings where connection_id = :'e_conn') = 3, 'новые балансы биржи заменяют старые');
select pg_temp.expect_error($$insert into holdings (connection_id, account, symbol, amount) values ('$$ || :'e_conn' || $$', 'spot', 'ETH', 99)$$, 'row-level security');
select pg_temp.check(true, 'баланс биржи напрямую не подделать');
update holdings set amount = 999 where connection_id is not null;
delete from holdings where connection_id is not null;
select pg_temp.check((select amount from holdings where connection_id = :'e_conn') = 3, 'баланс биржи не изменить и не удалить напрямую');
-- цена входа
insert into asset_costs (symbol, avg_price) values ('BTC', 80000);
select pg_temp.expect_error($$insert into asset_costs (symbol, avg_price) values ('ETH', 0)$$, 'asset_costs_avg_price_check');
select pg_temp.check(true, 'цена входа — больше нуля');
-- снимок: BTC по цене настоящего биткоина (rank 1), а не «Fake Bitcoin»
select pg_temp.check(portfolio_snapshot() = 59000, 'снимок: 0,5 BTC × 100 000 + 3 ETH × 3 000 = 59 000');
select pg_temp.check((select parts = '{"BTC": 50000.00, "ETH": 9000.00}'::jsonb and btc_price = 100000 from portfolio_snapshots), 'в снимке — разбивка по монетам и цена BTC');
select pg_temp.check(portfolio_snapshot() is null, 'второй снимок сразу — не пишется');
select pg_temp.check((select count(*) from portfolio_snapshots) = 1, 'снимок не чаще раза в 50 минут');
select pg_temp.expect_error($$insert into portfolio_snapshots (user_id, total_usd) values ('eeeeeeee-0000-0000-0000-000000000005', 1000000)$$, 'permission denied');
select pg_temp.check(true, 'историю стоимости не подделать');
-- чужое
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from holdings) = 0 and (select count(*) from asset_costs) = 0 and (select count(*) from portfolio_snapshots) = 0, 'B не видит портфель E');
select pg_temp.expect_error($$select replace_holdings('$$ || :'e_conn' || $$', '[{"account":"spot","symbol":"BTC","amount":100}]')$$, 'NOT_FOUND|PLAN_REQUIRED');
select pg_temp.check(true, 'B не может записать балансы в подключение E');
reset role;
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect_error($$select * from holdings$$, 'permission denied');
select pg_temp.expect_error($$select * from coins$$, 'permission denied');
select pg_temp.expect_error($$select portfolio_snapshot()$$, 'permission denied');
select pg_temp.check(true, 'аноним не видит портфель и цены');
reset role;
select pg_temp.check((select public from storage.buckets where id = 'coin-icons'), 'иконки монет — публичный bucket');
-- само, без открытого сайта (0019)
set role authenticated;
set request.jwt.claim.sub = 'eeeeeeee-0000-0000-0000-000000000005';
select pg_temp.expect_error($$select portfolio_snapshot_all()$$, 'permission denied');
select pg_temp.expect_error($$select dispatch_balances()$$, 'permission denied');
select pg_temp.expect_error($$select held_missing_symbols(10)$$, 'permission denied');
select pg_temp.expect_error($$select * from coin_misses$$, 'permission denied');
select pg_temp.check(true, 'служебные функции портфеля из браузера не вызвать');
insert into holdings (account, symbol, amount) values ('manual', 'NEWCOIN', 5);
reset role;
-- (0027: в список попадают и монеты из сделок — здесь проверяем держимые; монеты сделок — ниже)
select pg_temp.check('NEWCOIN' = any(array(select held_missing_symbols(50))), 'сервер знает, какие монеты держат, а цены нет');
insert into coin_misses (symbol) values ('NEWCOIN');
select pg_temp.check(not ('NEWCOIN' = any(array(select held_missing_symbols(50)))), 'монету, которую не нашли, сутки не ищем снова');
select pg_temp.check((select array_agg(x order by x) from held_coin_ids() x) @> array['bitcoin', 'ethereum'], 'цены держимых монет — по монете с лучшим rank');
-- 0027: тикер пары → монета (как coinKey на сайте) и монеты из сделок — сервер ищет и их (логотип и цена у любой монеты, которой торговали)
select pg_temp.check(coin_symbol('BTCUSDT') = 'BTC' and coin_symbol('ETH-USDT-SWAP') = 'ETH' and coin_symbol('1000PEPEUSDT') = 'PEPE'
  and coin_symbol('kPEPEUSDC') = 'PEPE' and coin_symbol('SHIB1000USDT') = 'SHIB' and coin_symbol('TONUSDT') = 'GRAM'
  and coin_symbol('PUMPFUNUSDT') = 'PUMP' and coin_symbol('KAITOUSDT') = 'KAITO' and coin_symbol('USDT') = 'USDT' and coin_symbol('') is null, 'тикер пары → монета: те же правила, что на сайте');
select pg_temp.check(coin_symbol('BTC-27DEC24-100000-C') = 'BTC' and coin_symbol('ETH-3JAN25-3500-P-USDT') = 'ETH' and coin_symbol('TON-27DEC24-5.5-C') = 'GRAM', '0036: опцион → базовая монета');
select pg_temp.check(coin_symbol('BTC-241227-100000-C') = 'BTC' and coin_symbol('ETH-260327-3500-P') = 'ETH' and coin_symbol('BTCUSDT-261225') = 'BTC'
  and coin_symbol('BTCUSDT-26DEC25') = 'BTC' and coin_symbol('BTC-26DEC25') = 'BTC' and coin_symbol('BTCUSD-261225') = 'BTC', '0037: опцион Binance и срочный фьючерс → монета');
insert into trades (user_id, exchange, symbol, side, entry_at, entry_price, size_usd)
  values ('eeeeeeee-0000-0000-0000-000000000005', 'bybit', 'NILUSDT', 'long', now() - interval '1 day', 1, 100),
         ('eeeeeeee-0000-0000-0000-000000000005', 'bybit', 'NILUSDT', 'short', now() - interval '2 days', 1, 100),
         ('eeeeeeee-0000-0000-0000-000000000005', 'bybit', 'ZZZTOKUSDT', 'long', now() - interval '3 days', 1, 100);
select pg_temp.check(array_position(array(select held_missing_symbols(50)), 'NIL') < array_position(array(select held_missing_symbols(50)), 'ZZZTOK'), 'монеты из сделок без строки в coins — сервер ищет их, частые первыми');
insert into coins (id, symbol, name, rank) values ('nillion', 'NIL', 'Nillion', 400);
select pg_temp.check(not ('NIL' = any(array(select held_missing_symbols(50)))) and 'nillion' = any(array(select held_coin_ids())), 'нашлась монета из сделок — её цена и логотип обновляются');
set role authenticated;
set request.jwt.claim.sub = 'eeeeeeee-0000-0000-0000-000000000005';
select pg_temp.check(coin_symbol('KPEPEUSDC') = 'PEPE' and coin_symbol('KBONKUSDC') = 'BONK' and coin_symbol('KAVAUSDC') = 'KAVA' and coin_symbol('KASUSDT') = 'KAS'
  and coin_symbol('KAITOUSDC') = 'KAITO', '0043: kPEPE у Hyperliquid (в дневнике KPEPEUSDC) → PEPE, а монеты на K целы');
select pg_temp.expect_error($$select * from tracked_coin_symbols()$$, 'permission denied');
select pg_temp.check(true, 'список монет всех людей из браузера не получить');
reset role;
delete from trades where symbol in ('NILUSDT', 'ZZZTOKUSDT');
delete from coins where id = 'nillion';
delete from net.calls;
select dispatch_balances();
select pg_temp.check((select count(*) from net.calls where body ->> 'mode' = 'balances' and body ->> 'connectionId' = :'e_conn') = 1, 'балансы Pro Plus — каждый час сервером');
update portfolio_snapshots set at = now() - interval '2 hours';
select pg_temp.check(portfolio_snapshot_all() >= 1, 'снимок раз в час — сам');
select pg_temp.check((select count(*) from portfolio_snapshots where user_id = 'eeeeeeee-0000-0000-0000-000000000005') = 2, 'снимок раз в час — у всех с монетами');
delete from auth.users where id = 'eeeeeeee-0000-0000-0000-000000000005';
select pg_temp.check((select count(*) from holdings) = 0 and (select count(*) from asset_costs) = 0 and (select count(*) from portfolio_snapshots) = 0, 'удаление аккаунта удаляет портфель');

-- Портфель, этап 2 (0020): история спотовых покупок / продаж
insert into auth.users (id, email) values ('ffffffff-0000-0000-0000-000000000006', 'f@test');
update profiles set plan = 'pro_plus', plan_until = null, plan_trial = false where id = 'ffffffff-0000-0000-0000-000000000006';
set role authenticated;
set request.jwt.claim.sub = 'ffffffff-0000-0000-0000-000000000006';
select add_exchange_connection('hyperliquid', '0x7777777777777777777777777777777777777777') as f_conn \gset
select pg_temp.check(add_spot_fills(:'f_conn', '[{"external_id":"t1","asset":"btc","quote":"usdt","side":"buy","qty":0.1,"price":60000,"fee":0.0001,"fee_asset":"BTC","at":"2026-10-01T10:00:00Z"},{"external_id":"t2","asset":"BTC","quote":"USDT","side":"sell","qty":0.05,"price":70000,"fee":3.5,"fee_asset":"USDT","at":"2026-11-01T10:00:00Z"}]', '2026-11-02T00:00:00Z') = 2, 'исполнения записаны');
select pg_temp.check(add_spot_fills(:'f_conn', '[{"external_id":"t1","asset":"BTC","quote":"USDT","side":"buy","qty":0.1,"price":60000,"at":"2026-10-01T10:00:00Z"}]', null) = 0, 'повтор того же исполнения не записывается');
select pg_temp.check((select asset = 'BTC' and quote = 'USDT' from spot_fills where external_id = 't1'), 'монета и котировка — заглавными');
select pg_temp.check((select array_agg(asset || ':' || still_open) from spot_assets(:'f_conn')) = array['BTC:true'], '0046: монета с историей, продана наполовину — спрашиваем дальше');
select add_spot_fills(:'f_conn', '[{"external_id":"t3","asset":"SOL","quote":"USDT","side":"buy","qty":10,"price":100,"fee":0.01,"fee_asset":"SOL","at":"2026-10-01T10:00:00Z"},{"external_id":"t4","asset":"SOL","quote":"USDT","side":"sell","qty":9.98,"price":150,"fee":1,"fee_asset":"USDT","at":"2026-10-02T10:00:00Z"}]', null);
select pg_temp.check((select not still_open from spot_assets(:'f_conn') where asset = 'SOL'), '0046: продана вся (осталась пыль) — больше не спрашиваем');
select pg_temp.check((select cursor_at = '2026-11-02T00:00:00Z' from spot_sync where connection_id = :'f_conn'), 'запомнено, откуда продолжать');
select add_spot_fills(:'f_conn', '[]', '2026-10-15T00:00:00Z');
select pg_temp.check((select cursor_at = '2026-11-02T00:00:00Z' from spot_sync where connection_id = :'f_conn'), 'курсор назад не отъезжает');
select pg_temp.expect_error($$select add_spot_fills('$$ || :'f_conn' || $$', '[{"external_id":"x","asset":"BTC","quote":"USDT","side":"buy","qty":-1,"price":1,"at":"2026-10-01T10:00:00Z"}]', null)$$, 'spot_fills_qty_check');
select pg_temp.check(true, 'отрицательное количество не записать');
select pg_temp.expect_error($$insert into spot_fills (user_id, connection_id, external_id, asset, quote, side, qty, price, at) values ('ffffffff-0000-0000-0000-000000000006', '$$ || :'f_conn' || $$', 'fake', 'BTC', 'USDT', 'buy', 100, 1, now())$$, 'permission denied');
select pg_temp.check(true, 'историю покупок напрямую не подделать');
select pg_temp.expect_error($$update spot_sync set cursor_at = now()$$, 'permission denied');
select pg_temp.check(true, 'курсор напрямую не изменить');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from spot_fills) = 0 and (select count(*) from spot_sync) = 0, 'B не видит историю покупок F');
select pg_temp.check((select count(*) from spot_assets(:'f_conn')) = 0, '0046: B не видит монеты F');
select pg_temp.expect_error($$select add_spot_fills('$$ || :'f_conn' || $$', '[]', now())$$, 'NOT_FOUND|PLAN_REQUIRED');
select pg_temp.check(true, 'B не пишет в подключение F');
reset role;
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.expect_error($$select * from spot_fills$$, 'permission denied');
select pg_temp.expect_error($$select spot_assets('00000000-0000-0000-0000-000000000000')$$, 'permission denied');
select pg_temp.expect_error($$select add_spot_fills('00000000-0000-0000-0000-000000000000', '[]', now())$$, 'permission denied');
select pg_temp.check(true, 'аноним не видит и не пишет историю покупок');
reset role;
set role authenticated;
set request.jwt.claim.sub = 'ffffffff-0000-0000-0000-000000000006';
select delete_exchange_connection(:'f_conn');
reset role;
select pg_temp.check((select count(*) from spot_fills where connection_id = :'f_conn') = 0 and (select count(*) from spot_sync where connection_id = :'f_conn') = 0, 'отключение биржи удаляет её историю покупок');
delete from auth.users where id = 'ffffffff-0000-0000-0000-000000000006';

-- Кошельки (0021): EVM и Solana по адресу, монеты кошелька, адреса контрактов монет
insert into auth.users (id, email) values ('99999999-0000-0000-0000-000000000009', 'w@test');
update profiles set plan = 'pro_plus', plan_until = null, plan_trial = false where id = '99999999-0000-0000-0000-000000000009';
set role authenticated;
set request.jwt.claim.sub = '99999999-0000-0000-0000-000000000009';
-- Lighter. Два счёта у одного кошелька, один с тестовым токеном.
select add_exchange_connection('lighter', '0x' || repeat('A', 40) || ':11') as lt_main \gset
select add_exchange_connection('lighter', '0x' || repeat('A', 40) || ':12', 'ro:12:single:4102444800:deadbeef') as lt_sub \gset
select pg_temp.check((select api_key from exchange_connections where id = :'lt_sub') = '0x' || repeat('a', 40) || ':12', 'Lighter: токен не попал в адрес');
select pg_temp.expect_error($$select add_exchange_connection('lighter', '0x' || repeat('b', 40) || ':12')$$, 'CONNECTION_EXISTS');
select pg_temp.expect_error($$select add_exchange_connection('lighter', '0x' || repeat('a', 40) || ':13', 'ro:12:single:4102444800:deadbeef')$$, 'LIGHTER_TOKEN');
select pg_temp.expect_error($$select add_exchange_connection('lighter', '0x' || repeat('a', 40) || ':13', 'ro:13:single:1000000000:deadbeef')$$, 'LIGHTER_TOKEN');
select pg_temp.expect_error($$select reserve_lighter_request()$$, 'permission denied');
reset role;
select pg_temp.check(get_connection_secret(:'lt_main') is null and get_connection_secret(:'lt_sub') = 'ro:12:single:4102444800:deadbeef', 'Lighter: только сервер читает токен');
select pg_temp.check(reserve_lighter_request() = 0, 'Lighter: первый запрос сразу');
select pg_temp.check(reserve_lighter_request() > 0, 'Lighter: второй запрос ждёт');
set role authenticated;
select delete_exchange_connection(:'lt_main');
select delete_exchange_connection(:'lt_sub');
select pg_temp.check(add_exchange_connection('evm', '0xAbCdEf0000000000000000000000000000000001') is not null, 'кошелёк EVM подключается по адресу');
select pg_temp.check((select api_key from exchange_connections where exchange = 'evm') = '0xabcdef0000000000000000000000000000000001', 'адрес EVM — в нижнем регистре');
select pg_temp.check(add_exchange_connection('solana', 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy') is not null, 'кошелёк Solana подключается по адресу');
select pg_temp.check((select api_key from exchange_connections where exchange = 'solana') = 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy', 'адрес Solana — регистр не меняется');
select pg_temp.expect_error($$select add_exchange_connection('solana', '0xabcdef0000000000000000000000000000000001')$$, 'BAD_WALLET');
select pg_temp.expect_error($$select add_exchange_connection('solana', 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21h0')$$, 'BAD_WALLET');
select pg_temp.expect_error($$select add_exchange_connection('evm', 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy')$$, 'BAD_WALLET');
select pg_temp.check(true, 'чужой формат адреса не проходит (0 и O не бывают в адресе Solana)');
reset role;
select pg_temp.check((select secret_id is null from exchange_connections where exchange = 'evm'), 'у кошелька нет секрета в Vault');
set role authenticated;
set request.jwt.claim.sub = '99999999-0000-0000-0000-000000000009';
select pg_temp.check(replace_holdings((select id from exchange_connections where exchange = 'solana'), '[{"account":"wallet","symbol":"SOL","amount":12.5}]') = 1, 'монеты кошелька записываются (account = wallet)');
select pg_temp.expect_error($$select replace_holdings((select id from exchange_connections where exchange = 'evm'), '[{"account":"vault","symbol":"ETH","amount":1}]')$$, 'holdings_account_check');
select pg_temp.check(true, 'неизвестный счёт не записать');
select pg_temp.check((select count(*) from coins where platforms is null or platforms is not null) >= 0, 'адреса контрактов монет видны вошедшим');
select pg_temp.expect_error($$update coins set platforms = '{"ethereum": "0x0"}'$$, 'permission denied');
select pg_temp.check(true, 'адреса контрактов не подменить из браузера');
reset role;
update profiles set plan = 'free', plan_until = null, plan_trial = false where id = '99999999-0000-0000-0000-000000000009';
set role authenticated;
set request.jwt.claim.sub = '99999999-0000-0000-0000-000000000009';
select pg_temp.expect_error($$select add_exchange_connection('evm', '0xabcdef0000000000000000000000000000000002')$$, 'PLAN_REQUIRED');
select pg_temp.check(true, 'Basic: кошелёк не подключить (как и биржи — с Pro)');
reset role;
select pg_temp.expect_error($$update coins set platforms = '"x"'$$, 'coins_platforms_check');
select pg_temp.check(true, 'адреса контрактов — только объект');
delete from auth.users where id = '99999999-0000-0000-0000-000000000009';

-- Ссылка «поделиться портфелем» (0022): только по токену, без почты / id / количества; суммы — только если разрешил владелец
insert into auth.users (id, email) values ('88888888-0000-0000-0000-000000000008', 's@test');
set role authenticated;
set request.jwt.claim.sub = '88888888-0000-0000-0000-000000000008';
insert into holdings (account, symbol, amount) values ('manual', 'BTC', 0.5), ('manual', 'ETH', 3), ('manual', 'DUST', 1);
select share_portfolio() as s_token \gset
select pg_temp.check(:'s_token' ~ '^[0-9a-f]{32}$', 'ссылка: случайный токен из 32 знаков');
select pg_temp.check(share_portfolio(true) = :'s_token', 'смена «показывать суммы» не меняет ссылку');
select pg_temp.check(share_portfolio(false, true) <> :'s_token', 'новая ссылка — новый токен');
select token as s_token from portfolio_shares \gset
select pg_temp.expect_error($$insert into portfolio_shares (token) values ('00000000000000000000000000000000')$$, 'permission denied');
select pg_temp.expect_error($$update portfolio_shares set show_amounts = true$$, 'permission denied');
select pg_temp.check(true, 'ссылку напрямую не подделать — только функциями');
reset role;
set role anon;
set request.jwt.claim.sub = '';
select pg_temp.check((select (shared_portfolio(:'s_token')->>'show_amounts')::boolean = false
  and shared_portfolio(:'s_token')->'total' = 'null'::jsonb), 'без входа: портфель по ссылке открывается, суммы скрыты');
select pg_temp.check((select jsonb_agg(x->>'symbol') from jsonb_array_elements(shared_portfolio(:'s_token')->'coins') x) = '["BTC", "ETH"]'::jsonb, 'монеты по убыванию стоимости, без цены — не показаны');
select pg_temp.check((select bool_and(not (x ? 'value') and not (x ? 'amount')) from jsonb_array_elements(shared_portfolio(:'s_token')->'coins') x), 'ни стоимости, ни количества монет, если суммы скрыты');
select pg_temp.check(abs((shared_portfolio(:'s_token')->'coins'->0->>'share')::numeric - 50000 / 59000.0) < 0.0001, 'доля BTC — 50 000 из 59 000');
select pg_temp.check(shared_portfolio('ffffffffffffffffffffffffffffffff') is null and shared_portfolio('x'' or 1=1 --') is null, 'чужой или кривой токен — ничего');
select pg_temp.check(not (shared_portfolio(:'s_token')::text ~ '8888|s@test|user_id'), 'по ссылке нет почты и id владельца');
select pg_temp.expect_error($$select * from portfolio_shares$$, 'permission denied');
select pg_temp.check(true, 'аноним не видит список ссылок');
reset role;
set role authenticated;
set request.jwt.claim.sub = '88888888-0000-0000-0000-000000000008';
select share_portfolio(true);
reset role;
set role anon;
select pg_temp.check((shared_portfolio(:'s_token')->>'total')::numeric = 59000 and (shared_portfolio(:'s_token')->'coins'->0->>'value')::numeric = 50000, 'разрешил суммы — видна стоимость');
reset role;
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from portfolio_shares) = 0, 'B не видит чужую ссылку');
set request.jwt.claim.sub = '88888888-0000-0000-0000-000000000008';
select unshare_portfolio();
reset role;
set role anon;
select pg_temp.check(shared_portfolio(:'s_token') is null, 'выключил ссылку — больше не открывается');
reset role;
delete from auth.users where id = '88888888-0000-0000-0000-000000000008';

-- Демо без регистрации (0024): гость — анонимный пользователь. Сделки — можно; биржи, ссылка «поделиться», скриншоты — нет
insert into auth.users (id, email, is_anonymous) values ('77777777-0000-0000-0000-000000000007', null, true);
set role authenticated;
set request.jwt.claim.sub = '77777777-0000-0000-0000-000000000007';
set request.jwt.claims = '{"is_anonymous":true}';
select pg_temp.check(is_guest(), 'анонимный пользователь — гость');
insert into trades (id, exchange, symbol, side, entry_at, entry_price, size_usd)
values ('77777777-1111-0000-0000-000000000000', 'bybit', 'BTCUSDT', 'long', now(), 90000, 1000);
select pg_temp.check((select count(*) from trades) = 1, 'гость записывает свои сделки (демо-счёт)');
select pg_temp.expect_error($$select add_exchange_connection('hyperliquid', '0x5555555555555555555555555555555555555555')$$, 'GUEST_FORBIDDEN');
select pg_temp.expect_error($$select add_exchange_connection('bybit', 'KEY12345678', 'SuperSecret123')$$, 'GUEST_FORBIDDEN');
select pg_temp.expect_error($$select share_portfolio(true)$$, 'GUEST_FORBIDDEN');
select pg_temp.expect_error($$insert into trade_screenshots (trade_id, path) values ('77777777-1111-0000-0000-000000000000', '77777777-0000-0000-0000-000000000007/77777777-1111-0000-0000-000000000000/a.webp')$$, 'GUEST_FORBIDDEN');
select pg_temp.expect_error($$insert into storage.objects (bucket_id, name) values ('screenshots', '77777777-0000-0000-0000-000000000007/77777777-1111-0000-0000-000000000000/a.webp')$$, 'row-level security');
-- лимит гостя (0026): не больше 500 сделок — 500-я проходит, 501-я нет
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd)
select 'bybit', 'BTCUSDT', 'long', now(), 90000, 100 from generate_series(1, 499);
select pg_temp.check((select count(*) from trades) = 500, 'гость записал 500 сделок');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('bybit', 'BTCUSDT', 'long', now(), 90000, 100)$$, 'GUEST_TRADE_LIMIT');
select pg_temp.expect_error($$insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) select 'bybit', 'BTCUSDT', 'long', now(), 90000, 100 from generate_series(1, 5)$$, 'GUEST_TRADE_LIMIT');
-- тот же человек сохранил аккаунт (почта) — токен уже без is_anonymous: всё можно
set request.jwt.claims = '{"is_anonymous":false}';
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('bybit', 'BTCUSDT', 'long', now(), 90000, 100);
select pg_temp.check((select count(*) from trades) = 501, 'сохранил аккаунт — лимит гостя снят');
select pg_temp.check(not is_guest(), 'после сохранения аккаунта — не гость');
reset request.jwt.claims;
reset role;
-- чистка: гости старше 7 дней удаляются со сделками, свежие гости и обычные пользователи — нет
insert into auth.users (id, email, is_anonymous, created_at) values ('66666666-0000-0000-0000-000000000006', null, true, now() - interval '3 days');
update auth.users set created_at = now() - interval '8 days' where id = '77777777-0000-0000-0000-000000000007';
select pg_temp.check(cleanup_guests() = 1, 'чистка удалила одного старого гостя');
select pg_temp.check((select count(*) from auth.users where id = '77777777-0000-0000-0000-000000000007') = 0
  and (select count(*) from trades where user_id = '77777777-0000-0000-0000-000000000007') = 0, 'старый гость удалён вместе со сделками');
select pg_temp.check((select count(*) from auth.users where id = '66666666-0000-0000-0000-000000000006') = 1
  and (select count(*) from auth.users where id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1, 'свежий гость и обычный пользователь остались');
delete from auth.users where id = '66666666-0000-0000-0000-000000000006';
set role authenticated;
select pg_temp.expect_error($$select cleanup_guests()$$, 'permission denied');
reset role;

-- 0025: один аккаунт биржи — одно подключение (тот же аккаунт другим ключом — DUPLICATE_ACCOUNT)
insert into exchange_connections (user_id, exchange, api_key) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'OKXKEY-ONE'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'OKXKEY-TWO'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'okx', 'OKXKEY-B');
select id as okx1 from exchange_connections where api_key = 'OKXKEY-ONE' \gset
select id as okx2 from exchange_connections where api_key = 'OKXKEY-TWO' \gset
select id as okxb from exchange_connections where api_key = 'OKXKEY-B' \gset
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select set_connection_account(:'okx1', '777');
select set_connection_account(:'okx1', '777');
select pg_temp.check(true, 'номер аккаунта своего подключения сохраняется (повторно — без ошибки)');
select pg_temp.expect_error(format('select set_connection_account(%L, %L)', :'okx2', '777'), 'DUPLICATE_ACCOUNT');
select pg_temp.check(true, 'тот же аккаунт биржи другим ключом — DUPLICATE_ACCOUNT');
select pg_temp.expect_error($$select account_uid from exchange_connections$$, 'permission denied');
select pg_temp.check(true, 'номер аккаунта из браузера не читается');
select pg_temp.expect_error(format('update exchange_connections set account_uid = %L where id = %L', '888', :'okx2'), 'permission denied');
select pg_temp.check(true, 'номер аккаунта напрямую не записать — только функцией');
select set_connection_account(:'okxb', '999');
reset role;
select pg_temp.check((select account_uid from exchange_connections where id = :'okxb') is null, 'A не может записать номер в подключение B');
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select set_connection_account(:'okxb', '777');
reset role;
select pg_temp.check((select account_uid from exchange_connections where id = :'okxb') = '777', 'у другого человека тот же номер — не конфликт (свои подключения)');
select pg_temp.check((select account_uid from exchange_connections where id = :'okx2') is null, 'второе подключение A без номера');
delete from exchange_connections where api_key in ('OKXKEY-ONE', 'OKXKEY-TWO', 'OKXKEY-B');

-- 0029: оплата криптой на кошелёк владельца
reset role;
reset request.jwt.claims;
update profiles set plan = 'free', plan_until = null, plan_trial = false where id = 'aaaaaaaa-0000-0000-0000-000000000001';
delete from admins where user_id in ('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002');
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.expect_error($$select create_invoice('pro_plus', 1, 'tron', 'USDT')$$, 'PAY_DISABLED');
select pg_temp.check(true, 'оплата выключена — счёт не создаётся');
select pg_temp.expect_error($$update payment_settings set enabled = true$$, 'permission denied');
select pg_temp.check(true, 'пользователь не включает оплату сам');
select pg_temp.expect_error($$select admin_set_payment_settings('TXYZ', null, true)$$, 'NOT_ADMIN');
select pg_temp.check(true, 'не админ не меняет кошельки');
reset role;
insert into admins (user_id) values ('bbbbbbbb-0000-0000-0000-000000000002') on conflict do nothing;
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.expect_error($$select admin_set_payment_settings('not-an-address', null, true)$$, 'check constraint');
select pg_temp.check(true, 'кривой адрес TRON не сохраняется');
select admin_set_payment_settings('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', '0x1111111111111111111111111111111111111111', true);
select pg_temp.check((select enabled and evm_address like '0x1111%' from payment_settings), 'админ сохранил кошельки и включил оплату');
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.expect_error($$select create_invoice('pro_plus', 1, 'tron', 'USDC')$$, 'BAD_NETWORK');
select pg_temp.check(true, 'USDC в TRON не принимаем');
select pg_temp.expect_error($$select create_invoice('free', 1, 'bsc', 'USDT')$$, 'BAD_PLAN');
select pg_temp.check(true, 'Basic не продаётся');
select (create_invoice('pro_plus', 1, 'tron', 'USDT')).id as inv1 \gset
select pg_temp.check((select amount > 19 and amount < 20 and address = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' and status = 'pending' from payment_invoices where id = :'inv1'), 'счёт: Pro Plus на месяц — 19,xxxx USDT на адрес TRON владельца');
select pg_temp.check((select (create_invoice('pro_plus', 1, 'tron', 'USDT')).id) = :'inv1', 'повторное нажатие — тот же счёт');
select (create_invoice('pro', 12, 'bsc', 'USDC')).id as inv2 \gset
select pg_temp.check((select amount > 127 and amount < 128 and address like '0x1111%' from payment_invoices where id = :'inv2'), 'Pro на год: 127,xxxx USDC на EVM-адрес (12 × 12 − 12 %)');
select pg_temp.check(plan_price('pro', 1) = 12 and plan_price('pro', 3) = 35 and plan_price('pro', 6) = 66 and plan_price('pro', 12) = 127 and plan_price('pro_plus', 3) = 55 and plan_price('pro_plus', 6) = 105 and plan_price('pro_plus', 12) = 201, 'цены за 3 / 6 / 12 мес — как на сайте (periodTotal)');
select pg_temp.expect_error($$select create_invoice('pro', 2, 'tron', 'USDT')$$, 'BAD_PLAN');
select pg_temp.check(true, 'срок 2 месяца не продаётся');
select pg_temp.expect_error($$insert into payment_invoices (plan, months, network, token, amount, address) values ('pro_plus', 12, 'tron', 'USDT', 0.01, 'x')$$, 'permission denied');
select pg_temp.check(true, 'счёт с ценой из браузера не вставить');
select pg_temp.expect_error(format('update payment_invoices set status = %L where id = %L', 'paid', :'inv1'), 'permission denied');
select pg_temp.check(true, 'счёт «оплаченным» из браузера не сделать');
select pg_temp.expect_error($$select count(*) from payment_transfers$$, 'permission denied');
select pg_temp.check(true, 'переводы из браузера не читаются');
select pg_temp.expect_error($$select pay_record_transfer('tron', 'USDT', 'x', 0, 'a', 'b', 1)$$, 'permission denied');
select pg_temp.check(true, 'провести оплату из браузера нельзя');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from payment_invoices) = 0, 'B не видит счета A');
reset role;
-- уникальные суммы: 200 открытых счетов в одной сети — ни одной одинаковой суммы
do $$
declare i int;
begin
  perform set_config('role', 'authenticated', true);
  for i in 1..60 loop
    perform set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000001', true);
    begin
      perform create_invoice(case when i % 2 = 0 then 'pro'::plan_type else 'pro_plus'::plan_type end, case when i % 3 = 0 then 12 else 1 end, 'bsc', 'USDT');
    exception when others then null; -- лимит 10 счетов в час — ок
    end;
  end loop;
end $$;
reset role;
select pg_temp.check((select count(*) = count(distinct amount) from payment_invoices where network = 'bsc' and token = 'USDT' and status = 'pending'), 'у открытых счетов в одной сети суммы не повторяются');
select pg_temp.check((select count(*) <= 10 from payment_invoices where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and created_at > now() - interval '1 hour'), 'не больше 10 счетов в час');
-- сервер увидел перевод ровно на сумму счёта — тариф включился на 30 дней
select amount as amt1 from payment_invoices where id = :'inv1' \gset
select pg_temp.check(pay_record_transfer('tron', 'USDT', 'tx-1', 0, 'Tfrom', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', :'amt1', now()) = :'inv1', 'перевод с точной суммой найден по счёту');
select pg_temp.check((select plan = 'pro_plus' and plan_until between now() + interval '27 days' and now() + interval '32 days' and not plan_trial from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'оплатил — Pro Plus на месяц');
select pg_temp.check((select status = 'paid' and tx_hash = 'tx-1' from payment_invoices where id = :'inv1'), 'счёт оплачен, хеш записан');
select pg_temp.check(pay_record_transfer('tron', 'USDT', 'tx-1', 0, 'Tfrom', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', :'amt1', now()) is null, 'тот же перевод второй раз — ничего');
-- продление: второй счёт Pro Plus на месяц — срок прибавляется к концу, а не от сегодня
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
reset role;
delete from payment_invoices where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and network = 'bsc' and token = 'USDT';
set role authenticated;
select (create_invoice('pro_plus', 1, 'tron', 'USDT')).id as inv3 \gset
reset role;
select amount as amt3 from payment_invoices where id = :'inv3' \gset
select pay_record_transfer('tron', 'USDT', 'tx-3', 0, 'Tfrom', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', :'amt3', now());
select pg_temp.check((select plan_until between now() + interval '58 days' and now() + interval '63 days' from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'продление: ещё месяц к концу срока');
-- не та сумма — перевод ждёт админа; админ привязывает — тариф включается
select pg_temp.check(pay_record_transfer('bsc', 'USDC', 'tx-2', 5, '0xfrom', '0x1111111111111111111111111111111111111111', 127, null) is null, 'ровно 127 вместо 127,xxxx — счёт не найден');
select pg_temp.check((select count(*) from payment_transfers where tx_hash = 'tx-2' and invoice_id is null) = 1, 'перевод без счёта сохранён для админа');
select pg_temp.check(pay_record_transfer('bsc', 'USDC', 'tx-9', 0, '0xfrom', '0x2222222222222222222222222222222222222222', (select amount from payment_invoices where id = :'inv2'), null) is null, 'сумма та, но на чужой адрес — не засчитывается');
select id as tr2 from payment_transfers where tx_hash = 'tx-2' \gset
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.expect_error(format('select admin_attach_transfer(%L, %L)', :'tr2', :'inv2'), 'NOT_ADMIN');
select pg_temp.check(true, 'не админ не привязывает перевод');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select jsonb_array_length(admin_list_payments() -> 'orphans') >= 1), 'админ видит переводы без счёта');
select admin_attach_transfer(:'tr2', :'inv2');
reset role;
select pg_temp.check((select status = 'paid' from payment_invoices where id = :'inv2') and (select plan = 'pro' from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'админ привязал — счёт оплачен, тариф Pro (другой тариф — от сегодня)');
-- 0030 / 0031: биржа удержала комиссию из суммы — тот же хвост, разница в целых центах до 1 USDT (в 0030 было до 2)
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select (create_invoice('pro_plus', 1, 'base', 'USDC')).id as inv4 \gset
reset role;
select amount as amt4 from payment_invoices where id = :'inv4' \gset
select pg_temp.check(:'amt4'::numeric <> round(:'amt4'::numeric, 2), 'хвост счёта — не целые центы');
select pg_temp.check(pay_record_transfer('base', 'USDC', 'tx-fee', 0, '0xfrom', '0x1111111111111111111111111111111111111111', :'amt4'::numeric - 1, null) = :'inv4', 'пришло на 1 USDC меньше (комиссия биржи), хвост тот же — счёт оплачен');
select pg_temp.check((select plan = 'pro_plus' from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'с удержанной комиссией — Pro Plus включился');
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select (create_invoice('pro', 1, 'base', 'USDC')).id as inv5 \gset
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select (create_invoice('pro', 1, 'base', 'USDC')).id as inv6 \gset
reset role;
select amount as amt5 from payment_invoices where id = :'inv5' \gset
select amount as amt6 from payment_invoices where id = :'inv6' \gset
select pg_temp.check((:'amt5'::numeric - :'amt6'::numeric) <> round(:'amt5'::numeric - :'amt6'::numeric, 2), 'у соседних счетов одной цены последние два знака хвоста разные');
-- дальше — с постоянными суммами: хвосты случайные, и примерно раз из ста «сбитый» хвост одного счёта совпадал с хвостом другого (упало в CI 22.12.2026)
update payment_invoices set amount = 12.1234 where id = :'inv5';
update payment_invoices set amount = 12.5678 where id = :'inv6';
select amount as amt6 from payment_invoices where id = :'inv6' \gset
select pg_temp.check(pay_record_transfer('base', 'USDC', 'tx-big', 0, '0xfrom', '0x1111111111111111111111111111111111111111', :'amt6'::numeric - 2.5, null) is null, 'не хватает больше 2 USDC — ждёт админа');
select pg_temp.check(pay_record_transfer('base', 'USDC', 'tx-short', 0, '0xfrom', '0x1111111111111111111111111111111111111111', :'amt6'::numeric - 1.5, null) is null, '0031: не хватает 1,5 USDC (нарочно меньше, хвост тот же) — не засчитывается, ждёт админа');
select pg_temp.check(pay_record_transfer('base', 'USDC', 'tx-round', 0, '0xfrom', '0x1111111111111111111111111111111111111111', 12, null) is null, 'ровно 12 без хвоста — не засчитывается');
select pg_temp.check(pay_record_transfer('base', 'USDC', 'tx-odd', 0, '0xfrom', '0x1111111111111111111111111111111111111111', :'amt6'::numeric - 0.2875, null) is null, 'комиссия с хвостом (0,2875) — хвост сбит, ждёт админа');
select pg_temp.check(pay_record_transfer('base', 'USDC', 'tx-fee6', 0, '0xfrom', '0x1111111111111111111111111111111111111111', :'amt6'::numeric - 0.8, null) = :'inv6', 'пришло на 0,8 меньше — нашёлся именно счёт B');
select pg_temp.check((select status = 'pending' from payment_invoices where id = :'inv5'), 'счёт A при этом не тронут');
-- два счёта с одинаковым хвостом рядом (старые, до 0030) — перевод не угадываем, отдаём админу
insert into payment_invoices (user_id, plan, months, network, token, amount, address)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'pro', 1, 'base', 'USDT', 12.4321, '0x1111111111111111111111111111111111111111'),
       ('bbbbbbbb-0000-0000-0000-000000000002', 'pro', 1, 'base', 'USDT', 13.4321, '0x1111111111111111111111111111111111111111');
select pg_temp.check(pay_record_transfer('base', 'USDT', 'tx-amb', 0, '0xfrom', '0x1111111111111111111111111111111111111111', 12.9321, null) is null, 'подходят два счёта — не угадываем, ждёт админа');
delete from payment_invoices where network = 'base' and token = 'USDT';
-- 0043: оплатили поздно — счёт истёк, но ждёт перевод ещё 3 дня
delete from payment_invoices where status = 'pending';
select pg_temp.check(not pay_watch_due() and (select count(*) from pay_watch_targets()) = 0, '0043: неоплаченных счетов нет — сети не смотрим');
insert into payment_invoices (id, user_id, plan, months, network, token, amount, address, created_at, expires_at)
values ('43000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'pro_plus', 1, 'bsc', 'USDT', 19.0043, '0x1111111111111111111111111111111111111111', now() - interval '6 hours', now() - interval '5 hours');
select pg_temp.check((select count(*) from pay_watch_targets() where network = 'bsc') = 1, '0043: счёт истёк 5 часов назад — перевод ещё ищем');
select pg_temp.check(pay_watch_due(date_trunc('hour', now()) + interval '20 minutes') and not pay_watch_due(date_trunc('hour', now()) + interval '21 minutes'), '0043: старый счёт проверяем раз в 10 минут, а не каждую');
select pg_temp.check(pay_record_transfer('bsc', 'USDT', 'tx-late', 0, '0xfrom', '0x1111111111111111111111111111111111111111', 19.0043, null) = '43000000-0000-0000-0000-000000000001', '0043: заплатил через 5 часов — тариф включился сам');
insert into payment_invoices (id, user_id, plan, months, network, token, amount, address, created_at, expires_at)
values ('43000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'pro_plus', 1, 'bsc', 'USDT', 19.0044, '0x1111111111111111111111111111111111111111', now() - interval '5 days', now() - interval '4 days');
select pg_temp.check((select count(*) from pay_watch_targets()) = 0 and not pay_watch_due(date_trunc('hour', now()) + interval '20 minutes'), '0043: через 3 дня счёт больше не ждём');
select pg_temp.check(pay_record_transfer('bsc', 'USDT', 'tx-old', 0, '0xfrom', '0x1111111111111111111111111111111111111111', 19.0044, null) is null, '0043: перевод позже 3 дней — к админу, а не сам');
update payment_invoices set created_at = now() - interval '30 minutes', expires_at = now() + interval '30 minutes' where id = '43000000-0000-0000-0000-000000000002';
select pg_temp.check(pay_watch_due(date_trunc('hour', now()) + interval '21 minutes'), '0043: свежий счёт — каждую минуту');
delete from payment_invoices where status = 'pending';
set role authenticated;
select pg_temp.expect_error($$select pay_watch_due()$$, 'permission denied');
select pg_temp.expect_error($$select pay_grace()$$, 'permission denied');
select pg_temp.check(true, '0043: служебные функции оплаты из браузера не вызвать');
reset role;
-- 0044 / 0045: купил другой тариф, пока действует оплаченный, — остаток становится днями нового (12 : 19, вверх до дня), в обе стороны; те же числа — plans.test.ts
begin; -- одной транзакцией: now() не меняется, сроки сравниваем точно
select pg_temp.check((select array_agg(plan_credit_days('pro', 'pro_plus', now() + d * interval '1 day') order by n) from unnest(array[19, 23, 365, 0.05, 0, -3]::float8[]) with ordinality x(d, n)) = array[12, 15, 231, 1, 0, 0]
  and plan_credit_days('pro', 'pro_plus', null) = 0, '0044: 19 дней Pro = 12 дней Pro Plus, 23 = 15, 365 = 231');
select pg_temp.check((select array_agg(plan_credit_days('pro_plus', 'pro', now() + d * interval '1 day') order by n) from unnest(array[12, 10, 23, 0.05, 0]::float8[]) with ordinality x(d, n)) = array[19, 16, 37, 1, 0]
  and plan_credit_days('pro', 'pro', now() + interval '9 days') = 0 and plan_credit_days('free', 'pro', now() + interval '9 days') = 0, '0045: обратно — 12 дней Pro Plus = 19 дней Pro; тот же тариф и Basic — ноль');
insert into payment_invoices (id, user_id, plan, months, network, token, amount, address) values
  ('44000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'pro_plus', 1, 'bsc', 'USDT', 19.0051, '0x1111111111111111111111111111111111111111'),
  ('44000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'pro_plus', 3, 'bsc', 'USDT', 55.0052, '0x1111111111111111111111111111111111111111'),
  ('44000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'pro', 1, 'bsc', 'USDT', 12.0053, '0x1111111111111111111111111111111111111111'),
  ('44000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'pro_plus', 1, 'bsc', 'USDT', 19.0054, '0x1111111111111111111111111111111111111111'),
  ('44000000-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'pro_plus', 1, 'bsc', 'USDT', 19.0055, '0x1111111111111111111111111111111111111111'),
  ('44000000-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'pro', 1, 'bsc', 'USDT', 12.0056, '0x1111111111111111111111111111111111111111');
update profiles set plan = 'pro', plan_until = now() + interval '23 days', plan_trial = false where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check(pay_record_transfer('bsc', 'USDT', 'tx-up1', 0, '0xfrom', '0x1111111111111111111111111111111111111111', 19.0051, null) = '44000000-0000-0000-0000-000000000001', '0044: оплата Pro Plus при действующем Pro нашлась');
select pg_temp.check((select plan = 'pro_plus' and plan_until = now() + interval '1 month 15 days' and not plan_trial from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001')
  and (select paid_until = now() + interval '1 month 15 days' from payment_invoices where id = '44000000-0000-0000-0000-000000000001'), '0044: 23 дня Pro + месяц Pro Plus = месяц и 15 дней Pro Plus');
select apply_invoice('44000000-0000-0000-0000-000000000001', 'tx-up1');
select pg_temp.check((select plan_until = now() + interval '1 month 15 days' from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), '0044: тот же счёт второй раз — срок не растёт');
select apply_invoice('44000000-0000-0000-0000-000000000002', 'tx-up2');
select pg_temp.check((select plan_until = now() + interval '1 month 15 days' + interval '3 months' from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), '0044: продление Pro Plus — как раньше, от конца срока');
update profiles set plan_until = now() + interval '10 days' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select apply_invoice('44000000-0000-0000-0000-000000000003', 'tx-down');
select pg_temp.check((select plan = 'pro' and plan_until = now() + interval '1 month 16 days' from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), '0045: 10 дней Pro Plus + месяц Pro = месяц и 16 дней Pro');
update profiles set plan = 'pro_plus', plan_until = now() + interval '7 days', plan_trial = true where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select apply_invoice('44000000-0000-0000-0000-000000000006', 'tx-trial');
select pg_temp.check((select plan = 'pro' and plan_until = now() + interval '1 month' and not plan_trial from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), '0045: пробные дни Pro Plus в дни Pro не превращаются');
update profiles set plan = 'pro', plan_until = now() - interval '1 day' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select apply_invoice('44000000-0000-0000-0000-000000000004', 'tx-up4');
select pg_temp.check((select plan_until = now() + interval '1 month' from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), '0044: Pro уже кончился — просто месяц');
update profiles set plan = 'pro', plan_until = null where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select apply_invoice('44000000-0000-0000-0000-000000000005', 'tx-up5');
select pg_temp.check((select plan_until = now() + interval '1 month' from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'), '0044: бессрочный Pro — дней не выдумываем');
commit;
set role authenticated;
select pg_temp.expect_error($$select plan_credit_days('pro', 'pro_plus', now() + interval '900 days')$$, 'permission denied');
select pg_temp.expect_error($$select apply_invoice('44000000-0000-0000-0000-000000000005', 'x')$$, 'permission denied');
select pg_temp.check(true, '0044: пересчёт и проведение оплаты из браузера не вызвать');
-- гость не платит
reset role;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
set request.jwt.claims = '{"is_anonymous":true}';
select pg_temp.expect_error($$select create_invoice('pro_plus', 1, 'tron', 'USDT')$$, 'GUEST_FORBIDDEN');
select pg_temp.check(true, 'гость демо не создаёт счёт');
reset request.jwt.claims;
reset role;
delete from admins where user_id = 'bbbbbbbb-0000-0000-0000-000000000002';
update profiles set plan = 'free', plan_until = null, plan_trial = false where id = 'aaaaaaaa-0000-0000-0000-000000000001';
update payment_settings set enabled = false, tron_address = null, evm_address = null;
insert into admins (user_id) values ('aaaaaaaa-0000-0000-0000-000000000001') on conflict do nothing;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';

-- 0032: стартовые списки — на языке пользователя (raw_user_meta_data ->> 'lang'): en — английские, иначе русские
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('ffffffff-0000-0000-0000-000000000032', 'en@test', '{"lang":"en","timezone":"Europe/London"}'),
  ('ffffffff-0000-0000-0000-000000000033', 'ru@test', '{"lang":"ru"}'),
  ('ffffffff-0000-0000-0000-000000000034', 'none@test', '{}');
select pg_temp.check((select array_agg(name order by sort_order) from setups where user_id = 'ffffffff-0000-0000-0000-000000000032')
  = array['Breakout', 'Level bounce', 'Retest', 'With the trend', 'Countertrend', 'News'], '0032: новичок на английском — английские сетапы');
select pg_temp.check((select count(*) from mistake_tags where user_id = 'ffffffff-0000-0000-0000-000000000032' and name in ('Late entry', 'No stop', 'Moved the stop')) = 3
  and (select count(*) from emotions where user_id = 'ffffffff-0000-0000-0000-000000000032' and name = 'Calm') = 1, '0032: английские ошибки и эмоции');
select pg_temp.check((select count(*) from setups where user_id = 'ffffffff-0000-0000-0000-000000000032' and name ~ '[а-яё]') = 0
  and (select count(*) from emotions where user_id = 'ffffffff-0000-0000-0000-000000000032' and name ~ '[а-яё]') = 0
  and (select count(*) from mistake_tags where user_id = 'ffffffff-0000-0000-0000-000000000032' and name ~ '[а-яё]') = 0, '0032: у англоязычного ни одного русского названия');
select pg_temp.check((select array_agg(name order by sort_order) from emotions where user_id = 'ffffffff-0000-0000-0000-000000000033')
  = array['Спокоен', 'Уверен', 'Сомнение', 'Страх', 'Жадность', 'Азарт', 'Скука', 'Тильт']
  and (select count(*) from setups where user_id = 'ffffffff-0000-0000-0000-000000000034' and name = 'Пробой уровня') = 1, '0032: ru и без языка — русские, как раньше');
select pg_temp.check((select plan_trial and plan = 'pro_plus' and timezone = 'Europe/London' from profiles where id = 'ffffffff-0000-0000-0000-000000000032'), '0032: пробный Pro Plus и пояс — как раньше');
delete from auth.users where id in ('ffffffff-0000-0000-0000-000000000032', 'ffffffff-0000-0000-0000-000000000033', 'ffffffff-0000-0000-0000-000000000034');

-- 0040: пополнения и выводы — только свои, сумма не ноль, заметка до 200 символов
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into cash_flows (at, amount, note) values ('2026-11-01', 1000, 'пополнение'), ('2026-11-20', -300, 'вывод');
select pg_temp.check((select count(*) from cash_flows where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 2 and (select sum(amount) from cash_flows) = 700, '0040: пополнение и вывод записываются (user_id — свой сам)');
select pg_temp.expect_error($$insert into cash_flows (at, amount) values (now(), 0)$$, 'check constraint');
select pg_temp.check(true, '0040: нулевая сумма отклоняется');
select pg_temp.expect_error($$insert into cash_flows (at, amount, note) values (now(), 5, repeat('x', 201))$$, 'check constraint');
select pg_temp.check(true, '0040: заметка длиннее 200 символов отклоняется');
select pg_temp.expect_error($$insert into cash_flows (user_id, at, amount) values ('bbbbbbbb-0000-0000-0000-000000000002', now(), 5)$$, 'row-level security');
select pg_temp.check(true, '0040: нельзя записать пополнение от имени другого');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from cash_flows) = 0, '0040: B не видит пополнения A');
update cash_flows set amount = 1;
delete from cash_flows;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select sum(amount) from cash_flows) = 700, '0040: B не может изменить или удалить пополнения A');
reset role;
insert into cash_flows (user_id, at, amount) select 'aaaaaaaa-0000-0000-0000-000000000001', now(), 1 from generate_series(1, 998);
set role authenticated;
select pg_temp.expect_error($$insert into cash_flows (at, amount) values (now(), 1)$$, 'CASHFLOW_LIMIT');
select pg_temp.check(true, '0040: больше 1000 строк не записать');
reset role;
delete from cash_flows where note = '' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
set role anon;
select pg_temp.expect_error($$select * from public.cash_flows$$, 'permission denied');
set role authenticated;

-- 0041: свои группы тегов — только свои группы, теги и отметки; чужой тег / чужую сделку не связать; потолки; каскады
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into trades (id, exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl)
values ('aaaaaaaa-4141-0000-0000-000000000000', 'bybit', 'ETHUSDT', 'long', now() - interval '1 hour', now(), 3000, 3100, 3000, 100);
insert into tag_groups (id, name) values ('aaaaaaaa-4141-0000-0000-0000000000a1', 'Таймфрейм');
insert into group_tags (id, group_id, name) values ('aaaaaaaa-4141-0000-0000-0000000000b1', 'aaaaaaaa-4141-0000-0000-0000000000a1', '1ч'),
  ('aaaaaaaa-4141-0000-0000-0000000000b2', 'aaaaaaaa-4141-0000-0000-0000000000a1', '4ч');
insert into trade_group_tags (trade_id, tag_id) values ('aaaaaaaa-4141-0000-0000-000000000000', 'aaaaaaaa-4141-0000-0000-0000000000b1');
select pg_temp.check((select count(*) from trade_group_tags where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1, '0041: группа, теги и отметка на сделке записываются');
select pg_temp.expect_error($$insert into tag_groups (name) values ('Таймфрейм')$$, 'duplicate key');
select pg_temp.check(true, '0041: две группы с одним названием не завести');
select pg_temp.expect_error($$insert into tag_groups (name) values ('   ')$$, 'check constraint');
select pg_temp.check(true, '0041: пустое название группы отклоняется');
select pg_temp.expect_error($$insert into tag_groups (user_id, name) values ('bbbbbbbb-0000-0000-0000-000000000002', 'Чужая')$$, 'row-level security');
select pg_temp.check(true, '0041: нельзя завести группу от имени другого');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from tag_groups) = 0 and (select count(*) from group_tags) = 0 and (select count(*) from trade_group_tags) = 0, '0041: B не видит группы, теги и отметки A');
select pg_temp.expect_error($$insert into group_tags (group_id, name) values ('aaaaaaaa-4141-0000-0000-0000000000a1', 'влез')$$, 'foreign key');
select pg_temp.check(true, '0041: B не может добавить тег в группу A');
insert into tag_groups (id, name) values ('bbbbbbbb-4141-0000-0000-0000000000a1', 'Сессия');
insert into group_tags (id, group_id, name) values ('bbbbbbbb-4141-0000-0000-0000000000b1', 'bbbbbbbb-4141-0000-0000-0000000000a1', 'Азия');
select pg_temp.expect_error($$insert into trade_group_tags (trade_id, tag_id) values ('aaaaaaaa-4141-0000-0000-000000000000', 'bbbbbbbb-4141-0000-0000-0000000000b1')$$, 'foreign key|row-level security');
select pg_temp.check(true, '0041: B не может повесить свой тег на сделку A');
update tag_groups set name = 'взлом' where id = 'aaaaaaaa-4141-0000-0000-0000000000a1';
delete from group_tags where id = 'aaaaaaaa-4141-0000-0000-0000000000b1';
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select name from tag_groups where id = 'aaaaaaaa-4141-0000-0000-0000000000a1') = 'Таймфрейм'
  and (select count(*) from group_tags) = 2, '0041: B не может изменить или удалить группы и теги A');
select pg_temp.expect_error($$insert into trade_group_tags (trade_id, tag_id) values ('aaaaaaaa-4141-0000-0000-000000000000', 'bbbbbbbb-4141-0000-0000-0000000000b1')$$, 'foreign key|row-level security');
select pg_temp.check(true, '0041: нельзя привязать чужой тег к своей сделке');
insert into tag_groups (name) select 'g' || n from generate_series(1, 9) n;
select pg_temp.expect_error($$insert into tag_groups (name) values ('лишняя')$$, 'ROW_LIMIT_REACHED');
select pg_temp.check(true, '0041: больше 10 групп не завести');
delete from tag_groups where name ~ '^g[0-9]$';
-- удалил тег — снялась отметка; удалил группу — ушли её теги
delete from group_tags where id = 'aaaaaaaa-4141-0000-0000-0000000000b1';
select pg_temp.check((select count(*) from trade_group_tags) = 0, '0041: удаление тега снимает его со сделок');
insert into trade_group_tags (trade_id, tag_id) values ('aaaaaaaa-4141-0000-0000-000000000000', 'aaaaaaaa-4141-0000-0000-0000000000b2');
delete from tag_groups where id = 'aaaaaaaa-4141-0000-0000-0000000000a1';
select pg_temp.check((select count(*) from group_tags) = 0 and (select count(*) from trade_group_tags) = 0, '0041: удаление группы удаляет её теги и отметки');
insert into tag_groups (id, name) values ('aaaaaaaa-4141-0000-0000-0000000000a2', 'Сессия');
insert into group_tags (id, group_id, name) values ('aaaaaaaa-4141-0000-0000-0000000000b3', 'aaaaaaaa-4141-0000-0000-0000000000a2', 'Лондон');
insert into trade_group_tags (trade_id, tag_id) values ('aaaaaaaa-4141-0000-0000-000000000000', 'aaaaaaaa-4141-0000-0000-0000000000b3');
delete from trades where id = 'aaaaaaaa-4141-0000-0000-000000000000';
select pg_temp.check((select count(*) from trade_group_tags) = 0 and (select count(*) from group_tags) = 1, '0041: удаление сделки снимает отметки, теги остаются');
reset role;
set role anon;
select pg_temp.expect_error($$select * from public.tag_groups$$, 'permission denied');
select pg_temp.expect_error($$select * from public.trade_group_tags$$, 'permission denied');
set role authenticated;

-- 0042: удалённая сделка биржи запоминается, чтобы синхронизация её не вернула
reset role;
delete from exchange_connections where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and exchange = 'okx';
delete from trades where exchange = 'okx' and user_id in ('aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002');
delete from deleted_trades;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into imports (id, exchange, filename) values
  ('dddddddd-0042-0000-0000-000000000001', 'okx', 'API · первая'),
  ('dddddddd-0042-0000-0000-000000000002', 'okx', 'API · вторая');
insert into trades (id, exchange, symbol, side, entry_at, exit_at, entry_price, exit_price, size_usd, pnl, source, import_id, external_id) values
  ('cccccccc-0042-0000-0000-000000000001', 'okx', 'AUSDT', 'long', now() - interval '1 day', now(), 100, 110, 1000, 100, 'api', 'dddddddd-0042-0000-0000-000000000001', 'okx:1'),
  ('cccccccc-0042-0000-0000-000000000002', 'okx', 'BUSDT', 'long', now() - interval '1 day', now(), 100, 110, 1000, 100, 'api', 'dddddddd-0042-0000-0000-000000000002', 'okx:2'),
  ('cccccccc-0042-0000-0000-000000000003', 'okx', 'CUSDT', 'long', now() - interval '1 day', now(), 100, 110, 1000, 100, 'api', 'dddddddd-0042-0000-0000-000000000002', 'okx:3'),
  ('cccccccc-0042-0000-0000-000000000004', 'okx', 'DUSDT', 'long', now() - interval '1 day', now(), 100, 110, 1000, 100, 'manual', null, null),
  ('cccccccc-0042-0000-0000-000000000005', 'okx', 'EUSDT', 'long', now() - interval '1 day', now(), 100, 110, 1000, 100, 'api', 'dddddddd-0042-0000-0000-000000000001', 'okx:5');
delete from trades where id in ('cccccccc-0042-0000-0000-000000000002', 'cccccccc-0042-0000-0000-000000000004');
select pg_temp.check((select array_agg(external_id) from deleted_trades) = array['okx:2'], '0042: удалённая сделка биржи запомнилась, записанная руками — нет');
select pg_temp.expect_error($$insert into deleted_trades (user_id, exchange, external_id) values ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'x')$$, 'permission denied');
select pg_temp.expect_error($$delete from deleted_trades$$, 'permission denied');
select pg_temp.check(true, '0042: сам пользователь список не меняет');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from deleted_trades) = 0, '0042: B не видит удалённые сделки A');
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
-- отменили первый импорт целиком: его сделки, потом запись о нём
delete from trades where import_id = 'dddddddd-0042-0000-0000-000000000001';
delete from imports where id = 'dddddddd-0042-0000-0000-000000000001';
select pg_temp.check((select array_agg(external_id order by external_id) from deleted_trades) = array['okx:1', 'okx:2', 'okx:5'], '0042: отменённый импорт тоже запомнился');
-- подключил биржу заново, сделки этой биржи ещё есть: отменённый импорт можно загрузить снова, удалённую по одной — нет
reset role;
insert into exchange_connections (user_id, exchange, api_key) values ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'KEY00420001');
select pg_temp.check((select array_agg(external_id) from deleted_trades where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = array['okx:2'], '0042: новый ключ — удалённая по одной не вернётся, отменённый импорт загрузится');
-- «Начать с нуля» и подключил заново — вся история загружается
delete from trades where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and exchange = 'okx';
select pg_temp.check((select count(*) from deleted_trades where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 2, '0042: после «Начать с нуля» старое само не возвращается');
delete from exchange_connections where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and exchange = 'okx';
insert into exchange_connections (user_id, exchange, api_key) values ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'KEY00420002');
select pg_temp.check((select count(*) from deleted_trades where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, '0042: сделок биржи не осталось и подключил заново — память чистая');
delete from exchange_connections where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and exchange = 'okx';
-- сделка для проверки удаления аккаунта ниже: триггер не должен мешать
insert into trades (user_id, exchange, symbol, side, entry_at, entry_price, size_usd, source, external_id)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'okx', 'ZUSDT', 'long', now(), 1, 10, 'api', 'okx:last');

-- 0048: «Сообщить о проблеме» — запись, лимит, гость, 2FA, Телеграм, админка
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
reset request.jwt.claims;
reset role;
delete from net.calls;
set role authenticated;
select report_problem(E'  Календарь пустой\n ', '/calendar?day=2026-12-01', 'Chrome 142 · Windows · 1920×969') as a_report \gset
select pg_temp.check((select text = 'Календарь пустой' and page = '/calendar?day=2026-12-01' and agent like 'Chrome 142%' and status = 'new' from problem_reports where id = :'a_report'), '0048: сообщение записано, пробелы по краям сняты');
reset role;
select pg_temp.check((select count(*) from net.calls) = 1
  and (select url from net.calls) = 'https://proj.example.co/functions/v1/support-bot'
  and (select body from net.calls) = jsonb_build_object('reportId', :'a_report')
  and (select headers ->> 'x-sync-secret' from net.calls) = (select secret from vault.secrets where name = 'cj_sync_secret'), '0048: бот позван с номером сообщения и секретом — без текста и почты');
set role authenticated;
select pg_temp.expect_error($$select report_problem('  a ')$$, 'REPORT_TEXT');
select pg_temp.expect_error($$select report_problem(repeat('я', 2001))$$, 'REPORT_TEXT');
select pg_temp.expect_error($$insert into problem_reports (user_id, text) values ('aaaaaaaa-0000-0000-0000-000000000001', 'мимо функции')$$, 'permission denied');
select pg_temp.expect_error($$update problem_reports set status = 'solved'$$, 'permission denied');
select pg_temp.expect_error($$delete from problem_reports$$, 'permission denied');
select pg_temp.check(true, '0048: из браузера — только через функцию, исправить или удалить нельзя');
select count(report_problem('ещё ' || g)) from generate_series(1, 9) g;
select pg_temp.expect_error($$select report_problem('одиннадцатое')$$, 'REPORT_LIMIT');
select pg_temp.check((select count(*) from problem_reports) = 10, '0048: не больше 10 сообщений за сутки');
-- чужие не видны; гость и вход без кода 2FA — нельзя
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from problem_reports) = 0, '0048: B не видит сообщения A');
select report_problem('Привет от B') as b_report \gset
set request.jwt.claims = '{"is_anonymous":true}';
select pg_temp.expect_error($$select report_problem('гость')$$, 'GUEST_FORBIDDEN');
reset role;
insert into auth.mfa_factors (user_id, status) values ('bbbbbbbb-0000-0000-0000-000000000002', 'verified');
set role authenticated;
set request.jwt.claims = '{"aal":"aal1"}';
select pg_temp.expect_error($$select report_problem('без кода')$$, 'MFA_REQUIRED');
select pg_temp.check((select count(*) from problem_reports) = 0, '0048: 2FA без кода — и свои сообщения не видны');
reset role;
delete from auth.mfa_factors;
reset request.jwt.claims;
set role anon;
select pg_temp.expect_error($$select report_problem('без входа')$$, 'permission denied');
-- Телеграм сломан — сообщение всё равно записано
reset role;
alter function net.http_post(text, jsonb, jsonb, jsonb, int) rename to http_post_off;
set role authenticated;
select report_problem('Телеграм лежит') as b_report2 \gset
select pg_temp.check((select count(*) from problem_reports) = 2, '0048: Телеграм не ответил — сообщение в админке есть');
reset role;
alter function net.http_post_off(text, jsonb, jsonb, jsonb, int) rename to http_post;
-- админ: видит все с почтой, нерешённые сверху
insert into admins (user_id) values ('aaaaaaaa-0000-0000-0000-000000000001') on conflict do nothing;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select count(*) from admin_list_reports()) = 12 and (select email is not null from admin_list_reports() where id = :'b_report'), '0048: админ видит все сообщения и почту');
select admin_set_report_status(:'b_report2', 'working');
select admin_set_report_status(:'b_report', 'solved');
select pg_temp.check((select array_agg(status) from (select status from admin_list_reports() offset 9) x) = array['new', 'working', 'solved']
  and (select id from admin_list_reports() offset 11) = :'b_report' and (select status_at is not null from admin_list_reports() where id = :'b_report'), '0048: порядок — новые, в работе, решённые');
select pg_temp.expect_error($$select admin_set_report_status('00000000-0000-0000-0000-000000000000', 'solved')$$, 'NOT_FOUND');
select pg_temp.expect_error($$select admin_set_report_status('00000000-0000-0000-0000-000000000000', 'closed')$$, 'BAD_STATUS');
-- человек видит статус своих сообщений
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select array_agg(status order by status) from problem_reports) = array['solved', 'working'], '0048: B видит статусы своих сообщений');
reset role;

-- 0049: наборы фильтров — только свои, название не повторяется, потолок, 2FA
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into filter_sets (id, name, query) values ('aaaaaaaa-4949-0000-0000-000000000001', 'Шорты SOL в минус', 'side=short&result=loss&q=SOL');
select pg_temp.check((select count(*) from filter_sets where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1, '0049: набор записывается хозяину');
select pg_temp.expect_error($$insert into filter_sets (name, query) values ('Шорты SOL в минус', 'side=short')$$, 'duplicate key');
select pg_temp.expect_error($$insert into filter_sets (name, query) values ('  ', 'side=short')$$, 'check constraint');
select pg_temp.expect_error($$insert into filter_sets (name, query) values ('Пустой', '')$$, 'check constraint');
select pg_temp.expect_error($$insert into filter_sets (name, query) values ('Длинный', repeat('x', 601))$$, 'check constraint');
select pg_temp.expect_error($$insert into filter_sets (user_id, name, query) values ('bbbbbbbb-0000-0000-0000-000000000002', 'Чужой', 'side=short')$$, 'row-level security');
select pg_temp.check(true, '0049: повтор названия, пустое, слишком длинное и чужое — отклоняются');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
select pg_temp.check((select count(*) from filter_sets) = 0, '0049: B не видит наборы A');
update filter_sets set name = 'взлом' where id = 'aaaaaaaa-4949-0000-0000-000000000001';
delete from filter_sets where id = 'aaaaaaaa-4949-0000-0000-000000000001';
insert into filter_sets (name, query) select 'n' || n, 'side=long' from generate_series(1, 30) n;
select pg_temp.expect_error($$insert into filter_sets (name, query) values ('лишний', 'side=long')$$, 'ROW_LIMIT_REACHED');
select pg_temp.check((select count(*) from filter_sets) = 30, '0049: больше 30 наборов не сохранить');
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select name from filter_sets) = 'Шорты SOL в минус', '0049: B не может изменить или удалить набор A');
reset role;
insert into auth.mfa_factors (user_id, status) values ('aaaaaaaa-0000-0000-0000-000000000001', 'verified');
set role authenticated;
set request.jwt.claims = '{"aal":"aal1"}';
select pg_temp.check((select count(*) from filter_sets) = 0, '0049: 2FA без кода — наборы не видны');
reset role;
delete from auth.mfa_factors;
reset request.jwt.claims;
set role anon;
select pg_temp.expect_error($$select * from public.filter_sets$$, 'permission denied');
reset role;

-- 0050: «Пригласите друга»
reset role;
reset request.jwt.claims;
insert into auth.users (id, email) values
  ('4e4e4e4e-0000-0000-0000-000000000001', 'Ref.Er@gmail.com'),
  ('4e4e4e4e-0000-0000-0000-000000000009', 'basic@test');
-- пригласивший — с оплаченным Pro на 30 дней
update profiles set plan = 'pro', plan_until = now() + interval '30 days', plan_trial = false where id = '4e4e4e4e-0000-0000-0000-000000000001';
set role authenticated;
set request.jwt.claim.sub = '4e4e4e4e-0000-0000-0000-000000000001';
select (my_referral() ->> 'code') as ref_code \gset
select pg_temp.check(:'ref_code' ~ '^[A-Z0-9]{8}$' and (my_referral() ->> 'code') = :'ref_code', '0050: своя ссылка — постоянный код из 8 знаков');
select pg_temp.check((my_referral() ->> 'invited')::int = 0, '0050: пока никого не пригласил');
select pg_temp.expect_error($$select * from referrals$$, 'permission denied');
select pg_temp.expect_error($$insert into referrals (referrer_id, friend_email_key) values (auth.uid(), 'x')$$, 'permission denied');
select pg_temp.expect_error($$select referral_grant(auth.uid(), 365)$$, 'permission denied');
select pg_temp.expect_error($$select referral_attach(auth.uid(), 'AAAAAAAA')$$, 'permission denied');
select pg_temp.expect_error($$update referral_codes set code = 'ZZZZZZZZ'$$, 'permission denied');
set request.jwt.claims = '{"is_anonymous":true}';
select pg_temp.expect_error($$select my_referral()$$, 'GUEST_FORBIDDEN');
reset request.jwt.claims;
reset role;
set role anon;
select pg_temp.expect_error($$select my_referral()$$, 'permission denied');
select pg_temp.expect_error($$select claim_referral('AAAAAAAA')$$, 'permission denied');
reset role;

-- друг по ссылке: сразу 14 дней Pro Plus; пригласившему — пока ничего
insert into auth.users (id, email, raw_user_meta_data) values ('4e4e4e4e-0000-0000-0000-000000000002', 'friend@test', jsonb_build_object('ref', lower(:'ref_code')));
select pg_temp.check((select plan = 'pro_plus' and plan_trial and plan_until between now() + interval '13 days 23 hours' and now() + interval '14 days 1 minute'
  from profiles where id = '4e4e4e4e-0000-0000-0000-000000000002'), '0050: друг по ссылке — 7 пробных + 7 в подарок = 14 дней Pro Plus');
select (select plan_until from profiles where id = '4e4e4e4e-0000-0000-0000-000000000001') as ref_until \gset
set role authenticated;
set request.jwt.claim.sub = '4e4e4e4e-0000-0000-0000-000000000002';
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('bybit', 'BTCUSDT', 'long', now(), 100, 50);
reset role;
select pg_temp.check((select plan_until from profiles where id = '4e4e4e4e-0000-0000-0000-000000000001') = :'ref_until'
  and (select status from referrals where friend_id = '4e4e4e4e-0000-0000-0000-000000000002') = 'pending', '0050: сделка есть, почта не подтверждена — пригласившему ещё ничего');
update auth.users set email_confirmed_at = now() where id = '4e4e4e4e-0000-0000-0000-000000000002';
select pg_temp.check((select plan = 'pro' and plan_until = :'ref_until'::timestamptz + interval '12 days' from profiles where id = '4e4e4e4e-0000-0000-0000-000000000001'),
  '0050: друг подтвердил почту и записал сделку — оплаченный Pro остаётся Pro, +12 дней (7 дней Pro Plus по цене)');
set role authenticated;
set request.jwt.claim.sub = '4e4e4e4e-0000-0000-0000-000000000002';
insert into trades (exchange, symbol, side, entry_at, entry_price, size_usd) values ('bybit', 'ETHUSDT', 'long', now(), 100, 50);
reset role;
select pg_temp.check((select plan_until from profiles where id = '4e4e4e4e-0000-0000-0000-000000000001') = :'ref_until'::timestamptz + interval '12 days',
  '0050: вторая сделка друга — второй раз не начисляется');
set role authenticated;
set request.jwt.claim.sub = '4e4e4e4e-0000-0000-0000-000000000001';
select pg_temp.check((my_referral() ->> 'invited')::int = 1 and (my_referral() ->> 'rewarded')::int = 1, '0050: «приглашено 1 · засчитано 1»');
reset role;

-- наоборот: сначала почта, потом сделка; пригласивший на Basic — 7 дней Pro Plus с сегодня
insert into referral_codes (user_id, code) values ('4e4e4e4e-0000-0000-0000-000000000009', 'BASIC001');
update profiles set plan = 'free', plan_until = null, plan_trial = false where id = '4e4e4e4e-0000-0000-0000-000000000009';
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ('4e4e4e4e-0000-0000-0000-000000000003', 'f3@test', now(), '{"ref":"BASIC001"}');
select pg_temp.check((select plan = 'free' from profiles where id = '4e4e4e4e-0000-0000-0000-000000000009'), '0050: почта подтверждена, сделок нет — ещё не засчитано');
insert into trades (user_id, exchange, symbol, side, entry_at, entry_price, size_usd) values ('4e4e4e4e-0000-0000-0000-000000000003', 'bybit', 'SOLUSDT', 'long', now(), 100, 50);
select pg_temp.check((select plan = 'pro_plus' and plan_trial and plan_until between now() + interval '6 days 23 hours' and now() + interval '7 days 1 minute'
  from profiles where id = '4e4e4e4e-0000-0000-0000-000000000009'), '0050: Basic получает 7 дней Pro Plus с сегодня');

-- накрутка: своя почта (точки и +метка у Gmail), повтор почты после удаления аккаунта, гость, чужой код
insert into auth.users (id, email, raw_user_meta_data) values ('4e4e4e4e-0000-0000-0000-000000000004', 'r.e.f.e.r+2@googlemail.com', jsonb_build_object('ref', :'ref_code'));
select pg_temp.check((select count(*) from referrals where friend_id = '4e4e4e4e-0000-0000-0000-000000000004') = 0
  and (select plan_until < now() + interval '7 days 1 minute' from profiles where id = '4e4e4e4e-0000-0000-0000-000000000004'), '0050: свою же почту (точки, +метка, googlemail) пригласить нельзя');
delete from auth.users where id = '4e4e4e4e-0000-0000-0000-000000000002';
insert into auth.users (id, email, raw_user_meta_data) values ('4e4e4e4e-0000-0000-0000-000000000005', 'Friend+new@test', jsonb_build_object('ref', :'ref_code'));
select pg_temp.check((select count(*) from referrals where friend_id = '4e4e4e4e-0000-0000-0000-000000000005') = 0
  and (select count(*) from referrals where friend_id is null) = 1, '0050: удалил аккаунт и зарегистрировался снова — та же почта второй раз не считается');
insert into auth.users (id, email, is_anonymous, raw_user_meta_data) values ('4e4e4e4e-0000-0000-0000-000000000006', null, true, jsonb_build_object('ref', :'ref_code'));
select pg_temp.check((select count(*) from referrals where friend_id = '4e4e4e4e-0000-0000-0000-000000000006') = 0, '0050: гостя демо пригласить нельзя');
insert into auth.users (id, email, raw_user_meta_data) values ('4e4e4e4e-0000-0000-0000-000000000007', 'wrong@test', '{"ref":"NOPE0000"}');
select pg_temp.check((select count(*) from auth.users where id = '4e4e4e4e-0000-0000-0000-000000000007') = 1
  and (select count(*) from referrals where friend_id = '4e4e4e4e-0000-0000-0000-000000000007') = 0, '0050: чужой код — регистрация проходит, подарка нет');

-- вход через Google: код сайт отдаёт сам, только в первые сутки и один раз
set role authenticated;
set request.jwt.claim.sub = '4e4e4e4e-0000-0000-0000-000000000007';
select pg_temp.check(claim_referral(lower(:'ref_code')) and not claim_referral(:'ref_code'), '0050: claim_referral — новичок привязывается один раз');
select pg_temp.check((select plan_until > now() + interval '13 days' from profiles), '0050: claim_referral — друг получил +7 дней');
reset role;
update auth.users set created_at = now() - interval '2 days' where id = '4e4e4e4e-0000-0000-0000-000000000004';
set role authenticated;
set request.jwt.claim.sub = '4e4e4e4e-0000-0000-0000-000000000004';
select pg_temp.check(not claim_referral('BASIC001'), '0050: claim_referral — старый аккаунт не привязать');
reset role;

-- потолок: 10 засчитанных за год — дальше друг получает, пригласивший нет
insert into referrals (referrer_id, friend_email_key, status, rewarded_at)
  select '4e4e4e4e-0000-0000-0000-000000000001', md5('cap' || g), 'rewarded', now() - interval '1 day' from generate_series(1, 9) g;
select (select plan_until from profiles where id = '4e4e4e4e-0000-0000-0000-000000000001') as ref_until2 \gset
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ('4e4e4e4e-0000-0000-0000-000000000008', 'f8@test', now(), jsonb_build_object('ref', :'ref_code'));
insert into trades (user_id, exchange, symbol, side, entry_at, entry_price, size_usd) values ('4e4e4e4e-0000-0000-0000-000000000008', 'bybit', 'SOLUSDT', 'long', now(), 100, 50);
select pg_temp.check((select status from referrals where friend_id = '4e4e4e4e-0000-0000-0000-000000000008') = 'capped'
  and (select plan_until from profiles where id = '4e4e4e4e-0000-0000-0000-000000000001') = :'ref_until2'
  and (select plan_until > now() + interval '13 days' from profiles where id = '4e4e4e4e-0000-0000-0000-000000000008'), '0050: 11-й друг за год — друг получил дни, пригласивший нет');

-- как дни ложатся на тариф: Pro Plus +7, бессрочный и админ — без изменений
update profiles set plan = 'pro_plus', plan_until = now() + interval '3 days', plan_trial = false where id = '4e4e4e4e-0000-0000-0000-000000000009';
select referral_grant('4e4e4e4e-0000-0000-0000-000000000009', 7);
select pg_temp.check((select plan = 'pro_plus' and not plan_trial and plan_until between now() + interval '9 days 23 hours' and now() + interval '10 days 1 minute'
  from profiles where id = '4e4e4e4e-0000-0000-0000-000000000009'), '0050: оплаченный Pro Plus — +7 дней к концу');
update profiles set plan = 'pro', plan_until = null where id = '4e4e4e4e-0000-0000-0000-000000000009';
select referral_grant('4e4e4e4e-0000-0000-0000-000000000009', 7);
select pg_temp.check((select plan = 'pro' and plan_until is null from profiles where id = '4e4e4e4e-0000-0000-0000-000000000009'), '0050: бессрочный тариф не меняется');
update profiles set plan = 'pro', plan_until = now() - interval '1 day' where id = '4e4e4e4e-0000-0000-0000-000000000009';
select referral_grant('4e4e4e4e-0000-0000-0000-000000000009', 7);
select pg_temp.check((select plan = 'pro_plus' and plan_trial from profiles where id = '4e4e4e4e-0000-0000-0000-000000000009'), '0050: Pro кончился — 7 дней Pro Plus с сегодня');
delete from auth.users where id::text like '4e4e4e4e-%';
select pg_temp.check((select count(*) from referrals) = 0 and (select count(*) from referral_codes) = 0, '0050: удаление аккаунта удаляет его приглашения и код');

-- Удаление аккаунта чистит всё
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select add_exchange_connection('bybit', 'KEY87654321', 'AnotherSecret9');
reset role;
select secret_id as a_secret from exchange_connections where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and exchange = 'bybit' \gset
select pg_temp.check((select count(*) from vault.secrets where id = :'a_secret') = 1, 'перед удалением аккаунта в Vault есть секрет A');
delete from auth.users where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.check((select count(*) from vault.secrets where id = :'a_secret') = 0, 'удаление аккаунта удаляет и секреты API из Vault');
select pg_temp.check((select count(*) from trades where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0
  and (select count(*) from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, 'удаление аккаунта удаляет его данные');
select pg_temp.check((select count(*) from day_notes where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, 'удаление аккаунта удаляет и заметки дня');
select pg_temp.check((select count(*) from cash_flows where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, 'удаление аккаунта удаляет и пополнения / выводы');
select pg_temp.check((select count(*) from tag_groups where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0
  and (select count(*) from group_tags where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, 'удаление аккаунта удаляет и свои группы тегов');
select pg_temp.check((select count(*) from deleted_trades where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, '0042: удаление аккаунта проходит и списка удалённых сделок не оставляет');
select pg_temp.check((select count(*) from problem_reports where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, '0048: удаление аккаунта удаляет и сообщения о проблемах');
select pg_temp.check((select count(*) from filter_sets where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, '0049: удаление аккаунта удаляет и наборы фильтров');

\echo 'ВСЕ ТЕСТЫ БАЗЫ ПРОЙДЕНЫ'
