/**
 * Окно «Купить» (вкладка «Подписка», 01.12.2026): тариф, срок (можно поменять тут же), в месяц, экономия и сумма к оплате (прокручивается при смене срока).
 * Оплата (0029): владелец включил оплату и указал кошельки — ниже «Чем платишь» (features/pay/PayFlow PayMethods), «Перейти к оплате» → create_invoice
 * → в этом же окне точная сумма с хвостом, адрес, QR, ожидание → «Оплачено!» (InvoiceView). Оплата не включена — кнопка неактивна и «скоро».
 * Действует другой оплаченный тариф — строка «Остаток Pro: +15 дней» и пояснение: остаток не сгорает, а становится днями нового (0045, в обе стороны; lib/plans planSwitch).
 * <dialog>, как ConfirmDialog: Esc и клик вне окна закрывают.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { LoadError } from '@/components/LoadError'
import { fmt, plural, useT } from '@/i18n'
import { useAuth } from '@/features/auth/AuthProvider'
import { availableMethods, fetchOpenInvoice, useCreateInvoice, usePaySettings } from '@/features/pay/api'
import { Link } from 'react-router'
import { InvoiceView, PayMethods } from '@/features/pay/PayFlow'
import { Alert } from '@/components/ui/Alert'
import { dbErrorMessage } from '@/lib/errors'
import { Button } from '@/components/ui/Button'
import { RollNumber } from '@/components/RollNumber'
import { formatPlanPrice } from '@/lib/format'
import { periodMonthly, periodSaving, periodTotal, planSwitch, type Months, type PlanInfo, type PlanTerm } from '@/lib/plans'
import { PeriodSwitch } from './PeriodSwitch'

export function CheckoutDialog({
  order,
  term,
  onMonths,
  onClose,
}: {
  order: { plan: PlanInfo; months: Months } | null
  /** срок нынешнего тарифа — что станет с остатком */
  term: PlanTerm | null
  onMonths: (m: Months) => void
  onClose: () => void
}) {
  const t = useT()
  const p = t.plans
  const c = p.checkout
  const { isGuest } = useAuth()
  const settingsQuery = usePaySettings()
  const { data: settings } = settingsQuery
  const methods = isGuest ? [] : availableMethods(settings)
  const [method, setMethod] = useState(0)
  const [invoiceId, setInvoiceId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const create = useCreateInvoice()
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const open = order !== null
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
    if (!open) {
      setInvoiceId(null)
      setError(null)
    }
  }, [open])
  // открыли окно снова, а счёт на этот тариф ещё ждёт оплаты — показываем его (та же сумма с хвостом), а не новый
  const planId = order?.plan.id
  useEffect(() => {
    if (!open || !planId || planId === 'free' || isGuest || methods.length === 0) return
    let live = true
    void fetchOpenInvoice(planId).then((inv) => live && inv && setInvoiceId((cur) => cur ?? inv.id))
    return () => {
      live = false
    }
  }, [open, planId, isGuest, methods.length])
  async function onPay() {
    const m = methods[method]
    if (!order || !m || order.plan.id === 'free') return
    setError(null)
    try {
      const inv = await create.mutateAsync({ plan: order.plan.id, months: order.months, network: m.network, token: m.token })
      setInvoiceId(inv.id)
    } catch (e) {
      setError(dbErrorMessage(e, t))
    }
  }
  // «15 дней» не разрываем переносом строки
  const days = (n: number) => plural(n, p.daysN).replace(' ', '\u00a0')
  const change = order ? planSwitch(term, order.plan.id) : null
  const save = order ? periodSaving(order.plan, order.months) : 0
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-checkout
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto max-h-[calc(100dvh-32px)] w-[min(440px,calc(100%-32px))] overflow-y-auto rounded-2xl border border-border bg-surface p-5 text-text shadow-2xl backdrop:bg-bg/70"
    >
      {order && invoiceId && (
        <>
          <h2 id={titleId} className="mb-4 text-lg font-semibold">
            {c.title} · {p.names[order.plan.id]}
          </h2>
          <InvoiceView id={invoiceId} onAgain={() => setInvoiceId(null)} onDone={() => ref.current?.close()} />
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" onClick={() => ref.current?.close()}>
              {c.close}
            </Button>
          </div>
        </>
      )}
      {order && !invoiceId && (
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
            {change && (
              <>
                <dt className="text-muted">{fmt(c.leftover, { plan: p.names[change.from] })}</dt>
                <dd data-pay-credit className="num font-semibold text-accent">
                  +{days(change.days)}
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
          {methods.length > 0 ? (
            <>
              <div className="mt-4">
                <PayMethods methods={methods} value={Math.min(method, methods.length - 1)} onChange={setMethod} />
              </div>
              {error && (
                <div className="mt-3">
                  <Alert tone="error">{error}</Alert>
                </div>
              )}
              <p data-pay-tail-note className="mt-4 text-xs text-muted">
                {t.pay.tailNote}
              </p>
              <Button className="mt-3 w-full" onClick={() => void onPay()} loading={create.isPending}>
                {c.pay}
              </Button>
              <p data-pay-switch={change ? 'credit' : 'none'} className="mt-2 text-center text-xs text-muted">
                {change
                  ? fmt(t.pay.creditNote, { from: p.names[change.from], to: p.names[order.plan.id], left: days(change.left), days: days(change.days) })
                  : t.pay.upgradeNote}
              </p>
              <p data-pay-agree className="mt-2 text-center text-xs text-muted">
                {t.legal.agree.split(/(\{terms\}|\{refund\})/).map((part, i) =>
                  part === '{terms}' ? (
                    <Link key={i} to="/terms" target="_blank" className="text-primary hover:underline">
                      {t.legal.terms.inline}
                    </Link>
                  ) : part === '{refund}' ? (
                    <Link key={i} to="/refund" target="_blank" className="text-primary hover:underline">
                      {t.legal.refund.inline}
                    </Link>
                  ) : (
                    part
                  ),
                )}
              </p>
            </>
          ) : (
            <>
              <Button className="mt-5 w-full" disabled aria-describedby={`${titleId}-soon`}>
                {c.pay}
              </Button>
              <div id={`${titleId}-soon`} className="mt-2 flex justify-center text-center text-sm text-muted">
                {/* способы оплаты не загрузились — это не «оплата скоро» */}
                {isGuest ? t.pay.guest : settingsQuery.isError ? <LoadError queries={[settingsQuery]} inline /> : c.soon}
              </div>
            </>
          )}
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
