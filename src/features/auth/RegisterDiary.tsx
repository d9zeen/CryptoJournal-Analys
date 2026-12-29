/**
 * Правая половина входа и регистрации: дневник, который на глазах наполняется сделками (те же выдуманные 60, что в примерах на главной).
 * Начинает с 42, дальше по одной каждые ~2 с, на 60 останавливается; «уменьшить движение» — сразу все. Почта из формы — в его шапке.
 */
import { useEffect, useMemo, useState } from 'react'
import { useT } from '@/i18n'
import { AnimatedNumber } from '@/components/AnimatedNumber'
import { SideBadge } from '@/components/SideBadge'
import { CoinChip, CoinIconsOverride } from '@/features/portfolio/CoinChip'
import { DIARY_COIN_ICONS } from '@/features/landing/coins'
import { LandingEquity } from '@/features/landing/LandingEquity'
import { welcomeTrades } from '@/features/landing/demo'
import { equityCurve, summarize } from '@/lib/calc/stats'
import { formatDayShort, formatPercent, formatPnl, pnlClass } from '@/lib/format'
import { prefersReducedMotion } from '@/lib/motion'

const FROM = 42
const FIRST_MS = 1800
const EVERY_MS = 2300

export function RegisterDiary({ email, title, text }: { email: string; title: string; text: string }) {
  const t = useT()
  const s = t.auth.side
  const all = useMemo(() => welcomeTrades(20261106), [])
  const [n, setN] = useState(() => (prefersReducedMotion() ? all.length : FROM))
  useEffect(() => {
    if (n >= all.length) return
    const id = window.setTimeout(() => setN((x) => x + 1), n === FROM ? FIRST_MS : EVERY_MS)
    return () => window.clearTimeout(id)
  }, [n, all.length])
  const shown = useMemo(() => all.slice(0, n), [all, n])
  const sum = useMemo(() => summarize(shown), [shown])
  const equity = useMemo(() => equityCurve(shown), [shown])
  const letter = email.trim()[0]?.toUpperCase()

  return (
    <div className="animate-fade-in absolute inset-0 flex flex-col overflow-hidden px-10 pt-[clamp(1.5rem,7vh,4rem)] xl:px-14 2xl:px-20 min-[2200px]:[zoom:1.2]" data-register-diary={n}>
      <h2 className="max-w-[16ch] text-3xl leading-[1.1] font-bold tracking-tight text-balance xl:text-4xl">{title}</h2>
      <p className="mt-3 max-w-[56ch] text-base text-pretty text-muted">{text}</p>
      <div className="mt-8 flex min-h-0 flex-1 flex-col rounded-t-xl border border-b-0 border-border bg-bg">
        <div className="flex h-13 shrink-0 items-center gap-3 border-b border-border px-4 xl:px-5">
          <span className="text-sm font-semibold">{t.nav.dashboard}</span>
          <span className="truncate text-xs text-muted">{s.sample}</span>
          <span className="ml-auto max-w-56 min-w-0 truncate text-xs text-muted" data-diary-email>
            {email}
          </span>
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full border border-border bg-surface-2 text-sm font-semibold">
            {letter && (
              <span key={letter} className="animate-pop">
                {letter}
              </span>
            )}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden px-4 pt-4 xl:px-5">
          <dl className="mb-3 flex flex-wrap items-baseline gap-x-8 gap-y-2">
            <div>
              <dt className="text-xs text-muted">{t.dashboard.kpi.totalPnl}</dt>
              <dd className={`num text-3xl leading-tight font-semibold ${pnlClass(sum.totalPnl)}`}>
                <AnimatedNumber value={sum.totalPnl} format={formatPnl} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{t.dashboard.kpi.winrate}</dt>
              <dd className="num text-lg font-semibold">{formatPercent(sum.winrate, 0)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{s.trades}</dt>
              <dd className="num text-lg font-semibold">{sum.closed}</dd>
            </div>
          </dl>
          <LandingEquity points={equity} height={250} ground="bg" />
          <CoinIconsOverride.Provider value={DIARY_COIN_ICONS}>
            <ul className="mt-2 border-t border-border">
              {shown
                .slice(-14)
                .reverse()
                .map((x, i) => (
                  <li key={x.id} className={`flex h-11 items-center gap-3 border-b border-border text-sm ${i === 0 && n > FROM ? 'rise' : ''}`}>
                    <span className="w-32 shrink-0">
                      <CoinChip symbol={x.symbol} />
                    </span>
                    <SideBadge side={x.side} />
                    <span className="num text-xs text-muted">{formatDayShort(x.exit_at.slice(0, 10))}</span>
                    <span className={`num ml-auto font-semibold ${pnlClass(x.pnl)}`}>{formatPnl(x.pnl)}</span>
                  </li>
                ))}
            </ul>
          </CoinIconsOverride.Provider>
        </div>
      </div>
    </div>
  )
}
