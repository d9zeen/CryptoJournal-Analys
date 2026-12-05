import { afterEach, describe, expect, it } from 'vitest'
import { dateStyle, longDate, shortDate } from './equityTime'
import { setDisplayTimeZone } from '@/lib/format'

describe('даты на графиках — в поясе профиля, за годы — с годом (аудит 04.12.2026)', () => {
  afterEach(() => setDisplayTimeZone(undefined))
  const t = Date.parse('2026-11-02T20:00:00Z')
  it('пояс профиля, а не браузера', () => {
    setDisplayTimeZone('Asia/Tokyo')
    expect(shortDate(t)).toBe('03.11')
    expect(longDate(t)).toBe('3 ноября')
    setDisplayTimeZone('America/New_York')
    expect(shortDate(t)).toBe('02.11')
  })
  it('стиль подписей по диапазону', () => {
    const d = (s: string) => Date.parse(s)
    expect(dateStyle([d('2026-01-05'), d('2026-11-30')])).toBe('day')
    expect(dateStyle([d('2025-12-20'), d('2026-01-10')])).toBe('dayYear')
    expect(dateStyle([d('2024-11-01'), d('2026-11-01')])).toBe('month')
    setDisplayTimeZone('UTC')
    expect(shortDate(d('2025-12-20T12:00:00Z'), 'dayYear')).toBe('20.12.25')
    expect(shortDate(d('2024-11-01T12:00:00Z'), 'month')).toBe('11.2024')
  })
})
