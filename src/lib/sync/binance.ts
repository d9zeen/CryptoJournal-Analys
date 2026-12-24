/**
 * Binance USDⓈ-M фьючерсы → сделки. Готовой истории закрытых позиций у Binance нет — собираем позиции из исполнений:
 *  1. движение средств /fapi/v1/income (90 дней): пары, где были комиссии / PnL, и фандинг по парам;
 *  2. исполнения /fapi/v1/userTrades по каждой паре — окнами по 7 дней (так требует Binance);
 *  3. исполнения → позиции: от нуля до нуля (в режиме хеджирования LONG и SHORT — отдельно, переворот в одном исполнении делится).
 * PnL = сумма realizedPnl биржи − комиссии + фандинг за время позиции. Комиссия в BNB — по цене BNB в час сделки (candles.ts).
 * Курсор — как у Hyperliquid: если позиция ещё открыта, в следующий раз грузим с её первого исполнения.
 *
 * С какой позиции начинается период (проверка 23.12.2026): курсор общий на все пары, поэтому другую пару он режет посередине позиции,
 * и доливка выглядела новым входом — в дневнике появлялась лишняя сделка, а следующие по паре портились. Теперь начало известно точно:
 * позиция сейчас (/fapi/v3/positionRisk) минус все исполнения периода. Не ноль — ждём, пока она закроется, а начало дочитываем назад.
 */
import { round, type Side } from '@/lib/calc/trade'
import type { ImportedTrade } from '@/lib/import/types'
import { USD_COINS } from '@/lib/import/fields'
import { fetchCandles, type CandleSource } from '@/lib/candles'
import { DAY, ExchangeError, inBatches, num, uidOf, weighted, windows, type CexCall, type CexModule, type KeyInfo } from './cex'
import { bybitOptionsToTrades, collectOptions, type BybitDelivery, type BybitExecution } from './bybitOptions'

export type BinanceFill = {
  id: number
  symbol: string
  side: 'BUY' | 'SELL'
  positionSide?: string // BOTH / LONG / SHORT
  price: string
  qty: string
  realizedPnl: string
  commission: string
  commissionAsset: string
  time: number
  maker?: boolean
}

/** Исполнение опциона (/eapi/v1/userTrades): quantity со знаком (продажа — минус), price — премия за 1 монету в USDT */
export type BinanceOptionFill = {
  id?: number | string
  tradeId: number | string
  symbol: string // BTC-241227-100000-C
  price: string
  quantity: string
  fee?: string
  realizedProfit?: string
  side: string // BUY / SELL
  time: number
}

/** Экспирация опциона (/eapi/v1/exerciseRecord): markPrice — цена монеты на экспирации, «вне денег» — тоже есть (amount 0) */
export type BinanceExercise = { symbol: string; markPrice: string; exercisePrice?: string; quantity?: string; amount?: string; fee?: string; createDate: number; positionSide?: string }

export type BinanceIncome = { symbol?: string; incomeType: string; income: string; asset?: string; time: number; tranId?: number | string }

function binanceError(r: { code?: number; msg?: string }): ExchangeError {
  const code = Number(r.code)
  const detail = `${code}: ${r.msg ?? ''}`
  if ([-2008, -2014, -2015, -1022].includes(code)) return new ExchangeError('KEY_INVALID', detail)
  if (code === -1003 || code === -1015) return new ExchangeError('RATE_LIMIT', detail)
  if (code === -2011 || code === -1002) return new ExchangeError('KEY_NO_PERMISSION', detail)
  return new ExchangeError('EXCHANGE', detail)
}

export async function binanceGet<T>(call: CexCall, path: string, params: Record<string, string | number>): Promise<T> {
  const r = (await call(path, params)) as unknown
  if (r && typeof r === 'object' && !Array.isArray(r) && typeof (r as { code?: unknown }).code === 'number' && (r as { code: number }).code < 0) {
    throw binanceError(r as { code: number; msg?: string })
  }
  return r as T
}

