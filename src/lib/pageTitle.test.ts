import { describe, expect, it } from 'vitest'
import { pageTitle } from './pageTitle'
import { ru } from '@/i18n/ru'
import { en } from '@/i18n/en'

describe('заголовок вкладки — страница на языке сайта (аудит 04.12.2026)', () => {
  it('ru', () => {
    expect(pageTitle('/trades', ru)).toBe('Сделки · CryptoHex')
    expect(pageTitle('/trades/new', ru)).toBe('Новая сделка · CryptoHex')
    expect(pageTitle('/trades/abc', ru)).toBe('Сделка · CryptoHex')
    expect(pageTitle('/', ru)).toBe('CryptoHex — Дневник сделок криптотрейдера')
    expect(pageTitle('/nope', ru)).toBe('Страница не найдена · CryptoHex')
    expect(pageTitle('/settings/', ru)).toBe('Настройки · CryptoHex')
  })
  it('en', () => {
    expect(pageTitle('/dashboard', en)).toMatch(/ · CryptoHex$/)
    expect(pageTitle('/dashboard', en)).not.toBe(pageTitle('/dashboard', ru))
  })
})
