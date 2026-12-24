/**
 * Портфель (0019): балансы × цены → строки таблицы, итоги, доли, лучший / худший за 24 ч, ряды графика.
 * Цена монеты — по символу; при совпадении символов берём монету с большей капитализацией (меньший rank):
 * мусорные токены с тем же тикером не «раздувают» портфель (дыра №7 из плана).
 * Монеты без цены показываются, но в сумму не входят. Стейблкоины без указанной цены входа считаются по 1 $.
 */

import { ASSET_ALIAS } from '@/lib/coin'

export type Coin = {
  id: string
  symbol: string
  name: string
  rank: number | null
  price: number | null
  change_24h: number | null
  change_7d: number | null
  spark: number[] | null
  icon: string | null
  /** цвет монеты из логотипа (#rrggbb) — доли в кольце */
  color?: string | null
}

export type Holding = {
  id: string
  connection_id: string | null
  account: string
  symbol: string
  amount: number
  value_usd: number | null
  note: string | null
  updated_at: string
}

export type Snapshot = { at: string; total_usd: number; btc_price: number | null }

/** Стейблкоины: цена входа по умолчанию — 1 $ */
/** Стейблкоины (тот же список — STABLE_SYMBOLS в prices-worker/platforms.ts: держат привязку ±0,5 % — цена ровно 1 $) */
export const STABLES: ReadonlySet<string> = new Set(['USDT', 'USDC', 'DAI', 'FDUSD', 'TUSD', 'USDE', 'PYUSD', 'USDD', 'BUSD', 'USD1', 'RLUSD'])

/** Монеты дешевле этого — «мелочь» (скрываются переключателем) */
export const DUST_USD = 1

export type PortfolioRow = {
  symbol: string
  coin: Coin | null
  amount: number
  /** стоимость в $ (null — нет цены) */
  value: number | null
  price: number | null
  /** изменение за 24 ч: % и $ */
  change24: number | null
  change24Usd: number | null
  avgPrice: number | null
  /** цена входа указана руками (иначе — из истории покупок, стейблкоин по 1 $ или неизвестна) */
  avgManual: boolean
  /** откуда цена входа: руками, из покупок на биржах, стейблкоин — 1 $ */
  avgSource: 'manual' | 'trades' | 'stable' | null
  /** по покупкам на биржах: сколько монет из нынешнего количества куплено (0…1; меньше 1 — часть пришла переводом) */
  covered: number | null
  /** прибыль, зафиксированная продажами этой монеты (из истории сделок) */
  realized: number
  invested: number | null
  pnl: number | null
  pnlPct: number | null
  /** доля от стоимости портфеля, 0…1 */
  share: number
  /** откуда монета: id подключений (null — вручную) */
  sources: (string | null)[]
  /** строки holdings этой монеты */
  holdings: Holding[]
}

const num = (v: unknown): number | null => {
  const x = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN
  return Number.isFinite(x) ? x : null
}

/**
 * Символ → монета с наибольшей капитализацией СРЕДИ МОНЕТ С ЦЕНОЙ (как portfolio_snapshot_for / shared_portfolio в базе:
 * иначе сумма на экране и точка графика расходятся); цены нет ни у одной — монета с наибольшей капитализацией
 */
export function coinsBySymbol(coins: Coin[]): Map<string, Coin> {
  const map = new Map<string, Coin>()
  const better = (c: Coin, prev: Coin) => (c.price !== null) !== (prev.price !== null) ? c.price !== null : (c.rank ?? Infinity) < (prev.rank ?? Infinity)
  for (const c of coins) {
    const prev = map.get(c.symbol)
    if (!prev || better(c, prev)) map.set(c.symbol, c)
  }
  return map
}

/**
 * Строки таблицы: одна монета — одна строка (со всех бирж и счетов).
 * source — показать только одно подключение (id) или монеты вручную ('manual'); null — всё.
 */