/** Ключ: включено только «Чтение» (торговля, вывод, переводы, маржа, опционы — выключены) */
export async function checkBinanceKey(call: CexCall): Promise<KeyInfo> {
  const r = await binanceGet<Record<string, unknown>>(call, '/sapi/v1/account/apiRestrictions', {})
  if (!r || r.enableReading !== true) return { readOnly: false }
  const rights = Object.entries(r).filter(([k]) => /^(enable|permits)/.test(k) && k !== 'enableReading')
  // номер аккаунта — из /api/v3/account (в правах ключа его нет); не ответил — без номера, ключ всё равно проверен
  let uid: string | null = null
  try {
    uid = uidOf((await binanceGet<Record<string, unknown>>(call, '/api/v3/account', { omitZeroBalances: 'true' }))?.uid)
  } catch {
    /* без номера */
  }
  return { readOnly: rights.every(([, v]) => v === false), uid }
}

const EPS = 1e-9

type Open = {
  key: string
  symbol: string
  side: Side
  firstId: number
  start: number
  end: number
  openQty: number
  openVal: number
  closeQty: number
  closeVal: number
  fee: number
  realized: number
  pos: number // объём позиции со знаком
  from: number // откуда читать в следующий раз: у открытой переворотом — с начала прошлой позиции, иначе переворот выглядел бы хвостом
}

/** Позиции прямо сейчас: «пара|BOTH / LONG / SHORT» → объём со знаком; пары нет — позиции нет */
export type BinancePositions = Map<string, number>

/** Доллары Binance: стейблкоины и расчётные «кредиты» фьючерсов в Европе (BNFCR), залоговые BFUSD / LDUSDT */
const isUsd = (asset: string | undefined) => USD_COINS.has(asset?.toUpperCase() ?? '') || /^(BNFCR|BFUSD|LDUSDT|USD1)$/i.test(asset ?? '')
const isBnb = (f: Pick<BinanceFill, 'commission' | 'commissionAsset'>) => f.commissionAsset?.toUpperCase() === 'BNB' && (num(f.commission) ?? 0) !== 0

/**
 * Комиссия в долларах: USDT / USDC — как есть; BNB — по цене BNB, а цены нет — по обычной ставке со скидкой за BNB
 * (мейкер 0,018 %, тейкер 0,045 %): чуть неточно, но не ноль. Прочие монеты — 0 (курса нет).
 */
function feeUsd(f: BinanceFill, bnbAt: (time: number) => number | null = () => null): number {
  const fee = Math.abs(num(f.commission) ?? 0)
  if (isUsd(f.commissionAsset)) return fee
  if (!isBnb(f)) return 0
  const price = bnbAt(f.time)
  return price ? fee * price : (num(f.qty) ?? 0) * (num(f.price) ?? 0) * (f.maker ? 0.00018 : 0.00045)
}

const HOUR = 3_600_000

/** Цена BNB в час исполнения: открытые свечи (Binance, не ответила — Bybit, OKX). Комиссий в BNB нет — никого не спрашиваем */
export async function bnbPrices(fills: Pick<BinanceFill, 'time' | 'commission' | 'commissionAsset'>[], fetchFn: typeof fetch = fetch): Promise<(time: number) => number | null> {
  const hours = [...new Set(fills.filter(isBnb).map((f) => Math.floor(f.time / HOUR) * HOUR))].sort((a, b) => a - b)
  const price = new Map<number, number>()
  const load = async (source: CandleSource, size: number) => {
    let left = hours.filter((h) => !price.has(h))
    while (left.length) {
      const [from] = left
      for (const c of await fetchCandles(source, 'BNBUSDT', 'linear', '1h', from, from + size * HOUR, fetchFn)) price.set(c.t, c.o)
      left = left.filter((h) => h >= from + size * HOUR)
    }
  }
  for (const [source, size] of [['binance', 900], ['bybit', 900], ['okx', 300]] as const) {
    if (hours.every((h) => price.has(h))) break
    await load(source, size).catch(() => undefined)
  }
  return (time) => price.get(Math.floor(time / HOUR) * HOUR) ?? null
}

const signOf = (f: BinanceFill) => (f.side === 'BUY' ? 1 : -1)
const qtyOf = (f: BinanceFill) => num(f.qty) ?? 0

