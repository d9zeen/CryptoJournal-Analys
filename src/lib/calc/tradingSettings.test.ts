import { describe, expect, it } from 'vitest'
import { dailyLossLimitUsd, dayPnl, defaultFeeRatePct, defaultFeeUsd, lossLimitHit, maxLossPerTradeUsd, priceAtPct, riskPerTradeUsd, riskRules, ruleBreaks, withAssumedR, withEven, type TradingSettings } from './tradingSettings'

const base: TradingSettings = {
  starting_balance: 5000,
  risk_unit: 'pct',
  risk_per_trade: 1,
  daily_loss_limit: 3,
  fee_maker: 0.02,
  fee_taker: 0.055,
  fee_entry: 'taker',
  fee_exit: 'taker',
}

describe('риск и лимит', () => {
  it('в % — от депозита', () => {
    expect(riskPerTradeUsd(base)).toBe(50)
    expect(dailyLossLimitUsd(base)).toBe(150)
  })
  it('в % без депозита — не считаем', () => {
    expect(riskPerTradeUsd({ ...base, starting_balance: null })).toBeNull()
  })
  it('в $ — как есть, депозит не нужен', () => {
    const s = { ...base, risk_unit: 'usd' as const, risk_per_trade: 40, daily_loss_limit: 200, starting_balance: null }
    expect(riskPerTradeUsd(s)).toBe(40)
    expect(dailyLossLimitUsd(s)).toBe(200)
  })
  it('не задано / ноль / нет профиля — null', () => {
    expect(riskPerTradeUsd({ ...base, risk_per_trade: null })).toBeNull()
    expect(riskPerTradeUsd({ ...base, risk_per_trade: 0 })).toBeNull()
    expect(riskPerTradeUsd(null)).toBeNull()
  })
  it('числа строкой из базы (numeric)', () => {
    expect(riskPerTradeUsd({ ...base, risk_per_trade: '2' as unknown as number, starting_balance: '1000' as unknown as number })).toBe(20)
  })
})

describe('комиссия по умолчанию', () => {
  it('закрытая сделка: вход + выход', () => {
    expect(defaultFeeRatePct(base, true)).toBeCloseTo(0.11)
    expect(defaultFeeRatePct({ ...base, fee_entry: 'maker' }, true)).toBeCloseTo(0.075)
  })
  it('открытая: только вход', () => {
    expect(defaultFeeRatePct(base, false)).toBeCloseTo(0.055)
  })
  it('ставка не задана — null', () => {
    expect(defaultFeeRatePct({ ...base, fee_taker: null }, true)).toBeNull()
    expect(defaultFeeRatePct({ ...base, fee_maker: null, fee_entry: 'taker' }, true)).toBeCloseTo(0.11)
  })
  it('в долларах: 1 000 $ × 0,11 % = 1,10 $', () => {
    expect(defaultFeeUsd(1000, 0.11)).toBe(1.1)
    expect(defaultFeeUsd(null, 0.11)).toBeNull()
    expect(defaultFeeUsd(1000, null)).toBeNull()
  })
})

describe('R по риску из настроек', () => {
  const t = (o: Partial<{ r_multiple: number | null; stop_loss: number | null; pnl: number | null; market_type: string }>) => ({
    r_multiple: null,
    stop_loss: null,
    pnl: 100,
    market_type: 'linear',
    ...o,
  })
  it('без стопа — PnL / риск, помечено', () => {
    const [a] = withAssumedR<ReturnType<typeof t> & { r_assumed?: boolean }>([t({ pnl: -25 })], 50)
    expect(a.r_multiple).toBe(-0.5)
    expect(a.r_assumed).toBe(true)
  })
  it('со стопом и сохранённым R — не трогаем', () => {
    const list = [t({ stop_loss: 90, r_multiple: 2 })]
    expect(withAssumedR(list, 50)).toBe(list)
  })
  it('открытая сделка, предсказание, нет риска — без R', () => {
    const list = [t({ pnl: null }), t({ market_type: 'prediction' })]
    expect(withAssumedR(list, 50)).toBe(list)
    const one = [t({})]
    expect(withAssumedR(one, null)).toBe(one)
  })
})

