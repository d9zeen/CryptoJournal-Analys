/**
 * Форматирование чисел и дат для интерфейса — по языку (src/lib/locale.ts):
 * en — $1,234.56, Nov 3; ru — 1 234,56 $, 03.11.
 */
import { getLang, intlLocale } from './locale'
import { amountsHidden } from './privacy'

/** Intl.NumberFormat с кэшем по языку и настройкам — не создавать заново на каждое число */
const cache = new Map<string, Intl.NumberFormat>()
function nf(opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const locale = intlLocale()
  const key = locale + JSON.stringify(opts)
  let f = cache.get(key)
  if (!f) cache.set(key, (f = new Intl.NumberFormat(locale, opts)))
  return f
}
const usd = () => nf({ style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** То, что после округления до digits знаков — ноль, считаем нулём: никаких «−0,00 $» и «-0 %» */
const zeroed = (n: number, digits: number) => (Math.round(Math.abs(n) * 10 ** digits) === 0 ? 0 : n)

/** Intl пишет минус дефисом «-» — в интерфейсе настоящий минус «−» (аудит 04.12.2026: «−630 %» и «-1,3 млн $» рядом) */
const minus = (s: string) => s.replace(/-/g, '\u2212')

/**
 * Часовой пояс для показа дат и времени — пояс из профиля (lib/useTimeZone ставит его, когда профиль загрузился),
 * иначе — браузера. Тот же пояс, что у дней в календаре и «Статистике»: время сделки и её день не расходятся.
 */
let displayTz: string | undefined
export function setDisplayTimeZone(tz: string | undefined): void {
  displayTz = tz || undefined
}
export const displayTimeZone = () => displayTz

/** «Скрыть суммы» (lib/privacy.ts): вместо числа — точки, знак доллара там же, где в формате языка (•••• $ · $••••) */
export const HIDDEN = '••••'
function masked(sign = ''): string {
  const prefix = usd().formatToParts(1)[0]?.type === 'currency'
  return prefix ? `${sign}$${HIDDEN}` : `${sign}${HIDDEN}\u00a0$`
}

/** Цена тарифа: ровная — без копеек ($12 · 12 $), иначе с центами ($10.17 · 10,17 $). «Скрыть суммы» не прячет — это не деньги пользователя */
export function formatPlanPrice(n: number): string {
  const d = Number.isInteger(n) ? 0 : 2
  return nf({ style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d }).format(n)
}

/** 1 234,56 $ (ru) · $1,234.56 (en) */
export function formatUsd(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  return amountsHidden() ? masked() : minus(usd().format(zeroed(n, 2)))
}

/** Количество монет (портфель): при «скрыть суммы» — точки, иначе по нему сумма считается в уме */
export function formatAmount(n: number | null | undefined, maxDigits = 8): string {
  if (n === null || n === undefined) return '—'
  return amountsHidden() ? HIDDEN : formatNumber(n, maxDigits)
}

/** Цена монеты в $: от 1 $ — с центами (95 000,00 $), дешевле — 4 значащими цифрами (0,00001234 $) */
export function formatUsdPrice(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  if (Math.abs(n) >= 1) return minus(usd().format(n))
  return minus(nf({ style: 'currency', currency: 'USD', maximumSignificantDigits: 4 }).format(n))
}

/** +1 234,56 $ / −12,00 $ */
export function formatPnl(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  const v = zeroed(n, 2)
  if (amountsHidden()) return masked(v > 0 ? '+' : v < 0 ? '−' : '')
  const s = usd().format(Math.abs(v))
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s
}

/**
 * Короткая сумма для тесных мест (клетка дня в календаре): без копеек — +215 $ / +$215;
 * от 10 000 — тысячами с одним знаком: +12,4K $ / +$12.4K; от миллиона — +1,2M $. Полная сумма — в подсказке.
 */
export function formatPnlShort(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  const abs = Math.abs(n)
  const sign = Math.round(abs) === 0 ? '' : n > 0 ? '+' : '−'
  if (amountsHidden()) return masked(sign)
  let num: string
  if (abs < 9999.5) num = nf({ maximumFractionDigits: 0 }).format(Math.round(abs))
  else if (abs < 999_950) num = `${nf({ maximumFractionDigits: 1 }).format(Math.round(abs / 100) / 10)}K`
  else num = `${nf({ maximumFractionDigits: 1 }).format(Math.round(abs / 100_000) / 10)}M`
  // где стоит знак доллара — как в формате языка (en: $215, ru: 215 $)
  const parts = usd().formatToParts(1)
  const cur = parts.find((p) => p.type === 'currency')?.value ?? '$'
  const prefix = parts[0]?.type === 'currency'
  return sign + (prefix ? `${cur}${num}` : `${num}\u00a0${cur}`)
}

/** Цена: до 8 знаков, без лишних нулей. */
export function formatPrice(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  const abs = Math.abs(n)
  // дешёвые монеты (PEPE, SHIB): считаем значащие цифры, а не знаки после запятой — иначе 0,0000012345 → 0,00000123
  if (abs > 0 && abs < 1) return nf({ maximumSignificantDigits: 6 }).format(n)
  return nf({ maximumFractionDigits: abs >= 1000 ? 2 : 4 }).format(n)
}

export function formatNumber(n: number | null | undefined, maxDigits = 2): string {
  if (n === null || n === undefined) return '—'
  return minus(nf({ maximumFractionDigits: maxDigits }).format(zeroed(n, maxDigits)))
}

/**
 * Форматтер дат из кэша: new Intl.DateTimeFormat — дорогой (аудит 04.12.2026: «Статистика» на 1500 сделках создавала его на каждую дату).
 * Ключ — язык + настройки (в том числе пояс)
 */
const dtfCache = new Map<string, Intl.DateTimeFormat>()
export function dtf(locale: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + JSON.stringify(opts)
  let f = dtfCache.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, opts)
    dtfCache.set(key, f)
  }
  return f
}

