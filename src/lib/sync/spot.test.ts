import { describe, expect, it } from 'vitest'
import { costBasis, realizedTotal } from '@/lib/calc/portfolio'
import { prepareImport } from '@/lib/import/plan'
import { parserFor } from '@/lib/import/registry'
import { findTwins } from '@/lib/import/twins'
import type { ImportedTrade } from '@/lib/import/types'
import { spotDeals, type SpotHistory, type StoredFill } from './spot'
import { syncSpotTrades, type SyncDeps } from './run'
import { rng } from './simKit'

const T0 = Date.UTC(2026, 5, 1)
const H = 3_600_000
let seq = 0
const f = (asset: string, side: 'buy' | 'sell', qty: number, price: number, hour: number, over: Partial<StoredFill> = {}): StoredFill => ({
  external_id: `bb:${++seq}`, asset, quote: 'USDT', side, qty, price, fee: 0, fee_asset: null, at: new Date(T0 + hour * H).toISOString(), ...over,
})
const trades = (fills: StoredFill[], held: SpotHistory['held'] = null) => spotDeals({ fills, held }, 'bybit').map((d) => d.trade)

describe('спот → сделки', () => {
  it('докупки усредняют вход, продажи частями — одна сделка от первой покупки до последней продажи', () => {
    const [t, ...rest] = trades([
      f('HYPE', 'buy', 10, 20, 0, { external_id: 'bb:first' }),
      f('HYPE', 'buy', 10, 30, 1),
      f('HYPE', 'sell', 5, 40, 2),
      f('HYPE', 'sell', 15, 28, 3, { fee: 0.42, fee_asset: 'USDT' }),
    ])
    expect(rest).toEqual([])
    expect(t).toMatchObject({ market_type: 'spot', symbol: 'HYPEUSDT', side: 'long', leverage: 1, entry_price: 25, exit_price: 31, size_usd: 500, fee: 0.42, external_id: 's:bb:first', pnl_manual: false })
    expect(t.pnl).toBeCloseTo(120 - 0.42, 8)
    expect([t.entry_at, t.exit_at]).toEqual([new Date(T0).toISOString(), new Date(T0 + 3 * H).toISOString()])
  })

  it('продано не всё — сделки ещё нет; снова купили после закрытия — это новая сделка', () => {
    expect(trades([f('BTC', 'buy', 1, 100, 0), f('BTC', 'sell', 0.5, 120, 1)])).toEqual([])
    const two = trades([f('BTC', 'buy', 1, 100, 0), f('BTC', 'sell', 1, 120, 1), f('BTC', 'buy', 1, 110, 2), f('BTC', 'sell', 1, 100, 3)])
    expect(two.map((t) => t.pnl)).toEqual([20, -10])
  })

  it('комиссия монетой: PnL — ровно деньги (получил − потратил); непроданные крохи в сделку не входят', () => {
    const [t] = trades([f('BTC', 'buy', 1, 60000, 0, { fee: 0.001, fee_asset: 'BTC' }), f('BTC', 'sell', 0.999, 66000, 1, { fee: 65.934, fee_asset: 'USDT' })])
    expect(t).toMatchObject({ entry_price: 60000, exit_price: 66000, size_usd: 60000 })
    expect(t.pnl).toBeCloseTo(0.999 * 66000 - 65.934 - 60000, 6)
    expect(t.fee).toBeCloseTo(66 + 65.934, 6)
    // 0,000999 − 0,00099 = 0,000009 BTC не продать: сделка закрыта, размер — по проданному
    const [d] = trades([f('BTC', 'buy', 0.001, 60000, 0, { fee: 0.000001, fee_asset: 'BTC' }), f('BTC', 'sell', 0.00099, 66000, 1)])
    expect(d.size_usd).toBeCloseTo((60 * 0.00099) / 0.000999, 6)
    expect(d.pnl).toBeCloseTo(0.00099 * 66000 - d.size_usd, 6)
  })

  it('комиссия продажи той же монетой: списали больше, чем продали', () => {
    const [t] = trades([f('HYPE', 'buy', 100, 20, 0), f('HYPE', 'sell', 99, 30, 1, { fee: 1, fee_asset: 'HYPE' })])
    expect(t.pnl).toBeCloseTo(99 * 30 - 2000, 6)
  })

  it('покупки не видели (пополнение, стейкинг) — не сделка; продали больше купленного — считаем только купленное', () => {
    expect(trades([f('STETH', 'sell', 2, 3000, 0)])).toEqual([])
    const [t] = trades([f('SOL', 'buy', 10, 100, 0), f('SOL', 'sell', 15, 120, 1, { fee: 1.8, fee_asset: 'USDT' })])
    expect(t).toMatchObject({ size_usd: 1000, exit_price: 120 })
    expect(t.pnl).toBeCloseTo(200 - 1.2, 8) // две трети комиссии — на купленные 10 монет
  })

  it('стейблкоины и пары не к доллару — не сделки; редкая котировка — просто USD; TON и GRAM — одна монета', () => {
    expect(trades([f('USDC', 'buy', 100, 0.999, 0), f('USDC', 'sell', 100, 1.001, 1)])).toEqual([])
    expect(trades([f('SOL', 'buy', 1, 0.05, 0, { quote: 'ETH' }), f('SOL', 'sell', 1, 0.06, 1, { quote: 'ETH' })])).toEqual([])
    expect(trades([f('BTC', 'buy', 1, 100, 0, { quote: 'DAI' }), f('BTC', 'sell', 1, 120, 1)])[0].symbol).toBe('BTCUSD')
    expect(trades([f('TON', 'buy', 10, 5, 0), f('GRAM', 'sell', 10, 6, 1)])).toMatchObject([{ symbol: 'TONUSDT', pnl: 10 }])
  })

  it('комиссия в BNB — по цене BNB в тот час; цены нет — обычная ставка со скидкой', () => {
    const fills = [f('SOL', 'buy', 10, 100, 0, { fee: 0.001, fee_asset: 'BNB' }), f('SOL', 'sell', 10, 110, 1)]
    expect(spotDeals({ fills, held: null }, 'binance', () => 700)[0].trade.fee).toBeCloseTo(0.7, 8)
    expect(spotDeals({ fills, held: null }, 'binance')[0].trade.fee).toBeCloseTo(0.75, 8)
  })

  describe('монеты ушли без продажи (вывод на кошелёк, стейкинг)', () => {
    it('старые выведенные не мешают новым сделкам: 6 ETH ушли, потом купил и продал 1', () => {
      const fills = [f('ETH', 'buy', 6, 4000, 0), f('ETH', 'buy', 1, 2500, 100), f('ETH', 'sell', 1, 2700, 101)]
      expect(trades(fills)).toEqual([]) // остатка не знаем — не гадаем
      expect(trades(fills, {})).toMatchObject([{ entry_price: 2500, exit_price: 2700, size_usd: 2500, pnl: 200 }])
    })
    it('часть продал, остальное вывел — в сделке только проданное', () => {
      const [t] = trades([f('BTC', 'buy', 1, 100, 0, { fee: 1, fee_asset: 'USDT' }), f('BTC', 'sell', 0.4, 150, 1)], { BTC: 0 })
      expect(t).toMatchObject({ size_usd: 40, entry_price: 100, exit_price: 150 })
      expect(t.pnl).toBeCloseTo(20 - 0.4, 8)
    })
    it('монеты на месте — сделка не закрыта', () => {
      expect(trades([f('BTC', 'buy', 1, 100, 0), f('BTC', 'sell', 0.4, 150, 1)], { BTC: 0.6 })).toEqual([])
    })
  })
})

