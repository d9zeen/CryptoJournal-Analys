import { describe, expect, it } from 'vitest'
import { inRange, rangeFilter, tradeDate } from './tradeDate'

const december = { from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' }

describe('дата сделки — закрытие, у открытой — вход', () => {
  it('открыта в ноябре, закрыта в декабре — сделка декабря', () => {
    const tr = { entry_at: '2026-11-28T10:00:00+00:00', exit_at: '2026-12-02T10:00:00+00:00' }
    expect(tradeDate(tr)).toBe(tr.exit_at)
    expect(inRange(tr, december)).toBe(true)
  })
  it('открыта в декабре, закрыта в январе — уже не декабрь; ещё открытая — по входу', () => {
    expect(inRange({ entry_at: '2026-12-30T10:00:00+00:00', exit_at: '2027-01-03T10:00:00+00:00' }, december)).toBe(false)
    expect(inRange({ entry_at: '2026-12-30T10:00:00+00:00', exit_at: null }, december)).toBe(true)
    expect(inRange({ entry_at: '2026-11-30T10:00:00+00:00', exit_at: null }, december)).toBe(false)
  })
  it('границы: начало — включительно, конец — нет; пояс в строке учитывается', () => {
    expect(inRange({ entry_at: december.from, exit_at: december.from }, december)).toBe(true)
    expect(inRange({ entry_at: december.from, exit_at: december.to }, december)).toBe(false)
    expect(inRange({ entry_at: december.from, exit_at: '2026-12-01T01:00:00+02:00' }, december)).toBe(false)
  })
  it('без границ — всё', () => {
    expect(inRange({ entry_at: '2020-01-01T00:00:00Z', exit_at: null }, { from: null, to: null })).toBe(true)
    expect(rangeFilter({ from: null, to: null })).toBeNull()
  })
  it('запрос к базе', () => {
    expect(rangeFilter(december)).toBe(
      'and(exit_at.gte."2026-12-01T00:00:00.000Z",exit_at.lt."2027-01-01T00:00:00.000Z"),and(exit_at.is.null,entry_at.gte."2026-12-01T00:00:00.000Z",entry_at.lt."2027-01-01T00:00:00.000Z")',
    )
    expect(rangeFilter({ from: december.from, to: null })).toBe('and(exit_at.gte."2026-12-01T00:00:00.000Z"),and(exit_at.is.null,entry_at.gte."2026-12-01T00:00:00.000Z")')
  })
})