export function portfolioRows(
  holdings: Holding[],
  coins: Coin[],
  costs: Record<string, number>,
  source: string | null = null,
  basis: Record<string, CostBasis> = {},
): PortfolioRow[] {
  const bySym = coinsBySymbol(coins)
  const groups = new Map<string, Holding[]>()
  for (const h of holdings) {
    if (source === 'manual' ? h.connection_id !== null : source !== null && h.connection_id !== source) continue
    groups.set(h.symbol, [...(groups.get(h.symbol) ?? []), h])
  }
  const rows: PortfolioRow[] = []
  for (const [symbol, hs] of groups) {
    const coin = bySym.get(symbol) ?? null
    const amount = hs.reduce((a, h) => a + (num(h.amount) ?? 0), 0)
    const known = hs.every((h) => h.value_usd !== null) ? hs.reduce((a, h) => a + (num(h.value_usd) ?? 0), 0) : null
    const price = coin?.price ?? null
    const value = known ?? (price !== null ? amount * price : null)
    const change24 = coin?.change_24h ?? null
    // стоимость сутки назад = сейчас / (1 + %): разница — сколько принесли сутки
    const change24Usd = value !== null && change24 !== null && known === null ? value - value / (1 + change24 / 100) : null
    const manual = costs[symbol]
    const fromTrades = basis[symbol]?.qty > 0 ? basis[symbol].avg : null
    // приоритет: руками → по покупкам на биржах → стейблкоин 1 $
    const avgPrice = manual ?? fromTrades ?? (STABLES.has(symbol) ? 1 : null)
    const avgSource = manual !== undefined ? 'manual' : fromTrades !== null ? 'trades' : STABLES.has(symbol) ? 'stable' : null
    // стейблкоин: цена входа 1 $ показываем, но во «вложено» и прибыль он не идёт — прибыли у него нет, а процент по монетам
    // он бы размывал (владелец 19.11.2026: «вложено 1 687 $, −26 %», хотя монеты в минусе на 90 %)
    const invested = avgPrice !== null && known === null && !STABLES.has(symbol) ? avgPrice * amount : null
    const pnl = invested !== null && value !== null ? value - invested : null
    rows.push({
      symbol,
      coin,
      amount,
      value,
      price,
      change24,
      change24Usd,
      avgPrice: known === null ? avgPrice : null,
      avgManual: manual !== undefined,
      avgSource: known === null ? avgSource : null,
      covered: fromTrades !== null && amount > 0 ? Math.min(1, basis[symbol].qty / amount) : null,
      realized: basis[symbol]?.realized ?? 0,
      invested,
      pnl,
      pnlPct: pnl !== null && invested ? pnl / invested : null,
      share: 0,
      sources: [...new Set(hs.map((h) => h.connection_id))],
      holdings: hs,
    })
  }
  const total = rows.reduce((a, r) => a + (r.value ?? 0), 0)
  for (const r of rows) r.share = total > 0 && r.value ? r.value / total : 0
  // сначала дорогие; монеты без цены — в конце, по символу
  return rows.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.symbol.localeCompare(b.symbol))
}

export type SpotFillLike = { asset: string; quote: string; side: 'buy' | 'sell'; qty: number; price: number; fee: number; fee_asset: string | null; at: string }
/** По монете из истории сделок: сколько осталось купленного, средняя цена входа, зафиксированная прибыль */
export type CostBasis = { qty: number; avg: number | null; realized: number; bought: number }

/** Котировки, равные доллару: только по ним считаем цену входа (BTC-котировки без исторической цены BTC не считаем) */
export const USD_QUOTES: ReadonlySet<string> = new Set(['USDT', 'USDC', 'FDUSD', 'USDE', 'TUSD', 'BUSD', 'USD1', 'DAI', 'USD'])

/** Тикер биржи → монета портфеля (TON → GRAM): балансы записаны под нашим именем, а история — под тикером биржи */
export const coinOf = (asset: string) => ASSET_ALIAS[asset] ?? asset
/** Комиссия, взятая самой монетой */
export const feeIn = (f: SpotFillLike, asset: string) => (f.fee_asset !== null && coinOf(f.fee_asset) === asset ? f.fee : 0)

/** Сколько монет сейчас по символам — для costBasis (все источники вместе) */
export function heldAmounts(holdings: Holding[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const h of holdings) out[h.symbol] = (out[h.symbol] ?? 0) + (num(h.amount) ?? 0)
  return out
}