/** Сколько исполнений спорят с биржей, если период начался с позиции start: закрытие без PnL или открытие с PnL */
function clashes(list: BinanceFill[], start: number, tol: number): number {
  let pos = start
  let n = 0
  for (const f of list) {
    if (pos * signOf(f) < 0 !== ((num(f.realizedPnl) ?? 0) !== 0)) n++
    pos += signOf(f) * qtyOf(f)
    if (Math.abs(pos) <= tol) pos = 0
  }
  return n
}

/**
 * Хедж: фандинг приходит по паре без стороны, и раньше обе позиции получали обе суммы — двойной счёт (проверка 23.12.2026).
 * Одна сторона открыта — всё ей. Обе: сумм две — большая у большей позиции; сумма одна (уже за вычетом) — делим по размеру.
 * Размеры равны — суммы гасят друг друга, чья где — не узнать: обеим 0.
 */
function hedgeFunding(groups: Map<string, BinanceFill[]>, funding: BinanceIncome[], positions: BinancePositions | null): Map<string, BinanceIncome[]> {
  const out = new Map<string, BinanceIncome[]>()
  const symbols = new Set([...groups.keys()].filter((k) => !k.endsWith('|BOTH')).map((k) => k.split('|')[0]))
  for (const symbol of symbols) {
    const keys = [`${symbol}|LONG`, `${symbol}|SHORT`]
    // позиция каждой стороны на любой момент: сейчас минус всё, что было после него
    const at = keys.map((key) => {
      const list = groups.get(key) ?? []
      const total = list.reduce((s, f) => s + signOf(f) * qtyOf(f), 0)
      const now = positions ? (positions.get(key) ?? 0) : total
      return (time: number) => Math.abs(now - list.reduce((s, f) => (f.time >= time ? s + signOf(f) * qtyOf(f) : s), 0))
    })
    const byTime = new Map<number, BinanceIncome[]>()
    for (const x of funding) if (x.symbol === symbol && x.incomeType === 'FUNDING_FEE') byTime.set(x.time, [...(byTime.get(x.time) ?? []), x])
    const mine: BinanceIncome[][] = [[], []]
    for (const [time, rows] of byTime) {
      const size = at.map((f) => f(time))
      const [big, small] = size[0] >= size[1] ? [0, 1] : [1, 0]
      if (size[small] <= EPS) mine[big].push(...rows)
      else if (size[big] - size[small] <= size[big] * 1e-6) continue
      else if (rows.length > 1) {
        const sorted = [...rows].sort((a, b) => Math.abs(num(b.income) ?? 0) - Math.abs(num(a.income) ?? 0))
        mine[big].push(sorted[0])
        mine[small].push(...sorted.slice(1))
      } else {
        const net = (num(rows[0].income) ?? 0) / (size[big] - size[small])
        mine[big].push({ ...rows[0], income: String(net * size[big]) })
        mine[small].push({ ...rows[0], income: String(-net * size[small]) })
      }
    }
    keys.forEach((key, i) => out.set(key, mine[i]))
  }
  return out
}

/**
 * Исполнения → закрытые позиции и время начала ещё открытых.
 * positions — что открыто сейчас: по ним точно известно, с какой позиции начался период. Биржа их не отдала (null) — по старинке:
 * исполнение с PnL «с нуля» — хвост прошлой позиции.
 * tails — пары, где закрылась позиция, открытая до начала периода, и когда; unsure — пары, у которых период начался не с нуля.
 */
