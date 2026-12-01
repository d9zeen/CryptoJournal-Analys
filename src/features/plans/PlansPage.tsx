/**
 * Тарифы: Basic (бесплатно), Pro, Pro Plus — одна таблица сравнения (строки — возможности, колонки — тарифы).
 * Цены в таблице — за месяц; оплата (0029, криптой на кошелёк владельца) — кнопки «Оплатить» / «Продлить» внизу колонок Pro и Pro Plus
 * → окно PayDialog (там же срок: месяц или год). ?pay=pro_plus в адресе — сразу открыть окно (так ведёт плашка «тариф заканчивается»).
 * Pro Plus — главный (выделен); колонка текущего тарифа подписана «Твой тариф».
 */
import { intlLocale } from '@/lib/locale'
import { Fragment, type ReactNode } from 'react'
import { fmt, plural, useT } from '@/i18n'
import { useProfile, useUsage } from '@/features/settings/api'
import { Card } from '@/components/ui/Card'
import { MAIN_PLAN, PLANS, planTerm, type PlanInfo } from '@/lib/plans'
import type { Plan } from '@/types/db'
import { PlanPrice } from './PlanPrice'
import { useSearchParams } from 'react-router'
import { useState } from 'react'
import { useAuth } from '@/features/auth/AuthProvider'
import { PayDialog } from '@/features/pay/PayDialog'
import { availableMethods, usePaySettings } from '@/features/pay/api'
import { Button } from '@/components/ui/Button'

export function PlansPage() {
  const t = useT()
  const p = t.plans
  const { data: usage } = useUsage()
  const { data: profile } = useProfile()
  const term = planTerm(profile, usage?.plan)
  const { isGuest } = useAuth()
  const { data: settings } = usePaySettings()
  const canPay = !isGuest && availableMethods(settings).length > 0
  const [params, setParams] = useSearchParams()
  const asked = params.get('pay')
  const [paying, setPaying] = useState<Exclude<Plan, 'free'> | null>(null)
  const open = paying ?? (canPay && (asked === 'pro' || asked === 'pro_plus') ? asked : null)
  const close = () => {
    setPaying(null)
    if (asked) setParams({}, { replace: true })
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{p.title}</h1>
        <p className="mt-1 text-sm text-muted">{p.hint}</p>
      </div>
      <PlansTable
        onPay={canPay ? setPaying : undefined}
        current={usage?.plan}
        currentNote={
          term
            ? term.kind === 'trial'
              ? `${p.trial} · ${plural(term.daysLeft, p.daysN)}`
              : fmt(p.until, { date: term.until.toLocaleDateString(intlLocale()) })
            : null
        }
      />
      {open && <PayDialog plan={open} onClose={close} />}
    </div>
  )
}

/** Таблица сравнения тарифов */
export function PlansTable({ current, currentNote = null, onPay }: { current?: Plan; currentNote?: string | null; onPay?: (plan: Exclude<Plan, 'free'>) => void }) {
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
                  <PlanPrice plan={plan} />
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
                    className={`px-3 pt-1 pb-3 md:border-t md:border-t-border md:px-4 md:pt-3 ${col(plan, i === rows.length - 1 && !onPay ? 'bottom' : undefined)}`}
                  >
                    {r.cell(plan)}
                  </td>
                ))}
              </tr>
            </Fragment>
          ))}
          {/* оплата: «Оплатить» / «Продлить» внизу колонок платных тарифов */}
          {onPay && (
            <tr data-pay-row>
              <td className="hidden border-t border-border md:table-cell" />
              {PLANS.map((plan) => (
                <td key={plan.id} className={`px-3 pt-2 pb-4 md:border-t md:border-t-border md:px-4 md:pt-3 ${plan.id === MAIN_PLAN ? 'border-x border-b border-primary/60 rounded-b-lg bg-surface-2/40' : ''}`}>
                  {plan.id !== 'free' && (
                    <Button
                      variant={plan.id === MAIN_PLAN ? 'primary' : 'secondary'}
                      className="w-full"
                      data-pay={plan.id}
                      onClick={() => onPay(plan.id as Exclude<Plan, 'free'>)}
                    >
                      {current === plan.id ? t.pay.renew : t.pay.button}
                    </Button>
                  )}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </Card>
  )
}
