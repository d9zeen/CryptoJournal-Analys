/** Lighter Core. Вызовы идут через exchange-proxy или sync-worker. Оба используют одну очередь. */
import { round } from '../calc/trade'
import type { ImportedTrade } from '../import/types'
import { ExchangeError, type CexCall } from './cex'

type Row = Record<string, unknown>
type Params = Record<string, string | number>
/** Строка или ответ биржи не сходятся сами с собой */
class BadData extends ExchangeError {
  constructor() { super('EXCHANGE', 'LIGHTER_DATA') }
}
function fail(): never { throw new BadData() }
const number = (v: unknown) =>
  (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) ? Number(v) : fail()
const text = (v: unknown) => typeof v === 'string' && v.length ? v : fail()
const timeMs = (v: unknown) => {
  const n = number(v)
  return n > 0 ? (n < 1e12 ? n * 1000 : n) : fail()
}
const iso = (ms: number) => new Date(ms).toISOString()

export function lighterSymbol(raw: string) {
  const base = raw.trim().toUpperCase().replace(/[-_/]?(?:PERP|USDC)$/, '').replace(/:/g, '-')
  return base ? base + 'USDC' : ''
}

// Не двигаем курсор и ничего не пишем, если страница потерялась или API повторил курсор.
class LargeWindow extends Error {}

async function pages(call: CexCall, path: string, params: Params, from: number, maxPages = Infinity) {
  const rows: Row[] = []
  const seen = new Set<string>()
  let cursor = ''
  for (;;) {
    const res = await call(path, { ...params, ...(cursor ? { cursor } : {}) }) as Row
    if (res?.code === 429) throw new ExchangeError('RATE_LIMIT', 'LIGHTER')
    // Ключ сломан, только если токен был: без него отказ — временный (блокировка адреса сервера), автосинхронизация продолжается.
    if (res?.code === 401 || res?.code === 403) throw new ExchangeError(res.token === true ? 'KEY_INVALID' : 'EXCHANGE_DOWN', 'LIGHTER ' + res.code)
    if (res?.code !== 200) throw new ExchangeError('EXCHANGE', 'LIGHTER')
    const part = res[path === 'positionFunding' ? 'position_fundings' : 'trades']
    if (!Array.isArray(part)) fail()
    // Сырые исполнения и фандинг идут от новых к старым. У агрегатов границы задаёт сам запрос.
    for (const row of part as Row[]) {
      if (path === 'aggregatedTrades' || timeMs(row.timestamp) >= from) rows.push(row)
    }
    if (!res.next_cursor || (path !== 'aggregatedTrades' && part.length && timeMs(part[part.length - 1].timestamp) < from)) break
    cursor = text(res.next_cursor)
    if (seen.has(cursor) || seen.size >= 2000) fail()
    seen.add(cursor)
    if (seen.size >= maxPages) throw new LargeWindow()
  }
  return rows
}

type Fill = {
  id: string; market: number; symbol: string; first: number; at: number
  qty: number; price: number; fee: number; pnl: number | null; before: number
}

function fill(row: Row, account: number, raw: boolean): Fill {
  if (row.market_kind && row.market_kind !== 'perps') fail()
  if (raw ? ![row.ask_account_id, row.bid_account_id].includes(account) : row.account_index !== account) fail()
  const sell = raw ? row.ask_account_id === account : row.is_ask
  if (typeof sell !== 'boolean') fail()
  const role = row.is_maker_ask === sell ? 'maker' : 'taker'
  const first = timeMs(raw ? row.timestamp : row.first_timestamp)
  const at = raw ? first : timeMs(row.last_timestamp)
  const price = number(raw ? row.price : row.average_price)
  const qty = number(row.size)
  const pnl = raw ? row[sell ? 'ask_account_pnl' : 'bid_account_pnl'] : row.pnl
  const before = raw ? row[role + '_position_size_before'] : row.position_size_before
  if (qty <= 0 || price <= 0 || first > at) fail()
  // В trades ставки в миллионных долях, в aggregatedTrades уже суммы в USDC.
  const fee = raw
    ? number(row.usd_amount) * (number(row[role + '_fee'] ?? 0) + number(row['integrator_' + role + '_fee'] ?? 0)) / 1e6
    : number(row.fee ?? 0) + number(row.integrator_fee ?? 0)
  return {
    id: text(raw ? row.trade_id_str : row.first_trade_id), market: number(row.market_id),
    symbol: lighterSymbol(text(row.market_symbol)), first, at, price, qty: sell ? -qty : qty, fee,
    pnl: pnl == null ? null : number(pnl), before: number(before),
  }
}

