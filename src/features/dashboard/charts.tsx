/**
 * Графики дашборда (Recharts). Файл грузится отдельно (lazy), чтобы не утяжелять первый экран.
 * Цвета — только CSS-переменные из theme.css.
 */
import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt, useT } from '@/i18n'
import { formatDateTime, formatDay, formatDayShort, formatPercent, formatPnl, formatUsdShort, pnlClass } from '@/lib/format'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { dateStyle, formatUnit, inUnit, shortDate, withTime, type CapitalFn, type EquityUnit, type TimedPoint } from './equityTime'
import type { CashFlow } from '@/lib/calc/cashflow'
import type { BarUnit, DayPnl, EquityPoint } from '@/lib/calc/stats'
import { axisWidth, niceAxis, textWidth } from '@/lib/calc/axis'
import { prefersReducedMotion } from '@/lib/motion'

const C = {
  profit: 'var(--color-profit)',
  loss: 'var(--color-loss)',
  up: 'var(--color-up)',
  down: 'var(--color-down)',
  primary: 'var(--color-primary)',
  accent: 'var(--color-accent-fill)',
  muted: 'var(--color-muted)',
  grid: 'var(--color-border)',
}

const axisProps = {
  tick: { fill: C.muted, fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const

const HEIGHT = 220

// графики «прорисовываются» при открытии (кроме режима «уменьшить движение»)
const anim = () =>
  prefersReducedMotion() ? { isAnimationActive: false } : { isAnimationActive: true, animationDuration: 900, animationEasing: 'ease-out' as const }

/** Всплывающая подсказка в стиле приложения */
function Tip({ children }: { children: ReactNode }) {
  return <div className="num rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs shadow-lg">{children}</div>
}

// Recharts передаёт в content объект с payload; данные точки — в payload[0].payload
type TipProps<T> = { active?: boolean; payload?: ReadonlyArray<{ payload?: T }> }
const pointOf = <T,>(p: TipProps<T>): T | undefined => (p.active ? p.payload?.[0]?.payload : undefined)

type EqRow = TimedPoint & { v: number; trade: number; fromPeak: number; i: number }

/**
 * Кривая капитала (выбрана владельцем 06.11.2026): одна фиолетовая линия (цвет кнопок) и выше, и ниже нуля,
 * под ней мягкая заливка тем же цветом, сходящая на нет; ноль — тонкий пунктир.
 * Ось X — по номеру сделки (без длинных прямых отрезков в паузах между сделками), подписи — даты этих сделок.
 */
export function EquityChart({
  points,
  unit,
  balance,
  flows = [],
  height = HEIGHT + 40,
  drawKey,
  onHover,
}: {
  points: EquityPoint[]
  unit: EquityUnit
  /** депозит или капитал на момент (с пополнениями и выводами, 0040) — для % */
  balance: number | CapitalFn | null
  /** пополнения и выводы — отметки на кривой (тонкая линия с суммой) */
  flows?: readonly CashFlow[]
  height?: number
  /** сменился — кривая рисуется заново слева направо (№9): период, $ / % */
  drawKey?: unknown
  /** наведение на точку: время закрытия сделки (ISO) или null — для подсветки столбика «PnL по дням» (№10) */
  onHover?: (at: string | null) => void
}) {
  const t = useT()
  const hovered = useRef<string | null>(null)
  const hover = (at: string | null) => {
    if (hovered.current === at) return
    hovered.current = at
    onHover?.(at)
  }
  const wide = useMediaQuery('(min-width: 640px)')
  const color = C.primary
  const data = useMemo<EqRow[]>(() => {
    let peak = -Infinity
    return withTime(points).map((p, i) => {
      const v = inUnit(p.cum, unit, balance, p.at)
      peak = Math.max(peak, v)
      return { ...p, i, v, trade: inUnit(p.pnl, unit, balance, p.at), fromPeak: v - peak }
    })
  }, [points, unit, balance])
  // пополнение / вывод — между сделками, когда деньги пришли (ось X — по сделкам); до первой сделки периода и после последней — не рисуем
  const flowMarks = useMemo(() => {
    if (data.length < 2) return []
    const first = data[1].at
    const lastAt = data[data.length - 1].at
    const marks = new Map<number, number>()
    for (const f of flows) {
      if (!first || !lastAt || f.at < first || f.at > lastAt) continue
      const idx = data.findIndex((d) => d.at !== null && d.at >= f.at)
      // линия — между последней сделкой до пополнения и первой после (ось X — номер сделки, дробный x — посередине)
      if (idx > 0) marks.set(idx - 0.5, (marks.get(idx - 0.5) ?? 0) + f.amount)
    }
    return [...marks].map(([i, amount]) => ({ i, amount }))
  }, [data, flows])
  const last = data[data.length - 1]
  const id = useId().replace(/:/g, '')
  const axis = useMemo(() => niceAxis(data.map((d) => d.v)), [data])
  const dates = useMemo(() => dateStyle(data.map((d) => d.t)), [data])
  const pctDigits = axis.ticks.some((v) => !Number.isInteger(v)) ? 1 : 0
  const yTick = (v: number) => (unit === 'usd' ? formatUsdShort(v) : formatPercent(v / 100, pctDigits))
  // ось и подпись итога — по ширине своего текста: «+19 814 356,24 $» терял «$» при поле 104 px (аудит 04.12.2026)
  const left = axisWidth(axis.ticks.map(yTick))
  const right = wide && last ? Math.max(72, textWidth(formatUnit(last.v, unit), 12, true) + 24) : 16
  return (
    // №9: кривая и заливка открываются слева направо — над областью графика едет «шторка» цвета карточки (только transform);
    // в конце точка «щёлкает» и появляется подпись итога (.eq-draw в theme.css). key — нарисовать заново
    <div key={String(drawKey)} className="eq-draw relative">
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart
          data={data}
          margin={{ top: 22, right, bottom: 0, left: 0 }}
          onMouseMove={(st) => {
            const idx = typeof st?.activeTooltipIndex === 'number' ? st.activeTooltipIndex : Number(st?.activeTooltipIndex)
            hover(Number.isFinite(idx) ? (data[idx]?.at ?? null) : null)
          }}
          onMouseLeave={() => hover(null)}
        >
          <defs>
            <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
              <stop offset={0} stopColor={color} stopOpacity={0.26} />
              <stop offset={1} stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={C.grid} vertical={false} />
          <XAxis
            dataKey="i"
            type="number"
            domain={['dataMin', 'dataMax']}
            {...axisProps}
            tickFormatter={(i: number) => (data[i] ? shortDate(data[i].t, dates) : '')}
            minTickGap={40}
          />
          <YAxis {...axisProps} width={left} tickFormatter={yTick} domain={[axis.lo, axis.hi]} ticks={axis.ticks} allowDataOverflow />
          <ReferenceLine y={0} stroke={C.muted} strokeOpacity={0.45} strokeDasharray="4 4" />
          {flowMarks.map((m) => (
            <ReferenceLine
              key={m.i}
              x={m.i}
              stroke={m.amount > 0 ? C.up : C.down}
              strokeOpacity={0.55}
              className="eq-flow"
              label={{ value: `${m.amount > 0 ? t.dashboard.charts.deposit : t.dashboard.charts.withdrawal} ${formatUsdShort(Math.abs(m.amount))}`, position: 'insideTopLeft', fill: C.muted, fontSize: 11 }}
            />
          ))}
          <Tooltip
            cursor={{ stroke: C.muted, strokeOpacity: 0.4 }}
            content={(props) => {
              const p = pointOf<EqRow>(props as TipProps<EqRow>)
              if (!p) return null
              return (
                <Tip>
                  <div className="text-muted">{p.n === 0 ? t.dashboard.charts.start : formatDateTime(p.at)}</div>
                  <div className={`mt-0.5 text-sm font-semibold ${pnlClass(p.v)}`}>{formatUnit(p.v, unit)}</div>
                  {p.n > 0 && (
                    <>
                      <div className="mt-1 flex justify-between gap-4">
                        <span className="text-muted">{p.symbol ?? t.dashboard.charts.trade}</span>
                        <span className={pnlClass(p.trade)}>{formatUnit(p.trade, unit)}</span>
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-muted">{t.dashboard.charts.fromPeak}</span>
                        <span>{p.fromPeak < -1e-9 ? formatUnit(p.fromPeak, unit) : t.dashboard.charts.atPeak}</span>
                      </div>
                    </>
                  )}
                </Tip>
              )
            }}
          />
          <Area
            type="monotone"
            dataKey="v"
            baseValue="dataMin"
            stroke={color}
            fill={`url(#${id}f)`}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4.5, fill: color, stroke: 'var(--color-surface)', strokeWidth: 2 }}
            isAnimationActive={false}
          />
          {last && (
            <ReferenceDot
              x={last.i}
              y={last.v}
              r={4.5}
              fill={color}
              stroke="var(--color-surface)"
              strokeWidth={2}
              label={{
                value: formatUnit(last.v, unit),
                position: wide ? 'right' : 'top',
                offset: 10,
                fill: 'var(--color-text)',
                fontSize: 12,
                fontWeight: 600,
                fontFamily: 'var(--font-sans)',
                ...(wide ? {} : { textAnchor: 'end' }),
              }}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
      {/* шторка над областью графика: слева ось Y, справа подпись итога, снизу ось X */}
      <div aria-hidden className="pointer-events-none absolute top-0 bottom-[30px] overflow-hidden" style={{ left, right }}>
        <div className="eq-curtain size-full bg-surface" />
      </div>
    </div>
  )
}

/** «2026-11-01» → подпись оси и подсказки в зависимости от того, что в столбике: день, неделя или месяц */
function barLabels(unit: BarUnit, t: ReturnType<typeof useT>) {
  const month = (d: string) => `${d.slice(5, 7)}.${d.slice(0, 4)}`
  if (unit === 'month') return { tick: month, title: (d: string) => fmt(t.dashboard.charts.monthOf, { m: month(d) }) }
  if (unit === 'week') return { tick: formatDayShort, title: (d: string) => fmt(t.dashboard.charts.weekOf, { d: formatDay(d) }) }
  return { tick: formatDayShort, title: formatDay }
}

/**
 * PnL по дням / неделям / месяцам. №10: наведённый столбик — целиком, остальные — бледнее (0.3);
 * highlight — столбик, подсвеченный снаружи (наведение на кривую капитала).
 */
export function DailyPnlChart({
  days,
  unit = 'day',
  height = HEIGHT,
  highlight = null,
}: {
  days: DayPnl[]
  unit?: BarUnit
  height?: number
  highlight?: string | null
}) {
  const t = useT()
  const labels = barLabels(unit, t)
  const [hovered, setHovered] = useState<string | null>(null)
  const active = hovered ?? highlight
  // деления считаем сами — тогда известна ширина подписей и ось не режет «650 тыс. $» (аудит 04.12.2026)
  const axis = useMemo(() => niceAxis([0, ...days.map((d) => d.pnl)]), [days])
  const yw = axisWidth(axis.ticks.map(formatUsdShort))
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={days}
        margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        onMouseMove={(st) => {
          const idx = Number(st?.activeTooltipIndex)
          setHovered(Number.isFinite(idx) ? (days[idx]?.date ?? null) : null)
        }}
        onMouseLeave={() => setHovered(null)}
      >
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="date" {...axisProps} tickFormatter={labels.tick} minTickGap={16} />
        <YAxis {...axisProps} width={yw} tickFormatter={formatUsdShort} domain={[axis.lo, axis.hi]} ticks={axis.ticks} allowDataOverflow />
        <ReferenceLine y={0} stroke={C.muted} strokeOpacity={0.45} strokeDasharray="4 4" />
        <Tooltip
          cursor={{ fill: C.grid, fillOpacity: 0.4 }}
          content={(props) => {
            const d = pointOf<DayPnl>(props as TipProps<DayPnl>)
            if (!d) return null
            return (
              <Tip>
                <div className="text-muted">{labels.title(d.date)}</div>
                <div className={`mt-0.5 font-medium ${pnlClass(d.pnl)}`}>{formatPnl(d.pnl)}</div>
                <div className="text-muted">{fmt(t.dashboard.tooltipTrades, { n: d.count })}</div>
              </Tip>
            )
          }}
        />
        {/* день в плюс / в минус — цвета палитры, как в календаре (владелец 22.12.2026; раньше — цвет кнопок и серый) */}
        <Bar dataKey="pnl" radius={[4, 4, 0, 0]} maxBarSize={28} {...anim()}>
          {days.map((d) => (
            <Cell
              key={d.date}
              fill={d.pnl >= 0 ? C.up : C.down}
              fillOpacity={active && d.date !== active ? 0.3 : 1}
              style={{ transition: 'fill-opacity 0.15s' }}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}
