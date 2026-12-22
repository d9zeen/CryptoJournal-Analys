import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useT } from '@/i18n'
import type { CustomRange, PeriodPreset } from '@/lib/period'
import { DateRangePicker, formatRange } from './DateRangePicker'
import { radioKeys } from '@/lib/radioKeys'

type Props = {
  preset: PeriodPreset
  custom: CustomRange
  onPreset: (p: PeriodPreset) => void
  onCustom: (c: CustomRange) => void
  /** название группы для дикторов — когда на странице два переключателя периода */
  label?: string
}

/**
 * Период: Неделя / Месяц / Всё время / Свой диапазон.
 * «Свой диапазон» открывает календарь; период меняется только после «Применить».
 * На кнопке — выбранные даты («1 окт. — 15 окт.»); уже sm — только иконка (подпись в aria-label / title).
 */
export function PeriodFilter({ preset, custom, onPreset, onCustom, label }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  const presets: PeriodPreset[] = ['week', 'month', 'all']
  const hasCustom = preset === 'custom' && !!custom.from
  const customLabel = hasCustom ? formatRange(custom) : t.period.custom

  const item = (active: boolean) =>
    `relative z-10 flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm transition-colors sm:px-3 ${active ? 'text-text' : 'text-muted hover:text-text'}`

  // №13: подложка выбранной кнопки переезжает (translateX + ширина, 0.35s), а не перескакивает
  const group = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null)
  useLayoutEffect(() => {
    const el = group.current?.querySelector<HTMLElement>('[aria-checked="true"]')
    const measure = () => setPill(el ? { x: el.offsetLeft, w: el.offsetWidth } : null)
    measure()
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [preset, customLabel])

  return (
    <div ref={box} className="relative max-w-full">
      <div
        ref={group}
        className="relative flex max-w-full overflow-x-auto rounded-lg border border-border bg-surface p-1"
        role="radiogroup"
        aria-label={label ?? t.period.label}
        onKeyDown={radioKeys}
      >
        {pill && (
          <span
            aria-hidden
            className="absolute top-1 bottom-1 left-0 rounded-md bg-surface-2 transition-[transform,width] duration-[350ms] ease-[var(--ease-snap)]"
            style={{ transform: `translateX(${pill.x}px)`, width: pill.w }}
          />
        )}
        {presets.map((p) => (
          <button key={p} type="button" role="radio" aria-checked={preset === p} tabIndex={preset === p ? 0 : -1} onClick={() => onPreset(p)} className={item(preset === p)}>
            {t.period[p]}
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={preset === 'custom'}
          tabIndex={preset === 'custom' ? 0 : -1}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen((o) => !o)}
          aria-label={customLabel}
          title={customLabel}
          className={`${item(preset === 'custom' || open)} ${open && preset !== 'custom' ? 'bg-surface-2/60' : ''}`}
        >
          <svg
            viewBox="0 0 24 24"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z" />
          </svg>
          {/* на телефоне — только иконка календаря, иначе «Свой диапазон» не помещается в 390 px */}
          <span className="hidden sm:inline">{customLabel}</span>
        </button>
      </div>
      {open && (
        <DateRangePicker
          value={custom}
          anchor={box}
          onClose={close}
          onApply={(r) => {
            onCustom(r)
            onPreset('custom')
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}
