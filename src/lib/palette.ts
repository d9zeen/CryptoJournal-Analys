/**
 * Палитра «плюса» и «минуса» — цвета прибыли и убытка по всему сайту (PnL, календарь, W / L).
 * По умолчанию 'classic' (зелёный и красный). Три палитры (FREE_PALETTES) — всем, остальные и своя пара — Pro / Pro Plus (проверка и в базе, миграции 0015, 0051).
 * Сами цвета — в src/styles/theme.css (:root[data-palette='…'], для обеих тем); здесь — список, переключение и что подходит к теме.
 * green_grey, tone_grey, quiet (владелец 26.12.2026: «должно сходиться с темами, которые уже есть») — как и classic, у каждой темы свои: в тон её краскам.
 * Своя пара ('own') — краски в profiles.palette_own, цвета считает lib/customTheme.ts (pairTokens) и ставит прямо на <html>.
 * Выбор хранится в профиле (profiles.palette) и копией в браузере — чтобы ставить его до первой отрисовки, без мигания.
 */
import type { Plan } from '@/types/db'
import { colorDistance, contrast, pairFromText, pairToText, pairTokens, type Pair } from './customTheme'

/** Порядок показа (на Basic доступные — первыми, см. PaletteStrip) */
export const PALETTES = [
  'classic', 'green_grey', 'tone_grey', 'quiet',
  'teal_salmon', 'sky_coral', 'cyan_wine', 'gold_indigo', 'emerald_ruby', 'aqua_tangerine', 'sage_terracotta',
] as const
export type Palette = (typeof PALETTES)[number]
/** Своя пара (26.12.2026) */
export const OWN = 'own'
export type PaletteChoice = Palette | typeof OWN

const KEY = 'cj-palette'
const OWN_KEY = 'cj-palette-own'

export const isPalette = (v: unknown): v is Palette => typeof v === 'string' && (PALETTES as readonly string[]).includes(v)

/** Доступны всем, в том числе на Basic (выбор владельца 07.11.2026); остальные — под замком до Pro */
export const FREE_PALETTES: readonly Palette[] = ['classic', 'teal_salmon', 'sky_coral']

const isPaid = (plan: Plan | undefined) => plan === 'pro' || plan === 'pro_plus'

/** Можно ли пользоваться палитрой на этом тарифе */
export const canUsePalette = (p: PaletteChoice, plan: Plan | undefined) => (FREE_PALETTES as readonly string[]).includes(p) || isPaid(plan)

/** Что стоит у человека: палитра из профиля; платная на Basic (Pro закончился) или неизвестная — классика */
export function chosenPalette(profile: { palette: string; palette_own?: string | null } | undefined, plan: Plan | undefined): { palette: PaletteChoice; own: Pair | null } {
  const own = pairFromText(profile?.palette_own)
  const p = profile?.palette
  const known = isPalette(p) || (p === OWN && own) ? (p as PaletteChoice) : 'classic'
  return { palette: canUsePalette(known, plan) ? known : 'classic', own }
}

// ——— на странице ———
let chosen: PaletteChoice = 'classic'
let ownPair: Pair | null = null
/** несохранённая пара, пока открыто меню «Свои цвета» */
let draft: Pair | null = null

/** Поставить цвета на <html>. Зовёт и смена темы (lib/theme.ts applyTheme): у светлой и тёмной своя пара разной светлоты */
export function paintPalette() {
  const root = document.documentElement
  const pair = draft ?? (chosen === OWN ? ownPair : null)
  const tokens = pair && pairTokens(root.dataset.theme === 'light' ? 'light' : 'dark', pair)
  for (const k of ['--color-profit', '--color-loss'] as const) {
    if (tokens) root.style.setProperty(k, tokens[k])
    else root.style.removeProperty(k)
  }
  // после цветов: графики на canvas перечитывают их, когда меняется data-palette
  const id = pair ? OWN : chosen
  if (id === 'classic') delete root.dataset.palette
  else root.dataset.palette = id
}

/** Поставить палитру на страницу и запомнить в браузере */
export function applyPalette(p: PaletteChoice, own: Pair | null = null) {
  chosen = p === OWN && !own ? 'classic' : p
  ownPair = own
  paintPalette()
  try {
    if (chosen === 'classic') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, chosen)
    if (chosen === OWN && own) localStorage.setItem(OWN_KEY, pairToText(own))
    else localStorage.removeItem(OWN_KEY)
  } catch {
    // хранилище недоступно — палитра всё равно стоит до перезагрузки
  }
}

/** До первой отрисовки (main.tsx): то, что стояло в прошлый раз */
export function restorePalette() {
  try {
    const v = localStorage.getItem(KEY)
    applyPalette(isPalette(v) || v === OWN ? v : 'classic', pairFromText(localStorage.getItem(OWN_KEY)))
  } catch {
    applyPalette('classic')
  }
}

/** Показать пару, не сохраняя (меню «Свои цвета»); null — вернуть то, что выбрано */
export function previewPair(pair: Pair | null) {
  draft = pair
  paintPalette()
}

// ——— что подходит к теме ———
export type Colors = { up: string; down: string }

/**
 * Подходит ли пара к нынешней теме: плюс и минус читаются на карточке (≥ 4,5) и не сливаются с цветом кнопок
 * (на янтаре золото и мандарин — как кнопка, винный почти не виден). classic, green_grey, tone_grey и quiet подходят ко всем оттенкам.
 * Классика подходит всегда: у каждого оттенка она своя.
 */
export function suitsTheme(p: PaletteChoice, c: Colors, theme: { surface: string; primary: string }): boolean {
  if (p === 'classic' || p === OWN) return true
  const both = [c.up, c.down]
  return both.every((x) => contrast(x, theme.surface) >= 4.5 && colorDistance(x, theme.primary) >= 14)
}

const HEX = /^#[0-9a-f]{6}$/i
export type ThemePalettes = {
  /** подходят к нынешней теме */
  fits: ReadonlySet<Palette>
  /** двойник → первая пара с теми же цветами: у чернил «Цвет темы и серый» = «Зелёный и серый» (своего цвета у темы нет) */
  twins: ReadonlyMap<Palette, Palette>
}
/** Палитры и тема, стоящая на странице сейчас. Цвета берём из theme.css — через невидимый элемент с data-palette */
export function themePalettes(): ThemePalettes {
  const root = document.documentElement
  const css = getComputedStyle(root)
  const read = (s: CSSStyleDeclaration, k: string) => s.getPropertyValue(k).trim()
  const theme = { surface: read(css, '--color-surface'), primary: read(css, '--color-primary') }
  if (!HEX.test(theme.surface) || !HEX.test(theme.primary)) return { fits: new Set(PALETTES), twins: new Map() }
  const probe = document.createElement('i')
  probe.hidden = true
  document.body.append(probe)
  const first = new Map<string, Palette>()
  const twins = new Map<Palette, Palette>()
  const fits = PALETTES.filter((p) => {
    probe.dataset.palette = p
    const s = getComputedStyle(probe)
    const c = { up: read(s, '--color-profit'), down: read(s, '--color-loss') }
    const same = first.get(c.up + c.down)
    if (same) twins.set(p, same)
    else first.set(c.up + c.down, p)
    return !HEX.test(c.up) || !HEX.test(c.down) || suitsTheme(p, c, theme)
  })
  probe.remove()
  return { fits: new Set(fits), twins }
}
