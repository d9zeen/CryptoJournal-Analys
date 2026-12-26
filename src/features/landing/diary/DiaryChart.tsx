/**
 * «График сделки» рядом с чеком в живом примере на главной — тот же, что на странице сделки (features/trades/TradeChart → TradeChartCard):
 * таймфреймы, «Повтор», подсказка при наведении, MFE / MAE и эффективность выхода. Ход цены — выдуманный (diary/data.ts diaryCandles),
 * так и подписано под графиком. Грузится лениво (Recharts).
 */
import { useT, fmt } from '@/i18n'
import { TradeChartCard, type ChartTrade } from '@/features/trades/TradeChart'
import type { Interval } from '@/lib/candles'
import { diaryCandles } from './data'

const load = async (tr: ChartTrade, iv: Interval) => ({ source: 'bybit' as const, ...diaryCandles(tr, iv) })

export default function DiaryChart({ trade }: { trade: ChartTrade }) {
  const note = useT().landing.inside.demo.chartNote
  return <TradeChartCard trade={trade} allowed load={load} sourceNote={(interval) => fmt(note, { interval })} />
}
