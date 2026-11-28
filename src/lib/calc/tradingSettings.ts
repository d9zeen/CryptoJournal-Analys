/**
 * «Настройки → Торговля» (0028): риск на сделку, дневной лимит убытка, комиссии по умолчанию.
 * Только расчёты — без React и базы, покрыты тестами (tradingSettings.test.ts).
 */
import { zonedParts } from '@/lib/tz'

export type TradingSettings = {
  starting_balance: number | null
  risk_unit: 'pct' | 'usd'
  risk_per_trade: number | null
  daily_loss_limit: number | null
  fee_maker: number | null
  fee_taker: number | null
  fee_entry: 'maker' | 'taker'
  fee_exit: 'maker' | 'taker'
}

const pos = (n: number | string | null | undefined): number | null => {
  const v = n === null || n === undefined || n === '' ? NaN : Number(n)
  return Number.isFinite(v) && v > 0 ? v : null
}

/** Сумма в $ из настройки: в долларах — как есть, в % — от депозита (депозита нет — null) */
function toUsd(s: Pick<TradingSettings, 'risk_unit' | 'starting_balance'>, value: number | null): number | null {
  const v = pos(value)
  if (v === null) return null
  if (s.risk_unit === 'usd') return v
  const balance = pos(s.starting_balance)
  return balance === null ? null : (balance * v) / 100
}

/** Риск на сделку в $ — из него R у сделок без стопа */
export function riskPerTradeUsd(s: TradingSettings | null | undefined): number | null {
  return s ? toUsd(s, s.risk_per_trade) : null
}

/** Дневной лимит убытка в $ (положительное число) */
export function dailyLossLimitUsd(s: TradingSettings | null | undefined): number | null {
  return s ? toUsd(s, s.daily_loss_limit) : null
}

/** Ставка комиссии в % за вход (+ выход, если сделка закрыта); null — комиссии в настройках не заданы */
export function defaultFeeRatePct(s: TradingSettings | null | undefined, closed: boolean): number | null {
  if (!s) return null
  const rate = (kind: 'maker' | 'taker') => {
    const v = kind === 'maker' ? s.fee_maker : s.fee_taker
    return v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v)
  }
  const entry = rate(s.fee_entry)
  if (entry === null) return null
  if (!closed) return entry
  const exit = rate(s.fee_exit)
  return exit === null ? null : entry + exit
}

/** Комиссия по умолчанию в $: размер × ставка. Нет размера или ставки — null */
export function defaultFeeUsd(sizeUsd: number | null | undefined, ratePct: number | null): number | null {
  if (ratePct === null || sizeUsd === null || sizeUsd === undefined || !Number.isFinite(sizeUsd) || sizeUsd <= 0) return null
  return Math.round(sizeUsd * ratePct) / 100 // 2 знака после запятой
}

type RTrade = {
  r_multiple: number | string | null
  stop_loss: number | string | null
  pnl: number | string | null
  market_type?: string
  /** R посчитан от риска из настроек (у сделки нет стопа) */
  r_assumed?: boolean
}

/**
 * У сделок без стопа (импорт, API, ручные без стопа) R нет. Если в настройках задан риск на сделку —
 * R = PnL / риск. Сохранённый R (со стопом) не трогаем. Предсказания (Polymarket) — без R.
 */
export function withAssumedR<T extends RTrade>(trades: T[], riskUsd: number | null): T[] {
  if (riskUsd === null || !(riskUsd > 0)) return trades
  let changed = false
  const out = trades.map((t) => {
    if (t.r_multiple !== null || t.stop_loss !== null || t.pnl === null || t.market_type === 'prediction') return t
    const pnl = Number(t.pnl)
    if (!Number.isFinite(pnl)) return t
    changed = true
    return { ...t, r_multiple: Math.round((pnl / riskUsd) * 10000) / 10000, r_assumed: true }
  })
  return changed ? out : trades
}

/** Итог закрытых сделок за день day ('YYYY-MM-DD') по дню закрытия в поясе пользователя — для дневного лимита убытка */
export function dayPnl(trades: { exit_at: string | null; pnl: number | string | null }[], day: string, timeZone: string): number {
  let sum = 0
  for (const t of trades) {
    if (!t.exit_at || t.pnl === null) continue
    const v = Number(t.pnl)
    if (Number.isFinite(v) && zonedParts(t.exit_at, timeZone).date === day) sum += v
  }
  return Math.round(sum * 100) / 100
}

/** Лимит достигнут: убыток за день не меньше лимита */
export const lossLimitHit = (pnl: number, limitUsd: number | null): boolean => limitUsd !== null && pnl < 0 && -pnl >= limitUsd
