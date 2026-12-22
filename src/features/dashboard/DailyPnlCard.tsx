import { lazy, Suspense, useMemo, type CSSProperties } from 'react'
import { PeriodFilter } from '@/components/PeriodFilter'
import { Skeleton } from '@/components/Skeleton'
import { Alert } from '@/components/ui/Alert'
import { Card } from '@/components/ui/Card'
import { useTrades } from '@/features/trades/api'
import { useT } from '@/i18n'
import { barFor, closedTrades, pnlBars, pnlByDay } from '@/lib/calc/stats'
import { rangeFor, type CustomRange, type PeriodPreset } from '@/lib/period'

const DailyPnlChart = lazy(() => import('./charts').then((m) => ({ default: m.DailyPnlChart })))

export type DailyPeriod = { preset: PeriodPreset; custom: CustomRange }

type Props = DailyPeriod & {
  onChange: (p: DailyPeriod) => void
  timeZone: string
  height: number
  /** день под курсором на кривой капитала (№10) — его столбик подсвечен */
  hoverDay: string | null
}

/** «PnL по дням» со своим переключателем периода: меняет только этот график, остальная страница — по периоду сверху */
export function DailyPnlCard({ preset, custom, onChange, timeZone: tz, height, hoverDay }: Props) {
  const t = useT()
  const range = useMemo(() => rangeFor(preset, custom, new Date(), tz), [preset, custom, tz])
  // период тот же, что у страницы, — запрос общий (один ключ кэша)
  const { data: trades, isLoading, error } = useTrades(range)
  const { unit, bars } = useMemo(
    () => pnlBars(pnlByDay(closedTrades((trades ?? []).map((tr) => ({ ...tr, tagIds: [] }))), tz)),
    [trades, tz],
  )
  const ch = t.dashboard.charts
  return (
    <Card className="rise !p-4" style={{ '--i': 9 } as CSSProperties}>
      <div data-daily className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{unit === 'month' ? ch.monthly : unit === 'week' ? ch.weekly : ch.daily}</h2>
        <PeriodFilter
          label={ch.dailyPeriod}
          preset={preset}
          custom={custom}
          // «Свой диапазон»: PeriodFilter зовёт onCustom, а следом onPreset('custom') — второй раз не нужен (затёр бы даты старыми)
          onPreset={(p) => p !== 'custom' && onChange({ preset: p, custom })}
          onCustom={(c) => onChange({ preset: 'custom', custom: c })}
        />
      </div>
      <div className="mt-3 -ml-2">
        {error ? (
          <Alert tone="error">{t.errors.loadFailed}</Alert>
        ) : isLoading ? (
          <Skeleton className="ml-2" height={height} />
        ) : bars.length === 0 ? (
          // та же высота, что у графика, — страница не прыгает
          <p className="grid place-items-center pl-2 text-center text-sm text-muted" style={{ height }}>
            {ch.dailyEmpty}
          </p>
        ) : (
          <Suspense fallback={<Skeleton className="ml-2" height={height} />}>
            <DailyPnlChart days={bars} unit={unit} height={height} highlight={hoverDay ? barFor(bars, hoverDay) : null} />
          </Suspense>
        )}
      </div>
    </Card>
  )
}
