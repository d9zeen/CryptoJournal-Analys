import { describe, expect, it } from 'vitest'
import { costBasis } from '@/lib/calc/portfolio'
import { netPnl } from '@/lib/calc/trade'
import { findTwins } from '@/lib/import/twins'
import { SALE_GAP_MS, spotTrades, type StoredSpotFill } from './spotTrades'

const T0 = Date.UTC(2026, 5, 1, 12)
const MIN = 60_000
let id = 0
const f = (side: 'buy' | 'sell', qty: number, price: number, min: number, over: Partial<StoredSpotFill> = {}): StoredSpotFill => ({
  connection_id: 'c1', external_id: `bb:${String(++id).padStart(6, '0')}`, asset: 'HYPE', quote: 'USDT', side, qty, price, fee: 0, fee_asset: null, at: new Date(T0 + min * MIN).toISOString(), ...over,
})
const run = (fills: StoredSpotFill[], held?: Record<string, number>, over = {}) => spotTrades(fills, { connection: 'c1', exchange: 'bybit', now: T0 + 1e6 * MIN, held, ...over })

describe('спот → сделки', () => {
  it('покупка кусками и продажа одним ордером из кусков — одна сделка со средними ценами', () => {
    const [t, ...rest] = run([f('buy', 10, 60, 0), f('buy', 30, 64, 60), f('sell', 15, 70, 500), f('sell', 25, 70.4, 500)])
    expect(rest).toEqual([])
    expect(t).toMatchObject({ exchange: 'bybit', market_type: 'spot', symbol: 'HYPEUSDT', side: 'long', leverage: 1, entry_price: 63, exit_price: 70.25, size_usd: 2520, fee: 0, pnl_manual: false })
    expect(t.pnl).toBeCloseTo(40 * 7.25, 6)
    expect(t.entry_at).toBe(new Date(T0).toISOString())
    expect(t.exit_at).toBe(new Date(T0 + 500 * MIN).toISOString())
    expect(t.external_id).toMatch(/^s:bb:/)
  })

  it('купил и держит — не сделка; продал часть — сделка только на неё, остаток ждёт', () => {
    expect(run([f('buy', 10, 60, 0)])).toEqual([])
    const ts = run([f('buy', 10, 60, 0), f('sell', 4, 70, 100), f('sell', 6, 50, 9000)])
    expect(ts.map((t) => [t.size_usd, t.pnl])).toEqual([[240, 40], [360, -60]])
    expect(new Set(ts.map((t) => t.external_id)).size).toBe(2)
  })

  it('комиссия монетой: хвост не держит позицию, следующая покупка — новая сделка; PnL сходится с формулой дневника', () => {
    const ts = run([
      f('buy', 100, 10, 0, { fee: 0.1, fee_asset: 'HYPE' }), f('sell', 99.88, 12, 100, { fee: 1.19856, fee_asset: 'USDT' }),
      f('buy', 50, 20, 5000), f('sell', 50, 19, 6000),
    ])
    expect(ts).toHaveLength(2)
    expect(ts[0].fee).toBeCloseTo(1 + 1.19856, 6)
    expect(ts[0].pnl).toBeCloseTo(200 - 2.19856, 6)
    expect(ts[1]).toMatchObject({ entry_price: 20, pnl: -50, entry_at: new Date(T0 + 5000 * MIN).toISOString() })
    for (const t of ts) expect(netPnl({ marketType: 'spot', side: 'long', entryPrice: t.entry_price, exitPrice: t.exit_price, sizeUsd: t.size_usd, fee: t.fee, funding: 0 })).toBeCloseTo(t.pnl, 6)
  })

  it('без покупки в истории — не пишем; продал больше, чем куплено, — считаем купленную часть', () => {
    expect(run([f('sell', 3, 2000, 0, { asset: 'STETH' })])).toEqual([])
    const [t] = run([f('buy', 10, 60, 0), f('sell', 20, 66, 100, { fee: 2, fee_asset: 'USDT' })])
    expect(t).toMatchObject({ size_usd: 600, fee: 1, pnl: 59 })
  })

  it('старые монеты вывели — цена входа только по оставшимся, как «Зафиксировано» в портфеле', () => {
    const fills = [f('buy', 6, 4000, 0), f('buy', 1, 2500, 90_000), f('sell', 1, 2600, 90_100)]
    expect(run(fills, { HYPE: 0 })[0].pnl).toBeCloseTo(100, 6)
    expect(run(fills, { HYPE: 0 })[0].pnl).toBeCloseTo(costBasis(fills, { HYPE: 0 }).HYPE.realized, 6)
  })

  it('стейблкоины, пары не к доллару и мелочь до 1 $ — мимо', () => {
    expect(run([
      f('buy', 100, 0.99, 0, { asset: 'USDC' }), f('sell', 100, 1, 50, { asset: 'USDC' }),
      f('buy', 1, 0.05, 0, { quote: 'BTC' }), f('sell', 1, 0.06, 50, { quote: 'BTC' }),
      f('buy', 1, 0.5, 0, { asset: 'PEPE' }), f('sell', 1, 0.6, 50, { asset: 'PEPE' }),
    ])).toEqual([])
  })

  it('продажа идёт прямо сейчас — ждём, пока ордер исполнится; потом номер сделки тот же', () => {
    const fills = [f('buy', 10, 60, 0), f('sell', 4, 70, 100)]
    const sold = T0 + 100 * MIN
    expect(run(fills, undefined, { now: sold + SALE_GAP_MS - 1 })).toEqual([])
    const a = run([...fills, f('sell', 6, 70, 105)])
    expect(a).toHaveLength(1)
    expect(a[0].external_id).toBe(`s:${fills[1].external_id}`)
    expect(a[0].size_usd).toBe(600)
  })

  it('порядок строк в базе на сделки не влияет', () => {
    const fills = [f('buy', 10, 60, 0), f('sell', 3, 70, 100), f('sell', 7, 71, 100), f('buy', 5, 50, 900), f('sell', 5, 55, 990)]
    expect(run([...fills].reverse())).toEqual(run(fills))
  })

  it('купил на одной бирже, продал на другой — сделку пишет та, где продали; GRAM и TON — одна монета', () => {
    const fills = [f('buy', 10, 5, 0, { asset: 'TON', connection_id: 'c2' }), f('sell', 10, 6, 100, { asset: 'GRAM' })]
    expect(run(fills)).toMatchObject([{ pnl: 10 }])
    expect(run(fills, undefined, { connection: 'c2', exchange: 'okx' })).toEqual([])
  })

  it('комиссия в BNB — по цене BNB в тот момент', () => {
    const [t] = run([f('buy', 10, 60, 0, { fee: 0.001, fee_asset: 'BNB' }), f('sell', 10, 70, 100, { fee: 0.002, fee_asset: 'BNB' })], undefined, { bnbPrice: () => 1000 })
    expect(t.fee).toBeCloseTo(3, 9)
    expect(t.pnl).toBeCloseTo(97, 9)
  })

  it('та же позиция уже записана из файла целиком — куски по API узнаются как двойник', () => {
    const ts = run([f('buy', 10, 60, 0), f('sell', 4, 70, 100), f('sell', 6, 75, 300)])
    const whole = { external_id: 'f:abc', symbol: 'HYPEUSDT', side: 'long', entry_at: ts[0].entry_at, exit_at: ts[1].exit_at, pnl: ts[0].pnl + ts[1].pnl }
    expect(findTwins(ts, [whole])).toEqual(new Set(ts.map((t) => t.external_id)))
  })

  // объёмы большие, чтобы остаток не стал «пылью» (до 5 $): её сделка закрывает, а «Портфель» держит дальше — там разница в центы
  it('500 случайных историй: сумма сделок = «Зафиксировано» портфеля', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let k = 0; k < 500; k++) {
      const fills: StoredSpotFill[] = []
      let have = 0
      let min = 0
      for (let i = 0; i < 12; i++) {
        min += 20 + Math.floor(rnd() * 500)
        const price = 20 + rnd() * 80
        const buy = have < 100 || rnd() < 0.5
        const qty = buy ? 1000 + rnd() * 2000 : rnd() < 0.4 ? have : have * (0.1 + rnd() * 0.6)
        have += buy ? qty : -qty
        fills.push(f(buy ? 'buy' : 'sell', qty, price, min, { fee: rnd() * 0.5, fee_asset: 'USDT' }))
      }
      const left = rnd() < 0.5 ? have : have * rnd()
      const sum = run(fills, { HYPE: left }).reduce((a, t) => a + t.pnl, 0)
      expect(Math.abs(sum - costBasis(fills, { HYPE: left }).HYPE.realized)).toBeLessThan(1e-2)
    }
  })
})
