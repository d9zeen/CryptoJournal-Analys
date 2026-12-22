/**
 * Тема оформления: светлая (по умолчанию, решение владельца 07.11.2026) или тёмная.
 * На странице светлая — атрибут data-theme="light" на <html>; без атрибута — тёмная (базовые цвета theme.css).
 * Хранится в браузере (localStorage) — у каждого устройства своя, в базу не пишем.
 * Цвета обеих тем — в src/styles/theme.css.
 * До загрузки приложения тему ставит public/theme-init.js (иначе при светлой теме мигал бы тёмный фон) —
 * ключ и значения там те же, менять вместе.
 */
import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'

/**
 * Оттенки (04.12.2026, кобальт / чернила / янтарь — 22.12.2026): у каждого режима по четыре. Порядок — как в настройках: сначала кобальт, чернила, янтарь, последним — единственный фиолетовый (владелец 22.12.2026).
 * По умолчанию — DEFAULT_VARIANT (тёплая светлая / сине-чёрная тёмная), а не первый в списке. Выбранный раньше убранный оттенок (graphite, black, white, sage) = основной.
 * На странице — data-variant на <html> (у основного атрибута нет); цвета — theme.css. Названий нет: в настройках — превью (ThemeVariants).
 * Выбор помнится для каждого режима отдельно: кнопка в шапке меняет режим, а оттенок у режима остаётся свой.
 */
export const VARIANTS = {
  light: ['cobalt', 'ink', 'honey', 'warm'],
  dark: ['cobalt', 'ink', 'honey', 'blue'],
} as const
export type Variant<T extends Theme = Theme> = (typeof VARIANTS)[T][number]
export const DEFAULT_VARIANT: { [T in Theme]: Variant<T> } = { light: 'warm', dark: 'blue' }
const VARIANT_KEY: Record<Theme, string> = { light: 'cj-theme-light', dark: 'cj-theme-dark' }

// v2: 08.11.2026 сброшен старый выбор (у многих осталась «тёмная» с тех пор, когда она была по умолчанию) — все снова начинают со светлой
const KEY = 'cj-theme-v2'
const listeners = new Set<() => void>()

export function readTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light' // приватный режим / запрет хранилища
  }
}

/** Оттенок режима (нет выбора / неизвестный — основной) */
export function readVariant<T extends Theme>(theme: T): Variant<T> {
  const list = VARIANTS[theme] as readonly string[]
  try {
    const v = localStorage.getItem(VARIANT_KEY[theme])
    if (v && list.includes(v)) return v as Variant<T>
  } catch {
    // хранилище недоступно
  }
  return DEFAULT_VARIANT[theme]
}

/** Поставить тему на страницу (без сохранения) — вызывается до первой отрисовки в main.tsx */
export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'light') root.dataset.theme = 'light'
  else delete root.dataset.theme
  const variant = readVariant(theme)
  if (variant === DEFAULT_VARIANT[theme]) delete root.dataset.variant
  else root.dataset.variant = variant
  // цвет панели браузера на телефоне — как фон страницы (--color-bg из theme.css)
  const bg = getComputedStyle(root).getPropertyValue('--color-bg').trim()
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
}

export function setTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // не сохранилось — тема всё равно сменится до перезагрузки
  }
  const root = document.documentElement
  const swap = () => applyTheme(theme)
  // плавная смена цветов, где браузер умеет: data-vt="theme" — мягкое растворение без сдвига (theme.css)
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (document.startViewTransition && !reduce) {
    root.dataset.vt = 'theme'
    document.startViewTransition(swap).finished.finally(() => delete root.dataset.vt)
  } else swap()
  listeners.forEach((l) => l())
}

/** Выбрать оттенок: режим ставится тот, к которому он относится (тёмный оттенок из светлой темы — сразу в тёмную) */
export function setVariant(theme: Theme, variant: Variant) {
  try {
    localStorage.setItem(VARIANT_KEY[theme], variant)
  } catch {
    // не сохранилось — оттенок всё равно сменится до перезагрузки
  }
  setTheme(theme)
}

/** Оттенок режима — для превью в настройках */
export function useVariant<T extends Theme>(theme: T): Variant<T> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => readVariant(theme),
  )
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    readTheme,
  )
}
