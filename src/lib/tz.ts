/** Разбор момента времени (UTC) на части в часовом поясе пользователя. */
export type ZonedParts = {
  /** YYYY-MM-DD в поясе пользователя */
  date: string
  /** 0–23 */
  hour: number
  /** 0 = понедельник … 6 = воскресенье */
  weekday: number
}

const WEEKDAYS: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }
const cache = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = cache.get(timeZone)
  if (!f) {
    const opts: Intl.DateTimeFormatOptions = {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    }
    try {
      f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone })
    } catch {
      // неизвестный пояс — считаем в UTC, чтобы не падать
      f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' })
    }
    cache.set(timeZone, f)
  }
  return f
}

/** уже разобранные моменты: одни и те же сделки разбираются много раз (дни, календарь, подсветка) — formatToParts дорогой */
const partsMemo = new Map<string, ZonedParts>()
const MEMO_MAX = 50_000

export function zonedParts(iso: string, timeZone: string): ZonedParts {
  const key = timeZone + '|' + iso
  const hit = partsMemo.get(key)
  if (hit) return hit
  const parts = formatterFor(timeZone).formatToParts(new Date(iso))
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  const out = {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')) % 24,
    weekday: WEEKDAYS[get('weekday')] ?? 0,
  }
  if (partsMemo.size >= MEMO_MAX) partsMemo.clear()
  partsMemo.set(key, out)
  return out
}

/** Часовой пояс браузера — запасной вариант, если в профиле пусто. */
let browserTz: string | null = null
export function browserTimeZone(): string {
  // один раз: Intl.DateTimeFormat() — дорогой, а зовут его на каждую строку и отрисовку (аудит 04.12.2026)
  browserTz ??= Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  return browserTz
}

/** Сдвиг пояса в момент t: местное время пояса минус UTC, мс */
function offsetMs(t: number, timeZone: string): number {
  let f = offsetCache.get(timeZone)
  if (!f) {
    const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }
    try {
      f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone })
    } catch {
      f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' })
    }
    offsetCache.set(timeZone, f)
  }
  // сдвиг пояса меняется только при переходе на летнее / зимнее время (на границе 15 минут) — внутри 15 минут берём из памяти
  const key = timeZone + '|' + Math.floor(t / 900_000)
  const hit = offsetMemo.get(key)
  if (hit !== undefined) return hit
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]))
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second))
  const off = wall - Math.floor(t / 1000) * 1000
  // секунды t не важны для сдвига; округлили до секунды — сдвиг кратен минуте
  const clean = Math.round(off / 60_000) * 60_000
  if (offsetMemo.size >= MEMO_MAX) offsetMemo.clear()
  offsetMemo.set(key, clean)
  return clean
}
const offsetCache = new Map<string, Intl.DateTimeFormat>()
const offsetMemo = new Map<string, number>()

/**
 * Полночь дня 'YYYY-MM-DD' в поясе пользователя → момент (UTC).
 * Границы «этой недели», «этого месяца», своего диапазона и «дня из календаря» — по тому же поясу, что и сами дни
 * (zonedParts): иначе сделка около полуночи попадала бы в календаре в один день, а в списке и «Статистике» — в другой.
 */
export function zonedMidnight(day: string, timeZone: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  const guess = Date.UTC(y, m - 1, d)
  const first = guess - offsetMs(guess, timeZone)
  // переход на летнее / зимнее время рядом — у моментов по обе стороны разный сдвиг
  const second = guess - offsetMs(first, timeZone)
  if (second === first) return new Date(first)
  // начало дня — самый ранний момент, когда на часах уже этот день: если часы переводят ровно в полночь (Чили, Куба, Каир),
  // 00:00 в эти сутки не бывает — день начинается в 01:00 (аудит 23.12.2026: раньше граница попадала во вчера)
  const starts = [first, second].filter((t) => t + offsetMs(t, timeZone) >= guess).sort((a, b) => a - b)
  return new Date(starts[0] ?? first)
}

/** 'YYYY-MM-DD' + n дней (календарная арифметика, без часовых поясов) */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
