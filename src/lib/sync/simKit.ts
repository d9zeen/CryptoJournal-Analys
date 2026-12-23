/**
 * Поддельные биржи для тестов (владелец 23.12.2026: «тестируй биржи, с ними больше всего проёбов»).
 * Случайный трейдер торгует на выдуманном рынке, у каждой сделки известен точный итог. «Биржа» отдаёт его историю так,
 * как настоящая: страницами, окнами, с лимитами и своим порядком записей. Дальше — обычный runSync и сверка до цента (sim.test.ts).
 * В сборку сайта не попадает: импортируют только тесты.
 */
import type { ImportedTrade } from '@/lib/import/types'
import type { CexCall } from './cex'
import { runSync, type SyncDeps } from './run'

export const DAY = 86_400_000
export const HOUR = 3_600_000

export function rng(seed: number) {
  let s = (seed * 2654435761) >>> 0
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
  for (let i = 0; i < 5; i++) next()
  return next
}
export type Rng = () => number
const int = (r: Rng, a: number, b: number) => a + Math.floor(r() * (b - a + 1))
const dec = (x: number, n: number) => Number(x.toFixed(n))

/** Исполнение на рынке: qty > 0; before — позиция до него (со знаком) */
export type SimFill = {
  id: number
  order: number
  symbol: string
  side: 'BUY' | 'SELL'
  posSide: 'BOTH' | 'LONG' | 'SHORT'
  price: number
  qty: number
  fee: number
  time: number
  before: number
  /** сколько из него закрыло позицию и валовый PnL закрытой части */
  closed: number
  realized: number
}
export type SimFunding = { symbol: string; posSide: SimFill['posSide']; side: 'long' | 'short'; time: number; amount: number; id: number }

/** Правда: позиция от нуля до нуля */
export type Truth = {
  symbol: string
  side: 'long' | 'short'
  start: number
  end: number
  entry: number
  exit: number
  size: number
  qty: number
  fee: number
  funding: number
  pnl: number
  fills: SimFill[]
}
export type World = { fills: SimFill[]; funding: SimFunding[]; closed: Truth[]; open: Truth[]; from: number; to: number; deliveries?: SimDelivery[] }
/** Опцион дожил до экспирации: size — позиция со знаком, price — цена монеты */
export type SimDelivery = { symbol: string; time: number; size: number; price: number; fee: number }

export type WorldOptions = {
  symbols: string[]
  from: number
  to: number
  /** режим хеджирования: LONG и SHORT отдельно */
  hedge?: boolean
  /** средняя пауза между ордерами одной пары, мс */
  gap?: number
  /** доля ордеров без комиссии (мейкер на парах USDC) */
  freeShare?: number
  /** шаг количества (знаков после запятой) */
  qtyStep?: number
  /** шанс переворота одним ордером (односторонний режим) */
  flips?: number
  /** все исполнения ордера — в одну миллисекунду (биржа отдаёт ордер одной строкой, время частей не узнать) */
  atOnce?: boolean
}

