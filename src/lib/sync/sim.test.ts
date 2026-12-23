/**
 * Поддельные биржи против настоящей синхронизации: случайный трейдер, точная правда, сверка до цента (simKit.ts).
 * Синхронизация — несколько раз в случайные моменты, в том числе посреди открытой позиции: итог обязан быть тем же, что за один раз.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DAY, MemoryDb, binanceSim, bingxSim, bnbCandles, bitgetSim, bybitSim, bybitTruth, expiring, hyperliquidSim, isOption, lighterSim, makeWorld, mergeWorlds, okxSim, rng, type Clock, type Rng, type Truth, type World } from './simKit'
import type { ImportedTrade } from '@/lib/import/types'
import type { SyncDeps } from './run'

const T0 = Date.UTC(2026, 5, 1)

/** Сделки дневника = правда: ничего не потеряно, ничего лишнего, числа сходятся */
function compare(got: ImportedTrade[], truth: Truth[], label: string) {
  const key = (s: string, side: string, start: number, end: number) => `${s} ${side} ${new Date(start).toISOString()} → ${new Date(end).toISOString()}`
  const a = got.map((t) => key(t.symbol, t.side, Date.parse(t.entry_at), Date.parse(t.exit_at!))).sort()
  const b = truth.map((t) => key(t.symbol, t.side, t.start, t.end)).sort()
  expect(a, `${label}: набор сделок`).toEqual(b)
  const byKey = new Map(truth.map((t) => [key(t.symbol, t.side, t.start, t.end), t]))
  for (const t of got) {
    const k = key(t.symbol, t.side, Date.parse(t.entry_at), Date.parse(t.exit_at!))
    const x = byKey.get(k)!
    const near = (g: number, w: number, what: string) => expect(Math.abs(g - w), `${label} ${k}: ${what} ${g} ≠ ${w}`).toBeLessThan(0.005 + Math.abs(w) * 1e-6)
    near(t.entry_price, x.entry, 'вход')
    near(t.exit_price!, x.exit, 'выход')
    near(t.size_usd, x.size, 'размер')
    near(t.fee, x.fee, 'комиссия')
    near(t.funding, x.funding, 'фандинг')
    near(t.pnl!, x.pnl, 'PnL')
  }
}

/**
 * Binance, хедж: лонг и шорт равны до монеты — биржа шлёт две одинаковые суммы фандинга с разным знаком и без стороны.
 * Чья где, узнать нельзя: дневник не приписывает их никому (вместе они дают ноль). Вычитаем такие и из правды.
 */
function withoutEqual(w: World): Truth[] {
  const pairs = new Map<string, typeof w.funding>()
  for (const x of w.funding) pairs.set(`${x.symbol}|${x.time}`, [...(pairs.get(`${x.symbol}|${x.time}`) ?? []), x])
  const equal = [...pairs.values()].filter((p) => p.length === 2 && p[0].amount === -p[1].amount).flat()
  return w.closed.map((t) => {
    const mine = equal.filter((x) => x.symbol === t.symbol && x.side === t.side && x.time > t.start && x.time <= t.end).reduce((s, x) => s + x.amount, 0)
    return { ...t, funding: t.funding - mine, pnl: t.pnl - mine }
  })
}

type Make = (w: World, clock: Clock, r: Rng) => Partial<SyncDeps>

/** Несколько синхронизаций в случайные моменты; первая — в середине истории */
async function syncAll(exchange: string, w: World, make: Make, r: Rng, times: number, first: number) {
  const clock: Clock = { now: 0, requests: 0, lag: 0 }
  const db = new MemoryDb(exchange, exchange === 'hyperliquid' ? '0x1' : exchange === 'lighter' ? `0x${'a'.repeat(40)}:12` : 'k')
  const deps = make(w, clock, r)
  const at = [first, ...Array.from({ length: times }, () => first + r() * (w.to - first)), w.to].sort((x, y) => x - y)
  for (const now of at) {
    clock.now = Math.floor(now)
    clock.lag = now < w.to && r() < 0.5 ? 20_000 : 0
    await db.sync(clock, deps)
  }
  return { db, at }
}

const SYMS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT', 'PEPEUSDT', 'TONUSDT']

afterEach(() => vi.useRealTimers())

