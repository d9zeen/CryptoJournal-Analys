/**
 * Bybit API v5 → сделки. Источник — /v5/position/closed-pnl (закрытые позиции, как отчёт «Закрытый P&L»):
 * одна запись = одна закрытая позиция с ценами входа / выхода и PnL от биржи (уже за вычетом комиссий и фандинга).
 * Запросы подписывает серверная функция exchange-proxy (секрет в браузер не попадает).
 */
import { grossPnl, round, type MarketType, type Side } from '@/lib/calc/trade'
import { normalizeSymbol } from '@/lib/import/fields'
import type { ImportedTrade } from '@/lib/import/types'
import { uidOf } from './cex'
import { collectOptions, type BybitDelivery, type BybitExecution } from './bybitOptions'

export type BybitClosedPnl = {
  symbol: string
  orderId: string
  side: string // закрывающий ордер: Sell закрыл лонг
  closedSize: string
  cumEntryValue: string
  avgEntryPrice: string
  cumExitValue: string
  avgExitPrice: string
  closedPnl: string
  leverage: string
  createdTime: string
  updatedTime: string
  openFee?: string
  closeFee?: string
}

export type BybitCategory = 'linear' | 'inverse'

/** Ответ Bybit: retCode 0 — успех */
export type BybitResponse<T> = { retCode: number; retMsg: string; result: T }

const num = (s: string | undefined) => (s === undefined || s === '' ? null : Number(s))

/** Одна закрытая позиция Bybit → сделка для дневника (null — если данные неполные) */
export function bybitClosedToTrade(item: BybitClosedPnl, category: BybitCategory): ImportedTrade | null {
  const symbol = normalizeSymbol(item.symbol)
  const entry = num(item.avgEntryPrice)
  const exit = num(item.avgExitPrice)
  const pnlRaw = num(item.closedPnl)
  const time = num(item.updatedTime) ?? num(item.createdTime)
  if (!symbol || !entry || !exit || entry <= 0 || exit <= 0 || pnlRaw === null || !time) return null
  const side: Side = item.side === 'Sell' ? 'long' : 'short'
  const market: MarketType = category
  // linear: стоимость входа в USDT; inverse: размер в контрактах по 1 $, PnL и комиссии — в монете
  const size = market === 'inverse' ? num(item.closedSize) : num(item.cumEntryValue)
  if (!size || size <= 0) return null
  const toUsd = (v: number) => (market === 'inverse' ? v * exit : v)
  const pnl = round(toUsd(pnlRaw), 8)
  const gross = grossPnl({ marketType: market, side, entryPrice: entry, exitPrice: exit, sizeUsd: size }) ?? 0

  // комиссии: если Bybit отдал их отдельно — остаток до PnL это фандинг; иначе вся разница — комиссии
  let fee: number
  let funding: number
  const openFee = num(item.openFee)
  const closeFee = num(item.closeFee)
  if (openFee !== null && closeFee !== null) {
    fee = round(toUsd(Math.abs(openFee) + Math.abs(closeFee)), 8)
    funding = round(pnl - (gross - fee), 8)
  } else {
    const diff = round(gross - pnl, 8)
    fee = diff > 0 ? diff : 0
    funding = diff > 0 ? 0 : -diff
  }
  const at = new Date(time).toISOString()
  const lev = num(item.leverage) ?? 1
  return {
    exchange: 'bybit',
    market_type: market,
    symbol,
    side,
    entry_at: at, // время открытия Bybit в closed-pnl не отдаёт — fillBybitEntryTimes восстанавливает его по исполнениям
    exit_at: at,
    entry_price: entry,
    exit_price: exit,
    size_usd: round(size, 8),
    leverage: Math.min(1000, Math.max(1, lev)),
    fee,
    funding,
    pnl,
    pnl_manual: false,
    external_id: `o:${item.orderId}`, // как в файле «Закрытый P&L» — повторно не загрузится
  }
}

export const DAY = 86_400_000
const WINDOW = 7 * DAY // Bybit отдаёт closed-pnl окнами не больше 7 дней
/** Первая синхронизация — за 2 года (столько хранит Bybit) */
export const BYBIT_HISTORY_DAYS = 730

export type BybitCall = (path: string, params: Record<string, string | number>) => Promise<BybitResponse<unknown>>

export class BybitError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message)
  }
}

