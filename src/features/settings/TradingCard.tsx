/**
 * «Настройки → Торговля» (0028, владелец 28.11.2026 — «обязательно»): риск на сделку и дневной лимит убытка (в % от депозита или в $),
 * комиссии биржи по умолчанию, биржа и плечо для новой сделки. Одна форма, «Отмена / Сохранить» внизу (FormActions).
 * Где действует: R у сделок без стопа (useTrades → withAssumedR), форма новой сделки (комиссия, биржа, плечо), LossLimitBanner.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { fmt, useT } from '@/i18n'
import { useProfile, useUpdateProfile } from './api'
import { Card } from '@/components/ui/Card'
import { Alert } from '@/components/ui/Alert'
import { NumberField, SelectField } from '@/components/ui/Field'
import { Segmented } from '@/components/ui/Segmented'
import { FormActions } from '@/components/FormActions'
import type { SaveState } from '@/components/SaveButton'
import { parseDecimal, toInput } from '@/lib/parse'
import { dbErrorMessage } from '@/lib/errors'
import { pause } from '@/lib/motion'
import { formatNumber, formatUsd } from '@/lib/format'
import { EXCHANGES } from '@/lib/exchanges'
import { dailyLossLimitUsd, defaultFeeRatePct, defaultFeeUsd, riskPerTradeUsd } from '@/lib/calc/tradingSettings'
import type { Profile } from '@/types/db'

type Kind = 'maker' | 'taker'
type Form = {
  unit: 'pct' | 'usd'
  risk: string
  limit: string
  maker: string
  taker: string
  entry: Kind
  exit: Kind
  exchange: string
  leverage: string
}
type Errors = Partial<Record<'risk' | 'limit' | 'maker' | 'taker' | 'leverage', string>>

const fromProfile = (p: Profile): Form => ({
  unit: p.risk_unit ?? 'pct',
  risk: toInput(p.risk_per_trade),
  limit: toInput(p.daily_loss_limit),
  maker: toInput(p.fee_maker),
  taker: toInput(p.fee_taker),
  entry: p.fee_entry ?? 'taker',
  exit: p.fee_exit ?? 'taker',
  exchange: p.default_exchange ?? '',
  leverage: toInput(p.default_leverage),
})

const same = (a: Form, b: Form) => (Object.keys(a) as (keyof Form)[]).every((k) => a[k] === b[k])

export function TradingCard() {
  const t = useT()
  const s = t.settings.trading
  const { data: profile } = useProfile()
  const update = useUpdateProfile()
  const [form, setForm] = useState<Form | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  const [status, setStatus] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('idle')

  useEffect(() => {
    if (profile) setForm(fromProfile(profile))
  }, [profile])

  if (!profile || !form) return <Card className="text-muted">{t.common.loading}</Card>
  const initial = fromProfile(profile)
  const dirty = !same(form, initial)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm({ ...form, [k]: v })
    setErrors((e) => ({ ...e, [k]: undefined }))
    setStatus(null)
  }

  // живой пересчёт по тому, что сейчас в полях
  const num = (v: string) => (v.trim() === '' ? null : parseDecimal(v))
  const live = {
    ...profile,
    risk_unit: form.unit,
    risk_per_trade: num(form.risk),
    daily_loss_limit: num(form.limit),
    fee_maker: num(form.maker),
    fee_taker: num(form.taker),
    fee_entry: form.entry,
    fee_exit: form.exit,
  }
  const deposit = profile.starting_balance
  const pctNoDeposit = form.unit === 'pct' && !(deposit && deposit > 0)
  const equals = (usd: number | null) =>
    form.unit === 'pct' && usd !== null && deposit ? fmt(s.equals, { sum: formatUsd(usd), deposit: formatUsd(deposit) }) : undefined
  const feeExample = defaultFeeUsd(1000, defaultFeeRatePct(live, true))

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    const errs: Errors = {}
    const check = (k: keyof Errors, raw: string, ok: (n: number) => boolean, msg: string) => {
      if (raw.trim() === '') return null
      const n = parseDecimal(raw)
      if (n === null || !ok(n)) errs[k] = msg
      return n
    }
    const money = (n: number) => n > 0 && (form.unit === 'usd' ? n < 1e9 : n <= 100)
    const moneyMsg = form.unit === 'pct' ? s.errorPct : t.tradeForm.errors.positive
    const risk = check('risk', form.risk, money, moneyMsg)
    const limit = check('limit', form.limit, money, moneyMsg)
    const maker = check('maker', form.maker, (n) => n >= 0 && n <= 5, s.errorFee)
    const taker = check('taker', form.taker, (n) => n >= 0 && n <= 5, s.errorFee)
    const leverage = check('leverage', form.leverage, (n) => n >= 1 && n <= 1000, s.errorLeverage)
    setErrors(errs)
    if (Object.keys(errs).length) return
    setSaveState('busy')
    try {
      await update.mutateAsync({
        risk_unit: form.unit,
        risk_per_trade: risk,
        daily_loss_limit: limit,
        fee_maker: maker,
        fee_taker: taker,
        fee_entry: form.entry,
        fee_exit: form.exit,
        default_exchange: form.exchange || null,
        default_leverage: leverage,
      })
      setSaveState('done')
      setStatus({ tone: 'success', text: t.common.saved })
      await pause(600)
    } catch (error) {
      setStatus({ tone: 'error', text: dbErrorMessage(error, t) })
    }
    setSaveState('idle')
  }

  const kindOptions = [
    { value: 'maker' as const, label: s.limit },
    { value: 'taker' as const, label: s.market },
  ]

  return (
    <form onSubmit={onSubmit} data-trading-form className="flex flex-col gap-4">
      <div className="grid gap-4 xl:grid-cols-3">
        <Group title={s.riskTitle} hint={s.riskHint}>
          <Segmented<'pct' | 'usd'>
            label={s.unit}
            value={form.unit}
            onChange={(v) => set('unit', v)}
            options={[
              { value: 'pct', label: s.unitPct },
              { value: 'usd', label: s.unitUsd },
            ]}
          />
          {pctNoDeposit && (
            <p data-need-deposit className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted">
              {s.needDeposit}{' '}
              <Link to="/settings#profile" className="text-primary hover:underline">
                {s.toProfile}
              </Link>
            </p>
          )}
          <NumberField
            label={`${s.riskPerTrade}, ${form.unit === 'pct' ? '%' : '$'}`}
            placeholder={fmt(t.common.example, { v: formatNumber(form.unit === 'pct' ? 1 : 50, 3) })}
            value={form.risk}
            onChange={(e) => set('risk', e.target.value)}
            error={errors.risk}
            hint={equals(riskPerTradeUsd(live))}
          />
          <NumberField
            label={`${s.dailyLimit}, ${form.unit === 'pct' ? '%' : '$'}`}
            placeholder={fmt(t.common.example, { v: formatNumber(form.unit === 'pct' ? 3 : 150, 3) })}
            value={form.limit}
            onChange={(e) => set('limit', e.target.value)}
            error={errors.limit}
            hint={equals(dailyLossLimitUsd(live)) ?? s.dailyLimitHint}
          />
        </Group>

        <Group title={s.feesTitle} hint={s.feesHint}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            <NumberField label={s.maker} placeholder={fmt(t.common.example, { v: formatNumber(0.02, 3) })} value={form.maker} onChange={(e) => set('maker', e.target.value)} error={errors.maker} />
            <NumberField label={s.taker} placeholder={fmt(t.common.example, { v: formatNumber(0.055, 3) })} value={form.taker} onChange={(e) => set('taker', e.target.value)} error={errors.taker} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            <Segmented<Kind> label={s.entry} value={form.entry} onChange={(v) => set('entry', v)} options={kindOptions} />
            <Segmented<Kind> label={s.exit} value={form.exit} onChange={(v) => set('exit', v)} options={kindOptions} />
          </div>
          {feeExample !== null && (
            <p data-fee-example className="text-sm text-muted">
              {fmt(s.feeExample, { fee: formatUsd(feeExample) })}{' '}
              <span>({formatNumber(defaultFeeRatePct(live, true), 4)} %)</span>
            </p>
          )}
        </Group>

        <Group title={s.formTitle} hint={s.formHint}>
          <SelectField label={s.exchange} value={form.exchange} onChange={(e) => set('exchange', e.target.value)}>
            <option value="">{s.asLast}</option>
            {EXCHANGES.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name ?? t.exchange.other}
              </option>
            ))}
          </SelectField>
          <NumberField
            label={s.leverage}
            placeholder={s.asLast}
            value={form.leverage}
            onChange={(e) => set('leverage', e.target.value)}
            error={errors.leverage}
          />
        </Group>
      </div>
      {status && <Alert tone={status.tone}>{status.text}</Alert>}
      <FormActions
        dirty={dirty}
        state={saveState}
        onCancel={() => {
          setForm(initial)
          setErrors({})
          setStatus(null)
        }}
      />
    </form>
  )
}

function Group({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <Card className="flex flex-col gap-4">
      <div>
        <h2 className="font-medium">{title}</h2>
        <p className="mt-1 text-sm text-muted">{hint}</p>
      </div>
      {children}
    </Card>
  )
}
