/**
 * Вкладка «Подписка» (/plans; в верхнем меню между «Биржи» и «Настройки», владелец 01.12.2026): сверху «Твоя подписка» (CurrentPlanCard),
 * ниже — тарифы теми же карточками, что на главной (PlanCards, владелец: «сделай как на welcome»): срок 1 / 3 / 6 / 12 мес, вперёд выходит карточка под мышкой,
 * цена прокручивается при смене срока; «Купить» — окно оформления (CheckoutDialog): срок, сумма и оплата криптой на кошелёк владельца (0029; не включена — «скоро»). ?pay=pro|pro_plus — сразу окно.
 */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useT } from '@/i18n'
import { useProfile, useUsage } from '@/features/settings/api'
import { DEFAULT_MONTHS, planInfo, planTerm, type Months, type PlanInfo } from '@/lib/plans'
import { PlanCards } from '@/features/landing/PlanCards'
import { CurrentPlanCard } from './CurrentPlanCard'
import { LazyCheckout as CheckoutDialog } from './LazyCheckout'

export function PlansPage() {
  const t = useT()
  const p = t.plans
  const { data: usage } = useUsage()
  const { data: profile } = useProfile()
  const term = planTerm(profile, usage?.plan)
  const [order, setOrder] = useState<{ plan: PlanInfo; months: Months } | null>(null)
  // ?pay=pro_plus (плашка «тариф заканчивается») — сразу окно «Купить» с этим тарифом
  const [params, setParams] = useSearchParams()
  const asked = params.get('pay')
  useEffect(() => {
    if (asked !== 'pro' && asked !== 'pro_plus') return
    setOrder({ plan: planInfo(asked), months: DEFAULT_MONTHS })
    setParams({}, { replace: true })
  }, [asked, setParams])

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t.nav.plans}</h1>
      <CurrentPlanCard compareLink={false} />
      <div className="mt-4 text-center">
        <h2 className="text-lg font-semibold">{p.title}</h2>
        <p className="mt-1 text-sm text-muted">{p.hint}</p>
      </div>
      <PlanCards app={{ current: usage?.plan, term, onBuy: (plan, months) => setOrder({ plan, months }) }} />
      <CheckoutDialog order={order} onMonths={(months) => setOrder((o) => (o ? { ...o, months } : o))} onClose={() => setOrder(null)} />
    </div>
  )
}
