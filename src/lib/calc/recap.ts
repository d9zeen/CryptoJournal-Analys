/**
 * «Итоги месяца» (владелец 12.12.2026: «ежемесячная выжимка — по их проёбам, по их плюсам»).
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

export type MonthRecap = {
  month: string
  summary: Summary
  /** прошлый месяц для сравнения; сделок не было — null */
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

const lossOf = (list: { pnl: number; even?: boolean }[]) => list.reduce((s, t) => s + (outcomeOf(t) === 'loss' ? t.pnl : 0), 0)

/**
 * Итоги месяца. trades — все закрытые сделки (порядок не важен); берём месяц month и прошлый для сравнения.
 * Сделок за месяц нет — null.
 */
export function monthRecap(trades: RecapTrade[], month: string, timeZone: string): MonthRecap | null {
  const sorted = [...trades].sort((a, b) => a.exit_at.localeCompare(b.exit_at) || a.entry_at.localeCompare(b.entry_at))
  const list = sorted.filter((t) => monthOf(t.exit_at, timeZone) === month)
  if (!list.length) return null
  const prevKey = prevMonth(month)
  const prevList = sorted.filter((t) => monthOf(t.exit_at, timeZone) === prevKey)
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
    month,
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
  const [y, m] = month.split('-').map(Number)
  const len = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const byDay = new Map<string, { pnl: number; count: number }>()
  for (const t of trades) {
    const date = zonedParts(t.exit_at, timeZone).date
    if (date.slice(0, 7) !== month) continue
    const d = byDay.get(date) ?? { pnl: 0, count: 0 }
    d.pnl += t.pnl
    d.count += 1
    byDay.set(date, d)
  }
  let cum = 0
  return Array.from({ length: len }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, '0')}`
    const d = byDay.get(date) ?? { pnl: 0, count: 0 }
    cum += d.pnl
    return { date, pnl: d.pnl, count: d.count, cum }
  })
}
