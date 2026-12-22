import { describe, expect, it } from 'vitest'
import { curveRange, erf, holdSeries, invertWarp, lensWarp, monotoneSample, yAt } from './lens'

describe('линза кривой месяца', () => {
  it('erf — как в таблицах', () => {
    expect(erf(0)).toBeCloseTo(0, 6)
    expect(erf(0.5)).toBeCloseTo(0.5205, 4)
    expect(erf(-1)).toBeCloseTo(-0.8427, 4)
    expect(erf(3)).toBeCloseTo(1, 4)
  })

  it('без силы — ось как есть', () => {
    const w = lensWarp(0.4, 0)
    expect(w(0.25)).toBe(0.25)
  })

  it('края на месте, ось монотонная, в фокусе дни шире, вдали — уже', () => {
    const w = lensWarp(0.7, 34)
    expect(w(0)).toBeCloseTo(0, 9)
    expect(w(1)).toBeCloseTo(1, 9)
    let prev = -1
    for (let u = 0; u <= 1; u += 0.01) {
      expect(w(u)).toBeGreaterThan(prev)
      prev = w(u)
    }
    const day = 1 / 30
    expect(w(0.7 + day / 2) - w(0.7 - day / 2)).toBeGreaterThan(day * 8)
    expect(w(0.1 + day) - w(0.1)).toBeLessThan(day * 0.7)
  })

  it('обратное искажение возвращает исходную точку', () => {
    const w = lensWarp(0.3, 34)
    for (const u of [0, 0.12, 0.3, 0.31, 0.8, 1]) expect(invertWarp(w, w(u))).toBeCloseTo(u, 6)
  })

  it('до сделки уровень держится, после — новый итог; в конце — линия до конца месяца', () => {
    const s = holdSeries(
      [
        { t: 3.5, cum: -100 },
        { t: 20.4, cum: -400 },
        { t: 20.6, cum: -500 },
      ],
      30,
    )
    expect(s[0]).toEqual([0, 0])
    expect(s[1]).toEqual([3.5 - 0.32, 0])
    expect(s[2]).toEqual([3.5, -100])
    // две сделки в один день: удержание не дальше середины промежутка
    const hold = s.find(([t, v]) => v === -400 && t < 20.6 && t > 20.4)
    expect(hold?.[0]).toBeCloseTo(20.6 - 0.2 * 0.55, 6)
    expect(s[s.length - 1]).toEqual([30, -500])
  })

  it('сплайн не перелетает точки', () => {
    const pts: [number, number][] = [
      [0, 100],
      [50, 100],
      [60, 300],
      [120, 300],
      [130, 40],
      [200, 40],
    ]
    const poly = monotoneSample(pts, 3)
    for (const [, y] of poly) {
      expect(y).toBeGreaterThanOrEqual(40 - 1e-6)
      expect(y).toBeLessThanOrEqual(300 + 1e-6)
    }
    // на ровных участках — ровно
    expect(yAt(poly, 25)).toBeCloseTo(100, 6)
    expect(yAt(poly, 90)).toBeCloseTo(300, 6)
    expect(poly[poly.length - 1]).toEqual([200, 40])
  })

  it('диапазон всегда с нулём и запасом', () => {
    expect(curveRange([-4639])).toEqual({ lo: -4639 - 4639 * 0.08, hi: 4639 * 0.1 })
    const r = curveRange([120, 900])
    expect(r.lo).toBeLessThan(0)
    expect(r.hi).toBeGreaterThan(900)
  })
})
