/**
 * Вкладка «Портфель» (/portfolio, 16.11.2026): что человек держит сейчас и сколько это стоит.
 * Образцы 21st.dev: web3-bento (стоимость крупно, график с линией сравнения, доли), balance-chart (периоды графика),
 * sectors-donut (кольцо с легендой), market-watchlist (мини-график за 7 дней в строке), stock-portfolio-card (карточки на телефоне).
 *
 * Вариант B владельца (22.12.2026): сверху одна сводка — маленькое кольцо долей, стоимость, три показателя, лучшая / худшая монета и график;
 * ниже — плотная таблица монет с долей полоской (на телефоне — строки, раскрываются нажатием). Большое кольцо (Allocation) — только на странице «Поделиться».
 * Балансы бирж приходят сами (api.ts), монеты можно добавить руками.
 */
import { Suspense, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FocusEvent as ReactFocusEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { FormError } from '@/components/FormError'
import { LoadError } from '@/components/LoadError'
import { lazyPart } from '@/components/lazyPart'
import { Link } from 'react-router'
import { useAuth } from '@/features/auth/AuthProvider'
import { fmt, plural, useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Skeleton } from '@/components/Skeleton'
import { Shimmer } from '@/components/fx/Shimmer'
import { UpgradeLine } from '@/components/UpgradeLine'
import { AnimatedNumber } from '@/components/AnimatedNumber'
import { useUsage } from '@/features/settings/api'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { exchangeName } from '@/lib/exchanges'
import { ExchangeLogo } from '@/components/ExchangeLogo'
import { formatAmount, formatDateTime, formatDuration, formatPercent, formatPnl, formatUsd, formatUsdPrice, pnlClass } from '@/lib/format'
import { parseDecimal } from '@/lib/parse'
import { dbErrorMessage } from '@/lib/errors'
import {
  DUST_USD,
  STABLES,
  allocation,
  costBasis,
  heldAmounts,
  realizedTotal,
  movers,
  portfolioRows,
  portfolioSeries,
  estimateHistory,
  portfolioTotals,
  ringSegmentAt,
  type Coin,
  type PortfolioRange,
  type PortfolioRow,
  type SeriesPoint,
  sortCoinRows,
  type CoinSort,
  type CoinSortKey,
} from '@/lib/calc/portfolio'
import type { Connection } from '@/features/connections/api'
import {
  useAddManual,
  useAutoRefreshPortfolio,
  useCoins,
  useCosts,
  useDeleteManual,
  useHoldings,
  usePortfolioConnections,
  useRefreshPortfolio,
  useRefreshing,
  useSetCost,
  useSnapshots,
  useSpotFills,
} from './api'
import { CoinIcon } from './CoinIcon'
import { ShareDialog } from './ShareDialog'
import type { Scrub } from './PortfolioChart'
import { radioKeys } from '@/lib/radioKeys'
import { useQueryClient } from '@tanstack/react-query'
import { seedDemoPortfolio } from '@/features/demo/api'
import { demoSnapshots } from '@/features/demo/portfolio'

const PortfolioChart = lazyPart(() => import('./PortfolioChart').then((m) => ({ default: m.PortfolioChart })))

const RANGES: PortfolioRange[] = ['24h', '7d', '1m', '3m', '1y', 'all']

/**
 * Демо-гость зашёл, а монет нет (демо открыто до этой версии, или портфель не успел лечь при входе) — кладём демо-портфель.
 * Пока кладём — заготовка страницы, а не «пустой портфель». Гость удалил все монеты сам — второй раз не кладём (до перезагрузки).
 */
let demoSeedTried = false
function useDemoPortfolio(guest: boolean, holdings: unknown[] | undefined): boolean {
  const qc = useQueryClient()
  const need = guest && holdings !== undefined && holdings.length === 0 && !demoSeedTried
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!need) return
    demoSeedTried = true
    setBusy(true)
    seedDemoPortfolio()
      .then(async (added) => {
        if (added) await Promise.all([qc.invalidateQueries({ queryKey: ['holdings'] }), qc.invalidateQueries({ queryKey: ['asset_costs'] })])
      })
      .catch(() => undefined)
      .finally(() => setBusy(false))
  }, [need, qc])
  return busy || need
}

