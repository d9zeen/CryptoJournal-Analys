/**
 * Чек на странице сделки (25.12.2026): из чего сложился результат. Что показала цена, минус комиссии, плюс-минус фандинг = итог.
 * Суммы — в целых центах: то, что человек видит в чеке, сходится до цента, если сложить строки самому.
 */
import { grossPnl, type TradeCalcInput } from './trade'

export type TradeBill = {
  /** результат до комиссии и фандинга, $ */
  gross: number
  fee: number
  funding: number
  /** насколько сдвинулась цена от входа до выхода (0,0449 = +4,49 %); null — сумма не из разницы цен (так прислала биржа или вписано руками) */
  move: number | null
}

const cents = (n: number) => Math.round(n * 100)

export function tradeBill(t: TradeCalcInput & { pnl: number | null }): TradeBill | null {
  if (t.pnl === null || !Number.isFinite(t.pnl)) return null
  const fee = cents(t.fee ?? 0)
  const funding = cents(t.funding ?? 0)
  const gross = (cents(t.pnl) + fee - funding) / 100
  const byPrice = grossPnl(t)
  // биржа округляет цены: до 1 % (или 2 цента) — та же сумма
  const same = byPrice !== null && Math.abs(byPrice - gross) <= Math.max(0.02, Math.abs(gross) * 0.01)
  return { gross, fee: fee / 100, funding: funding / 100, move: same ? (t.exitPrice! - t.entryPrice) / t.entryPrice : null }
}
