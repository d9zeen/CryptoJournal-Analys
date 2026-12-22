/**
 * «Итоги месяца» (владелец 12.12.2026): кнопка в шапке «Статистики» справа от заголовка; в первые дни месяца
 * окно с выжимкой прошлого месяца открывается само — один раз (localStorage). На телефоне не показываем (владелец).
 * Внутри — вариант A владельца: результат и кривая, сделки / винрейт / PF / дни, «Что сработало», «Во что обошлось», вывод.
 * Basic — итог и одна ошибка, остальное — Pro / Pro Plus (UpgradeLine).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fmt, plural, useT } from '@/i18n'
import { useTrades } from '@/features/trades/api'
import { useList, useUsage } from '@/features/settings/api'
import { useTimeZone } from '@/lib/useTimeZone'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { zonedMidnight, zonedParts } from '@/lib/tz'
import { dtf, formatPercent, formatPnl, formatRatio, pnlClass } from '@/lib/format'
import { intlLocale } from '@/lib/locale'
import { closedTrades } from '@/lib/calc/stats'
import { lastFullMonth, monthDays, monthOf, monthRecap, nextMonth, prevMonth, type MonthRecap, type RecapDay, type RecapTrade } from '@/lib/calc/recap'
import { prefersReducedMotion } from '@/lib/motion'
import { RecapIntro } from './RecapIntro'
import { Button } from '@/components/ui/Button'
import { UpgradeLine } from '@/components/UpgradeLine'
import { CoinChip } from '@/features/portfolio/CoinChip'

const SEEN_KEY = 'cj-recap-seen'
/** месяц, заставку которого уже показали (полный показ — один раз на месяц, потом — кнопкой «Заставка») */
const INTRO_KEY = 'cj-recap-intro'
/** до какого числа окно открывается само (зашёл позже — только по кнопке) */
const AUTO_UNTIL_DAY = 10

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, month: string) => {
  try {
    localStorage.setItem(key, month)
  } catch {
    /* приватный режим — окно / заставка покажутся ещё раз, не страшно */
  }
}
const readSeen = () => read(SEEN_KEY)
const writeSeen = (month: string) => write(SEEN_KEY, month)

/** Сделки месяца и двух прошлых (сравнение + сделки, открытые раньше и закрытые в этом месяце) */
function useRecap(month: string, enabled: boolean): { recap: MonthRecap | null; curve: number[]; days: RecapDay[]; loading: boolean } {
  const tz = useTimeZone()
  const range = useMemo(
    () => ({ from: zonedMidnight(`${prevMonth(prevMonth(month))}-01`, tz).toISOString(), to: zonedMidnight(`${nextMonth(month)}-01`, tz).toISOString() }),
    [month, tz],
  )
  const { data, isLoading } = useTrades(range, enabled)
  return useMemo(() => {
    const noStop = new Set((data ?? []).filter((tr) => tr.stop_loss === null).map((tr) => tr.id))
    const closed: RecapTrade[] = closedTrades((data ?? []).map((tr) => ({ ...tr, tagIds: tr.trade_mistakes.map((m) => m.tag_id) }))).map((tr) => ({
      ...tr,
      hasStop: !noStop.has(tr.id),
    }))
    let cum = 0
    const curve = [0, ...closed.filter((tr) => monthOf(tr.exit_at, tz) === month).map((tr) => (cum += tr.pnl))]
    return { recap: monthRecap(closed, month, tz), curve, days: monthDays(closed, month, tz), loading: isLoading }
  }, [data, isLoading, month, tz])
}

