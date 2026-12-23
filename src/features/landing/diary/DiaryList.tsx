/**
 * «Список сделок» в живом примере на главной: та же раскладка, что у features/trades/TradesPage (период, быстрые фильтры,
 * «Фильтры», итог, сортировка по заголовкам; на телефоне — карточки), но сделки — из памяти, а не из базы.
 * Строка / карточка открывает сделку в форме примера (onOpen). Фильтры живут в DiaryTabs: «Разбор» умеет открыть список уже отфильтрованным.
 */
import { SearchField } from '@/components/SearchField'
import { useMemo, useState } from 'react'
import { fmt, useT } from '@/i18n'
import { SideBadge } from '@/components/SideBadge'
import { PeriodFilter } from '@/components/PeriodFilter'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { SelectField } from '@/components/ui/Field'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { applyFilters, durationMs, EMPTY_FILTERS, hasActiveFilters, hiddenFiltersCount, sortTrades, type Sort, type SortKey, type TradeFilters } from '@/features/trades/filters'
import { rangeFor, type CustomRange, type PeriodPreset } from '@/lib/period'
import { formatDateTime, formatDuration, formatPnl, formatPrice, formatR, formatUsd, pnlClass } from '@/lib/format'
import { inRange, tradeDate } from '@/lib/tradeDate'
import { useMediaQuery } from '@/lib/useMediaQuery'
import type { TradeWithTags } from '@/types/db'
import type { DiaryNames } from './names'

type Props = {
  trades: TradeWithTags[]
  names: DiaryNames
  filters: TradeFilters
  onFilters: (f: TradeFilters) => void
  /** подпись фильтра, пришедшего из «Разбора» (сетап, пара, ошибка…) */
  fromAnalysis: string | null
  onOpen: (id: string) => void
  onNew: () => void
}