export function PortfolioPage() {
  const t = useT()
  // гость демо не делится портфелем по ссылке (0024)
  const guest = useAuth().isGuest
  const p = t.portfolio
  const coinsQuery = useCoins()
  const holdingsQuery = useHoldings()
  const costsQuery = useCosts()
  const { data: coins = [], isLoading: coinsLoading } = coinsQuery
  const { data: holdings, isLoading } = holdingsQuery
  const { data: costs = {} } = costsQuery
  // этап 2: средняя цена входа и зафиксированная прибыль — из истории спотовых покупок / продаж на биржах
  const fillsQuery = useSpotFills()
  const { data: fills = [] } = fillsQuery
  // нынешнее количество — чтобы выведенные и обменянные монеты не портили среднюю (costBasis)
  const basis = useMemo(() => costBasis(fills, holdings && heldAmounts(holdings)), [fills, holdings])
  const realized = useMemo(() => realizedTotal(basis), [basis])
  const snapsQuery = useSnapshots()
  const { data: snaps = [] } = snapsQuery
  const { conns, all, query: connsQuery } = usePortfolioConnections()
  const { data: usage } = useUsage()
  const refresh = useRefreshPortfolio()
  const refreshing = useRefreshing()
  useAutoRefreshPortfolio(holdings)
  const demoSeeding = useDemoPortfolio(guest, holdings)

  const [source, setSource] = useState<string | null>(null)
  const [range, setRange] = useState<PortfolioRange>('1m')
  const [hideDust, setHideDust] = useState(true)
  const [adding, setAdding] = useState(false)
  const [sharing, setSharing] = useState(false)

  const list = holdings ?? []
  const rows = useMemo(() => portfolioRows(list, coins, costs, source, basis), [list, coins, costs, source, basis])
  const totals = useMemo(() => portfolioTotals(rows), [rows])
  // график — по всему портфелю (снимки пишутся целиком), фильтр источника влияет на таблицу и цифры
  const allTotals = useMemo(() => portfolioTotals(portfolioRows(list, coins, costs, null, basis)), [list, coins, costs, basis])
  const btcPrice = useMemo(() => coins.find((c) => c.symbol === 'BTC')?.price ?? null, [coins])
  // до первых снимков — оценка по нынешнему составу (все монеты, без фильтра по источнику — как и снимки)
  const estimate = useMemo(() => estimateHistory(portfolioRows(list, coins, costs, null, basis), coins, Date.now()), [list, coins, costs, basis])
  // демо-гость: снимков у него нет (их пишет база раз в час) — выдуманная история за полгода, последние 7 дней — по настоящим мини-графикам монет
  const history = useMemo(() => (guest ? demoSnapshots(estimate, Date.now(), allTotals.value, btcPrice) : snaps), [guest, estimate, allTotals.value, btcPrice, snaps])
  const series = useMemo(() => portfolioSeries(history, range, Date.now(), { value: allTotals.value, btcPrice }, estimate), [history, range, allTotals.value, btcPrice, estimate])
  const hasEstimate = series.some((x) => x.value === null)
  const shown = hideDust ? rows.filter((r) => r.value !== null && r.value >= DUST_USD) : rows
  const dust = rows.length - shown.length
  const failed = refresh.data?.failed ?? []

  // источники для фильтра: подключения, у которых есть балансы, и «вручную»
  const sources = useMemo(() => {
    const ids = new Set(list.map((h) => h.connection_id))
    const out: { id: string | null; label: string }[] = []
    for (const c of all) if (ids.has(c.id)) out.push({ id: c.id, label: [exchangeName(c.exchange, ''), c.label].filter(Boolean).join(' · ') })
    if (ids.has(null)) out.push({ id: 'manual', label: p.manual })
    return out
  }, [list, all, p.manual])

  const newest = Math.max(0, ...list.filter((h) => h.connection_id).map((h) => Date.parse(h.updated_at)))
  const ago = newest ? Date.now() - newest : null

  if (isLoading || coinsLoading || demoSeeding) return <PortfolioSkeleton />

  // монеты или цены не загрузились — не «0,00 $» и не «портфель пуст»
  const noConns = connsQuery.isError && !connsQuery.data
  if (!holdings || !coinsQuery.data || (!list.length && noConns))
    return (
      <div className="mx-auto flex w-full max-w-[2200px] flex-col gap-4">
        <h1 className="text-xl font-semibold">{p.title}</h1>
        <LoadError queries={[holdingsQuery, coinsQuery, connsQuery]} />
      </div>
    )
  const queries = [holdingsQuery, coinsQuery, costsQuery, fillsQuery, snapsQuery, connsQuery]
  const failedQueries = queries.filter((q) => q.isError)

  if (!list.length && !conns.length)
    return (
      <div className="mx-auto w-full max-w-[2200px]">
        <EmptyState basic={usage?.plan === 'free'} onAdd={() => setAdding(true)} />
        {adding && <AddCoinDialog coins={coins} onClose={() => setAdding(false)} />}
      </div>
    )

  return (
    <div data-portfolio className="mx-auto flex w-full max-w-[2200px] flex-col gap-4">
      {/* шапка: заголовок, когда обновлено, источники, «Обновить» и «Добавить монету» */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-xl font-semibold">{p.title}</h1>
          <p className="text-sm text-muted">
            {refreshing ? <Shimmer>{p.refreshing}</Shimmer> : ago === null ? (conns.length ? p.never : p.manual) : ago < 60_000 ? p.updatedNow : fmt(p.updated, { ago: formatDuration(ago) })}
            {/* портфель — только спот (владелец 18.11.2026): фьючерсные счета и USDT единого счёта под фьючерсы не считаются */}
            {conns.length > 0 && <span data-spot-only> · {p.spotOnly}</span>}
          </p>
        </div>
        {/* min-w-0 max-w-full: пилюли источников не распирают страницу на телефоне (аудит 04.12.2026) — прокручиваются внутри */}
        <div data-portfolio-actions className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {sources.length > 1 && (
            <div role="radiogroup" aria-label={p.sourcesLabel} onKeyDown={radioKeys} data-sources className="flex min-w-0 max-w-full overflow-x-auto overflow-y-hidden rounded-full border border-border bg-surface p-1">
              {[{ id: null, label: p.all }, ...sources].map((s) => (
                <button
                  key={s.id ?? 'all'}
                  type="button"
                  role="radio"
                  aria-checked={source === s.id}
                  tabIndex={source === s.id ? 0 : -1}
                  onClick={() => setSource(s.id)}
                  title={s.label}
                  className={`max-w-[14rem] shrink-0 truncate rounded-full px-3 py-1 text-sm pointer-coarse:py-1.5 whitespace-nowrap transition-colors ${source === s.id ? 'bg-surface-2 font-medium text-text' : 'text-muted hover:text-text'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
          {conns.length > 0 && (
            <Button variant="secondary" onClick={() => refresh.mutate()} disabled={refreshing}>
              {p.refresh}
            </Button>
          )}
          {!guest && (
            <Button variant="secondary" onClick={() => setSharing(true)}>
              {p.share.button}
            </Button>
          )}
          <Button onClick={() => setAdding(true)}>{p.add}</Button>
        </div>
      </div>
      {sharing && <ShareDialog onClose={() => setSharing(false)} />}

      {failed.length > 0 && (
        <p data-portfolio-failed className="rounded-lg border border-border bg-surface px-4 py-2.5 text-sm text-muted">
          {fmt(p.failed, { names: failed.map((f) => exchangeName(all.find((c) => c.id === f.id)?.exchange ?? '', '')).join(', ') })}
        </p>
      )}
      {failedQueries.length > 0 && <LoadError queries={failedQueries} text={failedQueries.some((q) => !q.data) ? t.errors.partial : t.errors.stale} />}
      {coins.length === 0 && <p className="text-sm text-muted">{p.pricesPending}</p>}

      <ValueCard rows={rows} totals={totals} realized={fills.length ? realized : null} series={series} range={range} onRange={setRange} hasEstimate={hasEstimate} filtered={source !== null} />

      <section style={{ '--i': 1 } as CSSProperties} className="rise min-w-0 rounded-lg border border-border bg-surface p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{p.table.title}</h2>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted">
            <input type="checkbox" role="switch" checked={hideDust} onChange={(e) => setHideDust(e.target.checked)} className="peer sr-only" />
            <span
              aria-hidden
              className="relative h-5 w-9 rounded-full bg-surface-2 transition-colors peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-primary after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-surface after:transition-transform peer-checked:after:translate-x-4"
            />
            {p.table.hideDust}
          </label>
        </div>
        <CoinTable rows={shown} conns={all} costs={costs} />
        {dust > 0 && <p className="mt-3 text-xs text-muted">{plural(dust, p.table.dustHidden)}</p>}
      </section>

      {adding && <AddCoinDialog coins={coins} onClose={() => setAdding(false)} />}
    </div>
  )
}

/**
 * Сводка одной карточкой (вариант B владельца, 22.12.2026: «одна сводка, доли в таблице»; до этого — карточка стоимости + большое кольцо рядом).
 * Слева: маленькое кольцо долей, одна крупная цифра стоимости, три показателя, лучшая / худшая монета за 24 ч строкой.
 * Справа: график стоимости (от 300px, на широком мониторе ~350px: владелец 24.12.2026 «расширить плашку, сделать больше кольцо и кривую»). Доли каждой монеты — полоской в таблице, легенды кольца нет — без повторов.
 * Ведёшь мышью по графику — крупная цифра показывает стоимость в этой точке, строка над графиком — дату и изменение с начала периода;
 * убрал мышь — цифра возвращается к «сейчас». Подсказки «ведите по графику» больше нет: всё и так видно при наведении.
 */
function ValueCard({
  rows,
  totals,
  realized,
  series,
  range,
  onRange,
  hasEstimate,
  filtered,
}: {
  rows: PortfolioRow[]
  totals: ReturnType<typeof portfolioTotals>
  realized: number | null
  series: SeriesPoint[]
  range: PortfolioRange
  onRange: (r: PortfolioRange) => void
  hasEstimate: boolean
  /** выбран один источник: цифры — по нему, а график — весь портфель (снимки пишутся целиком) */
  filtered: boolean
}) {
  const t = useT()
  const p = t.portfolio
  const k = p.kpi
  const a = p.alloc
  const [scrub, setScrub] = useState<Scrub | null>(null)
  // только мышь: у пальца нет «ушёл с графика», цифра застряла бы на старой точке — на сенсорном экране обычная подсказка у точки
  const mouse = useMediaQuery('(hover: hover) and (pointer: fine)')
  const delta = scrub ? scrub.v - scrub.start : 0
  const m = movers(rows)
  return (
    <section
      data-portfolio-value
      style={{ '--i': 0 } as CSSProperties}
      className="rise grid min-w-0 gap-6 rounded-lg border border-border bg-surface p-4 sm:p-6 xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)] xl:gap-10 2xl:grid-cols-[minmax(0,40rem)_minmax(0,1fr)] min-[1800px]:grid-cols-[minmax(0,44rem)_minmax(0,1fr)]"
    >
      <div className="flex min-w-0 flex-col gap-5 2xl:gap-7">
        <div className="flex min-w-0 items-center gap-4 sm:gap-6">
          <MiniRing rows={rows} />
          <div className="min-w-0">
            <h2 className="text-sm text-muted">{scrub ? (filtered ? p.chart.whole : p.chart.title) : k.value}</h2>
            <p data-hero className="hero-figure mt-1 text-3xl font-semibold sm:text-4xl 2xl:text-5xl min-[1800px]:text-6xl">
              {/* счётчик не размонтируется на время наведения — иначе после него цифра заново набегала бы с нуля */}
              <span className={scrub ? 'hidden' : undefined}>
                <AnimatedNumber value={totals.value} format={formatUsd} />
              </span>
              {scrub && <span data-hero-scrub>{formatUsd(scrub.v)}</span>}
            </p>
            <p data-hero-sub className="mt-1.5 text-sm text-muted">
              {plural(totals.priced, k.coins)}
              {totals.unpriced > 0 && ` · ${fmt(k.noPrice, { n: totals.unpriced })}`}
            </p>
          </div>
        </div>

        {/* три показателя: за 24 ч, прибыль по цене входа, зафиксировано продажами */}
        <dl data-portfolio-kpis className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
          <Stat label={k.change} value={formatPnl(totals.change24Usd)} tone={pnlClass(totals.change24Usd)}>
            <span className={`num ${pnlClass(totals.change24)}`}>{totals.change24 === null ? '—' : signedPct(totals.change24)}</span>
          </Stat>
          <Stat label={k.pnl} value={totals.withCost ? formatPnl(totals.pnl) : '—'} tone={totals.withCost ? pnlClass(totals.pnl) : 'text-muted'}>
            {totals.withCost ? (
              <>
                {totals.pnlPct !== null && <span className={`num ${pnlClass(totals.pnlPct)}`}>{signedPct(totals.pnlPct)}</span>}{' '}
                <span className="whitespace-nowrap">{fmt(k.investedShort, { v: formatUsd(totals.invested) })}</span>
                {totals.withCost < totals.costable && <span className="block">{fmt(k.pnlHint, { n: totals.withCost, total: totals.costable })}</span>}
              </>
            ) : totals.costable === 0 && totals.priced > 0 ? (
              k.pnlStablesOnly
            ) : (
              k.pnlNone
            )}
          </Stat>
          <Stat data-kpi-realized label={k.realized} value={realized === null ? '—' : formatPnl(realized)} tone={realized === null ? 'text-muted' : pnlClass(realized)}>
            {realized === null ? k.realizedNone : k.realizedHint}
          </Stat>
        </dl>

        {/* лучшая и худшая монета за сутки — одной строкой (раньше — внизу карточки кольца) */}
        {(m.best || m.worst) && (
          <dl data-movers className="mt-auto flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-4 text-sm">
            {[
              { row: m.best, label: a.best },
              { row: m.worst, label: a.worst },
            ].map(({ row, label }) =>
              row ? (
                <div key={label} className="flex min-w-0 items-center gap-2">
                  <dt className="text-muted">{label}</dt>
                  <dd className="flex min-w-0 items-center gap-1.5">
                    <CoinIcon symbol={row.symbol} icon={row.coin?.icon} size={18} />
                    <b className="truncate font-semibold">{row.symbol}</b>
                    <span className={`num ${pnlClass(row.change24)}`}>{signedPct((row.change24 ?? 0) / 100)}</span>
                  </dd>
                </div>
              ) : null,
            )}
          </dl>
        )}
      </div>

      <div className="flex min-w-0 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* строка над графиком: при наведении — дата точки и изменение с начала периода; иначе — пояснение про оценку или про «весь портфель» */}
          <p
            data-chart-estimate={hasEstimate && !scrub && !filtered ? '' : undefined}
            data-scrub-line={scrub ? '' : undefined}
            className="min-h-4 min-w-0 flex-1 basis-60 text-xs text-muted"
          >
            {scrub ? (
              <>
                <span className="num text-text">{formatDateTime(new Date(scrub.t).toISOString())}</span>
                {' · '}
                <span className={`num whitespace-nowrap ${pnlClass(delta)}`}>
                  {formatPnl(delta)}
                  {scrub.start > 0 && ` (${signedPct(delta / scrub.start)})`}
                </span>{' '}
                {p.chart.sinceStart}
                {scrub.est && ` · ${p.chart.estimateShort}`}
                {scrub.btc !== null && (
                  <span className="whitespace-nowrap">
                    {' · '}
                    {p.chart.btc}: <span className="num">{formatUsd(scrub.btc)}</span>
                  </span>
                )}
              </>
            ) : filtered ? (
              <span data-chart-whole>{p.chart.wholeNote}</span>
            ) : hasEstimate ? (
              p.chart.estimateNote
            ) : null}
          </p>
          <div role="radiogroup" aria-label={p.chart.rangesLabel} onKeyDown={radioKeys} className="flex rounded-full border border-border bg-surface-2/60 p-0.5">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={range === r}
                tabIndex={range === r ? 0 : -1}
                onClick={() => onRange(r)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors pointer-coarse:py-2 ${range === r ? 'bg-surface text-text shadow-sm' : 'text-muted hover:text-text'}`}
              >
                {p.chart.ranges[r]}
              </button>
            ))}
          </div>
        </div>
        {/* график: 200px на телефоне, 280px на планшете; на xl — от 300px, вровень с левой колонкой */}
        <div data-portfolio-chart className="relative mt-3 h-[200px] sm:h-[280px] xl:h-auto xl:min-h-[300px] xl:flex-1">
          <div className="absolute inset-0">
            {series.length >= 2 ? (
              <Suspense fallback={<Skeleton className="h-full" />}>
                <PortfolioChart points={series} short={range === '24h'} drawKey={range} onScrub={mouse ? setScrub : undefined} />
              </Suspense>
            ) : (
              <p className="grid h-full place-items-center px-6 text-center text-sm text-muted">{p.chart.empty}</p>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

function Stat({
  label,
  value,
  tone,
  children,
  ...rest
}: { label: string; value: string; tone: string; children: ReactNode } & {
  'data-kpi-realized'?: boolean
}) {
  return (
    <div {...rest} className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`num text-lg font-semibold 2xl:text-2xl ${tone}`}>{value}</dd>
      <dd className="text-xs text-muted">{children}</dd>
    </div>
  )
}

const signedPct = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + formatPercent(Math.abs(v), 2)

/**
 * Маленькое кольцо долей в сводке (вариант B): 4 крупные монеты цветом их логотипа + «Другое» серым, без плашек и легенды —
 * доли числом и полоской в таблице. Прорисовывается по кругу, как большое кольцо (.ring-draw).
 * Размер: 208px от 1536px, 160 от 1280, 128 уже (было 88; владелец 24.12.2026: «побольше, чтобы нормально наводиться»), на телефоне 72.
 * Мышь на куске (владелец 24.12.2026) — под кольцом карточка (над ним она уходила бы под верхнее меню): монета, доля, сумма; у «Другого» — какие монеты внутри; остальные куски тише.
 * Кусок ищем по углу (ringSegmentAt): монета на 1 % — это 2 пикселя, точно в неё мышью не попасть.
 */
const MINI = { r: 40, w: 14, gap: 2 }
const MINI_C = 2 * Math.PI * MINI.r
/** сколько монет «Другого» перечислить в карточке */
const MINI_OTHER = 5
function MiniRing({ rows }: { rows: PortfolioRow[] }) {
  const t = useT()
  const a = t.portfolio.alloc
  const maskId = `mini-ring-${useId().replace(/:/g, '')}`
  const [hover, setHover] = useState<string | null>(null)
  const parts = allocation(rows, 4).filter((s, _, all) => all.length === 1 || s.share >= 0.0005)
  if (!parts.length) return null
  const sum = parts.reduce((x, s) => x + s.share, 0) || 1
  const single = parts.length === 1
  let at = 0
  const key = (s: { symbol: string | null }) => s.symbol ?? 'other'
  const name = (s: { symbol: string | null }) => (s.symbol === null ? a.other : s.symbol === 'POLYMARKET' ? t.portfolio.polymarket : s.symbol)
  const on = parts.find((s) => key(s) === hover)
  const inside = on?.symbol === null ? rows.filter((r) => r.value !== null && r.value > 0).slice(4) : []
  // только мышь: у пальца нет «ушёл с кольца»
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return
    const box = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * 108 - 54
    const y = ((e.clientY - box.top) / box.height) * 108 - 54
    const i = Math.abs(Math.hypot(x, y) - MINI.r) > MINI.w / 2 + 4 ? -1 : ringSegmentAt(parts.map((s) => s.share), Math.atan2(y, x) / (2 * Math.PI) + 0.25)
    setHover(i < 0 ? null : key(parts[i]))
  }
  return (
    <div className="relative shrink-0" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <svg
        viewBox="0 0 108 108"
        role="img"
        aria-label={fmt(a.barLabel, { list: parts.map((s) => `${name(s)} ${formatPercent(s.share)}`).join(', ') })}
        data-alloc-donut
        data-hover={on ? key(on) : undefined}
        className="alloc-bar block size-[72px] sm:size-32 xl:size-40 2xl:size-52"
      >
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="108" height="108">
            <circle cx="54" cy="54" r={MINI.r} fill="none" stroke="white" strokeWidth={MINI.w + 4} strokeDasharray={MINI_C} transform="rotate(-90 54 54)" className="ring-draw" style={{ '--ring-len': MINI_C } as CSSProperties} />
          </mask>
        </defs>
        <g mask={`url(#${maskId})`}>
          {parts.map((s, i) => {
            const len = (s.share / sum) * MINI_C
            const start = at
            at += len
            return (
              <circle
                key={key(s)}
                data-seg={key(s)}
                data-on={on === s ? '' : undefined}
                cx="54"
                cy="54"
                r={MINI.r}
                fill="none"
                strokeWidth={MINI.w}
                strokeDasharray={single ? `${MINI_C} 0` : `${Math.max(0.01, len - MINI.gap)} ${MINI_C}`}
                strokeDashoffset={single ? 0 : -(start + MINI.gap / 2)}
                transform="rotate(-90 54 54)"
                className="alloc-seg ring-coin"
                style={ringColor(s.symbol === null ? null : s.color, `var(--color-alloc-${s.symbol === null ? 'other' : i + 1})`)}
              />
            )
          })}
        </g>
      </svg>
      {on && (
        <div aria-hidden data-ring-tip className="pointer-events-none absolute top-full left-0 z-20 mt-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm whitespace-nowrap shadow-lg">
          <p className="flex items-center gap-2">
            {on.symbol === null ? <i className="ring-coin-bg size-2.5 rounded-[3px]" style={ringColor(null, 'var(--color-alloc-other)')} /> : <CoinIcon symbol={on.symbol} icon={rows.find((r) => r.symbol === on.symbol)?.coin?.icon} size={20} />}
            <b className="font-semibold">{name(on)}</b>
            <span className="num ml-2">{formatPercent(on.share)}</span>
            <span className="num text-muted">{formatUsd(on.value)}</span>
          </p>
          {inside.length > 0 && (
            <ul className="mt-2 grid gap-1.5 border-t border-border pt-2 text-xs">
              {inside.slice(0, MINI_OTHER).map((r) => (
                <li key={r.symbol} className="flex items-center gap-2">
                  <CoinIcon symbol={r.symbol} icon={r.coin?.icon} size={16} />
                  <span className="font-medium">{name(r)}</span>
                  <span className="num ml-auto pl-4 text-muted">{formatUsd(r.value)}</span>
                </li>
              ))}
              {inside.length > MINI_OTHER && <li className="text-muted">+ {plural(inside.length - MINI_OTHER, t.portfolio.kpi.coins)}</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** Кольцо долей: viewBox 200×200, радиус средней линии, толщина, зазор между кусками (цвет поверхности), насколько выдвигается кусок под мышью */
const RING = { r: 78, w: 30, gap: 2.4, pop: 6 }
const RING_C = 2 * Math.PI * RING.r
/** viewBox кольца: −10…210 (запас под выдвинутый кусок) */
const RING_VB = { min: -10, size: 220 }
/** плашка монеты «логотип + тикер» у куска от 1,5 % — снаружи кольца, у середины куска (владелец 28.11.2026, образец — его NEAR / VVV / HYPE) */
const RING_CHIP_MIN = 0.015
/** радиус точки, к которой липнет плашка: край кольца + отступ */
const RING_CHIP_R = RING.r + RING.w / 2 + 5
/** наименьшее расстояние между плашками по высоте, % размера кольца (соседние мелкие куски — плашки не налезают) */
const RING_CHIP_GAP = 11
const pct = (v: number) => ((v - RING_VB.min) / RING_VB.size) * 100

/** плашки по бокам кольца: справа — от точки вправо, слева — влево, сверху и снизу — по центру; на одной стороне раздвигаем по высоте */
function placeChips<T extends { mid: number }>(items: T[]): (T & { x: number; y: number; side: 'l' | 'r' | 'c' })[] {
  const placed = items.map((it) => {
    const c = Math.cos(it.mid)
    return { ...it, x: pct(100 + c * RING_CHIP_R), y: pct(100 + Math.sin(it.mid) * RING_CHIP_R), side: (c > 0.3 ? 'r' : c < -0.3 ? 'l' : 'c') as 'l' | 'r' | 'c' }
  })
  for (const side of ['l', 'r', 'c'] as const) {
    const list = placed.filter((p) => p.side === side).sort((a, b) => a.y - b.y)
    for (let i = 1; i < list.length; i++) if (list[i].y - list[i - 1].y < RING_CHIP_GAP) list[i].y = list[i - 1].y + RING_CHIP_GAP
  }
  return placed
}

/** относительная яркость цвета #rrggbb (WCAG) */
function luminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
}

/**
 * Цвет монеты для кольца и легенды (владелец 28.11.2026: «у каждой монеты свой цвет, как у её иконки»): coins.color — из логотипа
 * (prices-worker svgColor). Слишком тёмный на тёмной теме (APE #073183) или слишком светлый на светлой (HYPE #96fce4) — подмешиваем
 * цвет текста (--ring-mix-d / --ring-mix-l, выбирает тема в theme.css), иначе кусок сливается с карточкой.
 * Цвета нет (у XRP логотип чёрно-белый) — шаг фиолетового по месту, «Другое» — серый.
 */
export function ringColor(color: string | null | undefined, fallback: string): CSSProperties {
  const lum = color ? luminance(color) : null
  if (lum === null || !color) return { '--ring-c': fallback, '--ring-mix-d': '0%', '--ring-mix-l': '0%' } as CSSProperties
  const d = lum < 0.04 ? 50 : lum < 0.08 ? 30 : 0
  const l = lum > 0.7 ? 45 : lum > 0.55 ? 25 : 0
  return { '--ring-c': color, '--ring-mix-d': `${d}%`, '--ring-mix-l': `${l}%` } as CSSProperties
}

/**
 * «Из чего состоит» — кольцо с суммой в центре (владелец 28.11.2026: «пай-чарт» вместо полосы; выбрал кольцо из трёх вариантов;
 * образцы 21st.dev — tanstack-charts-center-donut и tanstack-charts-pie-interactive). Скилл dataviz кольцо для долей не любит
 * (углы читаются хуже длины), поэтому доли — и числом в легенде у каждой строки, и в центре кольца при наведении.
 * Куски от большей доли к меньшей по часовой стрелке от 12 часов, между ними зазор цвета карточки; цвет — шаги одного фиолетового
 * (--color-alloc-1…4, «Другое» серым; validate_palette на обеих темах). В центре — стоимость и число монет (набегает).
 * Наведение на кусок или строку легенды: кусок выдвигается наружу, остальные тише, в центре — монета, сумма и доля.
 * Появление: кольцо прорисовывается по кругу (маска stroke-dashoffset, .ring-draw), «уменьшить движение» — сразу целиком.
 * amounts = false — портфель по ссылке со скрытыми суммами: в центре и в легенде только доли.
 */
export function Allocation({ rows, amounts = true }: { rows: PortfolioRow[]; amounts?: boolean }) {
  const t = useT()
  const a = t.portfolio.alloc
  // доли меньше 0,05 % (мелочь вроде SHIB на 0,0001 $, если её показали) — не куском: это пустая щель «0 %»
  const parts = allocation(rows, 4).filter((s, _, all) => all.length === 1 || s.share >= 0.0005)
  const m = movers(rows)
  const [hover, setHover] = useState<string | null>(null)
  // подсветка куска — только от настоящей мыши: на телефоне касание «Другого» эмулировало наведение, и остальные строки оставались приглушены (аудит 04.12.2026)
  const hoverIn = (k: string) => (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse') setHover(k)
  }
  const hoverOut = () => setHover(null)
  // с клавиатуры: фокус на строке легенды = наведение; фокус от касания (не :focus-visible) — не подсвечиваем
  const focusOn = (k: string) => ({
    onFocus: (e: ReactFocusEvent<HTMLElement>) => {
      if (e.currentTarget.matches(':focus-visible')) setHover(k)
    },
    onBlur: hoverOut,
  })
  // «Другое» раскрывается списком монет (владелец 01.12.2026: «что значит другое — заполни его полностью»): те же монеты, что вошли в серый кусок
  const [otherOpen, setOtherOpen] = useState(false)
  const tail = rows.filter((r) => r.value !== null && r.value > 0).slice(4)
  const otherListId = `${useId().replace(/:/g, '')}-other`
  const maskId = `alloc-ring-${useId().replace(/:/g, '')}`
  const key = (s: { symbol: string | null }) => s.symbol ?? 'other'
  const tone = (s: { symbol: string | null }, i: number) => (s.symbol === null ? 'other' : String(i + 1))
  const rest = rows.filter((r) => r.value !== null && r.value > 0).length - (parts.length - (parts.some((s) => s.symbol === null) ? 1 : 0))
  const name = (s: { symbol: string | null }) => (s.symbol === null ? a.other : s.symbol === 'POLYMARKET' ? t.portfolio.polymarket : s.symbol)
  const total = parts.reduce((x, s) => x + s.value, 0)
  const priced = rows.filter((r) => r.value !== null && r.value > 0).length
  // куски: начало и длина по окружности; доли считаем от суммы показанных (после отсечения мелочи), чтобы кольцо замыкалось
  const shareSum = parts.reduce((x, s) => x + s.share, 0) || 1
  let at = 0
  const arcs = parts.map((s, i) => {
    const len = (s.share / shareSum) * RING_C
    const start = at
    at += len
    const mid = ((start + len / 2) / RING_C) * Math.PI * 2 - Math.PI / 2
    const single = parts.length === 1
    return {
      s,
      i,
      mid,
      dash: single ? `${RING_C} 0` : `${Math.max(0.01, len - RING.gap)} ${RING_C}`,
      offset: single ? 0 : -(start + RING.gap / 2),
      dx: single ? 0 : Math.cos(mid) * RING.pop,
      dy: single ? 0 : Math.sin(mid) * RING.pop,
    }
  })
  const colorFor = (s: { symbol: string | null; color: string | null }, i: number) => ringColor(s.symbol === null ? null : s.color, `var(--color-alloc-${tone(s, i)})`)
  const chips = parts.length > 1 ? placeChips(arcs.filter((x) => x.s.symbol !== null && x.s.share / shareSum >= RING_CHIP_MIN)) : []
  const on = hover ? parts.find((s) => key(s) === hover) : undefined
  const onRow = on ? rows.find((r) => r.symbol === on.symbol) : undefined
  return (
    <section data-portfolio-alloc style={{ '--i': 1 } as CSSProperties} className="rise flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-4 sm:p-6">
      <h2 className="text-sm font-semibold">{a.title}</h2>
      {parts.length === 0 ? (
        <p className="text-sm text-muted">{a.empty}</p>
      ) : (
        <>
          <div className="relative mx-auto my-2 aspect-square w-[min(220px,calc(100%-8.5rem))]">
            <svg
              viewBox={`${RING_VB.min} ${RING_VB.min} ${RING_VB.size} ${RING_VB.size}`}
              role="img"
              aria-label={fmt(a.barLabel, {
                list: parts.map((s) => `${name(s)} ${formatPercent(s.share)}`).join(', '),
              })}
              data-alloc-donut
              data-hover={hover ?? undefined}
              className="alloc-bar size-full overflow-visible"
            >
              <defs>
                {/* маска прорисовки: белая дуга бежит по кругу от 12 часов и открывает кольцо */}
                <mask id={maskId} maskUnits="userSpaceOnUse" x={RING_VB.min} y={RING_VB.min} width={RING_VB.size} height={RING_VB.size}>
                  <circle
                    cx="100"
                    cy="100"
                    r={RING.r}
                    fill="none"
                    stroke="white"
                    strokeWidth={RING.w + RING.pop * 2 + 4}
                    strokeDasharray={RING_C}
                    transform="rotate(-90 100 100)"
                    className="ring-draw"
                    style={{ '--ring-len': RING_C } as CSSProperties}
                  />
                </mask>
              </defs>
              <g mask={`url(#${maskId})`}>
                {arcs.map(({ s, i, dash, offset, dx, dy }) => (
                  <g
                    key={key(s)}
                    data-seg={key(s)}
                    data-on={hover === key(s) ? '' : undefined}
                    onPointerEnter={hoverIn(key(s))}
                    onPointerLeave={hoverOut}
                    onClick={s.symbol === null ? () => setOtherOpen((v) => !v) : undefined}
                    className={`alloc-seg ring-seg ${s.symbol === null ? 'cursor-pointer' : ''}`}
                    style={{ transform: hover === key(s) ? `translate(${dx}px, ${dy}px)` : undefined }}
                  >
                    <circle
                      cx="100"
                      cy="100"
                      r={RING.r}
                      fill="none"
                      style={colorFor(s, i)}
                      className="ring-coin"
                      strokeWidth={RING.w}
                      strokeDasharray={dash}
                      strokeDashoffset={offset}
                      transform="rotate(-90 100 100)"
                    />
                  </g>
                ))}
              </g>
            </svg>
            {/* плашки монет у кусков: логотип + тикер; появляются, когда кольцо дорисовалось; наведение — как на кусок */}
            <div className="alloc-legend pointer-events-none absolute inset-0" data-hover={hover ?? undefined}>
              {chips.map(({ s, x, y, side }) => {
                const row = rows.find((r) => r.symbol === s.symbol)
                return (
                  <span
                    key={key(s)}
                    data-ring-chip={key(s)}
                    data-on={hover === key(s) ? '' : undefined}
                    onPointerEnter={hoverIn(key(s))}
                    onPointerLeave={hoverOut}
                    className="alloc-seg ring-chip pointer-events-auto absolute flex items-center gap-1.5 rounded-md border border-transparent bg-surface-2 py-0.5 pr-2 pl-0.5 text-[0.75rem] leading-4 font-semibold whitespace-nowrap data-[on]:border-primary"
                    style={{
                      left: `${x}%`,
                      top: `${y}%`,
                      transform: side === 'r' ? 'translate(0, -50%)' : side === 'l' ? 'translate(-100%, -50%)' : `translate(-50%, ${y < 50 ? '-100%' : '0'})`,
                    }}
                  >
                    <CoinIcon symbol={s.symbol!} icon={row?.coin?.icon} size={18} />
                    {name(s)}
                  </span>
                )
              })}
            </div>
            {/* центр: стоимость и число монет; под мышью поверх — монета, сумма, доля (смена — только прозрачностью: сумма не набегает заново) */}
            <div aria-hidden className="pointer-events-none absolute inset-[26%] grid place-items-center text-center" data-alloc-center>
              <div className={`col-start-1 row-start-1 flex max-w-full flex-col items-center transition-opacity duration-150 ${on ? 'opacity-0' : ''}`}>
                {amounts ? (
                  <AnimatedNumber value={total} format={formatUsd} className="num max-w-full truncate font-display text-lg font-semibold" />
                ) : (
                  <span className="num font-display text-lg font-semibold">100 %</span>
                )}
                <span className="text-xs text-muted">{plural(priced, t.portfolio.kpi.coins)}</span>
              </div>
              {on && (
                <div data-alloc-center-coin className="col-start-1 row-start-1 flex max-w-full flex-col items-center animate-fade-in">
                  {on.symbol === null ? null : <CoinIcon symbol={on.symbol} icon={onRow?.coin?.icon} size={22} />}
                  <b className="mt-1 max-w-full truncate text-sm font-semibold">{name(on)}</b>
                  {amounts && <span className="num text-sm">{formatUsd(on.value)}</span>}
                  <span className="num text-xs text-muted">{formatPercent(on.share)}</span>
                </div>
              )}
            </div>
          </div>

          <ul className="alloc-legend flex flex-col" data-hover={hover ?? undefined}>
            {parts.map((s, i) => {
              const row = rows.find((r) => r.symbol === s.symbol)
              if (s.symbol === null)
                return (
                  <li key="other" data-seg="other" data-on={hover === 'other' ? '' : undefined} className="alloc-seg border-b border-border text-sm last:border-0">
                    <button
                      type="button"
                      data-alloc-other
                      aria-expanded={otherOpen}
                      aria-controls={otherListId}
                      onClick={() => setOtherOpen((v) => !v)}
                      {...focusOn('other')}
                      onPointerEnter={hoverIn('other')}
                      onPointerLeave={hoverOut}
                      className="grid w-full cursor-pointer grid-cols-[10px_24px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-md py-2 text-left transition-colors hover:bg-surface-2/60 focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <i aria-hidden className="ring-coin-bg size-2.5 rounded-[3px]" style={colorFor(s, i)} />
                      {/* вместо пустого кружка — сетка 2 × 2 из логотипов первых монет внутри «Другого» */}
                      <span aria-hidden className="grid size-6 grid-cols-2 gap-px">
                        {/* без логотипа в базе — просто кружок (буквы в 11px не читаются) */}
                        {tail.slice(0, 4).map((r) =>
                          r.coin?.icon ? (
                            <CoinIcon key={r.symbol} symbol={r.symbol} icon={r.coin.icon} size={11} />
                          ) : (
                            <span key={r.symbol} className="size-[11px] rounded-full bg-surface-2 ring-1 ring-border" />
                          ),
                        )}
                      </span>
                      {/* «Другое» и число монет — двумя строками: в одну на 390 / 1440 / 1920 обрезались оба (аудит 04.12.2026) */}
                      <span className="flex min-w-0 flex-col leading-tight">
                        <b className="font-semibold">{name(s)}</b>
                        <span data-other-count className="text-xs text-muted">{plural(rest, t.portfolio.kpi.coins)}</span>
                      </span>
                      <span className="num flex items-center gap-1.5 text-right whitespace-nowrap">
                        {amounts && formatUsd(s.value)}
                        <span data-share className={`${amounts ? 'ml-0.5 text-xs text-muted' : ''} inline-block min-w-[3.25rem] text-right`}>{formatPercent(s.share)}</span>
                        <svg aria-hidden viewBox="0 0 20 20" className={`size-4 text-muted transition-transform duration-200 ${otherOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 8l5 5 5-5" />
                        </svg>
                        <span className="sr-only">{otherOpen ? a.otherHide : a.otherShow}</span>
                      </span>
                    </button>
                    {/* что внутри «Другого»: каждая монета строкой (логотип, тикер, название, сумма, доля); длинный список — со своей прокруткой */}
                    {otherOpen && (
                      <div className="grid animate-rows-open">
                        <ul id={otherListId} data-alloc-other-list className="max-h-72 overflow-y-auto pb-2 pl-[calc(10px+0.625rem)]">
                          {tail.map((r) => (
                            <li
                              key={r.symbol}
                              data-other-coin={r.symbol}
                              onPointerEnter={hoverIn('other')}
                              onPointerLeave={hoverOut}
                              className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-2.5 py-1.5"
                            >
                              <CoinIcon symbol={r.symbol} icon={r.coin?.icon} size={20} />
                              <span className="flex min-w-0 items-baseline gap-2">
                                {/* тикер целиком, обрезается длинное название */}
                                <b className="shrink-0 font-semibold">{r.symbol === 'POLYMARKET' ? t.portfolio.polymarket : r.symbol}</b>
                                <span className="truncate text-xs text-muted">{r.coin?.name ?? ''}</span>
                              </span>
                              <span className="num text-right whitespace-nowrap">
                                {amounts && formatUsd(r.value)}
                                <span className={`${amounts ? 'ml-2 text-xs text-muted' : ''} inline-block min-w-[3.25rem] text-right`}>{formatPercent(r.share)}</span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </li>
                )
              return (
                <li
                  key={key(s)}
                  data-seg={key(s)}
                  data-on={hover === key(s) ? '' : undefined}
                  tabIndex={0}
                  {...focusOn(key(s))}
                  onPointerEnter={hoverIn(key(s))}
                  onPointerLeave={hoverOut}
                  className="alloc-seg grid grid-cols-[10px_24px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-md border-b border-border py-2 text-sm last:border-0 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <i aria-hidden className="ring-coin-bg size-2.5 rounded-[3px]" style={colorFor(s, i)} />
                  {s.symbol === null ? <span aria-hidden className="size-6 rounded-full bg-surface-2" /> : <CoinIcon symbol={s.symbol} icon={row?.coin?.icon} size={24} />}
                  <span className="flex min-w-0 items-baseline gap-2">
                    <b className="truncate font-semibold">{name(s)}</b>
                    <span className="truncate text-xs text-muted">{s.symbol === null ? plural(rest, t.portfolio.kpi.coins) : (row?.coin?.name ?? '')}</span>
                  </span>
                  <span className="num text-right whitespace-nowrap">
                    {amounts && formatUsd(s.value)}
                    <span data-share className={`${amounts ? 'ml-2 text-xs text-muted' : ''} inline-block min-w-[3.25rem] text-right`}>{formatPercent(s.share)}</span>
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}

      {(m.best || m.worst) && (
        <dl className="mt-auto flex flex-col gap-2 border-t border-border pt-4 text-sm">
          {[
            { row: m.best, label: a.best },
            { row: m.worst, label: a.worst },
          ].map(({ row, label }) => (
            <div key={label} className="flex min-w-0 items-center justify-between gap-3">
              <dt className="text-muted">{label}</dt>
              <dd className="flex min-w-0 items-center gap-2">
                {row ? (
                  <>
                    <CoinIcon symbol={row.symbol} icon={row.coin?.icon} size={20} />
                    <b className="truncate">{row.symbol}</b>
                    <span className={`num ${pnlClass(row.change24)}`}>{signedPct((row.change24 ?? 0) / 100)}</span>
                  </>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

/**
 * Мини-график цены за 7 дней (из coins.spark): цвет всей линии — итог недели (владелец 18.11.2026): выросла — цвет плюса, упала — цвет минуса,
 * точка на конце того же цвета. Стейблкоин — ровная серая линия: его копеечные колебания — шум, а не движение цены
 */
export function Spark({ coin }: { coin: Coin | null }) {
  const pts = coin?.spark ?? []
  if (pts.length < 2) return <span className="text-muted">—</span>
  const stable = STABLES.has(coin?.symbol ?? '')
  const lo = Math.min(...pts)
  const hi = Math.max(...pts)
  // размах не меньше 2 % цены: мелкое движение не превращается в «пилу»
  const span = Math.max(hi - lo, ((hi + lo) / 2) * 0.02) || 1
  const base = lo - (span - (hi - lo)) / 2
  const y = (v: number) => (stable ? 12 : 21 - ((v - base) / span) * 18)
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * 66, y(v)] as const)
  const [ex, ey] = xy[xy.length - 1]
  const up = pts[pts.length - 1] >= pts[0]
  const tone = stable ? 'var(--color-muted)' : up ? 'var(--color-up)' : 'var(--color-down)'
  return (
    <svg viewBox="0 0 72 24" data-spark={stable ? 'flat' : up ? 'up' : 'down'} className="inline-block h-6 w-[72px] overflow-visible" aria-hidden>
      <polyline fill="none" stroke={tone} strokeOpacity={stable ? 0.55 : 1} strokeWidth="1.5" strokeLinejoin="round" points={xy.map(([x, v]) => `${x.toFixed(1)},${v.toFixed(1)}`).join(' ')} />
      <circle cx={ex} cy={ey} r={2.75} fill={tone} />
    </svg>
  )
}

/** Откуда монета: биржи (и счета — в подсказке) и «вручную» */
/**
 * Подпись счёта. У Bybit и OKX «spot» — это единый торговый счёт (спот и фьючерсы вместе): в портфель с него идут только монеты,
 * USDT под фьючерсы не считаем (lib/portfolio/balances.ts spotOnlyUnified) — так и пишем в подсказке.
 */
function accountLabel(p: ReturnType<typeof useT>['portfolio'], exchange: string | undefined, account: string): string {
  if (account === 'spot' && (exchange === 'bybit' || exchange === 'okx')) return p.accounts.unified
  return p.accounts[account as keyof typeof p.accounts] ?? account
}

/**
 * Откуда монета — компактно (вариант B): биржа или кошелёк — маленький логотип, счета — в подсказке; «вручную» — без значка
 * (у монет, добавленных руками, раньше в каждой строке была пилюля «Вручную» — шум), только для экранных чтецов и в подсказке.
 */
function Sources({ row, conns }: { row: PortfolioRow; conns: Connection[] }) {
  const t = useT()
  const p = t.portfolio
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {row.sources.map((id) => {
        const c = conns.find((x) => x.id === id)
        const label = id === null ? p.manual : c ? exchangeName(c.exchange, '') : '?'
        const detail = row.holdings
          .filter((h) => h.connection_id === id)
          .map((h) => `${accountLabel(p, c?.exchange, h.account)}: ${formatAmount(h.amount)}${h.note ? ` (${h.note})` : ''}`)
          .join(', ')
        if (id === null || !c)
          return (
            <span key={id ?? 'manual'} className="sr-only">
              {label}
            </span>
          )
        return (
          <span key={id} title={`${label} · ${detail}`} className="inline-flex">
            <ExchangeLogo id={c.exchange} className="size-4 rounded" />
            <span className="sr-only">{label}</span>
          </span>
        )
      })}
    </span>
  )
}

/** Название монеты (Polymarket — «Позиции Polymarket») */
function coinName(row: PortfolioRow, polymarket: string) {
  return row.symbol === 'POLYMARKET' ? polymarket : (row.coin?.name ?? row.symbol)
}

/** название рядом с тикером — только если оно не повторяет тикер («BTC Bitcoin», но не «XRP XRP») */
function extraName(row: PortfolioRow, polymarket: string) {
  const n = coinName(row, polymarket)
  return n.toUpperCase() === row.symbol.toUpperCase() ? '' : n
}

/** мелкие кнопки в таблице монет: на сенсорном экране зона нажатия шире самой кнопки (~44px), вид не меняется */
const TAP = 'relative before:absolute before:-inset-x-1.5 before:-inset-y-3 pointer-fine:before:hidden'

/** Доля монеты полоской цвета её логотипа (вариант B): самая крупная — на всю дорожку, остальные — пропорционально ей */
function ShareBar({ row, max, wide = true }: { row: PortfolioRow; max: number; wide?: boolean }) {
  const t = useT()
  return (
    <span className={`inline-flex items-center justify-end gap-2 ${wide ? '' : 'justify-start'}`}>
      <span aria-hidden className={`h-1.5 overflow-hidden rounded-full bg-surface-2 ${wide ? 'w-16' : 'w-10'}`}>
        <span
          className="ring-coin-bg block h-full origin-left rounded-full"
          style={{ ...ringColor(row.coin?.color, 'var(--color-alloc-2)'), transform: `scaleX(${max > 0 ? Math.min(1, row.share / max) : 0})` }}
        />
      </span>
      <span data-share className={`num text-xs text-muted ${wide ? 'w-11 text-right' : ''}`}>
        {formatPercent(row.share)}
        <span className="sr-only"> {t.portfolio.table.shareCol}</span>
      </span>
    </span>
  )
}

function CoinTable({ rows, conns, costs }: { rows: PortfolioRow[]; conns: Connection[]; costs: Record<string, number> }) {
  const t = useT()
  const p = t.portfolio
  const c = p.table
  const wide = useMediaQuery('(min-width: 1024px)')
  const [editing, setEditing] = useState<string | null>(null)
  const [removing, setRemoving] = useState<PortfolioRow | null>(null)
  // телефон: какая строка раскрыта (цена, средняя цена, прибыль, откуда)
  const [open, setOpen] = useState<string | null>(null)
  // null — как пришли (по стоимости, крупные сверху)
  const [sort, setSort] = useState<CoinSort | null>(null)
  const del = useDeleteManual()
  const maxShare = Math.max(0, ...rows.map((r) => r.share))

  // откуда цена входа — в подсказке (раньше — второй строкой «вручную / по сделкам» под каждой ценой)
  const avgTitle = (r: PortfolioRow) =>
    r.avgSource === 'trades' && r.covered !== null && r.covered < 0.995
      ? `${c.avgFrom.trades} · ${fmt(c.covered, { p: formatPercent(r.covered, 0) })}`
      : r.avgSource === 'stable'
        ? c.stable
        : r.avgSource
          ? c.avgFrom[r.avgSource]
          : undefined
  const avgCell = (r: PortfolioRow) =>
    editing === r.symbol ? (
      <CostEditor symbol={r.symbol} initial={costs[r.symbol] ?? null} onDone={() => setEditing(null)} />
    ) : r.value === null && r.price === null && r.symbol === 'POLYMARKET' ? (
      <span className="text-muted">—</span>
    ) : (
      <button
        type="button"
        data-avg-source={r.avgSource ?? 'none'}
        onClick={() => setEditing(r.symbol)}
        title={avgTitle(r)}
        className={`${TAP} num rounded-md px-1.5 py-0.5 transition-colors hover:bg-surface-2 ${r.avgPrice === null ? 'text-primary-ink' : r.avgSource === 'stable' ? 'text-muted' : ''}`}
      >
        {r.avgPrice === null ? c.setAvg : formatUsdPrice(r.avgPrice)}
      </button>
    )

  const pnlCell = (r: PortfolioRow) =>
    r.pnl === null ? (
      <span className="text-muted">—</span>
    ) : (
      <span className="whitespace-nowrap" title={r.invested === null ? undefined : fmt(c.investedTitle, { v: formatUsd(r.invested) })}>
        <span className={`num ${pnlClass(r.pnl)}`}>{formatPnl(r.pnl)}</span>
        {r.pnlPct !== null && <span className={`num ml-1.5 text-xs ${pnlClass(r.pnlPct)}`}>{signedPct(r.pnlPct)}</span>}
      </span>
    )

  // «Удалить» — только у монет, добавленных руками; на компьютере видно при наведении на строку (не шумит в каждой строке)
  const removeBtn = (r: PortfolioRow, hover = true) =>
    r.sources.includes(null) ? (
      <button
        type="button"
        onClick={() => setRemoving(r)}
        aria-label={`${c.remove} ${r.symbol}`}
        title={c.remove}
        className={`${TAP} rounded-md p-1 text-muted transition-opacity hover:bg-surface-2 hover:text-down focus-visible:opacity-100 ${hover ? 'pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100' : ''}`}
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
        </svg>
      </button>
    ) : null

  const confirm = (
    <ConfirmDialog
      open={removing !== null}
      title={fmt(c.removeTitle, { symbol: removing?.symbol ?? '' })}
      confirm={c.remove}
      cancel={p.dialog.cancel}
      loading={del.isPending}
      onConfirm={async () => {
        try {
          for (const h of removing?.holdings.filter((x) => x.connection_id === null) ?? []) await del.mutateAsync(h.id)
          setRemoving(null)
        } catch {
          // окно остаётся открытым, причина — в нём (del.error)
        }
      }}
      onClose={() => {
        setRemoving(null)
        del.reset()
      }}
    >
      <p className="text-sm text-muted">{c.removeText}</p>
      <FormError message={del.error ? dbErrorMessage(del.error, t) : null} />
    </ConfirmDialog>
  )

  const priceText = (r: PortfolioRow) =>
    r.price === null ? (
      <span className="text-xs text-muted" title={r.symbol === 'POLYMARKET' ? undefined : c.noPriceHint}>
        {r.symbol === 'POLYMARKET' ? '—' : c.noPrice}
      </span>
    ) : (
      <span className="whitespace-nowrap">
        <span className="num">{formatUsdPrice(r.price)}</span>
        {r.change24 !== null && <span className={`num ml-1.5 text-xs ${pnlClass(r.change24)}`}>{signedPct(r.change24 / 100)}</span>}
      </span>
    )

  // телефон и планшет: строка как в приложениях бирж (значок, тикер и доля слева, стоимость и 24 ч справа); нажатие раскрывает подробности
  if (!wide)
    return (
      <>
        <ul data-portfolio-cards className="mt-2 divide-y divide-border">
          {rows.map((r) => {
            const isOpen = open === r.symbol
            const id = `coin-${r.symbol}`
            return (
              <li key={r.symbol} data-coin={r.symbol}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={id}
                  aria-label={fmt(c.details, { symbol: r.symbol })}
                  onClick={() => setOpen(isOpen ? null : r.symbol)}
                  className="flex min-h-14 w-full items-center gap-3 py-2 text-left"
                >
                  <CoinIcon symbol={r.symbol} icon={r.coin?.icon} size={32} />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <b className="shrink-0 font-semibold">{r.symbol}</b>
                      <span className="truncate text-xs text-muted">{extraName(r, p.polymarket)}</span>
                      <Sources row={r} conns={conns} />
                    </span>
                    <ShareBar row={r} max={maxShare} wide={false} />
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    <span className="num font-semibold">{r.value === null ? c.noPrice : formatUsd(r.value)}</span>
                    <span className={`num text-xs ${r.change24 === null ? 'text-muted' : pnlClass(r.change24)}`}>
                      {r.change24 === null ? (r.symbol === 'POLYMARKET' ? '' : `${formatAmount(r.amount)} ${r.symbol}`) : signedPct(r.change24 / 100)}
                    </span>
                  </span>
                </button>
                {isOpen && (
                  <div id={id} className="grid animate-rows-open">
                    <div className="flex flex-col gap-3 pb-3 pl-11">
                      <dl className="grid grid-cols-3 gap-x-3 text-xs">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <dt className="text-muted">{c.price}</dt>
                          <dd className="num">{r.price === null ? <span className="text-muted">—</span> : formatUsdPrice(r.price)}</dd>
                          {r.symbol !== 'POLYMARKET' && <dd className="num text-muted">{`${formatAmount(r.amount)} ${r.symbol}`}</dd>}
                        </div>
                        <div className="flex min-w-0 flex-col items-start gap-0.5">
                          <dt className="text-muted">{c.avg}</dt>
                          <dd className="-ml-1.5">{avgCell(r)}</dd>
                        </div>
                        <div className="flex min-w-0 flex-col items-end gap-0.5 text-right">
                          <dt className="text-muted">{c.pnl}</dt>
                          <dd className={`num ${r.pnl === null ? 'text-muted' : pnlClass(r.pnl)}`}>{r.pnl === null ? '—' : formatPnl(r.pnl)}</dd>
                          {r.pnlPct !== null && <dd className={`num ${pnlClass(r.pnlPct)}`}>{signedPct(r.pnlPct)}</dd>}
                        </div>
                      </dl>
                      <div className="flex items-center justify-between gap-2 text-xs text-muted">
                        <span className="min-w-0 truncate">
                          {c.where}: {r.sources.map((s) => (s === null ? p.manual : exchangeName(conns.find((x) => x.id === s)?.exchange ?? '', '?'))).join(', ')}
                          {r.invested !== null && ` · ${fmt(c.investedTitle, { v: formatUsd(r.invested) })}`}
                        </span>
                        {removeBtn(r, false)}
                      </div>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {confirm}
      </>
    )

  const th = 'px-3 py-2 text-right text-xs font-semibold whitespace-nowrap text-muted'
  const thLeft = 'px-3 py-2 text-left text-xs font-semibold whitespace-nowrap text-muted'
  // заголовок-кнопка сортировки — как в списке сделок (aria-sort, ▲▼); повторный клик меняет направление
  const sortTh = (key: CoinSortKey, label: string, left = false) => {
    const active = sort?.key === key
    return (
      <th aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={left ? thLeft : th}>
        <button
          type="button"
          data-sort={key}
          onClick={() => setSort(active ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'coin' ? 'asc' : 'desc' })}
          aria-label={fmt(t.trades.sort.by, { col: label })}
          className={`group -my-1 inline-flex items-center gap-1 whitespace-nowrap py-1 transition-colors hover:text-text ${active ? 'text-text' : ''}`}
        >
          {label}
          <span aria-hidden className={`text-xs leading-none ${active ? '' : 'opacity-0 group-hover:opacity-40'}`}>
            {active && sort.dir === 'asc' ? '▲' : '▼'}
          </span>
        </button>
      </th>
    )
  }
  const shown = sort ? sortCoinRows(rows, sort) : rows
  // компьютер: строки в одну линию (~44px вместо 67), «Вложено» — в подсказке у прибыли, «Где» — логотип у тикера, доля — полоской
  return (
    <div className="relative mt-2 overflow-x-auto">
      <table data-portfolio-table className="w-full min-w-[900px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-border">
            {sortTh('coin', c.coin, true)}
            {sortTh('change', c.price)}
            <th className={th}>{c.week}</th>
            <th className={th}>{c.avg}</th>
            {sortTh('pnl', c.pnl)}
            {sortTh('value', c.holdings)}
            <th className={th}>{c.shareCol}</th>
            <th className="w-8" aria-hidden />
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.symbol} data-coin={r.symbol} className="group border-b border-border last:border-0 hover:bg-surface-2/40">
              <td className="px-3 py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <CoinIcon symbol={r.symbol} icon={r.coin?.icon} size={24} />
                  <b className="shrink-0 font-semibold">{r.symbol}</b>
                  <span className="max-w-44 truncate text-xs text-muted">{extraName(r, p.polymarket)}</span>
                  <Sources row={r} conns={conns} />
                </div>
              </td>
              <td className="px-3 py-2 text-right">{priceText(r)}</td>
              <td className="px-3 py-2 text-right">
                <Spark coin={r.coin} />
              </td>
              <td className="px-3 py-2 text-right">{avgCell(r)}</td>
              <td className="px-3 py-2 text-right">{pnlCell(r)}</td>
              <td className="px-3 py-2 text-right whitespace-nowrap">
                <span className="num font-semibold">{r.value === null ? '—' : formatUsd(r.value)}</span>
                {r.symbol !== 'POLYMARKET' && <span className="num ml-1.5 text-xs text-muted">{formatAmount(r.amount)}</span>}
              </td>
              <td className="px-3 py-2 text-right">
                <ShareBar row={r} max={maxShare} />
              </td>
              <td className="py-2 pr-2 text-right">{removeBtn(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {confirm}
    </div>
  )
}

/** Цена входа: поле прямо в ячейке («Сохранить» / «Убрать», Esc — отмена) */
function CostEditor({ symbol, initial, onDone }: { symbol: string; initial: number | null; onDone: () => void }) {
  const t = useT()
  const c = t.portfolio.table
  const set = useSetCost()
  const [value, setValue] = useState(initial === null ? '' : String(initial))
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const num = parseDecimal(value)
  // не сохранилось — поле остаётся открытым с введённым числом, ошибка под ним
  const save = (avgPrice: number | null) => set.mutate({ symbol, avgPrice }, { onSuccess: onDone })
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (num !== null && num > 0) save(num)
      }}
      onKeyDown={(e) => e.key === 'Escape' && onDone()}
      className="inline-flex flex-wrap items-center justify-end gap-1"
    >
      <input
        ref={ref}
        inputMode="decimal"
        aria-label={fmt(c.avgLabel, { symbol })}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="num w-24 rounded-md border border-border bg-surface-2 px-2 py-1 text-right text-sm field-focus"
      />
      <button type="submit" disabled={num === null || num <= 0 || set.isPending} className="rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-surface-2 disabled:opacity-50">
        {c.save}
      </button>
      {initial !== null && (
        <button
          type="button"
          disabled={set.isPending}
          onClick={() => save(null)}
          className="rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-2 disabled:opacity-50"
        >
          {c.clear}
        </button>
      )}
      {set.error && (
        <p role="alert" className="w-full max-w-56 text-right text-xs whitespace-normal text-down">
          {dbErrorMessage(set.error, t)}
        </p>
      )}
    </form>
  )
}

/** Добавить монету вручную: поиск по 500 крупнейшим (символ или название), количество, где лежит */
function AddCoinDialog({ coins, onClose }: { coins: Coin[]; onClose: () => void }) {
  const t = useT()
  const d = t.portfolio.dialog
  const ref = useRef<HTMLDialogElement>(null)
  const add = useAddManual()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<Coin | null>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
  }, [])
  const q = query.trim().toLowerCase()
  const found = q ? coins.filter((c) => c.symbol.toLowerCase().startsWith(q) || c.name.toLowerCase().includes(q)).slice(0, 8) : coins.slice(0, 8)
  const qty = parseDecimal(amount)
  const close = () => ref.current?.close()
  return (
    <dialog
      ref={ref}
      data-add-coin
      aria-labelledby="add-coin-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && close()}
      className="day-sheet mx-0 mt-auto mb-0 max-h-[88dvh] w-full max-w-none rounded-t-2xl border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-bg/60 md:m-auto md:max-w-md md:rounded-2xl"
    >
      <form
        className="flex flex-col gap-4 p-5"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!picked || qty === null || qty <= 0) return
          await add.mutateAsync({ symbol: picked.symbol, amount: qty, note: note.trim() || null })
          close()
        }}
      >
        <h2 id="add-coin-title" className="text-lg font-semibold">
          {d.title}
        </h2>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">{d.coin}</span>
          <input
            value={picked ? `${picked.symbol} · ${picked.name}` : query}
            onChange={(e) => {
              setPicked(null)
              setQuery(e.target.value)
            }}
            placeholder={d.search}
            className="rounded-lg border border-border bg-surface-2 px-3 py-2 field-focus"
          />
        </label>
        {!picked && (
          <ul className="-mt-2 flex max-h-56 flex-col overflow-y-auto rounded-lg border border-border">
            {found.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => setPicked(c)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2">
                  <CoinIcon symbol={c.symbol} icon={c.icon} size={24} />
                  <b>{c.symbol}</b>
                  <span className="truncate text-muted">{c.name}</span>
                  <span className="num ml-auto text-xs text-muted">{c.price === null ? '' : formatUsdPrice(c.price)}</span>
                </button>
              </li>
            ))}
            {found.length === 0 && <li className="px-3 py-2 text-sm text-muted">{d.notFound}</li>}
          </ul>
        )}
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">{d.amount}</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="num rounded-lg border border-border bg-surface-2 px-3 py-2 field-focus" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">{d.note}</span>
          <input maxLength={100} value={note} onChange={(e) => setNote(e.target.value)} placeholder={d.notePlaceholder} className="rounded-lg border border-border bg-surface-2 px-3 py-2 field-focus" />
        </label>
        {add.error && <p className="text-sm text-down">{dbErrorMessage(add.error, t)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={close}>
            {d.cancel}
          </Button>
          <Button type="submit" loading={add.isPending} disabled={!picked || qty === null || qty <= 0}>
            {d.save}
          </Button>
        </div>
        {!picked && query && <p className="text-xs text-muted">{d.pick}</p>}
      </form>
    </dialog>
  )
}

function EmptyState({ basic, onAdd }: { basic: boolean; onAdd: () => void }) {
  const t = useT()
  const e = t.portfolio.empty
  return (
    <section data-portfolio-empty className="rise flex flex-col items-start gap-4 rounded-lg border border-border bg-surface p-6 sm:p-8">
      <h1 className="text-xl font-semibold">{e.title}</h1>
      <p className="max-w-2xl text-sm text-muted">{e.text}</p>
      <div className="flex flex-wrap gap-2">
        <Link to="/import" className="inline-flex items-center rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-on-primary hover:bg-primary-hover">
          {e.connect}
        </Link>
        <Button variant="secondary" onClick={onAdd}>
          {e.add}
        </Button>
      </div>
      {basic && <UpgradeLine text={t.portfolio.upgrade} />}
    </section>
  )
}

function PortfolioSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-[2200px] flex-col gap-4">
      <Skeleton className="h-10 w-48" />
      {/* карточка-сводка той же высоты, что настоящая, — таблица под ней не прыгает */}
      <Skeleton className="h-[34rem] sm:h-[43rem] xl:h-96 2xl:h-[27.5rem]" />
      <Skeleton className="h-96" />
    </div>
  )
}
