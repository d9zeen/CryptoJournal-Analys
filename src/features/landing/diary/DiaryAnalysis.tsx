/**
 * «Разбор» в живом примере на главной: та же таблица (features/dashboard/GroupTable) и те же расчёты (lib/calc/stats), что у features/analysis,
 * вкладки «Сетапы · Ошибки · Пары · Эмоции · Long / Short», период, строка-вывод. Нажатие на строку — список сделок примера с этим фильтром.
 * Ленты сделок со скриншотами здесь нет: у демо-сделок скриншотов нет.
 */
import { useMemo, useState } from 'react'
import { fmt, useT } from '@/i18n'
import { PeriodFilter } from '@/components/PeriodFilter'
import { SideBadge } from '@/components/SideBadge'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { GroupTable, type Row } from '@/features/dashboard/GroupTable'
import { EMPTY_FILTERS, type TradeFilters } from '@/features/trades/filters'
import { byEmotion, bySetup, bySide, bySymbol, closedTrades, groupTotal, topMistakes, type Group, type StatTrade } from '@/lib/calc/stats'
import { rangeFor, type CustomRange, type PeriodPreset } from '@/lib/period'
import { formatPnl } from '@/lib/format'
import { radioKeys } from '@/lib/radioKeys'
import type { TradeWithTags } from '@/types/db'
import type { DiaryNames } from './names'

const TABS = ['setups', 'mistakes', 'pairs', 'emotions', 'side'] as const
type Tab = (typeof TABS)[number]

type Props = {
  trades: TradeWithTags[]
  names: DiaryNames
  /** строка таблицы → список сделок с фильтром и подписью */
  onPick: (filters: TradeFilters, label: string) => void
}

export function DiaryAnalysis({ trades, names, onPick }: Props) {
  const t = useT()
  const c = t.dashboard.tables
  const [preset, setPreset] = useState<PeriodPreset>('all')
  const [custom, setCustom] = useState<CustomRange>({ from: '', to: '' })
  const [tab, setTab] = useState<Tab>('pairs')
  const range = useMemo(() => rangeFor(preset, custom, new Date(), 'UTC'), [preset, custom])

  const stats = useMemo(() => {
    const inPeriod = trades.filter((tr) => (!range.from || tr.entry_at >= range.from) && (!range.to || tr.entry_at < range.to))
    const closed = closedTrades(inPeriod.map((tr): StatTrade => ({ ...tr, tagIds: tr.trade_mistakes.map((m) => m.tag_id) })))
    return {
      closed,
      setups: bySetup(closed),
      emotions: byEmotion(closed),
      mistakes: topMistakes(closed),
      symbols: bySymbol(closed),
      side: bySide(closed).filter((g) => g.count > 0),
      total: groupTotal(closed),
      mistakesTotal: groupTotal(closed, true),
    }
  }, [trades, range])

  const toRows = (groups: Group<string | null>[], name: (id: string | null) => string | null, none: string): Row[] =>
    groups.map((g) => ({ id: g.key ?? '—', label: g.key === null ? none : (name(g.key) ?? c.deleted), group: g }))

  const best = stats.setups.find((g) => g.key !== null && g.pnl > 0)
  const worst = stats.mistakes.find((g) => g.lossSum < 0)
  const insight =
    stats.closed.length >= 10
      ? [
          best && fmt(t.analysis.insightBest, { name: names.setupName(best.key) ?? c.deleted, pnl: formatPnl(best.pnl) }),
          worst && fmt(t.analysis.insightWorst, { name: names.mistakeName(worst.key) ?? c.deleted, pnl: formatPnl(worst.lossSum) }),
        ].filter(Boolean)
      : []

  const table = ((): { rows: Row[]; total: Group<unknown>; mode?: 'mistakes'; hint?: string; filter: (id: string) => Partial<TradeFilters> } => {
    switch (tab) {
      case 'setups':
        return { rows: toRows(stats.setups, names.setupName, c.noSetup), total: stats.total, filter: (id) => ({ setupId: id }) }
      case 'emotions':
        return { rows: toRows(stats.emotions, names.emotionName, c.noEmotion), total: stats.total, filter: (id) => ({ emotionId: id }) }
      case 'mistakes':
        return {
          rows: stats.mistakes.map((g) => ({ id: g.key, label: names.mistakeName(g.key) ?? c.deleted, group: g })),
          total: stats.mistakesTotal,
          mode: 'mistakes',
          hint: c.mistakesHint,
          filter: (id) => ({ tagId: id }),
        }
      case 'pairs':
        return { rows: stats.symbols.map((g) => ({ id: g.key, label: g.key, node: <CoinChip symbol={g.key} />, group: g })), total: stats.total, filter: (id) => ({ symbol: id }) }
      case 'side':
        return {
          rows: stats.side.map((g) => ({ id: g.key, label: g.key === 'long' ? t.side.long : t.side.short, node: <SideBadge side={g.key} />, group: g })),
          total: stats.total,
          filter: (id) => ({ side: id as TradeFilters['side'] }),
        }
    }
  })()
  const count: Record<Tab, number> = {
    setups: stats.setups.filter((g) => g.key !== null).length,
    mistakes: stats.mistakes.length,
    pairs: stats.symbols.length,
    emotions: stats.emotions.filter((g) => g.key !== null).length,
    side: stats.side.length,
  }

  return (
    <div className="flex flex-col gap-4" data-diary-screen="analysis">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold">{t.analysis.title}</h3>
          <p className="mt-1 text-sm text-muted">{t.analysis.hint}</p>
        </div>
        <PeriodFilter preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />
      </div>
      {insight.length > 0 && <p className="rounded-lg border border-border bg-surface px-4 py-3 text-sm">{insight.join(' ')}</p>}
      <div className="flex justify-center">
        <div
          role="tablist"
          aria-label={t.analysis.tabsLabel}
          onKeyDown={radioKeys}
          className="flex max-w-full items-center gap-0 overflow-x-auto overflow-y-hidden rounded-full border border-border bg-surface p-1 shadow-sm sm:gap-0.5"
        >
          {TABS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              tabIndex={tab === k ? 0 : -1}
              onClick={() => setTab(k)}
              className={`relative flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:px-4 sm:text-sm ${
                tab === k ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'
              }`}
            >
              {tab === k && <span className="absolute -top-1 left-1/2 h-1 w-6 -translate-x-1/2 rounded-full bg-primary" aria-hidden />}
              {t.analysis.tabs[k]}
              <span className={`num hidden rounded-full px-1.5 text-xs sm:inline ${tab === k ? 'bg-primary/15 text-primary-ink' : 'bg-surface-2 text-muted'}`}>{count[k]}</span>
            </button>
          ))}
        </div>
      </div>
      <GroupTable
        key={tab}
        compact
        title={t.analysis.tabs[tab]}
        hint={table.hint ?? t.landing.inside.demo.pickHint}
        rows={table.rows}
        total={table.total}
        mode={table.mode}
        empty={c.mistakesEmpty}
        rollKey={`${preset}|${custom.from}|${custom.to}`}
        selectedId={null}
        onSelect={(id) => {
          const row = table.rows.find((r) => r.id === id)
          // «Без сетапа» / «Не указана» фильтром списка не выразить — такие строки не открываем
          if (!row || id === '—') return
          onPick({ ...EMPTY_FILTERS, ...table.filter(id) }, row.label)
        }}
      />
    </div>
  )
}