/**
 * Средняя цена входа по истории спотовых покупок / продаж (средневзвешенная, как у бирж):
 *  - покупка: +количество (минус комиссия, если она в этой монете), +стоимость (плюс комиссия, если она в котировке);
 *  - продажа: фиксируем прибыль (цена продажи − средняя цена входа) × количество − комиссия; средняя цена не меняется;
 *    продают больше, чем куплено по истории (монеты пришли переводом) — лишнее в расчёт не берём;
 *  - всё продано — следующая покупка начинает среднюю заново.
 * Комиссия в третьей монете (BNB) не учитывается — она мала и в долларах на момент сделки неизвестна.
 *
 * held — сколько монет на самом деле (heldAmounts). По истории больше, чем есть, — значит, часть ушла без продажи за доллары: вывод,
 * обмен монеты на монету. Ушли самые старые: иначе 6 ETH по 4000 $, выведенные год назад, портят среднюю у одной новой по 2500 $
 * (аудит 22.12.2026: сайт показывал 3785 $). Без held — считаем, что всё купленное на месте.
 */
export function costBasis(fills: SpotFillLike[], held?: Record<string, number>): Record<string, CostBasis> {
  const byAsset = new Map<string, SpotFillLike[]>()
  for (const f of [...fills].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!USD_QUOTES.has(f.quote) || !(f.qty > 0) || !(f.price > 0)) continue
    const asset = coinOf(f.asset)
    const list = byAsset.get(asset)
    if (list) list.push(f)
    else byAsset.set(asset, [f])
  }
  const out: Record<string, CostBasis> = {}
  for (const [asset, list] of byAsset) out[asset] = assetBasis(asset, list, held ? (held[asset] ?? 0) : null)
  return out
}

const EPS = 1e-12

/**
 * Монеты, ушедшие без продажи за доллары (вывод, обмен на другую монету): сколько их всего ушло к моменту после каждой сделки.
 * held — сколько монет на самом деле сейчас; null — ничего не уходило. fills — одна монета, по времени.
 */
export function leavingCoins(fills: SpotFillLike[], asset: string, held: number | null): number[] {
  // сколько монет было по истории после каждой сделки
  let q = 0
  const after = fills.map((f) => (q = f.side === 'buy' ? q + Math.max(0, f.qty - feeIn(f, asset)) : Math.max(0, q - f.qty - feeIn(f, asset))))
  // сколько из них потом уже не продавали — только такие могли уйти без продажи
  const free = [...after]
  for (let i = free.length - 2; i >= 0; i--) free[i] = Math.min(free[i], free[i + 1])
  const gone = held === null ? 0 : Math.max(0, q - held)
  return free.map((x) => Math.min(gone, x))
}

function assetBasis(asset: string, fills: SpotFillLike[], held: number | null): CostBasis {
  const got = (f: SpotFillLike) => Math.max(0, f.qty - feeIn(f, asset))
  const spent = (f: SpotFillLike) => f.qty + feeIn(f, asset)
  const leaves = leavingCoins(fills, asset, held)

  let qty = 0
  let cost = 0
  let realized = 0
  let bought = 0
  let left = 0
  fills.forEach((f, i) => {
    const feeInQuote = f.fee_asset === f.quote ? f.fee : 0
    if (f.side === 'buy') {
      qty += got(f)
      bought += got(f)
      cost += f.qty * f.price + feeInQuote
    } else if (qty > EPS) {
      const sold = Math.min(spent(f), qty)
      const part = sold / spent(f)
      const avg = cost / qty
      realized += sold * f.price * (f.qty / spent(f)) - feeInQuote * part - avg * sold
      cost -= avg * sold
      qty -= sold
    }
    // ушедшие без продажи снимаем как можно раньше, по средней — цена остальных не меняется
    const out = leaves[i] - left
    if (out > 0 && qty > EPS) {
      cost -= (cost / qty) * Math.min(out, qty)
      qty -= Math.min(out, qty)
      left += out
    }
    if (qty <= EPS) qty = cost = 0
  })
  return { qty, avg: qty > 0 ? cost / qty : null, realized, bought }
}

