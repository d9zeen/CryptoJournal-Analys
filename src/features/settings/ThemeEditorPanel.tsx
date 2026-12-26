/**
 * Оболочка меню цветов поверх «Статистики»: «Своя тема» (ThemeEditor) и «Свои цвета» плюса и минуса (PairEditor).
 * Меню цветами сайта не перекрашивается (menuTokens). Пока открыто, нажатие на страницу выбирает часть, а не открывает ссылки.
 * ✕ / Esc / уход со страницы — закрыть без сохранения; цвета возвращает тот, кто открыл (на размонтировании).
 */
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { menuTokens, partColor, type AnyPart, type Mode, type Paint } from '@/lib/customTheme'
import { returnFocus } from '@/lib/focus'
import { radioKeys } from '@/lib/radioKeys'
import { prefersReducedMotion } from '@/lib/motion'
import { ThemePalette } from './ThemePalette'
import { setThemeEditor } from './themeEditorStore'

/** показать на странице, что красится: рамка на секунду */
export function flash(found: Iterable<Element>) {
  if (prefersReducedMotion()) return
  for (const e of new Set(found))
    if (!e.closest('[data-theme-editor]'))
      e.animate(
        [
          { outline: '2px solid var(--color-text)', outlineOffset: '2px' },
          { outline: '2px solid transparent', outlineOffset: '5px' },
        ],
        { duration: 900, easing: 'ease-out' },
      )
}

/** закрыть меню и вернуться туда, откуда открыли; фокус — на кнопку, которая его открыла */
export function useCloseEditor(back: string, focus: string) {
  const navigate = useNavigate()
  return () => {
    setThemeEditor(null)
    navigate(back)
    setTimeout(() => returnFocus(null, focus), 200)
  }
}

type Props<P extends AnyPart> = {
  title: string
  mode: Mode
  onMode: (m: Mode) => void
  parts: readonly P[]
  paints: Record<P, Paint>
  part: P
  onPart: (p: P) => void
  onPaint: (v: Paint) => void
  /** какая это часть на странице; null — нажали мимо */
  partOf: (el: Element) => P | null
  onRandom: () => void
  onReset: () => void
  onSave: () => void
  saving?: boolean
  onClose: () => void
  /** предупреждение или ошибка над кнопками */
  note?: ReactNode
}

export function ThemeEditorPanel<P extends AnyPart>(props: Props<P>) {
  const { title, mode, onMode, parts, paints, part, onPart, onPaint, onRandom, onReset, onSave, saving, onClose, note } = props
  const t = useT()
  const a = t.settings.appearance
  const c = a.custom
  const names: Record<AnyPart, string> = c.parts
  const { pathname } = useLocation()
  const panel = useRef<HTMLElement>(null)
  // обработчики страницы вешаются один раз, а зовут свежие partOf / onPart / onClose
  const now = useRef(props)
  useEffect(() => {
    now.current = props
  })

  // ушли со «Статистики» (кнопка «Назад») — меню закрывается
  const arrived = useRef(false)
  useEffect(() => {
    if (pathname === '/dashboard') arrived.current = true
    else if (arrived.current) setThemeEditor(null)
  }, [pathname])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.themeEdit = ''
    panel.current?.focus({ preventScroll: true })
    const inside = (e: Event) => e.target instanceof Element && !!e.target.closest('[data-theme-editor]')
    const hold = (e: Event) => {
      // полоса прокрутки (сам html) — работает как обычно
      if (!inside(e) && e.target !== root) e.preventDefault()
    }
    const click = (e: MouseEvent) => {
      if (inside(e) || !(e.target instanceof Element)) return
      e.preventDefault()
      e.stopPropagation()
      const p = now.current.partOf(e.target)
      if (p) now.current.onPart(p)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') now.current.onClose()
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
  }, [])

  return (
    <aside
      ref={panel}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      data-theme-editor
      style={menuTokens(mode) as CSSProperties}
      className="rise fixed right-4 bottom-4 z-40 max-h-[calc(100dvh-2rem)] w-[404px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-border bg-surface p-5 text-text shadow-2xl outline-none min-[1100px]:top-20 min-[1100px]:bottom-auto min-[1100px]:max-h-[calc(100dvh-6rem)]"
    >
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        <div className="flex items-center gap-2">
          <div role="radiogroup" aria-label={a.theme} onKeyDown={radioKeys} className="flex rounded-lg bg-surface-2 p-0.5 text-sm">
            {(['light', 'dark'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                tabIndex={mode === m ? 0 : -1}
                onClick={() => onMode(m)}
                className="rounded-md px-3 py-1 text-muted outline-text focus-visible:outline-2 aria-checked:bg-surface aria-checked:text-text"
              >
                {a[m]}
              </button>
            ))}
          </div>
          <button type="button" onClick={onClose} aria-label={c.close} title={c.close} className="-mr-2 rounded-lg p-2 text-muted outline-text hover:bg-surface-2 hover:text-text focus-visible:outline-2">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </header>

      <div
        role="radiogroup"
        aria-label={c.partsLabel}
        onKeyDown={radioKeys}
        className="mt-4 mb-4 grid"
        style={{ gridTemplateColumns: `repeat(${parts.length}, minmax(0, 1fr))` }}
      >
        {parts.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={part === p}
            tabIndex={part === p ? 0 : -1}
            data-theme-part={p}
            onClick={() => onPart(p)}
            className="group flex flex-col items-center gap-2 rounded-lg py-1.5 text-xs text-muted outline-text hover:text-text focus-visible:outline-2 aria-checked:font-semibold aria-checked:text-text"
          >
            <i
              className="size-9 rounded-full border border-border outline-offset-3 outline-text transition-transform duration-200 group-hover:scale-108 group-aria-checked:outline-2"
              style={{ background: partColor(mode, p, paints[p]) }}
            />
            {names[p]}
          </button>
        ))}
      </div>

      <ThemePalette mode={mode} part={part} value={paints[part]} onChange={onPaint} />

      {note && <div className="mt-5 text-sm">{note}</div>}
      <div className={`${note ? 'mt-4' : 'mt-6'} grid grid-cols-3 gap-2 max-sm:[&>button]:px-1.5`}>
        <Button variant="secondary" onClick={onRandom}>
          {c.random}
        </Button>
        <Button variant="secondary" onClick={onReset}>
          {c.reset}
        </Button>
        <Button onClick={onSave} disabled={saving}>
          {t.common.save}
        </Button>
      </div>
    </aside>
  )
}
