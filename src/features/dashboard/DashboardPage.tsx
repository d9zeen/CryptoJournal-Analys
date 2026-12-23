import { Suspense, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { LoadError } from '@/components/LoadError'
import { lazyPart } from '@/components/lazyPart'
import { DashboardSkeleton, Skeleton } from '@/components/Skeleton'
import { zonedParts } from '@/lib/tz'
import { useNavigate, useSearchParams } from 'react-router'
import { fmt, useT } from '@/i18n'
import { useTrades } from '@/features/trades/api'
import { useProfile } from '@/features/settings/api'
import { useEarned, useFlows } from '@/features/settings/cashflowApi'
import { hasCapital } from '@/lib/calc/cashflow'
import { PeriodFilter } from '@/components/PeriodFilter'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { useTimeZone } from '@/lib/useTimeZone'
import { previousRange, rangeFor, type CustomRange, type PeriodPreset } from '@/lib/period'
import { formatUsd } from '@/lib/format'
import { compareKpis, kpiSnapshot } from '@/lib/calc/compare'
import { MiniCalendar, RecentTrades } from './Blocks'
import { barFor, closedTrades, downsampleEquity, drawdownPeriod, equityCurve, pnlBars, pnlByDay, rWinLoss, summarize, type StatTrade } from '@/lib/calc/stats'
import { KeyNumbers, KpiRow } from './Widgets'
import { traderScore } from '@/lib/calc/score'
import { EquityTableDialog } from './EquityTableDialog'
import type { EquityUnit } from './equityTime'
import { Segmented } from '@/components/ui/Segmented'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { Welcome } from './Welcome'
import { PlanEndingBanner } from '@/features/plans/PlanEndingBanner'
import { RecapButton } from '@/features/recap/MonthRecap'

// Recharts тяжёлый — грузим графики отдельным файлом
const EquityChart = lazyPart(() => import('./charts').then((m) => ({ default: m.EquityChart })))
const DailyPnlChart = lazyPart(() => import('./charts').then((m) => ({ default: m.DailyPnlChart })))

export function DashboardPage() {
  const t = useT()
  const navigate = useNavigate()
  const [preset, setPreset] = useState<PeriodPreset>('all')
  const [custom, setCustom] = useState<CustomRange>({ from: '', to: '' })
  const tz = useTimeZone()
  const range = useMemo(() => rangeFor(preset, custom, new Date(), tz), [preset, custom, tz])

  const tradesQuery = useTrades(range)
  const { data: trades, isLoading, error, isPlaceholderData } = tradesQuery
  // прошлый период той же длины — для сравнения в верхнем ряду («Всё время» — без сравнения)
  const prev = useMemo(() => previousRange(preset, custom, new Date(), tz), [preset, custom, tz])
  const { data: prevTrades, isPlaceholderData: prevPlaceholder } = useTrades(prev?.range ?? { from: null, to: null }, prev !== null)
  // ключ показанных данных: меняется, когда на экране сделки нового периода (а не прежние, пока грузятся) —
  // тогда числа прокручиваются (№13) и кривая рисуется заново (№9); новые сделки с биржи ключ не меняют (№12 — плавный пересчёт)
  const periodKey = `${preset}|${custom.from}|${custom.to}`
  const shownKey = useRef(periodKey)
  if (!isPlaceholderData && !isLoading) shownKey.current = periodKey
  const { data: profile } = useProfile()
  const flows = useFlows()
  const deposit = profile?.starting_balance
  // от чего считать %: депозит или пополнения; заработанное до периода — чтобы просадка месяца была от денег на счёте, а не от одного депозита
  const capital = hasCapital(deposit, flows)
  const { data: before } = useEarned(range.from, capital && range.from !== null)
  const earned = range.from === null ? 0 : (before ?? null)

  const stats = useMemo(() => {
    const all: StatTrade[] = (trades ?? []).map((tr) => ({ ...tr, tagIds: tr.trade_mistakes.map((m) => m.tag_id) }))
    const closed = closedTrades(all)
    const curve = equityCurve(closed, deposit, flows, earned ?? 0)
    return {
      openCount: all.filter((tr) => tr.exit_at === null).length,
      closed,
      summary: summarize(closed, deposit, flows, earned),
      curve,
      // для графиков — не больше нескольких сотен точек: иначе браузер тормозит на тысячах сделок
      equity: downsampleEquity(curve),
      period: drawdownPeriod(curve),
      rwl: rWinLoss(closed),
      days: pnlByDay(closed, tz),
    }
  }, [trades, deposit, flows, earned, tz])

  const ch = t.dashboard.charts
  const [eqUnitRaw, setEqUnit] = useState<EquityUnit>('usd')
  const eqUnit: EquityUnit = capital ? eqUnitRaw : 'usd' // % без депозита не посчитать
  const [tableOpen, setTableOpen] = useState(false)
  // на широком экране графики стоят рядом с «Оценкой» и «Ключевыми цифрами» — делаем их выше, без пустоты снизу
  const wide = useMediaQuery('(min-width: 1024px)')

  const s = stats.summary
  // совсем новый пользователь (сделок нет вообще) — пример статистики и пути начать вместо пустой карточки
  // ?welcome=1 — посмотреть стартовый экран, даже когда сделки уже есть (для владельца)
  const [params] = useSearchParams()
  const isNew = params.get('welcome') === '1' || (preset === 'all' && !isLoading && !error && (trades ?? []).length === 0)
  const score = useMemo(() => traderScore(stats.summary, stats.days), [stats])
  const deltas = useMemo(() => {
    if (!prev || !prevTrades || prevPlaceholder) return null
    const pc = closedTrades(prevTrades.map((tr) => ({ ...tr, tagIds: [] })))
    const ps = summarize(pc)
    return compareKpis(kpiSnapshot(stats.summary, score.dayWinrate), kpiSnapshot(ps, traderScore(ps, pnlByDay(pc, tz)).dayWinrate))
  }, [prev, prevTrades, prevPlaceholder, stats.summary, score.dayWinrate, tz])
  const kv = t.dashboard.kpi.vs
  const vs = !prev ? '' : prev.vs === 'month' ? kv.month[prev.month] : prev.vs === 'week' ? kv.week : kv.custom
  const bars = useMemo(() => pnlBars(stats.days), [stats.days])
  // №10: наведение на кривую капитала подсвечивает столбик того дня / недели / месяца, где эта сделка
  const [hoverAt, setHoverAt] = useState<string | null>(null)
  const highlight = hoverAt ? barFor(bars.bars, zonedParts(hoverAt, tz).date) : null

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <h1 className="text-xl font-semibold">{t.dashboard.title}</h1>
          {/* «Итоги месяца» — справа от заголовка (владелец 12.12.2026), только от 768px */}
          {!isNew && <RecapButton />}
        </div>
        {/* у нового пользователя выбирать период не из чего */}
        {!isNew && <PeriodFilter preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />}
      </div>

      {error && trades && <LoadError queries={[tradesQuery]} text={t.errors.stale} />}

      <PlanEndingBanner />

      {stats.openCount > 0 && <p className="text-sm text-warning">{fmt(t.dashboard.openTrades, { n: stats.openCount })}</p>}

      {isLoading ? (
        <DashboardSkeleton />
      ) : !trades ? (
        // не загрузилось — это не «сделок нет»
        <LoadError queries={[tradesQuery]} />
      ) : isNew ? (
        <Welcome />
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
          {/* верхний ряд: PnL, винрейт сделок, profit factor, винрейт дней, выигрыш / проигрыш */}
          <KpiRow
            summary={s}
            score={score}
            equity={stats.equity}
            rollKey={shownKey.current}
            days={stats.days}
            deltas={deltas}
            vs={vs}
          />

          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)]">
            {/* «Оценку трейдера» убрали (решение владельца 08.11.2026): слева — ключевые цифры */}
            <KeyNumbers summary={s} curve={stats.curve} period={stats.period} rwl={stats.rwl} />
            <Card className="rise !p-4 [--i:6]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">{ch.equity}</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {eqUnit === 'usd' ? ch.equityHintUsd : flows.length ? ch.equityHintPctFlows : fmt(ch.equityHintPct, { b: formatUsd(deposit) })}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {capital && (
                    <Segmented<EquityUnit>
                      value={eqUnit}
                      onChange={setEqUnit}
                      options={[
                        { value: 'usd', label: ch.unitUsd },
                        { value: 'pct', label: ch.unitPct },
                      ]}
                    />
                  )}
                  <Button variant="secondary" onClick={() => setTableOpen(true)}>
                    {ch.table}
                  </Button>
                </div>
              </div>
              <div className="mt-3 -ml-2">
                <Suspense fallback={<Skeleton className="ml-2 h-[260px]" />}>
                  <EquityChart
                    points={stats.equity}
                    unit={eqUnit}
                    flows={flows}
                    height={wide ? 420 : 260}
                    drawKey={`${shownKey.current}|${eqUnit}`}
                    onHover={setHoverAt}
                  />
                </Suspense>
              </div>
            </Card>
          </div>

          {/* новые блоки — после кривой капитала: последние сделки и мини-календарь текущего месяца (на широком экране — рядом) */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <RecentTrades trades={trades ?? []} timeZone={tz} i={7} />
            <MiniCalendar timeZone={tz} i={8} />
          </div>

          <ChartCard
            i={9}
            title={bars.unit === 'month' ? t.dashboard.charts.monthly : bars.unit === 'week' ? t.dashboard.charts.weekly : t.dashboard.charts.daily}
          >
            <DailyPnlChart days={bars.bars} unit={bars.unit} height={wide ? 300 : 220} highlight={highlight} />
          </ChartCard>

          <EquityTableDialog open={tableOpen} onClose={() => setTableOpen(false)} curve={stats.curve} unit={eqUnit} />
        </>
      )}
    </div>
  )
}

function ChartCard({ title, i = 0, children }: { title: string; i?: number; children: ReactNode }) {
  return (
    <Card className="rise !p-4" style={{ '--i': i } as CSSProperties}>
      <h2 className="font-semibold">{title}</h2>
      <div className="mt-3 -ml-2">
        <Suspense fallback={<Skeleton className="ml-2 h-[180px]" />}>{children}</Suspense>
      </div>
    </Card>
  )
}
