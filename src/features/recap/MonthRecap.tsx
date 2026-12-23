/**
 * «Итоги месяца» (владелец 12.12.2026): кнопка в шапке «Статистики» справа от заголовка; в первые дни месяца
 * окно с выжимкой прошлого месяца открывается само — один раз (localStorage). На телефоне не показываем (владелец).
 * Внутри: результат и сделки / винрейт / PF / дни, кривая месяца во всю ширину (MonthCurve; линзу по датам владелец убрал 23.12.2026),
 * «Что сработало», «Во что обошлось» (строки без данных не показываем), вывод.
 * Basic — итог и одна ошибка, остальное — Pro / Pro Plus (UpgradeLine).
 * «Итоги года» (владелец 23.12.2026: «там, где у нас итоги месяца, каждого 31 декабря»): то же окно, переключатель «Месяц | Год»;
 * с 31 декабря по 31 января рядом с кнопкой месяца — кнопка года, 31 декабря — 10 января окно года один раз открывается само.
 * Внутри: кривая года и столбик на каждый месяц (YearCurve), нажал на месяц — его итоги; своя заставка — YearIntro.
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
import {
  lastFullMonth,
  monthDays,
  monthOf,
  monthRecap,
  nextMonth,
  prevMonth,
  yearRecap,
  yearSeason,
  type MonthRecap,
  type PeriodRecap,
  type RecapDay,
  type RecapTrade,
  type YearRecap,
} from '@/lib/calc/recap'
import { prefersReducedMotion } from '@/lib/motion'
import { RecapIntro } from './RecapIntro'
import { Button } from '@/components/ui/Button'
import { UpgradeLine } from '@/components/UpgradeLine'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { LoadError } from '@/components/LoadError'
import { Segmented } from '@/components/ui/Segmented'
import type { TradeWithTags } from '@/types/db'
import { MonthCurve } from './MonthCurve'
import { YearCurve } from './YearCurve'
import { YearIntro } from './YearIntro'
import { MonthSheet } from './MonthSheet'

const SEEN_KEY = 'cj-recap-seen'
const YEAR_SEEN_KEY = 'cj-recap-year-seen'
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

type TradesQuery = ReturnType<typeof useTrades>

/** Закрытые сделки для выжимки: + теги ошибок и был ли стоп */
function toRecapTrades(rows: TradeWithTags[]): RecapTrade[] {
  const noStop = new Set(rows.filter((tr) => tr.stop_loss === null).map((tr) => tr.id))
  return closedTrades(rows.map((tr) => ({ ...tr, tagIds: tr.trade_mistakes.map((m) => m.tag_id) }))).map((tr) => ({ ...tr, hasStop: !noStop.has(tr.id) }))
}

/** Сделки месяца и прошлого — для сравнения (по дате закрытия) */
function useRecap(month: string, enabled: boolean): { recap: MonthRecap | null; monthTrades: RecapTrade[]; days: RecapDay[]; loading: boolean; query: TradesQuery } {
  const tz = useTimeZone()
  const range = useMemo(
    () => ({ from: zonedMidnight(`${prevMonth(month)}-01`, tz).toISOString(), to: zonedMidnight(`${nextMonth(month)}-01`, tz).toISOString() }),
    [month, tz],
  )
  const query = useTrades(range, enabled)
  const { data, isLoading } = query
  const out = useMemo(() => {
    const closed = toRecapTrades(data ?? [])
    const monthTrades = closed.filter((tr) => monthOf(tr.exit_at, tz) === month)
    return { recap: monthRecap(closed, month, tz), monthTrades, days: monthDays(closed, month, tz), loading: isLoading }
  }, [data, isLoading, month, tz])
  return { ...out, query }
}

/** Сделки года и прошлого — для сравнения */
function useYear(year: string, today: string, enabled: boolean): { recap: YearRecap | null; loading: boolean; query: TradesQuery } {
  const tz = useTimeZone()
  const range = useMemo(
    () => ({ from: zonedMidnight(`${Number(year) - 1}-01-01`, tz).toISOString(), to: zonedMidnight(`${Number(year) + 1}-01-01`, tz).toISOString() }),
    [year, tz],
  )
  const query = useTrades(range, enabled)
  const { data, isLoading, isPlaceholderData } = query
  const out = useMemo(() => {
    // листаем годы: пока грузится новый, прежние сделки — не «сделок нет»
    const loading = isLoading || isPlaceholderData
    return { recap: enabled && !loading ? yearRecap(toRecapTrades(data ?? []), year, tz, today) : null, loading }
  }, [data, isLoading, isPlaceholderData, year, tz, today, enabled])
  return { ...out, query }
}

