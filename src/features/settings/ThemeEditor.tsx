/**
 * Меню «Своя тема» (23.12.2026, выбор владельца — «Обычная палитра» из живых макетов). Открывается из «Настройки → Оформление»
 * поверх «Статистики»: там видны все пять частей сразу. Выбрал часть (кружок или нажал прямо на неё на странице) — красится только она.
 * Меню цветами сайта не перекрашивается (menuTokens). У светлой и тёмной — свои краски. «Сохранить» — запомнить (localStorage),
 * ✕ / Esc / уход со страницы — вернуть как было. Расчёт цветов — lib/customTheme.ts.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { menuTokens, partColor, PARTS, type CustomTheme, type Mode, type Paint, type Part } from '@/lib/customTheme'
import { returnFocus } from '@/lib/focus'
import { radioKeys } from '@/lib/radioKeys'
import { prefersReducedMotion } from '@/lib/motion'
import { applyTheme, readTheme, saveCustomThemes, startingTheme } from '@/lib/theme'
import { ThemePalette } from './ThemePalette'
import { setThemeEditorOpen } from './themeEditorStore'

/** линия графика на странице — svg, где есть цвет --color-chart */
const CHART = '[stroke="var(--color-chart)"], .stroke-chart'

/** какую часть сайта нажали */
function partOf(el: Element): Part {
  if (el.closest('header') && el.closest('a')?.querySelector('canvas')) return 'logo'
  if (el.closest('.bg-primary')) return 'buttons'
  if (el.closest('svg')?.querySelector(CHART)) return 'chart'
  return el.closest('.bg-surface') ? 'cards' : 'bg'
}

/** показать на странице, что красится: рамка на секунду */
function flash(part: Part) {
  if (prefersReducedMotion()) return
  const all = (sel: string) => [...document.querySelectorAll(sel)].filter((e) => !e.closest('[data-theme-editor]'))
  const found = {
    logo: () => all('header canvas'),
    buttons: () => all('main button.bg-primary, main a.bg-primary, header .bg-primary'),
    chart: () => all(CHART).map((e) => e.closest('svg')!),
    cards: () => all('main .bg-surface, header nav'),
    bg: () => all('main'),
  }[part]()
  for (const e of new Set(found))
    e.animate(
      [
        { outline: '2px solid var(--color-text)', outlineOffset: '2px' },
        { outline: '2px solid transparent', outlineOffset: '5px' },
      ],
      { duration: 900, easing: 'ease-out' },
    )
}