export function DiaryList({ trades, names, filters, onFilters, fromAnalysis, onOpen, onNew }: Props) {
  const t = useT()
  const f = t.trades.filters
  const demo = t.landing.inside.demo
  const [preset, setPreset] = useState<PeriodPreset>('all')
  const [custom, setCustom] = useState<CustomRange>({ from: '', to: '' })
  const [sort, setSort] = useState<Sort>({ key: 'date', dir: 'desc' })
  const [showFilters, setShowFilters] = useState(false)
  const desktop = useMediaQuery('(min-width: 768px)')
  const set = <K extends keyof TradeFilters>(k: K, v: TradeFilters[K]) => onFilters({ ...filters, [k]: v })
  const toggle = <K extends 'side' | 'result'>(k: K, v: TradeFilters[K]) => set(k, filters[k] === v ? ('' as TradeFilters[K]) : v)
  const sortBy = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'symbol' ? 'asc' : 'desc' }))

  // период — по дате закрытия, как в дневнике, в поясе UTC (демо-сделки разложены по дням UTC)
  const range = useMemo(() => rangeFor(preset, custom, new Date(), 'UTC'), [preset, custom])
  const inPeriod = useMemo(() => trades.filter((tr) => inRange(tr, range)), [trades, range])
  const filtered = useMemo(() => applyFilters(inPeriod, filters), [inPeriod, filters])
  const sorted = useMemo(() => sortTrades(filtered, sort), [filtered, sort])
  const total = filtered.reduce((s, tr) => s + Number(tr.pnl ?? 0), 0)

  const sortTh = (key: SortKey, label: string, right = false) => {
    const active = sort.key === key
    return (
      <th aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`px-3 py-3 font-normal lg:px-4 ${right ? 'text-right' : ''}`}>
        <button
          type="button"
          onClick={() => sortBy(key)}
          aria-label={fmt(t.trades.sort.by, { col: label })}
          className={`group -my-1 inline-flex items-center gap-1 whitespace-nowrap py-1 transition-colors hover:text-text ${active ? 'font-medium text-text' : ''}`}
        >
          {label}
          <span aria-hidden className={`text-xs leading-none ${active ? '' : 'opacity-0 group-hover:opacity-40'}`}>
            {active && sort.dir === 'asc' ? '▲' : '▼'}
          </span>
        </button>
      </th>
    )
  }

  return (
    <div className="flex flex-col gap-4" data-diary-screen="list">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xl font-semibold">{t.trades.title}</h3>
        <Button onClick={onNew}>+ {t.trades.add}</Button>
      </div>

      <PeriodFilter preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />

      <div role="toolbar" aria-label={f.quick} className="flex flex-wrap items-center gap-2">
        <SearchField
          value={filters.symbol}
          onChange={(v) => set('symbol', v)}
          placeholder={f.search}
          aria-label={f.search}
          className="h-9 w-full rounded-lg border border-border bg-surface-2 px-3 text-sm text-text field-focus placeholder:text-muted/70 sm:w-44"
        />
        <Pills options={[{ value: 'long', label: t.side.long }, { value: 'short', label: t.side.short }]} value={filters.side} onToggle={(v) => toggle('side', v as TradeFilters['side'])} />
        <Pills options={[{ value: 'win', label: f.win }, { value: 'loss', label: f.loss }]} value={filters.result} onToggle={(v) => toggle('result', v as TradeFilters['result'])} />
        <select
          aria-label={f.setup}
          value={filters.setupId}
          onChange={(e) => set('setupId', e.target.value)}
          className={`h-9 rounded-lg border bg-surface-2 px-2 text-sm field-focus ${filters.setupId ? 'border-primary text-text' : 'border-border text-muted'}`}
        >
          <option value="">{f.anySetup}</option>
          {names.setups.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <Button variant="secondary" className="!h-9 !py-0" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
          {f.show}
          {hiddenFiltersCount(filters) > 0 && <span className="num rounded-full bg-primary px-1.5 text-xs leading-5 text-on-primary">{hiddenFiltersCount(filters)}</span>}
        </Button>
        {hasActiveFilters(filters) && (
          <Button variant="ghost" className="!h-9 !py-0" onClick={() => onFilters(EMPTY_FILTERS)}>
            {f.reset}
          </Button>
        )}
      </div>

      {showFilters && (
        <Card className="grid grid-cols-2 gap-3 !p-4">
          <SelectField label={f.mistake} value={filters.tagId} onChange={(e) => set('tagId', e.target.value)}>
            <option value="">{t.common.all}</option>
            {names.mistakes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
          <SelectField label={f.emotion} value={filters.emotionId} onChange={(e) => set('emotionId', e.target.value)}>
            <option value="">{t.common.all}</option>
            {names.emotions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
        </Card>
      )}

      {fromAnalysis && (
        <p data-diary-filtered className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className="rounded-full bg-primary/10 px-3 py-1 text-primary-ink">{fmt(demo.filtered, { name: fromAnalysis })}</span>
          <button type="button" onClick={() => onFilters(EMPTY_FILTERS)} className="text-muted underline-offset-4 hover:text-text hover:underline">
            {demo.showAll}
          </button>
        </p>
      )}

      {filtered.length === 0 ? (
        <Card className="text-center">
          <p className="text-muted">{t.trades.emptyFiltered}</p>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted">
            <span data-diary-count>{fmt(t.trades.count, { n: filtered.length })}</span>
            <span>
              {t.trades.totalPnl}: <span className={`num font-semibold ${pnlClass(total)}`}>{formatPnl(total)}</span>
            </span>
          </div>
          {desktop ? (
            <div className="relative overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-muted">
                  <tr>
                    {sortTh('date', t.trades.col.date)}
                    {sortTh('symbol', t.trades.col.symbol)}
                    <th className="px-3 py-3 font-normal lg:px-4">{t.trades.col.side}</th>
                    {sortTh('size', t.trades.col.size)}
                    <th className="hidden px-4 py-3 font-normal xl:table-cell">{t.trades.col.prices}</th>
                    {sortTh('duration', t.trades.col.duration)}
                    <th className="hidden px-4 py-3 font-normal lg:table-cell">{t.trades.col.setup}</th>
                    {sortTh('pnl', t.trades.col.pnl, true)}
                    {sortTh('r', t.trades.col.r, true)}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((tr) => (
                    <tr key={tr.id} data-diary-row={tr.id} onClick={() => onOpen(tr.id)} className="cursor-pointer border-t border-border transition-colors hover:bg-surface-2/60">
                      <td className="num whitespace-nowrap px-3 py-3 text-xs text-muted lg:px-4">{formatDateTime(tradeDate(tr))}</td>
                      <td className="px-3 py-3 font-semibold lg:px-4">
                        {/* кнопка — чтобы сделку открывали и с клавиатуры (строка таблицы фокус не получает) */}
                        <button type="button" onClick={(e) => (e.stopPropagation(), onOpen(tr.id))} className="rounded hover:underline">
                          <CoinChip symbol={tr.symbol} className="font-sans" />
                        </button>
                      </td>
                      <td className="px-3 py-3 lg:px-4">
                        <SideBadge side={tr.side} />
                      </td>
                      <td className="num whitespace-nowrap px-3 py-3 lg:px-4">{formatUsd(tr.size_usd)}</td>
                      <td className="num hidden whitespace-nowrap px-4 py-3 text-muted xl:table-cell">
                        {formatPrice(tr.entry_price)} → {tr.exit_price !== null ? formatPrice(tr.exit_price) : '—'}
                      </td>
                      <td className="num whitespace-nowrap px-3 py-3 text-muted lg:px-4">{formatDuration(durationMs(tr))}</td>
                      <td className="hidden px-4 py-3 text-muted lg:table-cell">{names.setupName(tr.setup_id) ?? '—'}</td>
                      <td data-pnl className={`num whitespace-nowrap px-3 py-3 text-right font-semibold lg:px-4 ${pnlClass(tr.pnl)}`}>
                        {formatPnl(tr.pnl)}
                      </td>
                      <td className={`num whitespace-nowrap px-3 py-3 text-right lg:px-4 ${pnlClass(tr.r_multiple)}`}>{formatR(tr.r_multiple)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {sorted.map((tr) => (
                <li key={tr.id}>
                  <button
                    type="button"
                    data-diary-row={tr.id}
                    onClick={() => onOpen(tr.id)}
                    className="block w-full rounded-xl border border-border bg-surface p-4 text-left transition-colors active:bg-surface-2"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <CoinChip symbol={tr.symbol} />
                        <SideBadge side={tr.side} />
                      </span>
                      <span className={`num shrink-0 font-semibold ${pnlClass(tr.pnl)}`}>{formatPnl(tr.pnl)}</span>
                    </span>
                    <span className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted">
                      <span>{[formatDateTime(tradeDate(tr)), names.setupName(tr.setup_id), formatDuration(durationMs(tr))].filter(Boolean).join(' · ')}</span>
                      <span className={`num ${pnlClass(tr.r_multiple)}`}>{formatR(tr.r_multiple)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

/** Пилюли быстрого фильтра — как в списке сделок: нажатие включает, повторное — выключает */
function Pills({ options, value, onToggle }: { options: { value: string; label: string }[]; value: string; onToggle: (v: string) => void }) {
  return (
    <div className="inline-flex h-9 items-center rounded-lg border border-border bg-surface-2/60 p-0.5">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(o.value)}
            className={`h-full rounded-md px-3 text-sm transition-colors ${on ? 'bg-primary text-on-primary' : 'text-muted hover:text-text'}`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
