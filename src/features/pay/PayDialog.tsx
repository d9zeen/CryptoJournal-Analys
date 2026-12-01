/**
 * Окно оплаты тарифа криптой на кошелёк владельца (0029). <dialog> как панель дня: от 768px — справа, на телефоне — лист снизу.
 *  1) срок (месяц / год) и чем платить (USDT TRON, USDT / USDC BNB Chain, USDC Base) → «Показать, куда платить» (create_invoice);
 *  2) точная сумма с хвостом (15.0047 USDT) + адрес + QR + сеть крупно; «Скопировать» у суммы и адреса; таймер счёта (1 час);
 *     окно спрашивает статус каждые 8 с (useInvoice) — тариф включает сервер pay-watcher, окно можно закрыть;
 *  3) «Оплачено! Pro Plus до …».
 * Сумма и адрес — как есть, с точкой (так их понимают кошельки и биржи), моноширинным.
 */
import { useEffect, useRef, useState } from 'react'
import { fmt, useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Segmented } from '@/components/ui/Segmented'
import { CheckMark } from '@/components/CheckMark'
import { Shimmer } from '@/components/fx/Shimmer'
import { radioKeys } from '@/lib/radioKeys'
import { formatDateShort } from '@/lib/format'
import { dbErrorMessage } from '@/lib/errors'
import { planInfo } from '@/lib/plans'
import type { Plan } from '@/types/db'
import { availableMethods, useCreateInvoice, useInvoice, usePaySettings, type Invoice, type PayPeriod } from './api'
import { QrCode } from './QrCode'

/** 15.004700 → «15.0047» */
export const payAmount = (a: number | string) => String(a).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')

export function PayDialog({ plan, onClose }: { plan: Exclude<Plan, 'free'>; onClose: () => void }) {
  const t = useT()
  const p = t.pay
  const ref = useRef<HTMLDialogElement>(null)
  const { data: settings } = usePaySettings()
  const methods = availableMethods(settings)
  const [period, setPeriod] = useState<PayPeriod>('month')
  const [method, setMethod] = useState(0)
  const [invoiceId, setInvoiceId] = useState<string | null>(null)
  const create = useCreateInvoice()
  const { data: invoice } = useInvoice(invoiceId)
  const [error, setError] = useState<string | null>(null)
  const info = planInfo(plan)

  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
  }, [])

  async function onCreate() {
    const m = methods[method]
    if (!m) return
    setError(null)
    try {
      const inv = await create.mutateAsync({ plan, period, network: m.network, token: m.token })
      setInvoiceId(inv.id)
    } catch (e) {
      setError(dbErrorMessage(e, t))
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="pay-title"
      data-pay-dialog
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="day-sheet mx-0 mt-auto mb-0 max-h-[92dvh] w-full max-w-none rounded-t-2xl border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-bg/60 md:my-0 md:mr-0 md:ml-auto md:h-dvh md:max-h-none md:w-[440px] md:rounded-none md:rounded-l-2xl"
    >
      <div className="flex h-full flex-col gap-5 overflow-y-auto p-4 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 id="pay-title" className="text-lg font-semibold">
            {fmt(p.title, { plan: t.plans.names[plan] })}
          </h2>
          <Button variant="secondary" onClick={onClose}>
            {p.close}
          </Button>
        </div>

        {invoice?.status === 'paid' ? (
          <Paid invoice={invoice} onClose={onClose} />
        ) : invoice ? (
          <Waiting invoice={invoice} onAgain={() => setInvoiceId(null)} />
        ) : methods.length === 0 ? (
          <p className="text-sm text-muted">{p.soon}</p>
        ) : (
          <div className="flex flex-col gap-5">
            <Segmented<PayPeriod>
              label={p.period}
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'month', label: `${p.month} · $${info.price}` },
                { value: 'year', label: `${p.year} · $${info.priceYear ?? info.price * 12}` },
              ]}
            />
            {period === 'year' && <p className="-mt-3 text-xs text-profit">{p.yearSave}</p>}
            <div className="flex flex-col gap-1.5">
              <span id="pay-method" className="text-sm text-muted">
                {p.method}
              </span>
              <div role="radiogroup" aria-labelledby="pay-method" onKeyDown={radioKeys} className="flex flex-col gap-1.5">
                {methods.map((m, i) => {
                  const on = i === method
                  return (
                    <button
                      key={`${m.network}:${m.token}`}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={on ? 0 : -1}
                      data-pay-method={`${m.network}:${m.token}`}
                      onClick={() => setMethod(i)}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${on ? 'border-primary bg-primary/10 font-medium' : 'border-border hover:border-muted/60'}`}
                    >
                      {p.methods[`${m.network}:${m.token}` as keyof typeof p.methods]}
                      <span aria-hidden className={`size-3.5 rounded-full border ${on ? 'border-4 border-primary' : 'border-muted/60'}`} />
                    </button>
                  )
                })}
              </div>
            </div>
            {error && <Alert tone="error">{error}</Alert>}
            <Button onClick={() => void onCreate()} loading={create.isPending}>
              {p.create}
            </Button>
            <p className="text-xs text-muted">{p.upgradeNote}</p>
          </div>
        )}
      </div>
    </dialog>
  )
}

function Copy({ value, label }: { value: string; label: string }) {
  const p = useT().pay
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      aria-label={`${label}: ${p.copy}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        })
      }}
      className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium hover:border-muted/60"
    >
      {done ? p.copied : p.copy}
    </button>
  )
}

