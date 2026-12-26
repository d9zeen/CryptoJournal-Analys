/** Типы строк базы данных (см. supabase/migrations). */
import type { MarketType, Side } from '@/lib/calc/trade'

/** free — Basic, pro — Pro, pro_plus — Pro Plus (src/lib/plans.ts) */
export type Plan = 'free' | 'pro' | 'pro_plus'
export type TradeSource = 'manual' | 'import' | 'api'

export type Profile = {
  id: string
  display_name: string | null
  plan: Plan
  plan_until: string | null
  /** пробный Pro Plus на 7 дней при регистрации (0016); админ выдал тариф — false */
  plan_trial: boolean
  timezone: string
  starting_balance: number | null
  locale: 'ru' | 'en'
  /** палитра прибыли / убытка (0015), см. src/lib/palette.ts */
  palette: string
  /** своя пара «плюс / минус» (0051), вид — pairToText в src/lib/customTheme.ts; остаётся, даже если выбрана готовая палитра */
  palette_own?: string | null
  /** «Настройки → Торговля» (0028): риск и дневной лимит — в % от депозита или в $ */
  risk_unit: 'pct' | 'usd'
  risk_per_trade: number | null
  daily_loss_limit: number | null
  /** комиссия в процентах (0.055 = 0,055 %) и каким ордером обычно вход / выход */
  fee_maker: number | null
  fee_taker: number | null
  fee_entry: 'maker' | 'taker'
  fee_exit: 'maker' | 'taker'
  default_exchange: string | null
  default_leverage: number | null
  /** 0039: |PnL| не больше этой суммы — сделка в безубыток (ни плюс, ни минус); null / 0 — только ровно ноль */
  breakeven_usd: number | null
  /** 0039: правила — убыток на сделку (в risk_unit) и плечо не больше; нарушившие сделки отмечаются в списке */
  max_loss_per_trade: number | null
  max_leverage: number | null
  /** 0039: стоп и тейк новой сделки, % от цены входа */
  default_stop_pct: number | null
  default_take_pct: number | null
  created_at: string
  updated_at: string
}

export type ListKind = 'setups' | 'mistake_tags' | 'emotions'

export type ListItem = {
  id: string
  user_id: string
  name: string
  archived: boolean
  sort_order: number
  created_at: string
}

export type Trade = {
  id: string
  user_id: string
  exchange: string
  market_type: MarketType
  symbol: string
  /** название рынка (Polymarket: вопрос и исход) — показывается вместо кода */
  title?: string | null
  side: Side
  entry_at: string
  exit_at: string | null
  entry_price: number
  exit_price: number | null
  size_usd: number
  leverage: number
  fee: number
  funding: number
  stop_loss: number | null
  take_profit: number | null
  pnl: number | null
  pnl_manual: boolean
  r_multiple: number | null
  /** R посчитан на сайте от риска из настроек — у сделки нет стопа (lib/calc/tradingSettings.ts, не из базы) */
  r_assumed?: boolean
  /** сделка в безубыток по настройке breakeven_usd (0039) — ставит useTrades (withEven), не из базы */
  even?: boolean
  setup_id: string | null
  emotion_id: string | null
  note: string | null
  screenshot_path: string | null
  source: TradeSource
  import_id: string | null
  external_id: string | null
  created_at: string
  updated_at: string
}

/** Скриншот сделки (их может быть несколько) */
export type TradeScreenshot = {
  id: string
  trade_id: string
  path: string
  sort_order: number
  created_at: string
}

/** Сделка вместе с id тегов ошибок и скриншотами */
export type TradeWithTags = Trade & {
  trade_mistakes: { tag_id: string }[]
  trade_screenshots?: TradeScreenshot[]
  /** теги своих групп (0041); нет таблицы (миграция не применена) — поля нет */
  trade_group_tags?: { tag_id: string }[]
}

/** Своя группа тегов (0041): «Таймфрейм», «Сессия»… */
export type TagGroup = {
  id: string
  user_id: string
  name: string
  archived: boolean
  sort_order: number
  created_at: string
}

/** Тег внутри своей группы (0041) */
export type GroupTag = TagGroup & { group_id: string }

/** Набор фильтров списка сделок (0049): query — строка адреса списка (features/trades/filters.ts viewQuery) */
export type FilterSet = {
  id: string
  user_id: string
  name: string
  query: string
  created_at: string
}

/** Поля, которые отправляем при создании/изменении */
export type TradeInput = Omit<Trade, 'user_id' | 'created_at' | 'updated_at' | 'source' | 'import_id' | 'external_id'>

/** Заметка дня в календаре (0017): одна на день, до 2000 символов; записать — только Pro Plus */
/** Пополнение (amount > 0) или вывод (< 0) — 0040 */
export type CashFlowRow = {
  id: string
  user_id: string
  at: string
  amount: number
  note: string
  created_at: string
}

export type DayNote = {
  id: string
  user_id: string
  day: string // YYYY-MM-DD
  text: string
  created_at: string
  updated_at: string
}

export type Usage = {
  plan: Plan
  month: string
  trades_created: number
  trade_limit: number | null
}

/** Строка админки (функция admin_list_users) */
export type AdminUser = {
  id: string
  email: string | null
  created_at: string
  last_sign_in_at: string | null
  plan: Plan
  plan_until: string | null
  plan_trial: boolean
  effective_plan: Plan
  trades_month: number
  trades_total: number
  is_admin: boolean
}
