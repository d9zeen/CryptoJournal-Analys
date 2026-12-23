import { useSyncExternalStore } from 'react'
import type { Dict } from './ru'
import { isOutdated, reloadIfOutdated } from '@/lib/freshness'
import { getLang, setLang as storeLang, subscribeLang, type Lang } from '@/lib/locale'

/**
 * Словари грузятся отдельными файлами: только язык сайта (аудит 04.12.2026 — ru + en вместе весили ~153 КБ на каждой странице).
 * До первой отрисовки main.tsx ждёт loadLang(getLang()); смена языка — setLang: сначала догружает словарь, потом переключает.
 */
const dicts: Partial<Record<Lang, Dict>> = {}
const loaders: Record<Lang, () => Promise<Dict>> = {
  en: () => import('./en').then((m) => m.en),
  ru: () => import('./ru').then((m) => m.ru),
}

/** Загрузить словарь языка (повторно — сразу) */
export function loadLang(lang: Lang): Promise<void> {
  if (dicts[lang]) return Promise.resolve()
  return loaders[lang]().then((d) => {
    dicts[lang] = d
  })
}

/** Словарь уже есть в памяти (тесты подставляют оба сразу) */
export function registerDict(lang: Lang, dict: Dict) {
  dicts[lang] = dict
}

/** Сменить язык: словарь догружается, потом всё приложение перерисовывается на новом языке */
export async function setLang(lang: Lang): Promise<void> {
  try {
    await loadLang(lang)
  } catch {
    // словарь не загрузился: сайт обновили — вкладка перезагрузится уже на новом языке; нет связи — остаётся прежний язык
    if (await isOutdated()) {
      storeLang(lang)
      void reloadIfOutdated()
    }
    return
  }
  storeLang(lang)
}

/** Текущий язык; компонент перерисуется при смене */
export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLang, getLang)
}

export type { Lang }

function dictFor(lang: Lang): Dict {
  const d = dicts[lang] ?? Object.values(dicts)[0]
  if (!d) throw new Error(`i18n: словарь «${lang}» не загружен (loadLang до первой отрисовки)`)
  return d
}

/** Доступ к текстам: const t = useT(); t.auth.login.title */
export function useT(): Dict {
  return dictFor(useLang())
}

/** Тексты вне компонентов (например, в обработчиках) — по текущему языку */
export function getT(): Dict {
  return dictFor(getLang())
}

/** Подстановка параметров: fmt('Привет, {name}', { name: 'Аня' }) */
export function fmt(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(params[key] ?? `{${key}}`))
}

const pluralRules: Record<Lang, Intl.PluralRules> = { en: new Intl.PluralRules('en-US'), ru: new Intl.PluralRules('ru-RU') }

/**
 * Число со словом в нужной форме: plural(3, { one: '{n} сделка', few: '{n} сделки', many: '{n} сделок' }).
 * В английском форм две: one (1 trade) и many (2 trades); few там равна many.
 */
export function plural(n: number, forms: { one: string; few: string; many: string }): string {
  const rule = pluralRules[getLang()].select(n)
  const form = rule === 'one' ? forms.one : rule === 'few' ? forms.few : forms.many
  return fmt(form, { n })
}