/** Все закрытые позиции с from по to (мс): окна по 7 дней, страницы по 100, linear и inverse */
export async function fetchBybitTrades(call: BybitCall, from: number, to: number, onProgress?: (done: number, total: number) => void): Promise<ImportedTrade[]> {
  const windows: [number, number][] = []
  for (let s = from; s < to; s += WINDOW) windows.push([s, Math.min(s + WINDOW - 1, to)])
  const jobs = (['linear', 'inverse'] as const).flatMap((category) => windows.map((w) => ({ category, w })))
  const out: ImportedTrade[] = []
  let done = 0
  const PARALLEL = 4
  for (let i = 0; i < jobs.length; i += PARALLEL) {
    await Promise.all(
      jobs.slice(i, i + PARALLEL).map(async ({ category, w }) => {
        let cursor = ''
        for (let page = 0; page < 50; page++) {
          const res = await call('/v5/position/closed-pnl', { category, startTime: w[0], endTime: w[1], limit: 100, ...(cursor ? { cursor } : {}) })
          if (res.retCode !== 0) throw new BybitError(res.retCode, res.retMsg)
          const r = res.result as { list?: BybitClosedPnl[]; nextPageCursor?: string }
          for (const item of r.list ?? []) {
            const t = bybitClosedToTrade(item, category)
            if (t) out.push(t)
          }
          cursor = r.nextPageCursor ?? ''
          if (!cursor || !(r.list ?? []).length) break
        }
        onProgress?.(++done, jobs.length)
      }),
    )
  }
  return out
}

/**
 * Время открытия позиции (владелец 20.12.2026: «не везде показывает, сколько в сделке»): closed-pnl его не отдаёт,
 * поэтому восстанавливаем из исполнений /v5/execution/list. У исполнения есть closedSize — сколько позиции оно закрыло,
 * остальное открывает. Лонг и шорт считаем отдельно (подходит и для одностороннего режима, и для хеджа):
 * позиция выросла с нуля — запомнили время, закрывающий ордер получает это время как вход.
 * Ответ: номер закрывающего ордера → время входа (мс). Позиция открылась раньше окна — номера в ответе нет (вход останется = выход):
 * и когда открытия не видно совсем, и когда видно только докупку (закрыли больше, чем набрали на наших глазах).
 * Закрыли пока меньше докупленного — по объёму не отличить, поэтому рядом средняя цена входа по этим исполнениям:
 * не совпала с ценой входа от Bybit — начало позиции раньше (поддельные биржи, 23.12.2026).
 */
type BybitEntry = { start: number; avg: number; harmonic: number }
function bybitEntries(execs: BybitExecution[]): Map<string, BybitEntry> {
  const out = new Map<string, BybitEntry>()
  const bySymbol = new Map<string, BybitExecution[]>()
  for (const e of execs) {
    // фандинг, расчёты, экспирации — не сделки
    if (e.execType && !/Trade$/.test(e.execType)) continue
    const list = bySymbol.get(e.symbol) ?? []
    list.push(e)
    bySymbol.set(e.symbol, list)
  }
  for (const list of bySymbol.values()) {
    list.sort((a, b) => Number(a.execTime) - Number(b.execTime) || a.execId.localeCompare(b.execId))
    // orders — ордера, которые закрывали нынешнюю позицию
    // val — Σ объём × цена, inv — Σ объём / цена (у инверсных контрактов средняя — гармоническая)
    const side = () => ({ size: 0, val: 0, inv: 0, start: null as number | null, orders: [] as string[] })
    const pos = { long: side(), short: side() }
    for (const e of list) {
      const qty = num(e.execQty) ?? 0
      const t = Number(e.execTime)
      if (!(qty > 0) || !Number.isFinite(t)) continue
      // ликвидация и ADL только закрывают — даже если биржа не написала closedSize
      const forced = e.execType === 'BustTrade' || e.execType === 'AdlTrade'
      const closed = forced ? qty : Math.min(qty, Math.max(0, num(e.closedSize) ?? 0))
      // Buy закрывает шорт и открывает лонг, Sell — наоборот
      const [closing, opening] = e.side === 'Buy' ? [pos.short, pos.long] : [pos.long, pos.short]
      const eps = Math.max(qty, closing.size) * 1e-9
      if (closed > eps) {
        if (e.orderId && closing.start !== null && !out.has(e.orderId)) {
          out.set(e.orderId, { start: closing.start, avg: closing.val / closing.size, harmonic: closing.size / closing.inv })
          closing.orders.push(e.orderId)
        }
        const left = closing.size > 0 ? Math.max(0, 1 - closed / closing.size) : 0
        closing.val *= left
        closing.inv *= left
        closing.size -= closed
        // закрыли больше, чем набрали: позиция старше окна, найденное время — только докупка
        if (closing.size < -eps) for (const id of closing.orders) out.delete(id)
        if (closing.size <= eps) {
          closing.size = closing.val = closing.inv = 0
          closing.start = null
          closing.orders = []
        }
      }
      const open = qty - closed
      if (open > qty * 1e-9) {
        if (opening.start === null) opening.start = t
        const price = num(e.execPrice) ?? 0
        opening.size += open
        opening.val += open * price
        opening.inv += price > 0 ? open / price : 0
      }
    }
  }
  return out
}
export const bybitEntryTimes = (execs: BybitExecution[]): Map<string, number> => new Map([...bybitEntries(execs)].map(([id, e]) => [id, e.start]))

