/**
 * «Как выглядит дневник изнутри» на главной (вариант А владельца, 19.11.2026; образцы — 21st.dev shadcnblocks feature108, Refero · Linear):
 * капсула вкладок по центру (как вкладки «Разбора») → строка о выбранном экране → одно большое окно, как превью дашборда на первом экране.
 * С 01.12.2026 в окне не снимки, а живой пример (владелец: «сделай так, чтобы я мог взаимодействовать, а то просто фотки»):
 * настоящие экраны дневника на 60 демо-сделках (landing/diary) — фильтры и сортировка списка, форма с пересчётом PnL и R,
 * «Разбор» с вкладками, график сделки с таймфреймами. Экраны связаны: строка списка → сделка, строка «Разбора» → список с фильтром,
 * «Сохранить» меняет сделку в примере. Всё в памяти страницы — без базы и сети; перезагрузка возвращает как было.
 * Вкладки переключаются только по нажатию (сами не листаются); стрелки ← → — по правилам ARIA (lib/radioKeys).
 */
import { lazy, Suspense, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { radioKeys } from '@/lib/radioKeys'
import { Skeleton } from '@/components/Skeleton'
import { EMPTY_FILTERS, type TradeFilters } from '@/features/trades/filters'
import type { TradeWithTags } from '@/types/db'
import { CoinIconsOverride } from '@/features/portfolio/CoinChip'
import { DIARY_COIN_ICONS, diaryTrades } from './diary/data'
import { useDiaryNames } from './diary/names'
import { DiaryList } from './diary/DiaryList'
import { DiaryForm } from './diary/DiaryForm'
import { DiaryAnalysis } from './diary/DiaryAnalysis'

const loadChart = () => import('./diary/DiaryChart')
const DiaryChart = lazy(loadChart)

const SCREENS = ['trade', 'list', 'analysis', 'chart'] as const
type Screen = (typeof SCREENS)[number]

/** С какой сделки начинается пример: убыточная, со стопом и отмеченной ошибкой — видно, что дневник считает и что ты отметил */
function firstTrade(trades: TradeWithTags[]): string {
  return (trades.find((x) => x.trade_mistakes.length > 0 && Number(x.pnl) < 0 && x.stop_loss !== null) ?? trades[0]).id
}

export function DiaryTabs() {
  const t = useT()
  const d = t.landing.inside
  const names = useDiaryNames()
  const [trades, setTrades] = useState<TradeWithTags[]>(() => diaryTrades())
  const [cur, setCur] = useState<Screen>('trade')
  const [currentId, setCurrentId] = useState<string | null>(() => firstTrade(trades))
  // форма пересоздаётся только когда открыли другую сделку (не после «Сохранить» — иначе пропала бы строка «Сохранено»)
  const [formKey, setFormKey] = useState(0)
  const [filters, setFilters] = useState<TradeFilters>(EMPTY_FILTERS)
  const [fromAnalysis, setFromAnalysis] = useState<string | null>(null)
  const id = useId()
  const body = useRef<HTMLDivElement>(null)

  const current = useMemo(() => trades.find((x) => x.id === currentId) ?? null, [trades, currentId])
  const chartIndex = Math.max(0, trades.findIndex((x) => x.id === (current ?? trades[0]).id))

  const go = (s: Screen) => {
    setCur(s)
    body.current?.scrollTo({ top: 0 })
  }
  const open = (tradeId: string | null) => {
    setCurrentId(tradeId)
    setFormKey((k) => k + 1)
    go('trade')
  }

  return (
    <div data-diary className="flex w-full flex-col items-center gap-5">
      <div
        role="tablist"
        aria-label={d.tabsLabel}
        onKeyDown={radioKeys}
        onPointerEnter={loadChart}
        onFocus={loadChart}
        className="flex max-w-full items-center gap-0.5 overflow-x-auto overflow-y-hidden rounded-full border border-border bg-surface p-1 shadow-sm"
      >
        {SCREENS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            id={`${id}-${s}`}
            aria-selected={cur === s}
            aria-controls={`${id}-panel`}
            tabIndex={cur === s ? 0 : -1}
            onClick={() => go(s)}
            className={`relative shrink-0 rounded-full px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors sm:px-4 ${cur === s ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'}`}
          >
            {cur === s && <span className="absolute -top-1 left-1/2 h-1 w-6 -translate-x-1/2 rounded-full bg-primary" aria-hidden />}
            {d.tabs[s]}
          </button>
        ))}
      </div>
      <p data-diary-line className="min-h-[3lh] max-w-2xl text-center text-base text-balance text-muted sm:min-h-[2lh]">
        {d.lines[cur]}
      </p>
      {/* окно — как превью дашборда на первом экране; высота не меняется при смене вкладки, длинный экран листается внутри */}
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${cur}`} data-diary-panel={cur} className="w-full rounded-xl border border-border bg-surface/40 p-2 sm:p-3">
        <div className="flex items-center justify-between gap-3 px-2 pt-1 pb-2.5">
          <span className="flex items-center gap-1.5" aria-hidden>
            <i className="size-2.5 rounded-full bg-border" />
            <i className="size-2.5 rounded-full bg-border" />
            <i className="size-2.5 rounded-full bg-border" />
          </span>
          <span className="flex min-w-0 items-center gap-3 text-xs text-muted">
            <span className="hidden truncate sm:inline">{d.demo.window}</span>
            <Link to="/demo" className="shrink-0 font-medium text-primary underline-offset-4 hover:underline">
              {d.demo.openDemo} →
            </Link>
          </span>
        </div>
        <div ref={body} data-diary-body className="h-[620px] overflow-y-auto rounded-lg border border-border bg-bg p-3 sm:h-[720px] sm:p-5">
          <CoinIconsOverride.Provider value={DIARY_COIN_ICONS}>
          {cur === 'list' && (
            <DiaryList
              trades={trades}
              names={names}
              filters={filters}
              onFilters={(f) => {
                setFilters(f)
                setFromAnalysis(null)
              }}
              fromAnalysis={fromAnalysis}
              onOpen={open}
              onNew={() => open(null)}
            />
          )}
          {cur === 'trade' && (
            <DiaryForm
              key={formKey}
              trade={current}
              names={names}
              onBack={() => go('list')}
              onSave={(saved) => {
                setTrades((all) => (all.some((x) => x.id === saved.id) ? all.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...all]))
                setCurrentId(saved.id)
              }}
            />
          )}
          {cur === 'analysis' && (
            <DiaryAnalysis
              trades={trades}
              names={names}
              onPick={(f, label) => {
                setFilters(f)
                setFromAnalysis(label)
                go('list')
              }}
            />
          )}
          {cur === 'chart' && (
            <Suspense fallback={<Skeleton className="h-[420px]" />}>
              <DiaryChart
                trade={trades[chartIndex]}
                index={chartIndex}
                total={trades.length}
                onStep={(dir) => setCurrentId(trades[(chartIndex + dir + trades.length) % trades.length].id)}
                onOpen={() => open(trades[chartIndex].id)}
              />
            </Suspense>
          )}
          </CoinIconsOverride.Provider>
        </div>
      </div>
    </div>
  )
}
