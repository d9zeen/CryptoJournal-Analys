// Плюс и минус: у каждой палитры есть цвета для обеих тем, новые читаются, «подходит к теме» — по делу, своя пара не портится
import { describe, expect, it } from 'vitest'
import { colorDistance, contrast, PAIR_CARD, pairFromText, pairFromTokens, pairToText, pairTokens, pairTooClose, type Mode, type Pair } from './customTheme'
import { canUsePalette, chosenPalette, FREE_PALETTES, PALETTES, suitsTheme, type Colors, type Palette } from './palette'
import { VARIANTS } from './theme'
import css from '../styles/theme.css?raw'
import migration from '../../supabase/migrations/0051_palette_own.sql?raw'

const MODES: Mode[] = ['light', 'dark']
/** цвет токена из блока, который начинается с селектора */
const token = (selector: string, name: string) => {
  const at = css.indexOf(`\n${selector} {`)
  expect(at, `нет блока ${selector}`).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('}', at)).match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`))![1]
}
const colors = (p: Palette, m: Mode): Colors => {
  const s = m === 'light' ? `[data-theme='light'] [data-palette='${p}']` : `[data-palette='${p}']`
  return { up: token(s, 'profit'), down: token(s, 'loss') }
}
const site = (m: Mode, v: string) => ({ surface: token(`.tv-${m}-${v}`, 'surface'), primary: token(`.tv-${m}-${v}`, 'primary'), light: m === 'light' })
const fits = (m: Mode, v: string) => PALETTES.filter((p) => suitsTheme(p, colors(p, m), site(m, v)))

describe('палитры плюса и минуса', () => {
  it('база знает те же палитры, что сайт (миграция 0051)', () => {
    const list = migration.slice(migration.indexOf('check (palette in ('))
    for (const p of [...PALETTES, 'own']) expect(list).toContain(`'${p}'`)
  })

  it('пары «как на проф-сайтах» читаются на карточке любого оттенка (≥ 4,5), плюс и минус не спутать', () => {
    for (const p of ['teal_red', 'green_scarlet', 'lime_orange', 'blue_orange', 'mono'] as const)
      for (const m of MODES) {
        const c = colors(p, m)
        for (const v of VARIANTS[m]) for (const x of [c.up, c.down]) expect(contrast(x, site(m, v).surface), `${p} ${m} ${v}`).toBeGreaterThanOrEqual(4.5)
        expect(colorDistance(c.up, c.down), `${p} ${m}`).toBeGreaterThan(25)
      }
  })

  it('подходит к теме: не сливается с кнопкой и видно на карточке', () => {
    expect(fits('dark', 'honey')).toEqual(['classic', 'teal_red', 'green_scarlet', 'lime_orange', 'mono', 'sky_coral', 'emerald_ruby', 'sage_terracotta'])
    // белый плюс на «чернилах» — цвет кнопок; синий — цвет кнопок кобальта
    expect(fits('dark', 'ink')).not.toContain('mono')
    expect(fits('dark', 'ink')).toContain('blue_orange')
    expect(fits('dark', 'cobalt')).not.toContain('blue_orange')
    // на каждом оттенке есть из чего выбрать, классика — всегда
    for (const m of MODES)
      for (const v of VARIANTS[m]) {
        expect(fits(m, v).length, `${m} ${v}`).toBeGreaterThanOrEqual(7)
        expect(fits(m, v)).toContain('classic')
      }
  })

  it('тариф: на Basic — три прежние, новые и своя — Pro', () => {
    expect(FREE_PALETTES).toEqual(['classic', 'teal_salmon', 'sky_coral'])
    expect(canUsePalette('teal_red', 'free')).toBe(false)
    expect(canUsePalette('own', 'free')).toBe(false)
    expect(canUsePalette('own', 'pro')).toBe(true)
    const own = '155-80-50:20-80-50'
    expect(chosenPalette({ palette: 'own', palette_own: own }, 'pro_plus').palette).toBe('own')
    // Pro закончился — классика, но сама пара помнится
    expect(chosenPalette({ palette: 'own', palette_own: own }, 'free')).toEqual({ palette: 'classic', own: pairFromText(own) })
    expect(chosenPalette({ palette: 'own', palette_own: null }, 'pro').palette).toBe('classic')
    expect(chosenPalette({ palette: 'rainbow' }, 'pro').palette).toBe('classic')
  })
})

describe('своя пара', () => {
  it('любые краски читаются на карточке в обеих темах (≥ 4,5)', () => {
    for (let h = 0; h < 360; h += 7)
      for (const s of [0, 0.36, 1])
        for (const l of [0, 0.3, 0.7, 1])
          for (const m of MODES)
            for (const c of Object.values(pairTokens(m, { up: { h, s, l }, down: { h: (h + 180) % 360, s, l } }))) expect(contrast(c, PAIR_CARD[m]), `${m} ${h} ${s} ${l}`).toBeGreaterThanOrEqual(4.49)
  })

  it('строка для профиля: туда и обратно, вид — как в базе', () => {
    const p: Pair = { up: { h: 155, s: 0.8, l: 0.5 }, down: { h: 359.6, s: 1, l: 0 } }
    const text = pairToText(p)
    expect(text).toMatch(/^\d{1,3}-\d{1,3}-\d{1,3}:\d{1,3}-\d{1,3}-\d{1,3}$/)
    expect(pairToText(pairFromText(text)!)).toBe(text)
    for (const bad of [null, undefined, '', 'red', '1-2-3', '155-80-50:20-80-50;', 5]) expect(pairFromText(bad)).toBeNull()
  })

  it('начинается с цветов, которые стоят сейчас', () => {
    for (const p of ['teal_red', 'lime_orange', 'mono', 'blue_orange'] as const)
      for (const m of MODES) {
        const c = colors(p, m)
        const got = pairTokens(m, pairFromTokens(m, (k) => (k === '--color-profit' ? c.up : c.down)))
        expect(colorDistance(got['--color-profit'], c.up), `${p} ${m} плюс`).toBeLessThan(3)
        expect(colorDistance(got['--color-loss'], c.down), `${p} ${m} минус`).toBeLessThan(3)
      }
  })

  it('предупреждает, когда плюс и минус почти одинаковые', () => {
    const at = (h: number) => ({ h, s: 0.8, l: 0.5 })
    expect(pairTooClose({ up: at(150), down: at(155) })).toBe(true)
    expect(pairTooClose({ up: at(150), down: at(25) })).toBe(false)
  })
})