export function binanceFillsToTrades(
  fills: BinanceFill[],
  funding: BinanceIncome[] = [],
  positions: BinancePositions | null = null,
  bnbAt?: (time: number) => number | null,
): { trades: ImportedTrade[]; openStarts: number[]; tails: Map<string, number>; unsure: string[] } {
  const groups = new Map<string, BinanceFill[]>()
  for (const f of fills) {
    if (qtyOf(f) <= 0 || (num(f.price) ?? 0) <= 0) continue
    const key = `${f.symbol}|${f.positionSide ?? 'BOTH'}`
    const group = groups.get(key)
    if (group) group.push(f)
    else groups.set(key, [f])
  }
  const trades: ImportedTrade[] = []
  const openStarts: number[] = []
  const tails = new Map<string, number>()
  const unsure = new Set<string>()

  const shares = hedgeFunding(groups, funding, positions)
  const finish = (o: Open) => {
    if (o.openQty <= EPS || o.closeQty <= EPS) return
    const entry = o.openVal / o.openQty
    const exit = o.closeVal / o.closeQty
    const sum = (type: string, till: number, list = funding) =>
      list.filter((x) => x.symbol === o.symbol && x.incomeType === type && x.time >= o.start && x.time <= till).reduce((s, x) => s + (num(x.income) ?? 0), 0)
    const fund = sum('FUNDING_FEE', o.end, shares.get(o.key) ?? funding)
    // сбор за ликвидацию приходит отдельной строкой, чуть позже закрытия
    const fee = o.fee - Math.min(0, sum('INSURANCE_CLEAR', o.end + 60_000))
    trades.push({
      exchange: 'binance',
      market_type: 'linear',
      symbol: o.symbol,
      side: o.side,
      entry_at: new Date(o.start).toISOString(),
      exit_at: new Date(o.end).toISOString(),
      entry_price: round(entry, 10),
      exit_price: round(exit, 10),
      size_usd: round(o.openVal, 8),
      leverage: 1, // плечо Binance в исполнениях не отдаёт
      fee: round(fee, 8),
      funding: round(fund, 8),
      pnl: round(o.realized - fee + fund, 8),
      pnl_manual: false,
      external_id: `bn:${o.key}:${o.firstId}`,
    })
  }

  for (const [key, list] of groups) {
    list.sort((a, b) => a.time - b.time || a.id - b.id)
    const symbol = list[0].symbol
    const oneWay = key.endsWith('|BOTH')
    const forced = key.endsWith('|LONG') ? 1 : key.endsWith('|SHORT') ? -1 : 0
    // позиция до первого исполнения: то, что есть сейчас, минус всё, что наторговали с тех пор
    let before = 0
    let settled = false
    if (positions) {
      const tol = Math.max(1e-7, list.reduce((s, f) => s + qtyOf(f), 0) * 1e-10)
      const now = positions.get(key) ?? 0
      const start = now - list.reduce((s, f) => s + signOf(f) * qtyOf(f), 0)
      if (Math.abs(start) > tol) {
        unsure.add(symbol)
        // биржа закрыла контракт расчётом (делистинг) — в исполнениях этого нет, и «начало» вышло бы ложным: верим realizedPnl
        if (clashes(list, start, tol) > clashes(list, 0, tol)) settled = now === 0
        else before = start
      }
    }
    let cur: Open | null = null
    let started = false
    const open = (f: BinanceFill, sign: number, qty: number, share: number, from: number): Open => ({
      key, symbol, side: sign > 0 ? 'long' : 'short', firstId: f.id, start: f.time, end: f.time, openQty: qty, openVal: qty * num(f.price)!, closeQty: 0, closeVal: 0,
      fee: feeUsd(f, bnbAt) * share, realized: 0, pos: sign * qty, from,
    })
    for (const f of list) {
      const qty = qtyOf(f)
      const price = num(f.price)!
      const sign = signOf(f)
      const pnl = num(f.realizedPnl) ?? 0
      if (before) {
        // позиция открыта до начала периода: ждём, пока закроется; остаток переворота — уже новая позиция
        const next = before + sign * qty
        const gone = Math.abs(next) <= EPS * Math.max(1, Math.abs(before))
        if (gone || next * before < 0) {
          before = 0
          started = true
          tails.set(symbol, f.time)
          if (!gone && oneWay) cur = open(f, sign, Math.abs(next), Math.abs(next) / qty, f.time)
        } else before = next
        continue
      }
      if (!cur) {
        // позиции на бирже неизвестны: закрывающее исполнение «с нуля» — хвост позиции, открытой до начала периода
        if (!positions && !started && pnl !== 0) {
          tails.set(symbol, f.time)
          continue
        }
        // режим хеджирования: LONG открывается покупкой, SHORT — продажей
        if (forced && sign !== forced) continue
        started = true
        cur = open(f, sign, qty, 1, f.time)
        continue
      }
      cur.end = f.time
      const dirSign: number = cur.side === 'long' ? 1 : -1
      const fee = feeUsd(f, bnbAt)
      if (sign === dirSign) {
        cur.openQty += qty
        cur.openVal += qty * price
        cur.fee += fee
        cur.pos += sign * qty
        continue
      }
      // уменьшение позиции; остаток сверх позиции — переворот (только в одностороннем режиме)
      const closing = Math.min(qty, Math.abs(cur.pos))
      const share = closing / qty
      cur.closeQty += closing
      cur.closeVal += closing * price
      cur.fee += fee * share
      cur.realized += pnl
      cur.pos += sign * closing
      if (Math.abs(cur.pos) <= EPS * Math.max(1, cur.openQty)) {
        finish(cur)
        const rest = qty - closing
        const from: number = cur.from
        cur = rest > EPS * qty && oneWay ? open(f, sign, rest, 1 - share, from) : null
      }
    }
    if (cur && !settled) openStarts.push(cur.from)
  }
  return { trades, openStarts, tails, unsure: [...unsure] }
}

