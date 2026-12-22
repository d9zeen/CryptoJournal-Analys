/**
 * Статистика по набору сделок для дашборда. Все суммы — в USD.
 * Правила (docs/PLAN.md, «Формулы»):
 * - в статистику попадают только закрытые сделки с посчитанным PnL;
 * - R — только по сделкам со стопом;
 * - часы и дни недели — по времени входа в часовом поясе пользователя;
 * - кривая капитала и PnL по дням — по времени выхода.
 */
import { capitalPath, type CashFlow } from './cashflow'
import type { Side } from './trade'
import { zonedParts } from '@/lib/tz'

export type StatTrade = {
  id: string
  side: Side
  symbol: string
  entry_at: string
  exit_at: string | null
  pnl: number | string | null
  r_multiple: number | string | null
  setup_id: string | null
  emotion_id: string | null
  tagIds: string[]
  /** теги своих групп (0041) */
  groupTagIds?: string[]
  /** плечо (для «Разбор → Плечо»); нет — считаем 1× */
  leverage?: number | string | null
  /** в безубыток по настройке (tradingSettings.ts withEven): ни плюс, ни минус */
  even?: boolean
}

/** Закрытая сделка с числовыми pnl / r */
export type ClosedTrade = Omit<StatTrade, 'pnl' | 'r_multiple' | 'exit_at'> & { exit_at: string; pnl: number; r: number | null }

/** Итог одной сделки: в плюс, в минус или в ноль (в безубыток — по настройке, 0039) */
export type Outcome = 'win' | 'loss' | 'even'
export const outcomeOf = (t: { pnl: number; even?: boolean }): Outcome => (t.even || t.pnl === 0 ? 'even' : t.pnl > 0 ? 'win' : 'loss')