/** Случайный спот-трейдер: докупает, продаёт частями и целиком (с округлением до шага биржи), комиссия покупки — монетой */
function trader(seed: number, steps = 40) {
  const r = rng(seed)
  const fills: StoredFill[] = []
  const bag: Record<string, number> = {}
  let price = 50 + r() * 100
  for (let i = 0; i < steps; i++) {
    const coin = ['AAA', 'BBB', 'CCC'][Math.floor(r() * 3)]
    price = Math.max(5, price * (1 + (r() - 0.5) * 0.2))
    const px = Number(price.toFixed(2))
    const have = Math.floor((bag[coin] ?? 0) * 1000) / 1000
    const sell = have > 0 && r() < 0.55
    const qty = sell ? (r() < 0.6 ? have : Math.max(0.001, Math.floor(have * r() * 1000) / 1000)) : Math.round((1 + r() * 20) * 1000) / 1000
    const fee = Number((qty * (sell ? px : 1) * 0.001).toFixed(8))
    // время с точностью до секунды — как в файле
    fills.push({ external_id: `bn:${seed}:${i}`, asset: coin, quote: 'USDT', side: sell ? 'sell' : 'buy', qty, price: px, fee, fee_asset: sell ? 'USDT' : coin, at: new Date(T0 + i * H).toISOString() })
    bag[coin] = (bag[coin] ?? 0) + (sell ? -qty : qty - fee)
  }
  return { fills, bag }
}

