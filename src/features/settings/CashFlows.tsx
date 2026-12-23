/**
 * «Пополнения и выводы» (0040, владелец 22.12.2026) — в карточке «Счёт» вкладки «Торговля».
 * Записали — сразу сохраняется (своя строка в базе, не через «Сохранить» формы): проценты к депозиту, просадка в %, кривая в %
 * и риск «% от депозита» считаются от денег на счёте на нужную дату. Дата — день в поясе профиля (с начала этого дня).
 * Живёт внутри формы «Торговли», поэтому своей <form> нет: Enter в полях добавляет запись, а не сохраняет настройки.
 */
import { useRef, useState, type KeyboardEvent } from 'react'
import { FormError } from '@/components/FormError'
import { fmt, useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { NumberField, TextField } from '@/components/ui/Field'
import { Segmented } from '@/components/ui/Segmented'
import { useConfirm } from '@/components/ui/useConfirm'
import { parseDecimal } from '@/lib/parse'
import { dbErrorMessage } from '@/lib/errors'
import { formatDay, formatUsd } from '@/lib/format'
import { zonedMidnight, zonedParts } from '@/lib/tz'
import { useTimeZone } from '@/lib/useTimeZone'
import { FLOW_NOTE_MAX, useAddCashFlow, useCashFlows, useDeleteCashFlow, useFlowTotals } from './cashflowApi'

/** сколько строк видно сразу; остальные — «Показать все» */
const SHOWN = 4

export function CashFlows({ start }: { start: number | null }) {
  const t = useT()
  const s = t.settings.trading.flows
  const tz = useTimeZone()
  const today = zonedParts(new Date().toISOString(), tz).date
  const { data: flows = [] } = useCashFlows()
  const add = useAddCashFlow()
  const del = useDeleteCashFlow()
  const [dialog, ask] = useConfirm()
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const [kind, setKind] = useState<'in' | 'out'>('in')
  const [amount, setAmount] = useState('')
  const [day, setDay] = useState(today)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const totals = useFlowTotals(start)
  // пока запись уходит в базу, второе нажатие Enter не должно добавить её ещё раз (isPending обновится только со следующей отрисовкой)
  const saving = useRef(false)
  const list = all ? flows : flows.slice(0, SHOWN)

  async function save() {
    if (saving.current) return
    setError(null)
    const n = parseDecimal(amount)
    if (n === null || !(n > 0) || n >= 1e12) return setError(s.errorAmount)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return setError(s.errorDay)
    saving.current = true
    try {
      await add.mutateAsync({ at: zonedMidnight(day, tz).toISOString(), amount: kind === 'in' ? n : -n, note })
      setAmount('')
      setNote('')
      setOpen(false)
    } catch (e) {
      setError(dbErrorMessage(e, t))
    } finally {
      saving.current = false
    }
  }
  // Enter — добавить запись (иначе сработала бы общая форма «Торговли»)
  const onEnter = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    void save()
  }

  return (
    <div data-cash-flows className="flex flex-col gap-3 border-t border-border pt-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="font-semibold">{s.title}</h3>
          <p data-capital className="mt-0.5 text-sm text-pretty text-muted">
            {flows.length
              ? fmt(totals.fromProfit > 0.005 ? s.capitalProfit : s.capital, {
                  sum: formatUsd(totals.capital),
                  plus: formatUsd(totals.deposits),
                  minus: formatUsd(totals.withdrawals),
                  profit: formatUsd(totals.fromProfit),
                })
              : s.hint}
          </p>
        </div>
        {!open && (
          <Button type="button" variant="secondary" data-flow-add onClick={() => setOpen(true)}>
            {s.add}
          </Button>
        )}
      </div>

      {open && (
        <div data-flow-form className="grid gap-x-4 gap-y-3 rounded-lg border border-border bg-surface-2/50 p-4 sm:grid-cols-2">
          <Segmented<'in' | 'out'>
            label={s.kind}
            value={kind}
            onChange={setKind}
            options={[
              { value: 'in', label: s.deposit },
              { value: 'out', label: s.withdrawal },
            ]}
          />
          <NumberField label={s.amount} value={amount} onChange={(e) => setAmount(e.target.value)} onKeyDown={onEnter} placeholder={fmt(t.common.example, { v: '1000' })} autoFocus />
          <TextField label={s.day} type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} onKeyDown={onEnter} />
          <TextField label={s.note} value={note} maxLength={FLOW_NOTE_MAX} onChange={(e) => setNote(e.target.value)} onKeyDown={onEnter} placeholder={s.notePlaceholder} />
          {error && (
            <p role="alert" className="text-sm text-loss sm:col-span-2">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setOpen(false)
                setError(null)
              }}
            >
              {t.common.cancel}
            </Button>
            <Button type="button" loading={add.isPending} onClick={() => void save()}>
              {s.save}
            </Button>
          </div>
        </div>
      )}

      {flows.length > 0 && (
        <ul className="flex flex-col divide-y divide-border text-sm">
          {list.map((f) => (
            <li key={f.id} data-flow className="group flex items-center gap-3 py-2">
              <span className="num w-24 shrink-0 text-muted">{formatDay(zonedParts(f.at, tz).date)}</span>
              <span className="w-24 shrink-0">{f.amount > 0 ? s.deposit : s.withdrawal}</span>
              <span className={`num shrink-0 font-semibold ${f.amount > 0 ? 'text-profit' : 'text-loss'}`}>
                {f.amount > 0 ? '+' : '−'}
                {formatUsd(Math.abs(f.amount))}
              </span>
              <span className="min-w-0 flex-1 truncate text-muted" title={f.note || undefined}>
                {f.note}
              </span>
              <button
                type="button"
                aria-label={s.remove}
                title={s.remove}
                className="shrink-0 rounded-md px-2 py-1 text-muted transition-colors hover:bg-surface-2 hover:text-loss focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100"
                onClick={async () => {
                  if (await ask({ title: s.removeAsk, confirm: s.remove, tone: 'danger' })) del.mutate(f.id)
                }}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <FormError message={del.error ? dbErrorMessage(del.error, t) : null} />
      {flows.length > SHOWN && (
        <button type="button" className="self-start text-sm text-primary hover:underline" onClick={() => setAll(!all)}>
          {all ? s.less : fmt(s.all, { n: flows.length })}
        </button>
      )}
      {dialog}
    </div>
  )
}
