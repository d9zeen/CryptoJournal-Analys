/**
 * «Настройки → Подписка» (/settings#plan; владелец 12.12.2026: отдельной вкладки «Подписка» в верхнем меню больше нет — «слишком много плашек»,
 * старый адрес /plans ведёт сюда). Заголовок и сразу тарифы теми же карточками, что на главной (PlanCards app: текущий отмечен «Ваш тариф», «Купить» / «Продлить»).
 * Строки статуса над карточками НЕТ (владелец 12.12.2026: «без этой плашки» — тариф и так виден пилюлей у логотипа). Ниже — мои оплаты, если они есть.
 * «Купить» / «Оплатить» — окно CheckoutDialog (оплата криптой, 0029; не включена — «скоро»). ?pay=pro|pro_plus — сразу окно (плашка «тариф заканчивается»).
 */
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { fmt, useT } from '@/i18n'
import { DEFAULT_MONTHS, planInfo, planTerm, type Months, type PlanInfo } from '@/lib/plans'
import { formatDateShort } from '@/lib/format'
import { payAmount, usePayments } from '@/features/pay/api'
import { useProfile, useUsage } from '@/features/settings/api'
import { PlanCards } from '@/features/landing/PlanCards'
import { LazyCheckout as CheckoutDialog } from './LazyCheckout'

export function SubscriptionPanel() {
  const t = useT()
  const p = t.plans
  const { data: usage } = useUsage()
  const { data: profile } = useProfile()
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

  return (
    <div className="flex flex-col gap-6">
      <h2 className="text-lg font-semibold">{t.settings.tabs.plan}</h2>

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
