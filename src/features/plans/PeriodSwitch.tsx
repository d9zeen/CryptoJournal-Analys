import { fmt, useT } from '@/i18n'
import { radioKeys } from '@/lib/radioKeys'
import { PERIODS, type Months } from '@/lib/plans'

/**
 * Срок подписки: 1 / 3 / 6 / 12 мес (владелец 30.11.2026) — капсула вариантов, у длинных сроков — скидка «−5 %».
 * Выбранный — цвета кнопок. Главная (PlanCards) и «Тарифы» (PlansPage). Стрелки — lib/radioKeys.
 * На телефоне (уже 640px) подписи короткие («3 мес»), чтобы капсула стояла в одну строку; имя для чтецов — всегда полное (aria-label).
 */
export function PeriodSwitch({
  value,
  onChange,
  className = '',
  compact = false,
}: {
  value: Months
  onChange: (m: Months) => void
  className?: string
  /** короткие подписи «3 мес» на любой ширине — в узком окне «Купить» */
  compact?: boolean
}) {
  const p = useT().plans
  return (
    <div
      role="radiogroup"
      aria-label={p.periods.label}
      data-periods
      onKeyDown={radioKeys}
      className={`inline-flex max-w-full justify-center gap-0.5 rounded-full sm:gap-1 border border-border bg-surface p-1 ${className}`}
    >
      {PERIODS.map(({ months, discount }) => {
        const on = months === value
        const key = String(months) as keyof typeof p.periods.names
        const off = discount > 0 ? fmt(p.periods.off, { d: Math.round(discount * 100) }) : ''
        return (
          <button
            key={months}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            data-months={months}
            aria-label={off ? `${p.periods.names[key]} ${off}` : p.periods.names[key]}
            onClick={() => onChange(months)}
            className={`flex min-h-10 items-center gap-1 rounded-full px-2.5 text-sm sm:gap-1.5 sm:px-3.5 font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              on ? 'bg-primary text-on-primary' : 'text-muted hover:text-text'
            }`}
          >
            <span className={compact ? '' : 'sm:hidden'}>{p.periods.short[key]}</span>
            {!compact && <span className="hidden sm:inline">{p.periods.names[key]}</span>}
            {off && <span className={`num text-xs font-bold ${on ? 'text-on-primary/85' : 'text-accent'}`}>{off}</span>}
          </button>
        )
      })}
    </div>
  )
}
