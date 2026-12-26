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
const colors = (p: Palette, m: Mode, v?: string): Colors => {
  // новые пары у каждой темы свои; основные warm и blue — без data-variant
  const own = (NEW as readonly Palette[]).includes(p) && v && v !== 'warm' && v !== 'blue'
  const theme = m === 'light' ? `:root[data-theme='light']` : `:root:not([data-theme='light'])`
  const s = own ? `${theme}[data-variant='${v}'] [data-palette='${p}']` : m === 'light' ? `[data-theme='light'] [data-palette='${p}']` : `[data-palette='${p}']`
  return { up: token(s, 'profit'), down: token(s, 'loss') }
}
const site = (m: Mode, v: string) => ({ surface: token(`.tv-${m}-${v}`, 'surface'), primary: token(`.tv-${m}-${v}`, 'primary') })
const fits = (m: Mode, v: string) => PALETTES.filter((p) => suitsTheme(p, colors(p, m, v), site(m, v)))
/** Пары, посчитанные под каждую тему (26.12.2026) */
const NEW = ['green_grey', 'tone_grey', 'quiet'] as const
const channel = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
const luminance = (hex: string) => channel(hex).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
/** Как цвет видит человек с дальтонизмом: нет зелёных (deutan) или красных (protan) колбочек — матрицы Machado, 2009 */
const BLIND = {
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
}
const seen = (hex: string, m: number[][]) => {
  const c = channel(hex)
  const out = m.map((r) => Math.min(1, Math.max(0, r[0] * c[0] + r[1] * c[1] + r[2] * c[2]))).map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))
  return `#${out.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`
}

describe('палитры плюса и минуса', () => {
  it('база знает те же палитры, что сайт (миграция 0051)', () => {
    const list = migration.slice(migration.indexOf('check (palette in ('))
    for (const p of [...PALETTES, 'own']) expect(list).toContain(`'${p}'`)
  })

  it('новые пары — в тон каждой теме: у каждой свои цвета, на каждой читаются, плюс ярче минуса, различит и дальтоник, не сливаются с кнопкой', () => {
    for (const p of NEW)
      for (const m of MODES) {
        expect(new Set(VARIANTS[m].map((v) => Object.values(colors(p, m, v)).join())).size, `${p} ${m}`).toBe(VARIANTS[m].length)
        for (const v of VARIANTS[m]) {
          const c = colors(p, m, v)
          const at = `${p} ${m} ${v}`
          for (const x of [c.up, c.down]) {
            expect(contrast(x, site(m, v).surface), at).toBeGreaterThanOrEqual(4.5)
            expect(colorDistance(x, site(m, v).primary), at).toBeGreaterThanOrEqual(14)
          }
          expect(luminance(c.up), at).toBeGreaterThan(luminance(c.down) * 1.4)
          expect(colorDistance(c.up, c.down), at).toBeGreaterThan(14)
          for (const eye of [BLIND.deutan, BLIND.protan]) expect(colorDistance(seen(c.up, eye), seen(c.down, eye)), at).toBeGreaterThan(7)
        }
      }
  })

  it('двойник — только на чернилах: у темы нет своего цвета, «Цвет темы и серый» там — «Зелёный и серый»', () => {
    for (const m of MODES)
      for (const v of VARIANTS[m]) {
        const same = NEW.map((p) => Object.values(colors(p, m, v)).join())
        expect(new Set(same).size, `${m} ${v}`).toBe(v === 'ink' ? 2 : 3)
      }
    expect(colors('tone_grey', 'dark', 'ink')).toEqual(colors('green_grey', 'dark', 'ink'))
  })

  it('подходит к теме: новые пары и классика — ко всем, прежние — только где читаются и не сливаются с кнопкой', () => {
    for (const m of MODES) for (const v of VARIANTS[m]) expect(fits(m, v), `${m} ${v}`).toEqual(expect.arrayContaining(['classic', ...NEW]))
    expect(fits('dark', 'honey').slice(4)).toEqual(['sky_coral', 'sage_terracotta'])
    expect(fits('dark', 'cobalt').slice(4)).toEqual(['teal_salmon', 'sky_coral', 'gold_indigo', 'aqua_tangerine', 'sage_terracotta'])
    // винный минус на тёмном не читается ни на одном оттенке
    for (const v of VARIANTS.dark) expect(fits('dark', v)).not.toContain('cyan_wine')
  })

  it('тариф: на Basic — три прежние, новые и своя — Pro', () => {
    expect(FREE_PALETTES).toEqual(['classic', 'teal_salmon', 'sky_coral'])
    for (const p of NEW) expect(canUsePalette(p, 'free')).toBe(false)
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
    const start = (m: Mode, c: Colors, at: string) => {
      const got = pairTokens(m, pairFromTokens(m, (k) => (k === '--color-profit' ? c.up : c.down)))
      expect(colorDistance(got['--color-profit'], c.up), `${at} плюс`).toBeLessThan(3)
      expect(colorDistance(got['--color-loss'], c.down), `${at} минус`).toBeLessThan(3)
    }
    for (const p of NEW) for (const m of MODES) for (const v of VARIANTS[m]) start(m, colors(p, m, v), `${p} ${m} ${v}`)
    // прежние в светлой теме бледнее нормы — там расчёт делает их чуть темнее, поэтому сверяем в тёмной
    for (const p of ['sky_coral', 'gold_indigo', 'aqua_tangerine', 'sage_terracotta'] as const) start('dark', colors(p, 'dark'), p)
  })

  it('предупреждает, когда плюс и минус почти одинаковые', () => {
    const at = (h: number) => ({ h, s: 0.8, l: 0.5 })
    expect(pairTooClose({ up: at(150), down: at(155) })).toBe(true)
    expect(pairTooClose({ up: at(150), down: at(25) })).toBe(false)
  })
})