/** Средняя по исполнениям — та же, что назвал Bybit: значит, видим позицию с самого начала. Цена неизвестна — верим */
const sameEntry = (e: BybitEntry, price: number | undefined) => !price || [e.avg, e.harmonic].some((x) => Math.abs(x - price) <= price * 1e-4)

/**
 * Сделки closed-pnl (linear / inverse): вход = начало позиции по исполнениям с from − 7 дней по to; без ответа биржи — как было.
 * strict — средняя цена не сошлась: не пишем (вход останется = выход), findBybitEntryTimes поищет дальше назад.
 */
export async function fillBybitEntryTimes(call: BybitCall, trades: ImportedTrade[], from: number, to: number, strict = false): Promise<number> {
  const cats = [...new Set(trades.filter((t) => t.external_id.startsWith('o:') && t.entry_at === t.exit_at).map((t) => t.market_type))].filter(
    (c): c is BybitCategory => c === 'linear' || c === 'inverse',
  )
  if (!cats.length) return 0
  const windows: [number, number][] = []
  // Bybit хранит 2 года: при первой загрузке «ещё на неделю раньше» — уже за краем, и отказ оставил бы без входа все сделки
  for (let s = Math.max(from - WINDOW, to - (BYBIT_HISTORY_DAYS - 1) * DAY); s < to; s += WINDOW) windows.push([s, Math.min(s + WINDOW - 1, to)])
  const execs: BybitExecution[] = []
  const jobs = cats.flatMap((category) => windows.map((w) => ({ category, w })))
  const PARALLEL = 4
  for (let i = 0; i < jobs.length; i += PARALLEL) {
    const parts = await Promise.all(
      jobs.slice(i, i + PARALLEL).map(({ category, w }) => pagedList<BybitExecution>(call, '/v5/execution/list', { category, startTime: w[0], endTime: w[1], limit: 100 })),
    )
    for (const p of parts) execs.push(...p)
  }
  // на стыке окон одно исполнение может прийти дважды
  const uniq = [...new Map(execs.map((e) => [e.execId, e])).values()]
  const entries = bybitEntries(uniq)
  let filled = 0
  for (const t of trades) {
    if (!t.external_id.startsWith('o:') || t.entry_at !== t.exit_at) continue
    const e = entries.get(t.external_id.slice(2))
    if (e && e.start < Date.parse(t.exit_at) && (!strict || sameEntry(e, t.entry_price))) {
      t.entry_at = new Date(e.start).toISOString()
      filled++
    }
  }
  return filled
}

/** Долгие позиции: на сколько дней назад от закрытия искать вход (владелец 21.12.2026: «искать до полугода») */
export const ENTRY_SEARCH_DAYS = 180
/** не больше стольких пар за один раз — чтобы синхронизация не затянулась */
export const ENTRY_SEARCH_SYMBOLS = 10

export type EntryQuery = { external_id: string; symbol: string; market_type: string; exit_at: string; entry_price?: number }

/**
 * Вход долгих позиций: по каждой паре листаем исполнения назад от закрытия окнами по 7 дней, пока не найдём открытие
 * (или не дойдём до ENTRY_SEARCH_DAYS). Средняя цена не сошлась — видим только докупку, ищем дальше; так и не сошлась
 * (биржа пересчитывала цену входа) — берём самое раннее, что нашли. Ответ: external_id → время входа (мс); не нашли — в ответе нет.
 */
