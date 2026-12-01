/**
 * Вкладка «Подписка» (/plans; в верхнем меню между «Биржи» и «Настройки», владелец 01.12.2026): сверху «Твоя подписка» (CurrentPlanCard),
 * ниже тарифы: Basic (бесплатно), Pro, Pro Plus — одна таблица сравнения (строки — возможности, колонки — тарифы).
 * Над таблицей — срок подписки 1 / 3 / 6 / 12 мес (PeriodSwitch, по умолчанию год): цена в месяц за срок, под ней «$122 за 12 месяцев · экономия $22».
 * Оплаты на сайте пока нет (будет отдельным шагом), тариф на срок выдаёт админ. Pro Plus — главный (выделен);
 * колонка текущего тарифа подписана «Твой тариф».
 */
import { intlLocale } from '@/lib/locale'
import { Fragment, useState, type ReactNode } from 'react'
import { fmt, plural, useT } from '@/i18n'
import { useProfile, useUsage } from '@/features/settings/api'
import { Card } from '@/components/ui/Card'
import { DEFAULT_MONTHS, MAIN_PLAN, PLANS, planTerm, type Months, type PlanInfo } from '@/lib/plans'
import type { Plan } from '@/types/db'
import { PlanPrice } from './PlanPrice'
import { PeriodSwitch } from './PeriodSwitch'
import { CurrentPlanCard } from './CurrentPlanCard'

export function PlansPage() {
  const t = useT()
  const p = t.plans
  const { data: usage } = useUsage()
  const { data: profile } = useProfile()
  const term = planTerm(profile, usage?.plan)
  const [months, setMonths] = useState<Months>(DEFAULT_MONTHS)

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t.nav.plans}</h1>
      <CurrentPlanCard compareLink={false} />
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{p.title}</h2>
          <p className="mt-1 text-sm text-muted">{p.hint}</p>
        </div>
        <PeriodSwitch value={months} onChange={setMonths} />
      </div>
      <PlansTable
        months={months}
        current={usage?.plan}
        currentNote={
          term
            ? term.kind === 'trial'
              ? `${p.trial} · ${plural(term.daysLeft, p.daysN)}`
              : fmt(p.until, { date: term.until.toLocaleDateString(intlLocale()) })
            : null
        }
      />
    </div>
  )
}

/** Таблица сравнения тарифов */
export function PlansTable({ current, currentNote = null, months = 1 }: { current?: Plan; currentNote?: string | null; months?: Months }) {
  const t = useT()
  const p = t.plans
  const f = p.features
  const flag = (on: boolean) => (on ? <span>{p.yes}</span> : <span className="text-muted">{p.no}</span>)
  const num = (v: ReactNode) => <span className="num font-semibold">{v}</span>
  const rows: { label: string; cell: (plan: PlanInfo) => ReactNode }[] = [
    { label: f.trades, cell: (plan) => num(plan.tradeLimit ?? f.tradesUnlimited) },
    { label: f.base, cell: () => flag(true) },
    { label: f.connections, cell: (plan) => num(plan.connections || '—') },
    { label: f.exchanges, cell: (plan) => flag(plan.exchanges) },
    { label: f.polymarket, cell: (plan) => flag(plan.polymarket) },
    { label: f.sync, cell: (plan) => (plan.serverSync ? f.syncServer : plan.connections ? f.syncOpen : <span className="text-muted">{f.syncNone}</span>) },
    { label: f.screenshots, cell: (plan) => num(plan.screenshots) },
  ]
  // главный тариф (Pro Plus) — колонка в рамке; над ней — плашка «Всё автоматически»
  const col = (plan: PlanInfo, edge?: 'top' | 'bottom') =>
    plan.id === MAIN_PLAN
      ? `border-x border-primary/60 bg-surface-2/40 ${edge === 'top' ? 'border-t rounded-t-lg' : ''} ${edge === 'bottom' ? 'border-b rounded-b-lg' : ''}`
      : ''

  return (
    <Card className="rise !p-0">
      <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th scope="col" className="hidden w-2/5 px-4 pt-4 pb-3 text-left align-bottom text-xs font-normal text-muted md:table-cell">
              {p.feature}
            </th>
            {PLANS.map((plan) => (
              <th key={plan.id} scope="col" className={`px-3 pt-4 pb-3 text-left align-top font-normal md:px-4 ${col(plan, 'top')}`}>
                {/* плашка над главным тарифом (с md; на телефоне колонка узкая — хватает рамки); у остальных — пустое место той же высоты */}
                {plan.id === MAIN_PLAN ? (
                  <span className="mb-2 hidden rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap text-on-primary md:inline-block">
                    {p.best}
                  </span>
                ) : (
                  <span className="mb-2 hidden h-[22px] md:block" aria-hidden />
                )}
                <h2 className="text-base font-bold">{p.names[plan.id]}</h2>
                <div className="mt-0.5">
                  <PlanPrice plan={plan} months={months} />
                </div>
                {current === plan.id && (
                  <p className="mt-1 text-xs text-primary">
                    {p.current}
                    {currentNote && plan.id !== 'free' ? ` · ${currentNote}` : ''}
                  </p>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <Fragment key={r.label}>
              <tr className="md:hidden">
                <td colSpan={PLANS.length} className="border-t border-border px-3 pt-3 text-xs text-muted">
                  {r.label}
                </td>
              </tr>
              <tr>
                <th scope="row" className="hidden border-t border-border px-4 py-3 text-left font-normal text-muted md:table-cell">
                  {r.label}
                </th>
                {PLANS.map((plan) => (
                  <td
                    key={plan.id}
                    className={`px-3 pt-1 pb-3 md:border-t md:border-t-border md:px-4 md:pt-3 ${col(plan, i === rows.length - 1 ? 'bottom' : undefined)}`}
                  >
                    {r.cell(plan)}
                  </td>
                ))}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </Card>
  )
}
