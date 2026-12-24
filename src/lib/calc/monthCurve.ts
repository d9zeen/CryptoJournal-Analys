/**
 * Кривая месяца: окно «Итоги месяца» (MonthCurve) и заставка «Кривая месяца» (RecapIntro).
 * Линзу по датам владелец убрал 23.12.2026 («убирай эту крутилку по датам») — здесь только форма кривой.
 */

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
    // сделки в один и тот же момент (частичные закрытия по API) — один шаг, а не две точки с одним x
    if (out.length > 1 && tr.t - prevT < 1e-6) {
      out[out.length - 1] = [prevT, tr.cum]
      prevC = tr.cum
      continue
    }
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
 * Касательные монотонного сплайна (Фритч — Карлсон) с ограничителем: α² + β² ≤ 9 на каждом отрезке.
 * Без ограничителя очень короткий крутой отрезок (две сделки почти в один момент) давал огромный наклон,
 * и соседние отрезки улетали за край рисунка.
 */
function tangents(m: readonly number[]): number[] {
  const n = m.length + 1
  const tg: number[] = [m[0]]
  for (let i = 1; i < n - 1; i++) tg[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2
  tg[n - 1] = m[n - 2]
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      tg[i] = 0
      tg[i + 1] = 0
      continue
    }
    const a = tg[i] / m[i]
    const b = tg[i + 1] / m[i]
    const s = a * a + b * b
    if (s > 9) {
      const k = 3 / Math.sqrt(s)
      tg[i] = k * a * m[i]
      tg[i + 1] = k * b * m[i]
    }
  }
  return tg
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
  const tg = tangents(m)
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

/**
 * Плавная SVG-кривая через точки (тот же монотонный сплайн, кубическими «C»): проходит ровно через каждую точку,
 * не перелетает их и не ломается углами — для заставки (владелец 23.12.2026: «не такой ломаной, более плавной»).
 */
export function monotonePath(points: readonly { x: number; y: number }[]): string {
  const n = points.length
  if (!n) return ''
  const f = (v: number) => v.toFixed(1)
  if (n === 1) return `M${f(points[0].x)} ${f(points[0].y)}`
  const dx: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx[i] = Math.max(1e-4, points[i + 1].x - points[i].x)
    m[i] = (points[i + 1].y - points[i].y) / dx[i]
  }
  const tg = tangents(m)
  let d = `M${f(points[0].x)} ${f(points[0].y)}`
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3
    const a = points[i]
    const b = points[i + 1]
    d += ` C${f(a.x + h)} ${f(a.y + h * tg[i])} ${f(b.x - h)} ${f(b.y - h * tg[i + 1])} ${f(b.x)} ${f(b.y)}`
  }
  return d
}