/** Случайный трейдер: открытия, доливки, частичные закрытия, перевороты, ордера из нескольких исполнений в одну миллисекунду */
export function makeWorld(r: Rng, o: WorldOptions): World {
  const fills: SimFill[] = []
  const funding: SimFunding[] = []
  const closed: Truth[] = []
  const open: Truth[] = []
  let id = int(r, 1_000, 9_000)
  let order = 1
  const step = o.qtyStep ?? 3
  const gap = o.gap ?? 1.5 * DAY
  for (const symbol of o.symbols) {
    // одна цена и одна ставка фандинга на пару — у лонга и шорта в хедже они общие
    const base = 10 ** (r() * 5 - 1)
    const wave = [r() * 7, r() * 7, r() * 7]
    const priceAt = (t: number) => base * (1 + 0.12 * Math.sin(t / (3 * DAY) + wave[0]) + 0.05 * Math.sin(t / (9 * HOUR) + wave[1]) + 0.01 * Math.sin(t / 1_700_000 + wave[2]))
    const rateAt = (t: number) => 0.0003 * Math.sin(t / (2 * DAY) + wave[1]) + 0.0001
    for (const posSide of o.hedge ? (['LONG', 'SHORT'] as const) : (['BOTH'] as const)) {
      let pos = 0
      let avg = 0
      let cur: Truth | null = null
      let t = o.from + Math.floor(r() * gap)
      const pay = (until: number) => {
        // фандинг каждые 8 часов, пока позиция открыта
        if (!cur) return
        for (let h = Math.floor(t0 / (8 * HOUR)) * 8 * HOUR + 8 * HOUR; h <= until; h += 8 * HOUR) {
          const amount = dec(-pos * priceAt(h) * rateAt(h), 8)
          if (amount === 0) continue
          funding.push({ symbol, posSide, side: pos > 0 ? 'long' : 'short', time: h, amount, id: id++ })
          cur.funding += amount
        }
      }
      let t0 = t
      const flat = () => Math.abs(pos) < 1e-9
      while (t < o.to) {
        const px = Number(priceAt(t).toPrecision(6))
        // куда: с нуля — любая сторона (в хедже — своя), иначе доливка / частичное / полное закрытие / переворот
        const unit = dec((10 ** (r() * 2)) / 10, step) || 10 ** -step
        let qty: number
        let sign: number
        if (flat()) {
          sign = posSide === 'LONG' ? 1 : posSide === 'SHORT' ? -1 : r() < 0.5 ? 1 : -1
          qty = unit
        } else {
          const dir = pos > 0 ? 1 : -1
          const what = r()
          if (what < 0.25) [sign, qty] = [dir, unit]
          else if (what < 0.5) [sign, qty] = [-dir, Math.max(10 ** -step, dec(Math.abs(pos) * r(), step))]
          else if (posSide === 'BOTH' && what < 0.5 + (o.flips ?? 0.1)) [sign, qty] = [-dir, dec(Math.abs(pos) + unit, step)]
          else [sign, qty] = [-dir, dec(Math.abs(pos), step)]
        }
        // ордер — из 1…4 исполнений, часто в одну миллисекунду
        const parts: number[] = []
        let rest = qty
        for (let n = int(r, 1, 4); n > 1 && rest > 2 * 10 ** -step; n--) {
          const p = dec(rest * r(), step)
          if (p > 0 && p < rest) {
            parts.push(p)
            rest = dec(rest - p, step)
          }
        }
        parts.push(rest)
        const rate = r() < (o.freeShare ?? 0) ? 0 : r() < 0.5 ? 0.0002 : 0.0005
        // ордер не разрываем моментом начисления фандинга: какой была позиция ровно в эту миллисекунду, не знает и биржа
        if (Math.floor((t + 5000) / (8 * HOUR)) !== Math.floor(t / (8 * HOUR))) t += 5000
        let at = t
        pay(t)
        for (const q of parts) {
          const before = pos
          const dirBefore = Math.sign(pos)
          const closing = dirBefore !== 0 && sign !== dirBefore ? Math.min(q, Math.abs(pos)) : 0
          const opening = dec(q - closing, 9)
          const fee = dec(q * px * rate, 8)
          const realized = closing ? dec((px - avg) * closing * dirBefore, 8) : 0
          const f: SimFill = { id: id++, order, symbol, side: sign > 0 ? 'BUY' : 'SELL', posSide, price: px, qty: q, fee, time: at, before, closed: closing, realized }
          fills.push(f)
          if (closing && cur) {
            cur.exit += closing * px
            cur.fee += (fee * closing) / q
            cur.fills.push(f)
            pos = dec(pos + sign * closing, 9)
            if (flat()) {
              pos = 0
              cur.end = at
              closed.push(done(cur))
              cur = null
            }
          }
          if (opening > 1e-9) {
            if (!cur) {
              cur = { symbol, side: sign > 0 ? 'long' : 'short', start: at, end: 0, entry: 0, exit: 0, size: 0, qty: 0, fee: 0, funding: 0, pnl: 0, fills: [] }
              avg = 0
            }
            avg = (avg * Math.abs(pos) + px * opening) / (Math.abs(pos) + opening)
            pos = dec(pos + sign * opening, 9)
            cur.size += opening * px
            cur.qty = dec(cur.qty + opening, 9)
            cur.fee += (fee * opening) / q
            if (!cur.fills.includes(f)) cur.fills.push(f)
          }
          if (r() < 0.4) at += o.atOnce ? 0 : int(r, 1, 900)
        }
        order++
        t0 = at
        t = at + 1 + Math.floor(-Math.log(1 - r()) * gap * (flat() ? 0.5 : 1))
      }
      pay(o.to)
      if (cur) open.push(cur)
    }
  }
  fills.sort((a, b) => a.time - b.time || a.id - b.id)
  // номера исполнений растут внутри пары, как у бирж
  funding.sort((a, b) => a.time - b.time)
  return { fills, funding, closed, open, from: o.from, to: o.to }
}