describe('спот: случайные истории (300 трейдеров)', () => {
  const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1)

  it('те же сделки, что из файла «История спота», и файл узнаётся двойником в обе стороны', () => {
    let total = 0
    for (const seed of SEEDS) {
      const { fills } = trader(seed)
      const csv = ['Date(UTC),Pair,Side,Price,Executed,Fee,Fee Coin', ...fills.map((x) => [x.at.slice(0, 19).replace('T', ' '), `${x.asset}USDT`, x.side.toUpperCase(), x.price, x.qty, x.fee, x.fee_asset].join(','))].join('\n')
      const file = prepareImport(csv, parserFor('binance')!, { market: 'spot' }).rows.flatMap((x) => (x.trade ? [x.trade] : [])).sort(byTime)
      const api = spotDeals({ fills, held: null }, 'binance').map((d) => d.trade).sort(byTime)
      expect(api.length, `seed ${seed}`).toBe(file.length)
      api.forEach((t, i) => {
        const same = file[i]
        expect([t.symbol, t.side, t.market_type, t.entry_at, t.exit_at], `seed ${seed}`).toEqual([same.symbol, same.side, same.market_type, same.entry_at, same.exit_at])
        for (const k of ['entry_price', 'exit_price'] as const) expect(Math.abs(t[k] / same[k] - 1), `seed ${seed} ${k}`).toBeLessThan(0.001)
        // в файле — вместе с крохами и с комиссией монетой по цене покупки
        expect(Math.abs(t.size_usd - same.size_usd), `seed ${seed}`).toBeLessThanOrEqual(Math.max(10, same.size_usd * 0.003))
        expect(Math.abs(t.pnl - same.pnl), `seed ${seed}`).toBeLessThanOrEqual(Math.max(10, same.size_usd * 0.002))
      })
      expect(findTwins(api, file).size, `seed ${seed}`).toBe(api.length)
      expect(findTwins(file, api).size, `seed ${seed}`).toBe(api.length)
      total += api.length
    }
    expect(total).toBeGreaterThan(1000)
  })

  it('всё распродано — сумма сделок = «Зафиксировано» в «Портфеле» = полученные деньги минус потраченные', () => {
    for (const seed of SEEDS) {
      const { fills, bag } = trader(seed)
      // под конец продаём всё до крошки (так можно обменом «в USDT»)
      Object.entries(bag).forEach(([asset, qty], i) => {
        if (qty > 1e-9) fills.push({ external_id: `bn:${seed}:end${i}`, asset, quote: 'USDT', side: 'sell', qty, price: 70, fee: 0, fee_asset: null, at: new Date(T0 + (1000 + i) * H).toISOString() })
      })
      const deals = trades(fills)
      const sum = deals.reduce((a, t) => a + t.pnl, 0)
      // крохи закрытых сделок портфель несёт дальше по себестоимости: они могут разойтись на стоимость крох
      const dust = deals.length * 5
      expect(Math.abs(sum - realizedTotal(costBasis(fills, {}))), `seed ${seed}`).toBeLessThan(dust)
      for (const t of deals) expect(t.pnl, `seed ${seed}`).toBeCloseTo(t.size_usd * (t.exit_price / t.entry_price - 1) - t.fee, 5)
    }
  })

  it('без крох — совпадает с «Портфелем» до цента', () => {
    for (const seed of SEEDS) {
      const r = rng(seed + 777)
      const fills: StoredFill[] = []
      for (let i = 0; i < 12; i++) {
        const [buy, sell] = [50 + r() * 100, 50 + r() * 100]
        const qty = Math.round(r() * 1000) / 10 + 1
        const fee = qty * 0.001
        fills.push(f('AAA', 'buy', qty, buy, i * 10, { fee, fee_asset: 'AAA' }), f('AAA', 'buy', qty, buy * 1.1, i * 10 + 1, { fee: qty * buy * 0.0011, fee_asset: 'USDT' }))
        const all = qty * 2 - fee
        const first = all * r()
        fills.push(f('AAA', 'sell', first, sell, i * 10 + 2, { fee: first * sell * 0.001, fee_asset: 'USDT' }), f('AAA', 'sell', all - first, sell * 0.9, i * 10 + 3))
      }
      const deals = trades(fills)
      expect(deals.length).toBe(12)
      expect(deals.reduce((a, t) => a + t.pnl, 0), `seed ${seed}`).toBeCloseTo(realizedTotal(costBasis(fills)), 4)
    }
  })

  it('синхронизация в случайные моменты даёт то же, что вся история сразу; двойного счёта нет', async () => {
    for (const seed of SEEDS.slice(0, 120)) {
      const { fills } = trader(seed)
      const r = rng(seed + 5000)
      const db = fakeDb()
      for (let n = 0; n < fills.length; ) {
        n = Math.min(fills.length, n + 1 + Math.floor(r() * 9))
        const seen = fills.slice(0, n)
        await syncSpotTrades(conn(db.last), { ...db.deps, now: () => Date.parse(seen[n - 1].at), spotHistory: async () => ({ fills: seen, held: null }) })
        db.last = seen[n - 1].at
      }
      const want = trades(fills)
      expect([...db.rows.values()].sort(byTime).map(brief), `seed ${seed}`).toEqual(want.sort(byTime).map(brief))
    }
  })

  it('выводит и возвращает монеты: проданное не считается дважды', async () => {
    for (const seed of SEEDS.slice(0, 120)) {
      const { fills } = trader(seed)
      const r = rng(seed + 9000)
      const db = fakeDb()
      for (let n = 0; n < fills.length; ) {
        n = Math.min(fills.length, n + 1 + Math.floor(r() * 9))
        const seen = fills.slice(0, n)
        const held: Record<string, number> = {}
        for (const x of seen) held[x.asset] = Math.max(0, (held[x.asset] ?? 0) + (x.side === 'buy' ? x.qty - x.fee : -x.qty))
        for (const c of Object.keys(held)) if (r() < 0.4) held[c] *= r() < 0.5 ? 0 : r() // часть сейчас на кошельке
        await syncSpotTrades(conn(db.last), { ...db.deps, now: () => Date.parse(seen[n - 1].at), spotHistory: async () => ({ fills: seen, held }) })
        db.last = seen[n - 1].at
      }
      for (const coin of ['AAA', 'BBB', 'CCC']) {
        const sold = fills.filter((x) => x.asset === coin && x.side === 'sell').reduce((a, x) => a + x.qty * x.price, 0)
        const booked = [...db.rows.values()].filter((t) => t.symbol === `${coin}USDT`).reduce((a, t) => a + (t.size_usd / t.entry_price) * t.exit_price, 0)
        expect(booked, `seed ${seed} ${coin}`).toBeLessThanOrEqual(sold * 1.003 + 5)
      }
    }
  })
})