const compare = (a: Fill, b: Fill) => a.first - b.first || a.id.length - b.id.length || a.id.localeCompare(b.id)
const unique = (list: Fill[]) => [...new Map(list.map((f) => [f.id, f])).values()].sort(compare)
const epsilon = 1e-10

/**
 * Расхождение размера (исполнение потерялось или пришло позже) портит одну позицию, а не весь счёт: её пропускаем,
 * продолжаем с размера, который назвала биржа. broken — начала пропущенных позиций.
 */
function positions(account: number, fills: Fill[], payments: Row[]) {
  const trades: ImportedTrade[] = []
  const broken: number[] = []
  let position = 0, entry = 0, exit = 0, volume = 0, fees = 0, pnl = 0, funding = 0
  let missingPnl = false
  let start: Fill | undefined
  let fi = 0
  const funds = payments.sort((a, b) => timeMs(a.timestamp) - timeMs(b.timestamp))
  for (const f of fills) {
    // Курсор мог попасть в середину позиции или на разворот. Не открываем обратную сделку из хвоста.
    if (start && Math.abs(position - f.before) > Math.max(epsilon, Math.abs(position) * 1e-8)) {
      broken.push(start.first)
      entry = exit = volume = fees = pnl = funding = 0
      start = undefined
      missingPnl = false
    }
    if (!start) position = f.before
    while (fi < funds.length && timeMs(funds[fi].timestamp) <= f.at) {
      const payment = funds[fi++]
      if (start && timeMs(payment.timestamp) >= start.first && payment.position_side === (position > 0 ? 'long' : 'short')) {
        funding += number(payment.change)
      }
    }
    const closing = position * f.qty < 0 ? Math.min(Math.abs(position), Math.abs(f.qty)) : 0
    const opening = Math.abs(f.qty) - closing
    const closeFee = f.fee * closing / Math.abs(f.qty)
    if (closing > 0) {
      exit += closing * f.price
      fees += closeFee
      missingPnl ||= f.pnl === null
      pnl += f.pnl ?? 0
      if (Math.abs(position) - closing < epsilon) {
        if (start) {
          const side = position > 0 ? 'long' : 'short'
          if (missingPnl) pnl = (exit - entry) * Math.sign(position)
          trades.push({
            exchange: 'lighter', symbol: start.symbol, market_type: 'linear', side,
            entry_at: iso(start.first), exit_at: iso(f.at), entry_price: round(entry / volume, 12),
            exit_price: round(exit / volume, 12), size_usd: round(entry, 8), leverage: 1,
            fee: round(Math.max(0, fees), 8), funding: round(funding, 8), pnl: round(pnl - fees + funding, 8),
            pnl_manual: fees < 0, external_id: `lt:${account}:${start.market}:${start.id}:${side}`,
          })
        }
        position = entry = exit = volume = fees = pnl = funding = 0
        start = undefined
        missingPnl = false
      } else position -= Math.sign(position) * closing
    }
    if (opening > epsilon) {
      if (!position) start = f
      position += Math.sign(f.qty) * opening
      volume += opening
      entry += opening * f.price
      fees += f.fee - closeFee
    }
  }
  return { trades, open: start?.first, broken }
}

// Запрашиваем сырые исполнения лишь для пересекающихся интервалов, а не для всей истории рынка.
async function ordered(call: CexCall, account: number, market: number, group: Fill[], since: number, end: number) {
  const list = unique(group)
  const out: Fill[] = []
  for (let i = 0; i < list.length;) {
    const first = list[i++]
    const startIndex = i - 1
    let last = first.at
    let overlap = false
    while (i < list.length && list[i].first <= last) {
      const current = list[i++]
      if (last > first.first || current.at > last) overlap = true
      last = Math.max(last, current.at)
    }
    if (!overlap && first.first >= since) {
      out.push(...list.slice(startIndex, i))
      continue
    }
    if (last < since) continue
    try {
      const raw = await pages(call, 'trades', {
        market_id: market, market_type: 'perp', sort_by: 'timestamp', limit: 100, from: last + 1,
      }, Math.max(first.first, since))
      const part = raw.map((r) => fill(r, account, true))
      if (!part.length || part.some((f) => f.market !== market || f.at > last)) fail()
      out.push(...part)
    } catch (e) {
      // Уточнить не вышло (данные не сошлись или без токена не пускают) — берём агрегаты как есть.
      // Порядок в них может не сойтись, тогда positions() пропустит только эту позицию.
      if (!(e instanceof BadData) && !(e instanceof ExchangeError && e.kind === 'EXCHANGE_DOWN')) throw e
      out.push(...list.slice(startIndex, i))
    }
  }
  return unique(out).filter((f) => f.at >= since && f.at < end)
}

