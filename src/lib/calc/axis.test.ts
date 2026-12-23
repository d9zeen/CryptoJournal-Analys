import { describe, expect, it } from 'vitest'
import { fitAxis, niceAxis, niceStep } from './axis'

describe('niceStep', () => {
  it('круглые шаги', () => {
    expect(niceStep(0.7)).toBe(1)
    expect(niceStep(180)).toBe(200)
    expect(niceStep(230)).toBe(250)
    expect(niceStep(4100)).toBe(5000)
    expect(niceStep(0)).toBe(1)
  })
})

describe('niceAxis', () => {
  it('кривая около нуля и выше: низ — ноль, а не −2 тыс.', () => {
    const a = niceAxis([0, -40, 300, 1200, 3135])
    expect(a.lo).toBeLessThanOrEqual(-40)
    expect(a.lo).toBeGreaterThan(-1000)
    expect(a.hi).toBeGreaterThanOrEqual(3135)
    expect(a.hi).toBeLessThan(4500)
    // деления — кратные шагу, включают 0
    expect(a.ticks).toContain(0)
    const step = a.ticks[1] - a.ticks[0]
    for (const t of a.ticks) expect(Math.abs(t / step - Math.round(t / step))).toBeLessThan(1e-9)
  })

  it('только плюс: низ ровно 0', () => {
    const a = niceAxis([0, 50, 120])
    expect(a.lo).toBe(0)
    expect(a.ticks[0]).toBe(0)
    expect(a.hi).toBeGreaterThanOrEqual(120 * 1.08 - 1e-9)
  })

  it('только минус: верх 0 (минимум данных накрыт с запасом)', () => {
    const a = niceAxis([0, -300, -800])
    expect(a.hi).toBeGreaterThanOrEqual(0)
    expect(a.lo).toBeLessThanOrEqual(-800 - 800 * 0.08 + 1e-9)
  })

  it('пусто или все одинаковые — без NaN и с ненулевым диапазоном', () => {
    for (const a of [niceAxis([]), niceAxis([0, 0])]) {
      expect(a.hi).toBeGreaterThan(a.lo)
      for (const t of a.ticks) expect(Number.isNaN(t)).toBe(false)
    }
  })
})

describe('fitAxis', () => {
  it('стоимость и цена ниже нуля не бывают — ось тоже (аудит 23.12.2026: у портфеля было «−10 тыс. $»)', () => {
    const a = fitAxis([0, 0, 27860])
    expect(a.lo).toBe(0)
    expect(a.ticks[0]).toBe(0)
    expect(a.hi).toBeGreaterThan(27860)
    expect(fitAxis([0, 0]).lo).toBe(0)
    expect(fitAxis([3, 4]).lo).toBeGreaterThan(0)
  })
  it('есть минус (портфель в % к началу) — ось ниже нуля', () => expect(fitAxis([-5, 10]).lo).toBeLessThan(-5))
})
