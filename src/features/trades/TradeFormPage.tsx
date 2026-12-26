import { UpgradeLine } from '@/components/UpgradeLine'
import { LoadError } from '@/components/LoadError'
import { SaveButton, type SaveState } from '@/components/SaveButton'
import { FormError } from '@/components/FormError'
import { pause, useShake } from '@/lib/motion'
import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { lazyPart } from '@/components/lazyPart'
import { Link, useNavigate, useParams } from 'react-router'
import { fmt, useT } from '@/i18n'
import { useHiddenTrades } from './pendingDelete'
import { PartialSaveError, useDeleteTrades, useSaveTrade, useTrade } from './api'
import { buildTrade, changedFields, computeDerived, emptyForm, formFromTrade, isEdited, mergeFresh, type FormDefaults, type FormErrors, type FormState } from './formLogic'
import { ListSelect } from './ListSelect'
import { MistakePicker } from './MistakePicker'
import { GroupTagPickers } from './GroupTagPickers'
import { ScreenshotsField } from './ScreenshotsField'
import { useAuth } from '@/features/auth/AuthProvider'
import { GuestLine } from '@/features/demo/DemoBanner'
import type { TradeScreenshot } from '@/types/db'
import { useList, useProfile, useUsage } from '@/features/settings/api'
import { useCapitalProfile } from '@/features/settings/cashflowApi'
import { defaultFeeRatePct, priceAtPct, riskPerTradeUsd } from '@/lib/calc/tradingSettings'
import { parseDecimal, toInput } from '@/lib/parse'
import { RuleBadge } from './RuleBadge'
import { ReceiptDialog } from './ReceiptDialog'
import { TradePaper } from './TradePaper'
import { hasTradeChart } from '@/lib/candles'
import { Skeleton } from '@/components/Skeleton'
import type { Profile } from '@/types/db'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Segmented } from '@/components/ui/Segmented'
import { Checkbox } from '@/components/ui/Checkbox'
import { NumberField, SelectField, TextArea, TextField } from '@/components/ui/Field'
import { EXCHANGES } from '@/lib/exchanges'
import { isStopOnWrongSide, marginUsd, qtyCoins } from '@/lib/calc/trade'
import { formatNumber, formatPnl, formatR, formatUsd, isoToLocalInput, pnlClass } from '@/lib/format'
import { dbErrorMessage } from '@/lib/errors'
import type { MarketType, Side } from '@/lib/calc/trade'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { useConfirm } from '@/components/ui/useConfirm'

// график сделки тянет Recharts — грузим лениво, отдельным файлом
const TradeChart = lazyPart(() => import('./TradeChart').then((m) => ({ default: m.TradeChart })))

const LAST_KEY = 'cj:lastTradeDefaults'

/** Новая сделка: биржа, рынок и плечо — как в прошлой; биржа и плечо из «Настройки → Торговля» (0028) важнее */
function loadDefaults(profile: Profile | undefined): Partial<FormState> {
  let last: Partial<FormState> = {}
  try {
    last = JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}')
  } catch {
    /* нет хранилища */
  }
  return {
    ...last,
    ...(profile?.default_exchange ? { exchange: profile.default_exchange } : {}),
    ...(profile?.default_leverage ? { leverage: String(profile.default_leverage) } : {}),
  }
}
function saveDefaults(f: FormState) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ exchange: f.exchange, marketType: f.marketType, leverage: f.leverage }))
  } catch {
    /* приватный режим — не страшно */
  }
}

export function TradeFormPage() {
  const { id } = useParams()
  const isNew = !id
  const t = useT()
  const tradeQuery = useTrade(id)
  const { data: existing, isLoading } = tradeQuery
  const deleted = useHiddenTrades().has(id ?? '')
  // новая сделка — ждём профиль: из него биржа, плечо и комиссия по умолчанию
  const { isLoading: profileLoading } = useProfile()

  if ((!isNew && isLoading) || (isNew && profileLoading)) return <p className="text-muted">{t.common.loading}</p>
  // не загрузилась — не значит «удалена»
  if (!isNew && !existing && tradeQuery.isError)
    return (
      <LoadError queries={[tradeQuery]}>
        <Link to="/trades" className="text-sm text-primary hover:underline">
          ← {t.trades.title}
        </Link>
      </LoadError>
    )
  if (!isNew && !existing) {
    return (
      <Card>
        {/* удалённая — ещё 10 секунд её можно вернуть (UndoStrip): тогда здесь снова будет форма */}
        <p className="text-muted">{deleted ? t.tradeForm.deleted : t.tradeForm.notFound}</p>
        <Link to="/trades" className="mt-3 inline-block text-primary hover:underline">
          ← {t.trades.title}
        </Link>
      </Card>
    )
  }
  return <TradeForm key={id ?? 'new'} existing={existing ?? null} />
}