/** +1,25R */
export function formatR(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  const v = zeroed(n, 2)
  const s = nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(v))
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${s}R`
}

/** 03.11.2026, 14:05 (в часовом поясе пользователя — displayTimeZone) */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return dtf(intlLocale(), { dateStyle: 'short', timeStyle: 'short', timeZone: displayTz }).format(new Date(iso))
}

/**
 * Сколько длилась сделка: «45 мин», «4 ч 12 мин», «3 д 2 ч» (en: «45 min», «4 h 12 min», «3 d 2 h»).
 * Меньше минуты — «< 1 мин»; от суток — дни и часы (минуты уже не важны); null — открытая сделка («—»).
 */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  const en = getLang() === 'en'
  // число и единица — неразрывным пробелом: «5» и «ч» не расходятся по строкам в карточке телефона (аудит 04.12.2026)
  const u = en ? { d: '\u00a0d', h: '\u00a0h', m: '\u00a0min', lt: '<\u00a01\u00a0min' } : { d: '\u00a0д', h: '\u00a0ч', m: '\u00a0мин', lt: '<\u00a01\u00a0мин' }
  const min = Math.floor(ms / 60_000)
  if (min < 1) return u.lt
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  if (d > 0) return h ? `${d}${u.d} ${h}${u.h}` : `${d}${u.d}`
  if (h > 0) return m ? `${h}${u.h} ${m}${u.m}` : `${h}${u.h}`
  return `${m}${u.m}`
}

/** Только время 14:05 (ru) / 2:05 PM (en) — в часовом поясе пользователя (профиль) */
export function formatTimeIn(iso: string, timeZone: string): string {
  return dtf(intlLocale(), { timeZone, timeStyle: 'short' }).format(new Date(iso))
}

/** Дата без времени: 12.12.2026 (в часовом поясе пользователя) */
export function formatDateShort(d: Date | string): string {
  // en: «Dec 9, 2026», а не «12/9/26» (американский порядок путает: 12 сентября или 9 декабря?); ru — 09.12.2026 (аудит 04.12.2026)
  const opts: Intl.DateTimeFormatOptions = getLang() === 'en' ? { dateStyle: 'medium' } : { day: '2-digit', month: '2-digit', year: 'numeric' }
  return dtf(intlLocale(), { ...opts, timeZone: displayTz }).format(typeof d === 'string' ? new Date(d) : d)
}

/** ISO → значение для <input type="datetime-local"> — время в поясе пользователя (как в списке и календаре) */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (!displayTz) {
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  const p = Object.fromEntries(
    dtf('en-US', { timeZone: displayTz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  )
  return `${p.year}-${p.month}-${p.day}T${String(Number(p.hour) % 24).padStart(2, '0')}:${p.minute}`
}

/** <input type="datetime-local"> (время в поясе пользователя) → ISO (UTC) */
export function localInputToIso(value: string): string | null {
  if (!value) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value)
  if (!displayTz || !m) {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  // местное время пояса → UTC: полночь дня в поясе + часы и минуты (смещение пояса — на этот момент)
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]))
  const guess = wall - tzOffset(wall, displayTz)
  const t = wall - tzOffset(guess, displayTz)
  return new Date(t).toISOString()
}

/** Смещение пояса в момент t (местное − UTC), мс */
function tzOffset(t: number, timeZone: string): number {
  const p = Object.fromEntries(
    dtf('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value]),
  )
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second)) - Math.floor(t / 1000) * 1000
}

/** Класс цвета для PnL */
export function pnlClass(n: number | null | undefined): string {
  if (n === null || n === undefined || n === 0) return 'text-muted'
  return n > 0 ? 'text-profit' : 'text-loss'
}

/** Цвет PnL сделки: в безубыток по настройке (0039) — серый, как ноль; доли цента пишутся «0,00 $» — и цвет как у нуля */
export const tradePnlClass = (t: { pnl: number | null; even?: boolean }): string => pnlClass(t.even || (t.pnl !== null && Math.abs(t.pnl) < 0.005) ? 0 : t.pnl)

/** 0.523 → 52,3 % */
export function formatPercent(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined) return '—'
  return minus(nf({ style: 'percent', maximumFractionDigits: digits }).format(zeroed(n, digits + 2)))
}

/** Profit factor: 1,85 · ∞ · — */
export function formatRatio(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  if (n === Infinity) return '∞'
  return minus(nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(zeroed(n, 2)))
}

/** Короткая сумма для осей графиков: 1,2 тыс. $ (ru) · $1.2K (en) */
export function formatUsdShort(n: number): string {
  if (amountsHidden()) return masked()
  return minus(nf({ style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(zeroed(n, 2)))
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** YYYY-MM-DD → 03.11 (ru) · Nov 3 (en) */
export function formatDayShort(date: string): string {
  const [, m, d] = date.split('-')
  return getLang() === 'en' ? `${MONTHS_EN[Number(m) - 1]} ${Number(d)}` : `${d}.${m}`
}

/** YYYY-MM-DD → 03.11.2026 (ru) · Nov 3, 2026 (en) */
export function formatDay(date: string): string {
  const [y, m, d] = date.split('-')
  return getLang() === 'en' ? `${MONTHS_EN[Number(m) - 1]} ${Number(d)}, ${y}` : `${d}.${m}.${y}`
}
