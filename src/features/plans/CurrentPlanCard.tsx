/**
 * «Твоя подписка»: тариф, срок (пробный — сколько дней, платный — до какого числа), сделки за месяц и место под оплату.
 * Стоит наверху вкладки «Подписка» (/plans, без ссылки «Сравнить тарифы» — таблица ниже) и в «Настройки → Тариф».
 */
import { Link } from 'react-router'
import { fmt, plural, useT } from '@/i18n'
import { planTerm } from '@/lib/plans'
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
          <span className={`rounded-md px-2 py-0.5 text-sm font-semibold ${isPro ? 'bg-primary/15 text-primary' : 'bg-surface-2'}`}>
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
      {/* заглушка: оплата на сайте появится здесь (отдельный PR); идёт пробный период — до какого числа */}
      <div data-payment-placeholder className="self-start rounded-lg border border-dashed border-border px-3 py-2.5 text-sm">
        <div className="font-medium">{t.settings.payment.title}</div>
        <p className="mt-0.5 text-muted">{t.settings.payment.soon}</p>
        {term?.kind === 'trial' && (
          <p className="mt-0.5">
            {fmt(t.settings.payment.trial, {
              date: formatDateShort(term.until),
            })}
          </p>
        )}
      </div>
    </Card>
  )
}
