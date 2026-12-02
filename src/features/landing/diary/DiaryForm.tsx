/**
 * «Запись сделки» в живом примере на главной: те же поля и разделы, что у features/trades/TradeFormPage, и те же формулы (formLogic):
 * поменял цену, размер или стоп — PnL и R пересчитались сразу. «Сохранить» кладёт сделку в память примера (список и «Разбор» пересчитываются),
 * в базу ничего не уходит. Без скриншотов и графика (график — своя вкладка).
 */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { fmt, useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox } from '@/components/ui/Checkbox'
import { Chip } from '@/components/ui/Chip'
import { NumberField, SelectField, TextArea, TextField } from '@/components/ui/Field'
import { Segmented } from '@/components/ui/Segmented'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { buildTrade, computeDerived, emptyForm, formFromTrade, type FormErrors, type FormState } from '@/features/trades/formLogic'
import { EXCHANGES } from '@/lib/exchanges'
import { formatNumber, formatPnl, formatR, formatUsd, pnlClass } from '@/lib/format'
import { isStopOnWrongSide } from '@/lib/calc/trade'
import type { MarketType, Side } from '@/lib/calc/trade'
import type { TradeWithTags } from '@/types/db'
import type { DiaryNames } from './names'

type Props = {
  /** сделка из списка; null — новая */
  trade: TradeWithTags | null
  names: DiaryNames
  onSave: (trade: TradeWithTags) => void
  onBack: () => void
}

let newId = 0

