// Стартовые списки в браузере (демо-сделки ищут сетап / ошибку / эмоцию по названию) и в базе (handle_new_user, 0032) — одни и те же
import { describe, expect, it } from 'vitest'
import { STARTER, starterLang } from './starterLists'
import sql from '../../supabase/migrations/0032_starter_lists_lang.sql?raw'

/** массивы из SQL по порядку: [setups en, setups ru, mistakes en, mistakes ru, emotions en, emotions ru] */
const arrays = [...sql.matchAll(/array\[([^\]]*)\]/g)].map((m) => [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]))

describe('стартовые списки', () => {
  it('в миграции 0032 — те же названия и порядок, что в starterLists.ts', () => {
    expect(arrays).toEqual([STARTER.en.setups, STARTER.ru.setups, STARTER.en.mistakes, STARTER.ru.mistakes, STARTER.en.emotions, STARTER.ru.emotions])
  })
  it('у двух языков одинаковое число пунктов', () => {
    for (const k of ['setups', 'mistakes', 'emotions'] as const) expect(STARTER.en[k].length).toBe(STARTER.ru[k].length)
  })
  it('язык: en — английские, всё остальное (ru, пусто) — русские', () => {
    expect(starterLang('en')).toBe('en')
    expect(starterLang('ru')).toBe('ru')
    expect(starterLang(null)).toBe('ru')
  })
})