type View = { kind: 'month' | 'year' }

/**
 * Кнопки в шапке «Статистики» + окно. Месяц открывается сам 1–10 числа, если итоги прошлого месяца ещё не видел;
 * год — 31 декабря … 10 января (сначала год, месяц — в следующий заход).
 */
export function RecapButton() {
  const t = useT()
  const tz = useTimeZone()
  const desktop = useMediaQuery('(min-width: 768px)')
  const today = zonedParts(new Date().toISOString(), tz).date
  const last = lastFullMonth(today)
  const season = yearSeason(today)
  const [open, setOpen] = useState<View | null>(null)
  // итоги этого месяца / года ещё не открывали — кнопка светится
  const [fresh, setFresh] = useState(() => readSeen() !== last)
  const [freshYear, setFreshYear] = useState(() => read(YEAR_SEEN_KEY) !== season)
  const { recap, loading } = useRecap(last, desktop)
  const year = useYear(season ?? today.slice(0, 4), today, desktop && season !== null)
  // год уже показали в этот заход
  const yearShown = useRef(false)
  const show = () => {
    writeSeen(last)
    setFresh(false)
    setOpen({ kind: 'month' })
  }
  const showYear = () => {
    if (season) write(YEAR_SEEN_KEY, season)
    setFreshYear(false)
    yearShown.current = true
    setOpen({ kind: 'year' })
  }

  useEffect(() => {
    if (!desktop || loading || open) return
    const day = Number(today.slice(8, 10))
    if (season && (today.slice(5) === '12-31' || day <= AUTO_UNTIL_DAY) && read(YEAR_SEEN_KEY) !== season) {
      if (year.loading) return
      if (year.recap) return showYear()
    }
    // только что видели год — месяц сам не лезет следом
    if (yearShown.current || !recap || day > AUTO_UNTIL_DAY || readSeen() === last) return
    show()
  }, [desktop, loading, recap, today, last, season, year.loading, year.recap, open])

  if (!desktop) return null
  return (
    <>
      {season && year.recap && (
        <RecapPill data="year" fresh={freshYear} label={fmt(t.recap.year.button, { year: season })} pnl={year.recap.summary.totalPnl} onClick={showYear} />
      )}
      <RecapPill data="month" fresh={fresh && !!recap} label={t.recap.titles[Number(last.slice(5, 7)) - 1]} pnl={recap ? recap.summary.totalPnl : null} onClick={show} />
      {open && <RecapDialog initial={last} initialYear={season ?? last.slice(0, 4)} kind={open.kind} today={today} onClose={() => setOpen(null)} />}
    </>
  )
}

function RecapPill({ data, fresh, label, pnl, onClick }: { data: 'month' | 'year'; fresh: boolean; label: string; pnl: number | null; onClick: () => void }) {
  return (
    <button
      type="button"
      {...(data === 'month' ? { 'data-recap-button': '' } : { 'data-year-button': '' })}
      data-fresh={fresh ? '' : undefined}
      onClick={onClick}
      className={`${fresh ? 'recap-fresh ' : ''}rise inline-flex h-9 items-center gap-2 rounded-full border border-border bg-surface px-3.5 text-sm font-medium text-text transition-colors hover:border-primary [--i:1]`}
    >
      <span>{label}</span>
      {pnl !== null && <span className={`num font-semibold ${pnlClass(pnl)}`}>{formatPnl(pnl)}</span>}
      <span aria-hidden className="text-muted">
        →
      </span>
    </button>
  )
}

