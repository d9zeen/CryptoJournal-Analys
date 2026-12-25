import { describe, expect, it } from 'vitest'
import { tradeBill } from './tradePaper'

const base = { marketType: 'linear', side: 'long', entryPrice: 41.2, exitPrice: 43.05, sizeUsd: 1240, fee: 1.36, funding: -0.42 } as const

describe('tradeBill — строки чека складываются в итог', () => {
  it('long: цена + комиссии + фандинг = PnL, процент — ход цены', () => {
    const b = tradeBill({ ...base, pnl: 53.9 })!
    expect(b).toMatchObject({ gross: 55.68, fee: 1.36, funding: -0.42 })
    expect(b.move).toBeCloseTo(0.0449, 4)
  })
  it('сходится до цента на случайных суммах', () => {
    for (let i = 0; i < 500; i++) {
      const [pnl, fee, funding] = [Math.sin(i) * 900, Math.abs(Math.cos(i * 3)) * 7, Math.sin(i * 7) * 2]
      const b = tradeBill({ ...base, fee, funding, pnl })!
      expect(Math.round((b.gross - b.fee + b.funding) * 100)).toBe(Math.round(pnl * 100))
    }
  })
  it('short в плюс: цена упала, сумма положительная', () => {
    const b = tradeBill({ ...base, side: 'short', entryPrice: 100, exitPrice: 90, sizeUsd: 1000, fee: 1, funding: 0, pnl: 99 })!
    expect(b).toEqual({ gross: 100, fee: 1, funding: 0, move: -0.1 })
  })
  it('сумма биржи не из разницы цен — без процента, чтобы не врать', () => {
    expect(tradeBill({ ...base, pnl: 20 })).toMatchObject({ gross: 21.78, move: null })
  })
  it('открытая сделка — чека нет; проигравшая ставка (выход 0) — −100 %', () => {
    expect(tradeBill({ ...base, exitPrice: null, pnl: null })).toBeNull()
    expect(tradeBill({ marketType: 'prediction', side: 'long', entryPrice: 0.4, exitPrice: 0, sizeUsd: 50, pnl: -50 })).toMatchObject({ gross: -50, move: -1 })
  })
})
