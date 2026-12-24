/** Кривые рынков для полосы «Разбора» (MarketStrip): у каждого рынка — свой масштаб во всю высоту, иначе маленький рынок рядом с большим — прямая линия */
import { MARKET_TABS, marketTabOf, type MarketTab } from '@/features/trades/filters'
import { monotonePath } from '@/lib/calc/monthCurve'
import { closedTrades, downsampleEquity, equityCurve, type StatTrade } from '@/lib/calc/stats'
import type { MarketType } from '@/lib/calc/trade'

/** поле рисунка (растягивается по колонке): кривая — от 0 до END, дальше запас, чтобы соседние не слипались */
export const W = 100
export const END = 90
export const H = 60
const PAD = 5

export type MarketTrade = StatTrade & { market_type: MarketType }
export type MarketStripItem = { key: MarketTab; count: number; pnl: number; line: string; area: string; end: number; zero: number }

/** рынки со сделками (и выбранный) + их кривые, каждая в своём масштабе; первым — «Все» */
export function marketStrips(trades: MarketTrade[], value: MarketTab): MarketStripItem[] {
  return (['', ...MARKET_TABS] as MarketTab[])
    .map((key) => {
      const closed = closedTrades(key ? trades.filter((tr) => marketTabOf(tr.market_type) === key) : trades)
      // equityCurve уже начинается с нуля
      return { key, count: closed.length, cum: downsampleEquity(equityCurve(closed), 60).map((p) => p.cum) }
    })
    .filter((s) => !s.key || s.count > 0 || s.key === value)
    .map(({ key, count, cum }) => {
      const [lo, hi] = [Math.min(...cum), Math.max(...cum)]
      const y = (v: number) => (hi === lo ? H - PAD : PAD + ((hi - v) / (hi - lo)) * (H - 2 * PAD))
      const pnl = cum[cum.length - 1]
      const line = count ? monotonePath(cum.map((v, i) => ({ x: (i / Math.max(1, cum.length - 1)) * END, y: y(v) }))) : ''
      return { key, count, pnl, line, area: line && `${line}L${END},${y(0)}L0,${y(0)}Z`, end: y(pnl) / H, zero: y(0) }
    })
}