describe('поддельные биржи: случайный трейдер, сверка до цента', () => {
  it('Binance: односторонний режим и хедж, перевороты, доливки, закрытия частями', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed)
      const hedge = seed % 3 === 0
      const w = makeWorld(r, { symbols: SYMS.slice(0, 2 + (seed % 4)), from: T0, to: T0 + 80 * DAY, hedge, freeShare: seed % 4 === 0 ? 0.3 : 0, gap: (0.3 + r() * 2) * DAY })
      const { db } = await syncAll('binance', w, (x, c) => ({ cexCall: binanceSim(x, c, { bnb: seed % 5 === 0 }), fetchFn: bnbCandles }), r, 5, T0 + 30 * DAY)
      compare([...db.trades.values()], withoutEqual(w), `seed ${seed}${hedge ? ' хедж' : ''}`)
    }
  })

  it('OKX: позиции страницами, частично закрытые ждут полного закрытия', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed + 100)
      const w = makeWorld(r, { symbols: SYMS.slice(0, 2 + (seed % 4)), from: T0, to: T0 + 80 * DAY, hedge: seed % 3 === 0, gap: (0.1 + r()) * DAY })
      const { db } = await syncAll('okx', w, (x, c) => ({ cexCall: okxSim(x, c) }), r, 5, T0 + 30 * DAY)
      compare([...db.trades.values()], w.closed, `seed ${seed}`)
    }
  })

  it('Bitget: единый и классический аккаунт', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed + 200)
      const w = makeWorld(r, { symbols: SYMS.slice(0, 2 + (seed % 4)), from: T0, to: T0 + 80 * DAY, hedge: seed % 3 === 0, gap: (0.1 + r()) * DAY })
      const { db } = await syncAll('bitget', w, (x, c) => ({ cexCall: bitgetSim(x, c, seed % 2 === 0) }), r, 5, T0 + 30 * DAY)
      compare([...db.trades.values()], w.closed, `seed ${seed}`)
    }
  })

  it('Hyperliquid: исполнения одной миллисекунды вперемешку, длинная история страницами', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed + 300)
      const w = makeWorld(r, { symbols: ['BTCUSDC', 'ETHUSDC', 'HYPEUSDC'].slice(0, 1 + (seed % 3)), from: T0, to: T0 + 80 * DAY, gap: (0.1 + r()) * DAY })
      const { db } = await syncAll('hyperliquid', w, (x, c) => ({ fetchFn: hyperliquidSim(x, c, r, seed % 2 ? 2000 : 25) }), r, 5, T0 + 30 * DAY)
      compare([...db.trades.values()], w.closed, `seed ${seed}`)
    }
  })

  it('Lighter: длинная история отрезками, сделки сложены по ордерам', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed + 800)
      const w = makeWorld(r, { symbols: ['BTCUSDC', 'ETHUSDC', 'SOLUSDC'].slice(0, 1 + (seed % 3)), from: T0, to: T0 + 80 * DAY, gap: (0.1 + r()) * DAY, atOnce: true })
      const { db } = await syncAll('lighter', w, (x, c) => ({ cexCall: lighterSim(x, c, seed % 2 ? 1000 : 40) }), r, 5, T0 + 30 * DAY)
      expect(db.errors, `seed ${seed}`).toEqual([])
      compare([...db.trades.values()], w.closed, `seed ${seed}`)
    }
  })

  it('BingX: пары из движения средств, позиции по каждой паре', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const tick = setInterval(() => void vi.advanceTimersByTimeAsync(1000), 0)
    try {
      for (let seed = 1; seed <= 15; seed++) {
        const r = rng(seed + 400)
        const w = makeWorld(r, { symbols: SYMS.slice(0, 2 + (seed % 3)), from: T0, to: T0 + 80 * DAY, hedge: seed % 2 === 0, gap: (0.2 + r()) * DAY })
        const { db } = await syncAll('bingx', w, (x, c) => ({ cexCall: bingxSim(x, c) }), r, 3, T0 + 30 * DAY)
        compare([...db.trades.values()], w.closed, `seed ${seed}`)
      }
    } finally {
      clearInterval(tick)
    }
  })

  it('Bybit: каждое закрытие, время входа — начало позиции', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed + 500)
      const hedge = seed % 3 === 0
      const w = makeWorld(r, { symbols: SYMS.slice(0, 2 + (seed % 3)), from: T0, to: T0 + 60 * DAY, hedge, gap: (0.2 + r()) * DAY })
      const { db } = await syncAll('bybit', w, (x, c) => ({ cexCall: bybitSim(x, c) }), r, 4, T0 + 20 * DAY)
      const truth = bybitTruth(w)
      const got = db.trades
      expect([...got.keys()].sort(), `seed ${seed}`).toEqual(truth.map((x) => `o:ord-${x.order}`).sort())
      for (const x of truth) {
        const t = got.get(`o:ord-${x.order}`)!
        const near = (g: number, v: number, what: string) => expect(Math.abs(g - v), `seed ${seed} ${x.symbol} ${x.order}: ${what} ${g} ≠ ${v}`).toBeLessThan(0.005 + Math.abs(v) * 1e-6)
        expect(t.side).toBe(x.side)
        near(t.pnl!, x.pnl, 'PnL')
        near(t.fee, x.fee, 'комиссия')
        near(t.size_usd, x.entry * x.qty, 'размер')
        expect(new Date(t.entry_at).toISOString(), `seed ${seed} ${x.symbol} ордер ${x.order}: вход`).toBe(new Date(x.start).toISOString())
      }
    }
  })
})

