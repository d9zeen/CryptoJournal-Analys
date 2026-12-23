/**
 * «Разбор» — таблицы, где видно, на чём зарабатываешь и теряешь: сетапы, топ ошибок, пары, эмоции.
 * Long / Short — пятая вкладка (владелец 01.12.2026: сводка в шапке рядом с периодом «выглядит очень плохо»).
 * Строки-вывода «Лучше всего работает… Дороже всего обходится…» нет (владелец 19.12.2026).
 * Тот же период и те же расчёты, что на дашборде.
 * Вкладки рынка — те же, что в «Сделках» (владелец 12.12.2026: «такую же плашку — фьючи, опционы, спот и все»), с 19.12.2026 — в шапке,
 * простой строкой под заголовком (MarketTabs header), период — справа отдельно.
 * ?market=futures|option|spot|prediction, весь «Разбор» считается только по сделкам этого рынка; число — закрытые сделки за период.
 * Свои группы тегов (0041) — вкладками после черты (?tab=g:<id>): строка на тег группы + «Не отмечено»; группа без тегов не показывается.
 */
import { Fragment, useMemo, useRef, useState } from 'react'
import { LoadError } from '@/components/LoadError'
import { AnalysisSkeleton } from '@/components/Skeleton'
import { useNavigate, useSearchParams } from 'react-router'
import { fmt, plural, useT } from '@/i18n'
import { useTrades } from '@/features/trades/api'
import { useList } from '@/features/settings/api'
import { useTagGroups } from '@/features/settings/tagGroupsApi'
import { PeriodFilter } from '@/components/PeriodFilter'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { SideBadge } from '@/components/SideBadge'
import { useTimeZone } from '@/lib/useTimeZone'
import { rangeFor, type CustomRange, type PeriodPreset } from '@/lib/period'
import { byEmotion, bySetup, bySide, bySymbol, closedTrades, groupBy, groupTotal, topMistakes, type ClosedTrade, type Group, type StatTrade } from '@/lib/calc/stats'
import { GroupTable, type Row } from '@/features/dashboard/GroupTable'
import { GroupTrades } from './GroupTrades'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { MarketTabs } from '@/features/trades/MarketTabs'
import { MARKET_TABS, marketTabOf, type MarketTab } from '@/features/trades/filters'

/** Вкладки «Разбора» — капсулой по центру (как верхнее меню). «Время суток» и «Плечо» владелец убрал 15.11.2026; «Long / Short» — 01.12.2026 (была сводкой в шапке) */
const TABS = ['setups', 'mistakes', 'pairs', 'emotions', 'side'] as const
type Builtin = (typeof TABS)[number]
/** встроенная вкладка или своя группа тегов: g:<id группы> */
type Tab = Builtin | `g:${string}`
const isGroupTab = (tab: Tab): tab is `g:${string}` => tab.startsWith('g:')

/** Теги своей группы у сделки; ни одного — «—» (не отмечено) */
const groupKeys = (tr: ClosedTrade, tagIds: Set<string>) => {
  const keys = (tr.groupTagIds ?? []).filter((id) => tagIds.has(id))
  return keys.length ? keys : ['—']
}

/** В какие строки таблицы вкладки попадает сделка (те же ключи, что у таблиц: «—» — без сетапа / эмоции / тега группы) */
function rowKeys(tab: Tab, tr: ClosedTrade, groupTags: Set<string>): string[] {
  if (isGroupTab(tab)) return groupKeys(tr, groupTags)
  switch (tab) {
    case 'setups':
      return [tr.setup_id ?? '—']
    case 'emotions':
      return [tr.emotion_id ?? '—']
    case 'mistakes':
      return tr.tagIds
    case 'pairs':
      return [tr.symbol]
    case 'side':
      return [tr.side]
  }
}

