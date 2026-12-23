/**
 * Hyperliquid (DEX) → сделки. Нужен только публичный адрес кошелька: история сделок у Hyperliquid открыта.
 * Источник — POST https://api.hyperliquid.xyz/info {type: 'userFillsByTime'} (исполнения, не больше 2000 за раз).
 * Исполнения собираются в сделки тем же движком, что история исполнений из файла (lib/import/fills.ts).
 * Фандинг (раз в час) — отдельным списком, {type: 'userFunding'}: до 23.12.2026 его не брали, и PnL расходился с биржей.
 */
import type { CsvTable } from '@/lib/import/csv'
import { makeParser } from '@/lib/import/universal'
import { prepareImport } from '@/lib/import/plan'
import type { ImportedTrade } from '@/lib/import/types'
import { round } from '@/lib/calc/trade'
import { sleep, weighted } from './cex'

export const HL_API = 'https://api.hyperliquid.xyz/info'

export type HlFill = {
  coin: string
  px: string
  sz: string
  side: 'B' | 'A'
  time: number
  dir: string // Open Long / Close Long / Open Short / Close Short / Long > Short / Buy / Sell (спот)
  fee: string
  feeToken?: string
  oid: number
  tid: number
  /** размер позиции до этого исполнения (0 — позиция открывается с нуля) */
  startPosition?: string
}

type HlQuery = { type: 'userFillsByTime' | 'userFunding'; user: string; startTime: number; endTime?: number; aggregateByTime?: boolean }

/** Слишком часто (429) — ждём и пробуем ещё: иначе длинная история упиралась бы в лимит каждый раз заново */
const RETRY_MS = [10_000, 30_000]

async function ask<T>(query: HlQuery, fetchFn: typeof fetch, wait: (ms: number) => Promise<void> = sleep): Promise<T[]> {
  let res: Response
  for (let i = 0; ; i++) {
    res = await fetchFn(HL_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query) })
    if (res.status !== 429 || i >= RETRY_MS.length) break
    await wait(RETRY_MS[i])
  }
  if (!res.ok) throw new Error(`HL_HTTP_${res.status}`)
  const list = (await res.json()) as unknown
  return Array.isArray(list) ? (list as T[]) : []
}

/**
 * Все исполнения с startTime (Hyperliquid хранит последние 10 000), страницы — до 2000.
 * Неполная страница — ещё не конец: исполнения одного ордера биржа склеивает уже после отбора, и их выходит меньше.
 * Конец — когда ничего нового.
 */
export async function fetchHlFills(address: string, startTime: number, fetchFn: typeof fetch = fetch): Promise<HlFill[]> {
  const all = new Map<string, HlFill>()
  let from = startTime
  for (let page = 0; page < 200; page++) {
    const part = await ask<HlFill>({ type: 'userFillsByTime', user: address, startTime: from, aggregateByTime: true }, fetchFn)
    const before = all.size
    for (const f of part) all.set([f.coin, f.oid, f.tid, f.time, f.sz, f.px].join('|'), f)
    if (all.size === before) break
    // не +1 мс: остальные исполнения той же миллисекунды могли не влезть в страницу; повторы отсеет ключ
    from = Math.max(...part.map((f) => f.time))
  }
  return [...all.values()]
}

type HlFunding = { time: number; hash?: string; delta: { type?: string; coin: string; usdc: string } }

/** Биржа считает «вес» запросов: 1200 в минуту на адрес, страница фандинга — до 45. Берём с запасом */
const FUNDING_PER_MINUTE = 900
const FUNDING_WEIGHT = 45
/** Не больше страниц по 500 записей за одну загрузку: у старых сделок огромной истории фандинг останется нулём, как раньше */
const FUNDING_PAGES = 60
const FUNDING_SPAN = 30 * 86_400_000

/**
 * Дописать сделкам фандинг: сумма начислений по монете, пока позиция была открыта (у Hyperliquid по монете — одна позиция).
 * Идём от новых к старым кусками по 30 дней; сделке ставим сумму, только если её время прочитано целиком.
 */
