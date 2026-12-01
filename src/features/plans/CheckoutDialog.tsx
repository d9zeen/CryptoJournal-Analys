/**
 * Окно «Купить» (вкладка «Подписка», 01.12.2026): тариф, срок (можно поменять тут же), в месяц, экономия и сумма к оплате (прокручивается при смене срока).
 * Оплаты на сайте ещё нет: «Перейти к оплате» неактивна и честно подписано «скоро» — когда подключим оплату, она заработает здесь.
 * <dialog>, как ConfirmDialog: Esc и клик вне окна закрывают.
 */
import { useEffect, useId, useRef } from 'react'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { RollNumber } from '@/components/RollNumber'
import { formatPlanPrice } from '@/lib/format'
import { periodMonthly, periodSaving, periodTotal, type Months, type PlanInfo } from '@/lib/plans'
import { PeriodSwitch } from './PeriodSwitch'

export function CheckoutDialog({
  order,
  onMonths,
  onClose,
}: {
  order: { plan: PlanInfo; months: Months } | null
  onMonths: (m: Months) => void
  onClose: () => void
}) {
  const p = useT().plans
  const c = p.checkout
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const open = order !== null
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  const save = order ? periodSaving(order.plan, order.months) : 0
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-checkout
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto w-[min(440px,calc(100%-32px))] rounded-2xl border border-border bg-surface p-5 text-text shadow-2xl backdrop:bg-bg/70"
    >
      {order && (
        <>
          <h2 id={titleId} className="text-lg font-semibold">
            {c.title}
          </h2>
          <PeriodSwitch compact value={order.months} onChange={onMonths} className="mt-4 w-full" />
          <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">{c.plan}</dt>
            <dd className="font-semibold">{p.names[order.plan.id]}</dd>
            <dt className="text-muted">{c.perMonth}</dt>
            <dd className="num">
              <RollNumber text={formatPlanPrice(periodMonthly(order.plan, order.months))} token={order.months} />
            </dd>
            {save > 0 && (
              <>
                <dt className="text-muted">{c.save}</dt>
                <dd className="num font-semibold text-accent">
                  <RollNumber text={formatPlanPrice(save)} token={order.months} />
                </dd>
              </>
            )}
          </dl>
          <div className="mt-4 flex items-baseline justify-between border-t border-border pt-4">
            <span className="font-semibold">{c.total}</span>
            <RollNumber
              className="num text-3xl font-bold tracking-tight"
              text={formatPlanPrice(periodTotal(order.plan, order.months))}
              token={order.months}
            />
          </div>
          <Button className="mt-5 w-full" disabled aria-describedby={`${titleId}-soon`}>
            {c.pay}
          </Button>
          <p id={`${titleId}-soon`} className="mt-2 text-center text-sm text-muted">
            {c.soon}
          </p>
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" onClick={() => ref.current?.close()}>
              {c.close}
            </Button>
          </div>
        </>
      )}
    </dialog>
  )
}
