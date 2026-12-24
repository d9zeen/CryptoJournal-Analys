import { describe, expect, it } from 'vitest'
import { H, marketStrips, type MarketTrade } from './marketStrips'

let n = 0
const tr = (market_type: MarketTrade['market_type'], pnl: number): MarketTrade => ({
  id: `t${++n}`,
  side: 'long',
  symbol: 'BTCUSDT',
  entry_at: new Date(Date.UTC(2026, 8, n)).toISOString(),
  exit_at: new Date(Date.UTC(2026, 8, n, 4)).toISOString(),
  pnl,
  r_multiple: null,
  setup_id: null,
  emotion_id: null,
  tagIds: [],
  market_type,
}) as unknown as MarketTrade

/** насколько кривая занимает высоту поля, 0…1 */
const height = (line: string) => {
  const ys = [...line.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => Number(m[2]))
  return (Math.max(...ys) - Math.min(...ys)) / H
}

describe('кривые рынков в «Разборе»', () => {
  // случай владельца 24.12.2026: фьючерсы ходят на тысячи, опционы — на сотни
  const trades = [9785, -12786, 2826].map((p) => tr('linear', p)).concat([-360, -207, 88, -114, 186, -17].map((p) => tr('option', p)))

  it('у каждого рынка свой масштаб: опционы рядом с фьючерсами — не прямая линия', () => {
    const items = marketStrips(trades, '')
    expect(items.map((s) => [s.key, s.count])).toEqual([['', 9], ['futures', 3], ['option', 6]])
    for (const s of items) expect(height(s.line), s.key || 'all').toBeGreaterThan(0.8)
  })

  it('кривая начинается с первой сделки, без ровного куска в начале', () => {
    const option = marketStrips(trades, '').find((s) => s.key === 'option')!
    expect(option.line.match(/C/g)).toHaveLength(6)
  })

  it('линия нуля — у каждого своя, конец кривой не выходит из поля', () => {
    const option = marketStrips(trades, '').find((s) => s.key === 'option')!
    expect(option.pnl).toBeCloseTo(-424)
    // рынок только в минусе: ноль — сверху, конец — ниже нуля
    expect(option.zero).toBeLessThan(H / 4)
    expect(option.end * H).toBeGreaterThan(option.zero)
    for (const s of marketStrips(trades, '')) expect(s.end).toBeGreaterThan(0)
    for (const s of marketStrips(trades, '')) expect(s.end).toBeLessThan(1)
  })

  it('рынок без сделок — только выбранный и без кривой; сделки в ноль не ломают рисунок', () => {
    expect(marketStrips(trades, 'spot').find((s) => s.key === 'spot')).toMatchObject({ count: 0, pnl: 0, line: '', area: '' })
    const flat = marketStrips([tr('option', 0), tr('option', 0)], '').find((s) => s.key === 'option')!
    expect(flat.line).not.toContain('NaN')
  })
})
