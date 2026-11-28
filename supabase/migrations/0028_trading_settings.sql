-- =====================================================================
-- 0028 — «Настройки → Торговля» (владелец 28.11.2026): риск на сделку, дневной лимит убытка,
-- комиссии биржи по умолчанию, биржа и плечо по умолчанию в форме сделки.
--  * risk_unit — в чём риск и лимит: 'pct' — % от депозита (profiles.starting_balance), 'usd' — в долларах;
--  * risk_per_trade — R у сделок без стопа = PnL / риск (считается на сайте, в базе не пересчитываем);
--  * daily_loss_limit — сайт предупреждает, когда убыток за день его достиг;
--  * fee_maker / fee_taker — комиссия в процентах (0,055 = 0,055 %), fee_entry / fee_exit — каким ордером обычно вход и выход;
--    в форме новой сделки с пустой комиссией: размер × (ставка входа + ставка выхода);
--  * default_exchange / default_leverage — подставляются в форму новой сделки (пусто — как в прошлой).
-- Менять может только сам человек (RLS профиля как раньше), всё необязательно.
-- =====================================================================

alter table public.profiles
  add column if not exists risk_unit text not null default 'pct' check (risk_unit in ('pct', 'usd')),
  add column if not exists risk_per_trade numeric check (risk_per_trade > 0 and risk_per_trade < 1e9),
  add column if not exists daily_loss_limit numeric check (daily_loss_limit > 0 and daily_loss_limit < 1e9),
  add column if not exists fee_maker numeric check (fee_maker >= 0 and fee_maker <= 5),
  add column if not exists fee_taker numeric check (fee_taker >= 0 and fee_taker <= 5),
  add column if not exists fee_entry text not null default 'taker' check (fee_entry in ('maker', 'taker')),
  add column if not exists fee_exit text not null default 'taker' check (fee_exit in ('maker', 'taker')),
  add column if not exists default_exchange text check (default_exchange ~ '^[a-z0-9_]{1,30}$'),
  add column if not exists default_leverage numeric check (default_leverage >= 1 and default_leverage <= 1000);

-- % от депозита — не больше 100
alter table public.profiles
  add constraint profiles_risk_pct_range check (risk_unit <> 'pct' or ((risk_per_trade is null or risk_per_trade <= 100) and (daily_loss_limit is null or daily_loss_limit <= 100)));

grant update (risk_unit, risk_per_trade, daily_loss_limit, fee_maker, fee_taker, fee_entry, fee_exit, default_exchange, default_leverage)
  on public.profiles to authenticated;
