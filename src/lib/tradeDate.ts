/**
 * Дата сделки — день, за который она считается: закрытие, а у ещё открытой — вход.
 * Одно правило на весь дневник (владелец 22.12.2026): период в «Статистике», «Сделках» и «Разборе», календарь, «Итоги месяца»,
 * дневной лимит убытка. Раньше период считался по входу, а календарь — по закрытию: у одного месяца выходили разные суммы.
 */
type Dates = { entry_at: string; exit_at: string | null }
type Range = { from: string | null; to: string | null }

export const tradeDate = (tr: Dates): string => tr.exit_at ?? tr.entry_at

/** Попадает ли сделка в период (from — включительно, to — нет) */
export function inRange(tr: Dates, range: Range): boolean {
  const at = Date.parse(tradeDate(tr))
  return (!range.from || at >= Date.parse(range.from)) && (!range.to || at < Date.parse(range.to))
}

/** То же условие для запроса к базе (фильтр `or` у Supabase); null — без ограничений */
export function rangeFilter(range: Range): string | null {
  if (!range.from && !range.to) return null
  const on = (col: string) => [range.from && `${col}.gte."${range.from}"`, range.to && `${col}.lt."${range.to}"`].filter(Boolean)
  return `and(${on('exit_at').join(',')}),and(${['exit_at.is.null', ...on('entry_at')].join(',')})`
}
