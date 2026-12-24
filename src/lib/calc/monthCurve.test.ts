import { describe, expect, it } from 'vitest'
import { curveRange, holdSeries, monotonePath, monotoneSample, yAt } from './monthCurve'

describe('кривая месяца', () => {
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

  it('плавная SVG-кривая проходит через каждую точку и не перелетает', () => {
    const pts = [
      { x: 0, y: 50 },
      { x: 10, y: 50 },
      { x: 20, y: 90 },
      { x: 30, y: 10 },
    ]
    const d = monotonePath(pts)
    expect(d.startsWith('M0.0 50.0')).toBe(true)
    expect(d.match(/C/g)).toHaveLength(3)
    expect(d.endsWith('30.0 10.0')).toBe(true)
    // ровный участок остаётся ровным: обе опорные точки первого сегмента на y = 50
    expect(d).toContain('C3.3 50.0 6.7 50.0 10.0 50.0')
    // на пике касательная горизонтальная — без перелёта выше 90
    expect(d).toContain('16.7 90.0 20.0 90.0')
    expect(monotonePath([])).toBe('')
  })

  it('сделки в один момент и почти в один момент — кривая не улетает за свои точки', () => {
    // две пары сделок закрыты одновременно (частичные закрытия по API), третья — через 0,01 с
    const trades = [
      { t: 1.375, cum: -200 },
      { t: 1.375, cum: -390 },
      { t: 2.375, cum: 80 },
      { t: 2.375, cum: 310 },
      { t: 2.3750001, cum: 120 },
      { t: 5.375, cum: 400 },
    ]
    const series = holdSeries(trades, 30)
    // одинаковое время — одна точка
    expect(series.filter(([x]) => x === 1.375)).toHaveLength(1)
    expect(series.find(([x]) => x === 1.375)![1]).toBe(-390)
    const pts = series.map(([x, y]) => [x * 40, y] as [number, number])
    const ys = monotoneSample(pts).map(([, y]) => y)
    const lo = Math.min(...series.map(([, y]) => y))
    const hi = Math.max(...series.map(([, y]) => y))
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(lo - 1e-6)
    expect(Math.max(...ys)).toBeLessThanOrEqual(hi + 1e-6)
    // и SVG-путь заставки: опорные точки не уходят далеко за диапазон
    const d = monotonePath(series.map(([x, y]) => ({ x: x * 40, y })))
    const nums = [...d.matchAll(/-?\d+\.\d/g)].map((x) => Number(x[0]))
    const yCtrl = nums.filter((_, k) => k % 2 === 1)
    expect(Math.min(...yCtrl)).toBeGreaterThanOrEqual(lo - (hi - lo))
    expect(Math.max(...yCtrl)).toBeLessThanOrEqual(hi + (hi - lo))
  })

})