export async function addHlFunding(address: string, trades: ImportedTrade[], fetchFn: typeof fetch = fetch, wait?: (ms: number) => Promise<void>): Promise<void> {
  if (!trades.length) return
  const call = weighted((_path, p) => ask<HlFunding>({ type: 'userFunding', user: address, startTime: Number(p.startTime), endTime: Number(p.endTime) }, fetchFn, wait), FUNDING_PER_MINUTE, () => FUNDING_WEIGHT, wait)
  const spans = trades.map((t) => ({ t, from: Date.parse(t.entry_at), to: Date.parse(t.exit_at!) }))
  const first = Math.min(...spans.map((x) => x.from))
  const rows = new Map<string, HlFunding>()
  let covered = Math.max(...spans.map((x) => x.to)) + 1
  let pages = 0
  while (covered > first && pages < FUNDING_PAGES) {
    // промежуток, где ни одна сделка не была открыта, не спрашиваем
    const end = Math.min(covered - 1, Math.max(...spans.filter((x) => x.from < covered).map((x) => x.to)))
    const start = Math.max(first, end - FUNDING_SPAN)
    let from = start
    let done = false
    while (!done && pages < FUNDING_PAGES) {
      pages++
      const part = (await call('userFunding', { startTime: from, endTime: end })) as HlFunding[]
      const before = rows.size
      for (const x of part) rows.set(`${x.time}|${x.delta?.coin}|${x.hash ?? ''}|${x.delta?.usdc}`, x)
      done = rows.size === before
      if (!done) from = Math.max(...part.map((x) => x.time))
    }
    if (!done) break
    covered = start
  }
  const bySymbol = new Map<string, { time: number; usdc: number }[]>()
  for (const x of rows.values()) {
    const usdc = Number(x.delta?.usdc)
    if (!x.delta?.coin || !Number.isFinite(usdc)) continue
    const k = hlSymbol(x.delta.coin)
    bySymbol.set(k, [...(bySymbol.get(k) ?? []), { time: x.time, usdc }])
  }
  for (const { t, from, to } of spans) {
    if (from < covered) continue
    const sum = round((bySymbol.get(t.symbol) ?? []).reduce((s, x) => (x.time > from && x.time <= to ? s + x.usdc : s), 0), 8)
    if (!sum) continue
    t.funding = sum
    t.pnl = round(t.pnl + sum, 8)
  }
}

/**
 * Только бессрочные контракты — по монете, а не по направлению: спот — «@107» и «PURR/USDC», исходы событий — «#250».
 * По слову Long / Short нельзя: принудительное закрытие (ADL) приходит как «Auto-Deleveraging», и позиция оставалась «открытой»
 */