/** Прибыль, зафиксированная продажами по всем монетам (и тем, которых уже нет на балансе) */
export const realizedTotal = (basis: Record<string, CostBasis>) => Object.values(basis).reduce((a, b) => a + b.realized, 0)

export type PortfolioTotals = {
  value: number
  change24Usd: number
  /** % за 24 ч (по монетам с известным изменением) */
  change24: number | null
  invested: number
  pnl: number
  pnlPct: number | null
  /** у скольких монет известна цена входа / у скольких она вообще бывает (монеты с ценой, кроме стейблкоинов) / сколько всего монет с ценой */
  withCost: number
  costable: number
  priced: number
  unpriced: number
}

export function portfolioTotals(rows: PortfolioRow[]): PortfolioTotals {
  let value = 0
  let change24Usd = 0
  let base24 = 0
  let invested = 0
  let valueWithCost = 0
  let withCost = 0
  let costable = 0
  let priced = 0
  for (const r of rows) {
    if (r.value === null) continue
    priced++
    if (r.price !== null && !STABLES.has(r.symbol)) costable++
    value += r.value
    if (r.change24Usd !== null) {
      change24Usd += r.change24Usd
      base24 += r.value - r.change24Usd
    }
    if (r.invested !== null) {
      withCost++
      invested += r.invested
      valueWithCost += r.value
    }
  }
  const pnl = valueWithCost - invested
  return {
    value,
    change24Usd,
    change24: base24 > 0 ? change24Usd / base24 : null,
    invested,
    pnl,
    pnlPct: invested > 0 ? pnl / invested : null,
    withCost,
    costable,
    priced,
    unpriced: rows.length - priced,
  }
}

/** Доли для кольца: top самых крупных + «Другое» */
export function allocation(rows: PortfolioRow[], top = 5): { symbol: string | null; value: number; share: number; color: string | null }[] {
  const priced = rows.filter((r) => r.value !== null && r.value > 0)
  const head = priced.slice(0, top).map((r) => ({ symbol: r.symbol as string | null, value: r.value!, share: r.share, color: r.coin?.color ?? null }))
  const tail = priced.slice(top)
  if (tail.length) head.push({ symbol: null, value: tail.reduce((a, r) => a + r.value!, 0), share: tail.reduce((a, r) => a + r.share, 0), color: null })
  return head
}

/** Мелкий кусок кольца ловит мышь как кусок в 6 % окружности — иначе в монету на 1 % не попасть */
const RING_MIN_HIT = 0.06

/** Какой кусок кольца под мышью: turn — место по кругу (0…1 от 12 часов по часовой), куски идут подряд. −1 — кусков нет */
export function ringSegmentAt(shares: number[], turn: number): number {
  const sum = shares.reduce((a, b) => a + b, 0)
  if (!(sum > 0)) return -1
  const at = turn - Math.floor(turn)
  let start = 0
  let exact = shares.length - 1
  let found = false
  let small = -1
  let near = RING_MIN_HIT / 2
  shares.forEach((share, i) => {
    const len = share / sum
    if (!found && at < start + len) {
      exact = i
      found = true
    }
    if (len < RING_MIN_HIT) {
      const d = Math.abs(at - (start + len / 2))
      const dist = Math.min(d, 1 - d)
      if (dist < near) {
        near = dist
        small = i
      }
    }
    start += len
  })
  return small >= 0 ? small : exact
}

/** Лучшая и худшая монета за 24 ч (среди тех, что дороже 1 $; стейблкоины не в счёт) */
export function movers(rows: PortfolioRow[]): { best: PortfolioRow | null; worst: PortfolioRow | null } {
  const list = rows.filter((r) => r.change24 !== null && (r.value ?? 0) >= DUST_USD && !STABLES.has(r.symbol))
  if (!list.length) return { best: null, worst: null }
  const sorted = [...list].sort((a, b) => b.change24! - a.change24!)
  const best = sorted[0].change24! > 0 ? sorted[0] : null
  const worst = sorted[sorted.length - 1].change24! < 0 ? sorted[sorted.length - 1] : null
  return { best, worst }
}