function done(t: Truth): Truth {
  const gross = t.side === 'long' ? t.exit - t.size : t.size - t.exit
  return { ...t, entry: t.size / t.qty, exit: t.exit / t.qty, pnl: gross - t.fee + t.funding }
}

/** Опцион по тикеру: BTC-26JUN27-100000-C */
export const isOption = (symbol: string) => /-[CP]$/.test(symbol)

/** Опцион с датой: торгуют им только до экспирации, что осталось — рассчитали по цене монеты */
export function expiring(r: Rng, symbol: string, from: number, expiry: number, gap: number): World {
  const w = makeWorld(r, { symbols: [symbol], from, to: expiry, gap })
  const strike = Number(symbol.split('-')[2])
  const call = symbol.endsWith('-C')
  const deliveries: SimDelivery[] = []
  const closed = [...w.closed]
  for (const t of w.open) {
    const last = t.fills[t.fills.length - 1]
    const size = dec(last.before + (last.side === 'BUY' ? 1 : -1) * last.qty, 9)
    const price = Math.round(strike * (0.9 + r() * 0.2))
    const fee = dec(Math.abs(size) * strike * 0.0001, 6)
    deliveries.push({ symbol, time: expiry, size, price, fee })
    closed.push(done({ ...t, end: expiry, fee: t.fee + fee, exit: t.exit + Math.abs(size) * Math.max(0, call ? price - strike : strike - price) }))
  }
  return { ...w, closed, open: [], deliveries }
}
export const mergeWorlds = (list: World[]): World => ({
  fills: list.flatMap((w) => w.fills).sort((a, b) => a.time - b.time || a.id - b.id),
  funding: list.flatMap((w) => w.funding).sort((a, b) => a.time - b.time),
  closed: list.flatMap((w) => w.closed),
  open: list.flatMap((w) => w.open),
  deliveries: list.flatMap((w) => w.deliveries ?? []),
  from: Math.min(...list.map((w) => w.from)),
  to: Math.max(...list.map((w) => w.to)),
})

/** Открытые опционы на это время, со знаком */
function heldNow(w: World, at: number): Map<string, number> {
  const pos = new Map<string, number>()
  for (const f of w.fills) if (isOption(f.symbol) && f.time <= at) pos.set(f.symbol, dec((pos.get(f.symbol) ?? 0) + (f.side === 'BUY' ? 1 : -1) * f.qty, 9))
  for (const d of w.deliveries ?? []) if (d.time <= at) pos.delete(d.symbol)
  return new Map([...pos].filter(([, q]) => q !== 0))
}

/** Часы биржи: отдаёт только то, что уже случилось. lag — сколько прошло на бирже, пока дневник грузит: за это время могут пройти новые исполнения */
export type Clock = { now: number; requests: number; lag?: number }

/** Память вместо базы */
export class MemoryDb {
  trades = new Map<string, ImportedTrade>()
  cursor: string | null = null
  lastSync: string | null = null
  errors: string[] = []

  constructor(
    public exchange: string,
    public apiKey = 'k',
  ) {}

  async sync(clock: Clock, deps: Partial<SyncDeps>) {
    return runSync(
      { id: 'c', exchange: this.exchange, label: null, api_key: this.apiKey, cursor_at: this.cursor, last_sync_at: this.lastSync },
      {
        cexCall: async () => {
          throw new Error('no call')
        },
        existingIds: async (_e, ids) => new Set(ids.filter((id) => this.trades.has(id))),
        remaining: async () => null,
        insert: async ({ trades }) => {
          for (const t of trades) {
            if (this.trades.has(t.external_id)) throw new Error(`повтор ${t.external_id}`)
            this.trades.set(t.external_id, t)
          }
          return { inserted: trades.length, error: null }
        },
        touch: async (cursor, error) => {
          this.lastSync = new Date(clock.now).toISOString()
          if (cursor) this.cursor = cursor
          if (error) this.errors.push(error)
        },
        now: () => clock.now,
        ...deps,
      },
    )
  }
}

const need = (ok: boolean, msg: string) => {
  if (!ok) throw new Error(`биржа отказала бы: ${msg}`)
}

/** Цена BNB в подделке: 600 $ и медленно растёт */
export const bnbPrice = (time: number) => 600 + (Math.floor(time / HOUR) % 500) / 10
/** Открытые свечи Binance для BNB */
export const bnbCandles = (async (url: string) => {
  const q = new URL(url).searchParams
  const rows: unknown[][] = []
  for (let t = Math.ceil(Number(q.get('startTime')) / HOUR) * HOUR; t <= Number(q.get('endTime')) && rows.length < Number(q.get('limit')); t += HOUR) rows.push([t, bnbPrice(t), bnbPrice(t) + 1, bnbPrice(t) - 1, bnbPrice(t), '1'])
  return new Response(JSON.stringify(rows))
}) as unknown as typeof fetch

