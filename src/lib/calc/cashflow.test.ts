import { describe, expect, it } from 'vitest'
import { capitalAt, capitalPath, flowTotals, hasCapital, netFlows } from './cashflow'
import { drawdown, equityCurve, summarize, type ClosedTrade } from './stats'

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
  it('есть от чего считать проценты: депозит или пополнение', () => {
    expect(hasCapital(null, [])).toBe(false)
    expect(hasCapital(null, [{ at: '2026-11-01T00:00:00Z', amount: -100 }])).toBe(false)
    expect(hasCapital(5000, [])).toBe(true)
    expect(hasCapital(0, flows)).toBe(true)
  })
  it('итоги для настроек', () => {
    expect(flowTotals(5000, flows)).toEqual({ deposits: 1500, withdrawals: 300, capital: 6200, fromProfit: 0 })
    expect(flowTotals(5000, flows, 1000)).toEqual({ deposits: 1500, withdrawals: 300, capital: 6500, fromProfit: 300 })
  })
})

describe('вывод прибыли депозит не уменьшает (лимит и «% от депозита» не выключаются)', () => {
  const out = [{ at: '2026-11-15T00:00:00Z', amount: -3000 }]
  it('внёс 1 000, заработал 5 000, вывел 3 000 — депозит по-прежнему 1 000', () => {
    expect(capitalAt(1000, out, null, 5000)).toBe(1000)
  })
  it('вывел больше прибыли — остаток из депозита', () => {
    expect(capitalAt(1000, out, null, 2500)).toBe(500)
  })
  it('вывел всё — процентов нет; вывел больше, чем было по дневнику, — прибыль мимо дневника, депозит на месте', () => {
    expect(capitalAt(1000, out, null, 2000)).toBeNull()
    expect(capitalAt(1000, out, null, 500)).toBe(1000)
  })
  it('сколько заработано, ещё не знаем — считаем, что выводили прибыль', () => {
    expect(capitalAt(1000, out, null, Infinity)).toBe(1000)
  })
})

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
const d = (day: string) => `2026-11-${day}T00:00:00Z`

describe('просадка в % — от денег на счёте в пик', () => {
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
  it('месяц: заработанное раньше тоже на счёте — 20 %, а не 200 %', () => {
    // депозит 1 000, до ноября +9 000, в ноябре −2 000
    expect(drawdown([tr(d('05'), -2000)], 1000, [], 9000)).toEqual({ usd: 2000, pct: expect.closeTo(0.2, 9) })
    // те же сделки за всё время — тот же процент
    expect(drawdown([tr('2026-10-05T00:00:00Z', 9000), tr(d('05'), -2000)], 1000).pct).toBeCloseTo(0.2)
    // сколько было раньше, ещё не знаем — без процента, а не с неверным
    expect(drawdown([tr(d('05'), -2000)], 1000, [], null).pct).toBeNull()
  })
  it('после пополнения — не больше 100 %', () => {
    // 1 000 → −500 (−50 %), пополнил на 10 000, −2 000 от 10 500 (−19 %)
    const dd = drawdown([tr(d('02'), -500), tr(d('10'), -2000)], 1000, [{ at: d('05'), amount: 10000 }])
    expect(dd.pct).toBeCloseTo(1 - 0.5 * (8500 / 10500))
    expect(dd.usd).toBe(2500)
  })
  it('вывод прибыли — не просадка, дальше процент от того, что осталось', () => {
    expect(drawdown([tr(d('02'), 5000), tr(d('10'), -600)], 1000, [{ at: d('05'), amount: -3000 }]).pct).toBeCloseTo(0.2)
    expect(drawdown([tr(d('02'), 5000)], 1000, [{ at: d('05'), amount: -3000 }]).pct).toBe(0)
  })
  it('потерял больше, чем записано на счёте, — 100 %, не больше', () => {
    expect(drawdown([tr(d('02'), -1500), tr(d('03'), -500)], 1000).pct).toBe(1)
  })
})

describe('кривая в % к депозиту', () => {
  const pct = (points: { cumPct?: number }[]) => points.map((p) => Math.round((p.cumPct ?? NaN) * 100) / 100)
  it('без пополнений — как раньше: PnL к депозиту', () => {
    expect(pct(equityCurve([tr(d('02'), 100), tr(d('03'), -50)], 1000))).toEqual([0, 10, 5])
    expect(summarize([tr(d('02'), 100), tr(d('03'), -50)], 1000).pnlPct).toBeCloseTo(0.05)
  })
  it('пополнение не обваливает набранное: было +50 %, стало +51 %, а не +5,1 %', () => {
    const list = [tr(d('02'), 500), tr(d('10'), 100)]
    const flow = [{ at: d('05'), amount: 9000 }]
    expect(pct(equityCurve(list, 1000, flow))).toEqual([0, 50, 51])
    // то же число — под «Итоговым PnL»
    expect(summarize(list, 1000, flow).pnlPct).toBeCloseTo(0.51)
  })
  it('сделки раньше первого пополнения — проценты от него, а не доллары', () => {
    expect(pct(equityCurve([tr(d('02'), 300), tr(d('10'), 100)], null, [{ at: d('05'), amount: 1000 }]))).toEqual([0, 30, 40])
  })
  it('нет ни депозита, ни пополнений — без процентов', () => {
    expect(equityCurve([tr(d('02'), 300)])[1]).not.toHaveProperty('cumPct')
    expect(summarize([tr(d('02'), 300)]).pnlPct).toBeNull()
  })
  it('перед каждой сделкой: депозит и деньги на счёте; вывел всё — проценты от последнего депозита', () => {
    const flow = [{ at: d('05'), amount: -1500 }]
    expect(capitalPath([tr(d('02'), 500), tr(d('10'), 100)], 1000, flow)).toEqual([
      { base: 1000, equity: 1000 },
      { base: 1000, equity: 0 },
    ])
  })
})
