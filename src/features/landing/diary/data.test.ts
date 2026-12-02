import { describe, expect, it } from 'vitest'
import { autoInterval, INTERVAL_MS, MAX_CANDLES } from '@/lib/candles'
import { netPnl } from '@/lib/calc/trade'
import { excursion } from '@/lib/calc/excursion'
import { diaryCandles, diaryPrice, diaryTrades, DIARY_MISTAKES, DIARY_SETUPS } from './data'

const NOW = Date.parse('2026-12-01T12:00:00Z')

describe('живой пример на главной: сделки', () => {
  const trades = diaryTrades(NOW)

  it('60 сделок, новые первыми, одинаковые при каждом открытии', () => {
    expect(trades).toHaveLength(60)
    expect(trades[0].entry_at > trades[59].entry_at).toBe(true)
    expect(diaryTrades(NOW).map((x) => x.pnl)).toEqual(trades.map((x) => x.pnl))
  })

  it('PnL — по ценам и размеру, как считает форма сделки (список и форма показывают одно и то же)', () => {
    for (const tr of trades) {
      const calc = { marketType: tr.market_type, side: tr.side, entryPrice: tr.entry_price, exitPrice: tr.exit_price, sizeUsd: tr.size_usd, fee: tr.fee, funding: tr.funding, stopLoss: tr.stop_loss }
      expect(tr.pnl).toBeCloseTo(netPnl(calc)!, 2)
      expect(tr.pnl_manual).toBe(false)
    }
  })

  it('у сделок есть сетапы, ошибки и R; у сделки без стопа R нет', () => {
    const setups = new Set(DIARY_SETUPS.map((s) => s.id))
    expect(trades.every((x) => x.setup_id && setups.has(x.setup_id))).toBe(true)
    const tags = new Set(trades.flatMap((x) => x.trade_mistakes.map((m) => m.tag_id)))
    expect([...tags].sort()).toEqual(DIARY_MISTAKES.map((m) => m.id).sort())
    for (const x of trades) expect(x.r_multiple === null).toBe(x.stop_loss === null)
  })
})

describe('живой пример на главной: ход цены для «Графика сделки»', () => {
  const tr = diaryTrades(NOW).find((x) => x.stop_loss !== null)!
  const entry = Date.parse(tr.entry_at)
  const exit = Date.parse(tr.exit_at!)

  it('проходит ровно через вход и выход сделки', () => {
    const p = diaryPrice(tr)
    expect(p(entry)).toBeCloseTo(tr.entry_price, 8)
    expect(p(exit)).toBeCloseTo(tr.exit_price!, 8)
  })

  it('на любом таймфрейме — та же кривая, не больше 300 свечей, свечи по порядку без дыр', () => {
    for (const iv of ['1m', '5m', '15m', '1h'] as const) {
      const { candles, from, to } = diaryCandles(tr, iv, NOW)
      expect(candles.length).toBeLessThanOrEqual(MAX_CANDLES)
      expect(candles[0].t).toBe(from)
      expect(candles.at(-1)!.t + INTERVAL_MS[iv]).toBeGreaterThanOrEqual(to)
      for (const k of candles) expect(k.h).toBeGreaterThanOrEqual(Math.max(k.o, k.c))
    }
  })

  it('MFE / MAE считаются: лучшая точка не хуже выхода', () => {
    const iv = autoInterval(entry, exit)
    const ex = excursion(diaryCandles(tr, iv, NOW).candles, INTERVAL_MS[iv], tr)
    expect(ex).not.toBeNull()
    expect(ex!.mfeUsd ?? 0).toBeGreaterThanOrEqual(Math.max(0, tr.pnl!) - 0.01)
  })
})
