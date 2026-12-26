/**
 * «Сделка» в живом примере на главной — как настоящая страница сделки (features/trades/TradeFormPage, 25.12.2026): слева бумажный чек (TradePaper),
 * справа график с MFE / MAE, сетап, эмоция, ошибки и заметка; поля ввода — по «Изменить», чек пересчитывается сразу (те же формулы, formLogic).
 * Новая сделка («+ Сделка» в списке) — форма, как в дневнике. «Сохранить» кладёт сделку в память примера (список и «Разбор» пересчитываются),
 * в базу ничего не уходит. Скриншотов и «Удалить» здесь нет.
 */
import { Suspense, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { fmt, useT } from '@/i18n'
import { lazyPart } from '@/components/lazyPart'
import { Skeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox } from '@/components/ui/Checkbox'
import { Chip } from '@/components/ui/Chip'
import { NumberField, SelectField, TextArea, TextField } from '@/components/ui/Field'
import { Segmented } from '@/components/ui/Segmented'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { buildTrade, computeDerived, emptyForm, formFromTrade, isEdited, type FormErrors, type FormState } from '@/features/trades/formLogic'
import { ReceiptDialog } from '@/features/trades/ReceiptDialog'
import { TradePaper } from '@/features/trades/TradePaper'
import { EXCHANGES } from '@/lib/exchanges'
import { formatNumber, formatPnl, formatR, formatUsd, pnlClass } from '@/lib/format'
import { isStopOnWrongSide } from '@/lib/calc/trade'
import type { MarketType, Side } from '@/lib/calc/trade'
import type { TradeWithTags } from '@/types/db'
import type { DiaryNames } from './names'

/** график тянет Recharts — отдельным файлом; DiaryTabs просит его заранее */
export const loadDiaryChart = () => import('./DiaryChart')
const DiaryChart = lazyPart(loadDiaryChart)

type Props = {
  /** сделка из списка; null — новая */
  trade: TradeWithTags | null
  names: DiaryNames
  /** окно примера уже на экране: тогда печатается чек и рисуется линия графика */
  shown: boolean
  /** место у нижнего края окна для полосы «Отмена / Сохранить» (в дневнике она прилипает к низу экрана) */
  bar: HTMLElement | null
  onSave: (trade: TradeWithTags) => void
  onBack: () => void
}

let newId = 0

export function DiaryTrade({ trade, names, shown, bar, onSave, onBack }: Props) {
  const t = useT()
  const demo = t.landing.inside.demo
  const formId = useId()
  const base = useMemo(() => (trade ? formFromTrade(trade) : emptyForm({ leverage: '10' })), [trade])
  const [form, setForm] = useState<FormState>(base)
  const [errors, setErrors] = useState<FormErrors>({})
  const [saved, setSaved] = useState(false)
  const [editing, setEditing] = useState(false)
  const [receipt, setReceipt] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const fieldsRef = useRef<HTMLDivElement>(null)
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setSaved(false)
  }
  const err = (k: keyof FormState) => (errors[k] ? t.tradeForm.errors[errors[k]!] : undefined)
  const d = computeDerived(form)
  const changed = isEdited(form, base)
  const lev = Number(form.leverage) || 1
  const margin = d.sizeUsd !== null ? d.sizeUsd / (form.marketType === 'spot' ? 1 : lev) : null
  const qty = d.sizeUsd !== null && d.entryPrice ? d.sizeUsd / d.entryPrice : null
  const stopWrong = d.entryPrice !== null && isStopOnWrongSide(form.side, d.entryPrice, d.stopLoss)

  function startEdit() {
    setEditing(true)
    setSaved(false)
    requestAnimationFrame(() => fieldsRef.current?.querySelector<HTMLElement>('select, input')?.focus())
  }
  /** как в дневнике: у новой «Отмена» — к списку, у записанной — всё как было */
  function cancel() {
    if (!trade) return onBack()
    setForm(base)
    setErrors({})
    setSaved(false)
    setEditing(false)
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[data-diary-edit]')?.focus())
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    const id = trade?.id ?? `diary-new-${newId++}`
    const res = buildTrade(form, { id, screenshot_path: null })
    setErrors(res.errors)
    if (!res.trade) return setEditing(true) // ошибка в поле, которое сейчас спрятано за чеком
    const stamp = new Date().toISOString()
    const row: TradeWithTags = {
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
    }
    onSave(row)
    setForm(formFromTrade(row))
    setEditing(false)
    setSaved(true)
  }

  const toggleTag = (id: string) => set('tagIds', form.tagIds.includes(id) ? form.tagIds.filter((v) => v !== id) : [...form.tagIds, id])

  const fields = (
    <div ref={fieldsRef} data-diary-fields className={`grid gap-4 ${trade ? '2xl:grid-cols-2 2xl:items-start' : 'xl:grid-cols-2 xl:items-start'}`}>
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
  )
  const tagFields = (
    <>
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
    </>
  )
  const note = (
    <TextArea
      label={t.tradeForm.note}
      placeholder={t.tradeForm.notePlaceholder}
      maxLength={5000}
      value={form.note}
      onChange={(e) => set('note', e.target.value)}
      className={trade ? 'min-h-40' : undefined}
    />
  )
  const showBar = !trade || editing || changed || saved

  return (
    <form ref={formRef} id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-4" data-diary-screen="trade">
      {receipt && trade && <ReceiptDialog trade={trade} onClose={() => setReceipt(false)} />}
      <div className="flex items-center justify-between gap-2 md:gap-3">
        <div className="flex min-w-0 items-center gap-3">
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
        {trade && (
          <div className="flex shrink-0 items-center gap-1 md:gap-3">
            {trade.exit_at && (
              <Button type="button" variant="ghost" data-share-trade onClick={() => setReceipt(true)} aria-label={t.receipt.share} className="max-md:!px-2">
                <svg viewBox="0 0 24 24" className="size-4.5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 15V4m0 0L8 8m4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
                </svg>
                <span className="max-md:hidden">{t.receipt.share}</span>
              </Button>
            )}
            {!editing && (
              <Button type="button" data-diary-edit variant="secondary" onClick={startEdit} className="max-md:hidden">
                {t.common.edit}
              </Button>
            )}
          </div>
        )}
      </div>

      {trade ? (
        <div className="grid gap-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start lg:gap-8 xl:grid-cols-[23rem_minmax(0,1fr)] xl:gap-10">
          <div className="mx-auto w-full max-w-[27rem]">
            <TradePaper form={form} derived={d} title={null} mistakes={names.mistakes} print={shown} />
            {/* как в дневнике: на телефоне в шапке для «Изменить» нет места */}
            <Button type="button" variant="secondary" onClick={editing ? cancel : startEdit} className="mt-4 w-full md:hidden">
              {editing ? t.common.cancel : t.common.edit}
            </Button>
          </div>
          <div className="flex min-w-0 flex-col gap-7">
            {editing ? (
              fields
            ) : shown ? (
              <Suspense fallback={<Skeleton className="h-[320px] 2xl:h-[370px]" />}>
                <DiaryChart trade={trade} />
              </Suspense>
            ) : (
              <Skeleton className="h-[320px] 2xl:h-[370px]" />
            )}
            <section aria-label={t.tradeForm.sections.review} className="grid gap-6 border-t border-border pt-6 xl:grid-cols-2 xl:gap-8">
              <div className="flex min-w-0 flex-col gap-4">{tagFields}</div>
              {note}
            </section>
          </div>
        </div>
      ) : (
        <>
          {fields}
          <Section title={t.tradeForm.sections.review}>
            <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
              <div className="flex min-w-0 flex-col gap-4">{tagFields}</div>
              {note}
            </div>
          </Section>
        </>
      )}

      {/* как в дневнике: только когда есть что сохранять. Полоса стоит вне прокрутки окна, поэтому кнопка связана с формой через form={formId} */}
      {bar &&
        showBar &&
        createPortal(
          <div data-diary-actions className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-border bg-surface/95 px-4 py-3 backdrop-blur">
            <p aria-live="polite" data-diary-saved={saved || undefined} className="min-w-0 text-sm">
              {saved ? demo.saved : null}
            </p>
            {!saved && (
              <div className="flex shrink-0 justify-end gap-3">
                <Button type="button" variant="secondary" onClick={cancel}>
                  {t.common.cancel}
                </Button>
                <Button type="submit" form={formId}>
                  {t.tradeForm.save}
                </Button>
              </div>
            )}
          </div>,
          bar,
        )}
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