/** Кнопка в шапке «Статистики» + окно. Само открывается 1–10 числа, если итоги прошлого месяца ещё не видел */
export function RecapButton() {
  const t = useT()
  const tz = useTimeZone()
  const desktop = useMediaQuery('(min-width: 768px)')
  const today = zonedParts(new Date().toISOString(), tz).date
  const last = lastFullMonth(today)
  const [open, setOpen] = useState(false)
  // итоги этого месяца ещё не открывали — кнопка светится
  const [fresh, setFresh] = useState(() => readSeen() !== last)
  const { recap, loading } = useRecap(last, desktop)
  const show = () => {
    writeSeen(last)
    setFresh(false)
    setOpen(true)
  }

  useEffect(() => {
    if (!desktop || loading || !recap) return
    if (Number(today.slice(8, 10)) > AUTO_UNTIL_DAY || readSeen() === last) return
    show()
  }, [desktop, loading, recap, today, last])

  if (!desktop) return null
  return (
    <>
      <button
        type="button"
        data-recap-button
        data-fresh={fresh && recap ? '' : undefined}
        onClick={show}
        className={`${fresh && recap ? 'recap-fresh ' : ''}rise inline-flex h-9 items-center gap-2 rounded-full border border-border bg-surface px-3.5 text-sm font-medium text-text transition-colors hover:border-primary [--i:1]`}
      >
        <span>{t.recap.titles[Number(last.slice(5, 7)) - 1]}</span>
        {recap && <span className={`num font-semibold ${pnlClass(recap.summary.totalPnl)}`}>{formatPnl(recap.summary.totalPnl)}</span>}
        <span aria-hidden className="text-muted">
          →
        </span>
      </button>
      {open && <RecapDialog initial={last} current={today.slice(0, 7)} onClose={() => setOpen(false)} />}
    </>
  )
}

