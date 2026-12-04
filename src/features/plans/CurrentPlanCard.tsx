/**
 * «Твоя подписка»: тариф, срок (пробный — сколько дней, платный — до какого числа), сделки за месяц и оплата:
 * оплата включена (0029) — «Продлить» / «Купить Pro Plus» → окно «Купить» (CheckoutDialog, срок — год) и история оплат; не включена — «скоро».
 * Стоит наверху вкладки «Подписка» (/plans, без ссылки «Сравнить тарифы» — таблица ниже) и в «Настройки → Тариф».
 */
import { Link } from 'react-router'
import { useState } from 'react'
import { fmt, plural, useT } from '@/i18n'
import { DEFAULT_MONTHS, planInfo, planTerm, type Months, type PlanInfo } from '@/lib/plans'
import { useAuth } from '@/features/auth/AuthProvider'
import { availableMethods, usePayments, usePaySettings } from '@/features/pay/api'
import { payAmount } from '@/features/pay/PayFlow'
import { Button } from '@/components/ui/Button'
import { CheckoutDialog } from './CheckoutDialog'
import { formatDateShort } from '@/lib/format'
import { useProfile, useUsage } from '@/features/settings/api'
import { Card } from '@/components/ui/Card'

export function CurrentPlanCard({ compareLink = true }: { compareLink?: boolean }) {
  const t = useT()
  const { data: usage } = useUsage()
  const { data: profile } = useProfile()
  if (!usage) return <Card className="text-muted">{t.common.loading}</Card>
  const isPro = usage.plan !== 'free'
  const term = planTerm(profile, usage.plan)
  const pct = usage.trade_limit ? Math.min(100, (usage.trades_created / usage.trade_limit) * 100) : 0
  return (
    <Card className="grid gap-5 md:grid-cols-2">
      <div className="flex flex-col gap-3">
        <h2 className="font-medium">{t.settings.plan}</h2>
        <div className="flex items-baseline gap-2">
          <span className={`rounded-md px-2 py-0.5 text-sm font-semibold ${isPro ? 'bg-primary/15 text-primary-ink' : 'bg-surface-2'}`}>
            {t.plans.names[usage.plan]}
          </span>
          {compareLink && (
            <Link to="/plans" className="ml-auto text-sm text-primary hover:underline">
              {t.settings.plansLink}
            </Link>
          )}
        </div>
        {term && (
          <p className="text-sm">
            {term.kind === 'trial'
              ? fmt(t.plans.term.trial, {
                  days: plural(term.daysLeft, t.plans.daysN),
                })
              : fmt(t.plans.term.until, {
                  plan: t.plans.names[term.plan],
                  date: formatDateShort(term.until),
                })}
          </p>
        )}
        <p className="text-sm text-muted">
          {usage.trade_limit === null
            ? fmt(t.settings.usagePro, { used: usage.trades_created })
            : fmt(t.settings.usageFree, {
                used: usage.trades_created,
                limit: usage.trade_limit,
              })}
        </p>
        {usage.trade_limit !== null && (
          <div
            className="h-2 overflow-hidden rounded-full bg-surface-2"
            role="progressbar"
            aria-valuenow={usage.trades_created}
            aria-valuemax={usage.trade_limit}
          >
            <div className={`h-full ${pct >= 100 ? 'bg-loss' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      <PayBox plan={usage.plan} trialUntil={term?.kind === 'trial' ? term.until : null} />
    </Card>
  )
}

/** оплата: кнопка → окно «Купить» (срок по умолчанию — год), ниже — мои оплаты; оплата не включена — «скоро» (как было) */
function PayBox({ plan, trialUntil }: { plan: PlanInfo['id']; trialUntil: Date | null }) {
  const t = useT()
  const p = t.pay
  const { isGuest } = useAuth()
  const { data: settings } = usePaySettings()
  const { data: payments = [] } = usePayments()
  const [order, setOrder] = useState<{ plan: PlanInfo; months: Months } | null>(null)
  const canPay = !isGuest && availableMethods(settings).length > 0
  const target = plan === 'pro' ? 'pro' : 'pro_plus'
  const renew = plan === target && !trialUntil
  return (
    <div data-pay-box className="flex flex-col gap-3 self-start rounded-lg border border-border px-3 py-2.5 text-sm">
      <div className="font-medium">{t.settings.payment.title}</div>
      {canPay ? (
        <Button className="self-start" onClick={() => setOrder({ plan: planInfo(target), months: DEFAULT_MONTHS })}>
          {renew ? p.renew : `${p.button} ${t.plans.names[target]}`}
        </Button>
      ) : (
        <p className="-mt-2 text-muted">{isGuest ? p.guest : t.settings.payment.soon}</p>
      )}
      {trialUntil && <p className="-mt-1">{fmt(t.settings.payment.trial, { date: formatDateShort(trialUntil) })}</p>}
      {payments.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-border pt-3">
          <div className="text-xs text-muted">{p.history}</div>
          <ul data-pay-history className="flex flex-col gap-1">
            {payments.map((inv) => (
              <li key={inv.id} className="flex items-baseline justify-between gap-3">
                <span>
                  {fmt(p.historyRow, {
                    plan: t.plans.names[inv.plan],
                    period: t.plans.periods.short[String(inv.months) as keyof typeof t.plans.periods.short] ?? '',
                    amount: payAmount(inv.amount),
                    token: inv.token,
                  })}
                </span>
                <span className="num shrink-0 text-xs text-muted">{inv.paid_at ? formatDateShort(inv.paid_at) : ''}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <CheckoutDialog order={order} onMonths={(months) => setOrder((o) => (o ? { ...o, months } : o))} onClose={() => setOrder(null)} />
    </div>
  )
}
