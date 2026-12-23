/**
 * Опционы Bybit → сделки (владелец 09.12.2026: «купил опцион — его нет в статистике»).
 * Готовой истории закрытых позиций по опционам у Bybit нет (closed-pnl — только linear / inverse), поэтому, как у Binance,
 * собираем позиции из исполнений:
 *  1. исполнения /v5/execution/list?category=option — окнами по 7 дней;
 *  2. экспирации /v5/asset/delivery-record?category=option — опцион, доживший до даты, закрывается по стоимости на экспирации:
 *     колл — max(0, цена монеты − страйк), пут — max(0, страйк − цена монеты); «вне денег» — 0;
 *  3. исполнения → позиции от нуля до нуля по каждому опциону (купил — long, продал первым — short).
 * Цена в сделке — премия за 1 монету (в USDC / USDT), size_usd — премия входа (цена × количество), плечо 1.
 * PnL = ±(премия выхода − премия входа) × количество − комиссии.
 * Ещё открытая позиция держит курсор синхронизации на своём первом исполнении (как Binance / Hyperliquid).
 * С чего начинается список исполнений (позиция ноль или уже открыта раньше), говорит сама биржа: нынешняя позиция минус всё,
 * что было в списке. Раньше это угадывали, и доливка к давно открытой позиции записывалась новой сделкой (поддельные биржи, 23.12.2026).
 * Тот же разбор — для опционов Binance (binance.ts приводит их исполнения и экспирации к этому виду, exchange = 'binance').
 */
import { round, type Side } from '@/lib/calc/trade'
import type { ImportedTrade } from '@/lib/import/types'
import { OPTION_SYMBOL, optionDate } from '@/lib/coin'

export type BybitExecution = {
  symbol: string
  side: string // Buy / Sell
  execPrice: string
  execQty: string
  execFee?: string
  execType?: string // Trade, BlockTrade, BustTrade, Delivery, Settle…
  execTime: string
  execId: string
  orderId?: string
  closedSize?: string
  /** Binance: сколько закрыто — не пишет, но видно, что исполнение закрывающее (есть реализованный PnL) */
  closing?: boolean
}

export type BybitDelivery = {
  deliveryTime: string | number
  symbol: string
  side?: string
  position?: string
  deliveryPrice: string // цена монеты на экспирации
  strike?: string
  fee?: string
  deliveryRpl?: string
  /** Binance: сколько рассчитали, со знаком (шорт — минус) — тогда начало списка известно точно */
  held?: number
}

