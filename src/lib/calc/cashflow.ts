/**
 * Пополнения и выводы (0040, владелец 22.12.2026). Вложенный капитал на момент = стартовый депозит + пополнения − выводы до этого момента.
 * От него — проценты к депозиту, просадка в %, кривая капитала в %, риск «% от депозита»: если деньги заводили и выводили, проценты честные.
 * Только расчёты, без React и базы (cashflow.test.ts).
 */

/** amount > 0 — пополнение, < 0 — вывод; at — когда (ISO, UTC) */
export type CashFlow = { at: string; amount: number }

const pos = (n: number | null | undefined) => (n !== null && n !== undefined && Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : 0)

/** Пополнения минус выводы до момента at включительно (at = null — все) */
export function netFlows(flows: readonly CashFlow[], at: string | null = null): number {
  const until = at === null ? Infinity : Date.parse(at)
  let sum = 0
  for (const f of flows) if (Date.parse(f.at) <= until) sum += Number(f.amount)
  return sum
}

/**
 * Вложенный капитал на момент at (null — сейчас): стартовый депозит + пополнения − выводы.
 * Не больше нуля (вывели всё, депозита нет) — null: проценты не посчитать.
 */
export function capitalAt(start: number | null | undefined, flows: readonly CashFlow[], at: string | null = null): number | null {
  const v = pos(start) + netFlows(flows, at)
  return v > 0 ? Math.round(v * 100) / 100 : null
}

/** Функция «капитал на момент» для графиков и процентов; null — ни депозита, ни пополнений */
export function capitalFn(start: number | null | undefined, flows: readonly CashFlow[]): ((at: string | null) => number | null) | null {
  if (capitalAt(start, flows) === null && !flows.some((f) => f.amount > 0)) return null
  return (at) => capitalAt(start, flows, at)
}

/** Итоги для «Настройки → Торговля → Счёт»: внесено, выведено, вложено сейчас */
export function flowTotals(start: number | null | undefined, flows: readonly CashFlow[]) {
  let deposits = 0
  let withdrawals = 0
  for (const f of flows) {
    if (f.amount > 0) deposits += Number(f.amount)
    else withdrawals -= Number(f.amount)
  }
  return { deposits, withdrawals, capital: pos(start) + deposits - withdrawals }
}