export function AnalysisPage() {
  const t = useT()
  const navigate = useNavigate()
  const [preset, setPreset] = useState<PeriodPreset>('all')
  const [custom, setCustom] = useState<CustomRange>({ from: '', to: '' })
  const tz = useTimeZone()
  const range = useMemo(() => rangeFor(preset, custom, new Date(), tz), [preset, custom, tz])

  const tradesQuery = useTrades(range)
  const { data: periodTrades, isLoading, error, isPlaceholderData } = tradesQuery
  // период, чьи сделки уже на экране: при его смене суммы в таблицах прокручиваются (№13)
  const periodKey = `${preset}|${custom.from}|${custom.to}`
  const shownKey = useRef(periodKey)
  if (!isLoading && !isPlaceholderData) shownKey.current = periodKey
  const rk = shownKey.current
  const { data: setups = [] } = useList('setups')
  const { data: emotions = [] } = useList('emotions')
  const { data: tags = [] } = useList('mistake_tags')
  const tagGroups = useTagGroups()
  // свои группы тегов (0041) — вкладками после черты; группа без тегов — без вкладки
  const groupTabs = tagGroups.groups
    .filter((g) => !g.archived && tagGroups.tagsOf(g.id).length > 0)
    .map((g) => ({ id: `g:${g.id}` as Tab, name: g.name, tags: tagGroups.tagsOf(g.id) }))

  // вкладка — в адресе (?tab=pairs, ?tab=g:<id>): ссылка открывает тот же разрез
  const [params, setParams] = useSearchParams()
  const rawTab = params.get('tab') ?? ''
  const tab: Tab = TABS.includes(rawTab as Builtin) ? (rawTab as Builtin) : groupTabs.some((g) => g.id === rawTab) ? (rawTab as Tab) : 'setups'
  const groupTab = groupTabs.find((g) => g.id === tab) ?? null
  const groupTagSet = useMemo(() => new Set(groupTab?.tags.map((x) => x.id) ?? []), [groupTab])
  // выбранная строка таблицы — её сделки карточками справа; при смене вкладки — сброс
  const [selected, setSelected] = useState<string | null>(null)
  const setTab = (next: Tab) => {
    setSelected(null)
    const p = new URLSearchParams(params)
    if (next === 'setups') p.delete('tab')
    else p.set('tab', next)
    setParams(p, { replace: true })
  }
  // рынок — тоже в адресе (?market=option), как в «Сделках»; пусто — все
  const market: MarketTab = (MARKET_TABS as string[]).includes(params.get('market') ?? '') ? (params.get('market') as MarketTab) : ''
  const setMarket = (next: MarketTab) => {
    setSelected(null)
    const p = new URLSearchParams(params)
    if (next) p.set('market', next)
    else p.delete('market')
    setParams(p, { replace: true })
  }
  // сколько закрытых сделок у каждого рынка за период (числа на вкладках)
  const marketCounts = useMemo(() => {
    const c: Record<Exclude<MarketTab, ''>, number> = { futures: 0, option: 0, spot: 0, prediction: 0 }
    for (const tr of periodTrades ?? []) if (tr.exit_at !== null && tr.pnl !== null) c[marketTabOf(tr.market_type)]++
    return c
  }, [periodTrades])
  const closedCount = Object.values(marketCounts).reduce((a, b) => a + b, 0)
  const trades = useMemo(
    () => (market ? (periodTrades ?? []).filter((tr) => marketTabOf(tr.market_type) === market) : periodTrades),
    [periodTrades, market],
  )

  const stats = useMemo(() => {
    const all: StatTrade[] = (trades ?? []).map((tr) => ({ ...tr, tagIds: tr.trade_mistakes.map((m) => m.tag_id), groupTagIds: (tr.trade_group_tags ?? []).map((m) => m.tag_id) }))
    const closed = closedTrades(all)
    return {
      closed,
      side: bySide(closed),
      setups: bySetup(closed),
      emotions: byEmotion(closed),
      mistakes: topMistakes(closed),
      symbols: bySymbol(closed),
      total: groupTotal(closed),
      mistakesTotal: groupTotal(closed, true),
      // у рынков Polymarket вместо кода — название рынка
      titles: new Map((trades ?? []).flatMap((tr) => (tr.title ? [[tr.symbol, tr.title] as const] : []))),
    }
  }, [trades])

  // таблица своей группы: строка на тег и «Не отмечено» (по PnL, как сетапы)
  const groupStats = useMemo(() => {
    if (!groupTab) return null
    const groups = groupBy(stats.closed, (tr) => groupKeys(tr, groupTagSet)).sort((a, b) => b.pnl - a.pnl)
    // «Итого» — все сделки периода (как у сетапов: «Не отмечено» — тоже строка); сделка с двумя тегами группы — один раз
    return { groups, total: stats.total, used: groups.filter((g) => g.key !== '—').length }
  }, [groupTab, groupTagSet, stats.closed, stats.total])

  const c = t.dashboard.tables
  const names = (list: { id: string; name: string }[]) => new Map(list.map((x) => [x.id, x.name]))
  const toRows = (groups: Group<string | null>[], nameMap: Map<string, string>, noneLabel: string): Row[] =>
    groups.map((g) => ({ id: g.key ?? '—', label: g.key === null ? noneLabel : (nameMap.get(g.key) ?? c.deleted), group: g }))

  const tableProps = ((): { title: string; hint?: string; rows: Row[]; total: Group<unknown>; mode?: 'mistakes'; empty?: string } => {
    if (isGroupTab(tab)) {
      const tagNames = names(groupTab?.tags ?? [])
      return {
        title: groupTab?.name ?? '',
        rows: (groupStats?.groups ?? []).map((g) => ({ id: g.key, label: g.key === '—' ? t.analysis.groupNone : (tagNames.get(g.key) ?? c.deleted), group: g })),
        total: groupStats?.total ?? stats.total,
      }
    }
    switch (tab) {
      case 'setups':
        return { title: t.analysis.tabs.setups, rows: toRows(stats.setups, names(setups), c.noSetup), total: stats.total }
      case 'mistakes':
        return {
          title: t.analysis.tabs.mistakes,
          hint: c.mistakesHint,
          mode: 'mistakes',
          empty: c.mistakesEmpty,
          rows: stats.mistakes.map((g) => ({ id: g.key, label: names(tags).get(g.key) ?? c.deleted, group: g })),
          total: stats.mistakesTotal,
        }
      case 'pairs':
        return { title: t.analysis.tabs.pairs, rows: stats.symbols.map((g) => ({ id: g.key, label: stats.titles.get(g.key) ?? g.key, node: <CoinChip symbol={g.key} title={stats.titles.get(g.key)} />, group: g })), total: stats.total }
      case 'emotions':
        return { title: t.analysis.tabs.emotions, rows: toRows(stats.emotions, names(emotions), c.noEmotion), total: stats.total }
      case 'side':
        // только направления, по которым были сделки (bySide отдаёт обе строки всегда)
        return {
          title: t.analysis.tabs.side,
          rows: stats.side.filter((g) => g.count > 0).map((g) => ({ id: g.key, label: g.key === 'long' ? 'Long' : 'Short', node: <SideBadge side={g.key} />, group: g })),
          total: stats.total,
        }
    }
  })()
  const selectedRow = tableProps.rows.find((r) => r.id === selected) ?? null
  // сделки для карточек справа: выбранной строки или все сделки периода
  const groupTrades = useMemo(() => {
    const ids = new Set(stats.closed.filter((tr) => !selectedRow || rowKeys(tab, tr, groupTagSet).includes(selectedRow.id)).map((tr) => tr.id))
    return (trades ?? []).filter((tr) => ids.has(tr.id))
  }, [stats.closed, trades, selectedRow, tab, groupTagSet])
  const tabCount: Record<Builtin, number> = {
    setups: stats.setups.filter((g) => g.key !== null).length,
    mistakes: stats.mistakes.length,
    pairs: stats.symbols.length,
    emotions: stats.emotions.filter((g) => g.key !== null).length,
    side: stats.side.filter((g) => g.count > 0).length,
  }
  // одна строка «Без сетапа» / «Не указана» — таблица ничего не сравнивает: вместо неё объяснение, что делать
  const unmarked = (tab === 'setups' || tab === 'emotions' || isGroupTab(tab)) && tableProps.rows.length === 1 && tableProps.rows[0].id === '—'
  // число у вкладки своей группы — сколько её тегов есть в сделках периода
  const groupCount = (tags: { id: string }[]) => {
    const own = new Set(tags.map((x) => x.id))
    return new Set(stats.closed.flatMap((tr) => (tr.groupTagIds ?? []).filter((id) => own.has(id)))).size
  }

  return (
    // блоки стоят свободно (владелец 23.12.2026: «слишком друг на друге», «между ними пробел больше»): от 640px 40px, на телефоне плотнее
    <div className="flex flex-col gap-5 sm:gap-10">
      {/* шапка: слева заголовок и под ним рынок простой строкой, справа — только период (владелец 23.12.2026: плашка рынка рядом с периодом не нравится) */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-10">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{t.analysis.title}</h1>
          {/* высота строки постоянная: пока сделки грузятся, страница не прыгает */}
          <div className="mt-2 min-h-8">
            {!isLoading &&
              (closedCount > 0 || market ? (
                <MarketTabs header value={market} counts={marketCounts} total={closedCount} onChange={setMarket} />
              ) : (
                <p className="text-sm text-muted">{t.analysis.hint}</p>
              ))}
          </div>
        </div>
        <div data-analysis-controls className="flex min-w-0 lg:shrink-0">
          <PeriodFilter preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />
        </div>
      </div>

      {error && periodTrades && <LoadError queries={[tradesQuery]} text={t.errors.stale} />}

      {isLoading ? (
        <AnalysisSkeleton />
      ) : !periodTrades ? (
        <LoadError queries={[tradesQuery]} />
      ) : stats.closed.length === 0 && market && closedCount > 0 ? (
        // на этом рынке сделок за период нет — сказать и предложить все рынки
        <Card className="text-center" data-market-empty>
          <p className="text-muted">{fmt(t.trades.market.empty, { market: t.trades.market[market] })}</p>
          <Button variant="secondary" className="mt-4" onClick={() => setMarket('')}>
            {t.trades.market.showAll}
          </Button>
        </Card>
      ) : stats.closed.length === 0 ? (
        <Card className="text-center">
          <p className="text-muted">{t.dashboard.empty}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button onClick={() => navigate('/import')}>{t.trades.importFileLong}</Button>
            <Button variant="secondary" onClick={() => navigate('/trades/new')}>
              {t.trades.addLong}
            </Button>
          </div>
        </Card>
      ) : (
        <>
        {/* вкладки — капсулой по центру, как верхнее меню (образец — 21st.dev tubelight-navbar): над активной — «лампа», у каждой — сколько групп */}
        <div className="flex justify-center">
          <div
            role="tablist"
            aria-label={t.analysis.tabsLabel}
            data-shot="analysis-tabs"
            className="flex max-w-full items-center gap-0 overflow-x-auto overflow-y-hidden rounded-full sm:gap-0.5 border border-border bg-surface p-1 shadow-sm"
          >
            {[...TABS.map((k) => ({ id: k as Tab, label: t.analysis.tabs[k], count: tabCount[k] })), ...groupTabs.map((g) => ({ id: g.id, label: g.name, count: groupCount(g.tags) }))].map(
              ({ id: k, label, count }, i) => (
                <Fragment key={k}>
                  {/* свои группы — после черты, как «Поддержка» в верхнем меню */}
                  {i === TABS.length && <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === k}
                    data-analysis-tab={k}
                    onClick={() => setTab(k)}
                    className={`relative flex max-w-48 shrink-0 items-center gap-1.5 rounded-full px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:px-4 sm:text-sm ${
                      tab === k ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'
                    }`}
                  >
                    {tab === k && <span className="absolute -top-1 left-1/2 h-1 w-6 -translate-x-1/2 rounded-full bg-primary" aria-hidden />}
                    <span className="truncate">{label}</span>
                    {/* число групп — от 640px; на телефоне подписи 12px и отступы меньше: иначе пять вкладок не помещаются на 390px */}
                    <span className={`num hidden rounded-full px-1.5 text-xs sm:inline ${tab === k ? 'bg-primary/15 text-primary-ink' : 'bg-surface-2 text-muted'}`}>{count}</span>
                  </button>
                </Fragment>
              ),
            )}
          </div>
        </div>
        <div role="tabpanel" aria-label={tableProps.title}>
          {/* сверху — лента сделок со скриншотами на всю ширину (листается вбок, клик → сделка), под ней — компактная таблица */}
            <div className="flex flex-col gap-4 sm:gap-8">
              <GroupTrades key={`${tab}|${selected ?? ''}`} name={selectedRow?.label ?? null} trades={groupTrades} canPick={!unmarked} onReset={() => setSelected(null)} />
              {unmarked ? (
                // всё «Без сетапа» / «Не указана»: вместо таблицы из одной строки — что сделать
                <Card data-shot="analysis-empty" className="flex flex-col gap-3 border-dashed !py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-semibold">{isGroupTab(tab) ? fmt(t.analysis.empty.group.title, { name: tableProps.title }) : t.analysis.empty[tab as 'setups' | 'emotions'].title}</h2>
                    <p className="mt-1 max-w-2xl text-sm text-muted">
                      {fmt(isGroupTab(tab) ? t.analysis.empty.group.text : t.analysis.empty[tab as 'setups' | 'emotions'].text, {
                        trades: plural(stats.closed.length, t.dashboard.calendar.tradesN),
                        name: tableProps.title,
                      })}
                    </p>
                  </div>
                  {tab === 'setups' && (
                    <Button className="shrink-0" onClick={() => navigate('/trades')}>
                      {t.analysis.empty.setups.cta}
                    </Button>
                  )}
                </Card>
              ) : (
                <GroupTable key={tab} compact rollKey={rk} {...tableProps} selectedId={selected} onSelect={(id) => setSelected((cur) => (cur === id ? null : id))} />
              )}
            </div>
        </div>
        </>
      )}
    </div>
  )
}