function RecapDialog({ initial, initialYear, kind, today, onClose }: { initial: string; initialYear: string; kind: View['kind']; today: string; onClose: () => void }) {
  const t = useT()
  const r = t.recap
  const ref = useRef<HTMLDialogElement>(null)
  const current = today.slice(0, 7)
  const [mode, setMode] = useState(kind)
  const isYear = mode === 'year'
  const [month, setMonth] = useState(initial)
  const [year, setYear] = useState(initialYear)
  const m = useRecap(month, !isYear)
  const y = useYear(year, today, isYear)
  const recap: PeriodRecap | null = isYear ? y.recap : m.recap
  const loading = isYear ? y.loading : m.loading
  const query = isYear ? y.query : m.query
  const tz = useTimeZone()
  // «PDF»: лист А4 для печати браузера (MonthSheet); счётчик — каждое нажатие печатает заново
  const [printing, setPrinting] = useState(0)
  // итог под пером, пока кривая рисуется
  const [pen, setPen] = useState<number | null>(null)
  // заставка — при КАЖДОМ открытии итогов (владелец 23.12.2026: «всегда первым шла заставка»), ещё раз — кнопкой «Заставка»; «уменьшить движение» — без неё
  const [intro, setIntro] = useState(() => !prefersReducedMotion())
  // после заставки итоги проявляются по очереди (rise), без неё — сразу
  const [afterIntro, setAfterIntro] = useState(false)
  const playing = intro && (loading || !!recap)
  useEffect(() => {
    if (intro && !loading && !recap) setIntro(false)
  }, [intro, loading, recap])
  const endedAt = useRef(0)
  const endIntro = () => {
    endedAt.current = performance.now()
    setIntro(false)
    setAfterIntro(true)
  }
  // «Год» первый раз за открытие — тоже с заставки; обратно в месяц — сразу
  const yearPlayed = useRef(kind === 'year')
  const switchTo = (next: View['kind']) => {
    if (next === 'year') {
      setYear(month.slice(0, 4))
      if (!yearPlayed.current && !prefersReducedMotion()) setIntro(true)
      yearPlayed.current = true
    }
    setMode(next)
    setPen(null)
    setAfterIntro(false)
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
  // заставку и окно рисуют два разных <dialog>: каждый новый открываем заново
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  })

  const mi = Number(month.slice(5, 7)) - 1
  const day = (date: string) => dtf(intlLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
  const monthName = (key: string) => {
    const s = dtf(intlLocale(), { month: 'long', timeZone: 'UTC' }).format(new Date(`${key}-15T12:00:00Z`))
    return s[0].toUpperCase() + s.slice(1)
  }
  const trades = (n: number) => plural(n, r.tradesN)
  const prevLabel = isYear ? fmt(r.year.vs, { year: Number(year) - 1 }) : t.dashboard.kpi.vs.month[Number(prevMonth(month).slice(5, 7)) - 1]
  const kpis = recap
    ? [
        { label: r.trades, value: String(recap.summary.closed) },
        { label: r.winrate, value: formatPercent(recap.summary.winrate, 0) },
        { label: r.pf, value: formatRatio(recap.summary.profitFactor) },
        isYear && y.recap
          ? { label: r.year.monthsUp, value: fmt(r.year.ofN, { n: y.recap.monthsUp, m: y.recap.monthsTraded }) }
          : { label: r.days, value: String(recap.tradedDays) },
      ]
    : []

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
        {isYear && y.recap ? (
          <YearIntro
            key={year}
            recap={y.recap}
            prevLabel={prevLabel}
            kpis={[
              ...kpis,
              ...(y.recap.mistake ? [{ label: r.year.costly, value: `${name(tags, y.recap.mistake.key)} ${formatPnl(y.recap.mistake.lossSum)}`, tone: 'text-loss' }] : []),
            ]}
            onDone={endIntro}
          />
        ) : !isYear && m.recap ? (
          <RecapIntro month={month} days={m.days} prevPnl={m.recap.prev ? m.recap.prev.pnl : null} prevLabel={prevLabel} kpis={kpis} onDone={endIntro} />
        ) : (
          <div className="ri-veil absolute inset-0 bg-bg/92 backdrop-blur-md" />
        )}
      </dialog>
    )

  // после заставки блоки проявляются по очереди; класс дописываем к своим, а не заменяем их (иначе dl терял flex)
  const rise = (i: number, cls = '') => ({ className: `${cls} ${afterIntro ? 'rise' : ''}`.trim() || undefined, style: afterIntro ? { ['--i' as string]: i } : undefined })
  const money = (v: number) => <span className={`num ${pnlClass(v)}`}>{formatPnl(v)}</span>
  // строки без данных не показываем — вместо «нет» (владелец 22.12.2026)
  type Row = [label: string, value: ReactNode | null]
  const yr = isYear ? y.recap : null
  const good: Row[] = recap
    ? [
        ...(yr
          ? ([
              [r.year.bestMonth, yr.bestMonth && (<>{monthName(yr.bestMonth.month)} · {money(yr.bestMonth.pnl)}</>)],
              [r.year.favorite, yr.favorite && (<><CoinChip symbol={yr.favorite.key} size="xs" /> · {trades(yr.favorite.count)}</>)],
            ] as Row[])
          : []),
        [r.bestTrade, recap.bestTrade && (<><CoinChip symbol={recap.bestTrade.symbol} size="xs" /> · {money(recap.bestTrade.pnl)}</>)],
        [r.bestDay, recap.bestDay && (<>{day(recap.bestDay.date)} · {money(recap.bestDay.pnl)}</>)],
        [r.bestSetup, recap.topSetup && (<>{name(setups, recap.topSetup.key)} · {money(recap.topSetup.pnl)}</>)],
        [r.bestPair, recap.bestPair && (<><CoinChip symbol={recap.bestPair.key} size="xs" /> · {money(recap.bestPair.pnl)}</>)],
        [r.winStreak, recap.winStreak && recap.winStreak.len > 1 && (<>{fmt(r.inRow, { n: recap.winStreak.len })} · {money(recap.winStreak.pnl)}</>)],
        [r.sides, recap.sides.some((g) => g.count > 0) && (<>{money(recap.sides[0].pnl)} / {money(recap.sides[1].pnl)}</>)],
      ]
    : []
  const bad: Row[] = recap
    ? [
        [
          r.costlyMistake,
          recap.mistake && (
            <>
              {name(tags, recap.mistake.key)} · {yr && <>{trades(recap.mistake.count)} · </>}
              {money(recap.mistake.lossSum)}
            </>
          ),
        ],
        ...(full
          ? ([
              [r.frequentMistake, recap.frequentMistake && `${name(tags, recap.frequentMistake.key)} · ${trades(recap.frequentMistake.count)}`],
              [r.noStop, recap.noStop.count > 0 && (<>{trades(recap.noStop.count)} · {money(recap.noStop.loss)}</>)],
              ...(yr ? ([[r.year.worstMonth, yr.worstMonth && (<>{monthName(yr.worstMonth.month)} · {money(yr.worstMonth.pnl)}</>)]] as Row[]) : []),
              [r.worstDay, recap.worstDay && (<>{day(recap.worstDay.date)} · {money(recap.worstDay.pnl)}</>)],
              [r.lossStreak, recap.lossStreak && recap.lossStreak.len > 1 && (<>{fmt(r.inRow, { n: recap.lossStreak.len })} · {money(recap.lossStreak.pnl)}</>)],
              [r.emotion, recap.worstEmotion && (<>{name(emotions, recap.worstEmotion.key)} · {money(recap.worstEmotion.pnl)}</>)],
            ] as Row[])
          : []),
      ]
    : []
  const rows = (list: Row[]) => list.filter((x) => x[1]).map(([label, value]) => <Line key={label} label={label}>{value}</Line>)
  const insight = (): string | null => {
    const s = recap?.insight
    // у года самая дорогая ошибка уже в заставке и первой строкой справа — не повторяем
    if (!s || isYear) return null
    // без плюса впереди: «на 618,00 $ лучше»
    const plain = (v: number) => formatPnl(v).replace(/^\+/, '')
    const side = (k: 'long' | 'short') => (k === 'long' ? 'Long' : 'Short')
    if (s.kind === 'mistake') return fmt(r.insight.mistake, { name: name(tags, s.key), amount: plain(s.amount) })
    if (s.kind === 'noStop') return fmt(r.insight.noStop, { amount: plain(s.amount) })
    if (s.kind === 'setup') return fmt(r.insight.setup, { name: name(setups, s.key), pnl: formatPnl(s.pnl) })
    return fmt(r.insight.side, { side: side(s.side), pnl: formatPnl(s.pnl) })
  }
  const insightText = insight()
  const step = (d: -1 | 1) => (isYear ? setYear(String(Number(year) + d)) : setMonth(d < 0 ? prevMonth(month) : nextMonth(month)))
  const atEnd = isYear ? year >= current.slice(0, 4) : month >= current
  // 31 декабря год уже подведён — «ещё идёт» не пишем
  const running = isYear ? year === current.slice(0, 4) && today.slice(5) !== '12-31' : month === current

  return (
    <dialog
      ref={ref}
      data-recap
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => e.target === ref.current && performance.now() - endedAt.current > 500 && ref.current.close()}
      aria-labelledby="recap-title"
      className="m-auto max-h-[92vh] w-[min(1180px,calc(100%-32px))] overflow-x-hidden overflow-y-auto rounded-2xl border border-border bg-surface p-6 text-text shadow-2xl backdrop:bg-bg/70"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2">
          <Button variant="secondary" aria-label={isYear ? r.year.prev : r.prev} onClick={() => step(-1)}>
            ‹
          </Button>
          <div>
            <h2 id="recap-title" className="text-xl font-semibold">
              {isYear ? r.year.title : r.titles[mi]} <span className="num text-muted">{isYear ? year : month.slice(0, 4)}</span>
            </h2>
            {running && <p className="text-xs text-muted">{isYear ? r.year.current : r.current}</p>}
          </div>
          <Button variant="secondary" aria-label={isYear ? r.year.next : r.next} disabled={atEnd} onClick={() => step(1)}>
            ›
          </Button>
        </div>
        <div className="flex gap-2">
          <Segmented
            ariaLabel={r.view}
            value={mode}
            onChange={switchTo}
            options={[
              { value: 'month', label: r.month },
              { value: 'year', label: r.yearTab },
            ]}
          />
          {recap && !prefersReducedMotion() && (
            <Button variant="secondary" data-recap-replay onClick={() => setIntro(true)}>
              {r.replay}
            </Button>
          )}
          {!isYear && m.recap && (
            <Button variant="secondary" data-recap-pdf aria-label={r.pdfLabel} title={r.pdfLabel} onClick={() => setPrinting((n) => n + 1)}>
              {r.pdf}
            </Button>
          )}
          <Button variant="secondary" autoFocus onClick={() => ref.current?.close()}>
            {r.close}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="skeleton mt-6 h-[480px] rounded-xl" />
      ) : query.isError && !query.data ? (
        // не загрузилось — это не «сделок нет»
        <div className="mt-6">
          <LoadError queries={[query]} />
        </div>
      ) : !recap ? (
        <p data-recap-empty className="mt-8 mb-4 text-center text-muted">
          {isYear ? r.year.empty : r.empty}
        </p>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap items-start justify-between gap-x-10 gap-y-4">
            <section aria-label={isYear ? r.year.result : r.result} {...rise(0)}>
              <p className="text-xs text-muted">{isYear ? r.year.result : r.result}</p>
              <p data-recap-total className={`num mt-1 text-5xl leading-none font-bold tracking-tight ${pnlClass(pen ?? recap.summary.totalPnl)}`}>
                {formatPnl(pen ?? recap.summary.totalPnl)}
              </p>
              {recap.prev && (
                <p className="mt-2.5 text-sm text-muted">
                  <span className={`num ${pnlClass(recap.summary.totalPnl - recap.prev.pnl)}`}>
                    {recap.summary.totalPnl >= recap.prev.pnl ? '▲' : '▼'} {formatPnl(recap.summary.totalPnl - recap.prev.pnl)}
                  </span>{' '}
                  {prevLabel}
                </p>
              )}
            </section>
            <dl {...rise(1, 'flex flex-wrap gap-x-8 gap-y-3 pt-1')}>
              {kpis.map((k) => (
                <Kpi key={k.label} label={k.label} value={k.value} />
              ))}
            </dl>
          </div>

          {yr ? (
            <YearCurve
              key={year}
              recap={yr}
              animate={!afterIntro}
              onMonth={(key) => {
                setMonth(key)
                switchTo('month')
              }}
            />
          ) : (
            <MonthCurve key={month} month={month} trades={m.monthTrades} days={m.days} animate={!afterIntro} onProgress={setPen} />
          )}

          <div className="mt-3 grid gap-x-12 gap-y-5 lg:grid-cols-2">
            {full ? (
              <section aria-label={r.good} {...rise(2)}>
                <h3 className="mb-1 text-xs font-bold tracking-wide text-profit uppercase">{r.good}</h3>
                {rows(good).length ? rows(good) : <p className="py-2 text-sm text-muted">{isYear ? r.year.noneGood : r.noneGood}</p>}
              </section>
            ) : (
              <section className="flex items-center">
                <UpgradeLine text={r.upgrade} />
              </section>
            )}
            <section aria-label={r.bad} {...rise(3)}>
              <h3 className="mb-1 text-xs font-bold tracking-wide text-loss uppercase">{r.bad}</h3>
              {rows(bad).length ? rows(bad) : <p className="py-2 text-sm text-muted">{isYear ? r.year.noneBad : r.noneBad}</p>}
            </section>
          </div>

          {insightText && (
            <p data-recap-insight className="mt-5 rounded-xl bg-primary/8 px-4 py-3 text-sm">
              {insightText}
            </p>
          )}
        </>
      )}
      {printing > 0 && !isYear && m.recap && (
        <MonthSheet
          key={printing}
          title={r.titles[mi]}
          year={month.slice(0, 4)}
          recap={m.recap}
          days={m.days}
          trades={m.monthTrades}
          kpis={kpis}
          prevLabel={prevLabel}
          good={full ? (good.filter((x) => x[1]) as [string, ReactNode][]) : []}
          bad={bad.filter((x) => x[1]) as [string, ReactNode][]}
          insight={insightText}
          timeZone={tz}
          onDone={() => setPrinting(0)}
        />
      )}
    </dialog>
  )
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="num text-xl font-bold">{value}</dd>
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
