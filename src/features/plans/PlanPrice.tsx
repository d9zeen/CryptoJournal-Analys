import { fmt, useT } from '@/i18n'
import { formatPlanPrice } from '@/lib/format'
import { periodMonthly, periodSaving, periodTotal, type Months, type PlanInfo } from '@/lib/plans'

/**
 * Цена тарифа в месяц за выбранный срок: «$10.17 / мес», ниже — «$122 за 12 месяцев · экономия $22» (за 1 месяц — «оплата помесячно»).
 * center — по центру.
 */
export function PlanPrice({ plan, months = 1, size = 'md', center = false }: { plan: PlanInfo; months?: Months; size?: 'md' | 'lg'; center?: boolean }) {
  const p = useT().plans
  const big = size === 'lg' ? 'text-4xl font-bold tracking-tight' : 'text-sm font-semibold md:text-lg'
  if (plan.price === 0) return <p className={big}>{p.free}</p>
  return (
    <div className={center ? 'text-center' : ''}>
      <p className={`flex items-baseline gap-1.5 ${center ? 'justify-center' : ''}`}>
        <span className={`num ${big}`}>{formatPlanPrice(periodMonthly(plan, months))}</span>
        <span className="text-sm text-muted">{p.month}</span>
      </p>
      <p data-period-line className="text-xs text-muted">
        {months === 1 ? p.billedMonthly : <PeriodLine plan={plan} months={months} />}
      </p>
    </div>
  )
}

/** «$122 за 12 месяцев · экономия $22» — экономия цветом данных */
export function PeriodLine({ plan, months }: { plan: PlanInfo; months: Months }) {
  const p = useT().plans
  const [head, tail] = fmt(p.billedPeriod, {
    total: formatPlanPrice(periodTotal(plan, months)),
    period: p.periods.names[String(months) as keyof typeof p.periods.names],
    save: '\u0000',
  }).split('\u0000')
  return (
    <>
      {head}
      <span className="num font-semibold text-accent">{formatPlanPrice(periodSaving(plan, months))}</span>
      {tail}
    </>
  )
}
