/**
 * Binance USDⓈ-M фьючерсы → сделки. Готовой истории закрытых позиций у Binance нет — собираем позиции из исполнений:
 *  1. движение средств /fapi/v1/income (90 дней): пары, где были комиссии / PnL, и фандинг по парам;
 *  2. исполнения /fapi/v1/userTrades по каждой паре — окнами по 7 дней (так требует Binance);
 *  3. исполнения → позиции: от нуля до нуля (в режиме хеджирования LONG и SHORT — отдельно, переворот в одном исполнении делится).
 * PnL = сумма realizedPnl биржи − комиссии + фандинг за время позиции. Комиссия в BNB в доллары не переводится (0).
 * Курсор — как у Hyperliquid: если позиция ещё открыта, в следующий раз грузим с её первого исполнения.
 */
import { round, type Side } from '@/lib/calc/trade'
import type { ImportedTrade } from '@/lib/import/types'
import { USD_COINS } from '@/lib/import/fields'
import { DAY, ExchangeError, inBatches, num, uidOf, windows, type CexCall, type CexModule, type KeyInfo } from './cex'
import { bybitOptionsToTrades, type BybitDelivery, type BybitExecution } from './bybitOptions'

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
export type BinanceExercise = { symbol: string; markPrice: string; exercisePrice?: string; quantity?: string; amount?: string; fee?: string; createDate: number }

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

/** Комиссия в долларах: USDT / USDC — как есть, BNB и прочее — 0 (курса нет) */
const feeUsd = (f: BinanceFill) => (USD_COINS.has(f.commissionAsset?.toUpperCase()) ? Math.abs(num(f.commission) ?? 0) : 0)

/**
 * Исполнения → закрытые позиции и время начала ещё открытых.
 * Исполнения, которые закрывают позицию, открытую до начала периода (realizedPnl ≠ 0 «с нуля»), пропускаем.
 */
export function binanceFillsToTrades(fills: BinanceFill[], funding: BinanceIncome[] = []): { trades: ImportedTrade[]; openStarts: number[]; tails: string[] } {
  const groups = new Map<string, BinanceFill[]>()
  for (const f of fills) {
    const key = `${f.symbol}|${f.positionSide ?? 'BOTH'}`
    groups.set(key, [...(groups.get(key) ?? []), f])
  }
  const trades: ImportedTrade[] = []
  const openStarts: number[] = []
  const tails = new Set<string>() // пары, где закрывалась позиция, открытая до начала периода

  const finish = (o: Open) => {
    if (o.openQty <= EPS || o.closeQty <= EPS) return
    const entry = o.openVal / o.openQty
    const exit = o.closeVal / o.closeQty
    const fund = funding
      .filter((x) => x.symbol === o.symbol && x.incomeType === 'FUNDING_FEE' && x.time >= o.start && x.time <= o.end)
      .reduce((s, x) => s + (num(x.income) ?? 0), 0)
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
      fee: round(o.fee, 8),
      funding: round(fund, 8),
      pnl: round(o.realized - o.fee + fund, 8),
      pnl_manual: false,
      external_id: `bn:${o.key}:${o.firstId}`,
    })
  }

  for (const [key, list] of groups) {
    list.sort((a, b) => a.time - b.time || a.id - b.id)
    let cur: Open | null = null
    let started = false
    const forced = key.endsWith('|LONG') ? 1 : key.endsWith('|SHORT') ? -1 : 0
    for (const f of list) {
      const qty = num(f.qty) ?? 0
      const price = num(f.price) ?? 0
      if (qty <= 0 || price <= 0) continue
      const sign = f.side === 'BUY' ? 1 : -1
      const fee = feeUsd(f)
      const pnl = num(f.realizedPnl) ?? 0
      if (!cur) {
        // «с нуля» закрывающее исполнение — хвост позиции, открытой до начала периода
        if (!started && pnl !== 0) {
          tails.add(f.symbol)
          continue
        }
        // режим хеджирования: LONG открывается покупкой, SHORT — продажей
        if (forced && sign !== forced) continue
        started = true
        cur = { key, symbol: f.symbol, side: sign > 0 ? 'long' : 'short', firstId: f.id, start: f.time, end: f.time, openQty: 0, openVal: 0, closeQty: 0, closeVal: 0, fee: 0, realized: 0, pos: 0, from: f.time }
      }
      cur.end = f.time
      const dirSign: number = cur.side === 'long' ? 1 : -1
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
        cur = null
        if (rest > EPS * qty && key.endsWith('|BOTH')) {
          cur = { key, symbol: f.symbol, side: sign > 0 ? 'long' : 'short', firstId: f.id, start: f.time, end: f.time, openQty: rest, openVal: rest * price, closeQty: 0, closeVal: 0, fee: fee * (1 - share), realized: 0, pos: sign * rest, from }
        }
      }
    }
    if (cur) openStarts.push(cur.from)
  }
  return { trades, openStarts, tails: [...tails] }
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

