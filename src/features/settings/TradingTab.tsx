/**
 * «Настройки → Торговля» (0028, 0039): правила риска, что подставить в новую сделку, комиссии, счёт. Одна форма, «Отмена / Сохранить» внизу.
 * Где действует: R у сделок без стопа и безубыток (useTrades → withAssumedR, withEven), отметка нарушенных правил (trades/RuleBadge),
 * форма новой сделки (комиссия, биржа, плечо, стоп и тейк), LossLimitBanner.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { LoadError } from '@/components/LoadError'
import { fmt, plural, useT } from '@/i18n'
import { useApplyDefaultFees, useProfile, useUpdateProfile } from './api'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { NumberField, SelectField } from '@/components/ui/Field'
import { Segmented } from '@/components/ui/Segmented'
import { useConfirm } from '@/components/ui/useConfirm'
import { FormActions } from '@/components/FormActions'
import type { SaveState } from '@/components/SaveButton'
import { parseDecimal, toInput } from '@/lib/parse'
import { dbErrorMessage } from '@/lib/errors'
import { pause } from '@/lib/motion'
import { formatNumber, formatUsd } from '@/lib/format'
import { EXCHANGES } from '@/lib/exchanges'
import { dailyLossLimitUsd, defaultFeeRatePct, defaultFeeUsd, maxLossPerTradeUsd, riskPerTradeUsd } from '@/lib/calc/tradingSettings'
import type { Profile } from '@/types/db'
import { Block, GRID, TWO } from './parts'
import { CashFlows } from './CashFlows'
import { useCapitalNow } from './cashflowApi'

type Kind = 'maker' | 'taker'
type Form = {
  unit: 'pct' | 'usd'
  risk: string
  limit: string
  maxLoss: string
  maxLeverage: string
  exchange: string
  leverage: string
  stop: string
  take: string
  maker: string
  taker: string
  entry: Kind
  exit: Kind
  deposit: string
  breakeven: string
}
type NumKey = Exclude<keyof Form, 'unit' | 'exchange' | 'entry' | 'exit'>
type Errors = Partial<Record<NumKey, string>>
type Status = { tone: 'success' | 'error'; text: string } | null

const fromProfile = (p: Profile): Form => ({
  unit: p.risk_unit ?? 'pct',
  risk: toInput(p.risk_per_trade),
  limit: toInput(p.daily_loss_limit),
  maxLoss: toInput(p.max_loss_per_trade),
  maxLeverage: toInput(p.max_leverage),
  exchange: p.default_exchange ?? '',
  leverage: toInput(p.default_leverage),
  stop: toInput(p.default_stop_pct),
  take: toInput(p.default_take_pct),
  maker: toInput(p.fee_maker),
  taker: toInput(p.fee_taker),
  entry: p.fee_entry ?? 'taker',
  exit: p.fee_exit ?? 'taker',
  deposit: toInput(p.starting_balance),
  breakeven: toInput(p.breakeven_usd),
})

const same = (a: Form, b: Form) => (Object.keys(a) as (keyof Form)[]).every((k) => a[k] === b[k])

export function TradingTab() {
  const t = useT()
  const s = t.settings.trading
  const profileQuery = useProfile()
  const { data: profile } = profileQuery
  const update = useUpdateProfile()
  const capitalNow = useCapitalNow()
  const [form, setForm] = useState<Form | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  const [status, setStatus] = useState<Status>(null)
  const [saveState, setSaveState] = useState<SaveState>('idle')

  useEffect(() => {
    if (profile) setForm(fromProfile(profile))
  }, [profile])

  if (!profile && profileQuery.isError) return <LoadError queries={[profileQuery]} />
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
  // депозит — с пополнениями и выводами, как считают лимит и правила (иначе подсказка обещала 30 $ при настоящих 300 $)
  const deposit = capitalNow(num(form.deposit))
  const live: Profile = {
    ...profile,
    starting_balance: deposit,
    risk_unit: form.unit,
    risk_per_trade: num(form.risk),
    daily_loss_limit: num(form.limit),
    max_loss_per_trade: num(form.maxLoss),
    fee_maker: num(form.maker),
    fee_taker: num(form.taker),
    fee_entry: form.entry,
    fee_exit: form.exit,
  }
  const pct = form.unit === 'pct'
  const unit = pct ? '%' : '$'
  const pctNoDeposit = pct && !(deposit && deposit > 0) && Boolean(form.risk || form.limit || form.maxLoss)
  const ofDeposit = (usd: number | null, empty: string) => (pct && usd !== null ? fmt(s.ofDeposit, { sum: formatUsd(usd) }) : empty)
  const feeExample = defaultFeeUsd(1000, defaultFeeRatePct(live, true))
  const be = num(form.breakeven)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    const errs: Errors = {}
    const check = (k: NumKey, ok: (n: number) => boolean, msg: string) => {
      if (form[k].trim() === '') return null
      const n = parseDecimal(form[k])
      if (n === null || !ok(n)) errs[k] = msg
      return n
    }
    const money = (n: number) => n > 0 && (form.unit === 'usd' ? n < 1e9 : n <= 100)
    const moneyMsg = form.unit === 'pct' ? s.errorPct : t.tradeForm.errors.positive
    const fee = (n: number) => n >= 0 && n <= 5
    const lev = (n: number) => n >= 1 && n <= 1000
    const patch = {
      risk_unit: form.unit,
      risk_per_trade: check('risk', money, moneyMsg),
      daily_loss_limit: check('limit', money, moneyMsg),
      max_loss_per_trade: check('maxLoss', money, moneyMsg),
      max_leverage: check('maxLeverage', lev, s.errorLeverage),
      default_exchange: form.exchange || null,
      default_leverage: check('leverage', lev, s.errorLeverage),
      default_stop_pct: check('stop', (n) => n > 0 && n < 100, s.errorPct),
      default_take_pct: check('take', (n) => n > 0 && n <= 1000, s.errorTake),
      fee_maker: check('maker', fee, s.errorFee),
      fee_taker: check('taker', fee, s.errorFee),
      fee_entry: form.entry,
      fee_exit: form.exit,
      starting_balance: check('deposit', (n) => n >= 0, t.tradeForm.errors.number),
      breakeven_usd: check('breakeven', (n) => n >= 0 && n < 1e9, t.tradeForm.errors.number),
    }
    setErrors(errs)
    if (Object.keys(errs).length) return
    setSaveState('busy')
    try {
      await update.mutateAsync(patch)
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
  const field = (k: NumKey, label: string, example: number, hint?: string) => (
    <NumberField
      label={label}
      placeholder={fmt(t.common.example, { v: formatNumber(example, 3) })}
      value={form[k]}
      onChange={(e) => set(k, e.target.value)}
      error={errors[k]}
      hint={hint}
    />
  )

  return (
    <form onSubmit={onSubmit} data-trading-form noValidate className="flex flex-col gap-4 sm:gap-6">
      <div className={GRID}>
        <Block
          name="rules"
          title={s.riskTitle}
          hint={s.riskHint}
          right={
            <div className="w-28">
              <Segmented<'pct' | 'usd'>
                ariaLabel={s.unit}
                value={form.unit}
                onChange={(v) => set('unit', v)}
                options={[
                  { value: 'pct', label: '%' },
                  { value: 'usd', label: '$' },
                ]}
              />
            </div>
          }
        >
          {pctNoDeposit && (
            <p data-need-deposit className="text-sm text-warning">
              {s.needDeposit}
            </p>
          )}
          <div className={TWO}>
            {field('risk', `${s.riskPerTrade}, ${unit}`, pct ? 1 : 50, ofDeposit(riskPerTradeUsd(live), s.riskPerTradeHint))}
            {field('limit', `${s.dailyLimit}, ${unit}`, pct ? 3 : 150, ofDeposit(dailyLossLimitUsd(live), s.dailyLimitHint))}
            {field('maxLoss', `${s.maxLoss}, ${unit}`, pct ? 2 : 100, ofDeposit(maxLossPerTradeUsd(live), s.markHint))}
            {field('maxLeverage', s.maxLeverage, 10, s.markHint)}
          </div>
        </Block>

        <Block name="form" title={s.formTitle} hint={s.formHint}>
          <div className={TWO}>
            <SelectField label={s.exchange} value={form.exchange} onChange={(e) => set('exchange', e.target.value)}>
              <option value="">{s.asLast}</option>
              {EXCHANGES.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name ?? t.exchange.other}
                </option>
              ))}
            </SelectField>
            <NumberField label={s.leverage} placeholder={s.asLast} value={form.leverage} onChange={(e) => set('leverage', e.target.value)} error={errors.leverage} />
            {field('stop', s.stopPct, 2)}
            {field('take', s.takePct, 4)}
          </div>
        </Block>

        <Block
          name="fees"
          title={s.feesTitle}
          hint={feeExample !== null ? <span data-fee-example>{fmt(s.feeExample, { fee: formatUsd(feeExample) })}</span> : s.feesHint}
          right={<OldTradesFee profile={profile} dirty={dirty} />}
        >
          <div className={TWO}>
            {field('maker', s.maker, 0.02)}
            {field('taker', s.taker, 0.055)}
            <Segmented<Kind> label={s.entry} value={form.entry} onChange={(v) => set('entry', v)} options={kindOptions} />
            <Segmented<Kind> label={s.exit} value={form.exit} onChange={(v) => set('exit', v)} options={kindOptions} />
          </div>
        </Block>

        <Block name="account" title={s.accountTitle} hint={s.accountHint}>
          <div className={TWO}>
            {field('deposit', s.deposit, 5000)}
            {field('breakeven', s.breakeven, 5, be !== null && be > 0 ? fmt(s.breakevenOn, { sum: formatUsd(be) }) : s.breakevenHint)}
          </div>
          <CashFlows start={profile.starting_balance} />
        </Block>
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

/** «Добавить в старые сделки» (0039, apply_default_fees): сначала считает, сколько сделок без комиссии, потом спрашивает */
function OldTradesFee({ profile, dirty }: { profile: Profile; dirty: boolean }) {
  const t = useT()
  const s = t.settings.trading
  const [dialog, ask] = useConfirm()
  const apply = useApplyDefaultFees()
  const [msg, setMsg] = useState<Status>(null)
  const rate = defaultFeeRatePct(profile, true)

  async function run() {
    setMsg(null)
    if (dirty) return setMsg({ tone: 'error', text: s.oldFeesSaveFirst })
    if (rate === null || rate <= 0) return setMsg({ tone: 'error', text: s.oldFeesNoRate })
    try {
      const n = await apply.mutateAsync(true)
      if (n === 0) return setMsg({ tone: 'success', text: s.oldFeesNone })
      const ok = await ask({ title: plural(n, s.oldFeesAsk), text: fmt(s.oldFeesText, { rate: formatNumber(rate, 4) }), confirm: s.oldFeesDo, tone: 'primary' })
      if (!ok) return
      setMsg({ tone: 'success', text: plural(await apply.mutateAsync(false), s.oldFeesDone) })
    } catch (e) {
      setMsg({ tone: 'error', text: dbErrorMessage(e, t) })
    }
  }

  return (
    <div className="flex max-w-xs flex-col items-start gap-2 sm:items-end">
      <Button type="button" variant="secondary" loading={apply.isPending} onClick={() => void run()}>
        {s.oldFees}
      </Button>
      {msg && (
        <p role="status" data-old-fees className={`text-sm sm:text-right ${msg.tone === 'error' ? 'text-warning' : 'text-muted'}`}>
          {msg.text}
        </p>
      )}
      {dialog}
    </div>
  )
}