/** Больше стольких страниц в отрезке — берём отрезок вдвое короче */
const MAX_PAGES = 6
const MAX_FUNDING_PAGES = 12

/** Расхождение свежее — позиция могла просто не дойти целиком: столько ждём её, потом пропускаем и идём дальше */
const WAIT_MS = 86_400_000

export type LighterWindow = {
  trades: ImportedTrade[]
  cursor: number
  /** какой длины брать следующий отрезок: такой же, а если этот был полупустой — вдвое длиннее */
  next: number
  /** дошли до текущей минуты; false — дальше есть ещё история */
  done: boolean
  /** монеты, где данные биржи не сошлись и позиция пропущена */
  skipped: string[]
}

// Сначала пробуем всё окно (или отрезок hint). При большой истории берём более короткий отрезок от начала.
// Следующий отрезок (runSync) начинается с его правой границы или с незакрытой позиции.
export async function fetchLighterTrades(call: CexCall, key: string, from: number, now: number, hint = Infinity): Promise<LighterWindow> {
  return loadWindow(call, key, from, now, true, hint)
}

async function loadWindow(call: CexCall, key: string, from: number, now: number, canSplit: boolean, hint: number): Promise<LighterWindow> {
  const account = number(key.split(':')[1])
  let since = Math.max(Date.UTC(2025, 0, 17), from)
  let upper = now
  let end = Math.min(now, since + Math.max(hint, 3_600_000))
  let list: Row[], funds: Row[]
  const used = { aggregatedTrades: 0, positionFunding: 0 }
  const counted: CexCall = (path, params) => {
    used[path as keyof typeof used]++
    return call(path, params)
  }
  for (;;) {
    const split = canSplit && end - since > 3_600_000
    try {
      const range = { start_timestamp: since, end_timestamp: end }
      used.aggregatedTrades = used.positionFunding = 0
      list = await pages(counted, 'aggregatedTrades', { market_type: 'perp', limit: 1000, ...range }, since, split ? MAX_PAGES : Infinity)
      // Если первая половина пуста, сразу переходим к следующей.
      if (!list.length && end < upper) {
        since = end
        end = upper
        continue
      }
      funds = list.length ? await pages(counted, 'positionFunding', { limit: 100, ...range }, since, split ? MAX_FUNDING_PAGES : Infinity) : []
      break
    } catch (e) {
      if (!(e instanceof LargeWindow)) throw e
      upper = end
      end = since + Math.floor((end - since) / 2)
    }
  }
  const markets = new Map<number, Fill[]>()
  const skipped = new Set<string>()
  let valid = 0
  for (const row of list) {
    let f: Fill
    try {
      f = fill(row, account, false)
    } catch (e) {
      // Одна битая строка не останавливает счёт. Чужой счёт — не битая строка, а чужие данные.
      if (!(e instanceof BadData) || row.account_index !== account) throw e
      skipped.add(typeof row.market_symbol === 'string' ? lighterSymbol(row.market_symbol) : '?')
      continue
    }
    valid++
    const group = markets.get(f.market) ?? []
    group.push(f)
    markets.set(f.market, group)
  }
  if (list.length && !valid) fail() // не читается ничего — у биржи другой формат
  const trades: ImportedTrade[] = []
  let cursor = end
  const payments = new Map<string, Row>()
  for (const p of funds) payments.set(`${number(p.market_id)}:${number(p.funding_id)}`, p)
  for (const [market, group] of markets) {
    const fills = await ordered(call, account, market, group, since, end)
    const result = positions(account, fills, [...payments.values()].filter((p) => p.market_id === market))
    trades.push(...result.trades)
    if (result.open != null) cursor = Math.min(cursor, result.open)
    if (result.broken.length) skipped.add(group[0].symbol)
    for (const at of result.broken) if (now - at < WAIT_MS) cursor = Math.min(cursor, at)
  }
  // Позиция длиннее отрезка: удлиняем его вдвое, пока она не закроется (всю историю одним куском сервер не успеет).
  if (end < now && cursor <= from + 60_000) return loadWindow(call, key, from, now, false, (end - since) * 2)
  const half = used.aggregatedTrades <= MAX_PAGES / 2 && used.positionFunding <= MAX_FUNDING_PAGES / 2
  return { trades, cursor, next: (end - since) * (half ? 2 : 1), done: end >= now, skipped: [...skipped] }
}
