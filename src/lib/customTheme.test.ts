// Своя тема: каждая часть красится отдельно, и при любых красках всё читается
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contrast, customTokens, PARTS, partColor, readCustom, themeFromTokens, writeCustom, type CustomTheme, type Mode, type Paint } from './customTheme'
import css from '../styles/theme.css?raw'
import init from '../../public/theme-init.js?raw'

// одинаковые «случайные» числа при каждом запуске
let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
const paint = (): Paint => ({ h: rnd() * 360, s: rnd(), l: rnd() })
const theme = () => Object.fromEntries(PARTS.map((p) => [p, paint()])) as CustomTheme
const MODES: Mode[] = ['light', 'dark']

/** плюс и минус своей темы — из theme.css */
const money = (m: Mode) => {
  const root = m === 'light' ? ":root[data-theme='light']" : ":root:not([data-theme='light'])"
  const at = css.indexOf(`${root}[data-variant='custom']:not([data-palette])`)
  const body = css.slice(at, css.indexOf('}', at))
  return ['profit', 'loss'].map((k) => body.match(new RegExp(`--color-${k}:\\s*(#[0-9a-f]{6})`))![1])
}

describe('своя тема', () => {
  for (const m of MODES)
    it(`${m}: на 1500 случайных тем текст, подписи, кнопка, ссылки, плюс и минус ≥ 4,5, линия графика ≥ 3`, () => {
      const [plus, minus] = money(m)
      const min: Record<string, number> = {}
      const note = (name: string, a: string, b: string) => (min[name] = Math.min(min[name] ?? 99, contrast(a, b)))
      for (let i = 0; i < 1500; i++) {
        const t = customTokens(m, theme())
        const c = (k: string) => t[`--color-${k}`]
        for (const on of ['bg', 'surface', 'surface-2']) for (const k of ['text', 'muted', 'link', 'primary-ink', 'accent', 'warning']) note(`${k} / ${on}`, c(k), c(on))
        for (const on of ['bg', 'surface']) {
          note(`плюс / ${on}`, plus, c(on))
          note(`минус / ${on}`, minus, c(on))
        }
        note('надпись / кнопка', c('on-primary'), c('primary'))
        expect(contrast(c('chart'), c('surface'))).toBeGreaterThanOrEqual(3)
      }
      for (const [name, v] of Object.entries(min)) expect(v, name).toBeGreaterThanOrEqual(4.5)
    })

  it('тронул одну часть — чужие цвета не меняются', () => {
    const own: Record<string, RegExp> = {
      buttons: /primary|link|accent/,
      chart: /chart|hero|alloc/,
      bg: /color-bg$/,
      cards: /surface|border|logo-tile/,
      logo: /eye|color-logo$/,
    }
    for (const m of MODES)
      for (const p of PARTS) {
        const a = theme()
        const before = customTokens(m, a)
        const after = customTokens(m, { ...a, [p]: paint() })
        const changed = Object.keys(after).filter((k) => after[k] !== before[k])
        expect(changed.length, `${m} ${p}`).toBeGreaterThan(0)
        for (const k of changed) expect(k, `${m} ${p}`).toMatch(own[p])
      }
  })

  it('начинается с нынешнего оттенка: цвета те же на глаз', () => {
    const near = (a: string, b: string) => Math.max(...[1, 3, 5].map((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))))
    const cases: [Mode, Record<string, string>][] = [
      ['light', { '--color-primary': '#5b45e6', '--color-chart': '#5b45e6', '--color-bg': '#efe9dc', '--color-surface': '#f8f4ea', '--color-eye-iris': '#9880ff' }],
      ['dark', { '--color-primary': '#9585ff', '--color-chart': '#9585ff', '--color-bg': '#0e1016', '--color-surface': '#151821', '--color-eye-iris': '#9880ff' }],
      ['dark', { '--color-primary': '#efeeec', '--color-chart': '#efeeec', '--color-bg': '#0c0c0b', '--color-surface': '#151514', '--color-eye-iris': '#a4a4a4' }],
    ]
    for (const [m, tokens] of cases) {
      const t = themeFromTokens(m, (k) => tokens[k])
      const got = { '--color-primary': 'buttons', '--color-chart': 'chart', '--color-bg': 'bg', '--color-surface': 'cards', '--color-eye-iris': 'logo' } as const
      for (const [k, p] of Object.entries(got)) expect(near(partColor(m, p, t[p]), tokens[k]), `${m} ${k} ${tokens[k]} → ${partColor(m, p, t[p])}`).toBeLessThanOrEqual(12)
    }
  })

  describe('хранение', () => {
    const box = new Map<string, string>()
    beforeEach(() => {
      box.clear()
      vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) })
    })

    it('записали — прочитали; нет или испорчено — null', () => {
      expect(readCustom('dark')).toBeNull()
      const t = theme()
      expect(writeCustom('dark', t)).toBe(true)
      expect(readCustom('dark')).toEqual(t)
      expect(readCustom('light')).toBeNull()
      for (const bad of ['{', '{"paints":{}}', '{"paints":{"bg":{"h":"x"}}}', '5']) {
        box.set('cj-custom-dark', bad)
        expect(readCustom('dark'), bad).toBeNull()
      }
    })

    it('theme-init.js принимает все цвета своей темы (иначе при загрузке мигнут старые)', () => {
      const key = init.match(/if \((\/\^--.*?\$\/)\.test\(k\)/)![1]
      const value = init.match(/&& (\/\^\(#.*?\$\/)\.test/)![1]
      const re = (s: string) => new RegExp(s.slice(1, -1))
      for (const m of MODES)
        for (let i = 0; i < 50; i++)
          for (const [k, v] of Object.entries(customTokens(m, theme()))) {
            expect(k).toMatch(re(key))
            expect(v, k).toMatch(re(value))
          }
    })
  })
})