function RecapDialog({ initial, current, onClose }: { initial: string; current: string; onClose: () => void }) {
  const t = useT()
  const r = t.recap
  const ref = useRef<HTMLDialogElement>(null)
  const [month, setMonth] = useState(initial)
  const { recap, curve, days, loading } = useRecap(month, true)
  // заставка: первый раз за месяц — сама, потом — кнопкой «Заставка»; «уменьшить движение» — без неё
  const [intro, setIntro] = useState(() => !prefersReducedMotion() && read(INTRO_KEY) !== initial)
  // после заставки итоги проявляются по очереди (rise), без неё — сразу
  const [afterIntro, setAfterIntro] = useState(false)
  const playing = intro && (loading || !!recap)
  useEffect(() => {
    if (intro && !loading && !recap) setIntro(false)
    if (intro && recap) write(INTRO_KEY, month)
  }, [intro, loading, recap, month])
  const endedAt = useRef(0)
  const endIntro = () => {
    endedAt.current = performance.now()
    setIntro(false)
    setAfterIntro(true)
  }
  const { data: usage } = useUsage()
  const full = usage ? usage.plan !== 'free' : true
  const { data: setups = [] } = useList('setups')
  const { data: tags = [] } = useList('mistake_tags')
  const { data: emotions = [] } = useList('emotions')
  const name = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? t.dashboard.tables.deleted

  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
    const opener = document.activeElement
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  const mi = Number(month.slice(5, 7)) - 1
  const day = (date: string) => dtf(intlLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
  const trades = (n: number) => plural(n, r.tradesN)

  if (playing)
    return (
      <dialog
        ref={ref}
        data-recap
        data-recap-playing
        onClose={(e) => e.target === e.currentTarget && onClose()}
        onCancel={(e) => {
          e.preventDefault()
          endIntro()
        }}
        aria-labelledby="recap-title"
        className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-text backdrop:bg-transparent"
      >
        {recap ? (
          <RecapIntro
            month={month}
            days={days}
            prevPnl={recap.prev ? recap.prev.pnl : null}
            prevLabel={t.dashboard.kpi.vs.month[Number(prevMonth(month).slice(5, 7)) - 1]}
            kpis={[
              { label: r.trades, value: String(recap.summary.closed) },
              { label: r.winrate, value: formatPercent(recap.summary.winrate, 0) },
              { label: r.pf, value: formatRatio(recap.summary.profitFactor) },
              { label: r.days, value: String(recap.tradedDays) },
            ]}
            onDone={endIntro}
          />
        ) : (
          <div className="ri-veil absolute inset-0 bg-bg/92 backdrop-blur-md" />
        )}
      </dialog>
    )

  const rise = (i: number) => (afterIntro ? { className: 'rise', style: { ['--i' as string]: i } } : {})

  return (
    <dialog
      ref={ref}
      data-recap
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => e.target === ref.current && performance.now() - endedAt.current > 500 && ref.current.close()}
      aria-labelledby="recap-title"
      className="m-auto max-h-[90vh] w-[min(1120px,calc(100%-32px))] overflow-y-auto rounded-2xl border border-border bg-surface p-6 text-text shadow-2xl backdrop:bg-bg/70"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2">
          <Button variant="secondary" aria-label={r.prev} onClick={() => setMonth(prevMonth(month))}>
            ‹
          </Button>
          <div>
            <h2 id="recap-title" className="text-xl font-semibold">
              {r.titles[mi]} <span className="num text-muted">{month.slice(0, 4)}</span>
            </h2>
            {month === current && <p className="text-xs text-muted">{r.current}</p>}
          </div>
          <Button variant="secondary" aria-label={r.next} disabled={month >= current} onClick={() => setMonth(nextMonth(month))}>
            ›
          </Button>
        </div>
        <div className="flex gap-2">
          {recap && !prefersReducedMotion() && (
            <Button variant="secondary" data-recap-replay onClick={() => setIntro(true)}>
              {r.replay}
            </Button>
          )}
          <Button variant="secondary" autoFocus onClick={() => ref.current?.close()}>
            {r.close}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="skeleton mt-6 h-72 rounded-xl" />
      ) : !recap ? (
        <p data-recap-empty className="mt-8 mb-4 text-center text-muted">
          {r.empty}
        </p>
      ) : (
        <>
          <div className="mt-5 grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <section aria-label={r.result} {...rise(0)}>
              <p className="text-xs text-muted">{r.result}</p>
              <p data-recap-total className={`num text-4xl font-bold tracking-tight ${pnlClass(recap.summary.totalPnl)}`}>
                {formatPnl(recap.summary.totalPnl)}
              </p>
              {recap.prev && (
                <p className={`num text-sm ${pnlClass(recap.summary.totalPnl - recap.prev.pnl)}`}>
                  {recap.summary.totalPnl >= recap.prev.pnl ? '▲' : '▼'} {formatPnl(recap.summary.totalPnl - recap.prev.pnl)}{' '}
                  {t.dashboard.kpi.vs.month[Number(prevMonth(month).slice(5, 7)) - 1]}
                </p>
              )}
              <dl className="mt-4 flex flex-wrap gap-x-7 gap-y-3">
                <Kpi label={r.trades} value={String(recap.summary.closed)} />
                <Kpi label={r.winrate} value={formatPercent(recap.summary.winrate, 0)} />
                <Kpi label={r.pf} value={formatRatio(recap.summary.profitFactor)} />
                <Kpi label={r.days} value={String(recap.tradedDays)} />
              </dl>
              <Curve points={curve} />
            </section>

            {full ? (
              <section aria-label={r.good} {...rise(1)}>
                <h3 className="mb-1 text-xs font-bold tracking-wide text-profit uppercase">{r.good}</h3>
                <Line label={r.bestTrade}>
                  {recap.bestTrade ? (
                    <>
                      <CoinChip symbol={recap.bestTrade.symbol} size="xs" /> · <Money v={recap.bestTrade.pnl} />
                    </>
                  ) : (
                    r.none
                  )}
                </Line>
                <Line label={r.bestDay}>
                  {recap.bestDay ? (
                    <>
                      {day(recap.bestDay.date)} · <Money v={recap.bestDay.pnl} />
                    </>
                  ) : (
                    r.none
                  )}
                </Line>
                <Line label={r.bestSetup}>
                  {recap.topSetup ? (
                    <>
                      {name(setups, recap.topSetup.key)} · <Money v={recap.topSetup.pnl} />
                    </>
                  ) : (
                    r.none
                  )}
                </Line>
                <Line label={r.bestPair}>
                  {recap.bestPair ? (
                    <>
                      <CoinChip symbol={recap.bestPair.key} size="xs" /> · <Money v={recap.bestPair.pnl} />
                    </>
                  ) : (
                    r.none
                  )}
                </Line>
                <Line label={r.winStreak}>
                  {recap.winStreak && recap.winStreak.len > 1 ? (
                    <>
                      {fmt(r.inRow, { n: recap.winStreak.len })} · <Money v={recap.winStreak.pnl} />
                    </>
                  ) : (
                    r.none
                  )}
                </Line>
                <Line label={r.sides}>
                  <Money v={recap.sides[0].pnl} /> / <Money v={recap.sides[1].pnl} />
                </Line>
              </section>
            ) : (
              <section className="flex items-center">
                <UpgradeLine text={r.upgrade} />
              </section>
            )}

            <section aria-label={r.bad} {...rise(2)}>
              <h3 className="mb-1 text-xs font-bold tracking-wide text-loss uppercase">{r.bad}</h3>
              <Line label={r.costlyMistake}>
                {recap.mistake ? (
                  <>
                    {name(tags, recap.mistake.key)} · <Money v={recap.mistake.lossSum} />
                  </>
                ) : (
                  r.none
                )}
              </Line>
              {full && (
                <>
                  <Line label={r.frequentMistake}>{recap.frequentMistake ? `${name(tags, recap.frequentMistake.key)} · ${trades(recap.frequentMistake.count)}` : r.none}</Line>
                  <Line label={r.noStop}>
                    {recap.noStop.count ? (
                      <>
                        {trades(recap.noStop.count)} · <Money v={recap.noStop.loss} />
                      </>
                    ) : (
                      r.none
                    )}
                  </Line>
                  <Line label={r.worstDay}>
                    {recap.worstDay ? (
                      <>
                        {day(recap.worstDay.date)} · <Money v={recap.worstDay.pnl} />
                      </>
                    ) : (
                      r.none
                    )}
                  </Line>
                  <Line label={r.lossStreak}>
                    {recap.lossStreak && recap.lossStreak.len > 1 ? (
                      <>
                        {fmt(r.inRow, { n: recap.lossStreak.len })} · <Money v={recap.lossStreak.pnl} />
                      </>
                    ) : (
                      r.none
                    )}
                  </Line>
                  <Line label={r.emotion}>
                    {recap.worstEmotion ? (
                      <>
                        {name(emotions, recap.worstEmotion.key)} · <Money v={recap.worstEmotion.pnl} />
                      </>
                    ) : (
                      r.none
                    )}
                  </Line>
                </>
              )}
            </section>
          </div>

          {recap.insight && (
            <p data-recap-insight className="mt-6 rounded-xl border border-primary/30 bg-primary/8 px-4 py-3 text-sm">
              <span aria-hidden>→ </span>
              {recap.insight.kind === 'mistake'
                ? fmt(r.insight.mistake, { name: name(tags, recap.insight.key), amount: formatPnl(recap.insight.amount).replace(/^\+/, '') })
                : recap.insight.kind === 'noStop'
                  ? fmt(r.insight.noStop, { amount: formatPnl(recap.insight.amount).replace(/^\+/, '') })
                  : recap.insight.kind === 'setup'
                    ? fmt(r.insight.setup, { name: name(setups, recap.insight.key), pnl: formatPnl(recap.insight.pnl) })
                    : fmt(r.insight.side, { side: recap.insight.side === 'long' ? 'Long' : 'Short', pnl: formatPnl(recap.insight.pnl) })}
            </p>
          )}
        </>
      )}
    </dialog>
  )
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num text-lg font-bold">{value}</dd>
    </div>
  )
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-recap-line className="flex items-baseline justify-between gap-3 border-t border-border py-2 text-sm first-of-type:border-t-0">
      <span className="shrink-0 text-muted">{label}</span>
      <span className="num inline-flex min-w-0 flex-wrap items-center justify-end gap-x-1.5 text-right font-semibold">{children}</span>
    </div>
  )
}

const Money = ({ v }: { v: number }) => <span className={pnlClass(v)}>{formatPnl(v)}</span>

/** Кривая PnL месяца — одна фиолетовая линия с заливкой, как кривая капитала (без осей) */
function Curve({ points }: { points: number[] }) {
  if (points.length < 2) return null
  const W = 300
  const H = 80
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min || 1
  const xy = points.map((v, i) => `${((i / (points.length - 1)) * W).toFixed(1)} ${(H - 4 - ((v - min) / span) * (H - 8)).toFixed(1)}`)
  const line = `M${xy.join(' L')}`
  return (
    <svg data-recap-curve viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-5 h-24 w-full" aria-hidden>
      <defs>
        <linearGradient id="recap-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-primary)" stopOpacity="0.18" />
          <stop offset="1" stopColor="var(--color-primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${W} ${H} L0 ${H}Z`} fill="url(#recap-fill)" />
      <path d={line} fill="none" stroke="var(--color-primary)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
