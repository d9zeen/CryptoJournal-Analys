import { SideBadge } from '@/components/SideBadge'
import { LoadError } from '@/components/LoadError'
import { UpgradeLine } from '@/components/UpgradeLine'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { fmt, plural, useT } from '@/i18n'
import { useAuth } from '@/features/auth/AuthProvider'
import { useUsage } from '@/features/settings/api'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { SelectField } from '@/components/ui/Field'
import { exchangeName } from '@/lib/exchanges'
import { dbErrorMessage } from '@/lib/errors'
import { isOutdated } from '@/lib/freshness'
import { intlLocale } from '@/lib/locale'
import { dtf, formatDateTime, formatNumber, formatPnl, formatUsd, pnlClass } from '@/lib/format'
import { IMPORT_PARSERS, parserFor } from '@/lib/import/registry'
import { planImport, prepareImport, type RowStatus } from '@/lib/import/plan'
import type { ColumnMapping } from '@/lib/import/mapping'
import type { MarketChoice, RowWarning } from '@/lib/import/types'
import { parseCsv, type CsvTable } from '@/lib/import/csv'
import { prefersReducedMotion } from '@/lib/motion'
import { OWN } from '@/lib/import/own'
import { detectExchange, exchangeFromColumns } from '@/lib/import/detect'
import { stableHash } from '@/lib/import/values'
import { fetchKnownIds, useDeleteImport, useImports, useRunImport, type RunImportResult } from './api'
import { ConnectionsCard } from '@/features/connections/ConnectionsCard'
import { finishActivity, progressActivity, startActivity } from '@/lib/activity'
import type { ImportedTrade } from '@/lib/import/types'
import { useProfile } from '@/features/settings/api'
import { browserTimeZone } from '@/lib/tz'
import { ScanStrip } from './ScanStrip'
import { CalendarLanding } from './CalendarLanding'
import { Shimmer } from '@/components/fx/Shimmer'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { useConfirm } from '@/components/ui/useConfirm'

const MAX_BYTES = 5 * 1024 * 1024
const PREVIEW_ROWS = 100
const NO_IDS: ReadonlySet<string> = new Set()
/** Часовые пояса для выбора, в минутах от UTC */
const OFFSETS = [...Array.from({ length: 27 }, (_, i) => (i - 12) * 60), 210, 270, 330, 345, 390, 570].sort((a, b) => a - b)

const offsetLabel = (m: number) => {
  const sign = m < 0 ? '−' : '+'
  const abs = Math.abs(m)
  return `UTC${sign}${Math.floor(abs / 60)}${abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : ''}`
}

type LoadedFile = { name: string; table: CsvTable }