const TRADES_WINDOW = 7 * DAY
const INCOME_WINDOW = 7 * DAY

/** Движение средств с from по to: окна по 7 дней, по 1000 записей (полная страница — продолжаем с её последнего времени) */
export async function fetchBinanceIncome(call: CexCall, from: number, to: number): Promise<BinanceIncome[]> {
  const out = new Map<string, BinanceIncome>()
  await inBatches(windows(from, to, INCOME_WINDOW), 3, async ([s, e]) => {
    let start = s
    for (let page = 0; page < 20; page++) {
      const rows = await binanceGet<BinanceIncome[]>(call, '/fapi/v1/income', { startTime: start, endTime: e, limit: 1000 })
      const list = Array.isArray(rows) ? rows : []
      for (const r of list) out.set(`${r.incomeType}:${r.tranId ?? ''}:${r.symbol ?? ''}:${r.time}:${r.income}`, r)
      if (list.length < 1000) break
      const last = Math.max(...list.map((r) => r.time))
      if (last <= start) break
      start = last
    }
  })
  return [...out.values()]
}

/** Исполнения пары за эти окна (не длиннее 7 дней); полная страница — дальше по fromId */
export async function fetchBinanceFills(call: CexCall, symbol: string, spans: [number, number][]): Promise<BinanceFill[]> {
  const out = new Map<number, BinanceFill>()
  for (const [s, e] of spans) {
    let list = await binanceGet<BinanceFill[]>(call, '/fapi/v1/userTrades', { symbol, startTime: s, endTime: e, limit: 1000 })
    for (let page = 0; page < 20 && Array.isArray(list); page++) {
      for (const f of list) if (f.time <= e) out.set(f.id, f)
      if (list.length < 1000 || list.some((f) => f.time > e)) break
      list = await binanceGet<BinanceFill[]>(call, '/fapi/v1/userTrades', { symbol, fromId: Math.max(...list.map((f) => f.id)) + 1, limit: 1000 })
    }
  }
  return [...out.values()]
}

/** Опционы Binance → вид исполнений Bybit, дальше общий разбор (позиции от нуля до нуля, экспирация по цене монеты) */
const optionExec = (f: BinanceOptionFill): BybitExecution => ({
  symbol: f.symbol,
  side: f.side === 'BUY' ? 'Buy' : f.side === 'SELL' ? 'Sell' : '',
  execPrice: f.price,
  execQty: String(Math.abs(num(f.quantity) ?? 0)),
  execFee: f.fee ?? '0',
  execType: 'Trade',
  execTime: String(f.time),
  // id у Binance больше 2^53 — в JSON теряет точность; tradeId уникален внутри опциона
  execId: String(f.tradeId),
  closing: (num(f.realizedProfit) ?? 0) !== 0,
})
const optionDelivery = (x: BinanceExercise): BybitDelivery => {
  const q = Math.abs(num(x.quantity) ?? 0)
  const held = q && x.positionSide ? (x.positionSide === 'SHORT' ? -q : q) : undefined
  return { symbol: x.symbol, deliveryTime: x.createDate, deliveryPrice: x.markPrice, fee: x.fee, position: x.quantity, held }
}
export const binanceOptionsToTrades = (fills: BinanceOptionFill[], exercises: BinanceExercise[], now = Date.now()) =>
  bybitOptionsToTrades(fills.map(optionExec), exercises.map(optionDelivery), now, 'binance')

