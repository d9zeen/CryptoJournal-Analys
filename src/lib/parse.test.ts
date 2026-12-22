import { afterEach, describe, expect, it } from 'vitest'
import { setLang } from './locale'
import { parseDecimal, toInput } from './parse'

describe('parseDecimal', () => {
  it.each([
    ['0,5', 0.5], ['0.5', 0.5], ['1 234,56', 1234.56], ['-12.5', -12.5], ['  42 ', 42], ['.5', 0.5],
    ['1,234.5', 1234.5], ['1.234,5', 1234.5], ['12,345,678.9', 12345678.9], ['−3,5', -3.5], ['1\u00a0234', 1234],
  ])('%s → %s', (input, expected) => expect(parseDecimal(input)).toBe(expected))
  it.each(['', 'abc', '1,2,3', '--1', '1.2.3', '1,2.3,4'])('%s → null', (input) => expect(parseDecimal(input)).toBeNull())
})

describe('разделители тысяч (аудит 22.12.2026: «10,000» сохранялось как 10)', () => {
  afterEach(() => setLang('ru'))
  it.each([
    ['10,000', 10000], ['1,500', 1500], ['-2,500', -2500], ['1,234,567', 1234567], ['1,000.50', 1000.5], ['0,500', 0.5], ['1,5', 1.5], ['12,34', 12.34], ['1,2345', 1.2345], ['10000', 10000],
  ])('английский: %s → %s', (input, expected) => {
    setLang('en')
    expect(parseDecimal(input)).toBe(expected)
  })
  it.each([['1,234', 1.234], ['10,000', 10], ['1,234,567', 1234567], ['1.234.567', 1234567], ['1.234', 1.234], ['0,500', 0.5]])('русский: %s → %s', (input, expected) =>
    expect(parseDecimal(input)).toBe(expected),
  )
  it('кривые группы — ошибка, а не догадка', () => {
    setLang('en')
    expect(parseDecimal('1,23,456')).toBeNull()
    expect(parseDecimal('1,234,56')).toBeNull()
  })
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