function useCountdown(until: string) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const ms = Math.max(0, Date.parse(until) - now)
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return { left: ms, text: `${m}:${String(s).padStart(2, '0')}` }
}

function Waiting({ invoice, onAgain }: { invoice: Invoice; onAgain: () => void }) {
  const t = useT()
  const p = t.pay
  const amount = payAmount(invoice.amount)
  const net = p.networks[invoice.network]
  const { left, text } = useCountdown(invoice.expires_at)
  return (
    <div data-invoice={invoice.id} className="flex flex-col gap-4">
      <div className="rounded-xl border border-primary/50 bg-primary/5 p-4">
        <div className="text-sm text-muted">{p.send}</div>
        <div className="mt-1 flex items-center justify-between gap-3">
          <span data-pay-amount className="num text-2xl font-semibold tracking-tight">
            {amount} <span className="text-base text-muted">{invoice.token}</span>
          </span>
          <Copy value={amount} label={p.send} />
        </div>
        <div className="mt-2 inline-flex rounded-md bg-surface-2 px-2 py-0.5 text-xs font-semibold">{net}</div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="text-sm text-muted">{p.to}</div>
        <div className="flex items-start justify-between gap-3">
          <code data-pay-address className="num min-w-0 text-sm break-all text-text select-all">
            {invoice.address}
          </code>
          <Copy value={invoice.address} label={p.to} />
        </div>
      </div>

      <div className="flex justify-center">
        <QrCode value={invoice.address} label={p.qr} />
      </div>

      <p className="text-sm font-medium text-warning">{fmt(p.networkWarn, { network: net })}</p>
      <p className="text-xs text-muted">{fmt(p.exact, { amount: `${amount} ${invoice.token}` })}</p>

      {left > 0 ? (
        <div className="rounded-lg border border-border px-3 py-2.5 text-sm">
          <Shimmer>{p.waiting}</Shimmer>
          <div data-pay-left className="num mt-1 text-xs text-muted">
            {fmt(p.left, { time: text })}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Alert tone="info">{p.expired}</Alert>
          <Button variant="secondary" className="self-start" onClick={onAgain}>
            {p.again}
          </Button>
        </div>
      )}
    </div>
  )
}

function Paid({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const t = useT()
  const p = t.pay
  return (
    <div data-pay-paid className="flex flex-col items-center gap-4 py-6 text-center">
      <span className="text-profit">
        <CheckMark className="size-12" circle />
      </span>
      <p className="text-lg font-semibold">
        {fmt(p.paid, { plan: t.plans.names[invoice.plan], date: invoice.paid_until ? formatDateShort(invoice.paid_until) : '' })}
      </p>
      <Button onClick={onClose}>{p.done}</Button>
    </div>
  )
}