/** Binance: движение средств и исполнения — от старых к новым, окна до 7 дней, по 1000 */
export function binanceSim(w: World, clock: Clock, opt: { bnb?: boolean } = {}): CexCall {
  const income = [
    ...w.fills.filter((f) => !isOption(f.symbol)).flatMap((f) => [
      ...(f.fee ? [{ symbol: f.symbol, incomeType: 'COMMISSION', income: String(-f.fee), asset: opt.bnb ? 'BNB' : 'USDT', time: f.time, tranId: f.id }] : []),
      ...(f.realized ? [{ symbol: f.symbol, incomeType: 'REALIZED_PNL', income: String(f.realized), asset: 'USDT', time: f.time, tranId: f.id }] : []),
    ]),
    ...w.funding.map((x) => ({ symbol: x.symbol, incomeType: 'FUNDING_FEE', income: String(x.amount), asset: 'USDT', time: x.time, tranId: x.id })),
  ].sort((a, b) => a.time - b.time)
  return async (path, p) => {
    clock.requests++
    const start = Number(p.startTime ?? 0)
    const real = clock.now + (clock.lag ?? 0) // на бирже уже столько времени
    const end = Math.min(Number(p.endTime ?? real), real)
    const limit = Number(p.limit ?? 500)
    if (path === '/sapi/v1/account/apiRestrictions') return { enableReading: true, enableFutures: false }
    if (path === '/api/v3/account') return { uid: 7 }
    if (path === '/fapi/v1/income') {
      need(limit <= 1000, 'limit')
      return income.filter((x) => x.time >= Math.max(start, clock.now - 90 * DAY) && x.time <= end).slice(0, limit)
    }
    if (path === '/fapi/v1/userTrades') {
      need(limit <= 1000 && !!p.symbol, 'limit / symbol')
      const rows = w.fills.filter((f) => f.symbol === p.symbol && f.time <= real && f.time >= clock.now - 90 * DAY)
      need(!(p.fromId !== undefined && (p.startTime !== undefined || p.endTime !== undefined)), 'fromId вместе со временем')
      const list = p.fromId !== undefined ? rows.filter((f) => f.id >= Number(p.fromId)) : rows.filter((f) => f.time >= start && f.time <= end)
      if (p.fromId === undefined) need(Number(p.endTime ?? start) - start <= 7 * DAY, 'окно больше 7 дней')
      return list.sort((a, b) => a.id - b.id).slice(0, limit).map((f) => ({
        id: f.id, symbol: f.symbol, side: f.side, positionSide: f.posSide, price: String(f.price), qty: String(f.qty),
        realizedPnl: String(f.realized), commission: String(opt.bnb ? f.fee / bnbPrice(f.time) : f.fee), commissionAsset: opt.bnb ? 'BNB' : 'USDT', time: f.time,
      }))
    }
    if (path === '/fapi/v3/positionRisk') {
      const pos = new Map<string, number>()
      for (const f of w.fills) if (f.time <= real && !isOption(f.symbol)) pos.set(`${f.symbol}|${f.posSide}`, dec((pos.get(`${f.symbol}|${f.posSide}`) ?? 0) + (f.side === 'BUY' ? 1 : -1) * f.qty, 9))
      return [...pos].filter(([, v]) => v !== 0).map(([k, v]) => ({ symbol: k.split('|')[0], positionSide: k.split('|')[1], positionAmt: String(v) }))
    }
    if (path === '/eapi/v1/userTrades') {
      need(limit <= 1000 && end - start <= 7 * DAY, 'limit / окно больше 7 дней')
      return w.fills.filter((f) => isOption(f.symbol) && (!p.symbol || f.symbol === p.symbol) && f.time >= start && f.time <= end).slice(0, limit).map((f) => ({
        id: f.id, tradeId: f.id, symbol: f.symbol, side: f.side, price: String(f.price), quantity: String(f.side === 'BUY' ? f.qty : -f.qty), fee: String(-f.fee), realizedProfit: String(f.realized), time: f.time,
      }))
    }
    if (path === '/eapi/v1/exerciseRecord')
      return (w.deliveries ?? []).filter((d) => d.time >= start && d.time <= end).map((d) => ({ symbol: d.symbol, markPrice: String(d.price), quantity: String(Math.abs(d.size)), positionSide: d.size > 0 ? 'LONG' : 'SHORT', fee: String(d.fee), createDate: d.time }))
    if (path === '/eapi/v1/position') return [...heldNow(w, real)].map(([symbol, q]) => ({ symbol, side: q > 0 ? 'LONG' : 'SHORT', quantity: String(q) }))
    throw new Error(path)
  }
}

