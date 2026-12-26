/**
 * «Разбор» в живом примере на главной — те же части, что у features/analysis: период словами в заголовке (PeriodTitle),
 * вкладки «Сетапы · Ошибки · Пары · Эмоции · Long / Short», лента сделок (GroupTrades) и таблица (GroupTable), те же расчёты (lib/calc/stats).
 * Нажал на строку — в ленте только её сделки, нажал на карточку — сделка примера. Полосы рынков нет: у демо-сделок один рынок.
 */
import { useMemo, useState } from 'react'
import { useT } from '@/i18n'
import { SideBadge } from '@/components/SideBadge'
import { Card } from '@/components/ui/Card'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { GroupTrades } from '@/features/analysis/GroupTrades'
import { PeriodTitle } from '@/features/analysis/PeriodTitle'
import { GroupTable, type Row } from '@/features/dashboard/GroupTable'
import { byEmotion, bySetup, bySide, bySymbol, closedTrades, groupTotal, topMistakes, type ClosedTrade, type Group, type StatTrade } from '@/lib/calc/stats'
import { rangeFor, type CustomRange, type PeriodPreset } from '@/lib/period'
import { inRange } from '@/lib/tradeDate'
import { radioKeys } from '@/lib/radioKeys'
import type { TradeWithTags } from '@/types/db'
import type { DiaryNames } from './names'

const TABS = ['setups', 'mistakes', 'pairs', 'emotions', 'side'] as const
type Tab = (typeof TABS)[number]

type Props = {
  trades: TradeWithTags[]
  names: DiaryNames
  /** карточка ленты → сделка примера */
  onOpen: (id: string) => void
}

/** В какие строки таблицы вкладки попадает сделка («—» — без сетапа / эмоции) */
const ROW_KEYS: Record<Tab, (tr: ClosedTrade) => string[]> = {
  setups: (tr) => [tr.setup_id ?? '—'],
  mistakes: (tr) => tr.tagIds,
  pairs: (tr) => [tr.symbol],
  emotions: (tr) => [tr.emotion_id ?? '—'],
  side: (tr) => [tr.side],
}

export function DiaryAnalysis({ trades, names, onOpen }: Props) {
  const t = useT()
  const c = t.dashboard.tables
  const [preset, setPreset] = useState<PeriodPreset>('all')
  const [custom, setCustom] = useState<CustomRange>({ from: '', to: '' })
  const [tab, setTab] = useState<Tab>('pairs')
  const [selected, setSelected] = useState<string | null>(null)
  const range = useMemo(() => rangeFor(preset, custom, new Date(), 'UTC'), [preset, custom])

  const stats = useMemo(() => {
    const inPeriod = trades.filter((tr) => inRange(tr, range))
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

  const table = ((): { rows: Row[]; total: Group<unknown>; mode?: 'mistakes'; hint?: string } => {
    switch (tab) {
      case 'setups':
        return { rows: toRows(stats.setups, names.setupName, c.noSetup), total: stats.total }
      case 'emotions':
        return { rows: toRows(stats.emotions, names.emotionName, c.noEmotion), total: stats.total }
      case 'mistakes':
        return {
          rows: stats.mistakes.map((g) => ({ id: g.key, label: names.mistakeName(g.key) ?? c.deleted, group: g })),
          total: stats.mistakesTotal,
          mode: 'mistakes',
          hint: c.mistakesHint,
        }
      case 'pairs':
        return { rows: stats.symbols.map((g) => ({ id: g.key, label: g.key, node: <CoinChip symbol={g.key} />, group: g })), total: stats.total }
      case 'side':
        return { rows: stats.side.map((g) => ({ id: g.key, label: g.key === 'long' ? t.side.long : t.side.short, node: <SideBadge side={g.key} />, group: g })), total: stats.total }
    }
  })()
  const selectedRow = table.rows.find((r) => r.id === selected) ?? null
  const stripTrades = useMemo(() => {
    const ids = new Set(stats.closed.filter((tr) => !selectedRow || ROW_KEYS[tab](tr).includes(selectedRow.id)).map((tr) => tr.id))
    return trades.filter((tr) => ids.has(tr.id))
  }, [trades, stats.closed, selectedRow, tab])
  const count: Record<Tab, number> = {
    setups: stats.setups.filter((g) => g.key !== null).length,
    mistakes: stats.mistakes.length,
    pairs: stats.symbols.length,
    emotions: stats.emotions.filter((g) => g.key !== null).length,
    side: stats.side.length,
  }

  return (
    <div className="flex flex-col gap-5 sm:gap-8" data-diary-screen="analysis">
      <PeriodTitle as="h3" title={t.analysis.title} preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />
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
              onClick={() => {
                setTab(k)
                setSelected(null)
              }}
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
      {stats.closed.length === 0 ? (
        <Card className="text-center text-muted">{t.trades.emptyPeriod}</Card>
      ) : (
        <div className="flex flex-col gap-4 sm:gap-6">
          <GroupTrades key={`${tab}|${selected ?? ''}`} name={selectedRow?.label ?? null} trades={stripTrades} onReset={() => setSelected(null)} onOpen={onOpen} />
          <GroupTable
            key={tab}
            compact
            title={t.analysis.tabs[tab]}
            {...table}
            empty={c.mistakesEmpty}
            rollKey={`${preset}|${custom.from}|${custom.to}`}
            selectedId={selected}
            onSelect={(id) => setSelected((cur) => (cur === id ? null : id))}
          />
        </div>
      )}
    </div>
  )
}
