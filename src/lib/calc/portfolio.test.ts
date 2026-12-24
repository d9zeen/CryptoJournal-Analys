import { describe, expect, it } from 'vitest'
import { allocation, coinsBySymbol, costBasis, estimateHistory, heldAmounts, sharedChange24, sharedRows, movers, portfolioRows, portfolioSeries, portfolioTotals, realizedTotal, ringSegmentAt, thinOut, type Coin, type Holding } from './portfolio'

const coin = (symbol: string, price: number | null, rank: number, change_24h: number | null = null, id = symbol.toLowerCase()): Coin => ({
  id, symbol, name: symbol, rank, price, change_24h, change_7d: null, spark: null, icon: null,
})
const coins = [coin('BTC', 100000, 1, 2), coin('ETH', 3000, 2, -5), coin('USDT', 1, 3, 0), coin('BTC', 5, 900, 300, 'fake-btc'), coin('HYPE', 30, 20, 10)]
let n = 0
const h = (symbol: string, amount: number, connection_id: string | null = 'c1', value_usd: number | null = null): Holding => ({
  id: `h${++n}`, connection_id, account: connection_id ? 'spot' : 'manual', symbol, amount, value_usd, note: null, updated_at: '2026-11-16T10:00:00Z',
})

describe('портфель: строки', () => {
  const holdings = [h('BTC', 0.2), h('BTC', 0.3, 'c2'), h('ETH', 2), h('USDT', 1000, null), h('PEPE2', 1e9), h('POLYMARKET', 80, 'c3', 80)]
  const rows = portfolioRows(holdings, coins, { BTC: 80000 })

  it('цена — у настоящей монеты с этим символом, а не у мусорной', () => {
    expect(coinsBySymbol(coins).get('BTC')!.id).toBe('btc')
    const btc = rows.find((r) => r.symbol === 'BTC')!
    expect(btc).toMatchObject({ amount: 0.5, value: 50000, price: 100000, sources: ['c1', 'c2'] })
  })
  it('символ: монета с наибольшей капитализацией среди тех, у кого есть цена (как снимок в базе)', () => {
    const list = [
      { id: 'x-top', symbol: 'X', name: 'X', rank: 1, price: null, change_24h: null, change_7d: null, spark: null, icon: null },
      { id: 'x-2', symbol: 'X', name: 'X2', rank: 50, price: 2, change_24h: null, change_7d: null, spark: null, icon: null },
    ]
    expect(coinsBySymbol(list).get('X')!.id).toBe('x-2')
    expect(coinsBySymbol([list[0]]).get('X')!.id).toBe('x-top')
  })
  it('цена входа: указанная руками, стейблкоин — 1 $, иначе неизвестна', () => {
    expect(rows.find((r) => r.symbol === 'BTC')).toMatchObject({ avgPrice: 80000, avgManual: true, invested: 40000, pnl: 10000, pnlPct: 0.25 })
    // стейблкоин: цена входа 1 $ видна, но во «вложено» и прибыль не идёт (иначе размывает процент по монетам)
    expect(rows.find((r) => r.symbol === 'USDT')).toMatchObject({ avgPrice: 1, avgManual: false, avgSource: 'stable', invested: null, pnl: null })
    expect(rows.find((r) => r.symbol === 'ETH')).toMatchObject({ avgPrice: null, invested: null, pnl: null })
  })
  it('изменение за сутки в $: из стоимости сейчас и %', () => {
    const eth = rows.find((r) => r.symbol === 'ETH')!
    expect(eth.value).toBe(6000)
    expect(eth.change24Usd!).toBeCloseTo(6000 - 6000 / 0.95, 6)
  })
  it('Polymarket — по известной стоимости, без цены входа', () => {
    expect(rows.find((r) => r.symbol === 'POLYMARKET')).toMatchObject({ value: 80, price: null, avgPrice: null, invested: null })
  })
  it('монета без цены — в конце и не в сумме', () => {
    expect(rows[rows.length - 1]).toMatchObject({ symbol: 'PEPE2', value: null, share: 0 })
    const t = portfolioTotals(rows)
    expect(t.value).toBe(50000 + 6000 + 1000 + 80)
    expect(t.unpriced).toBe(1)
    expect(t.priced).toBe(4)
  })
  it('итоги: прибыль только по монетам с ценой входа, без стейблкоинов', () => {
    const t = portfolioTotals(rows)
    expect(t.invested).toBe(40000)
    expect(t.pnl).toBe(10000)
    expect(t.withCost).toBe(1)
    // цена входа бывает у BTC и ETH (USDT — стейблкоин, Polymarket — без цены монеты)
    expect(t.costable).toBe(2)
    expect(t.pnlPct).toBeCloseTo(0.25, 9)
  })
  it('доли в сумме — 100 %, сначала самые дорогие', () => {
    expect(rows.map((r) => r.symbol)).toEqual(['BTC', 'ETH', 'USDT', 'POLYMARKET', 'PEPE2'])
    expect(rows.reduce((a, r) => a + r.share, 0)).toBeCloseTo(1, 9)
  })
  it('фильтр по источнику: одно подключение или «вручную»', () => {
    expect(portfolioRows(holdings, coins, {}, 'c2').map((r) => [r.symbol, r.amount])).toEqual([['BTC', 0.3]])
    expect(portfolioRows(holdings, coins, {}, 'manual').map((r) => r.symbol)).toEqual(['USDT'])
  })
})