const byTime = (a: ImportedTrade, b: ImportedTrade) => a.exit_at.localeCompare(b.exit_at) || a.symbol.localeCompare(b.symbol)
const brief = (t: ImportedTrade) => [t.external_id, t.entry_at, t.exit_at, t.size_usd.toFixed(4), t.pnl.toFixed(4)]
const conn = (last: string | null = null) => ({ id: 'c1', exchange: 'bybit', label: null, api_key: 'AbCdEf123456', cursor_at: null, last_sync_at: last })

/** Дневник в памяти: то, что делает база */
function fakeDb(over: Partial<SyncDeps> = {}) {
  const rows = new Map<string, ImportedTrade>()
  const deps: SyncDeps = {
    cexCall: async () => null,
    existingIds: async (_e, ids) => new Set(ids.filter((id) => rows.has(id))),
    remaining: async () => null,
    insert: async ({ trades: list }) => {
      for (const t of list) {
        if (rows.has(t.external_id)) throw new Error('дубль номера')
        rows.set(t.external_id, { ...t })
      }
      return { inserted: list.length, error: null }
    },
    touch: async () => undefined,
    storedTrades: async (_e, ids) => ids.flatMap((id) => (rows.has(id) ? [{ ...rows.get(id)!, stop_loss: null }] : [])),
    updateTrades: async (_e, items) => {
      for (const it of items) {
        const t = rows.get(it.external_id)
        if (t && t.exit_at === it.was) rows.set(it.external_id, { ...t, ...it.set } as ImportedTrade)
      }
    },
    ...over,
  }
  return { rows, deps, last: null as string | null }
}

