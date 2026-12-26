/**
 * Своя тема (23.12.2026, владелец: «чтобы человек мог сам настроить свою тему… красивенькую менюшку», выбрал обычную палитру).
 * Пять частей — кнопки, график, фон, карточки, логотип — красятся ОТДЕЛЬНО: тронул одну, остальные ни на тон не меняются
 * (владелец: «меняется прям всё — это не должно так работать»). Поэтому всё, что должно читаться (текст, ссылки, линия графика),
 * посчитано сразу под худший фон режима (WORST), а не под выбранный. Контраст проверяет customTheme.test.ts.
 * Краска части — оттенок h (0…360), насыщенность s (0…1, доля от возможной на этой светлоте) и ползунок l (0…1). Цвета — OKLCH.
 * Плюс и минус здесь не трогаем: у них своя палитра (lib/palette.ts); своя пара (26.12.2026) считается тут же — Pair, pairTokens.
 */

export type Mode = 'light' | 'dark'
export type Part = 'buttons' | 'chart' | 'bg' | 'cards' | 'logo'
export type Paint = { h: number; s: number; l: number }
export type CustomTheme = Record<Part, Paint>
export const PARTS: readonly Part[] = ['buttons', 'chart', 'bg', 'cards', 'logo']
/** Своя пара «плюс / минус» (26.12.2026): одна на светлую и тёмную — светлоту под фон режима подбирает partColor */
export type PairPart = 'up' | 'down'
export type Pair = Record<PairPart, Paint>
export const PAIR_PARTS: readonly PairPart[] = ['up', 'down']
/** всё, что красит палитра меню (settings/ThemePalette) */
export type AnyPart = Part | PairPart

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))

