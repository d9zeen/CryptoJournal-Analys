/**
 * Кривая капитала в превью на главной — простым SVG, без Recharts (аудит 04.12.2026: 106 КБ библиотеки ради одной линии,
 * крупный контент главной на медленном 3G — 7,1 с). Вид — как EquityChart «Статистики»: одна фиолетовая линия с мягкой заливкой,
 * сетка по Y, пунктир нуля, точка с итогом справа, «шторка» слева направо (.eq-curtain); мышь — точка и подсказка с датой и суммой.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useT } from '@/i18n'
import { formatDateTime, formatPnl, formatUsdShort, pnlClass } from '@/lib/format'
import { axisWidth, niceAxis, textWidth } from '@/lib/calc/axis'
import { useMediaQuery } from '@/lib/useMediaQuery'
import type { EquityPoint } from '@/lib/calc/stats'
import { dateStyle, shortDate, withTime } from '@/features/dashboard/equityTime'

const TOP = 22
const BOTTOM = 30

/** ground — цвет карточки под графиком: им красятся «шторка» и ободок точек, иначе, пока линия рисуется, виден чужой прямоугольник */
export function LandingEquity({ points, height = 380, ground = 'surface' }: { points: EquityPoint[]; height?: number; ground?: 'surface' | 'bg' }) {
  const t = useT()
  const id = useId().replace(/:/g, '')
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    setW(el.clientWidth)
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const wide = useMediaQuery('(min-width: 640px)')
  const data = useMemo(() => withTime(points), [points])
  const axis = useMemo(() => niceAxis(data.map((d) => d.cum)), [data])
  const dates = useMemo(() => dateStyle(data.map((d) => d.t)), [data])
  // поля — по ширине подписей (как в EquityChart): ничего не обрезается
  const LEFT = axisWidth(axis.ticks.map(formatUsdShort)) - 4
  const lastCum = data[data.length - 1]?.cum
  const right = wide && lastCum !== undefined ? Math.max(72, textWidth(formatPnl(lastCum), 12, true) + 24) : 16
  const [hover, setHover] = useState<number | null>(null)

  const iw = Math.max(1, w - LEFT - right)
  const ih = height - TOP - BOTTOM
  const n = data.length
  const x = (i: number) => LEFT + (n > 1 ? i / (n - 1) : 0) * iw
  const y = (v: number) => TOP + (1 - (v - axis.lo) / (axis.hi - axis.lo || 1)) * ih
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.cum).toFixed(1)}`).join('')
  const area = n ? `${line}L${x(n - 1).toFixed(1)},${TOP + ih}L${LEFT},${TOP + ih}Z` : ''
  const last = data[n - 1]
  // подписи оси X: 5 точек по порядку, без стартовой (у неё нет времени сделки)
  const xTicks = n > 2 ? [1, 2, 3, 4, 5].map((k) => Math.round(1 + ((n - 2) * (k - 1)) / 4)) : []
  const hp = hover !== null ? data[hover] : null

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'mouse' || n < 2) return
    const r = e.currentTarget.getBoundingClientRect()
    const k = Math.round(((e.clientX - r.left - LEFT) / iw) * (n - 1))
    setHover(Math.max(0, Math.min(n - 1, k)))
  }

  return (
    <div ref={box} data-landing-equity className="eq-draw relative" style={{ height }}>
      {w > 0 && (
        <svg width={w} height={height} className="block" onPointerMove={onMove} onPointerLeave={() => setHover(null)} aria-hidden>
          <defs>
            <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
              <stop offset={0} stopColor="var(--color-chart)" stopOpacity={0.26} />
              <stop offset={1} stopColor="var(--color-chart)" stopOpacity={0} />
            </linearGradient>
          </defs>
          {axis.ticks.map((v) => (
            <g key={v}>
              <line x1={LEFT} x2={LEFT + iw} y1={y(v)} y2={y(v)} stroke="var(--color-border)" />
              <text x={LEFT - 8} y={y(v)} dy="0.32em" textAnchor="end" fill="var(--color-muted)" fontSize={11}>
                {formatUsdShort(v)}
              </text>
            </g>
          ))}
          {axis.lo < 0 && axis.hi > 0 && <line x1={LEFT} x2={LEFT + iw} y1={y(0)} y2={y(0)} stroke="var(--color-muted)" strokeOpacity={0.45} strokeDasharray="4 4" />}
          {xTicks.map((i) => (
            <text key={i} x={x(i)} y={TOP + ih + 20} textAnchor="middle" fill="var(--color-muted)" fontSize={11}>
              {shortDate(data[i].t, dates)}
            </text>
          ))}
          <path d={area} fill={`url(#${id}f)`} />
          <path d={line} fill="none" stroke="var(--color-chart)" strokeWidth={2} strokeLinejoin="round" />
          {hp && hover !== null && (
            <>
              <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={TOP + ih} stroke="var(--color-muted)" strokeOpacity={0.4} />
              <circle cx={x(hover)} cy={y(hp.cum)} r={4.5} fill="var(--color-chart)" stroke={`var(--color-${ground})`} strokeWidth={2} />
            </>
          )}
          {last && (
            <g className="eq-end">
              <circle cx={x(n - 1)} cy={y(last.cum)} r={4.5} fill="var(--color-chart)" stroke={`var(--color-${ground})`} strokeWidth={2} />
              <text
                x={wide ? x(n - 1) + 10 : x(n - 1)}
                y={wide ? y(last.cum) : y(last.cum) - 10}
                dy={wide ? '0.32em' : 0}
                textAnchor={wide ? 'start' : 'end'}
                fill="var(--color-text)"
                fontSize={12}
                fontWeight={600}
              >
                {formatPnl(last.cum)}
              </text>
            </g>
          )}
        </svg>
      )}
      {hp && hover !== null && (
        <div
          className="num pointer-events-none absolute z-10 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs shadow-lg"
          style={{ left: Math.min(x(hover) + 12, w - 170), top: TOP }}
        >
          <div className="text-muted">{hp.n === 0 ? t.dashboard.charts.start : formatDateTime(hp.at)}</div>
          <div className={`mt-0.5 text-sm font-semibold ${pnlClass(hp.cum)}`}>{formatPnl(hp.cum)}</div>
        </div>
      )}
      {/* шторка над областью графика: слева ось Y, справа подпись итога, снизу ось X */}
      <div aria-hidden className="pointer-events-none absolute top-0 overflow-hidden" style={{ left: LEFT, right, bottom: BOTTOM }}>
        <div className={`eq-curtain size-full ${ground === 'bg' ? 'bg-bg' : 'bg-surface'}`} />
      </div>
    </div>
  )
}