describe('syncSpotTrades', () => {
  const pair = [f('NEAR', 'buy', 100, 2, 0, { external_id: 'bb:n1' }), f('NEAR', 'sell', 100, 2.5, 5, { external_id: 'bb:n2' })]

  it('новая сделка пишется один раз; истории нет — ничего не делаем', async () => {
    const db = fakeDb({ spotHistory: async () => ({ fills: pair, held: null }) })
    expect(await syncSpotTrades(conn(), db.deps)).toEqual({ found: 1, inserted: 1, overLimit: 0 })
    expect(await syncSpotTrades(conn(), db.deps)).toEqual({ found: 1, inserted: 0, overLimit: 0 })
    expect(db.rows.size).toBe(1)
    expect(await syncSpotTrades(conn(), { ...db.deps, spotHistory: async () => null })).toEqual({ found: 0, inserted: 0, overLimit: 0 })
    expect(await syncSpotTrades(conn(), { ...db.deps, spotHistory: undefined })).toEqual({ found: 0, inserted: 0, overLimit: 0 })
  })

  it('удалённую в дневнике не возвращаем', async () => {
    const db = fakeDb({ spotHistory: async () => ({ fills: pair, held: null }), deletedIds: async () => new Map([['s:bb:n1', new Date(T0 + 50 * H).toISOString()]]) })
    expect(await syncSpotTrades(conn(), db.deps)).toMatchObject({ inserted: 0 })
  })

  it('вывел остаток, вернул и продал — та же сделка дополняется; поправленную руками не трогаем', async () => {
    const buy = f('SOL', 'buy', 10, 100, 0, { external_id: 'bb:s1' })
    const part = f('SOL', 'sell', 4, 150, 1)
    const rest = f('SOL', 'sell', 6, 200, 200)
    const db = fakeDb()
    await syncSpotTrades(conn(), { ...db.deps, spotHistory: async () => ({ fills: [buy, part], held: {} }) })
    expect(db.rows.get('s:bb:s1')).toMatchObject({ size_usd: 400, pnl: 200 })
    const later = { ...db.deps, spotHistory: async () => ({ fills: [buy, part, rest], held: {} }) }
    const row = db.rows.get('s:bb:s1')!
    db.rows.set('s:bb:s1', { ...row, pnl_manual: true })
    expect(await syncSpotTrades(conn(part.at), later)).not.toHaveProperty('updated')
    db.rows.set('s:bb:s1', row)
    expect(await syncSpotTrades(conn(part.at), later)).toMatchObject({ inserted: 0, updated: 1 })
    expect(db.rows.get('s:bb:s1')).toMatchObject({ size_usd: 1000, exit_price: 180, pnl: 800, exit_at: rest.at })
    expect(await syncSpotTrades(conn(rest.at), later)).not.toHaveProperty('updated')
  })

  it('цены BNB спрашиваем только для новых сделок', async () => {
    const asked: string[] = []
    const fetchFn = (async (url: string) => {
      asked.push(String(url))
      const start = Number(new URL(String(url)).searchParams.get('startTime'))
      return new Response(JSON.stringify(Array.from({ length: 10 }, (_, i) => [start + i * H, '600', '600', '600', '600'])))
    }) as unknown as typeof fetch
    const fills = pair.map((x) => ({ ...x, fee: 0.001, fee_asset: 'BNB' }))
    const db = fakeDb({ fetchFn, spotHistory: async () => ({ fills, held: null }) })
    await syncSpotTrades({ ...conn(), exchange: 'binance' }, db.deps)
    expect(asked.length).toBeGreaterThan(0)
    expect(db.rows.get('s:bb:n1')!.fee).toBeCloseTo(0.6 + 0.6, 6)
    const before = asked.length
    await syncSpotTrades({ ...conn(), exchange: 'binance' }, db.deps)
    expect(asked.length).toBe(before)
  })
})

describe('двойники спота', () => {
  const s = (external_id: string, pnl: number, over = {}) => ({ external_id, symbol: 'HYPEUSDT', side: 'long', entry_at: '2026-06-01T10:00:00Z', exit_at: '2026-06-02T10:00:00Z', entry_price: 20, exit_price: 25, size_usd: 1000, pnl, ...over })
  it('в файле нет цены BNB — PnL отличается на комиссию, но это та же сделка', () => {
    expect(findTwins([s('s:bn:1', 248.4)], [s('f:abc', 250)])).toEqual(new Set(['s:bn:1']))
    expect(findTwins([s('f:abc', 250)], [s('s:bn:1', 248.4)])).toEqual(new Set(['f:abc']))
    expect(findTwins([s('s:bn:1', 248.4)], [s('f:abc', 250, { size_usd: 1200 })]).size).toBe(0)
  })
  it('фьючерс той же пары с тем же PnL в ту же минуту — другая сделка', () => {
    expect(findTwins([s('s:bb:1', 0.01)], [s('o:77', 0.02)]).size).toBe(0)
    expect(findTwins([s('o:77', 0.02)], [s('s:bb:1', 0.01)]).size).toBe(0)
  })
})
