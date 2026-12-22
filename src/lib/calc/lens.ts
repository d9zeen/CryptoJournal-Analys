/**
 * «Линза» для кривой месяца (окно «Итоги месяца», вариант C владельца 22.12.2026):
 * ось времени растягивается под курсором (дни под ним шире, соседние уже — как значки в доке Mac),
 * поэтому сделки одного дня расходятся и видны по отдельности.
 *
 * Плотность оси = 1 + amount · e^(−((u − focus) / sigma)²): интеграл плотности даёт новую позицию,
 * у краёв 0 → 0 и 1 → 1. Чем больше amount, тем сильнее увеличение в фокусе (~ (1 + amount) / норма).
 */

/** Функция ошибок (Абрамовиц — Стиган 7.1.26, погрешность < 1,5·10⁻⁷) */
export function erf(x: number): number {
  const s = Math.sign(x)
  const a = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * a)
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a)
  return s * y
}

export type Warp = (u: number) => number

/** Искажение оси: u ∈ [0, 1] → [0, 1], монотонно; amount ≈ 0 — без искажения */
export function lensWarp(focus: number, amount: number, sigma = 0.032): Warp {
  if (amount < 0.01) return (u) => u
  const k = (amount * sigma * Math.sqrt(Math.PI)) / 2
  const base = erf(-focus / sigma)
  const F = (u: number) => u + k * (erf((u - focus) / sigma) - base)
  const norm = F(1)
  return (u) => F(u) / norm
}

/** Обратное искажение (для мыши): какое u даёт v. Бисекция — warp монотонный */
export function invertWarp(warp: Warp, v: number, lo = -0.2, hi = 1.2): number {
  let a = lo
  let b = hi
  for (let i = 0; i < 40; i++) {
    const c = (a + b) / 2
    if (warp(c) < v) a = c
    else b = c
  }
  return (a + b) / 2
}

/**
 * Точки кривой в данных [время в днях от начала месяца, накопленный PnL]:
 * до сделки уровень держится (точка «удержания»), потом — шаг к новому итогу.
 * Так кривая не «ползёт» вниз две недели к убытку, который случился за один день.
 */
export function holdSeries(trades: readonly { t: number; cum: number }[], end: number, maxHold = 0.32): [number, number][] {
  const out: [number, number][] = [[0, 0]]
  let prevT = 0
  let prevC = 0
  for (const tr of trades) {
    const hold = Math.min(maxHold, (tr.t - prevT) * 0.55)
    if (hold > 0.004) out.push([tr.t - hold, prevC])
    out.push([tr.t, tr.cum])
    prevT = tr.t
    prevC = tr.cum
  }
  out.push([Math.max(end, prevT), prevC])
  return out
}

/**
 * Монотонный кубический сплайн (Фритч — Карлсон) по экранным точкам → ломаная с шагом ~step px.
 * Без перелётов: между двумя точками кривая не выходит за их значения.
 */
export function monotoneSample(points: readonly [number, number][], step = 6): [number, number][] {
  const n = points.length
  if (n < 2) return points.map((p) => [p[0], p[1]])
  const dx: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx[i] = Math.max(1e-4, points[i + 1][0] - points[i][0])
    m[i] = (points[i + 1][1] - points[i][1]) / dx[i]
  }
  const tg: number[] = [m[0]]
  for (let i = 1; i < n - 1; i++) tg[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2
  tg[n - 1] = m[n - 2]
  const out: [number, number][] = []
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i]
    const steps = Math.max(2, Math.min(24, Math.ceil(h / step)))
    for (let k = 0; k < steps; k++) {
      const u = k / steps
      const u2 = u * u
      const u3 = u2 * u
      const y = (2 * u3 - 3 * u2 + 1) * points[i][1] + (u3 - 2 * u2 + u) * h * tg[i] + (-2 * u3 + 3 * u2) * points[i + 1][1] + (u3 - u2) * h * tg[i + 1]
      out.push([points[i][0] + u * h, y])
    }
  }
  out.push([points[n - 1][0], points[n - 1][1]])
  return out
}

/** Y ломаной в точке x (линейно между соседями; за краями — крайнее значение) */
export function yAt(poly: readonly [number, number][], x: number): number {
  if (!poly.length) return 0
  if (x <= poly[0][0]) return poly[0][1]
  for (let i = 1; i < poly.length; i++) {
    if (poly[i][0] >= x) {
      const a = poly[i - 1]
      const b = poly[i]
      const k = (x - a[0]) / (b[0] - a[0] || 1)
      return a[1] + (b[1] - a[1]) * k
    }
  }
  return poly[poly.length - 1][1]
}

/** Диапазон оси Y кривой: всегда с нулём, сверху и снизу запас */
export function curveRange(values: readonly number[]): { lo: number; hi: number } {
  const lo = Math.min(0, ...values)
  const hi = Math.max(0, ...values)
  const span = hi - lo || 1
  return { lo: lo - span * 0.08, hi: hi + span * 0.1 }
}