export async function findBybitEntryTimes(call: BybitCall, items: EntryQuery[], now: number): Promise<Map<string, number>> {
  const found = new Map<string, number>()
  const groups = new Map<string, EntryQuery[]>()
  for (const it of items) {
    if (!it.external_id.startsWith('o:') || (it.market_type !== 'linear' && it.market_type !== 'inverse')) continue
    const key = `${it.market_type} ${it.symbol}`
    groups.set(key, [...(groups.get(key) ?? []), it])
  }
  const last = (g: EntryQuery[]) => Math.max(...g.map((x) => Date.parse(x.exit_at)))
  const PARALLEL = 4
  for (const group of [...groups.values()].sort((a, b) => last(b) - last(a)).slice(0, ENTRY_SEARCH_SYMBOLS)) {
    const { symbol, market_type: category } = group[0]
    // Bybit хранит 2 года — раньше не спрашиваем
    const floor = Math.max(now - (BYBIT_HISTORY_DAYS - 1) * DAY, Math.min(...group.map((x) => Date.parse(x.exit_at))) - ENTRY_SEARCH_DAYS * DAY)
    const execs = new Map<string, BybitExecution>()
    const maybe = new Map<string, number>()
    let end = Math.min(now, last(group) + 60_000)
    try {
      while (end > floor && group.some((x) => !found.has(x.external_id))) {
        const windows: [number, number][] = []
        for (; end > floor && windows.length < PARALLEL; end -= WINDOW) windows.push([Math.max(floor, end - WINDOW + 1), end])
        const parts = await Promise.all(
          windows.map(([s, e]) => pagedList<BybitExecution>(call, '/v5/execution/list', { category, symbol, startTime: s, endTime: e, limit: 100 })),
        )
        for (const e of parts.flat()) execs.set(e.execId, e)
        const entries = bybitEntries([...execs.values()])
        for (const x of group) {
          const e = entries.get(x.external_id.slice(2))
          maybe.delete(x.external_id)
          if (e && e.start < Date.parse(x.exit_at)) (sameEntry(e, x.entry_price) ? found : maybe).set(x.external_id, e.start)
        }
      }
      for (const [id, start] of maybe) if (!found.has(id)) found.set(id, start)
    } catch {
      /* биржа не ответила по этой паре — остальные всё равно ищем, эту в следующий раз */
    }
  }
  return found
}

/** Опционы: сколько дней назад смотреть исполнения при каждой синхронизации (позиции дольше держит курсор) */
export const OPTION_LOOKBACK_DAYS = 30

/** Записи страницами по курсору (окно from…to), не больше 50 страниц */
async function pagedList<T>(call: BybitCall, path: string, params: Record<string, string | number>): Promise<T[]> {
  const out: T[] = []
  let cursor = ''
  for (let page = 0; page < 50; page++) {
    const res = await call(path, { ...params, ...(cursor ? { cursor } : {}) })
    if (res.retCode !== 0) throw new BybitError(res.retCode, res.retMsg)
    const r = res.result as { list?: T[]; nextPageCursor?: string }
    out.push(...(r.list ?? []))
    cursor = r.nextPageCursor ?? ''
    if (!cursor || !(r.list ?? []).length) break
  }
  return out
}

/** Опционы с from по to: исполнения окнами по 7 дней, экспирации — по 30, открытые позиции — чтобы знать, с чего начинается список */
export async function fetchBybitOptions(call: BybitCall, from: number, to: number, now = to): Promise<{ trades: ImportedTrade[]; openStarts: number[] }> {
  return collectOptions(
    {
      exchange: 'bybit',
      floor: to - (BYBIT_HISTORY_DAYS - 1) * DAY,
      positions: async () => {
        const list = await pagedList<{ symbol: string; side: string; size: string }>(call, '/v5/position/list', { category: 'option', limit: 200 })
        return new Map(list.filter((p) => num(p.size)).map((p) => [p.symbol.toUpperCase(), num(p.size)! * (p.side === 'Sell' ? -1 : 1)]))
      },
      fills: async (s, e, symbol) => {
        const spans: [number, number][] = []
        for (let x = s; x < e; x += WINDOW) spans.push([x, Math.min(x + WINDOW - 1, e)])
        const out: BybitExecution[] = []
        for (let i = 0; i < spans.length; i += 4) {
          const parts = await Promise.all(
            spans.slice(i, i + 4).map(([startTime, endTime]) => pagedList<BybitExecution>(call, '/v5/execution/list', { category: 'option', ...(symbol ? { symbol } : {}), startTime, endTime, limit: 100 })),
          )
          out.push(...parts.flat())
        }
        return out
      },
      deliveries: async (s, e) => {
        const out: BybitDelivery[] = []
        for (let x = s; x < e; x += 30 * DAY) out.push(...(await pagedList<BybitDelivery>(call, '/v5/asset/delivery-record', { category: 'option', startTime: x, endTime: Math.min(x + 30 * DAY - 1, e), limit: 50 })))
        return out
      },
    },
    from,
    to,
    now,
  )
}

/** Проверка ключа: только чтение. Возвращает дату окончания ключа (Bybit: без привязки к IP — 90 дней) */
export async function checkBybitKey(call: BybitCall): Promise<{ readOnly: boolean; expiresAt: string | null; uid: string | null }> {
  const res = await call('/v5/user/query-api', {})
  if (res.retCode !== 0) throw new BybitError(res.retCode, res.retMsg)
  const r = res.result as { readOnly?: number; expiredAt?: string; userID?: number | string }
  return { readOnly: r.readOnly === 1, expiresAt: r.expiredAt || null, uid: uidOf(r.userID) }
}