// ——— OKLCH ↔ sRGB ———
function toLinear(L: number, C: number, H: number): number[] {
  const a = C * Math.cos((H * Math.PI) / 180)
  const b = C * Math.sin((H * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}
/** наибольшая насыщенность, которую экран покажет при этой светлоте и оттенке */
function maxChroma(L: number, H: number): number {
  let lo = 0
  let hi = 0.37
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2
    if (toLinear(L, mid, H).every((x) => x >= -0.0005 && x <= 1.0005)) lo = mid
    else hi = mid
  }
  return lo
}
/** цвет OKLCH → #rrggbb (слишком насыщенный — ужимается до возможного) */
function oklch(L: number, C: number, H: number): string {
  L = clamp(L)
  const rgb = toLinear(L, Math.min(C, maxChroma(L, H)), H).map((x) => {
    x = clamp(x)
    return Math.round((x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255)
  })
  return `#${rgb.map((x) => x.toString(16).padStart(2, '0')).join('')}`
}
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
function fromHex(hex: string): { L: number; C: number; H: number } {
  const [r, g, b] = channels(hex)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, C: Math.hypot(A, B), H: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 }
}
/** Насколько цвета разные на глаз: 0 — одинаковые, около 10 — уже путаются рядом, 100 — чёрный и белый (OKLab) */
export function colorDistance(a: string, b: string): number {
  const [x, y] = [fromHex(a), fromHex(b)]
  const rad = Math.PI / 180
  return 100 * Math.hypot(x.L - y.L, x.C * Math.cos(x.H * rad) - y.C * Math.cos(y.H * rad), x.C * Math.sin(x.H * rad) - y.C * Math.sin(y.H * rad))
}
/** контраст по WCAG */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = channels(hex)
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

// ——— краски частей ———
/** «полная» насыщенность краски: дальше цвета кислотные */
const VIVID = 0.22
const vivid = (L: number, H: number) => Math.min(VIVID, maxChroma(clamp(L), H))
const paint = (L: number, s: number, H: number) => oklch(L, s * vivid(L, H), H)
/** двигать светлоту (dir), пока цвет не читается на всех фонах */
function solve(L: number, s: number, H: number, on: string[], min: number, dir: 1 | -1): string {
  let c = paint(L, s, H)
  for (let i = 0; i < 90 && on.some((b) => contrast(c, b) < min); i++) {
    L += dir * 0.01
    if (L < 0 || L > 1) break
    c = paint(L, s, H)
  }
  return c
}

/** светлота части по ползунку: [при 0, при 1] */
const RANGE: Record<Mode, Record<AnyPart, [number, number]>> = {
  dark: { buttons: [0.42, 0.97], chart: [0.55, 0.97], bg: [0.295, 0.08], cards: [0.3, 0.1], logo: [0.45, 0.9], up: [0.55, 0.97], down: [0.55, 0.97] },
  light: { buttons: [0.86, 0.2], chart: [0.62, 0.2], bg: [0.995, 0.885], cards: [1, 0.905], logo: [0.45, 0.9], up: [0.64, 0.2], down: [0.64, 0.2] },
}
/** плюс и минус в светлой теме темнеют не сразу: пара одна на обе темы, и яркий цвет, выбранный на тёмной, на белом не должен стать болотным */
const bend = (m: Mode, p: AnyPart) => (m === 'light' && (p === 'up' || p === 'down') ? 1.7 : 1)
const lightness = (m: Mode, p: AnyPart, l: number) => RANGE[m][p][0] + (RANGE[m][p][1] - RANGE[m][p][0]) * l ** bend(m, p)
/** оттенок фона и карточек — тихий: доля s от этой насыщенности */
const TINT: Record<Mode, number> = { dark: 0.05, light: 0.045 }
const INK = '#0b0b0a'
const WHITE = '#ffffff'
/** крайние карточка и поле режима: что читается на них, читается на любом выбранном фоне */
const WORST: Record<Mode, { card: string; field: string }> = {
  dark: { card: oklch(0.3, 0, 0), field: oklch(0.345, 0, 0) },
  light: { card: oklch(0.905, 0, 0), field: oklch(0.865, 0, 0) },
}

/** карточка режима, на которой плюс и минус обязаны читаться: самая светлая из тёмных оттенков и самая тёмная из светлых (theme.css) */
export const PAIR_CARD: Record<Mode, string> = { dark: '#1b1a18', light: '#f8f4ea' }

export const isSurface = (p: AnyPart) => p === 'bg' || p === 'cards'
/** ползунок вправо — темнее? (подписи «Светлее / Темнее») */
export const rightIsDarker = (m: Mode, p: AnyPart) => RANGE[m][p][1] < RANGE[m][p][0]

/** цвет части — ровно тот, что окажется на сайте */
export function partColor(m: Mode, p: AnyPart, { h, s, l }: Paint): string {
  const L = lightness(m, p, l)
  if (isSurface(p)) return oklch(L, s * TINT[m], h)
  if (p === 'logo') return paint(L, s * 0.9, h)
  if (p === 'up' || p === 'down') return solve(L, s, h, [PAIR_CARD[m]], 4.5, m === 'dark' ? 1 : -1)
  if (p === 'chart') return solve(L, s, h, [WORST[m].card], 3.05, m === 'dark' ? 1 : -1)
  // надпись на кнопке — белая или тёмная; если не читается ни та, ни другая — кнопка чуть темнее, под белую
  const c = paint(L, s, h)
  return Math.max(contrast(c, WHITE), contrast(c, INK)) >= 4.55 ? c : solve(L, s, h, [WHITE], 4.55, -1)
}
/** клетка палитры: как partColor, но у фона и карточек — насыщеннее, иначе оттенки не различить */
export const swatchColor = (m: Mode, p: AnyPart, v: Paint) => (isSurface(p) && v.s > 0 ? oklch(m === 'dark' ? 0.55 : 0.8, v.s * 0.11, v.h) : partColor(m, p, v))

/** Токены theme.css для своей темы: ставятся на <html> поверх светлой / тёмной */
export function customTokens(m: Mode, t: CustomTheme): Record<string, string> {
  const dark = m === 'dark'
  const btn = partColor(m, 'buttons', t.buttons)
  const on = contrast(btn, WHITE) >= 4.5 ? WHITE : INK
  const chart = partColor(m, 'chart', t.chart)
  const link = solve(dark ? 0.72 : 0.48, t.buttons.s * 0.9, t.buttons.h, [WORST[m].field], 4.6, dark ? 1 : -1)
  const cardL = lightness(m, 'cards', t.cards.l)
  const card = (dL: number, k: number) => oklch(cardL + (dark ? dL : -dL), t.cards.s * TINT[m] * k, t.cards.h)
  const logoL = lightness(m, 'logo', t.logo.l)
  // доли портфеля — цветом графика, от крупной к мелкой
  const alloc = (dark ? [0.82, 0.68, 0.54, 0.43] : [0.42, 0.55, 0.7, 0.81]).map((L) => paint(L, t.chart.s * 0.9, t.chart.h))
  const other = dark ? '#474644' : '#cfcecb'
  const ink = (bg: string) => (contrast(bg, WHITE) >= 4.5 ? WHITE : INK)
  const text = dark ? '#f0efee' : '#191816'
  return {
    '--color-bg': partColor(m, 'bg', t.bg),
    '--color-surface': partColor(m, 'cards', t.cards),
    '--color-surface-2': card(0.042, 1.1),
    '--color-border': card(0.1, 1),
    '--color-text': text,
    '--color-muted': dark ? '#d2d1cf' : '#3d3c39',
    '--color-primary': btn,
    '--color-primary-hover': `color-mix(in srgb, ${btn} 86%, ${on === INK ? WHITE : '#000000'})`,
    '--color-on-primary': on,
    '--color-link': link,
    '--color-primary-ink': link,
    '--color-accent': link,
    '--color-accent-fill': btn,
    '--color-warning': dark ? '#f2b95a' : '#7a4a05',
    '--color-chart': chart,
    '--hero-up': chart,
    '--hero-down': dark ? '#6b6a68' : '#adaba8',
    '--color-logo-tile': partColor(m, 'cards', t.cards),
    '--color-logo': partColor(m, 'logo', t.logo),
    '--color-eye-iris-core': oklch(0.94, t.logo.s * 0.05, t.logo.h),
    '--color-eye-iris': partColor(m, 'logo', t.logo),
    '--color-eye-iris-edge': oklch(logoL * 0.48, t.logo.s * 0.12, t.logo.h),
    '--color-eye-sclera': '#eeede8',
    '--color-alloc-1': alloc[0],
    '--color-alloc-2': alloc[1],
    '--color-alloc-3': alloc[2],
    '--color-alloc-4': alloc[3],
    '--color-alloc-other': other,
    '--color-alloc-ink-1': ink(alloc[0]),
    '--color-alloc-ink-2': ink(alloc[1]),
    '--color-alloc-ink-3': ink(alloc[2]),
    '--color-alloc-ink-4': ink(alloc[3]),
    '--color-alloc-ink-other': ink(other),
  }
}

/** Спокойные чёрно-белые цвета самого меню: оно не перекрашивается вместе с сайтом */
const PLAIN: Record<Mode, CustomTheme> = {
  dark: { buttons: { h: 90, s: 0, l: 0.95 }, chart: { h: 90, s: 0, l: 0.95 }, bg: { h: 90, s: 0.1, l: 0.68 }, cards: { h: 90, s: 0.1, l: 0.58 }, logo: { h: 90, s: 0, l: 0.6 } },
  light: { buttons: { h: 90, s: 0, l: 0.95 }, chart: { h: 90, s: 0, l: 0.95 }, bg: { h: 90, s: 0.1, l: 0.3 }, cards: { h: 90, s: 0.1, l: 0.05 }, logo: { h: 90, s: 0, l: 0.6 } },
}
export const menuTokens = (m: Mode) => customTokens(m, PLAIN[m])

/** С чего начать: краски нынешнего оттенка (read — значение токена), чтобы при открытии меню сайт не менялся */
export function themeFromTokens(m: Mode, read: (token: string) => string): CustomTheme {
  const one = (p: Part, token: string): Paint => {
    const hex = read(token).trim().toLowerCase()
    if (!/^#[0-9a-f]{6}$/.test(hex)) return PLAIN[m][p]
    const { L, C, H } = fromHex(hex)
    const [a, b] = RANGE[m][p]
    const full = isSurface(p) ? TINT[m] : vivid(L, H) * (p === 'logo' ? 0.9 : 1)
    const s = clamp(C / Math.max(full, 0.001))
    return { h: Math.round(H) % 360, s: !isSurface(p) && C < 0.02 ? 0 : s, l: clamp((L - a) / (b - a)) }
  }
  return { buttons: one('buttons', '--color-primary'), chart: one('chart', '--color-chart'), bg: one('bg', '--color-bg'), cards: one('cards', '--color-surface'), logo: one('logo', '--color-eye-iris') }
}

// ——— своя пара «плюс / минус» ———
export const pairTokens = (m: Mode, p: Pair): Record<'--color-profit' | '--color-loss', string> => ({ '--color-profit': partColor(m, 'up', p.up), '--color-loss': partColor(m, 'down', p.down) })
/** С чего начать свою пару: цвета, которые стоят сейчас */
export function pairFromTokens(m: Mode, read: (token: string) => string): Pair {
  const one = (p: PairPart, token: string): Paint => {
    const hex = read(token).trim().toLowerCase()
    if (!/^#[0-9a-f]{6}$/.test(hex)) return { h: p === 'up' ? 155 : 20, s: 0.8, l: 0.5 }
    const { L, C, H } = fromHex(hex)
    const [a, b] = RANGE[m][p]
    return { h: Math.round(H) % 360, s: C < 0.02 ? 0 : clamp(C / Math.max(vivid(L, H), 0.001)), l: clamp((L - a) / (b - a)) ** (1 / bend(m, p)) }
  }
  return { up: one('up', '--color-profit'), down: one('down', '--color-loss') }
}
/** Плюс и минус почти не отличить — хотя бы в одном режиме (в светлой жёлтый темнеет до оливкового и сходится с зелёным) */
export const pairTooClose = (p: Pair) => (['light', 'dark'] as const).some((m) => colorDistance(partColor(m, 'up', p.up), partColor(m, 'down', p.down)) < 14)
/** Пара строкой для профиля (profiles.palette_own, проверка вида — миграция 0051): «155-80-50:20-80-50» — оттенок, насыщенность %, ползунок % */
export const pairToText = (p: Pair) => PAIR_PARTS.map((k) => [Math.round(p[k].h) % 360, Math.round(p[k].s * 100), Math.round(p[k].l * 100)].join('-')).join(':')
export function pairFromText(v: unknown): Pair | null {
  const m = typeof v === 'string' && /^(\d{1,3})-(\d{1,3})-(\d{1,3}):(\d{1,3})-(\d{1,3})-(\d{1,3})$/.exec(v)
  if (!m) return null
  const one = (i: number): Paint => ({ h: Number(m[i]) % 360, s: clamp(Number(m[i + 1]) / 100), l: clamp(Number(m[i + 2]) / 100) })
  return { up: one(1), down: one(4) }
}

// ——— хранение (в браузере, как и остальные темы) ———
const KEY: Record<Mode, string> = { light: 'cj-custom-light', dark: 'cj-custom-dark' }

/** своя тема режима; нет или испорчена — null. css рядом с красками — для public/theme-init.js (цвета до загрузки приложения) */
export function readCustom(m: Mode): CustomTheme | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY[m]) ?? 'null') as { paints?: Record<string, Partial<Paint> | undefined> } | null
    if (!raw?.paints) return null
    const out = {} as CustomTheme
    for (const p of PARTS) {
      const v = raw.paints[p]
      if (!v || ![v.h, v.s, v.l].every((x) => typeof x === 'number' && Number.isFinite(x))) return null
      out[p] = { h: v.h! >= 0 && v.h! < 360 ? v.h! : 0, s: clamp(v.s!), l: clamp(v.l!) }
    }
    return out
  } catch {
    return null
  }
}
export function writeCustom(m: Mode, t: CustomTheme): boolean {
  try {
    localStorage.setItem(KEY[m], JSON.stringify({ paints: t, css: customTokens(m, t) }))
    return true
  } catch {
    return false // хранилище недоступно
  }
}