const num = (s: string | number | undefined | null) => {
  if (s === undefined || s === null || s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** Опцион по тикеру: страйк, колл / пут, время экспирации (Bybit и Binance — 08:00 UTC). null — не опцион */
export function parseOption(symbol: string): { coin: string; strike: number; type: 'C' | 'P'; expiry: number | null } | null {
  const m = OPTION_SYMBOL.exec(symbol.trim().toUpperCase())
  if (!m) return null
  const strike = Number(m[3])
  if (!Number.isFinite(strike) || strike <= 0) return null
  const d = optionDate(m[2])
  const expiry = d ? Date.UTC(d.y, d.m, d.d, 8) : null
  return { coin: m[1], strike, type: m[4] as 'C' | 'P', expiry }
}

/** Стоимость опциона на экспирации за 1 монету */
export function intrinsic(symbol: string, underlying: number): number | null {
  const o = parseOption(symbol)
  if (!o || !(underlying > 0)) return null
  return Math.max(0, o.type === 'C' ? underlying - o.strike : o.strike - underlying)
}

/**
 * Цена исполнения типа Delivery / Settle: Bybit может отдать в ней цену монеты, а может — премию.
 * Цена близко к страйку (от 30 % страйка) — это цена монеты, считаем стоимость; иначе — уже премия.
 */
function deliveryPremium(symbol: string, price: number): number | null {
  const o = parseOption(symbol)
  if (!o) return null
  return price >= o.strike * 0.3 ? intrinsic(symbol, price) : Math.max(0, price)
}

const EPS = 1e-9
const DELIVERY_TYPES = new Set(['DELIVERY', 'SETTLE'])
/** через столько после экспирации запись о расчёте уже точно есть */
const SETTLED = 3 * 86_400_000

type Pos = {
  symbol: string
  side: Side
  firstId: string
  start: number
  end: number
  openQty: number
  openVal: number
  closeQty: number
  closeVal: number
  fee: number
  pos: number // количество со знаком
}

/** Открытые опционы прямо сейчас: тикер → количество со знаком (шорт — минус) */
export type OptionPositions = Map<string, number>

/**
 * Исполнения и экспирации → закрытые позиции и время начала ещё открытых.
 * positions — что открыто сейчас: по ним позиция на начало списка известна точно. Нет ответа или опцион уже истёк — считаем, что с нуля,
 * пока биржа не покажет обратное (закрыто больше, чем набрали на наших глазах): тогда всё, что собрали по этому опциону, выбрасываем.
 * tails — опционы, где закрылась позиция, начала которой в списке нет: тикер → время закрытия (collectOptions дочитает историю назад).
 * now — чтобы опцион, истёкший давно, но без записи об экспирации, не держал курсор вечно.
 */
export function bybitOptionsToTrades(
  execs: BybitExecution[],
  deliveries: BybitDelivery[] | null = [],
  now = Date.now(),
  exchange: 'bybit' | 'binance' = 'bybit',
  positions: OptionPositions | null = null,
): { trades: ImportedTrade[]; openStarts: number[]; tails: Map<string, number>; cut: Set<string> } {
  const delivered = new Map<string, BybitDelivery>()
  for (const d of deliveries ?? []) if (d?.symbol && parseOption(d.symbol)) delivered.set(d.symbol.toUpperCase(), d)
  const bySymbol = new Map<string, BybitExecution[]>([...delivered.keys()].map((k) => [k, []]))
  for (const e of execs) {
    if (!parseOption(e.symbol)) continue
    const k = e.symbol.toUpperCase()
    const list = bySymbol.get(k)
    if (list) list.push(e)
    else bySymbol.set(k, [e])
  }

  const trades: ImportedTrade[] = []
  const openStarts: number[] = []
  const tails = new Map<string, number>()
  const cut = new Set<string>()

  for (const [symbol, all] of bySymbol) {
    all.sort((a, b) => (num(a.execTime) ?? 0) - (num(b.execTime) ?? 0) || a.execId.localeCompare(b.execId))
    type Close = { price: number; time: number; fee: number }
    let byExec = null as Close | null
    const list: { e: BybitExecution; sign: 1 | -1; qty: number; price: number; time: number; fee: number }[] = []
    for (const e of all) {
      const qty = num(e.execQty) ?? 0
      const price = num(e.execPrice)
      const time = num(e.execTime) ?? 0
      if (qty <= 0 || price === null || price < 0 || !time) continue
      const fee = Math.abs(num(e.execFee) ?? 0)
      if (DELIVERY_TYPES.has((e.execType ?? '').toUpperCase())) {
        // экспирация пришла исполнением — закроем позицию ниже, если нет записи об экспирации
        const prem = deliveryPremium(symbol, price)
        const prevFee: number = byExec ? byExec.fee : 0
        if (prem !== null) byExec = { price: prem, time, fee: prevFee + fee }
        continue
      }
      if (e.side === 'Buy' || e.side === 'Sell') list.push({ e, sign: e.side === 'Buy' ? 1 : -1, qty, price, time, fee })
    }

    const found: ImportedTrade[] = []
    const finish = (p: Pos) => {
      if (p.openQty <= EPS || p.closeQty <= EPS) return
      const entry = p.openVal / p.openQty
      const exit = p.closeVal / p.closeQty
      if (!(entry > 0) || exit < 0) return
      const dir = p.side === 'long' ? 1 : -1
      const gross = dir * (exit - entry) * p.closeQty
      found.push({
        exchange,
        market_type: 'option',
        symbol: p.symbol,
        side: p.side,
        entry_at: new Date(p.start).toISOString(),
        exit_at: new Date(p.end).toISOString(),
        entry_price: round(entry, 10),
        exit_price: round(exit, 10),
        size_usd: round(p.openVal, 8),
        leverage: 1,
        fee: round(p.fee, 8),
        funding: 0,
        pnl: round(gross - p.fee, 8),
        pnl_manual: false,
        external_id: `opt:${p.symbol}:${p.firstId}`,
      })
    }

    const d = delivered.get(symbol)
    const expiry = parseOption(symbol)?.expiry
    const total = list.reduce((s, x) => s + x.sign * x.qty, 0)
    const flat = (x: number, scale: number) => Math.abs(x) <= EPS * Math.max(1, scale)
    const over = expiry && expiry <= now
    // истёк на днях, а записи о расчёте ещё нет: позицию не знаем — весь опцион ждёт следующей синхронизации
    if (over && positions && deliveries && !d && !byExec && !flat(total, 1) && expiry + SETTLED > now) {
      openStarts.push(list[0].time)
      continue
    }
    // сколько осталось после последнего исполнения: рассчитано на экспирации, открыто сейчас или ничего (истёк, а рассчитывать было нечего)
    const held = d ? d.held : byExec || !positions || (over && !deliveries) ? undefined : over ? 0 : (positions.get(symbol) ?? 0)
    const exact = held !== undefined
    // позиция до первого исполнения из списка
    let before = exact ? held - total : 0
    if (flat(before, 1)) before = 0
    if (before) cut.add(symbol)

    let cur = null as Pos | null
    const open = (x: (typeof list)[number], qty: number): Pos => ({
      symbol, side: x.sign > 0 ? 'long' : 'short', firstId: x.e.execId, start: x.time, end: x.time,
      openQty: qty, openVal: qty * x.price, closeQty: 0, closeVal: 0, fee: (x.fee * qty) / x.qty, pos: x.sign * qty,
    })
    for (const x of list) {
      const { sign, qty, price, time, fee } = x
      if (before) {
        // хвост позиции, открытой раньше: ждём, пока закроется; остаток переворота — уже новая позиция
        const closing = before * sign < 0 ? Math.min(qty, Math.abs(before)) : 0
        before += sign * (closing || qty)
        if (!flat(before, qty)) continue
        before = 0
        tails.set(symbol, time)
        if (qty - closing > EPS * qty) cur = open(x, qty - closing)
        continue
      }
      const closing: number = cur && cur.pos * sign < 0 ? Math.min(qty, Math.abs(cur.pos)) : 0
      const closed = num(x.e.closedSize)
      if (!exact && ((closed !== null && closed > closing + EPS * Math.max(1, qty)) || (x.e.closing && !closing))) {
        // биржа закрыла больше, чем мы видели: позиция старше списка — всё собранное по этому опциону неверно
        found.length = 0
        tails.set(symbol, time)
        const rest: number = closed !== null ? qty - closed : 0
        cur = rest > EPS * qty ? open(x, rest) : null
        continue
      }
      if (!cur) {
        cur = open(x, qty)
        continue
      }
      cur.end = time
      if (!closing) {
        cur.openQty += qty
        cur.openVal += qty * price
        cur.fee += fee
        cur.pos += sign * qty
        continue
      }
      // уменьшение позиции; остаток сверх позиции — переворот
      cur.closeQty += closing
      cur.closeVal += closing * price
      cur.fee += (fee * closing) / qty
      cur.pos += sign * closing
      if (flat(cur.pos, cur.openQty)) {
        finish(cur)
        cur = qty - closing > EPS * qty ? open(x, qty - closing) : null
      }
    }

    // дожила до экспирации: запись об экспирации, иначе исполнение Delivery
    const dPrice = d ? intrinsic(symbol, num(d.deliveryPrice) ?? 0) : null
    const dTime = d ? num(d.deliveryTime) : null
    const close = d && dPrice !== null && dTime ? { price: dPrice, time: Math.max(dTime, cur?.end ?? 0), fee: Math.abs(num(d.fee) ?? 0) } : byExec
    // истёк не тот размер, что мы насчитали, — начало позиции раньше списка
    const size = d ? num(d.position) : null
    if (close && size && !flat(Math.abs(cur?.pos ?? 0) - size, size)) {
      found.length = 0
      tails.set(symbol, close.time)
      continue
    }
    trades.push(...found)
    if (!cur) continue
    if (close) {
      const q = Math.abs(cur.pos)
      cur.closeQty += q
      cur.closeVal += q * close.price
      cur.fee += close.fee
      cur.end = Math.max(close.time, cur.end)
      cur.pos = 0
      found.length = 0
      finish(cur)
      trades.push(...found)
      continue
    }
    // ещё открыта — держит курсор; истекла больше 3 дней назад, а экспирации не видно — не держит (иначе застрянет навсегда)
    if (!expiry || expiry + SETTLED > now) openStarts.push(cur.start)
  }
  return { trades, openStarts, tails, cut }
}

/** Откуда биржа отдаёт опционы: чтение — у каждой своё, сборка сделок — одна */
export type OptionSource = {
  exchange: 'bybit' | 'binance'
  positions: () => Promise<OptionPositions | null>
  fills: (from: number, to: number, symbol?: string) => Promise<BybitExecution[]>
  deliveries: (from: number, to: number) => Promise<BybitDelivery[]>
  /** раньше этого историю не искать */
  floor: number
}

const STEP = 28 * 86_400_000

/**
 * Опционы, закрытые с from по to. Закрылся опцион, начала которого в этом окне нет, — читаем его историю назад, пока не найдём.
 * Сделки, закрытые раньше from, уже записаны прошлыми синхронизациями.
 */
export async function collectOptions(src: OptionSource, from: number, to: number, now = to): Promise<{ trades: ImportedTrade[]; openStarts: number[] }> {
  const positions = await src.positions().catch(() => null)
  const execs = new Map<string, BybitExecution>()
  const add = (list: BybitExecution[]) => list.forEach((e) => execs.set(`${e.symbol}|${e.execId}`, e))
  add(await src.fills(from, to))
  // экспирации не ответили — закрытое сделкой всё равно загрузится, доживший до даты подождёт следующего раза
  const deliveries = await src.deliveries(from, to).catch(() => null)
  if (!execs.size && !deliveries?.length) return { trades: [], openStarts: [] }

  const late = new Set<string>()
  let seen: Set<string> | null = null
  let start = from
  const parse = () => bybitOptionsToTrades([...execs.values()].filter((e) => !late.has(e.symbol.toUpperCase())), deliveries && deliveries.filter((d) => !late.has(d.symbol.toUpperCase())), now, src.exchange, positions)
  let res = parse()
  if (res.cut.size) {
    // исполнение уже после to — позиция могла измениться, пока грузили: такой опцион не трогаем до следующего раза
    seen = new Set((await src.fills(to + 1, to + 3_600_000)).map((e) => e.symbol.toUpperCase()))
    for (const s of res.cut) if (seen.has(s)) late.add(s)
    if (late.size) res = parse()
  }
  const old = () => [...res.tails].filter(([, at]) => at >= from).map(([symbol]) => symbol)
  for (let pairs = old(); pairs.length && start > src.floor; pairs = old()) {
    const s = Math.max(src.floor, start - STEP)
    for (const symbol of pairs) add(await src.fills(s, start - 1, symbol))
    start = s
    res = parse()
  }
  // не сошёлся размер на экспирации, а раньше ничего нет: лучше записать по тому, что видно, чем потерять
  const lost = new Set(old())
  const guess = (deliveries ?? []).filter((d) => d.held === undefined && d.position && lost.has(d.symbol.toUpperCase()))
  if (guess.length) {
    for (const d of guess) d.position = undefined
    res = parse()
  }
  return { trades: res.trades.filter((t) => Date.parse(t.exit_at!) >= from), openStarts: [...res.openStarts, ...(late.size ? [from] : [])] }
}