describe('дневной лимит убытка', () => {
  const trades = [
    { exit_at: '2026-11-28T08:00:00Z', pnl: -100 },
    { exit_at: '2026-11-28T21:30:00Z', pnl: -80 }, // в Москве это уже 29-е
    { exit_at: '2026-11-27T10:00:00Z', pnl: 500 },
    { exit_at: null, pnl: null },
  ]
  it('итог дня — по дню закрытия в поясе', () => {
    expect(dayPnl(trades, '2026-11-28', 'UTC')).toBe(-180)
    expect(dayPnl(trades, '2026-11-28', 'Europe/Moscow')).toBe(-100)
  })
  it('лимит: убыток дошёл до него — да; меньше, плюс, лимита нет — нет', () => {
    expect(lossLimitHit(-150, 150)).toBe(true)
    expect(lossLimitHit(-149.99, 150)).toBe(false)
    expect(lossLimitHit(200, 150)).toBe(false)
    expect(lossLimitHit(-500, null)).toBe(false)
  })
})

describe('безубыток (0039)', () => {
  const list = [{ pnl: 5 }, { pnl: -5 }, { pnl: 5.01 }, { pnl: 0 }, { pnl: null }]
  it('|PnL| не больше порога — even, граница входит; открытую не трогаем', () => {
    expect(withEven(list, 5).map((t) => (t as { even?: boolean }).even ?? false)).toEqual([true, true, false, true, false])
    expect(withEven([{ pnl: '-4.9' }], '5')[0]).toMatchObject({ even: true })
  })
  it('порог не задан или ноль — тот же список', () => {
    expect(withEven(list, null)).toBe(list)
    expect(withEven(list, 0)).toBe(list)
  })
})

describe('правила риска (0039)', () => {
  const rules = riskRules({ ...base, max_loss_per_trade: 2, max_leverage: 10 })
  const t = (pnl: number | null, leverage: number, market_type = 'linear') => ({ pnl, leverage, market_type })
  it('убыток на сделку в % — от депозита', () => {
    expect(rules).toEqual({ maxLossUsd: 100, maxLeverage: 10 })
    expect(maxLossPerTradeUsd({ ...base, risk_unit: 'usd', max_loss_per_trade: 70 })).toBe(70)
  })
  it('ровно лимит — не нарушение, больше — нарушение', () => {
    expect(ruleBreaks(t(-100, 10), rules)).toEqual([])
    expect(ruleBreaks(t(-100.5, 10), rules)).toEqual(['loss'])
    expect(ruleBreaks(t(300, 20), rules)).toEqual(['leverage'])
    expect(ruleBreaks(t(-300, 20), rules)).toEqual(['loss', 'leverage'])
  })
  it('открытая сделка — только плечо; у спота и опционов плеча нет; правил нет — ничего', () => {
    expect(ruleBreaks(t(null, 20), rules)).toEqual(['leverage'])
    expect(ruleBreaks(t(10, 20, 'option'), rules)).toEqual([])
    expect(ruleBreaks(t(-1000, 100), riskRules(base))).toEqual([])
  })
})

describe('стоп и тейк в % от входа (0039)', () => {
  it('лонг и шорт — в разные стороны', () => {
    expect(priceAtPct(100, 'long', 2, 'stop')).toBe(98)
    expect(priceAtPct(100, 'long', 4, 'take')).toBe(104)
    expect(priceAtPct(100, 'short', 2, 'stop')).toBe(102)
    expect(priceAtPct(100, 'short', 4, 'take')).toBe(96)
  })
  it('точность — не грубее цены входа и не меньше 5 значащих цифр', () => {
    expect(priceAtPct(67123.4, 'long', 1, 'stop')).toBe(66452.2)
    expect(priceAtPct(0.00001234, 'long', 3, 'stop')).toBe(0.00001197)
    expect(priceAtPct(0.5, 'long', 3, 'stop')).toBe(0.485)
  })
  it('нет цены, процента или стоп ушёл за ноль — null', () => {
    expect(priceAtPct(null, 'long', 2, 'stop')).toBeNull()
    expect(priceAtPct(100, 'long', null, 'stop')).toBeNull()
    expect(priceAtPct(100, 'short', 100, 'take')).toBeNull()
  })
})