/** Сколько дней назад смотрим опционы при каждой синхронизации: открытая позиция могла начаться до курсора */
export const BINANCE_OPTION_LOOKBACK_DAYS = 30

/**
 * Опционы с from по to: исполнения окнами по 7 дней (по 1000; полная страница — дальше с её последнего времени), экспирации — за то же время.
 * Нет опционного счёта / права — пусто: опционы не должны ронять фьючерсы.
 */
export async function fetchBinanceOptions(call: CexCall, from: number, to: number, now = to): Promise<{ trades: ImportedTrade[]; openStarts: number[] }> {
  try {
    return await collectOptions(
      {
        exchange: 'binance',
        floor: to - binanceModule.historyDays * DAY,
        positions: async () => {
          const rows = await binanceGet<{ symbol: string; side?: string; quantity?: string }[]>(call, '/eapi/v1/position', {})
          return new Map(rows.filter((p) => num(p.quantity)).map((p) => [p.symbol.toUpperCase(), Math.abs(num(p.quantity)!) * (p.side === 'SHORT' ? -1 : 1)]))
        },
        fills: async (a, b, symbol) => {
          const out: BinanceOptionFill[] = []
          await inBatches(windows(a, b, TRADES_WINDOW), 3, async ([s, e]) => {
            let start = s
            for (let page = 0; page < 20; page++) {
              const rows = await binanceGet<BinanceOptionFill[]>(call, '/eapi/v1/userTrades', { ...(symbol ? { symbol } : {}), startTime: start, endTime: e, limit: 1000 })
              const list = Array.isArray(rows) ? rows : []
              out.push(...list)
              if (list.length < 1000) break
              const last = Math.max(...list.map((f) => f.time))
              if (last <= start) break
              start = last
            }
          })
          return out.map(optionExec)
        },
        deliveries: async (a, b) => {
          const out: BinanceExercise[] = []
          for (const [s, e] of windows(a, b, TRADES_WINDOW)) {
            const rows = await binanceGet<BinanceExercise[]>(call, '/eapi/v1/exerciseRecord', { startTime: s, endTime: e, limit: 1000 })
            if (Array.isArray(rows)) out.push(...rows)
          }
          return out.map(optionDelivery)
        },
      },
      from,
      to,
      now,
    )
  } catch {
    return { trades: [], openStarts: [] }
  }
}

/** Позиции прямо сейчас (null — биржа не ответила: начало периода определим по PnL исполнений) */
async function openPositions(call: CexCall): Promise<BinancePositions | null> {
  try {
    const rows = await binanceGet<{ symbol?: string; positionSide?: string; positionAmt?: string }[]>(call, '/fapi/v3/positionRisk', {})
    if (!Array.isArray(rows)) return null
    return new Map(rows.filter((r) => r.symbol && num(r.positionAmt)).map((r) => [`${r.symbol}|${r.positionSide ?? 'BOTH'}`, num(r.positionAmt)!]))
  } catch {
    return null
  }
}

/**
 * Binance считает не запросы, а их вес: 2400 в минуту на адрес, за превышение — отказ. Движение средств — 30, исполнения и позиции — 5.
 * Держимся ниже: первая загрузка с десятками пар подождёт несколько секунд, а не упадёт на середине (и так каждый раз).
 */
const WEIGHT_PER_MINUTE = 1800
const weightOf = (path: string) => (path === '/fapi/v1/income' ? 30 : 5)

