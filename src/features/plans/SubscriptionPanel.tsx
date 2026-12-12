/**
 * «Настройки → Подписка» (/settings#plan; владелец 12.12.2026: отдельной вкладки «Подписка» в верхнем меню больше нет — «слишком много плашек»,
 * старый адрес /plans ведёт сюда). Вариант «В» владельца: сверху одна строка — статус тарифа пилюлей («Pro Plus — пробный, осталось 5 дней»)
 * и кнопка оплаты; сразу под ней тарифы теми же карточками, что на главной (PlanCards app). Ниже — мои оплаты, если они есть.
 * «Купить» / «Оплатить» — окно CheckoutDialog (оплата криптой, 0029; не включена — «скоро»). ?pay=pro|pro_plus — сразу окно (плашка «тариф заканчивается»).
 */
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { fmt, plural, useT } from '@/i18n'
import { DEFAULT_MONTHS, planInfo, planTerm, type Months, type PlanInfo } from '@/lib/plans'
import { formatDateShort } from '@/lib/format'
import { useAuth } from '@/features/auth/AuthProvider'
import { availableMethods, payAmount, usePayments, usePaySettings } from '@/features/pay/api'
import { useProfile, useUsage } from '@/features/settings/api'
import { PlanCards } from '@/features/landing/PlanCards'
import { Button } from '@/components/ui/Button'
import { LazyCheckout as CheckoutDialog } from './LazyCheckout'

export function SubscriptionPanel() {
  const t = useT()
  const p = t.plans
  const { isGuest } = useAuth()
  const { data: usage } = useUsage()
  const { data: profile } = useProfile()
  const { data: settings } = usePaySettings()
  const { data: payments = [] } = usePayments()
  const [order, setOrder] = useState<{ plan: PlanInfo; months: Months } | null>(null)
  // ?pay=pro_plus (плашка «тариф заканчивается») — сразу окно «Купить» с этим тарифом
  // (адрес чистим, вкладку #plan оставляем — иначе настройки откроют «Обзор» и окно пропадёт)
  const { search } = useLocation()
  const navigate = useNavigate()
  const asked = new URLSearchParams(search).get('pay')
  useEffect(() => {
    if (asked !== 'pro' && asked !== 'pro_plus') return
    setOrder({ plan: planInfo(asked), months: DEFAULT_MONTHS })
    navigate({ search: '', hash: '#plan' }, { replace: true, preventScrollReset: true })
  }, [asked, navigate])

  const plan = usage?.plan
  const term = planTerm(profile, plan)
  const trial = term?.kind === 'trial'
  const canPay = !isGuest && availableMethods(settings).length > 0
  const target = plan === 'pro' ? 'pro' : 'pro_plus'
  const renew = plan === target && !trial

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h2 className="text-lg font-semibold">{t.settings.tabs.plan}</h2>
        {usage && plan && (
          <div data-plan-status className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            {term ? (
              <span className="rounded-md bg-primary/15 px-2 py-0.5 font-medium text-primary-ink">
                {trial
                  ? fmt(p.term.trial, { days: plural(term.daysLeft, p.daysN) })
                  : fmt(p.term.until, { plan: p.names[term.plan], date: formatDateShort(term.until) })}
              </span>
            ) : (
              <span className={`rounded-md px-2 py-0.5 font-semibold ${plan === 'free' ? 'bg-surface-2' : 'bg-primary/15 text-primary-ink'}`}>
                {p.names[plan]}
              </span>
            )}
            <span className="num text-muted">
              {usage.trade_limit === null
                ? fmt(t.settings.usagePro, { used: usage.trades_created })
                : fmt(t.settings.usageFree, { used: usage.trades_created, limit: usage.trade_limit })}
            </span>
            <span data-pay-box className="inline-flex items-center">
              {canPay ? (
                <Button variant="secondary" className="!px-3 !py-1.5" onClick={() => setOrder({ plan: planInfo(target), months: DEFAULT_MONTHS })}>
                  {renew ? t.pay.renew : `${t.pay.button} ${p.names[target]}`}
                </Button>
              ) : (
                <span className="text-muted">{isGuest ? t.pay.guest : t.settings.payment.soon}</span>
              )}
            </span>
          </div>
        )}
      </div>

      <PlanCards app={{ current: plan, term, onBuy: (pl, months) => setOrder({ plan: pl, months }) }} />

      {payments.length > 0 && (
        <section className="mx-auto flex w-full max-w-[1180px] flex-col gap-2 border-t border-border pt-4 text-sm">
          <h3 className="text-xs text-muted">{t.pay.history}</h3>
          <ul data-pay-history className="flex flex-col gap-1">
            {payments.map((inv) => (
              <li key={inv.id} className="flex items-baseline justify-between gap-3">
                <span>
                  {fmt(t.pay.historyRow, {
                    plan: p.names[inv.plan],
                    period: p.periods.short[String(inv.months) as keyof typeof p.periods.short] ?? '',
                    amount: payAmount(inv.amount),
                    token: inv.token,
                  })}
                </span>
                <span className="num shrink-0 text-xs text-muted">{inv.paid_at ? formatDateShort(inv.paid_at) : ''}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <CheckoutDialog order={order} onMonths={(months) => setOrder((o) => (o ? { ...o, months } : o))} onClose={() => setOrder(null)} />
    </div>
  )
}
