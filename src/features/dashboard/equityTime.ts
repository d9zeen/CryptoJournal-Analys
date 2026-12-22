/** Время точек кривой капитала — для оси дат и подсказок. */
import { getLang, intlLocale } from '@/lib/locale'
import type { EquityPoint } from '@/lib/calc/stats'
import { displayTimeZone, dtf, formatPercent, formatPnl } from '@/lib/format'

export type EquityUnit = 'usd' | 'pct'

/** Капитал на момент (0040: депозит + пополнения − выводы до этого времени); at = null — старт / сейчас */
export type CapitalFn = (at: string | null) => number | null

/** Значение в выбранных единицах: $ или % от вложенного капитала на момент точки (число — один депозит на всё время) */
export const inUnit = (v: number, unit: EquityUnit, balance: number | CapitalFn | null, at: string | null = null) => {
  if (unit !== 'pct' || !balance) return v
  const base = typeof balance === 'function' ? balance(at) : balance
  return base ? (v / base) * 100 : v
}

/** +1 234,56 $ / +12,3 % */
export function formatUnit(v: number, unit: EquityUnit): string {
  if (unit === 'usd') return formatPnl(v)
  const s = formatPercent(Math.abs(v) / 100)
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s
}

export type TimedPoint = EquityPoint & { t: number }

/**
 * Каждой точке — время закрытия сделки (мс). Старт (n = 0, at = null) ставим чуть раньше первой сделки,
 * чтобы кривая начиналась с нуля плавно, а не вертикальным скачком у левого края.
 */
export function withTime(points: EquityPoint[]): TimedPoint[] {
  const times = points.map((p) => (p.at ? Date.parse(p.at) : Number.NaN))
  const known = times.filter((x) => !Number.isNaN(x))
  const first = known.length ? Math.min(...known) : Date.now()
  const last = known.length ? Math.max(...known) : first
  const lead = Math.max((last - first) * 0.004, 3_600_000)
  return points.map((p, i) => ({ ...p, t: Number.isNaN(times[i]) ? first - lead : times[i] }))
}

/** Добавить в прореженную кривую нужные точки (пик и дно просадки), если прореживание их выкинуло. */
export function withPoints(down: EquityPoint[], full: EquityPoint[], ns: number[]): EquityPoint[] {
  const have = new Set(down.map((p) => p.n))
  const extra = ns.filter((n) => !have.has(n) && full[n]).map((n) => full[n])
  return extra.length ? [...down, ...extra].sort((a, b) => a.n - b.n) : down
}

/** Как подписывать даты на оси: день и месяц; данные в разных годах — с годом; дольше ~4 месяцев в разных годах — месяц и год */
export type DateStyle = 'day' | 'dayYear' | 'month'

/** Стиль подписей по всему диапазону точек (аудит 04.12.2026: кривая за 2 года показывала «03.11» без года) */
export function dateStyle(times: number[]): DateStyle {
  const known = times.filter(Number.isFinite)
  if (known.length < 2) return 'day'
  const a = Math.min(...known)
  const b = Math.max(...known)
  const year = (ms: number) => dtf('en-US', { year: 'numeric', timeZone: displayTimeZone() }).format(ms)
  if (year(a) === year(b)) return 'day'
  return b - a > 120 * 86_400_000 ? 'month' : 'dayYear'
}

/**
 * 03.11 (ru) · Nov 3 (en) — как подписи «PnL по дням»; с годом — 03.11.25 / Nov 3, 2025; месяц — 11.2025 / Nov 2025.
 * Дата — в поясе профиля (как дни календаря), а не браузера.
 */
export function shortDate(ms: number, style: DateStyle = 'day'): string {
  const en = getLang() === 'en'
  const opts: Intl.DateTimeFormatOptions =
    style === 'month'
      ? en
        ? { month: 'short', year: 'numeric' }
        : { month: '2-digit', year: 'numeric' }
      : style === 'dayYear'
        ? en
          ? { month: 'short', day: 'numeric', year: 'numeric' }
          : { day: '2-digit', month: '2-digit', year: '2-digit' }
        : en
          ? { month: 'short', day: 'numeric' }
          : { day: '2-digit', month: '2-digit' }
  return dtf(intlLocale(), { ...opts, timeZone: displayTimeZone() }).format(ms)
}

/** 3 ноября (в поясе профиля) */
export function longDate(ms: number): string {
  return dtf(intlLocale(), { day: 'numeric', month: 'long', timeZone: displayTimeZone() }).format(ms)
}

/** Сколько полных дней между двумя моментами */
export function daysBetween(a: number, b: number): number {
  return Math.max(0, Math.round((b - a) / 86_400_000))
}
