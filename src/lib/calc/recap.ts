/**
 * «Итоги месяца» (владелец 12.12.2026: «ежемесячная выжимка — по их проёбам, по их плюсам») и «Итоги года» (23.12.2026: yearRecap).
 * Всё — по закрытым сделкам, месяц — по дню закрытия в часовом поясе пользователя (как календарь).
 * Показывается только на сайте; Basic видит итог и одну ошибку, остальное — Pro / Pro Plus.
 */
import type { Side } from './trade'
import { bySetup, bySide, bySymbol, byEmotion, outcomeOf, pnlByDay, summarize, topMistakes, type ClosedTrade, type DayPnl, type Group, type Summary } from './stats'
import { zonedParts } from '@/lib/tz'

/** Сделка выжимки: закрытая + был ли стоп (сделки без стопа считаем отдельно) */
export type RecapTrade = ClosedTrade & { hasStop: boolean }

/** 'YYYY-MM' — месяц закрытия сделки в поясе пользователя */
export const monthOf = (iso: string, timeZone: string) => zonedParts(iso, timeZone).date.slice(0, 7)

/** Предыдущий месяц: '2026-01' → '2025-12' */
export function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** Следующий месяц: '2026-12' → '2027-01' */
export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** Месяц, итоги которого показываем сегодня: прошлый целиком закрытый месяц */
export function lastFullMonth(today: string): string {
  return prevMonth(today.slice(0, 7))
}

export type Streak = { len: number; pnl: number }

/** Самая длинная серия подряд в плюс (sign 1) или в минус (−1) по порядку закрытия; при равной длине — дороже / прибыльнее */
export function longestStreak(closed: { pnl: number; even?: boolean }[], sign: 1 | -1): Streak | null {
  let best: Streak | null = null
  let cur: Streak = { len: 0, pnl: 0 }
  for (const t of closed) {
    if (outcomeOf(t) === (sign === 1 ? 'win' : 'loss')) {
      cur = { len: cur.len + 1, pnl: cur.pnl + t.pnl }
      if (!best || cur.len > best.len || (cur.len === best.len && Math.abs(cur.pnl) > Math.abs(best.pnl))) best = cur
    } else cur = { len: 0, pnl: 0 }
  }
  return best
}

/** Вывод одной строкой — самое полезное, что можно сказать по месяцу */
export type RecapInsight =
  | { kind: 'mistake'; key: string; amount: number }
  | { kind: 'noStop'; count: number; amount: number }
  | { kind: 'setup'; key: string; pnl: number }
  | { kind: 'side'; side: Side; pnl: number }

/** Выжимка периода: месяц и год считаются одинаково */
export type PeriodRecap = {
  summary: Summary
  /** прошлый такой же период для сравнения; сделок не было — null */
  prev: { pnl: number; count: number; winrate: number | null } | null
  tradedDays: number
  bestTrade: RecapTrade | null
  worstTrade: RecapTrade | null
  bestDay: DayPnl | null
  worstDay: DayPnl | null
  /** самый прибыльный сетап (только если в плюсе и назначен) */
  topSetup: Group<string> | null
  bestPair: Group<string> | null
  worstPair: Group<string> | null
  sides: Group<Side>[]
  /** самая дорогая ошибка (сумма убытков сделок с тегом) */
  mistake: Group<string> | null
  /** самая частая ошибка (больше всего сделок с тегом; поровну — дороже) */
  frequentMistake: Group<string> | null
  /** сколько сделок с ошибками и во что обошлись их убытки (сделка с двумя тегами — один раз) */
  mistakesTotal: { count: number; loss: number }
  /** сделки без стопа: сколько и сумма их убытков */
  noStop: { count: number; loss: number }
  lossStreak: Streak | null
  winStreak: Streak | null
  /** эмоция, с которой больше всего потеряно (PnL группы < 0) */
  worstEmotion: Group<string> | null
  insight: RecapInsight | null
}
export type MonthRecap = PeriodRecap & { month: string }

const lossOf = (list: { pnl: number; even?: boolean }[]) => list.reduce((s, t) => s + (outcomeOf(t) === 'loss' ? t.pnl : 0), 0)

/**
 * Итоги месяца. trades — все закрытые сделки (порядок не важен); берём месяц month и прошлый для сравнения.
 * Сделок за месяц нет — null.
 */
export function monthRecap(trades: RecapTrade[], month: string, timeZone: string): MonthRecap | null {
  const sorted = byExit(trades)
  const prevKey = prevMonth(month)
  const recap = recapOf(
    sorted.filter((t) => monthOf(t.exit_at, timeZone) === month),
    sorted.filter((t) => monthOf(t.exit_at, timeZone) === prevKey),
    timeZone,
  )
  return recap && { month, ...recap }
}