export function ImportPage() {
  const t = useT()
  const { user } = useAuth()
  /** '' — биржа определяется автоматически по файлу */
  const [exchangeChoice, setExchangeChoice] = useState('')
  const [file, setFile] = useState<LoadedFile | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [mappingOverride, setMappingOverride] = useState<ColumnMapping<string> | null>(null)
  const [offsetOverride, setOffsetOverride] = useState<number | null>(null)
  /** даты вида 03/11/2026: день или месяц первым — если по файлу точно не понять, выбирает человек */
  const [dayFirst, setDayFirst] = useState<boolean | null>(null)
  const [market, setMarket] = useState<MarketChoice>('auto')
  const [showMapping, setShowMapping] = useState(false)
  const [result, setResult] = useState<RunImportResult | null>(null)
  const [dragging, setDragging] = useState(false)
  // запись в базу идёт пачками — после каждой обновляем полосу прогресса
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // биржа, выбранная в панели («Файлом» → «Выбрать файл»): для файлов без однозначных колонок
  const presetExchange = useRef<string | null>(null)
  // загруженные сделки — для итога «В календарь» (анимация E)
  const [landedTrades, setLandedTrades] = useState<ImportedTrade[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const { data: profile } = useProfile()
  const timeZone = profile?.timezone || browserTimeZone()
  // со стартового экрана «Подключить биржу» ведёт сюда с #connections — сразу показываем подключения
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#connections') document.getElementById('connections')?.scrollIntoView({ block: 'start' })
  }, [hash])

  const table = file?.table
  const detected = useMemo(() => (table && file ? detectExchange(table.headers, file.name) : 'other'), [table, file])
  const exchange = exchangeChoice || detected
  const parser = parserFor(exchange)!
  const { data: usage } = useUsage()
  const run = useRunImport()

  const prepared = useMemo(
    () => (table ? prepareImport(table, parser, { mapping: mappingOverride ?? undefined, utcOffsetMinutes: offsetOverride ?? undefined, dayFirst: dayFirst ?? undefined, market }) : null),
    [table, parser, mappingOverride, offsetOverride, dayFirst, market],
  )

  const ids = useMemo(() => prepared?.rows.flatMap((r) => (r.trade ? [r.trade.external_id] : [])) ?? [], [prepared])
  const existing = useQuery({
    queryKey: ['importCheck', user?.id, exchange, stableHash(ids.join(','))],
    enabled: ids.length > 0,
    // уже есть с тем же номером + та же сделка с другим номером (раньше пришла по API или другим файлом)
    queryFn: () => fetchKnownIds((prepared?.rows ?? []).flatMap((r) => (r.trade ? [r.trade] : []))),
  })

  // по файлу точно не понять, где день, а где месяц, — показываем выбор с примером из файла
  const slash = prepared?.slashDates && !prepared.slashDates.sure ? prepared.slashDates : null
  const slashDay = (first: boolean) => {
    const [a, b, y] = (slash?.sample ?? '').split('/').map(Number)
    const date = new Date(Date.UTC(y, (first ? b : a) - 1, first ? a : b))
    return `${slash?.sample} — ${dtf(intlLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date)}`
  }

  const remaining = usage && usage.trade_limit !== null ? Math.max(0, usage.trade_limit - usage.trades_created) : null
  // если в файле нет ни одной годной строки — проверять дубли не нужно
  const existingIds = ids.length === 0 ? NO_IDS : existing.data
  const plan = useMemo(
    () => (prepared && existingIds ? planImport(prepared.rows, existingIds, remaining) : null),
    [prepared, existingIds, remaining],
  )

  // все строки с одной и той же ошибкой — объясняем один раз сверху, а не 6000 раз в таблице
  const sameError = useMemo(() => {
    const rows = prepared?.rows ?? []
    if (!rows.length || rows.some((r) => r.trade)) return null
    const first = rows[0].error
    return first && rows.every((r) => r.error === first) ? { error: first, detail: rows[0].detail } : null
  }, [prepared])

  const warnings = useMemo(() => {
    const count = new Map<RowWarning, number>()
    for (const r of prepared?.rows ?? []) for (const w of r.warnings) count.set(w, (count.get(w) ?? 0) + 1)
    return count
  }, [prepared])

  async function loadFile(f: File | undefined) {
    if (!f) return
    setResult(null)
    setFileError(null)
    setMappingOverride(null)
    setOffsetOverride(null)
    setDayFirst(null)
    const preset = presetExchange.current
    presetExchange.current = null
    if (f.size > MAX_BYTES) {
      setFile(null)
      setFileError(t.import.tooBig)
      return
    }
    try {
      // Excel читаем отдельным модулем — он грузится, только когда нужен
      const { readTableFile } = await import('@/lib/import/xlsx')
      const source = await readTableFile(f)
      const table = typeof source === 'string' ? parseCsv(source) : source
      const byColumns = exchangeFromColumns(table.headers)
      // своя выгрузка — не биржа из списка: оставляем «определить само»
      setExchangeChoice(preset && byColumns !== OWN ? byColumns ?? preset : '')
      setFile({ name: f.name, table })
      setShowMapping(false)
    } catch {
      setFile(null)
      // файл ни при чём: сайт обновили, а модуль чтения таблиц у старой вкладки уже не загрузить
      setFileError((await isOutdated()) ? t.errors.outdated : t.import.readError)
    }
  }

  // файл выбран (или не прочитался) — показываем, что вышло: предпросмотр ниже сетки бирж, а бросить файл можно и вверху страницы (аудит 23.12.2026)
  const fileLineRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (file || fileError) fileLineRef.current?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [file, fileError])

  // файл можно бросить в любое место окна (и на шапку): слушаем всё окно. Рамка гаснет, когда файл унесли из окна
  const loadRef = useRef(loadFile)
  loadRef.current = loadFile
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragging(true)
    }
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragging(false)
      void loadRef.current(e.dataTransfer?.files[0])
    }
    const end = () => setDragging(false)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('dragend', end)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      window.removeEventListener('dragend', end)
    }
  }, [])

  async function submit() {
    if (!plan || !file || !prepared) return
    setProgress({ done: 0, total: plan.toInsert.length })
    // окошко в углу: запись идёт дальше, даже если уйти на другую страницу
    const activityId = `file:${Date.now()}`
    startActivity({ id: activityId, kind: 'file', label: file.name, done: 0, total: plan.toInsert.length })
    let res: RunImportResult
    try {
      res = await run.mutateAsync({
        exchange,
        filename: file.name,
        rowsTotal: prepared.rows.length,
        trades: plan.toInsert,
        onProgress: (done, total) => {
          setProgress({ done, total })
          progressActivity(activityId, done, total)
        },
      })
    } catch (e) {
      finishActivity(activityId, { error: true })
      throw e
    } finally {
      setProgress(null)
    }
    finishActivity(activityId, { inserted: res.inserted, duplicates: res.duplicates + plan.counts.duplicate, error: res.error !== null })
    setLandedTrades(plan.toInsert)
    setResult(res)
    setFile(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  const requiredFields = new Set<string>(parser.required(prepared?.mode ?? null))
  const fieldLabel = (f: string) => (t.import.fields as Record<string, string>)[f] ?? f
  const mappingOpen = showMapping || (prepared?.missing.length ?? 0) > 0

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold">{t.import.title}</h1>
        {usage && usage.trade_limit !== null && (
          <p className={`text-sm ${remaining === 0 ? 'text-loss' : 'text-muted'}`}>{fmt(t.tradeForm.usage, { used: usage.trades_created, limit: usage.trade_limit, plan: t.plans.names[usage.plan] })}</p>
        )}
      </div>

      {remaining === 0 && <UpgradeLine text={t.plans.upgrade.trades} />}
      {result && <ResultAlert result={result} trades={landedTrades} timeZone={timeZone} />}
      {run.error && <Alert tone="error">{dbErrorMessage(run.error, t)}</Alert>}

      {/* Сверху — подключённые биржи и сетка всех бирж; ниже — одна строка для файла (вариант 1, 16.11.2026) */}
      <div id="connections" className="scroll-mt-20">
        <ConnectionsCard
          onPickFile={(ex) => {
            presetExchange.current = ex && parserFor(ex) ? ex : null
            inputRef.current?.click()
          }}
        />
      </div>

      {/* Файл: одна строка. Сам файл можно бросить в любое место страницы — рамка на весь экран */}
      <div ref={fileLineRef} data-file-line className="scroll-mt-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-dashed border-border px-4 py-3">
        <label className="group flex min-w-0 cursor-pointer items-center gap-3 text-sm">
          <svg viewBox="0 0 24 24" className="size-6 shrink-0 text-muted transition-colors group-hover:text-primary" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 13v8M8 17l4-4 4 4" />
            <path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.24" />
          </svg>
          {file ? (
            <span className="min-w-0">
              <span className="font-semibold break-all">{file.name}</span>
              <span className="text-muted"> · {fmt(t.import.rowsInFile, { n: table?.rows.length ?? 0 })} · </span>
              <span className="font-medium text-primary group-hover:underline">{t.import.another}</span>
            </span>
          ) : (
            <span className="min-w-0">
              {/* на телефоне файл не перетаскивают — только «Выбери файл» */}
              <span className="hidden sm:inline">
                {t.import.fileLine} <span className="font-semibold text-primary underline-offset-2 group-hover:underline">{t.import.pick}</span>
              </span>
              <span className="font-semibold text-primary sm:hidden">{t.import.fileLineTouch}</span>
              <span className="text-muted"> · {t.import.formats}</span>
            </span>
          )}
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.xlsx,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(e) => void loadFile(e.target.files?.[0])}
          />
        </label>
        <HistoryButton onClick={() => setHistoryOpen(true)} />
      </div>
      {historyOpen && <HistoryPanel onClose={() => setHistoryOpen(false)} />}

      {/* файл тащат над страницей — рамка на весь экран (pointer-events: none — бросить можно куда угодно) */}
      {dragging && (
        <div data-drop-overlay aria-hidden className="drop-overlay pointer-events-none fixed inset-3 z-40 grid place-items-center rounded-2xl border-2 border-dashed border-primary bg-bg/80 backdrop-blur-sm">
          <p className="text-lg font-semibold">{t.import.dropHere}</p>
        </div>
      )}

      {fileError && <Alert tone="error">{fileError}</Alert>}

      {file && (
        <div className={`grid grid-cols-2 gap-3 ${slash ? 'sm:max-w-4xl sm:grid-cols-3' : 'sm:max-w-xl'}`}>
          <SelectField
            label={t.import.exchange}
            value={exchangeChoice}
            onChange={(e) => {
              setExchangeChoice(e.target.value)
              setMappingOverride(null)
            }}
          >
            <option value="">{fmt(t.import.exchangeAuto, { name: exchangeName(detected, t.exchange.other) })}</option>
            {IMPORT_PARSERS.map((p) => (
              <option key={p.exchange} value={p.exchange}>
                {exchangeName(p.exchange, t.exchange.other)}
              </option>
            ))}
          </SelectField>
          <SelectField label={t.import.market} value={market} onChange={(e) => setMarket(e.target.value as MarketChoice)}>
            <option value="auto">{t.import.marketAuto}</option>
            <option value="linear">{t.market.linear}</option>
            <option value="inverse">{t.market.inverse}</option>
            <option value="spot">{t.market.spot}</option>
          </SelectField>
          {slash && (
            <SelectField
              data-date-order
              wrapClassName="col-span-2 sm:col-span-1"
              label={t.import.dateOrder}
              hint={t.import.dateOrderHint}
              value={String(dayFirst ?? slash.dayFirst)}
              onChange={(e) => setDayFirst(e.target.value === 'true')}
            >
              <option value="true">{slashDay(true)}</option>
              <option value="false">{slashDay(false)}</option>
            </SelectField>
          )}
        </div>
      )}

      {prepared && prepared.table.rows.length === 0 && <Alert tone="error">{t.import.emptyFile}</Alert>}

      {prepared && prepared.table.rows.length > 0 && prepared.missing.length > 0 && (
        <Alert tone="error">{prepared.mode === null ? t.import.formatUnknown : fmt(t.import.missing, { fields: prepared.missing.map(fieldLabel).join(', ') })}</Alert>
      )}

      {/* B «Сканер»: сайт сам понял колонки файла (key — заново для каждого файла и биржи) */}
      {file && prepared && prepared.table.rows.length > 0 && prepared.missing.length === 0 && (
        <ScanStrip
          key={`${file.name}:${exchange}`}
          table={prepared.table}
          mapping={prepared.mapping}
          fieldLabel={fieldLabel}
          title={fmt(t.import.scan.title, { name: exchangeName(exchange, t.exchange.other) })}
        />
      )}

      {prepared && prepared.missing.length === 0 && prepared.table.rows.length > 0 && (
        <>
          {existing.isLoading && (
            <p className="text-sm text-muted">
              <Shimmer>{t.import.checking}</Shimmer>
            </p>
          )}
          {existing.error && <Alert tone="error">{dbErrorMessage(existing.error, t)}</Alert>}

          {sameError && (
            <Alert tone="error">
              <p>
                {fmt(t.import.allFailed, { n: prepared.rows.length })}: {t.import.rowError[sameError.error]}
                {sameError.detail ? ` «${sameError.detail}»` : ''}.
              </p>
              <p className="mt-1">{t.import.allFailedHint}</p>
            </Alert>
          )}

          {plan && (
            // №2 «Луч по рамке» — пока сделки записываются в базу
            <Card className={`relative flex flex-col gap-3 !p-4 ${run.isPending ? 'beam-run' : ''}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2 text-sm">
                  <Badge status="new">{fmt(t.import.summary.new, { n: plan.counts.new })}</Badge>
                  {plan.counts.duplicate > 0 && <Badge status="duplicate">{fmt(t.import.summary.duplicate, { n: plan.counts.duplicate })}</Badge>}
                  {plan.counts.error > 0 && <Badge status="error">{fmt(t.import.summary.error, { n: plan.counts.error })}</Badge>}
                  {plan.counts.overLimit > 0 && <Badge status="overLimit">{fmt(t.import.summary.overLimit, { n: plan.counts.overLimit })}</Badge>}
                </div>
                {plan.toInsert.length === 0 && plan.counts.duplicate > 0 ? (
                  <p className="text-sm text-muted">{t.import.nothing}</p>
                ) : (
                  <Button onClick={() => void submit()} loading={run.isPending} disabled={plan.toInsert.length === 0}>
                    {run.isPending ? t.import.submitting : fmt(t.import.submit, { n: plan.toInsert.length })}
                  </Button>
                )}
              </div>

              {run.isPending && progress && <ImportProgress {...progress} />}

              <p className="text-xs text-muted">{exchange === OWN ? t.import.formatOwn : prepared.mode === 'fills' ? fmt(t.import.formatFills, { rows: prepared.table.rows.length }) : t.import.formatPositions}</p>
              {prepared.sideFallback && <p className="text-xs text-warning">{t.import.sideFallback[prepared.sideFallback]}</p>}
              {plan.counts.overLimit > 0 && remaining !== null && <p className="text-sm text-warning">{fmt(t.import.overLimitNote, { n: remaining })}</p>}
              {warnings.has('noEntryTime') && <p className="text-xs text-muted">{t.import.warnings.noEntryTime}</p>}
              {warnings.has('feeDerived') && <p className="text-xs text-muted">{fmt(t.import.warnings.feeDerived, { n: warnings.get('feeDerived')! })}</p>}
              {warnings.has('pnlFromFile') && <p className="text-xs text-muted">{fmt(t.import.warnings.pnlFromFile, { n: warnings.get('pnlFromFile')! })}</p>}
              {warnings.has('feeNotUsd') && <p className="text-xs text-warning">{fmt(t.import.warnings.feeNotUsd, { n: warnings.get('feeNotUsd')! })}</p>}
              {warnings.has('sideGuessed') && <p className="text-xs text-warning">{fmt(t.import.warnings.sideGuessed, { n: warnings.get('sideGuessed')! })}</p>}

              <div className="relative -mx-4 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr>
                      <th className="hidden px-4 py-2 font-normal sm:table-cell">{t.import.col.line}</th>
                      <th className="px-4 py-2 font-normal">{t.import.col.status}</th>
                      <th className="px-2 py-2 font-normal">{t.import.col.trade}</th>
                      <th className="hidden px-2 py-2 font-normal md:table-cell">{t.import.col.exitAt}</th>
                      <th className="hidden px-2 py-2 text-right font-normal sm:table-cell">{t.import.col.size}</th>
                      <th className="px-4 py-2 text-right font-normal">{t.import.col.pnl}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prepared.rows.slice(0, PREVIEW_ROWS).map((r, idx) => {
                      const status = plan.status.get(idx)!
                      return (
                        <tr key={idx} className="border-t border-border">
                          <td className="hidden whitespace-nowrap px-4 py-2 text-muted sm:table-cell">{r.lineTo && r.lineTo !== r.line ? `${r.line}–${r.lineTo}` : r.line}</td>
                          <td className="px-4 py-2">
                            <Badge status={status}>{t.import.status[status]}</Badge>
                          </td>
                          <td className="px-2 py-2">
                            {r.trade ? (
                              <>
                                <CoinChip symbol={r.trade.symbol} title={r.trade.title} className="font-medium" /> <SideBadge side={r.trade.side} />
                                <div className="text-xs text-muted md:hidden">{formatDateTime(r.trade.exit_at)}</div>
                              </>
                            ) : (
                              <span className="text-loss">
                                {r.lineTo && r.lineTo !== r.line ? fmt(t.import.lines, { from: r.line, to: r.lineTo }) : `${t.import.col.line} ${r.line}`}: {t.import.rowError[r.error!]}
                                {r.detail ? `: «${r.detail}»` : ''}
                              </span>
                            )}
                          </td>
                          <td className="hidden whitespace-nowrap px-2 py-2 text-muted md:table-cell">{r.trade ? formatDateTime(r.trade.exit_at) : ''}</td>
                          <td className="hidden whitespace-nowrap px-2 py-2 text-right sm:table-cell">{r.trade ? formatUsd(r.trade.size_usd) : ''}</td>
                          <td className={`whitespace-nowrap px-4 py-2 text-right font-medium ${pnlClass(r.trade?.pnl)}`}>{r.trade ? formatPnl(r.trade.pnl) : ''}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {prepared.rows.length > PREVIEW_ROWS && <p className="text-xs text-muted">{fmt(t.import.previewMore, { shown: PREVIEW_ROWS, n: prepared.rows.length })}</p>}
            </Card>
          )}
        </>
      )}

      {/* Ручная настройка колонок — нужна, только если файл не распознался */}
      {prepared && prepared.table.rows.length > 0 && (
        <div className="rounded-xl border border-border bg-surface p-4">
          <button type="button" className="text-sm text-muted hover:text-text" onClick={() => setShowMapping((v) => !v)} aria-expanded={mappingOpen}>
            {mappingOpen ? '▾ ' : '▸ '}
            {t.import.mapping}
          </button>
          {mappingOpen && (
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-xs text-muted">{t.import.mappingHint}</p>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-5">
                {Object.keys(parser.fields).map((f) => (
                  <SelectField
                    key={f}
                    label={`${fieldLabel(f)}${requiredFields.has(f) ? ' *' : ''}`}
                    value={prepared.mapping[f]}
                    onChange={(e) => setMappingOverride({ ...prepared.mapping, [f]: Number(e.target.value) })}
                  >
                    <option value={-1}>{t.import.notInFile}</option>
                    {prepared.table.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `#${i + 1}`}
                      </option>
                    ))}
                  </SelectField>
                ))}
                <SelectField
                  label={t.import.timezone}
                  hint={prepared.offsetDetected && offsetOverride === null ? t.import.timezoneDetected : t.import.timezoneGuess}
                  value={prepared.utcOffsetMinutes}
                  onChange={(e) => setOffsetOverride(Number(e.target.value))}
                >
                  {OFFSETS.map((m) => (
                    <option key={m} value={m}>
                      {offsetLabel(m)}
                    </option>
                  ))}
                </SelectField>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const badgeStyles: Record<RowStatus, string> = {
  new: 'bg-profit/15 text-profit',
  duplicate: 'bg-surface-2 text-muted',
  error: 'bg-loss/15 text-loss',
  overLimit: 'bg-warning/10 text-warning',
}