/** Закрытые позиции на часах биржи */
const closedBy = (w: World, clock: Clock) => w.closed.filter((t) => t.end <= clock.now)

/** OKX: позиции от новых к старым, страница по 100, after — строго раньше; недавняя частично закрытая — type 1 */
export function okxSim(w: World, clock: Clock, ctVal = 0.001): CexCall {
  const pid = new Map<string, number>()
  const id = (t: Truth) => {
    const k = `${t.symbol}|${t.fills[0].posSide}`
    if (!pid.has(k)) pid.set(k, 500 + pid.size)
    return pid.get(k)!
  }
  const inst = (s: string) => `${s.replace(/USDT$/, '')}-USDT-SWAP`
  return async (path, p) => {
    clock.requests++
    if (path === '/api/v5/account/config') return { code: '0', msg: '', data: [{ perm: 'read_only', uid: '1' }] }
    if (path === '/api/v5/public/instruments')
      return { code: '0', msg: '', data: p.instType === 'SWAP' ? [...new Set(w.fills.map((f) => f.symbol))].map((s) => ({ instId: inst(s), ctVal: String(ctVal), ctType: 'linear' })) : [] }
    if (path === '/api/v5/account/positions-history') {
      need(Number(p.limit) <= 100, 'limit')
      if (p.instType !== 'SWAP') return { code: '0', msg: '', data: [] }
      const partial = [...w.open, ...w.closed.filter((t) => t.end > clock.now)].flatMap((t) => {
        const seen = t.fills.filter((f) => f.time <= clock.now)
        const out = seen.filter((f) => f.closed > 0)
        return out.length ? [{ t, end: out[out.length - 1].time, type: '1' }] : []
      })
      const rows = [...closedBy(w, clock).map((t) => ({ t, end: t.end, type: '2' })), ...partial]
        .filter((x) => x.end >= clock.now - 90 * DAY && (p.after === undefined || x.end < Number(p.after)))
        .sort((a, b) => b.end - a.end)
      // все записи с тем же uTime приходят вместе, даже если их больше limit
      let n = Math.min(rows.length, Number(p.limit))
      while (n < rows.length && n > 0 && rows[n].end === rows[n - 1].end) n++
      return {
        code: '0', msg: '',
        data: rows.slice(0, n).map(({ t, end, type }) => ({
          instId: inst(t.symbol), instType: 'SWAP', posId: String(id(t)), direction: t.side, type, openAvgPx: String(t.entry), closeAvgPx: String(type === '1' ? t.entry * 1.01 : t.exit),
          closeTotalPos: String(t.qty / ctVal), realizedPnl: String(t.pnl), pnl: String(t.pnl + t.fee - t.funding), fee: String(-t.fee), fundingFee: String(t.funding), liqPenalty: '0', lever: '5', cTime: String(t.start), uTime: String(end),
        })),
      }
    }
    throw new Error(path)
  }
}