const byExit = (trades: RecapTrade[]) => [...trades].sort((a, b) => a.exit_at.localeCompare(b.exit_at) || a.entry_at.localeCompare(b.entry_at))

/** Выжимка сделок периода (по порядку закрытия); prevList — прошлый такой же период. Сделок нет — null */
function recapOf(list: RecapTrade[], prevList: RecapTrade[], timeZone: string): PeriodRecap | null {
  if (!list.length) return null
  const summary = summarize(list)
  const prevSum = prevList.length ? summarize(prevList) : null

  const days = pnlByDay(list, timeZone)
  const bestDay = days.reduce<DayPnl | null>((b, d) => (d.pnl > 0 && (!b || d.pnl > b.pnl) ? d : b), null)
  const worstDay = days.reduce<DayPnl | null>((b, d) => (d.pnl < 0 && (!b || d.pnl < b.pnl) ? d : b), null)
  const bestTrade = list.reduce<RecapTrade | null>((b, t) => (t.pnl > 0 && (!b || t.pnl > b.pnl) ? t : b), null)
  const worstTrade = list.reduce<RecapTrade | null>((b, t) => (t.pnl < 0 && (!b || t.pnl < b.pnl) ? t : b), null)

  const setups = bySetup(list).filter((g): g is Group<string> => g.key !== null)
  const topSetup = setups[0] && setups[0].pnl > 0 ? setups[0] : null
  const pairs = bySymbol(list)
  const bestPair = pairs[0] && pairs[0].pnl > 0 ? pairs[0] : null
  const last = pairs[pairs.length - 1]
  const worstPair = last && last.pnl < 0 ? last : null
  const sides = bySide(list)

  const mistakes = topMistakes(list)
  const mistake = mistakes[0] && mistakes[0].lossSum < 0 ? mistakes[0] : null
  const frequentMistake = [...mistakes].sort((a, b) => b.count - a.count || a.lossSum - b.lossSum)[0] ?? null
  const withMistakes = list.filter((t) => t.tagIds.length > 0)
  const noStopList = list.filter((t) => !t.hasStop)
  const emotions = byEmotion(list).filter((g): g is Group<string> => g.key !== null)
  const lowEmotion = emotions[emotions.length - 1]
  const worstEmotion = lowEmotion && lowEmotion.pnl < 0 ? lowEmotion : null

  const noStop = { count: noStopList.length, loss: lossOf(noStopList) }
  // Вывод: дорогая ошибка → убытки без стопа → лучший сетап → сторона, которая кормит месяц
  let insight: RecapInsight | null = null
  if (mistake) insight = { kind: 'mistake', key: mistake.key, amount: -mistake.lossSum }
  else if (noStop.loss < 0) insight = { kind: 'noStop', count: noStop.count, amount: -noStop.loss }
  else if (topSetup) insight = { kind: 'setup', key: topSetup.key, pnl: topSetup.pnl }
  else {
    const side = [...sides].filter((g) => g.count > 0).sort((a, b) => b.pnl - a.pnl)[0]
    if (side && side.pnl > 0) insight = { kind: 'side', side: side.key, pnl: side.pnl }
  }

  return {
    summary,
    prev: prevSum ? { pnl: prevSum.totalPnl, count: prevSum.closed, winrate: prevSum.winrate } : null,
    tradedDays: days.length,
    bestTrade,
    worstTrade,
    bestDay,
    worstDay,
    topSetup,
    bestPair,
    worstPair,
    sides,
    mistake,
    frequentMistake,
    mistakesTotal: { count: withMistakes.length, loss: lossOf(withMistakes) },
    noStop,
    lossStreak: longestStreak(list, -1),
    winStreak: longestStreak(list, 1),
    worstEmotion,
    insight,
  }
}

/** Месяцы, за которые есть итоги (были закрытые сделки), новые первыми; текущий незакрытый месяц не берём */
export function recapMonths(trades: { exit_at: string }[], timeZone: string, today: string): string[] {
  const current = today.slice(0, 7)
  const set = new Set(trades.map((t) => monthOf(t.exit_at, timeZone)).filter((m) => m < current))
  return [...set].sort().reverse()
}

/** День месяца для заставки «Итогов» (кривая по дням): итог дня, сделок и накопленный итог к концу дня */
export type RecapDay = { date: string; pnl: number; count: number; cum: number }

/**
 * Все календарные дни месяца по порядку (и пустые — кривая идёт ровно по оси времени), день — по закрытию в поясе пользователя.
 * Сделки других месяцев не берём.
 */
export function monthDays(trades: { exit_at: string; pnl: number }[], month: string, timeZone: string): RecapDay[] {
  return daysOf(trades, datesOf(month), timeZone)
}