export type PortfolioRange = '24h' | '7d' | '1m' | '3m' | '1y' | 'all'
const RANGE_MS: Record<PortfolioRange, number> = { '24h': 864e5, '7d': 7 * 864e5, '1m': 30 * 864e5, '3m': 91 * 864e5, '1y': 365 * 864e5, all: Infinity }

/** value — по снимкам (null — до первого снимка), est — оценка по нынешнему составу (см. estimateHistory), btc — «если бы всё было в BTC» */
export type SeriesPoint = { t: number; value: number | null; est: number | null; btc: number | null }

/**
 * Шаг точек графика: за длинный период — не каждый снимок (раз в час), а последний в окне (6 ч / сутки),
 * иначе линия превращается в «пилу» из мелких колебаний.
 */
const STEP_MS: Record<PortfolioRange, number> = { '24h': 0, '7d': 3 * 3_600_000, '1m': 6 * 3_600_000, '3m': 864e5, '1y': 864e5, all: 864e5 }

/** Последняя точка в каждом окне шага (точки уже по времени) */
export function thinOut<T extends { t: number }>(pts: T[], step: number): T[] {
  if (step <= 0 || pts.length < 3) return pts
  const out: T[] = []
  for (const p of pts) {
    const prev = out[out.length - 1]
    if (prev && Math.floor(prev.t / step) === Math.floor(p.t / step)) out[out.length - 1] = p
    else out.push(p)
  }
  return out
}

/**
 * Точки графика за период: стоимость и «если бы всё было в BTC» — сколько стоили бы деньги первой точки,
 * переложенные в BTC по её цене. now — текущая стоимость (последняя точка «сейчас», если снимок старше часа).
 */
export function portfolioSeries(
  snaps: Snapshot[],
  range: PortfolioRange,
  nowMs: number,
  now?: { value: number; btcPrice: number | null },
  estimate: EstimatePoint[] = [],
): SeriesPoint[] {
  const from = nowMs - RANGE_MS[range]
  type P = { t: number; value: number; btcPrice: number | null; est?: boolean }
  const pts: P[] = thinOut(
    snaps
      .map((s) => ({ t: Date.parse(s.at), value: num(s.total_usd) ?? 0, btcPrice: num(s.btc_price) }))
      .filter((p) => Number.isFinite(p.t) && p.t >= from)
      .sort((a, b) => a.t - b.t),
    STEP_MS[range],
  )
  if (now && now.value > 0 && (!pts.length || nowMs - pts[pts.length - 1].t > 3_600_000)) pts.push({ t: nowMs, value: now.value, btcPrice: now.btcPrice })
  if (!pts.length) return []
  // до первого снимка (новое подключение) — оценка по нынешнему составу, пунктиром; с историей снимков она сама уходит
  const firstReal = pts[0].t
  const est: P[] = thinOut(estimate.filter((e) => e.t >= from && e.t < firstReal - 3_600_000), STEP_MS[range]).map((e) => ({ ...e, est: true }))
  const all = [...est, ...pts]
  const first = all[0]
  const coins = first.btcPrice ? first.value / first.btcPrice : null
  const r2 = (v: number) => Math.round(v * 100) / 100
  return all.map((p, i) => ({
    t: p.t,
    value: p.est ? null : r2(p.value),
    // стык: первая настоящая точка — и в пунктире, чтобы линии сошлись
    est: p.est || (est.length > 0 && i === est.length) ? r2(p.value) : null,
    btc: coins !== null && p.btcPrice ? r2(coins * p.btcPrice) : null,
  }))
}

export type EstimatePoint = { t: number; value: number; btcPrice: number | null }

/**
 * Оценка стоимости за прошлые 7 дней по НЫНЕШНЕМУ составу: сколько монет сейчас × их цены за неделю (coins.spark, ~42 точки).
 * Нужна, чтобы график не был пустым в первый день; покупки и переводы за эти дни не учитывает — поэтому пунктир с подписью «оценка».
 * Монеты без недельной цены (Polymarket, редкие) — по нынешней стоимости. Ни у одной монеты нет недельной цены — оценки нет.
 */