/** Bitget: позиции от новых к старым, окно до 30 дней, страница по 100, курсор — номер последней */
export function bitgetSim(w: World, clock: Clock, uta: boolean): CexCall {
  const ids = new Map(w.closed.slice().sort((a, b) => a.end - b.end).map((t, i) => [t, 1000 + i]))
  return async (path, p) => {
    clock.requests++
    const ok = (data: unknown) => ({ code: '00000', msg: 'success', data })
    if (path === '/api/v3/account/info') return uta ? ok({ permType: 'read-only', userId: '1' }) : { code: '40084', msg: 'classic' }
    if (path === '/api/v3/account/settings') return uta ? ok({}) : { code: '40084', msg: 'classic' }
    if (path === '/api/v2/spot/account/info') return ok({ authorities: ['readonly'], userId: '1' })
    if (path.endsWith('/history-position')) {
      need(Number(p.limit) <= 100 && Number(p.endTime) - Number(p.startTime) <= 30 * DAY, 'limit / окно больше 30 дней')
      if ((p.category ?? p.productType) !== 'USDT-FUTURES') return ok({ list: [], [uta ? 'cursor' : 'endId']: '' })
      const before = Number(uta ? (p.cursor ?? Infinity) : (p.idLessThan ?? Infinity))
      const rows = closedBy(w, clock)
        .filter((t) => t.end >= Math.max(Number(p.startTime), clock.now - 90 * DAY) && t.end <= Number(p.endTime) && ids.get(t)! < before)
        .sort((a, b) => ids.get(b)! - ids.get(a)!)
        .slice(0, Number(p.limit))
      const list = rows.map((t) =>
        uta
          ? { positionId: String(ids.get(t)), symbol: t.symbol, posSide: t.side, openPriceAvg: String(t.entry), closePriceAvg: String(t.exit), openTotalPos: String(t.qty), closeTotalPos: String(t.qty), netProfit: String(t.pnl), totalFunding: String(t.funding), openFeeTotal: String(-t.fee / 2), closeFeeTotal: String(-t.fee / 2), createdTime: String(t.start), updatedTime: String(t.end) }
          : { positionId: String(ids.get(t)), symbol: t.symbol, holdSide: t.side, openAvgPrice: String(t.entry), closeAvgPrice: String(t.exit), openTotalPos: String(t.qty), closeTotalPos: String(t.qty), netProfit: String(t.pnl), totalFunding: String(t.funding), openFee: String(-t.fee / 2), closeFee: String(-t.fee / 2), ctime: String(t.start), utime: String(t.end) },
      )
      const last = rows.length ? String(ids.get(rows[rows.length - 1])) : ''
      return ok({ list, [uta ? 'cursor' : 'endId']: last })
    }
    throw new Error(path)
  }
}

/** Hyperliquid: исполнения от старых к новым с startTime, не больше 2000 (page), внутри миллисекунды — как попало; фандинг — по 500 */
export function hyperliquidSim(w: World, clock: Clock, r: Rng, page = 2000): typeof fetch {
  const mixed = w.fills.map((f) => ({ f, k: r() })).sort((a, b) => a.f.time - b.f.time || a.k - b.k)
  return (async (_url: unknown, init?: RequestInit) => {
    clock.requests++
    const body = JSON.parse(String(init?.body)) as { type: string; startTime: number; endTime?: number }
    if (body.type === 'userFunding') {
      const rows = w.funding.filter((x) => x.time >= body.startTime && x.time <= Math.min(clock.now, body.endTime ?? clock.now)).slice(0, 500)
      return new Response(JSON.stringify(rows.map((x) => ({ time: x.time, hash: `0x${x.id}`, delta: { type: 'funding', coin: x.symbol.replace(/USDC$/, ''), usdc: String(x.amount) } }))))
    }
    need(body.type === 'userFillsByTime', body.type)
    const list = mixed.filter(({ f }) => f.time >= body.startTime && f.time <= clock.now).slice(0, page)
    return new Response(
      JSON.stringify(
        list.map(({ f, k }) => ({
          coin: f.symbol.replace(/USDC$/, ''), px: String(f.price), sz: String(f.qty), side: f.side === 'BUY' ? 'B' : 'A', time: f.time, dir: 'x',
          fee: String(f.fee), feeToken: 'USDC', oid: f.order, tid: Math.floor(k * 1e15), startPosition: String(f.before), closedPnl: String(f.realized),
        })),
      ),
    )
  }) as typeof fetch
}

/** Lighter: исполнения сложены по ордерам, страницами с курсором; фандинг — от новых к старым, время в секундах */
export function lighterSim(w: World, clock: Clock, page = 1000): CexCall {
  const markets = [...new Set(w.fills.map((f) => f.symbol))]
  return async (path, p) => {
    clock.requests++
    const from = Number(p.start_timestamp ?? 0)
    const to = Math.min(Number(p.end_timestamp ?? clock.now), clock.now)
    const skip = Number(p.cursor ?? 0)
    if (path === 'aggregatedTrades') {
      need(Number(p.limit) <= 1000 && p.market_type === 'perp', 'limit / market_type')
      const orders = new Map<number, SimFill[]>()
      for (const f of w.fills) if (f.time >= from && f.time <= to) orders.set(f.order * 1000 + markets.indexOf(f.symbol), [...(orders.get(f.order * 1000 + markets.indexOf(f.symbol)) ?? []), f])
      const rows = [...orders.values()].reverse().map((list) => {
        const [a, z] = [list[0], list[list.length - 1]]
        const sum = (k: 'qty' | 'fee' | 'realized') => dec(list.reduce((s, f) => s + f[k], 0), 9)
        return {
          account_index: 12, market_id: markets.indexOf(a.symbol), market_kind: 'perps', market_symbol: a.symbol.replace(/USDC$/, ''), type: 'trade',
          first_trade_id: String(a.id), last_trade_id: String(z.id), is_ask: a.side === 'SELL', first_timestamp: a.time, last_timestamp: z.time,
          position_size_before: String(a.before), size: String(sum('qty')), average_price: String(a.price), pnl: String(sum('realized')), fee: String(sum('fee')), integrator_fee: '0',
        }
      })
      return { code: 200, trades: rows.slice(skip, skip + page), ...(rows.length > skip + page ? { next_cursor: String(skip + page) } : {}) }
    }
    if (path === 'positionFunding') {
      need(Number(p.limit) <= 100, 'limit')
      const rows = w.funding.filter((x) => x.time >= from && x.time <= to).reverse()
        .map((x) => ({ funding_id: x.id, market_id: markets.indexOf(x.symbol), position_side: x.side, change: String(x.amount), timestamp: Math.floor(x.time / 1000) }))
      return { code: 200, position_fundings: rows.slice(skip, skip + 100), ...(rows.length > skip + 100 ? { next_cursor: String(skip + 100) } : {}) }
    }
    throw new Error(`нет такого адреса: ${path}`)
  }
}

