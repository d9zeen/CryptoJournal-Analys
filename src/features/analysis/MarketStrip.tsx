/**
 * Рынки в «Разборе» (23.12.2026, владелец: плашки «вообще не нравятся, сделай что-то от себя»): вместо кнопок — сами рынки.
 * У каждого — результат за период и его кривая. Все кривые в ОДНОМ масштабе и на одной общей линии нуля: сразу видно, какой рынок
 * тянет счёт вверх, а какой вниз. Нажал — весь разбор только по нему: его кривая в цвете, остальные тихие.
 * Торгуете одним рынком — полосы нет (выбирать не из чего, итог есть в таблице). Рынок без сделок за период — только если он выбран (ссылка ?market=spot).
 */
import { useMemo, useRef } from 'react'
import { plural, useT } from '@/i18n'
import { AnimatedNumber } from '@/components/AnimatedNumber'
import { MARKET_TABS, marketTabOf, type MarketTab } from '@/features/trades/filters'
import { monotonePath } from '@/lib/calc/monthCurve'
import { closedTrades, downsampleEquity, equityCurve, type StatTrade } from '@/lib/calc/stats'
import { formatPnl, pnlClass } from '@/lib/format'
import { radioKeys } from '@/lib/radioKeys'
import type { MarketType } from '@/lib/calc/trade'

/** поле рисунка (растягивается по колонке): кривая — от 0 до END, дальше запас, чтобы соседние не слипались */
const W = 100
const END = 90
const H = 60
const PAD = 5

type Strip = { key: MarketTab; count: number; pnl: number; line: string; area: string; end: number; zero: number }

/** рынки со сделками (и выбранный) + их кривые в общем масштабе; первым — «Все» */
function strips(trades: (StatTrade & { market_type: MarketType })[], value: MarketTab): Strip[] {
  const raw = (['', ...MARKET_TABS] as MarketTab[])
    .map((key) => {
      const closed = closedTrades(key ? trades.filter((tr) => marketTabOf(tr.market_type) === key) : trades)
      const cum = [0, ...downsampleEquity(equityCurve(closed), 60).map((p) => p.cum)]
      return { key, count: closed.length, pnl: cum[cum.length - 1], cum }
    })
    .filter((s) => !s.key || s.count > 0 || s.key === value)
  const all = raw.flatMap((s) => s.cum)
  const [lo, hi] = [Math.min(...all), Math.max(...all)]
  const y = (v: number) => (hi === lo ? H - PAD : PAD + ((hi - v) / (hi - lo)) * (H - 2 * PAD))
  return raw.map(({ cum, ...s }) => {
    const pts = cum.map((v, i) => ({ x: (i / Math.max(1, cum.length - 1)) * END, y: y(v) }))
    const line = s.count ? monotonePath(pts) : ''
    return { ...s, line, area: line && `${line}L${END},${y(0)}L0,${y(0)}Z`, end: y(s.pnl) / H, zero: y(0) }
  })
}

export function MarketStrip({ trades, value, rollKey, onChange }: { trades: (StatTrade & { market_type: MarketType })[]; value: MarketTab; rollKey: string; onChange: (v: MarketTab) => void }) {
  const t = useT()
  const m = t.trades.market
  const items = useMemo(() => strips(trades, value), [trades, value])
  // «Все» и один-единственный рынок — это одно и то же: выбирать не из чего. Но если рынков уже было несколько,
  // при смене периода полоса остаётся: иначе на «неделе» с одними фьючерсами она пропадала бы
  const several = useRef(false)
  if (items.length > 2) several.current = true
  if (!several.current && !value) return null
  return (
    <div role="tablist" aria-label={m.label} onKeyDown={radioKeys} data-market-tabs className="grid grid-cols-2 gap-y-6 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none">
      {items.map((s) => {
        const active = s.key === value
        return (
          <button
            key={s.key || 'all'}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            data-market={s.key || 'all'}
            onClick={() => onChange(s.key)}
            className="group flex min-w-0 flex-col rounded-md text-left"
          >
            <span className={`flex max-w-full items-baseline gap-2 pr-3 text-sm transition-colors ${active ? 'font-medium text-text' : 'text-muted group-hover:text-text'}`}>
              <span className="truncate">{s.key ? m[s.key] : m.all}</span>
              <span className="hidden truncate text-xs font-normal text-muted lg:inline">{plural(s.count, t.dashboard.calendar.tradesN)}</span>
            </span>
            <span
              data-money
              className={`hero-figure mt-1 text-xl font-medium whitespace-nowrap sm:text-2xl ${pnlClass(s.pnl)}`}
            >
              <AnimatedNumber value={s.pnl} format={formatPnl} rollKey={rollKey} />
            </span>
            {/* кривая: у выбранного — цветом графиков с заливкой, у остальных — тонкая серая; линия нуля общая на всю ширину */}
            <span aria-hidden className="relative mt-3 block h-12 w-full overflow-hidden sm:h-16">
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
                <line x1={0} x2={W} y1={s.zero} y2={s.zero} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                <path d={s.area} className={`fill-chart transition-opacity duration-300 ${active ? 'opacity-15' : 'opacity-0'}`} />
                <path
                  d={s.line}
                  fill="none"
                  strokeWidth={active ? 2.25 : 1.5}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  className={`transition-[stroke,opacity] duration-300 ${active ? 'stroke-chart' : 'stroke-muted opacity-45 group-hover:opacity-100'}`}
                />
              </svg>
              {s.count > 0 && (
                <span
                  className={`absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-chart transition-opacity duration-300 ${active ? 'opacity-100' : 'opacity-0'}`}
                  style={{ left: `${END}%`, top: `${s.end * 100}%` }}
                />
              )}
              <span key={rollKey} className="eq-curtain absolute inset-0 bg-bg" />
            </span>
          </button>
        )
      })}
    </div>
  )
}