export function estimateHistory(rows: PortfolioRow[], coins: Coin[], nowMs: number, points = 42): EstimatePoint[] {
  const priced = rows.filter((r) => r.value !== null && r.value > 0)
  const at = (spark: number[], k: number) => spark[Math.round((k / (points - 1)) * (spark.length - 1))]
  const ok = (sp: number[] | null | undefined): sp is number[] => Array.isArray(sp) && sp.length >= 2 && sp.every((x) => Number.isFinite(x) && x > 0)
  if (!priced.some((r) => ok(r.coin?.spark))) return []
  const btc = coinsBySymbol(coins).get('BTC')?.spark
  const out: EstimatePoint[] = []
  for (let k = 0; k < points - 1; k++) {
    let value = 0
    for (const r of priced) value += ok(r.coin?.spark) ? r.amount * at(r.coin!.spark!, k) : r.value!
    out.push({ t: nowMs - 7 * 864e5 + (k * 7 * 864e5) / (points - 1), value, btcPrice: ok(btc) ? at(btc, k) : null })
  }
  return out
}

/** Монета портфеля по ссылке (0022): без количества; value — только если владелец разрешил суммы */
export type SharedCoinLike = { symbol: string; name?: string; icon?: string; color?: string; share: number; change_24h?: number; change_7d?: number; spark?: number[]; value?: number }

/**
 * Монеты по ссылке → строки как у своего портфеля (для кольца долей и «лучше / хуже всех»).
 * Суммы скрыты — стоимость условная (доля × 1 000 000): на экран она не выводится, нужна только для пропорций.
 */
export function sharedRows(coins: SharedCoinLike[]): PortfolioRow[] {
  return coins.map((c) => ({
    symbol: c.symbol,
    coin: { id: c.symbol.toLowerCase(), symbol: c.symbol, name: c.name ?? c.symbol, rank: null, price: null, change_24h: c.change_24h ?? null, change_7d: c.change_7d ?? null, spark: c.spark ?? null, icon: c.icon ?? null, color: c.color ?? null },
    amount: 0,
    value: c.value ?? c.share * 1e6,
    price: null,
    change24: c.change_24h ?? null,
    change24Usd: null,
    avgPrice: null,
    avgManual: false,
    avgSource: null,
    covered: null,
    realized: 0,
    invested: null,
    pnl: null,
    pnlPct: null,
    share: c.share,
    sources: [],
    holdings: [],
  }))
}

/** Изменение портфеля за сутки по долям: Σ доля × изменение монеты (монеты без изменения — как 0 %) */
export function sharedChange24(coins: SharedCoinLike[]): number | null {
  const known = coins.filter((c) => typeof c.change_24h === 'number')
  if (!known.length) return null
  // доля сейчас = старая доля × (1 + r); портфель вчера = Σ доля / (1 + r)
  const before = coins.reduce((a, c) => a + c.share / (1 + (c.change_24h ?? 0) / 100), 0)
  return before > 0 ? 1 / before - 1 : null
}

/** Сортировка таблицы монет «Портфеля» (аудит 04.12.2026: «нельзя сортировать — как в списке сделок») */
export type CoinSortKey = 'coin' | 'change' | 'invested' | 'pnl' | 'value'
export type CoinSort = { key: CoinSortKey; dir: 'asc' | 'desc' }

/** Монеты без значения (нет цены / цены входа) — всегда внизу, в каком бы порядке ни сортировали. Равные — по стоимости. */
export function sortCoinRows(rows: PortfolioRow[], sort: CoinSort): PortfolioRow[] {
  const val = (r: PortfolioRow): number | string | null =>
    sort.key === 'coin' ? r.symbol : sort.key === 'change' ? r.change24 : sort.key === 'invested' ? r.invested : sort.key === 'pnl' ? r.pnl : r.value
  const k = sort.dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = val(a)
    const y = val(b)
    if (x === null || y === null) return x === null && y === null ? (b.value ?? -1) - (a.value ?? -1) : x === null ? 1 : -1
    const d = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)
    return d !== 0 ? d * k : (b.value ?? -1) - (a.value ?? -1)
  })
}