describe('портфель: доли, лучшие / худшие, график', () => {
  const rows = portfolioRows([h('BTC', 1), h('ETH', 1), h('USDT', 500), h('HYPE', 10)], coins, {})
  it('кольцо: топ + «Другое»', () => {
    const a = allocation(rows, 2)
    expect(a.map((x) => x.symbol)).toEqual(['BTC', 'ETH', null])
    expect(a[2].value).toBe(800)
  })
  it('лучшая и худшая за 24 ч, стейблкоины не в счёт', () => {
    const m = movers(rows)
    expect(m.best!.symbol).toBe('HYPE')
    expect(m.worst!.symbol).toBe('ETH')
  })
  it('график: период, «сейчас» в конце и линия «если бы всё было в BTC»', () => {
    const now = Date.parse('2026-11-16T12:00:00Z')
    const snaps = [
      { at: '2026-10-01T00:00:00Z', total_usd: 500, btc_price: 50000 },
      { at: '2026-11-10T00:00:00Z', total_usd: 1000, btc_price: 100000 },
      { at: '2026-11-15T00:00:00Z', total_usd: 1100, btc_price: 90000 },
    ]
    const s = portfolioSeries(snaps, '7d', now, { value: 1200, btcPrice: 95000 })
    expect(s.map((p) => p.value)).toEqual([1000, 1100, 1200])
    // 1000 $ в BTC по 100 000 = 0,01 BTC → 900 $ и 950 $
    expect(s.map((p) => p.btc)).toEqual([1000, 900, 950])
    expect(portfolioSeries(snaps, 'all', now).length).toBe(3)
    expect(portfolioSeries([], '7d', now)).toEqual([])
  })
  it('за длинный период — последняя точка в окне (без «пилы» из часовых снимков)', () => {
    const H = 3_600_000
    const pts = Array.from({ length: 48 }, (_, i) => ({ t: i * H, v: i }))
    expect(thinOut(pts, 6 * H).map((p) => p.v)).toEqual([5, 11, 17, 23, 29, 35, 41, 47])
    expect(thinOut(pts, 0)).toHaveLength(48)
    const now = 90 * 86_400_000
    const snaps = Array.from({ length: 24 * 30 }, (_, i) => ({ at: new Date(now - (24 * 30 - i) * H).toISOString(), total_usd: 1000 + (i % 2) * 50, btc_price: 100000 }))
    expect(portfolioSeries(snaps, '3m', now).length).toBeLessThanOrEqual(31)
    expect(portfolioSeries(snaps, '24h', now).length).toBe(24)
  })
})