describe('поддельные биржи: опционы', () => {
  const OPTS = ['BTC-25JUN27-100000-C', 'ETH-25JUN27-3500-P', 'SOL-25JUN27-200-C']
  const DATED: [string, number][] = [['BTC-26JUN26-90000-C', Date.UTC(2026, 5, 26, 8)], ['ETH-31JUL26-3000-P', Date.UTC(2026, 6, 31, 8)], ['SOL-28AUG26-150-C', Date.UTC(2026, 7, 28, 8)], ['BTC-25SEP26-120000-P', Date.UTC(2026, 8, 25, 8)]]
  const world = (r: Rng, name: (s: string) => string) => {
    const gap = (1 + r() * 6) * DAY
    return mergeWorlds([
      makeWorld(r, { symbols: [...OPTS.map(name), 'BTCUSDT'], from: T0, to: T0 + 150 * DAY, gap }),
      ...DATED.map(([s, expiry]) => expiring(r, name(s), T0, expiry, gap)),
    ])
  }
  const MONTH: Record<string, string> = { JUN: '06', JUL: '07', AUG: '08', SEP: '09' }
  const withoutFunding = (w: World): World => ({ ...w, funding: w.funding.filter((x) => !isOption(x.symbol)), closed: w.closed.map((t) => (isOption(t.symbol) ? { ...t, pnl: t.pnl - t.funding, funding: 0 } : t)) })
  it('Bybit: доливка в середине окна — не новая сделка', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed + 800)
      const w = withoutFunding(world(r, (x) => x))
      const { db } = await syncAll('bybit', w, (x, c) => ({ cexCall: bybitSim(x, c) }), r, 14, T0 + 10 * DAY)
      compare([...db.trades.values()].filter((t) => t.market_type === 'option'), w.closed.filter((t) => isOption(t.symbol)), `seed ${seed}`)
    }
  })
  it('Binance: то же', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed + 900)
      const w = withoutFunding(world(r, (x) => x.replace(/(\d\d)([A-Z]{3})(\d\d)/, (_, d, m, y) => `${y}${MONTH[m]}${d}`)))
      const { db, at } = await syncAll('binance', w, (x, c) => ({ cexCall: binanceSim(x, c) }), r, 14, T0 + 10 * DAY)
      // Binance хранит 90 дней: первая синхронизация после закрытия уже не застала вход — такую сделку не собрать
      const seen = w.closed.filter((t) => isOption(t.symbol) && at.find((x) => x >= t.end)! - t.start < 90 * DAY)
      compare([...db.trades.values()].filter((t) => t.market_type === 'option'), seen, `seed ${seed}`)
    }
  })
})

describe('поддельные биржи: старая позиция на момент подключения', () => {
  it('Binance: позиция открыта раньше 90 дней — её хвост не портит следующие сделки', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed + 600)
      const w = makeWorld(r, { symbols: SYMS.slice(0, 3), from: T0, to: T0 + 170 * DAY, hedge: seed % 3 === 0, gap: (1 + r() * 4) * DAY })
      const first = T0 + 130 * DAY
      const { db } = await syncAll('binance', w, (x, c) => ({ cexCall: binanceSim(x, c) }), r, 3, first)
      // видно только позиции, открытые не раньше 90 дней до подключения
      compare([...db.trades.values()], withoutEqual(w).filter((t) => t.start >= first - 90 * DAY), `seed ${seed}`)
    }
  })
  it('Hyperliquid: история с середины позиции', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed + 700)
      const full = makeWorld(r, { symbols: ['BTCUSDC', 'ETHUSDC'], from: T0, to: T0 + 80 * DAY, gap: (0.5 + r()) * DAY })
      const cut = T0 + 20 * DAY + Math.floor(r() * DAY)
      const w = { ...full, fills: full.fills.filter((f) => f.time >= cut) }
      const { db } = await syncAll('hyperliquid', w, (x, c) => ({ fetchFn: hyperliquidSim(x, c, r) }), r, 3, T0 + 40 * DAY)
      const flips = (t: Truth) => t.start >= cut
      compare([...db.trades.values()], full.closed.filter(flips), `seed ${seed}`)
    }
  })
})
