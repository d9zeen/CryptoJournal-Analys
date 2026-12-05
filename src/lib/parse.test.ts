import { describe, expect, it } from 'vitest'
import { parseDecimal, toInput } from './parse'

describe('parseDecimal', () => {
  it.each([
    ['0,5', 0.5], ['0.5', 0.5], ['1 234,56', 1234.56], ['-12.5', -12.5], ['  42 ', 42], ['.5', 0.5],
    ['1,234.5', 1234.5], ['1.234,5', 1234.5], ['12,345,678.9', 12345678.9], ['−3,5', -3.5], ['1\u00a0234', 1234],
  ])('%s → %s', (input, expected) => expect(parseDecimal(input)).toBe(expected))
  it.each(['', 'abc', '1,2,3', '--1', '1.2.3', '1,2.3,4'])('%s → null', (input) => expect(parseDecimal(input)).toBeNull())
})

describe('toInput', () => {
  it('убирает хвосты float', () => {
    expect(toInput(0.1 + 0.2)).toBe('0.3')
    expect(toInput(null)).toBe('')
    expect(toInput(60000)).toBe('60000')
  })
})

describe('экспонента — не число из поля (аудит 04.12.2026)', () => {
  it('«1e3» и «2E-1» — ошибка ввода, а не 1000 и 0,2', () => {
    expect(parseDecimal('1e3')).toBeNull()
    expect(parseDecimal('2E-1')).toBeNull()
    expect(parseDecimal('−5')).toBe(-5)
  })
})