/** Bybit: closed-pnl — запись на закрывающий ордер; исполнения — от новых к старым, окна до 7 дней, страницы по 100 */
export type BybitTruth = { order: number; symbol: string; side: 'long' | 'short'; at: number; qty: number; entry: number; exit: number; fee: number; pnl: number; start: number }
export function bybitTruth(w: World): BybitTruth[] {
  const out = new Map<string, BybitTruth>()
  for (const t of [...w.closed, ...w.open]) {
    // средняя цена входа и доля комиссии за вход — на момент закрытия
    let pos = 0
    let avg = 0
    let openFee = 0
    for (const f of t.fills) {
      const closing = Math.min(f.closed, pos)
      const mine = t.fills[0] === f && f.closed > 0 ? 0 : closing // первое исполнение — остаток переворота
      const opening = mine ? 0 : dec(f.qty - f.closed, 9)
      if (mine > 0) {
        const key = `${f.order}`
        const row = out.get(key) ?? { order: f.order, symbol: t.symbol, side: t.side, at: f.time, qty: 0, entry: avg, exit: 0, fee: 0, pnl: 0, start: t.start }
        const shareOpen = (openFee * mine) / pos
        const fee = (f.fee * mine) / f.qty + shareOpen
        row.exit = (row.exit * row.qty + f.price * mine) / (row.qty + mine)
        row.qty = dec(row.qty + mine, 9)
        row.fee += fee
        row.pnl += (f.price - avg) * mine * (t.side === 'long' ? 1 : -1) - fee
        row.at = f.time
        out.set(key, row)
        openFee -= shareOpen
        pos = dec(pos - mine, 9)
      } else if (opening > 0) {
        avg = (avg * pos + f.price * opening) / (pos + opening)
        pos = dec(pos + opening, 9)
        openFee += (f.fee * opening) / f.qty
      }
    }
  }
  return [...out.values()]
}

