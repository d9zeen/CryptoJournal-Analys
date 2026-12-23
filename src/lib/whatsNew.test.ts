import { describe, expect, it } from 'vitest'
import { hasUnseen, WHATS_NEW, WHATS_NEW_LATEST } from './whatsNew'
import { ru } from '@/i18n/ru'
import { en } from '@/i18n/en'

describe('«Что нового»', () => {
  it('список свежими сверху, даты настоящие, у каждого пункта тексты на обоих языках', () => {
    const dates = WHATS_NEW.map((x) => x.date)
    expect([...dates].sort().reverse()).toEqual(dates)
    expect(WHATS_NEW_LATEST).toBe(dates[0])
    for (const x of WHATS_NEW) {
      expect(Number.isNaN(Date.parse(x.date))).toBe(false)
      for (const d of [ru, en]) {
        expect(d.whatsNew.items[x.id].title.length).toBeGreaterThan(2)
        expect(d.whatsNew.items[x.id].text.length).toBeGreaterThan(10)
      }
    }
    expect(Object.keys(ru.whatsNew.items).sort()).toEqual(WHATS_NEW.map((x) => x.id).sort())
  })

  it('точка: новое не смотрел — есть; смотрел после — нет; изменению больше 30 дней — нет', () => {
    expect(hasUnseen('2026-12-23', null, '2026-12-24')).toBe(true)
    expect(hasUnseen('2026-12-23', '2026-12-20', '2026-12-24')).toBe(true)
    expect(hasUnseen('2026-12-23', '2026-12-23', '2026-12-24')).toBe(false)
    expect(hasUnseen('2026-12-23', null, '2027-01-22')).toBe(true)
    expect(hasUnseen('2026-12-23', null, '2027-01-23')).toBe(false)
    expect(hasUnseen('', null, '2026-12-24')).toBe(false)
  })
})