/** Все даты месяца 'YYYY-MM-DD' */
function datesOf(month: string): string[] {
  const [y, m] = month.split('-').map(Number)
  const len = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: len }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

function daysOf(trades: { exit_at: string; pnl: number }[], dates: string[], timeZone: string): RecapDay[] {
  const wanted = new Set(dates)
  const byDay = new Map<string, { pnl: number; count: number }>()
  for (const t of trades) {
    const date = zonedParts(t.exit_at, timeZone).date
    if (!wanted.has(date)) continue
    const d = byDay.get(date) ?? { pnl: 0, count: 0 }
    d.pnl += t.pnl
    d.count += 1
    byDay.set(date, d)
  }
  let cum = 0
  return dates.map((date) => {
    const d = byDay.get(date) ?? { pnl: 0, count: 0 }
    cum += d.pnl
    return { date, pnl: d.pnl, count: d.count, cum }
  })
}

/** Месяц в «Итогах года»: итог, сколько сделок, винрейт (безубыток не считаем), индексы первого и последнего дня в days */
export type YearMonth = { month: string; pnl: number; count: number; winrate: number | null; from: number; to: number }

export type YearRecap = PeriodRecap & {
  /** 'YYYY' */
  year: string
  /** от первого месяца со сделками до декабря (идущий год — до нынешнего месяца): новичку не рисуем полгода пустоты */
  months: YearMonth[]
  /** дни этих месяцев, у идущего года — до сегодня */
  days: RecapDay[]
  bestMonth: YearMonth | null
  worstMonth: YearMonth | null
  /** в скольких месяцах из торговавшихся итог в плюс */
  monthsUp: number
  monthsTraded: number
  /** монета, которой торговали чаще всего (поровну — где больше заработано) */
  favorite: Group<string> | null
}

/** Год, итоги которого пора показывать: 31 декабря — этот, весь январь — прошлый, в остальное время null (владелец 23.12.2026) */
export function yearSeason(today: string): string | null {
  if (today.slice(5) === '12-31') return today.slice(0, 4)
  if (today.slice(5, 7) === '01') return String(Number(today.slice(0, 4)) - 1)
  return null
}

/** Итоги года: trades — закрытые сделки этого и прошлого года (для сравнения), today — 'YYYY-MM-DD' в поясе пользователя. Сделок за год нет — null */
export function yearRecap(trades: RecapTrade[], year: string, timeZone: string, today: string): YearRecap | null {
  const sorted = byExit(trades)
  const yearOf = (t: RecapTrade) => monthOf(t.exit_at, timeZone).slice(0, 4)
  const list = sorted.filter((t) => yearOf(t) === year)
  const before = String(Number(year) - 1)
  const recap = recapOf(list, sorted.filter((t) => yearOf(t) === before), timeZone)
  if (!recap) return null

  const byMonth = new Map<string, RecapTrade[]>()
  for (const t of list) {
    const m = monthOf(t.exit_at, timeZone)
    byMonth.set(m, [...(byMonth.get(m) ?? []), t])
  }
  const lastTrade = monthOf(list[list.length - 1].exit_at, timeZone)
  const last = today.slice(0, 4) === year && today.slice(0, 7) > lastTrade ? today.slice(0, 7) : today.slice(0, 4) === year ? lastTrade : `${year}-12`
  const keys: string[] = []
  for (let m = monthOf(list[0].exit_at, timeZone); m <= last; m = nextMonth(m)) keys.push(m)

  const lastDay = zonedParts(list[list.length - 1].exit_at, timeZone).date
  const until = today.slice(0, 4) === year ? (today > lastDay ? today : lastDay) : `${year}-12-31`
  const days = daysOf(list, keys.flatMap(datesOf).filter((d) => d <= until), timeZone)
  const months = keys.map((month): YearMonth => {
    const own = byMonth.get(month) ?? []
    const from = days.findIndex((d) => d.date.startsWith(month))
    const to = from + days.filter((d) => d.date.startsWith(month)).length - 1
    const s = own.length ? summarize(own) : null
    return { month, pnl: s?.totalPnl ?? 0, count: own.length, winrate: s?.winrate ?? null, from, to }
  })
  const traded = months.filter((m) => m.count > 0)
  return {
    ...recap,
    year,
    months,
    days,
    bestMonth: traded.reduce<YearMonth | null>((b, m) => (m.pnl > 0 && (!b || m.pnl > b.pnl) ? m : b), null),
    worstMonth: traded.reduce<YearMonth | null>((b, m) => (m.pnl < 0 && (!b || m.pnl < b.pnl) ? m : b), null),
    monthsUp: traded.filter((m) => m.pnl > 0).length,
    monthsTraded: traded.length,
    favorite: [...bySymbol(list)].sort((a, b) => b.count - a.count || b.pnl - a.pnl)[0] ?? null,
  }
}
