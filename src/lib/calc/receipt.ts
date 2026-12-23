/**
 * Чек сделки «Поделиться» (владелец 23.12.2026): только проценты и R — ни долларов, ни комиссии.
 * Процент — чистый результат сделки (после комиссии и фандинга, как везде в дневнике) к своим деньгам в ней:
 * PnL / (размер / плечо). Поэтому знак всегда как у сделки в дневнике, и с R он не расходится.
 */
import type { Trade } from '@/types/db'

export type ReceiptNumbers = {
  /** плечо; null — плеча нет или оно неизвестно (1): в чеке без «×» */
  leverage: number | null
  /** результат в %, с учётом плеча */
  pct: number | null
  /** результат в R; null — строки R в чеке нет */
  r: number | null
}

export function receiptNumbers(t: Pick<Trade, 'market_type' | 'leverage' | 'size_usd' | 'pnl' | 'r_multiple'>): ReceiptNumbers {
  const lev = Number(t.leverage)
  const leverage = t.market_type !== 'spot' && Number.isFinite(lev) && lev > 1 ? lev : null
  const size = Number(t.size_usd)
  const pct = t.pnl === null || !(size > 0) ? null : (Number(t.pnl) / (size / (leverage ?? 1))) * 100
  return { leverage, pct, r: t.r_multiple === null ? null : Number(t.r_multiple) }
}

/** Знаков после запятой у процента: крупный — короче, чтобы итог чека читался с одного взгляда */
export const pctDigits = (pct: number): number => (Math.abs(pct) >= 1000 ? 0 : Math.abs(pct) >= 10 ? 1 : 2)
