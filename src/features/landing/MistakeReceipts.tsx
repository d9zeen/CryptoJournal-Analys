/**
 * «Чек за каждую ошибку» (главная, вместо «Пути одной сделки»; выбор владельца 22.12.2026: «чеки прям пиздато выглядят»):
 * по чеку на каждую ошибку демо-счёта за месяц — сделки, даты, суммы, итог. Когда блок доезжает до экрана, чеки один раз «печатаются»
 * из прорези: плавно, каждый кадр экрана, бумага качается и распрямляется (.receipt-* в theme.css, только transform); «уменьшить движение» — сразу целиком.
 * На телефоне и планшете листаются вбок.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useT } from '@/i18n'
import { dtf, formatDayShort, formatPnl } from '@/lib/format'
import { intlLocale } from '@/lib/locale'
import { prefersReducedMotion } from '@/lib/motion'
import { baseCoin, coinKey } from '@/lib/coin'
import { coinIconUrl } from '@/lib/coinIconUrl'
import type { ClosedTrade } from '@/lib/calc/stats'
import { DIARY_COIN_ICONS } from './coins'
import { demoReceipts } from './demo'

/** «декабрь 2026» / «December 2026» — без «г.» */
function monthTitle(ym: string): string {
  const parts = dtf(intlLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).formatToParts(new Date(`${ym}-01T00:00:00Z`))
  return `${parts.find((p) => p.type === 'month')?.value} ${parts.find((p) => p.type === 'year')?.value}`
}

/** у каждого чека своё покачивание (theme.css) и во сколько раз оно дольше печати */
const SWAY = [
  ['receipt-flutter', 1.25],
  ['receipt-swing', 1.45],
  ['receipt-twist', 1.35],
] as const

/** длинный чек печатается дольше (бумага идёт с одной скоростью), соседние — со сдвигом и качаются по-разному */
function printStyle(rows: number, i: number): CSSProperties {
  const [sway, time] = SWAY[i % SWAY.length]
  return { '--print': `${1.9 + rows * 0.3}s`, '--print-delay': `${i * 0.35}s`, '--sway': sway, '--sway-time': time } as CSSProperties
}

export function MistakeReceipts({ trades, featuredId }: { trades: ClosedTrade[]; featuredId: string }) {
  const t = useT()
  const l = t.landing.receipts
  const { month, receipts } = useMemo(() => demoReceipts(trades, featuredId), [trades, featuredId])
  const ref = useRef<HTMLDivElement>(null)
  /** done — просто лежат (так и без JS-наблюдателя), wait — ещё в прорези, print — печатаются */
  const [phase, setPhase] = useState<'done' | 'wait' | 'print'>('done')
  useEffect(() => {
    const el = ref.current
    if (!el || prefersReducedMotion() || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return setPhase('wait')
        setPhase('print')
        io.disconnect()
      },
      { threshold: 0.3 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div className="grid items-center gap-8 xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] xl:gap-12">
      <div>
        <h2 className="text-3xl leading-tight font-bold tracking-tight text-balance sm:text-4xl">{l.title}</h2>
        <p className="mt-4 max-w-md text-base text-muted">{l.text}</p>
      </div>
      <div ref={ref} data-receipts={phase} className="-mx-4 flex snap-x snap-mandatory scroll-px-4 items-start gap-4 overflow-x-auto px-4 pb-6 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-3 lg:gap-6 lg:overflow-visible lg:px-0">
        {receipts.map((r, i) => (
          <article key={r.key} data-receipt={r.key} aria-label={l.mistakes[r.key]} className="w-[17rem] shrink-0 snap-start lg:w-auto">
            {/* прорезь принтера */}
            <div aria-hidden className="relative z-10 h-3 rounded-full border border-border bg-surface-2" />
            <div className="receipt-clip mx-3 -mt-3" style={printStyle(r.trades.length, i)}>
              <div className="receipt-sway">
                <div className="receipt-feed">
                  <div className="receipt bg-paper px-4 pt-8.5 pb-9 text-paper-ink xl:px-5">
                    <h3 className="text-lg font-semibold">{l.mistakes[r.key]}</h3>
                    <p className="mt-0.5 text-xs opacity-75">{monthTitle(month)}</p>
                    <ul className="mt-4 border-t border-dashed border-current/35 pt-2">
                      {r.trades.map((x) => {
                        const icon = coinIconUrl(DIARY_COIN_ICONS.get(coinKey(x.symbol)) ?? null)
                        return (
                          <li key={x.id} data-receipt-trade className="flex h-8.5 items-center gap-2 text-sm">
                            {icon && <img src={icon} alt="" className="size-5 shrink-0 rounded-full" />}
                            {baseCoin(x.symbol)}
                            <span className="num text-xs opacity-75">{formatDayShort(x.exit_at.slice(0, 10))}</span>
                            <span className="num ml-auto">{formatPnl(x.pnl)}</span>
                          </li>
                        )
                      })}
                    </ul>
                    <p className="mt-2 flex items-baseline justify-between gap-2 border-t border-dashed border-current/35 pt-3 font-semibold">
                      {l.total}
                      <span data-receipt-total className="num text-lg xl:text-xl">
                        {formatPnl(r.total)}
                      </span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}