describe('портфель: оценка до первого снимка', () => {
  const now = Date.parse('2026-11-16T12:00:00Z')
  const withSpark = (c: Coin, spark: number[]): Coin => ({ ...c, spark })
  const cs = [withSpark(coin('BTC', 100000, 1), [80000, 90000, 100000]), coin('USDT', 1, 3), coin('ETH', 3000, 2)]
  const rows = portfolioRows([h('BTC', 0.5), h('USDT', 1000, null), h('POLYMARKET', 80, 'c3', 80)], cs, {})
  it('нынешние монеты × цены недели; без недельной цены — по нынешней стоимости', () => {
    const e = estimateHistory(rows, cs, now, 3)
    expect(e.map((p) => p.value)).toEqual([0.5 * 80000 + 1000 + 80, 0.5 * 90000 + 1000 + 80])
    expect(e[0].t).toBe(now - 7 * 864e5)
    expect(e[1].btcPrice).toBe(90000)
  })
  it('ни у одной монеты нет недельной цены — оценки нет', () => {
    expect(estimateHistory(portfolioRows([h('ETH', 1)], cs, {}), cs, now)).toEqual([])
  })
  it('на графике — пунктиром до первого снимка, стык общий; при истории снимков оценки нет', () => {
    const e = estimateHistory(rows, cs, now, 3)
    const snaps = [{ at: new Date(now - 3_600_000 * 2).toISOString(), total_usd: 51000, btc_price: 100000 }]
    const s = portfolioSeries(snaps, '7d', now, { value: 51080, btcPrice: 100000 }, e)
    expect(s.map((p) => [p.value, p.est])).toEqual([[null, 41080], [null, 46080], [51000, 51000], [51080, null]])
    const old = [{ at: new Date(now - 8 * 864e5).toISOString(), total_usd: 40000, btc_price: 90000 }, ...snaps]
    expect(portfolioSeries(old, 'all', now, undefined, e).every((p) => p.est === null)).toBe(true)
  })
})

