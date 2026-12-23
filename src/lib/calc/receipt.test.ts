import { describe, expect, it } from 'vitest'
import { pctDigits, receiptNumbers } from './receipt'

const base = { market_type: 'linear', leverage: 5, size_usd: 1000, pnl: 49, r_multiple: 2.1 } as const

describe('чек сделки', () => {
  it('процент — чистый результат к своим деньгам: размер 1000 $ с плечом 5 — своих 200 $', () => {
    expect(receiptNumbers(base)).toEqual({ leverage: 5, pct: 24.5, r: 2.1 })
  })
  it('плеча нет (1 — или неизвестно из файла) — процент без плеча и без «×»', () => {
    const n = receiptNumbers({ ...base, leverage: 1 })
    expect(n.leverage).toBeNull()
    expect(n.pct).toBeCloseTo(4.9)
  })
  it('спот — всегда без плеча, даже если в базе оно записано', () => {
    const n = receiptNumbers({ ...base, market_type: 'spot', leverage: 5 })
    expect(n.leverage).toBeNull()
    expect(n.pct).toBeCloseTo(4.9)
  })
  it('нет R — null (строки в чеке не будет), убыток — со знаком минус', () => {
    const n = receiptNumbers({ ...base, pnl: -30, r_multiple: null })
    expect(n.r).toBeNull()
    expect(n.pct).toBeCloseTo(-15)
  })
  it('числа из базы могут прийти строками', () => {
    expect(receiptNumbers({ ...base, size_usd: '1000', pnl: '49', leverage: '5' } as never).pct).toBeCloseTo(24.5)
  })
  it('крупный процент — короче', () => {
    expect([pctDigits(4.9), pctDigits(-24.5), pctDigits(1234)]).toEqual([2, 1, 0])
  })
})
