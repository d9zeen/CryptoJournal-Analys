/**
 * Пополнения и выводы (0040, владелец 22.12.2026). Депозит на момент = стартовый + пополнения − выводы до этого момента;
 * вывод прибыли депозит не уменьшает (аудит 22.12.2026: вывел больше, чем вносил, — дневной лимит и «% от депозита» молча выключались).
 * От депозита — проценты, кривая капитала в %, риск «% от депозита»; от денег на счёте (депозит + заработанное) — просадка.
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
 * Депозит и деньги на счёте по итогам: внесено (со стартовым), выведено, заработано по дневнику.
 * Вывод — сначала из прибыли, остаток — из депозита. Вывели больше, чем внесли и заработали по дневнику, — прибыль была мимо дневника:
 * считаем, что выводили её, депозит на месте.
 */
function balanceOf(deposits: number, withdrawals: number, earned: number) {
  const fromProfit = Math.min(withdrawals, Math.max(0, earned))
  const rest = withdrawals - fromProfit
  if (rest > deposits + 0.005) return { base: deposits, equity: deposits, fromProfit: withdrawals }
  return { base: deposits - rest, equity: deposits - withdrawals + earned, fromProfit }
}

/**
 * Депозит на момент at (null — сейчас). earned — заработано по дневнику к этому моменту ($; Infinity — ещё не знаем: все выводы — из прибыли).
 * Ничего не вносили или вывели всё — null: проценты не посчитать.
 */
export function capitalAt(start: number | null | undefined, flows: readonly CashFlow[], at: string | null = null, earned = 0): number | null {
  const until = at === null ? Infinity : Date.parse(at)
  let deposits = pos(start)
  let withdrawals = 0
  for (const f of flows) {
    if (Date.parse(f.at) > until) continue
    if (f.amount > 0) deposits += Number(f.amount)
    else withdrawals -= Number(f.amount)
  }
  const { base } = balanceOf(deposits, withdrawals, earned)
  return base > 0 ? Math.round(base * 100) / 100 : null
}

/** Есть от чего считать проценты: стартовый депозит или хотя бы одно пополнение */
export const hasCapital = (start: number | null | undefined, flows: readonly CashFlow[]) => pos(start) > 0 || flows.some((f) => f.amount > 0)

/** Перед сделкой: base — депозит (от него «% к депозиту»), equity — деньги на счёте (от них просадка), $ */
export type CapitalPoint = { base: number; equity: number }

/**
 * Депозит и деньги на счёте перед каждой сделкой (closed — по времени закрытия). earnedBefore — заработано до первой из них.
 * Сделки раньше первого пополнения считаем от этого пополнения: деньги на счёте уже были, дату записали позже.
 * null — ни депозита, ни пополнений.
 */
export function capitalPath(
  closed: readonly { exit_at: string; pnl: number }[],
  start: number | null | undefined,
  flows: readonly CashFlow[] = [],
  earnedBefore = 0,
): CapitalPoint[] | null {
  if (!hasCapital(start, flows)) return null
  const list = flows.map((f) => ({ t: Date.parse(f.at), amount: Number(f.amount) })).sort((a, b) => a.t - b.t)
  const first = pos(start) || list.find((f) => f.amount > 0)!.amount
  let deposits = pos(start)
  let withdrawals = 0
  let earned = earnedBefore
  let i = 0
  let last = first
  return closed.map((tr) => {
    const t = Date.parse(tr.exit_at)
    for (; i < list.length && list[i].t <= t; i++) {
      if (list[i].amount > 0) deposits += list[i].amount
      else withdrawals -= list[i].amount
    }
    const b = balanceOf(deposits || first, withdrawals, earned)
    // вывели всё и торгуют дальше — проценты от последнего известного депозита
    last = b.base > 0.005 ? b.base : last
    earned += tr.pnl
    return { base: last, equity: b.equity }
  })
}

/** Итоги для «Настройки → Торговля → Счёт»: внесено, выведено (и сколько из этого — прибыль), депозит сейчас */
export function flowTotals(start: number | null | undefined, flows: readonly CashFlow[], earned = 0) {
  let deposits = 0
  let withdrawals = 0
  for (const f of flows) {
    if (f.amount > 0) deposits += Number(f.amount)
    else withdrawals -= Number(f.amount)
  }
  const b = balanceOf(pos(start) + deposits, withdrawals, earned)
  return { deposits, withdrawals, capital: b.base, fromProfit: b.fromProfit }
}