describe('портфель: средняя цена из истории покупок', () => {
  const f = (side: 'buy' | 'sell', qty: number, price: number, at: string, fee = 0, fee_asset: string | null = null, asset = 'BTC', quote = 'USDT') => ({ asset, quote, side, qty, price, fee, fee_asset, at })
  it('средневзвешенная: 0,1 по 60 000 + 0,1 по 80 000 → 70 000', () => {
    const b = costBasis([f('buy', 0.1, 60000, '2026-01-01'), f('buy', 0.1, 80000, '2026-02-01')])
    expect(b.BTC.qty).toBeCloseTo(0.2, 12)
    expect(b.BTC.avg).toBeCloseTo(70000, 6)
    expect(b.BTC.realized).toBe(0)
  })
  it('продажа фиксирует прибыль, средняя не меняется; порядок — по времени', () => {
    const b = costBasis([f('sell', 0.1, 90000, '2026-03-01'), f('buy', 0.2, 70000, '2026-01-01')])
    expect(b.BTC.qty).toBeCloseTo(0.1, 12)
    expect(b.BTC.avg).toBeCloseTo(70000, 6)
    expect(b.BTC.realized).toBeCloseTo(2000, 6)
  })
  it('комиссии: в монете — меньше монет, в котировке — дороже покупка и меньше выручка', () => {
    const b = costBasis([f('buy', 1, 100, '2026-01-01', 0.01, 'BTC'), f('sell', 0.5, 120, '2026-02-01', 0.6, 'USDT')])
    // куплено 0,99 за 100 $ → средняя 101,0101…; продано 0,5 по 120 минус 0,6 $
    expect(b.BTC.avg).toBeCloseTo(100 / 0.99, 6)
    expect(b.BTC.realized).toBeCloseTo(0.5 * 120 - 0.6 - 0.5 * (100 / 0.99), 6)
  })
  it('продали больше купленного (монеты пришли переводом) — лишнее не считаем; всё продано — средняя заново', () => {
    const b = costBasis([f('buy', 1, 100, '2026-01-01'), f('sell', 3, 150, '2026-02-01'), f('buy', 1, 200, '2026-03-01')])
    expect(b.BTC.realized).toBeCloseTo((150 - 100) * 1, 6)
    expect(b.BTC.avg).toBeCloseTo(200, 6)
  })
  it('монеты ушли без продажи (вывод, обмен), потом куплены снова: средняя — только по новым (аудит 22.12.2026)', () => {
    const fills = [f('buy', 6, 4000, '2026-01-01'), f('buy', 1, 2500, '2026-06-01')]
    expect(costBasis(fills, { BTC: 1 }).BTC).toMatchObject({ qty: 1, avg: 2500, realized: 0 })
    // всё ушло — средней нет; продажа новых считается от их цены, а не от старых
    expect(costBasis(fills, {}).BTC).toMatchObject({ qty: 0, avg: null })
    expect(costBasis([...fills, f('sell', 1, 3000, '2026-07-01')], {}).BTC).toMatchObject({ qty: 0, avg: null, realized: 500 })
  })
  it('прибыль от продаж до вывода не теряется; на бирже столько же или больше — считаем как есть', () => {
    const fills = [f('buy', 1, 100, '2026-01-01'), f('sell', 1, 150, '2026-02-01'), f('buy', 6, 4000, '2026-03-01'), f('buy', 1, 2500, '2026-04-01')]
    expect(costBasis(fills, { BTC: 1 }).BTC).toMatchObject({ qty: 1, avg: 2500, realized: 50 })
    expect(costBasis(fills, { BTC: 7 })).toEqual(costBasis(fills))
    expect(costBasis(fills, { BTC: 20 })).toEqual(costBasis(fills))
  })
  it('вывели часть, остаток продали — прибыль только с проданного', () => {
    const b = costBasis([f('buy', 2, 100, '2026-01-01'), f('sell', 1, 150, '2026-02-01')], {})
    expect(b.BTC).toMatchObject({ qty: 0, realized: 50 })
  })
  it('TON на бирже = GRAM в портфеле: средняя и прибыль находятся', () => {
    const b = costBasis([f('buy', 10, 3, '2026-01-01', 0.01, 'TON', 'TON')], { GRAM: 9.99 })
    expect(b.TON).toBeUndefined()
    expect(b.GRAM.qty).toBeCloseTo(9.99, 9)
    expect(b.GRAM.avg).toBeCloseTo(30 / 9.99, 9)
  })
  it('сколько монет сейчас — со всех счетов вместе', () => {
    expect(heldAmounts([h('BTC', 0.5), h('BTC', 0.25, null), h('ETH', 2)])).toEqual({ BTC: 0.75, ETH: 2 })
  })
  it('котировка не в долларах (ETHBTC) — в цену входа не идёт', () => {
    expect(costBasis([f('buy', 1, 0.05, '2026-01-01', 0, null, 'ETH', 'BTC')])).toEqual({})
  })
  it('в портфеле: руками важнее истории, история важнее «стейблкоин = 1 $»; сколько куплено на биржах', () => {
    const basis = costBasis([f('buy', 0.25, 80000, '2026-01-01'), f('buy', 2, 2500, '2026-01-02', 0, null, 'ETH'), f('sell', 1, 3000, '2026-02-01', 0, null, 'ETH')])
    const rows = portfolioRows([h('BTC', 0.5), h('ETH', 1)], coins, { ETH: 2000 }, null, basis)
    expect(rows.find((r) => r.symbol === 'BTC')).toMatchObject({ avgPrice: 80000, avgSource: 'trades', covered: 0.5, invested: 40000 })
    expect(rows.find((r) => r.symbol === 'ETH')).toMatchObject({ avgPrice: 2000, avgSource: 'manual', realized: 500 })
    expect(realizedTotal(basis)).toBeCloseTo(500, 6)
  })
})

