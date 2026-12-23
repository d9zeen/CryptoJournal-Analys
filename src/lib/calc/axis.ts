/**
 * Пределы и деления оси Y по данным (кривая капитала): низ = min(минимум, 0) − запас, верх = максимум + запас,
 * запас ≈ 8 % размаха; деления — «круглые» числа (1, 2, 2,5, 5 × 10ⁿ) внутри диапазона.
 */
export type Axis = { lo: number; hi: number; ticks: number[] }

/** «Круглый» шаг не меньше raw: 1, 2, 2,5, 5, 10 × 10ⁿ */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const m = raw / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p
}

export function niceAxis(values: number[], { pad = 0.08, ticks = 4 }: { pad?: number; ticks?: number } = {}): Axis {
  const finite = values.filter(Number.isFinite)
  let min = Math.min(0, ...finite)
  let max = finite.length ? Math.max(...finite) : 0
  if (max === min) {
    // все значения одинаковые (или данных нет) — делаем диапазон вокруг них
    const d = Math.abs(max) || 1
    min -= d
    max += d
  }
  const span = max - min
  const lo0 = min === 0 ? 0 : min - span * pad // ноль — естественный низ, ниже не уходим
  const hi0 = max + span * pad
  const step = niceStep((hi0 - lo0) / ticks)
  const out: number[] = []
  for (let k = Math.ceil(lo0 / step - 1e-9); k <= Math.floor(hi0 / step + 1e-9); k++) out.push(k * step + 0)
  return { lo: lo0, hi: hi0, ticks: out }
}

/** Ось Y по данным, не от нуля (портфель, цена в сделке): колебания в 1–2 % должны быть видны; деления — «круглые» */
export function fitAxis(values: number[]): Axis {
  const finite = values.filter(Number.isFinite)
  let lo = finite.length ? Math.min(...finite) : 0
  let hi = finite.length ? Math.max(...finite) : 1
  const plus = lo >= 0
  if (hi === lo) {
    const d = Math.abs(hi) * 0.05 || 1
    lo -= d
    hi += d
  }
  const pad = (hi - lo) * 0.12
  const step = niceStep((hi - lo + 2 * pad) / 4)
  // всё не ниже нуля (стоимость портфеля, цена) — и ось не ниже нуля: «−10 тыс. $» у портфеля не бывает
  const a = plus ? Math.max(0, Math.floor((lo - pad) / step) * step) : Math.floor((lo - pad) / step) * step
  const b = Math.ceil((hi + pad) / step) * step
  const ticks: number[] = []
  for (let x = a; x <= b + step / 2; x += step) ticks.push(Math.round(x * 1e8) / 1e8)
  return { lo: a, hi: b, ticks }
}

/**
 * Примерная ширина подписи в px (шрифт интерфейса): цифры и буквы ≈ 0,62 em, пробел / точка / запятая ≈ 0,3 em, жирный +6 %.
 * Нужна, чтобы ось и подпись итога не обрезались: «650 тыс. $» шире 56 px (аудит 04.12.2026).
 */
export function textWidth(s: string, fontSize: number, bold = false): number {
  let em = 0
  for (const ch of s) em += /[\s\u00a0\u202f.,:']/.test(ch) ? 0.3 : /[мшщжюМШЩЖЮMW%]/.test(ch) ? 0.85 : 0.62
  return Math.ceil(em * fontSize * (bold ? 1.06 : 1))
}

/** Ширина оси Y под самую длинную подпись делений: не меньше min, плюс отступ до графика */
export function axisWidth(labels: string[], fontSize = 11, min = 40): number {
  return Math.max(min, ...labels.map((l) => textWidth(l, fontSize) + 12))
}