export default function ThemeEditor() {
  const t = useT()
  const a = t.settings.appearance
  const c = a.custom
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const panel = useRef<HTMLElement>(null)
  const [mode, setMode] = useState<Mode>(readTheme)
  // краски при открытии (к ним возвращает «Сбросить») и нынешние
  const [start] = useState(() => ({ light: startingTheme('light'), dark: startingTheme('dark') }))
  const [draft, setDraft] = useState<Record<Mode, CustomTheme>>(start)
  const [part, setPart] = useState<Part>('buttons')
  const theme = draft[mode]

  const pick = (p: Part) => {
    setPart(p)
    flash(p)
  }
  const paint = (v: Paint) => setDraft((d) => ({ ...d, [mode]: { ...d[mode], [part]: v } }))
  const close = () => {
    setThemeEditorOpen(false)
    navigate('/settings#look')
    setTimeout(() => returnFocus(null, '[data-custom-theme]'), 200)
  }

  useEffect(() => applyTheme(mode, theme), [mode, theme])
  // закрыли без сохранения — страница снова как была; после «Сохранить» это уже своя тема
  useEffect(() => () => applyTheme(readTheme()), [])

  // ушли со «Статистики» (кнопка «Назад») — меню закрывается
  const arrived = useRef(false)
  useEffect(() => {
    if (pathname === '/dashboard') arrived.current = true
    else if (arrived.current) setThemeEditorOpen(false)
  }, [pathname])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.themeEdit = ''
    panel.current?.focus({ preventScroll: true })
    const inside = (e: Event) => e.target instanceof Element && !!e.target.closest('[data-theme-editor]')
    // пока меню открыто, нажатие на страницу выбирает часть, а не открывает ссылки и списки
    const hold = (e: Event) => {
      // полоса прокрутки (сам html) — работает как обычно
      if (!inside(e) && e.target !== root) e.preventDefault()
    }
    const click = (e: MouseEvent) => {
      if (inside(e) || !(e.target instanceof Element)) return
      e.preventDefault()
      e.stopPropagation()
      pick(partOf(e.target))
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('mousedown', hold, true)
    document.addEventListener('click', click, true)
    document.addEventListener('keydown', key)
    return () => {
      delete root.dataset.themeEdit
      document.removeEventListener('mousedown', hold, true)
      document.removeEventListener('click', click, true)
      document.removeEventListener('keydown', key)
    }
    // pick и close пользуются только setState и navigate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const save = () => {
    const changed = (['light', 'dark'] as const).filter((m) => m === mode || draft[m] !== start[m])
    saveCustomThemes(mode, Object.fromEntries(changed.map((m) => [m, draft[m]])))
    close()
  }
  const random = () => {
    const surface = part === 'bg' || part === 'cards'
    paint({ h: Math.round(Math.random() * 359), s: 0.5 + Math.random() * 0.5, l: surface ? theme[part].l : 0.35 + Math.random() * 0.35 })
  }

  return (
    <aside
      ref={panel}
      role="dialog"
      aria-label={c.title}
      tabIndex={-1}
      data-theme-editor
      style={menuTokens(mode) as CSSProperties}
      className="rise fixed right-4 bottom-4 z-40 max-h-[calc(100dvh-2rem)] w-[404px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-border bg-surface p-5 text-text shadow-2xl outline-none min-[1100px]:top-20 min-[1100px]:bottom-auto min-[1100px]:max-h-[calc(100dvh-6rem)]"
    >
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{c.title}</h2>
        <div className="flex items-center gap-2">
          <div role="radiogroup" aria-label={a.theme} onKeyDown={radioKeys} className="flex rounded-lg bg-surface-2 p-0.5 text-sm">
            {(['light', 'dark'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                tabIndex={mode === m ? 0 : -1}
                onClick={() => setMode(m)}
                className="rounded-md px-3 py-1 text-muted outline-text focus-visible:outline-2 aria-checked:bg-surface aria-checked:text-text"
              >
                {a[m]}
              </button>
            ))}
          </div>
          <button type="button" onClick={close} aria-label={c.close} title={c.close} className="-mr-2 rounded-lg p-2 text-muted outline-text hover:bg-surface-2 hover:text-text focus-visible:outline-2">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </header>

      <div role="radiogroup" aria-label={c.partsLabel} onKeyDown={radioKeys} className="mt-4 mb-4 grid grid-cols-5">
        {PARTS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={part === p}
            tabIndex={part === p ? 0 : -1}
            data-theme-part={p}
            onClick={() => pick(p)}
            className="group flex flex-col items-center gap-2 rounded-lg py-1.5 text-xs text-muted outline-text hover:text-text focus-visible:outline-2 aria-checked:font-semibold aria-checked:text-text"
          >
            <i
              className="size-9 rounded-full border border-border outline-offset-3 outline-text transition-transform duration-200 group-hover:scale-108 group-aria-checked:outline-2"
              style={{ background: partColor(mode, p, theme[p]) }}
            />
            {c.parts[p]}
          </button>
        ))}
      </div>

      <ThemePalette mode={mode} part={part} value={theme[part]} onChange={paint} />

      <div className="mt-6 grid grid-cols-3 gap-2 max-sm:[&>button]:px-1.5">
        <Button variant="secondary" onClick={random}>
          {c.random}
        </Button>
        <Button variant="secondary" onClick={() => setDraft((d) => ({ ...d, [mode]: start[mode] }))}>
          {c.reset}
        </Button>
        <Button onClick={save}>{t.common.save}</Button>
      </div>
    </aside>
  )
}
