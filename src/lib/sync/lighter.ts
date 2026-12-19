/** Lighter Core. Вызовы идут через exchange-proxy или sync-worker. Оба используют одну очередь. */
import { round } from '../calc/trade'
import type { ImportedTrade } from '../import/types'
import { ExchangeError, type CexCall } from './cex'

type Row = Record<string, unknown>
type Params = Record<string, string | number>
function fail(): never { throw new ExchangeError('EXCHANGE', 'LIGHTER_DATA') }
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
async function pages(call: CexCall, path: string, params: Params, from: number) {
  const rows: Row[] = []
  const seen = new Set<string>()
  let cursor = ''
  for (;;) {
    const res = await call(path, { ...params, ...(cursor ? { cursor } : {}) }) as Row
    if (res?.code === 429) throw new ExchangeError('RATE_LIMIT', 'LIGHTER')
    if (res?.code === 401 || res?.code === 403) throw new ExchangeError('KEY_INVALID', 'LIGHTER')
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
  }
  return rows
}

type Fill = {
  id: string; market: number; symbol: string; first: number; at: number
  qty: number; price: number; fee: number; pnl: number | null; before: number | null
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
    pnl: pnl == null ? null : number(pnl), before: before == null ? null : number(before),
  }
}

const compare = (a: Fill, b: Fill) => a.first - b.first || a.id.length - b.id.length || a.id.localeCompare(b.id)
const unique = (list: Fill[]) => [...new Map(list.map((f) => [f.id, f])).values()].sort(compare)
const epsilon = 1e-10

function positions(account: number, fills: Fill[], payments: Row[]) {
  const trades: ImportedTrade[] = []
  let position = 0, entry = 0, exit = 0, volume = 0, fees = 0, pnl = 0, funding = 0
  let start: Fill | undefined
  let fi = 0
  const funds = payments.sort((a, b) => timeMs(a.timestamp) - timeMs(b.timestamp))
  for (const f of fills) {
    // Курсор мог попасть в середину позиции или на разворот. Не открываем обратную сделку из хвоста.
    if (!start && f.before != null) position = f.before
    if (start && f.before != null && Math.abs(position - f.before) > Math.max(epsilon, Math.abs(position) * 1e-8)) fail()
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
      pnl += f.pnl ?? (f.price - entry / (volume || 1)) * closing * Math.sign(position)
      if (Math.abs(position) - closing < epsilon) {
        if (start) {
          const side = position > 0 ? 'long' : 'short'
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
  return { trades, open: start?.first }
}

export async function fetchLighterTrades(call: CexCall, key: string, from: number, now: number) {
  const account = number(key.split(':')[1])
  const since = Math.max(Date.UTC(2025, 0, 17), from)
  const list = await pages(call, 'aggregatedTrades', {
    market_type: 'perp', limit: 1000, start_timestamp: since, end_timestamp: now,
  }, since)
  const markets = new Map<number, Fill[]>()
  for (const row of list) {
    const f = fill(row, account, false)
    const group = markets.get(f.market) ?? []
    group.push(f)
    markets.set(f.market, group)
  }
  const trades: ImportedTrade[] = []
  let cursor = now
  if (!markets.size) return { trades, cursor }
  const funds = await pages(call, 'positionFunding', { limit: 100 }, since)
  const payments = new Map<string, Row>()
  for (const p of funds) payments.set(`${number(p.market_id)}:${number(p.funding_id)}`, p)
  for (const [market, group] of markets) {
    let fills = unique(group)
    // Исполнения разных ордеров могут чередоваться. В таком случае порядок восстанавливаем из trades.
    if (fills.some((f, i) => f.first < since || (i > 0 && fills[i - 1].at > f.first))) {
      const raw = await pages(call, 'trades', { market_id: market, market_type: 'perp', sort_by: 'timestamp', limit: 100 }, since)
      fills = unique(raw.map((r) => fill(r, account, true))).filter((f) => f.at < now)
      if (!fills.length || fills.some((f) => f.market !== market)) fail()
    }
    const result = positions(account, fills, [...payments.values()].filter((p) => p.market_id === market))
    trades.push(...result.trades)
    if (result.open != null) cursor = Math.min(cursor, result.open)
  }
  return { trades, cursor }
}