describe('портфель по ссылке', () => {
  const coins = [
    { symbol: 'BTC', share: 0.6, change_24h: 10, color: '#f7931a' },
    { symbol: 'USDT', share: 0.4, change_24h: 0 },
  ]
  it('доли — как в своём портфеле: кольцо и цвета; суммы скрыты — стоимость только для пропорций', () => {
    const rows = sharedRows(coins)
    expect(allocation(rows).map((a) => [a.symbol, a.share, a.color])).toEqual([['BTC', 0.6, '#f7931a'], ['USDT', 0.4, null]])
    expect(movers(rows).best!.symbol).toBe('BTC')
    expect(sharedRows([{ symbol: 'ETH', share: 1, value: 3000 }])[0].value).toBe(3000)
  })
  it('изменение портфеля за сутки по долям: BTC +10 % при доле 60 % → портфель ≈ +5,77 %', () => {
    // вчера: 0,6 / 1,1 + 0,4 = 0,94545… → сегодня 1 / 0,94545 − 1
    expect(sharedChange24(coins)!).toBeCloseTo(1 / (0.6 / 1.1 + 0.4) - 1, 9)
    expect(sharedChange24([{ symbol: 'X', share: 1 }])).toBeNull()
  })
})

describe('сверка с настоящим портфелем (19.11.2026, после «только спот»)', () => {
  // числа из базы: Bybit — фандинг, Earn и монеты единого счёта (USDT под фьючерсы туда уже не попадают)
  const c = (symbol: string, rank: number, price: number, change_24h: number | null) => ({ id: symbol.toLowerCase(), symbol, name: symbol, rank, price, change_24h, change_7d: null, spark: null, icon: null })
  const coins = [c('USDT', 3, 1, 0), c('XAUT', 30, 3707.93, -1.0988), c('DOGE', 13, 0.059258, 0.10358), c('APE', 287, 0.079842, -1.64462), c('NIGHT', 82, 0.04423547, -4.5092), c('NEAR', 21, 3.38, 1.57936), c('HYPE', 10, 68.19, -0.55822), c('SERAPH', 3279, 0.00197368, null)]
  const hs = [h('HYPE', 0.00012248, 'b'), h('NEAR', 0.007, 'b'), h('SERAPH', 0.0772, 'b'), h('NIGHT', 1.52474361, 'b'), h('XAUT', 0.005139, 'b'), h('APE', 5.58449, 'b'), h('DOGE', 519.064, 'b'), h('USDT', 1002.5712, 'b'), h('USDT', 199.8508, 'b'), h('APE', 204.77502, 'b'), h('XAUT', 0.099845, 'b')]
  const f = (asset: string, side: 'buy' | 'sell', qty: number, price: number, fee: number, fee_asset: string, at: string) => ({ asset, quote: 'USDT', side, qty, price, fee, fee_asset, at })
  const fills = [
    f('APE', 'buy', 148.14, 1.35, 0.14814, 'APE', '2025-01-06T14:37:04Z'),
    f('APE', 'buy', 56.84, 1.35, 0.05684, 'APE', '2025-01-06T23:31:48Z'),
    f('DOGE', 'buy', 520, 0.38455, 0.936, 'DOGE', '2024-11-21T19:39:24Z'),
    f('NEAR', 'buy', 213, 2.35, 0.213, 'NEAR', '2026-06-16T02:30:41Z'),
    f('NEAR', 'sell', 212.78, 2.5, 0.53195, 'USDT', '2026-09-09T10:26:51Z'),
  ]
  const basis = costBasis(fills)
  const t = portfolioTotals(portfolioRows(hs, coins, {}, null, basis))
  it('стоимость = Σ количество × цена; USDT фандинга и Earn — по 1 $', () => {
    expect(t.value).toBeCloseTo(1639.35, 1)
    expect(t.priced).toBe(8)
  })
  it('вложено и прибыль — по средней цене покупок (APE 1,35, DOGE 0,385) и стейблкоину по 1 $', () => {
    expect(t.withCost).toBe(3) // APE, DOGE, NEAR (USDT — стейблкоин, не в счёт; SERAPH в этом наборе без покупок)
    expect(t.costable).toBe(7)
    expect(basis.APE.avg).toBeCloseTo(1.3514, 3)
    expect(basis.DOGE.avg).toBeCloseTo(0.38524, 4)
    // вложено — только монеты: APE 284 $ + DOGE 200 $ + NEAR; прибыль −436 $ = −90 % (раньше USDT размывал до −26 %)
    expect(t.invested).toBeCloseTo(284.27 + 199.966 + 0.01645, 0)
    expect(t.pnl).toBeCloseTo(16.8 + 30.76 + 0.024 - t.invested, 0)
    expect(t.pnlPct).toBeCloseTo(-0.9, 1)
  })
  it('зафиксировано: NEAR купили по 2,35 (комиссия монетами → средняя 2,3524), продали по 2,5 — +30,88 $ за вычетом комиссии', () => {
    const avg = (213 * 2.35) / (213 - 0.213)
    expect(realizedTotal(basis)).toBeCloseTo((2.5 - avg) * 212.78 - 0.53195, 2)
  })
  it('за 24 ч: XAUT −1,1 % от 389 $ и APE −1,6 % от 17 $ — около −4,6 $', () => {
    expect(t.change24Usd).toBeCloseTo(-4.58, 1)
  })
})