function TradeForm({ existing }: { existing: ReturnType<typeof useTrade>['data'] }) {
  const t = useT()
  const [confirmDialog, ask] = useConfirm()
  const guest = useAuth().isGuest
  const navigate = useNavigate()
  const isNew = !existing
  const [tradeId] = useState(() => existing?.id ?? crypto.randomUUID())
  // риск «% от депозита» — от денег на счёте с пополнениями и выводами (0040)
  const profile = useCapitalProfile()
  const [form, setForm] = useState<FormState>(() => (existing ? formFromTrade(existing) : emptyForm(loadDefaults(profile))))
  // какой сделка пришла из базы: по ней видно, что человек поправил. Пришла свежее — обновляем нетронутые поля (mergeFresh)
  const [base, setBase] = useState(() => (existing ? { row: existing, form } : null))
  if (existing && base && base.row !== existing) {
    const fresh = formFromTrade(existing)
    setBase({ row: existing, form: fresh })
    setForm((f) => mergeFresh(f, base.form, fresh))
  }
  // новая сделка уже записана, а скриншот не загрузился: «Сохранить» ещё раз дописывает её, а не создаёт вторую
  const [created, setCreated] = useState(false)
  // комиссия по ставке из настроек — только для новой сделки (у старой пустое поле = комиссия 0, не меняем задним числом)
  const defaults: FormDefaults = useMemo(
    () => ({ feeRatePct: isNew ? defaultFeeRatePct(profile, form.isClosed) : null, riskUsd: riskPerTradeUsd(profile) }),
    [isNew, profile, form.isClosed],
  )
  // стоп и тейк новой сделки — в % от цены входа из настроек (0039): пока человек сам не тронул поле, оно следует за ценой и стороной.
  // Опционы и предсказания не берём: там цена — премия или вероятность
  const [touched, setTouched] = useState({ stopLoss: false, takeProfit: false })
  const pctMarket = form.marketType === 'linear' || form.marketType === 'inverse' || form.marketType === 'spot'
  const autoStop = isNew && !touched.stopLoss && pctMarket && Boolean(profile?.default_stop_pct)
  const autoTake = isNew && !touched.takeProfit && pctMarket && Boolean(profile?.default_take_pct)
  useEffect(() => {
    if (!autoStop && !autoTake) return
    const entry = parseDecimal(form.entryPrice)
    setForm((f) => ({
      ...f,
      ...(autoStop ? { stopLoss: toInput(priceAtPct(entry, f.side, profile!.default_stop_pct, 'stop')) } : {}),
      ...(autoTake ? { takeProfit: toInput(priceAtPct(entry, f.side, profile!.default_take_pct, 'take')) } : {}),
    }))
  }, [autoStop, autoTake, form.entryPrice, form.side, profile])
  const [errors, setErrors] = useState<FormErrors>({})
  const [addShots, setAddShots] = useState<Blob[]>([])
  const [removeShots, setRemoveShots] = useState<TradeScreenshot[]>([])
  const allSaved = useMemo(
    () => [...(existing?.trade_screenshots ?? [])].sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)),
    [existing],
  )
  const savedShots = allSaved.filter((s) => !removeShots.some((r) => r.id === s.id))
  const [submitError, setSubmitError] = useState<string | null>(null)
  // №15: кнопка «Сохранить» — круг с крутилкой → галочка цветом прибыли → назад; ошибка — обратно и форма «мотает головой»
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [formRef, shake] = useShake<HTMLFormElement>()
  const [receipt, setReceipt] = useState(false)
  // записанную сделку сначала показываем (чек и график), поля — по «Изменить»; новая — сразу форма
  const [editing, setEditing] = useState(false)
  const fieldsRef = useRef<HTMLDivElement>(null)
  const dirty = !base || isEdited(form, base.form) || addShots.length > 0 || removeShots.length > 0

  const save = useSaveTrade()
  const del = useDeleteTrades()
  const { data: usage } = useUsage()
  const { data: mistakes = [] } = useList('mistake_tags')
  const limitReached = isNew && !created && usage?.trade_limit != null && usage.trades_created >= usage.trade_limit

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }))
    setSubmitError(null)
  }

  // спот — только long без плеча
  useEffect(() => {
    if (form.marketType === 'spot') setForm((f) => ({ ...f, side: 'long', leverage: '1' }))
  }, [form.marketType])

  const d = useMemo(() => computeDerived(form, defaults), [form, defaults])
  const lev = Number(form.leverage.replace(',', '.')) || 1
  const margin = d.sizeUsd ? marginUsd(d.sizeUsd, lev) : null
  const qty = d.sizeUsd && d.entryPrice && form.marketType !== 'inverse' ? qtyCoins(d.sizeUsd, d.entryPrice) : null
  const stopWrong = d.entryPrice ? isStopOnWrongSide(form.side, d.entryPrice, d.stopLoss) : false
  const err = (k: keyof FormState) => (errors[k] ? t.tradeForm.errors[errors[k]!] : undefined)

  function startEdit() {
    setEditing(true)
    requestAnimationFrame(() => fieldsRef.current?.querySelector<HTMLElement>('select, input')?.focus())
  }
  /** «Отмена»: у новой — к списку, у записанной — всё как было */
  function cancel() {
    if (!base) return navigate('/trades')
    setForm(base.form)
    setAddShots([])
    setRemoveShots([])
    setErrors({})
    setSubmitError(null)
    setEditing(false)
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-trade-edit]')?.focus())
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setSubmitError(null)
    const ids = { id: tradeId, screenshot_path: null } // старое одиночное поле: файлы уже в trade_screenshots (миграция 0003)
    // поле времени точно до минуты: если время не трогали — оставляем исходное (с секундами)
    const build = (f: FormState) => {
      const r = buildTrade(f, ids, defaults)
      if (existing && r.trade) {
        if (f.entryAt === isoToLocalInput(existing.entry_at)) r.trade.entry_at = existing.entry_at
        if (existing.exit_at && r.trade.exit_at && f.exitAt === isoToLocalInput(existing.exit_at)) r.trade.exit_at = existing.exit_at
      }
      return r
    }
    const { trade, errors } = build(form)
    setErrors(errors)
    if (!trade) {
      setEditing(true) // ошибка в поле, которое сейчас спрятано за чеком
      setSubmitError(t.tradeForm.errors.form)
      shake()
      return
    }
    setSaveState('busy')
    try {
      const nextOrder = allSaved.reduce((m, s) => Math.max(m, s.sort_order + 1), 0)
      const before = base ? build(base.form).trade : null
      await save.mutateAsync({
        id: tradeId,
        ...(isNew && !created ? { isNew: true, trade } : { isNew: false, trade: before ? changedFields(trade, before) : trade }),
        tagIds: form.tagIds,
        prevTagIds: base?.form.tagIds,
        groupTagIds: form.groupTagIds,
        prevGroupTagIds: base?.form.groupTagIds,
        screenshots: { add: addShots, remove: removeShots, nextOrder },
      })
      if (isNew) saveDefaults(form)
      setSaveState('done')
      await pause(600)
      navigate('/trades')
    } catch (error) {
      setSaveState('idle')
      if (error instanceof PartialSaveError) {
        if (isNew) setCreated(true)
        const why = dbErrorMessage(error.reason, t)
        setSubmitError(t.tradeForm.partial[error.part] + (why === t.errors.generic ? '' : ` ${why}`))
      } else setSubmitError(dbErrorMessage(error, t))
      shake()
    }
  }

  async function onDelete() {
    const text = [t.trades.undo.hint, existing?.source === 'api' ? t.tradeForm.deleteSynced : ''].filter(Boolean).join(' ')
    if (!existing || !(await ask({ title: t.tradeForm.deleteConfirm, text, confirm: t.common.delete }))) return
    del([existing])
    navigate('/trades', { replace: true })
  }

  const fields = (
      <div ref={fieldsRef} data-trade-fields className={`grid gap-4 ${isNew ? 'xl:grid-cols-2 xl:items-start' : '2xl:grid-cols-2 2xl:items-start'}`}>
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
                {form.marketType === 'prediction' && <option value="prediction">{t.market.prediction}</option>}
                {form.marketType === 'option' && <option value="option">{t.market.option}</option>}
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
              <div className="flex flex-col gap-1.5">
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
                {form.marketType === 'spot' && <p className="text-xs text-muted">{t.tradeForm.spotLongOnly}</p>}
              </div>
            </div>
          </Section>
          <Section title={t.tradeForm.sections.sizeRisk}>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberField
                label={t.tradeForm.sizeUsd}
                value={form.sizeUsd}
                onChange={(e) => set('sizeUsd', e.target.value)}
                error={err('sizeUsd')}
                hint={
                  margin !== null
                    ? qty !== null
                      ? fmt(t.tradeForm.sizeHintCoins, { margin: formatUsd(margin), qty: formatNumber(qty, 6) })
                      : fmt(t.tradeForm.sizeHint, { margin: formatUsd(margin) })
                    : undefined
                }
              />
              <NumberField
                label={t.tradeForm.leverage}
                value={form.leverage}
                disabled={form.marketType === 'spot'}
                onChange={(e) => set('leverage', e.target.value)}
                error={err('leverage')}
                // сделка из файла: в выгрузке биржи плеча нет — записано 1, маржа считалась бы на весь размер
                hint={existing?.source === 'import' && form.marketType !== 'spot' && form.leverage === '1' ? t.tradeForm.leverageUnknown : undefined}
              />
              <NumberField
                label={t.tradeForm.stopLoss}
                value={form.stopLoss}
                onChange={(e) => {
                  setTouched((x) => ({ ...x, stopLoss: true }))
                  set('stopLoss', e.target.value)
                }}
                error={err('stopLoss')}
                hint={
                  stopWrong ? (
                    <span className="text-warning">{t.tradeForm.stopWrongSide}</span>
                  ) : d.risk !== null ? (
                    fmt(d.riskAssumed ? t.tradeForm.riskAssumed : t.tradeForm.risk, { risk: formatUsd(d.risk) }) +
                    (autoStop && form.stopLoss ? ` ${fmt(t.tradeForm.pctFromSettings, { pct: formatNumber(profile!.default_stop_pct, 2) })}` : '')
                  ) : autoStop ? (
                    fmt(t.tradeForm.pctFromSettings, { pct: formatNumber(profile!.default_stop_pct, 2) })
                  ) : undefined
                }
              />
              <NumberField
                label={t.tradeForm.takeProfit}
                value={form.takeProfit}
                onChange={(e) => {
                  setTouched((x) => ({ ...x, takeProfit: true }))
                  set('takeProfit', e.target.value)
                }}
                error={err('takeProfit')}
                hint={autoTake ? fmt(t.tradeForm.pctFromSettings, { pct: formatNumber(profile!.default_take_pct, 2) }) : undefined}
              />
              <NumberField
                label={t.tradeForm.fee}
                placeholder={d.feeDefault !== null ? formatNumber(d.feeDefault) : '0'}
                value={form.fee}
                onChange={(e) => set('fee', e.target.value)}
                error={err('fee')}
                hint={
                  d.feeDefault !== null
                    ? fmt(t.tradeForm.feeDefault, { fee: formatUsd(d.feeDefault), rate: formatNumber(defaults.feeRatePct ?? 0, 4) })
                    : undefined
                }
              />
              <NumberField
                label={t.tradeForm.funding}
                placeholder="0"
                hint={t.tradeForm.fundingHint}
                value={form.funding}
                onChange={(e) => set('funding', e.target.value)}
                error={err('funding')}
              />
            </div>
          </Section>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Section title={t.tradeForm.sections.entryExit}>
            <Checkbox label={t.tradeForm.isClosed} checked={form.isClosed} onChange={(e) => set('isClosed', e.target.checked)} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                type="datetime-local"
                label={t.tradeForm.entryAt}
                value={form.entryAt}
                onChange={(e) => set('entryAt', e.target.value)}
                error={err('entryAt')}
              />
              <NumberField
                label={t.tradeForm.entryPrice}
                value={form.entryPrice}
                onChange={(e) => set('entryPrice', e.target.value)}
                error={err('entryPrice')}
              />
              {form.isClosed && (
                <>
                  <TextField
                    type="datetime-local"
                    label={t.tradeForm.exitAt}
                    value={form.exitAt}
                    onChange={(e) => set('exitAt', e.target.value)}
                    error={err('exitAt')}
                  />
                  <NumberField
                    label={t.tradeForm.exitPrice}
                    value={form.exitPrice}
                    onChange={(e) => set('exitPrice', e.target.value)}
                    error={err('exitPrice')}
                  />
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
                <div className="grid grid-cols-2 gap-4">
                  <Stat
                    label={t.tradeForm.pnl}
                    value={formatPnl(d.pnl)}
                    className={pnlClass(d.pnl)}
                    hint={!form.pnlManual ? (d.pnlAuto === null ? t.tradeForm.pnlNeedData : t.tradeForm.pnlAuto) : undefined}
                  />
                  <Stat label={t.tradeForm.r} value={formatR(d.r)} className={pnlClass(d.r)} hint={d.risk === null ? t.tradeForm.rNoStop : undefined} />
                </div>
                <Checkbox label={t.tradeForm.pnlManual} checked={form.pnlManual} onChange={(e) => set('pnlManual', e.target.checked)} />
                {form.pnlManual && (
                  <NumberField
                    label={t.tradeForm.pnlManualLabel}
                    value={form.pnl}
                    onChange={(e) => set('pnl', e.target.value)}
                    error={err('pnl')}
                    wrapClassName="sm:max-w-xs"
                  />
                )}
              </>
            )}
          </Section>
        </div>
      </div>
  )
  const tagFields = (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <ListSelect kind="setups" label={t.tradeForm.setup} value={form.setupId} onChange={(v) => set('setupId', v)} />
        <ListSelect kind="emotions" label={t.tradeForm.emotion} value={form.emotionId} onChange={(v) => set('emotionId', v)} />
      </div>
      <MistakePicker value={form.tagIds} onChange={(v) => set('tagIds', v)} />
      <GroupTagPickers value={form.groupTagIds} onChange={(v) => set('groupTagIds', v)} />
    </>
  )
  const note = (
    <TextArea
      label={t.tradeForm.note}
      placeholder={t.tradeForm.notePlaceholder}
      maxLength={5000}
      value={form.note}
      onChange={(e) => set('note', e.target.value)}
      className={isNew ? undefined : 'min-h-40'}
    />
  )
  // демо без регистрации: скриншоты (файлы в Storage) — только в своём аккаунте
  const shots = guest ? (
    <GuestLine text={t.demo.noScreenshots} />
  ) : (
    <ScreenshotsField
      compact={!isNew}
      saved={savedShots}
      pending={addShots}
      onAdd={(blobs) => setAddShots((a) => [...a, ...blobs])}
      onRemoveSaved={(s) => setRemoveShots((r) => [...r, s])}
      onRemovePending={(i) => setAddShots((a) => a.filter((_, j) => j !== i))}
    />
  )

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {confirmDialog}
      {receipt && existing && <ReceiptDialog trade={existing} onClose={() => setReceipt(false)} />}
      {/* на телефоне «Сохранить» — здесь, справа от заголовка (нижней полосы и нижнего меню на этой странице нет — они закрывали поля) */}
      <div className="flex items-center justify-between gap-2 md:gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {/* зона нажатия ~40px, значок 20px — вид тот же */}
          <Link to="/trades" className="-m-2.5 shrink-0 rounded-lg p-2.5 text-muted transition-colors hover:text-text" aria-label={t.common.back}>
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M19 12H5M11 6l-6 6 6 6" />
            </svg>
          </Link>
          <h1 className="flex min-w-0 items-center gap-2 truncate text-xl font-semibold">
            {isNew ? (
              t.tradeForm.titleNew
            ) : existing!.title ? (
              `${t.tradeForm.titleEdit} ${existing!.title}`
            ) : (
              <>
                {/* на телефоне слова «Сделка» нет: рядом «Удалить» и «Сохранить», и плашка пары сжималась до «B B.» (аудит телефона 22.12.2026) */}
                <span className="hidden shrink-0 sm:inline">{t.tradeForm.titleEdit}</span>
                <CoinChip symbol={existing!.symbol} size="md" />
              </>
            )}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-1 md:gap-3">
          {/* чек — у закрытой сделки, по сохранённым данным. На телефоне — значком, на самом узком (до 390px) не помещается — нет */}
          {existing?.exit_at && (
            <Button type="button" variant="ghost" data-share-trade onClick={() => setReceipt(true)} aria-label={t.receipt.share} className="max-md:!px-2 max-[389px]:hidden">
              <svg viewBox="0 0 24 24" className="size-4.5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 15V4m0 0L8 8m4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
              </svg>
              <span className="max-md:hidden">{t.receipt.share}</span>
            </Button>
          )}
          {!isNew && (
            <Button type="button" variant="ghost" onClick={onDelete} className="text-loss hover:text-loss max-md:!px-2">
              {t.common.delete}
            </Button>
          )}
          {!isNew && !editing && (
            <Button type="button" data-trade-edit variant="secondary" onClick={startEdit} className="max-md:hidden">
              {t.common.edit}
            </Button>
          )}
          <SaveButton state={saveState} disabled={limitReached} aria-label={t.tradeForm.save} className="md:hidden">
            {t.common.save}
          </SaveButton>
        </div>
      </div>

      {existing && <RuleBadge trade={existing} full />}

      {limitReached && (
        <div className="flex flex-col gap-1">
          <Alert tone="error">{fmt(t.tradeForm.limitBanner, { used: usage!.trades_created, limit: usage!.trade_limit! })}</Alert>
          <UpgradeLine text={t.plans.upgrade.trades} />
        </div>
      )}

      {existing ? (
        <div className="grid gap-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start lg:gap-8 xl:grid-cols-[23rem_minmax(0,1fr)] xl:gap-10 2xl:grid-cols-[27rem_minmax(0,1fr)] 2xl:gap-12">
          <div className="mx-auto w-full max-w-[27rem]">
            <TradePaper form={form} derived={d} title={existing.title ?? null} mistakes={mistakes} />
            {/* на телефоне в шапке для «Изменить» нет места */}
            <Button type="button" variant="secondary" onClick={editing ? cancel : startEdit} className="mt-4 w-full md:hidden">
              {editing ? t.common.cancel : t.common.edit}
            </Button>
          </div>
          <div className="flex min-w-0 flex-col gap-7">
            {editing ? (
              fields
            ) : hasTradeChart(existing) ? (
              // по сохранённой сделке: свечи биржи, MAE / MFE
              <Suspense fallback={<Skeleton className="h-[320px] 2xl:h-[370px]" />}>
                <TradeChart trade={existing} />
              </Suspense>
            ) : null}
            <section aria-label={t.tradeForm.sections.review} className="grid gap-6 not-first:border-t not-first:border-border not-first:pt-6 xl:grid-cols-2 xl:gap-8 2xl:grid-cols-3">
              <div className="flex min-w-0 flex-col gap-4">{tagFields}</div>
              {note}
              <div className="min-w-0 xl:col-span-2 2xl:col-span-1">{shots}</div>
            </section>
          </div>
        </div>
      ) : (
        <>
          {fields}
          <Section title={t.tradeForm.sections.review}>
            <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
              <div className="flex min-w-0 flex-col gap-4">
                {tagFields}
                {note}
              </div>
              <div className="min-w-0">{shots}</div>
            </div>
          </Section>
        </>
      )}

      <FormError message={submitError} />

      {/* компьютер и планшет: панель действий прилипает к низу экрана; у записанной сделки — только когда есть что сохранять.
          На телефоне её нет — «Сохранить» в заголовке */}
      {(isNew || editing || dirty || saveState !== 'idle') && (
        <div data-trade-actions className="sticky bottom-4 z-10 hidden items-center justify-end gap-3 rounded-lg border border-border bg-surface/95 px-4 py-3 backdrop-blur md:flex">
          <Button type="button" variant="secondary" onClick={cancel}>
            {t.common.cancel}
          </Button>
          <SaveButton state={saveState} disabled={limitReached} className="sm:px-6">
            {t.tradeForm.save}
          </SaveButton>
        </div>
      )}
    </form>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="font-medium">{title}</h2>
      {children}
    </Card>
  )
}

function Stat({ label, value, className = '', hint }: { label: string; value: string; className?: string; hint?: string }) {
  return (
    <div>
      <div className="text-sm text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${className}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  )
}
