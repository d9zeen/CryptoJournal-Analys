/**
 * Заголовок «Разбора» с периодом (23.12.2026, вместо плашки периода): «Разбор сделок за всё время ⌄» — слова периода и есть кнопка.
 * По нажатию — короткий список: неделя, месяц, всё время, свой диапазон (открывает тот же календарь, что в «Статистике»).
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useT } from '@/i18n'
import type { CustomRange, PeriodPreset } from '@/lib/period'
import { DateRangePicker, formatRange } from '@/components/DateRangePicker'

type Props = { title: string; /** уровень заголовка: на главной h1 уже есть */ as?: 'h1' | 'h3'; preset: PeriodPreset; custom: CustomRange; onPreset: (p: PeriodPreset) => void; onCustom: (c: CustomRange) => void }

const OPTIONS: PeriodPreset[] = ['week', 'month', 'all', 'custom']

export function PeriodTitle({ title, as: Heading = 'h1', preset, custom, onPreset, onCustom }: Props) {
  const t = useT()
  const [open, setOpen] = useState<'menu' | 'dates' | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const closeDates = useCallback(() => setOpen(null), [])

  useEffect(() => {
    if (open !== 'menu') return
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(null)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  function onKeys(e: KeyboardEvent) {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key]
    if (next !== undefined) {
      e.preventDefault()
      items[(next + items.length) % items.length].focus()
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(null)
      if (e.key === 'Escape') button.current?.focus()
    }
  }

  const words = preset === 'custom' && custom.from ? formatRange(custom) : preset === 'custom' ? t.period.custom : t.analysis.period[preset]

  return (
    <div ref={box} data-analysis-controls className="relative flex flex-wrap items-baseline gap-x-2 self-start text-xl font-semibold sm:text-2xl">
      <Heading>{title}</Heading>
      <div className="relative">
        <button
          ref={button}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open !== null}
          aria-label={`${t.period.label}: ${words}`}
          data-period={preset}
          onClick={() => setOpen(open ? null : 'menu')}
          className="group flex items-center gap-1.5 rounded-md text-primary"
        >
          <span className="border-b border-current/30 transition-colors group-hover:border-current">{words}</span>
          <svg viewBox="0 0 24 24" className={`size-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        {open === 'menu' && (
          <div
            ref={menu}
            role="menu"
            aria-label={t.period.label}
            onKeyDown={onKeys}
            className="rise absolute top-full left-0 z-40 mt-2 min-w-44 sm:min-w-52 rounded-xl border border-border bg-surface p-1.5 text-sm font-normal shadow-lg"
          >
            {OPTIONS.map((p) => (
              <button
                key={p}
                type="button"
                role="menuitemradio"
                aria-checked={preset === p}
                tabIndex={-1}
                onClick={() => {
                  if (p === 'custom') return setOpen('dates')
                  onPreset(p)
                  setOpen(null)
                  button.current?.focus()
                }}
                className={`flex w-full items-center justify-between gap-6 rounded-lg px-3 py-2 text-left transition-colors hover:bg-surface-2 ${preset === p ? 'font-medium text-text' : 'text-muted hover:text-text'}`}
              >
                {t.period[p]}
                {preset === p && (
                  <svg viewBox="0 0 24 24" className="size-4 text-primary" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
      {open === 'dates' && (
        <div className="text-sm font-normal">
          <DateRangePicker
            align="left"
            value={custom}
            anchor={box}
            onClose={closeDates}
            onApply={(r) => {
              onCustom(r)
              onPreset('custom')
              setOpen(null)
              button.current?.focus()
            }}
          />
        </div>
      )}
    </div>
  )
}