import { sortCoinRows, type PortfolioRow } from './portfolio'
describe('sortCoinRows — таблица монет сортируется (аудит 04.12.2026)', () => {
  const r = (symbol: string, value: number | null, pnl: number | null, change24: number | null = null): PortfolioRow =>
    ({ symbol, value, pnl, change24, invested: pnl === null ? null : 100 } as PortfolioRow)
  const rows = [r('BTC', 500, 50, 2), r('ETH', 300, -20, -1), r('XYZ', null, null), r('SOL', 100, 80, 5)]
  const syms = (xs: PortfolioRow[]) => xs.map((x) => x.symbol).join(' ')
  it('по прибыли в обе стороны, без значения — внизу', () => {
    expect(syms(sortCoinRows(rows, { key: 'pnl', dir: 'desc' }))).toBe('SOL BTC ETH XYZ')
    expect(syms(sortCoinRows(rows, { key: 'pnl', dir: 'asc' }))).toBe('ETH BTC SOL XYZ')
  })
  it('по монете — по алфавиту, по 24 ч, по стоимости', () => {
    expect(syms(sortCoinRows(rows, { key: 'coin', dir: 'asc' }))).toBe('BTC ETH SOL XYZ')
    expect(syms(sortCoinRows(rows, { key: 'change', dir: 'desc' }))).toBe('SOL BTC ETH XYZ')
    expect(syms(sortCoinRows(rows, { key: 'value', dir: 'asc' }))).toBe('SOL ETH BTC XYZ')
  })
  it('исходный массив не меняется', () => {
    sortCoinRows(rows, { key: 'coin', dir: 'desc' })
    expect(syms(rows)).toBe('BTC ETH XYZ SOL')
  })
})

describe('ringSegmentAt — какой кусок кольца под мышью', () => {
  const shares = [0.6, 0.35, 0.04, 0.01]
  it('крупные куски — по месту на круге', () => {
    expect(ringSegmentAt(shares, 0.1)).toBe(0)
    expect(ringSegmentAt(shares, 0.7)).toBe(1)
    expect(ringSegmentAt(shares, -0.5)).toBe(0)
  })
  it('мелкий кусок ловится и рядом с собой, из двух мелких — ближний', () => {
    expect(ringSegmentAt(shares, 0.995)).toBe(3)
    expect(ringSegmentAt(shares, 0.01)).toBe(3)
    expect(ringSegmentAt(shares, 0.965)).toBe(2)
    expect(ringSegmentAt(shares, 0.05)).toBe(0)
  })
  it('одна монета — весь круг, пусто — ничего', () => {
    expect(ringSegmentAt([1], 0.99)).toBe(0)
    expect(ringSegmentAt([], 0.5)).toBe(-1)
  })
})