const num = (v: number | string | null): number | null => {
  if (v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Только закрытые сделки, отсортированные по времени выхода. */
export function closedTrades(trades: StatTrade[]): ClosedTrade[] {
  const out: ClosedTrade[] = []
  for (const t of trades) {
    const pnl = num(t.pnl)
    if (t.exit_at === null || pnl === null) continue
    out.push({ ...t, exit_at: t.exit_at, pnl, r: num(t.r_multiple) })
  }
  return out.sort((a, b) => a.exit_at.localeCompare(b.exit_at) || a.entry_at.localeCompare(b.entry_at))
}

export type Summary = {
  closed: number
  wins: number
  losses: number
  breakeven: number
  /** 0…1, null — нет закрытых сделок */
  winrate: number | null
  totalPnl: number
  /** PnL к депозиту (доля): каждая сделка — к депозиту на её момент (0040); null — депозита нет */
  pnlPct: number | null
  avgWin: number | null
  avgLoss: number | null
  /** Σ прибылей / |Σ убытков|; Infinity — убытков нет; null — нет ни прибылей, ни убытков */
  profitFactor: number | null
  /** Матожидание — средний PnL на сделку */
  expectancy: number | null
  avgR: number | null
  /** Сколько сделок участвовало в среднем R (со стопом) */
  rCount: number
  best: number | null
  worst: number | null
  /** Макс. просадка в $ (положительное число) */
  maxDrawdown: number
  /** Макс. просадка в долях (0…1), только при заданном стартовом депозите */
  maxDrawdownPct: number | null
}

/** earnedBefore — заработано до первой из этих сделок (просадка в % — от денег на счёте); null — ещё не знаем, просадка без процента */
export function summarize(closed: ClosedTrade[], startingBalance?: number | null, flows: readonly CashFlow[] = [], earnedBefore: number | null = 0): Summary {
  let grossWin = 0
  let grossLoss = 0
  let total = 0
  let wins = 0
  let losses = 0
  let rSum = 0
  let rCount = 0
  let best: number | null = null
  let worst: number | null = null
  for (const t of closed) {
    const o = outcomeOf(t)
    total += t.pnl
    if (o === 'win') {
      wins++
      grossWin += t.pnl
    } else if (o === 'loss') {
      losses++
      grossLoss += t.pnl
    }
    if (t.r !== null) {
      rSum += t.r
      rCount++
    }
    best = best === null ? t.pnl : Math.max(best, t.pnl)
    worst = worst === null ? t.pnl : Math.min(worst, t.pnl)
  }
  const n = closed.length
  const dd = drawdown(closed, startingBalance, flows, earnedBefore)
  const path = capitalPath(closed, startingBalance, flows, earnedBefore ?? 0)
  return {
    closed: n,
    wins,
    losses,
    breakeven: n - wins - losses,
    winrate: n ? wins / n : null,
    totalPnl: total,
    pnlPct: path ? closed.reduce((sum, t, i) => sum + t.pnl / path[i].base, 0) : null,
    avgWin: wins ? grossWin / wins : null,
    avgLoss: losses ? grossLoss / losses : null,
    profitFactor: grossLoss < 0 ? grossWin / -grossLoss : grossWin > 0 ? Infinity : null,
    expectancy: n ? total / n : null,
    avgR: rCount ? rSum / rCount : null,
    rCount,
    best,
    worst,
    maxDrawdown: dd.usd,
    maxDrawdownPct: dd.pct,
  }
}

/**
 * Наибольшее падение от пика. В $ — по накопленному PnL, отсчёт с нуля (до первой сделки).
 * В % — от денег на счёте в пик: депозит + заработанное, в том числе до этого периода (earnedBefore; null — ещё не знаем, процента нет).
 * Пополнения и выводы просадкой не считаются и пик не двигают: перемножаем доходность каждой сделки (сколько стало / сколько было),
 * поэтому больше 100 % не бывает — раньше после пополнения и у месяца с прошлой прибылью выходило 200 %.
 */
export function drawdown(
  closed: ClosedTrade[],
  startingBalance?: number | null,
  flows: readonly CashFlow[] = [],
  earnedBefore: number | null = 0,
): { usd: number; pct: number | null } {
  let cum = 0
  let peak = 0
  let usd = 0
  for (const t of closed) {
    cum += t.pnl
    peak = Math.max(peak, cum)
    usd = Math.max(usd, peak - cum)
  }
  const path = earnedBefore === null ? null : capitalPath(closed, startingBalance, flows, earnedBefore)
  if (!path) return { usd, pct: null }
  let index = 1
  let top = 1
  let pct = 0
  closed.forEach((t, i) => {
    const { equity } = path[i]
    if (equity > 0) index *= Math.max(0, (equity + t.pnl) / equity)
    top = Math.max(top, index)
    pct = Math.max(pct, 1 - index / top)
  })
  return { usd, pct }
}

/** Точка кривой: n — номер сделки (0 — старт), at — время закрытия, symbol / id — для подсказки и перехода к сделке */
export type EquityPoint = {
  n: number
  at: string | null
  pnl: number
  cum: number
  /** то же в % к депозиту на момент каждой сделки (нет депозита — нет полей) */
  pnlPct?: number
  cumPct?: number
  symbol?: string
  id?: string
}

/**
 * Кривая накопленного PnL: точка 0 — старт, далее по сделке на точку.
 * В % — каждая сделка к депозиту на её момент, нарастающим итогом: пополнение уже набранные проценты не меняет
 * (раньше делили весь итог на новый депозит — после пополнения кривая «падала» с +50 % до +5 %, хотя убытка не было).
 */
export function equityCurve(closed: ClosedTrade[], startingBalance?: number | null, flows: readonly CashFlow[] = [], earnedBefore = 0): EquityPoint[] {
  const path = capitalPath(closed, startingBalance, flows, earnedBefore)
  const points: EquityPoint[] = [{ n: 0, at: null, pnl: 0, cum: 0, ...(path && { pnlPct: 0, cumPct: 0 }) }]
  let cum = 0
  let cumPct = 0
  closed.forEach((t, i) => {
    cum += t.pnl
    const pnlPct = path ? (t.pnl / path[i].base) * 100 : 0
    cumPct += pnlPct
    points.push({ n: i + 1, at: t.exit_at, pnl: t.pnl, cum, ...(path && { pnlPct, cumPct }), symbol: t.symbol, id: t.id })
  })
  return points
}

/**
 * Период максимальной просадки на кривой (тот же расчёт, что drawdown(): пик считается с нуля).
 * peak / trough / recovery — номера точек (n): пик, дно и первая точка, где капитал вернулся к пику
 * (null — ещё не вернулся). null целиком — просадки не было.
 */
export type DrawdownPeriod = { peak: number; trough: number; recovery: number | null; depth: number }

export function drawdownPeriod(points: EquityPoint[]): DrawdownPeriod | null {
  let peakI = 0
  let best = { peak: 0, trough: 0, depth: 0 }
  for (let i = 0; i < points.length; i++) {
    // >= — пик берём последний из равных: так длительность просадки честнее
    if (points[i].cum >= points[peakI].cum) peakI = i
    const depth = points[peakI].cum - points[i].cum
    if (depth > best.depth) best = { peak: peakI, trough: i, depth }
  }
  if (best.depth <= 0) return null
  let recovery: number | null = null
  for (let i = best.trough + 1; i < points.length; i++) {
    if (points[i].cum >= points[best.peak].cum) {
      recovery = points[i].n
      break
    }
  }
  return { peak: points[best.peak].n, trough: points[best.trough].n, recovery, depth: best.depth }
}

/** Средний выигрыш и средний проигрыш в R — только по сделкам со стопом (r не null). */
export function rWinLoss(closed: ClosedTrade[]): { avgWinR: number | null; avgLossR: number | null } {
  let win = 0
  let winN = 0
  let loss = 0
  let lossN = 0
  for (const t of closed) {
    if (t.r === null || t.even) continue
    if (t.r > 0) {
      win += t.r
      winN++
    } else if (t.r < 0) {
      loss += t.r
      lossN++
    }
  }
  return { avgWinR: winN ? win / winN : null, avgLossR: lossN ? loss / lossN : null }
}

export type DayPnl = { date: string; pnl: number; count: number }

/** PnL по дням закрытия (в часовом поясе пользователя). */
export function pnlByDay(closed: ClosedTrade[], timeZone: string): DayPnl[] {
  const map = new Map<string, DayPnl>()
  for (const t of closed) {
    const { date } = zonedParts(t.exit_at, timeZone)
    const d = map.get(date) ?? { date, pnl: 0, count: 0 }
    d.pnl += t.pnl
    d.count++
    map.set(date, d)
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
}

export type Group<K> = {
  key: K
  count: number
  wins: number
  winrate: number
  pnl: number
  avgR: number | null
  /** Сумма убытков (≤ 0) — для «топа ошибок» */
  lossSum: number
}

function makeGroup<K>(key: K): Group<K> & { rSum: number; rCount: number } {
  return { key, count: 0, wins: 0, winrate: 0, pnl: 0, avgR: null, lossSum: 0, rSum: 0, rCount: 0 }
}

function finish<K>(groups: Iterable<Group<K> & { rSum: number; rCount: number }>): Group<K>[] {
  return [...groups].map(({ rSum, rCount, ...g }) => ({
    ...g,
    winrate: g.count ? g.wins / g.count : 0,
    avgR: rCount ? rSum / rCount : null,
  }))
}

/** Группировка сделок по ключу. Сделка может попасть в несколько групп (теги ошибок). */
export function groupBy<K>(closed: ClosedTrade[], keysOf: (t: ClosedTrade) => K[]): Group<K>[] {
  const map = new Map<K, ReturnType<typeof makeGroup<K>>>()
  for (const t of closed) {
    for (const key of keysOf(t)) {
      let g = map.get(key)
      if (!g) {
        g = makeGroup(key)
        map.set(key, g)
      }
      g.count++
      g.pnl += t.pnl
      const o = outcomeOf(t)
      if (o === 'win') g.wins++
      if (o === 'loss') g.lossSum += t.pnl
      if (t.r !== null) {
        g.rSum += t.r
        g.rCount++
      }
    }
  }
  return finish(map.values())
}

/** Сетапы, по убыванию PnL. key null — «без сетапа». */
export const bySetup = (closed: ClosedTrade[]) => groupBy(closed, (t) => [t.setup_id]).sort((a, b) => b.pnl - a.pnl)

/** Эмоции, по убыванию PnL. key null — «не указана». */
export const byEmotion = (closed: ClosedTrade[]) => groupBy(closed, (t) => [t.emotion_id]).sort((a, b) => b.pnl - a.pnl)

/** Пары, по убыванию PnL. */
export const bySymbol = (closed: ClosedTrade[]) => groupBy(closed, (t) => [t.symbol]).sort((a, b) => b.pnl - a.pnl)

/** Long / Short — всегда обе строки, в этом порядке. */
export function bySide(closed: ClosedTrade[]): Group<Side>[] {
  const groups = groupBy(closed, (t) => [t.side])
  return (['long', 'short'] as const).map((s) => groups.find((g) => g.key === s) ?? finish([makeGroup<Side>(s)])[0])
}

/** Топ ошибок: сумма убытков сделок с тегом, самые дорогие сверху. Сделка с двумя тегами — в обоих. */
export const topMistakes = (closed: ClosedTrade[]) =>
  groupBy(closed, (t) => t.tagIds).sort((a, b) => a.lossSum - b.lossSum || b.count - a.count)

/**
 * Средний убыток по ошибке («Разбор» → «Топ ошибок»): сумма убытков сделок с этим тегом / число сделок с ним
 * (прибыльные сделки с тегом входят в число, но не в сумму). Сделок нет — null.
 */
export function avgMistakeLoss(g: { lossSum: number; count: number }): number | null {
  return g.count > 0 ? g.lossSum / g.count : null
}

/** По дням недели входа: 7 строк, Пн…Вс. */
export function byWeekday(closed: ClosedTrade[], timeZone: string): Group<number>[] {
  const groups = groupBy(closed, (t) => [zonedParts(t.entry_at, timeZone).weekday])
  return Array.from({ length: 7 }, (_, d) => groups.find((g) => g.key === d) ?? finish([makeGroup(d)])[0])
}

/** По часу входа: 24 строки, 0…23. */
export function byHour(closed: ClosedTrade[], timeZone: string): Group<number>[] {
  const groups = groupBy(closed, (t) => [zonedParts(t.entry_at, timeZone).hour])
  return Array.from({ length: 24 }, (_, h) => groups.find((g) => g.key === h) ?? finish([makeGroup(h)])[0])
}

/** «Разбор → Время суток»: группы по 3 часа входа в часовом поясе пользователя — ключ = начало (0, 3, … 21); только непустые */
export function byHourBucket(closed: ClosedTrade[], timeZone: string): Group<number>[] {
  return groupBy(closed, (t) => [Math.floor(zonedParts(t.entry_at, timeZone).hour / 3) * 3]).sort((a, b) => a.key - b.key)
}

/** Группы плеча: 1–3×, 4–10×, 11–25×, 26×+ (без плеча / спот — 1×) */
export const LEVERAGE_BUCKETS = ['1-3', '4-10', '11-25', '26+'] as const
export type LeverageBucket = (typeof LEVERAGE_BUCKETS)[number]
export function leverageBucket(leverage: number | string | null | undefined): LeverageBucket {
  const n = num(leverage ?? null) ?? 1
  return n <= 3 ? '1-3' : n <= 10 ? '4-10' : n <= 25 ? '11-25' : '26+'
}
/** «Разбор → Плечо»: только непустые группы, по порядку плеча */
export function byLeverage(closed: ClosedTrade[]): Group<LeverageBucket>[] {
  return groupBy(closed, (t) => [leverageBucket(t.leverage)]).sort((a, b) => LEVERAGE_BUCKETS.indexOf(a.key) - LEVERAGE_BUCKETS.indexOf(b.key))
}

/**
 * Строка «Итого» под таблицей «Разбора»: по всем сделкам периода (сделка с двумя тегами считается один раз).
 * mistakes — только сделки, у которых есть хоть одна ошибка (для вкладки «Ошибки»).
 */
export function groupTotal(closed: ClosedTrade[], mistakes = false): Group<'total'> {
  const list = mistakes ? closed.filter((t) => t.tagIds.length > 0) : closed
  return groupBy(list, () => ['total' as const])[0] ?? finish([makeGroup<'total'>('total')])[0]
}

export type GroupSortKey = 'pnl' | 'winrate' | 'count' | 'loss'
/** Сортировка строк «Разбора»: по PnL / винрейту / числу сделок — по убыванию; по убыткам — самые дорогие сверху */
export function sortGroups<K>(groups: Group<K>[], key: GroupSortKey, dir: 'asc' | 'desc' = 'desc'): Group<K>[] {
  const v = (g: Group<K>) => (key === 'pnl' ? g.pnl : key === 'winrate' ? g.winrate : key === 'count' ? g.count : -g.lossSum)
  const sign = dir === 'desc' ? -1 : 1
  return [...groups].sort((a, b) => sign * (v(a) - v(b)) || b.count - a.count)
}

/**
 * Прореживание кривой PnL для графика: не больше ~max точек, но пики и провалы сохраняются
 * (в каждой «корзине» берём минимум и максимум), первая и последняя точки — всегда.
 */
export function downsampleEquity(points: EquityPoint[], max = 400): EquityPoint[] {
  if (points.length <= max) return points
  const size = Math.ceil((points.length - 2) / Math.max(1, Math.floor((max - 2) / 2)))
  const out: EquityPoint[] = [points[0]]
  for (let i = 1; i < points.length - 1; i += size) {
    const chunk = points.slice(i, Math.min(i + size, points.length - 1))
    let lo = chunk[0]
    let hi = chunk[0]
    for (const p of chunk) {
      if (p.cum < lo.cum) lo = p
      if (p.cum > hi.cum) hi = p
    }
    if (lo === hi) out.push(lo)
    else out.push(...(lo.n < hi.n ? [lo, hi] : [hi, lo]))
  }
  out.push(points[points.length - 1])
  return out
}

export type BarUnit = 'day' | 'week' | 'month'

/** Понедельник недели для даты YYYY-MM-DD */
function weekStart(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/** Если дней слишком много для графика — складываем по неделям, а если и их много — по месяцам. */
export function pnlBars(days: DayPnl[], maxBars = 120): { unit: BarUnit; bars: DayPnl[] } {
  if (days.length <= maxBars) return { unit: 'day', bars: days }
  const group = (keyOf: (d: string) => string) => {
    const map = new Map<string, DayPnl>()
    for (const d of days) {
      const key = keyOf(d.date)
      const b = map.get(key) ?? { date: key, pnl: 0, count: 0 }
      b.pnl += d.pnl
      b.count += d.count
      map.set(key, b)
    }
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
  }
  const weeks = group(weekStart)
  if (weeks.length <= maxBars) return { unit: 'week', bars: weeks }
  return { unit: 'month', bars: group((d) => `${d.slice(0, 7)}-01`) }
}

/**
 * В какой столбик «PnL по дням / неделям / месяцам» попадает день (YYYY-MM-DD): столбик подписан датой начала дня / недели / месяца,
 * значит нужен последний столбик с датой ≤ дня. Для связи «наведение на кривую капитала → подсветка столбика».
 */
export function barFor(bars: { date: string }[], date: string): string | null {
  let found: string | null = null
  for (const b of bars) {
    if (b.date <= date) found = b.date
    else break
  }
  return found
}

export type RecentForm = {
  /** последние n сделок по порядку закрытия, самая новая — последней */
  items: Outcome[]
  wins: number
  losses: number
  even: number
  /** текущая серия подряд с конца (сделки в ноль серию не прерывают и не считаются); null — серии нет */
  streak: { kind: 'win' | 'loss'; length: number } | null
}

/** «Форма» за последние n сделок: сколько побед и поражений, без сумм. Порядок — как на кривой капитала. */
export function recentForm(closed: { pnl: number; even?: boolean }[], n: number): RecentForm {
  const items: Outcome[] = closed.slice(-n).map(outcomeOf)
  let streak: RecentForm['streak'] = null
  for (let i = closed.length - 1; i >= 0; i--) {
    const kind = outcomeOf(closed[i])
    if (kind === 'even') continue
    if (!streak) streak = { kind, length: 1 }
    else if (streak.kind === kind) streak.length++
    else break
  }
  return {
    items,
    wins: items.filter((o) => o === 'win').length,
    losses: items.filter((o) => o === 'loss').length,
    even: items.filter((o) => o === 'even').length,
    streak,
  }
}
