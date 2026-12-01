/**
 * «График сделки» в живом примере на главной — та же карточка, что на странице сделки (features/trades/TradeChart → TradeChartCard):
 * таймфреймы, «Повтор», подсказка при наведении, MFE / MAE и эффективность выхода. Ход цены — выдуманный (diary/data.ts diaryCandles),
 * так и подписано под графиком. Сверху — какая сделка и стрелки ‹ › по сделкам примера. Грузится лениво (Recharts).
 */
import { useT, fmt } from '@/i18n'
import { SideBadge } from '@/components/SideBadge'
import { CoinChip } from '@/features/portfolio/CoinChip'
import { TradeChartCard, type ChartTrade } from '@/features/trades/TradeChart'
import { formatDateTime, formatPnl, pnlClass } from '@/lib/format'
import type { Interval } from '@/lib/candles'
import type { TradeWithTags } from '@/types/db'
import { diaryCandles } from './data'

const load = async (tr: ChartTrade, iv: Interval) => ({ source: 'bybit' as const, ...diaryCandles(tr, iv) })

type Props = { trade: TradeWithTags; index: number; total: number; onStep: (dir: 1 | -1) => void; onOpen: () => void }

export default function DiaryChart({ trade, index, total, onStep, onOpen }: Props) {
  const t = useT()
  const demo = t.landing.inside.demo
  const arrow = (dir: 1 | -1) => (
    <button
      type="button"
      onClick={() => onStep(dir)}
      aria-label={dir < 0 ? demo.prev : demo.next}
      data-diary-step={dir}
      className="grid size-9 place-items-center rounded-lg border border-border bg-surface text-muted transition-colors hover:border-muted hover:text-text active:scale-95"
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={dir < 0 ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
      </svg>
    </button>
  )
  return (
    <div className="flex flex-col gap-4" data-diary-screen="chart">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onOpen} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg text-left hover:opacity-80">
          <CoinChip symbol={trade.symbol} size="md" />
          <SideBadge side={trade.side} />
          <span className={`num font-semibold ${pnlClass(trade.pnl)}`}>{formatPnl(trade.pnl)}</span>
          <span className="num text-xs text-muted">{formatDateTime(trade.entry_at)}</span>
        </button>
        <div className="flex items-center gap-2">
          <span className="num text-xs text-muted" data-diary-position>
            {fmt(demo.position, { n: index + 1, total })}
          </span>
          {arrow(-1)}
          {arrow(1)}
        </div>
      </div>
      <TradeChartCard key={trade.id} trade={trade} allowed load={load} sourceNote={(interval) => fmt(demo.chartNote, { interval })} />
    </div>
  )
}