export function DiaryForm({ trade, names, onSave, onBack }: Props) {
  const t = useT()
  const demo = t.landing.inside.demo
  const initial = useMemo(() => (trade ? formFromTrade(trade) : emptyForm({ leverage: '10' })), [trade])
  const [form, setForm] = useState<FormState>(initial)
  const [errors, setErrors] = useState<FormErrors>({})
  const [saved, setSaved] = useState(false)
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setSaved(false)
  }
  const err = (k: keyof FormState) => (errors[k] ? t.tradeForm.errors[errors[k]!] : undefined)
  const d = computeDerived(form)
  const changed = JSON.stringify(form) !== JSON.stringify(initial)
  const lev = Number(form.leverage) || 1
  const margin = d.sizeUsd !== null ? d.sizeUsd / (form.marketType === 'spot' ? 1 : lev) : null
  const qty = d.sizeUsd !== null && d.entryPrice ? d.sizeUsd / d.entryPrice : null
  const stopWrong = d.entryPrice !== null && isStopOnWrongSide(form.side, d.entryPrice, d.stopLoss)

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    const id = trade?.id ?? `diary-new-${newId++}`
    const res = buildTrade(form, { id, screenshot_path: null })
    setErrors(res.errors)
    if (!res.trade) return
    const stamp = new Date().toISOString()
    onSave({
      user_id: '',
      title: null,
      source: 'manual',
      import_id: null,
      external_id: null,
      created_at: trade?.created_at ?? stamp,
      ...res.trade,
      updated_at: stamp,
      trade_mistakes: form.tagIds.map((tag_id) => ({ tag_id })),
      trade_screenshots: [],
    })
    setSaved(true)
  }

  const toggleTag = (id: string) => set('tagIds', form.tagIds.includes(id) ? form.tagIds.filter((v) => v !== id) : [...form.tagIds, id])

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" data-diary-screen="trade">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onBack} className="-m-2.5 shrink-0 rounded-lg p-2.5 text-muted transition-colors hover:text-text" aria-label={demo.back}>
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
        </button>
        <h3 className="flex min-w-0 items-center gap-2 truncate text-xl font-semibold">
          {trade ? (
            <>
              <span className="shrink-0">{t.tradeForm.titleEdit}</span>
              <CoinChip symbol={trade.symbol} size="md" />
            </>
          ) : (
            demo.newTrade
          )}
        </h3>
      </div>

      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          <Section title={t.tradeForm.sections.main}>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField label={t.tradeForm.exchange} value={form.exchange} onChange={(e) => set('exchange', e.target.value)}>
                {EXCHANGES.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name ?? t.exchange.other}
                  </option>
                ))}
              </SelectField>
              <SelectField label={t.tradeForm.market} value={form.marketType} onChange={(e) => set('marketType', e.target.value as MarketType)}>
                <option value="linear">{t.market.linear}</option>
                <option value="inverse">{t.market.inverse}</option>
                <option value="spot">{t.market.spot}</option>
              </SelectField>
              <TextField
                label={t.tradeForm.symbol}
                placeholder={t.tradeForm.symbolPlaceholder}
                value={form.symbol}
                onChange={(e) => set('symbol', e.target.value.toUpperCase())}
                autoCapitalize="characters"
                autoComplete="off"
                error={err('symbol')}
              />
              <Segmented<Side>
                label={t.tradeForm.side}
                value={form.side}
                disabled={form.marketType === 'spot'}
                onChange={(v) => set('side', v)}
                options={[
                  { value: 'long', label: t.side.long },
                  { value: 'short', label: t.side.short },
                ]}
              />
            </div>
          </Section>
          <Section title={t.tradeForm.sections.sizeRisk}>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField
                label={t.tradeForm.sizeUsd}
                value={form.sizeUsd}
                onChange={(e) => set('sizeUsd', e.target.value)}
                error={err('sizeUsd')}
                hint={margin !== null ? (qty !== null ? fmt(t.tradeForm.sizeHintCoins, { margin: formatUsd(margin), qty: formatNumber(qty, 6) }) : fmt(t.tradeForm.sizeHint, { margin: formatUsd(margin) })) : undefined}
              />
              <NumberField label={t.tradeForm.leverage} value={form.leverage} disabled={form.marketType === 'spot'} onChange={(e) => set('leverage', e.target.value)} error={err('leverage')} />
              <NumberField
                label={t.tradeForm.stopLoss}
                value={form.stopLoss}
                onChange={(e) => set('stopLoss', e.target.value)}
                error={err('stopLoss')}
                hint={stopWrong ? <span className="text-warning">{t.tradeForm.stopWrongSide}</span> : d.risk !== null ? fmt(t.tradeForm.risk, { risk: formatUsd(d.risk) }) : undefined}
              />
              <NumberField label={t.tradeForm.takeProfit} value={form.takeProfit} onChange={(e) => set('takeProfit', e.target.value)} error={err('takeProfit')} />
              <NumberField label={t.tradeForm.fee} placeholder="0" value={form.fee} onChange={(e) => set('fee', e.target.value)} error={err('fee')} />
              <NumberField label={t.tradeForm.funding} placeholder="0" hint={t.tradeForm.fundingHint} value={form.funding} onChange={(e) => set('funding', e.target.value)} error={err('funding')} />
            </div>
          </Section>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Section title={t.tradeForm.sections.entryExit}>
            <Checkbox label={t.tradeForm.isClosed} checked={form.isClosed} onChange={(e) => set('isClosed', e.target.checked)} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField type="datetime-local" label={t.tradeForm.entryAt} value={form.entryAt} onChange={(e) => set('entryAt', e.target.value)} error={err('entryAt')} />
              <NumberField label={t.tradeForm.entryPrice} value={form.entryPrice} onChange={(e) => set('entryPrice', e.target.value)} error={err('entryPrice')} />
              {form.isClosed && (
                <>
                  <TextField type="datetime-local" label={t.tradeForm.exitAt} value={form.exitAt} onChange={(e) => set('exitAt', e.target.value)} error={err('exitAt')} />
                  <NumberField label={t.tradeForm.exitPrice} value={form.exitPrice} onChange={(e) => set('exitPrice', e.target.value)} error={err('exitPrice')} />
                </>
              )}
            </div>
            <p className="text-xs text-muted">{t.tradeForm.avgHint}</p>
          </Section>
          <Section title={t.tradeForm.sections.result}>
            {!form.isClosed ? (
              <p className="text-sm text-muted">{t.tradeForm.pnlOpen}</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4" data-diary-result>
                  <Stat label={t.tradeForm.pnl} value={formatPnl(d.pnl)} className={pnlClass(d.pnl)} data="pnl" hint={!form.pnlManual ? (d.pnlAuto === null ? t.tradeForm.pnlNeedData : t.tradeForm.pnlAuto) : undefined} />
                  <Stat label={t.tradeForm.r} value={formatR(d.r)} className={pnlClass(d.r)} data="r" hint={d.risk === null ? t.tradeForm.rNoStop : undefined} />
                </div>
                <Checkbox label={t.tradeForm.pnlManual} checked={form.pnlManual} onChange={(e) => set('pnlManual', e.target.checked)} />
                {form.pnlManual && <NumberField label={t.tradeForm.pnlManualLabel} value={form.pnl} onChange={(e) => set('pnl', e.target.value)} error={err('pnl')} wrapClassName="sm:max-w-xs" />}
              </>
            )}
          </Section>
        </div>
      </div>

      <Section title={t.tradeForm.sections.review}>
        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label={t.tradeForm.setup} value={form.setupId} onChange={(e) => set('setupId', e.target.value)}>
              <option value="">{t.dashboard.tables.noSetup}</option>
              {names.setups.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
            <SelectField label={t.tradeForm.emotion} value={form.emotionId} onChange={(e) => set('emotionId', e.target.value)}>
              <option value="">{t.dashboard.tables.noEmotion}</option>
              {names.emotions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">{t.tradeForm.mistakes}</span>
            <div className="flex flex-wrap gap-2" data-diary-mistakes>
              {names.mistakes.map((m) => (
                <Chip key={m.id} active={form.tagIds.includes(m.id)} onClick={() => toggleTag(m.id)}>
                  {m.name}
                </Chip>
              ))}
            </div>
          </div>
          <TextArea label={t.tradeForm.note} placeholder={t.tradeForm.notePlaceholder} maxLength={5000} value={form.note} onChange={(e) => set('note', e.target.value)} wrapClassName="lg:col-span-2" />
        </div>
      </Section>

      {/* как в дневнике — «Отмена / Сохранить» справа; «Отмена» возвращает сделку как была */}
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface/95 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p aria-live="polite" data-diary-saved={saved || undefined} className={`text-sm ${saved ? 'text-text' : 'text-muted'}`}>
          {saved ? demo.saved : null}
        </p>
        <div className="flex shrink-0 justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            disabled={!changed}
            onClick={() => {
              setForm(initial)
              setErrors({})
              setSaved(false)
            }}
          >
            {t.common.cancel}
          </Button>
          <Button type="submit" disabled={!changed && !!trade}>
            {t.tradeForm.save}
          </Button>
        </div>
      </div>
    </form>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="flex flex-col gap-4">
      <h4 className="font-medium">{title}</h4>
      {children}
    </Card>
  )
}

function Stat({ label, value, className = '', hint, data }: { label: string; value: string; className?: string; hint?: string; data: string }) {
  return (
    <div>
      <div className="text-sm text-muted">{label}</div>
      <div data-diary-stat={data} className={`num mt-1 text-2xl font-semibold ${className}`}>
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  )
}