export function bybitSim(w: World, clock: Clock): CexCall {
  const truth = bybitTruth(w)
  const pageOf = <T>(rows: T[], p: Record<string, string | number>) => {
    need(Number(p.limit) <= 100 && Number(p.endTime) - Number(p.startTime) <= 7 * DAY, 'limit / окно больше 7 дней')
    const from = Number(p.cursor ?? 0)
    const list = rows.slice(from, from + Number(p.limit))
    return { retCode: 0, retMsg: 'OK', result: { list, nextPageCursor: from + list.length < rows.length ? String(from + list.length) : '' } }
  }
  const inside = (t: number, p: Record<string, string | number>) => t >= Number(p.startTime) && t <= Number(p.endTime) && t <= clock.now + (clock.lag ?? 0)
  return async (path, p) => {
    clock.requests++
    if (path === '/v5/user/query-api') return { retCode: 0, retMsg: 'OK', result: { readOnly: 1, userID: 5 } }
    if (path === '/v5/position/closed-pnl') {
      // ордер ещё исполняется — записи нет, пока не случилось последнее исполнение
      const rows = p.category === 'linear' ? truth.filter((x) => !isOption(x.symbol) && inside(x.at, p)).sort((a, b) => b.at - a.at) : []
      return pageOf(
        rows.map((x) => ({
          symbol: x.symbol, orderId: `ord-${x.order}`, side: x.side === 'long' ? 'Sell' : 'Buy', closedSize: String(x.qty), cumEntryValue: String(x.entry * x.qty), avgEntryPrice: String(x.entry),
          cumExitValue: String(x.exit * x.qty), avgExitPrice: String(x.exit), closedPnl: String(x.pnl), leverage: '3', createdTime: String(x.at), updatedTime: String(x.at), openFee: String(x.fee / 2), closeFee: String(x.fee / 2),
        })),
        p,
      )
    }
    if (path === '/v5/execution/list') {
      if (p.category !== 'linear' && p.category !== 'option') return pageOf([], p)
      const rows = w.fills.filter((f) => isOption(f.symbol) === (p.category === 'option') && inside(f.time, p) && (!p.symbol || f.symbol === p.symbol)).sort((a, b) => b.time - a.time || b.id - a.id)
      return pageOf(
        rows.map((f) => ({ symbol: f.symbol, side: f.side === 'BUY' ? 'Buy' : 'Sell', execPrice: String(f.price), execQty: String(f.qty), execFee: String(f.fee), execType: 'Trade', execTime: String(f.time), execId: `e${String(f.id).padStart(9, '0')}`, orderId: `ord-${f.order}`, closedSize: String(f.closed) })),
        p,
      )
    }
    if (path === '/v5/asset/delivery-record') {
      need(Number(p.limit) <= 50 && Number(p.endTime) - Number(p.startTime) <= 30 * DAY, 'limit / окно больше 30 дней')
      const list = (w.deliveries ?? []).filter((d) => inside(d.time, p)).map((d) => ({ symbol: d.symbol, side: d.size > 0 ? 'Buy' : 'Sell', deliveryTime: d.time, position: String(Math.abs(d.size)), deliveryPrice: String(d.price), fee: String(d.fee) }))
      return { retCode: 0, retMsg: 'OK', result: { list } }
    }
    if (path === '/v5/position/list') {
      need(p.category === 'option', 'settleCoin')
      return { retCode: 0, retMsg: 'OK', result: { list: [...heldNow(w, clock.now + (clock.lag ?? 0))].map(([symbol, q]) => ({ symbol, side: q > 0 ? 'Buy' : 'Sell', size: String(Math.abs(q)) })) } }
    }
    throw new Error(path)
  }
}

/** BingX: движение средств по 1000 и позиции по одной паре страницами по 100 */
export function bingxSim(w: World, clock: Clock): CexCall {
  const dash = (s: string) => s.replace(/USDT$/, '-USDT')
  const ids = new Map(w.closed.map((t, i) => [t, 7000 + i]))
  return async (path, p) => {
    clock.requests++
    const ok = (data: unknown) => ({ code: 0, msg: '', data })
    if (path === '/openApi/v1/account/apiPermissions') return ok({ permissions: [2] })
    const inside = (t: number) => t >= Math.max(Number(p.startTime), clock.now - 90 * DAY) && t <= Math.min(Number(p.endTime), clock.now)
    if (path === '/openApi/swap/v2/user/income') {
      need(Number(p.limit) <= 1000, 'limit')
      return ok(p.currency === 'USDT' ? w.fills.filter((f) => f.realized && inside(f.time)).slice(0, Number(p.limit)).map((f) => ({ symbol: dash(f.symbol), incomeType: 'REALIZED_PNL' })) : [])
    }
    if (path === '/openApi/swap/v1/trade/positionHistory') {
      need(Number(p.pageSize) <= 100 && !!p.symbol && p.startTs !== undefined && p.endTs !== undefined && Number(p.endTs) - Number(p.startTs) < 90 * DAY, 'pageSize / symbol / startTs / endTs')
      const rows = closedBy(w, clock).filter((t) => dash(t.symbol) === p.symbol && t.end >= Number(p.startTs) && t.end <= Number(p.endTs)).sort((a, b) => b.end - a.end)
      const from = Number(p.pageIndex) * Number(p.pageSize)
      return ok({
        positionHistory: rows.slice(from, from + Number(p.pageSize)).map((t) => ({
          positionId: String(ids.get(t)), symbol: dash(t.symbol), positionSide: t.side.toUpperCase(), openTime: t.start, updateTime: t.end, avgPrice: String(t.entry), avgClosePrice: String(t.exit),
          realisedProfit: String(t.pnl + t.fee - t.funding), netProfit: String(t.pnl), positionAmt: String(t.qty), closePositionAmt: String(t.qty), leverage: 5, closeAllPositions: true, positionCommission: String(-t.fee), totalFunding: String(t.funding),
        })),
      })
    }
    throw new Error(path)
  }
}
