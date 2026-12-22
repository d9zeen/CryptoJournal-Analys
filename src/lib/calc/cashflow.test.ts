import { describe, expect, it } from 'vitest'
import { capitalAt, capitalFn, flowTotals, netFlows } from './cashflow'
import { drawdown, type ClosedTrade } from './stats'

const flows = [
  { at: '2026-11-01T00:00:00Z', amount: 1000 },
  { at: '2026-11-15T12:00:00Z', amount: -300 },
  { at: '2026-12-01T00:00:00Z', amount: 500 },
]

describe('пополнения и выводы', () => {
  it('сумма до момента включительно', () => {
    expect(netFlows(flows)).toBe(1200)
    expect(netFlows(flows, '2026-10-31T23:59:59Z')).toBe(0)
    expect(netFlows(flows, '2026-11-15T12:00:00Z')).toBe(700)
    expect(netFlows(flows, '2026-11-20T00:00:00Z')).toBe(700)
  })
  it('капитал = депозит + пополнения − выводы; без денег — null', () => {
    expect(capitalAt(5000, flows)).toBe(6200)
    expect(capitalAt(5000, flows, '2026-11-02T00:00:00Z')).toBe(6000)
    expect(capitalAt(null, flows, '2026-11-02T00:00:00Z')).toBe(1000)
    expect(capitalAt(null, [], null)).toBeNull()
    expect(capitalAt(100, [{ at: '2026-11-01T00:00:00Z', amount: -100 }])).toBeNull()
  })
  it('функция капитала: нет ни депозита, ни пополнений — null', () => {
    expect(capitalFn(null, [])).toBeNull()
    expect(capitalFn(5000, [])?.('2026-01-01T00:00:00Z')).toBe(5000)
    expect(capitalFn(0, flows)?.('2026-12-02T00:00:00Z')).toBe(1200)
  })
  it('итоги для настроек', () => {
    expect(flowTotals(5000, flows)).toEqual({ deposits: 1500, withdrawals: 300, capital: 6200 })
  })
})

describe('просадка в % — от капитала на момент пика', () => {
  const tr = (exit: string, pnl: number): ClosedTrade => ({
    id: exit,
    side: 'long',
    symbol: 'BTCUSDT',
    entry_at: exit,
    exit_at: exit,
    pnl,
    r: null,
    setup_id: null,
    emotion_id: null,
    tagIds: [],
  })
  const closed = [tr('2026-11-02T00:00:00Z', 100), tr('2026-11-03T00:00:00Z', -50)]
  it('без пополнений — как раньше: от стартового депозита', () => {
    expect(drawdown(closed, 1000).pct).toBeCloseTo(50 / 1100)
  })
  it('пополнение до пика увеличивает базу', () => {
    expect(drawdown(closed, 1000, [{ at: '2026-11-01T00:00:00Z', amount: 1000 }]).pct).toBeCloseTo(50 / 2100)
  })
  it('депозита нет, но было пополнение — процент считается', () => {
    expect(drawdown(closed, null, [{ at: '2026-11-01T00:00:00Z', amount: 1000 }]).pct).toBeCloseTo(50 / 1100)
    expect(drawdown(closed, null).pct).toBeNull()
  })
})