const isPerp = (f: HlFill) => !/^[@#+]|\//.test(f.coin)

/** Пара для дневника: BTC → BTCUSDC, kPEPE → KPEPEUSDC, xyz:TSLA → XYZ-TSLAUSDC */
export const hlSymbol = (coin: string) => `${coin.toUpperCase().replace(/:/g, '-')}USDC`

const flat = (x: number) => Math.abs(x) < 1e-9
const startOf = (f: HlFill) => (f.startPosition === undefined ? null : Number(f.startPosition))
const endOf = (f: HlFill) => (startOf(f) ?? 0) + (f.side === 'B' ? 1 : -1) * Number(f.sz)

/**
 * Исполнения одной миллисекунды — цепочкой позиций: конец одного = начало следующего, и так через все.
 * Размер может повторяться (0 → −2 → −5 → −2 → −1): первое подходящее брать нельзя, часть исполнений не сошлась бы.
 * Поэтому обход всех «рёбер» графа (алгоритм Хирхольцера).
 */
function chain(fills: HlFill[], from: number | undefined): HlFill[] {
  const key = (x: number) => Math.round(x * 1e8) || 0
  const out = new Map<number, HlFill[]>()
  const balance = new Map<number, number>()
  for (const f of fills) {
    const [a, b] = [key(startOf(f) ?? 0), key(endOf(f))]
    out.set(a, [...(out.get(a) ?? []), f])
    balance.set(a, (balance.get(a) ?? 0) + 1)
    balance.set(b, (balance.get(b) ?? 0) - 1)
  }
  const done: HlFill[] = []
  let known = from
  while (done.length < fills.length) {
    const left = fills.filter((f) => !done.includes(f)).map((f) => key(startOf(f) ?? 0))
    // прошлая позиция неизвестна — с размера, из которого выходят чаще, чем в него приходят; круг — с нуля
    const first = known !== undefined && left.includes(key(known)) ? key(known) : (left.find((k) => (balance.get(k) ?? 0) > 0) ?? left.find((k) => k === 0) ?? left[0])
    known = undefined
    const stack: { at: number; via?: HlFill }[] = [{ at: first }]
    const trail: HlFill[] = []
    while (stack.length) {
      const top = stack[stack.length - 1]
      const next = out.get(top.at)?.shift()
      if (next) stack.push({ at: key(endOf(next)), via: next })
      else if (stack.pop()!.via) trail.push(top.via!)
    }
    done.push(...trail.reverse())
  }
  return done
}

/** По времени; в одной миллисекунде — по цепочке позиций (tid у Hyperliquid — хеш, порядка не даёт) */
function inOrder(fills: HlFill[]): HlFill[] {
  const groups = new Map<string, HlFill[]>()
  for (const f of [...fills].sort((a, b) => a.time - b.time || a.tid - b.tid)) {
    const k = `${f.time}|${f.coin}`
    const group = groups.get(k)
    if (group) group.push(f)
    else groups.set(k, [f])
  }
  const last = new Map<string, number>()
  const out: HlFill[] = []
  for (const group of groups.values()) {
    const coin = group[0].coin
    const list = group.length > 1 && group.every((f) => startOf(f) !== null) ? chain(group, last.get(coin)) : group
    out.push(...list)
    const end = list[list.length - 1]
    if (startOf(end) !== null) last.set(coin, endOf(end))
  }
  return out
}

/**
 * Исполнения → таблица в формате «истории исполнений».
 * По каждой монете пропускаем исполнения до первого открытия «с нуля» (startPosition = 0):
 * иначе закрытие позиции, открытой до начала периода, выглядело бы как новая позиция. Переворот — тоже открытие (на остаток):
 * курсор встаёт на него, и следующая загрузка начинается прямо с него.
 * Биржа говорит, что позиции уже нет (startPosition = 0) или она в другую сторону, а по исполнениям она ещё открыта —
 * какое-то закрытие до нас не дошло: такую позицию выбрасываем, чтобы она не склеилась со следующими сделками.
 */
export function hlFillsToTable(fills: HlFill[]): CsvTable {
  type Row = { f: HlFill; qty: number; fee: number; n: number }
  const done: Row[] = []
  const open = new Map<string, { pos: number; rows: Row[] }>()
  let n = 0
  for (const f of inOrder(fills.filter(isPerp))) {
    const sign = f.side === 'B' ? 1 : -1
    let qty = Number(f.sz)
    let fee = Number(f.fee)
    const at = startOf(f)
    let cur = open.get(f.coin)
    if (cur && at !== null && (flat(at) || at * cur.pos < 0)) {
      open.delete(f.coin)
      cur = undefined
    }
    if (!cur) {
      if (at !== null && !flat(at)) {
        const rest = endOf(f)
        if (flat(rest) || rest * at > 0) continue
        fee *= Math.abs(rest) / qty
        qty = Number(Math.abs(rest).toFixed(10))
      }
      open.set(f.coin, { pos: sign * qty, rows: [{ f, qty, fee, n: n++ }] })
      continue
    }
    const left = Math.abs(cur.pos)
    if (sign * cur.pos < 0 && qty > left && !flat(qty - left)) {
      // переворот одним исполнением: закрытие — в старую позицию, остаток открывает новую (комиссия — по объёму)
      const part = left / qty
      cur.rows.push({ f, qty: left, fee: fee * part, n: n++ })
      done.push(...cur.rows)
      fee *= 1 - part
      qty = Number((qty - left).toFixed(10))
      open.set(f.coin, { pos: sign * qty, rows: [{ f, qty, fee, n: n++ }] })
      continue
    }
    cur.rows.push({ f, qty, fee, n: n++ })
    cur.pos += sign * qty
    if (flat(cur.pos)) {
      done.push(...cur.rows)
      open.delete(f.coin)
    }
  }
  const rows = [...done, ...[...open.values()].flatMap((x) => x.rows)]
    .sort((a, b) => a.n - b.n)
    .map(({ f, qty, fee }) => [hlSymbol(f.coin), f.side === 'B' ? 'Buy' : 'Sell', String(qty), f.px, String(fee), f.feeToken ?? 'USDC', new Date(f.time).toISOString(), String(f.oid)])
  return { headers: ['Symbol', 'Side', 'Qty', 'Price', 'Fee', 'Fee Coin', 'Time', 'Order ID'], rows, delimiter: ',' }
}

const parser = makeParser('hyperliquid', 'opening')

/**
 * Исполнения → закрытые сделки + курсор для следующей синхронизации:
 * если какая-то позиция ещё открыта — следующий раз грузим с её первого исполнения (чтобы собрать её целиком).
 */
export function hlFillsToTrades(fills: HlFill[]): { trades: ImportedTrade[]; cursor: number | null } {
  const table = hlFillsToTable(fills)
  if (!table.rows.length) return { trades: [], cursor: null }
  const prep = prepareImport(table, parser)
  const trades = prep.rows.flatMap((r) => (r.trade ? [r.trade] : []))
  const openStarts = prep.rows.filter((r) => r.error === 'stillOpen').map((r) => Date.parse(table.rows[r.line - 2][6]))
  const lastTime = Date.parse(table.rows[table.rows.length - 1][6])
  return { trades, cursor: openStarts.length ? Math.min(...openStarts) : lastTime + 1 }
}
