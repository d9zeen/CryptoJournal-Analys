/**
 * Админка → «Оплата криптой» (0029): адреса кошельков владельца (TRON и 0x…) + «оплата включена»; последние счета;
 * переводы без счёта (человек ошибся в сумме) — выбрать его счёт и «Привязать» (admin_attach_transfer), тариф включится.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { FormError } from '@/components/FormError'
import { LoadError } from '@/components/LoadError'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/AuthProvider'
import { supabase } from '@/lib/supabase'
import { fmt, useT } from '@/i18n'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { TextField, SelectField } from '@/components/ui/Field'
import { Switch } from '@/components/ui/Switch'
import { formatDateTime } from '@/lib/format'
import { dbErrorMessage } from '@/lib/errors'
import { payAmount, usePaySettings, type Invoice } from '@/features/pay/api'

type AdminInvoice = Invoice & { email: string | null }
type Orphan = { id: string; network: string; token: string; tx_hash: string; from_addr: string | null; amount: number | string; seen_at: string }

const TRON_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/
const EVM_RE = /^0x[0-9a-fA-F]{40}$/

export function AdminPayments() {
  const { user } = useAuth()
  const t = useT()
  const a = t.admin.pay
  const qc = useQueryClient()
  const settingsQuery = usePaySettings()
  const { data: settings } = settingsQuery
  const [tron, setTron] = useState('')
  const [evm, setEvm] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [status, setStatus] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    if (!settings) return
    setTron(settings.tron_address ?? '')
    setEvm(settings.evm_address ?? '')
    setEnabled(settings.enabled)
  }, [settings])

  const list = useQuery({
    queryKey: ['adminPayments', user?.id],
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_payments')
      if (error) throw error
      return data as { invoices: AdminInvoice[]; orphans: Orphan[] }
    },
  })

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('admin_set_payment_settings', { p_tron: tron.trim(), p_evm: evm.trim(), p_enabled: enabled })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['paySettings'] }),
  })
  const attach = useMutation({
    mutationFn: async (v: { transfer: string; invoice: string }) => {
      const { error } = await supabase.rpc('admin_attach_transfer', { p_transfer: v.transfer, p_invoice: v.invoice })
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['adminPayments'] })
      qc.invalidateQueries({ queryKey: ['adminUsers'] })
    },
  })

  const tronBad = tron.trim() !== '' && !TRON_RE.test(tron.trim())
  const evmBad = evm.trim() !== '' && !EVM_RE.test(evm.trim())

  async function onSave(e: FormEvent) {
    e.preventDefault()
    if (tronBad || evmBad) return
    setStatus(null)
    try {
      await save.mutateAsync()
      setStatus({ tone: 'success', text: a.saved })
    } catch (err) {
      setStatus({ tone: 'error', text: dbErrorMessage(err, t) })
    }
  }

  const invoices = list.data?.invoices ?? []
  const orphans = list.data?.orphans ?? []
  const unpaid = invoices.filter((i) => i.status !== 'paid')
  const stateOf = (i: AdminInvoice) => (i.status === 'paid' ? 'paid' : Date.parse(i.expires_at) < Date.now() ? 'expired' : 'pending')

  return (
    <section data-admin-pay className="grid gap-4 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <Card>
        <form onSubmit={onSave} className="flex flex-col gap-4">
          <div>
            <h2 className="font-medium">{a.title}</h2>
            <p className="mt-1 text-sm text-muted">{a.hint}</p>
          </div>
          <TextField label={a.tron} value={tron} onChange={(e) => setTron(e.target.value)} error={tronBad ? t.errors.invalidData : undefined} spellCheck={false} autoComplete="off" />
          <TextField label={a.evm} value={evm} onChange={(e) => setEvm(e.target.value)} error={evmBad ? t.errors.invalidData : undefined} spellCheck={false} autoComplete="off" />
          <Switch checked={enabled} onChange={setEnabled} label={a.enabled} />
          {status && <Alert tone={status.tone}>{status.text}</Alert>}
          {/* настройки не загрузились — поля пустые: «Сохранить» стёрло бы адреса кошельков */}
          {settingsQuery.isError && settings === undefined && <LoadError queries={[settingsQuery]} inline />}
          <Button type="submit" className="self-start" loading={save.isPending} disabled={settings === undefined || tronBad || evmBad}>
            {a.save}
          </Button>
        </form>
      </Card>

      <div className="flex min-w-0 flex-col gap-4">
        {orphans.length > 0 && (
          <Card data-admin-orphans>
            <h3 className="font-medium">{a.orphans}</h3>
            <p className="mt-1 mb-3 text-sm text-muted">{a.orphansHint}</p>
            <ul className="flex flex-col gap-3">
              {orphans.map((o) => (
                <Orphan key={o.id} o={o} unpaid={unpaid} busy={attach.isPending} onAttach={(invoice) => attach.mutateAsync({ transfer: o.id, invoice }).then(() => setStatus({ tone: 'success', text: a.attached }))} />
              ))}
            </ul>
          </Card>
        )}
        <Card className="min-w-0">
          <h3 className="mb-3 font-medium">{a.invoices}</h3>
          {list.isError && !list.data ? (
            <LoadError queries={[list]} inline />
          ) : invoices.length === 0 ? (
            <p className="text-sm text-muted">{a.noInvoices}</p>
          ) : (
            <ul data-admin-invoices className="flex flex-col divide-y divide-border text-sm">
              {invoices.slice(0, 50).map((i) => (
                <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                  <span className="min-w-0 truncate">{i.email ?? i.id}</span>
                  <span className="num text-muted">
                    {t.plans.names[i.plan]} · {payAmount(i.amount)} {i.token} · {t.pay.networks[i.network]}
                  </span>
                  <span className={`text-xs ${stateOf(i) === 'paid' ? 'text-profit' : 'text-muted'}`}>
                    {a.status[stateOf(i)]} · <span className="num">{formatDateTime(i.paid_at ?? i.created_at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </section>
  )
}

function Orphan({ o, unpaid, busy, onAttach }: { o: Orphan; unpaid: AdminInvoice[]; busy: boolean; onAttach: (invoice: string) => Promise<void> }) {
  const t = useT()
  const a = t.admin.pay
  const same = unpaid.filter((i) => i.network === o.network && i.token === o.token)
  const [pick, setPick] = useState(same[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  async function attach() {
    setError(null)
    try {
      await onAttach(pick)
    } catch (e) {
      setError(dbErrorMessage(e, t))
    }
  }
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="num font-semibold">
          {payAmount(o.amount)} {o.token}
        </span>
        <span className="text-xs text-muted">
          {t.pay.networks[o.network as keyof typeof t.pay.networks] ?? o.network} · <span className="num">{formatDateTime(o.seen_at)}</span>
        </span>
      </div>
      <code className="num text-xs break-all text-muted">{o.tx_hash}</code>
      <div className="flex flex-wrap items-end gap-2">
        <SelectField label={a.pick} value={pick} onChange={(e) => setPick(e.target.value)} wrapClassName="min-w-0 flex-1">
          {same.map((i) => (
            <option key={i.id} value={i.id}>
              {fmt('{email} · {plan} · {amount}', { email: i.email ?? '', plan: t.plans.names[i.plan], amount: `${payAmount(i.amount)} ${i.token}` })}
            </option>
          ))}
        </SelectField>
        <Button disabled={!pick || busy} onClick={() => void attach()}>
          {a.attach}
        </Button>
      </div>
      <FormError message={error} />
    </li>
  )
}
