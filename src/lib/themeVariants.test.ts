// Оттенки темы (theme.css, блоки .tv-*): у новых оттенков контраст по WCAG не ниже 4,5 — текст, подписи, кнопка, ссылки.
// Тёплую светлую (основную) не проверяем: её цвета утвердил владелец (CLAUDE.md).
import { describe, expect, it } from 'vitest'
import { DEFAULT_VARIANT, VARIANTS } from './theme'
// текст файла через Vite (?raw): без node:fs — проверка типов собирает тесты без описаний Node
import css from '../styles/theme.css?raw'
import init from '../../public/theme-init.js?raw'

/** Цвета блока, в селекторе которого есть .tv-<режим>-<оттенок> */
function tokens(cls: string): Record<string, string> {
  const at = css.indexOf(`.${cls} {`)
  expect(at, `нет блока .${cls} в theme.css`).toBeGreaterThan(-1)
  const body = css.slice(at, css.indexOf('}', at))
  return Object.fromEntries([...body.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]))
}
const lum = (h: string) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('оттенки темы', () => {
  it('у каждого оттенка есть блок цветов (в том числе превью основных)', () => {
    for (const mode of ['light', 'dark'] as const) for (const v of VARIANTS[mode]) expect(Object.keys(tokens(`tv-${mode}-${v}`)).length).toBeGreaterThan(5)
  })

  const fresh = (['light', 'dark'] as const).flatMap((mode) => VARIANTS[mode].filter((v) => mode === 'dark' || v !== DEFAULT_VARIANT[mode]).map((v) => `tv-${mode}-${v}`))
  for (const cls of fresh)
    it(`${cls}: текст, подписи, кнопка и ссылки читаются (≥ 4,5)`, () => {
      const t = tokens(cls)
      const pairs: [string, string, string][] = [
        ['текст / фон', t.text, t.bg],
        ['текст / карточка', t.text, t.surface],
        ['подпись / карточка', t.muted, t.surface],
        ['подпись / поле', t.muted, t['surface-2']],
        ['текст кнопки / кнопка', t['on-primary'], t.primary],
        ['ссылка / фон', t.link ?? t.primary, t.bg],
        ['ссылка / карточка', t.link ?? t.primary, t.surface],
      ]
      for (const [name, a, b] of pairs) expect(contrast(a, b), `${cls}: ${name}`).toBeGreaterThanOrEqual(4.5)
    })

  it('основная тёмная: превью (.tv-dark-blue) — те же цвета, что у сайта (@theme)', () => {
    const base = css.slice(css.indexOf('@theme static {'), css.indexOf('@keyframes'))
    for (const [k, v] of Object.entries(tokens('tv-dark-blue'))) expect(base, k).toContain(`--color-${k}: ${v};`)
  })

  it('theme-init.js знает все оттенки, и фон до загрузки — тот же, что в theme.css', () => {
    for (const mode of ['light', 'dark'] as const) for (const v of VARIANTS[mode]) expect(init, `${mode} ${v}`).toContain(`${v}: '${tokens(`tv-${mode}-${v}`).bg}'`)
  })

  // Кобальт, чернила, янтарь (22.12.2026): свои плюс / минус — читаются на карточке; линия графика видна (≥ 3)
  for (const v of ['cobalt', 'ink', 'honey'])
    for (const mode of ['light', 'dark'] as const)
      it(`${mode} ${v}: плюс, минус и линия графика на карточке`, () => {
        const t = tokens(`tv-${mode}-${v}`)
        const root = mode === 'light' ? ":root[data-theme='light']" : ":root:not([data-theme='light'])"
        const at = css.indexOf(`${root}[data-variant='${v}']:not([data-palette])`)
        expect(at).toBeGreaterThan(-1)
        const body = css.slice(at, css.indexOf('}', at))
        for (const k of ['profit', 'loss']) {
          const c = body.match(new RegExp(`--color-${k}:\\s*(#[0-9a-f]{6})`))?.[1]
          expect(c, k).toBeTruthy()
          expect(contrast(c!, t.surface), k).toBeGreaterThanOrEqual(4.5)
        }
        expect(contrast(t.primary, t.surface)).toBeGreaterThanOrEqual(3)
      })
})

// Аудит 04.12.2026, этап 4: цветной ТЕКСТ (мятный accent, жёлтый warning, фиолетовый текст пилюль primary-ink) читается на всех оттенках.
// Светлые оттенки берут accent / warning / primary-ink у основной светлой (.tv-light-warm), тёмные — из @theme.
describe('цветной текст на всех оттенках (≥ 4,5)', () => {
  const darkBase = (() => {
    const body = css.slice(css.indexOf('@theme static {'), css.indexOf('@keyframes'))
    return Object.fromEntries([...body.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]))
  })()
  const lightBase = tokens('tv-light-warm')
  /** цвет a поверх b с долей alpha — подложка вида bg-primary/15 */
  const mix = (a: string, b: string, alpha: number) =>
    '#' +
    [1, 3, 5]
      .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * alpha + parseInt(b.slice(i, i + 2), 16) * (1 - alpha)))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')

  for (const mode of ['light', 'dark'] as const)
    for (const v of VARIANTS[mode]) {
      const cls = `tv-${mode}-${v}`
      it(`${cls}: мятный, жёлтый и фиолетовый текст пилюль`, () => {
        const t = { ...(mode === 'light' ? lightBase : darkBase), ...tokens(cls) }
        const ink = t['primary-ink']
        expect(ink, 'нет --color-primary-ink').toBeTruthy()
        const pairs: [string, string, string][] = []
        for (const bg of ['bg', 'surface', 'surface-2']) {
          pairs.push([`accent / ${bg}`, t.accent, t[bg]], [`warning / ${bg}`, t.warning, t[bg]])
          // пилюли «Pro Plus», счётчики вкладок: bg-primary/10…/15 на карточке и фоне
          for (const a of [0.1, 0.15]) pairs.push([`primary-ink / primary ${a * 100}% на ${bg}`, ink, mix(t.primary, t[bg], a)])
        }
        // пилюля тарифа в шапке (PlanMenu) при наведении — bg-primary/20 на фоне страницы
        pairs.push(['primary-ink / primary 20% на bg', ink, mix(t.primary, t.bg, 0.2)])
        for (const [name, a, b] of pairs) expect(contrast(a, b), `${cls}: ${name}`).toBeGreaterThanOrEqual(4.5)
      })
    }
})