/** Полоса прогресса записи в базу: «312 из 1 040 сделок»; анимируется только scaleX */
function ImportProgress({ done, total }: { done: number; total: number }) {
  const t = useT()
  const text = fmt(plural(total, t.import.progress), { done: formatNumber(done, 0), total: formatNumber(total, 0) })
  return (
    <div data-progress role="progressbar" aria-label={t.import.progressTitle} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={text}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>{t.import.progressTitle}</span>
        <span className="num text-muted">{text}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full origin-left rounded-full bg-primary transition-transform duration-500" style={{ transform: `scaleX(${total ? done / total : 0})` }} />
      </div>
    </div>
  )
}

function Badge({ status, children }: { status: RowStatus; children: string }) {
  return <span className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium ${badgeStyles[status]}`}>{children}</span>
}

function ResultAlert({ result, trades, timeZone }: { result: RunImportResult; trades: ImportedTrade[]; timeZone: string }) {
  const t = useT()
  if (result.error !== null)
    return (
      <Alert tone="error">
        <p>{fmt(t.import.stopped, { n: result.inserted })}</p>
        <p className="mt-1">{dbErrorMessage(result.error, t)}</p>
        {result.inserted > 0 && (
          <Link to="/trades" className="mt-1 inline-block underline">
            {t.import.toTrades}
          </Link>
        )}
      </Alert>
    )
  // E «В календарь»: сделки разлетаются по дням месяца
  return <CalendarLanding trades={trades} inserted={result.inserted} duplicates={result.duplicates} timeZone={timeZone} />
}

/** «История загрузок (3) ▾» — справа в строке файла; открывает панель с историей */
function HistoryButton({ onClick }: { onClick: () => void }) {
  const t = useT()
  const { data: imports = [] } = useImports()
  return (
    <button type="button" onClick={onClick} className="inline-flex shrink-0 items-center gap-2 rounded-lg px-2 py-1 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-text">
      {t.import.history}
      <span className="num rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-semibold text-text">{imports.length}</span>
    </button>
  )
}

/** Панель «История загрузок» (<dialog> как панель биржи: справа / лист снизу); «Отменить» удаляет сделки этой загрузки */
function HistoryPanel({ onClose }: { onClose: () => void }) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="history-title"
      // «Отменить импорт?» — окно внутри этого; его закрытие всплывает сюда — закрываемся только от своего
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => e.target === ref.current && onClose()}
      className="day-sheet mx-0 mt-auto mb-0 max-h-[88dvh] w-full max-w-none rounded-t-2xl border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-bg/60 md:my-0 md:mr-0 md:ml-auto md:h-dvh md:max-h-none md:w-[460px] md:rounded-none md:rounded-l-2xl"
    >
      <div className="flex h-full flex-col gap-3 overflow-y-auto p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 id="history-title" className="text-lg font-semibold">
            {t.import.history}
          </h2>
          <button type="button" onClick={() => ref.current?.close()} aria-label={t.connections.bridge.close} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-text">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <ImportHistory />
      </div>
    </dialog>
  )
}

function ImportHistory() {
  const t = useT()
  const [confirmDialog, ask] = useConfirm()
  const importsQuery = useImports()
  const { data: imports = [] } = importsQuery
  const del = useDeleteImport()

  return (
    <div data-history>
      {confirmDialog}
      {del.error && (
        <div className="mt-2">
          <Alert tone="error">{dbErrorMessage(del.error, t)}</Alert>
        </div>
      )}
      {importsQuery.isError && !importsQuery.data ? (
        <LoadError queries={[importsQuery]} inline />
      ) : imports.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{t.import.historyEmpty}</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {imports.map((imp) => (
            <li key={imp.id} className="flex items-center justify-between gap-3 border-t border-border py-2 first:border-t-0">
              <div className="min-w-0">
                <div className="truncate text-sm">
                  {exchangeName(imp.exchange, t.exchange.other)}
                  {imp.filename && <span className="text-muted"> · {imp.filename}</span>}
                </div>
                <div className="text-xs text-muted">
                  {fmt(t.import.historyRow, { date: formatDateTime(imp.created_at), imported: imp.rows_imported, total: imp.rows_total })}
                </div>
              </div>
              <Button
                variant="ghost"
                className="shrink-0 py-1.5"
                loading={del.isPending && del.variables === imp.id}
                onClick={async () => {
                  // загрузка с биржи («API · …») после удаления сама не вернётся (0042), файл можно выбрать ещё раз
                  const text = imp.filename?.startsWith('API · ') ? t.import.undoSynced : undefined
                  if (await ask({ title: fmt(t.import.undoConfirm, { n: imp.rows_imported }), text, confirm: t.import.undo })) del.mutate(imp.id)
                }}
              >
                {t.import.undo}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