/** Исполнения пары с from по to: окна по 7 дней; полная страница — дальше по fromId */
export async function fetchBinanceFills(call: CexCall, symbol: string, from: number, to: number): Promise<BinanceFill[]> {
  const out = new Map<number, BinanceFill>()
  for (const [s, e] of windows(from, to, TRADES_WINDOW)) {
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
export function binanceOptionsToTrades(fills: BinanceOptionFill[], exercises: BinanceExercise[], now = Date.now()) {
  const execs: BybitExecution[] = fills.map((f) => {
    const qty = Math.abs(num(f.quantity) ?? 0)
    return {
      symbol: f.symbol,
      side: f.side === 'BUY' ? 'Buy' : f.side === 'SELL' ? 'Sell' : '',
      execPrice: f.price,
      execQty: String(qty),
      execFee: f.fee ?? '0',
      execType: 'Trade',
      execTime: String(f.time),
      // id у Binance больше 2^53 — в JSON теряет точность; tradeId уникален внутри опциона
      execId: String(f.tradeId),
      // закрывающее исполнение (есть реализованный PnL) «с нуля» — хвост позиции, открытой до начала периода
      closedSize: (num(f.realizedProfit) ?? 0) !== 0 ? String(qty) : undefined,
    }
  })
  const deliveries: BybitDelivery[] = exercises.map((x) => ({ symbol: x.symbol, deliveryTime: x.createDate, deliveryPrice: x.markPrice, fee: x.fee }))
  return bybitOptionsToTrades(execs, deliveries, now, 'binance')
}

/** Сколько дней назад смотрим опционы при каждой синхронизации: открытая позиция могла начаться до курсора */
export const BINANCE_OPTION_LOOKBACK_DAYS = 30

/**
 * Опционы с from по to: исполнения окнами по 7 дней (по 1000; полная страница — дальше с её последнего времени), экспирации — за то же время.
 * Нет опционного счёта / права — пусто: опционы не должны ронять фьючерсы.
 */
export async function fetchBinanceOptions(call: CexCall, from: number, to: number, now = to): Promise<{ trades: ImportedTrade[]; openStarts: number[] }> {
  try {
    const fills = new Map<string, BinanceOptionFill>()
    await inBatches(windows(from, to, TRADES_WINDOW), 3, async ([s, e]) => {
      let start = s
      for (let page = 0; page < 20; page++) {
        const rows = await binanceGet<BinanceOptionFill[]>(call, '/eapi/v1/userTrades', { startTime: start, endTime: e, limit: 1000 })
        const list = Array.isArray(rows) ? rows : []
        for (const f of list) fills.set(`${f.symbol}:${f.tradeId}`, f)
        if (list.length < 1000) break
        const last = Math.max(...list.map((f) => f.time))
        if (last <= start) break
        start = last
      }
    })
    if (!fills.size) return { trades: [], openStarts: [] }
    const exercises: BinanceExercise[] = []
    try {
      for (const [s, e] of windows(from, to, TRADES_WINDOW)) {
        const rows = await binanceGet<BinanceExercise[]>(call, '/eapi/v1/exerciseRecord', { startTime: s, endTime: e, limit: 1000 })
        if (Array.isArray(rows)) exercises.push(...rows)
      }
    } catch {
      /* без экспираций: доживший до даты опцион подождёт следующего раза */
    }
    return binanceOptionsToTrades([...fills.values()], exercises, now)
  } catch {
    return { trades: [], openStarts: [] }
  }
}

/**
 * Пары, где позиция открыта прямо сейчас. Вход с нулевой комиссией (мейкер на парах USDC) в движении средств не виден:
 * курсор уходил вперёд, а закрытие потом выглядело хвостом старой позиции — сделка пропадала (проверка 21.12.2026).
 * Биржа не ответила — не беда: хвост всё равно дочитаем назад.
 */
async function openSymbols(call: CexCall): Promise<string[]> {
  try {
    const rows = await binanceGet<{ symbol?: string; positionAmt?: string }[]>(call, '/fapi/v3/positionRisk', {})
    return (Array.isArray(rows) ? rows : []).filter((r) => r.symbol && num(r.positionAmt)).map((r) => r.symbol as string)
  } catch {
    return []
  }
}

export async function fetchBinanceTrades(call: CexCall, from: number, to: number): Promise<{ trades: ImportedTrade[]; cursor: number | null }> {
  const income = await fetchBinanceIncome(call, from, to)
  // пары с комиссиями (любое исполнение), PnL или фандингом и открытые позиции — в них есть сделки, в том числе ещё не закрытые
  const known = income.filter((r) => r.symbol && ['COMMISSION', 'REALIZED_PNL', 'FUNDING_FEE'].includes(r.incomeType)).map((r) => r.symbol as string)
  const symbols = [...new Set([...known, ...(await openSymbols(call))])].sort()
  const fills: BinanceFill[] = []
  await inBatches(symbols, 3, async (symbol) => {
    fills.push(...(await fetchBinanceFills(call, symbol, from, to)))
  })
  let { trades, openStarts, tails } = binanceFillsToTrades(fills, income)
  // закрылась позиция, начала которой мы не видели, — дочитываем эти пары назад, сколько хранит биржа
  const floor = to - binanceModule.historyDays * DAY
  if (tails.length && from > floor) {
    const older = await fetchBinanceIncome(call, floor, from - 1)
    await inBatches(tails, 3, async (symbol) => {
      fills.push(...(await fetchBinanceFills(call, symbol, floor, from - 1)))
    })
    const full = binanceFillsToTrades(fills, [...older, ...income])
    // закрытые раньше начала периода уже записаны
    trades = full.trades.filter((t) => Date.parse(t.exit_at!) >= from)
    openStarts = full.openStarts
  }
  const lastFill = fills.length ? Math.max(...fills.map((f) => f.time)) + 1 : to
  const cursor = openStarts.length ? Math.min(...openStarts) : Math.min(lastFill, to)
  // опционы: минимум 30 дней назад (повторы отсекает external_id), открытая позиция держит курсор
  const optFrom = Math.max(0, to - binanceModule.historyDays * DAY, Math.min(from, to - BINANCE_OPTION_LOOKBACK_DAYS * DAY))
  const opt = await fetchBinanceOptions(call, optFrom, to, to)
  return { trades: [...trades, ...opt.trades], cursor: Math.min(cursor, ...opt.openStarts) }
}

export const binanceModule: CexModule = {
  historyDays: 90, // столько хранит движение средств (income)
  overlapMs: 0, // курсор стоит там, где все позиции были закрыты
  check: checkBinanceKey,
  fetch: fetchBinanceTrades,
}