export async function fetchBinanceTrades(raw: CexCall, from: number, to: number, fetchFn?: typeof fetch): Promise<{ trades: ImportedTrade[]; cursor: number | null }> {
  const call = weighted(raw, WEIGHT_PER_MINUTE, weightOf)
  // позиции — первым делом: они должны быть на то же время, что и конец периода
  const positions = await openPositions(call)
  const income = await fetchBinanceIncome(call, from, to)
  // пары с комиссиями (любое исполнение), PnL или фандингом и открытые позиции — в них есть сделки, в том числе ещё не закрытые.
  // Вход с нулевой комиссией (мейкер на парах USDC) в движении средств не виден — его выдают открытые позиции (21.12.2026)
  const active = new Map<string, number[]>()
  for (const r of income) {
    if (!r.symbol || !['COMMISSION', 'REALIZED_PNL', 'FUNDING_FEE'].includes(r.incomeType)) continue
    const times = active.get(r.symbol) ?? []
    if (r.incomeType !== 'FUNDING_FEE') times.push(r.time)
    active.set(r.symbol, times)
  }
  for (const key of positions?.keys() ?? []) {
    const symbol = key.split('|')[0]
    if (!active.has(symbol)) active.set(symbol, [])
  }
  const all = windows(from, to, TRADES_WINDOW)
  const fills: BinanceFill[] = []
  const load = (symbols: string[], spans: (symbol: string) => [number, number][]) =>
    inBatches(symbols, 3, async (symbol) => {
      fills.push(...(await fetchBinanceFills(call, symbol, spans(symbol))))
    })
  // исполнения — только за недели, где по паре что-то было: иначе 13 запросов на каждую пару. Пропуск увидим: позиция не сойдётся
  const busy = ([s, e]: [number, number], symbol: string) => active.get(symbol)!.some((t) => t >= s && t <= e)
  const seen = (w: [number, number], symbol: string) => !positions || busy(w, symbol)
  await load([...active.keys()].sort(), (symbol) => all.filter((w) => seen(w, symbol)))

  // период начался не с нуля: дочитываем остальные недели; исполнение уже после `to` — позиция могла измениться, пока грузили:
  // такую пару не трогаем до следующего раза
  const late = new Set<string>()
  const doubtful = positions ? new Set([...binanceFillsToTrades(fills, [], positions).unsure, ...[...positions.keys()].map((k) => k.split('|')[0]).filter((s) => !active.get(s)!.length)]) : new Set<string>()
  if (doubtful.size) {
    await load([...doubtful], (symbol) => all.filter((w) => !seen(w, symbol)))
    await inBatches([...doubtful], 3, async (symbol) => {
      const rows = await binanceGet<BinanceFill[]>(call, '/fapi/v1/userTrades', { symbol, startTime: to + 1, limit: 1000 })
      if (Array.isArray(rows) && rows.length) late.add(symbol)
    })
  }
  const known = () => fills.filter((f) => !late.has(f.symbol))

  // закрылась позиция, начала которой мы не видели, — читаем эту пару назад неделя за неделей, пока не найдём его (или пока биржа хранит)
  const floor = to - binanceModule.historyDays * DAY
  const cut = () => [...binanceFillsToTrades(known(), [], positions).tails].filter(([, at]) => at >= from).map(([symbol]) => symbol)
  let start = from
  for (let pairs = cut(); pairs.length && start > floor; pairs = cut()) {
    const s = positions ? Math.max(floor, start - TRADES_WINDOW) : floor
    const spans = windows(s, start - 1, TRADES_WINDOW)
    await load(pairs, () => spans)
    start = s
  }
  const older = start < from ? await fetchBinanceIncome(call, start, from - 1) : []
  const { trades, openStarts } = binanceFillsToTrades(known(), [...older, ...income], positions, await bnbPrices(fills, fetchFn))

  const lastFill = fills.length ? Math.max(...fills.map((f) => f.time)) + 1 : to
  const cursor = Math.min(lastFill, to, ...openStarts, ...(late.size ? [from] : []))
  // опционы: минимум 30 дней назад (повторы отсекает external_id), открытая позиция держит курсор
  const optFrom = Math.max(0, to - binanceModule.historyDays * DAY, Math.min(from, to - BINANCE_OPTION_LOOKBACK_DAYS * DAY))
  const opt = await fetchBinanceOptions(call, optFrom, to, to)
  // закрытые раньше начала периода уже записаны
  return { trades: [...trades.filter((t) => Date.parse(t.exit_at) >= from), ...opt.trades], cursor: Math.min(cursor, ...opt.openStarts) }
}

export const binanceModule: CexModule = {
  historyDays: 90, // столько хранит движение средств (income)
  overlapMs: 0, // курсор стоит там, где все позиции были закрыты
  check: checkBinanceKey,
  fetch: fetchBinanceTrades,
}
