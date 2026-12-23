/**
 * Год в окне «Итоги года» (владелец 23.12.2026: «нарисовать кривую» и двенадцать месяцев): кривая PnL по дням, под ней столбик на каждый месяц.
 * Наведение или Tab по месяцу — карточка, нажатие — итоги этого месяца.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { fmt, plural, useT } from '@/i18n'
import { formatPercent, formatPnl, pnlClass } from '@/lib/format'
import { intlLocale } from '@/lib/locale'
import { prefersReducedMotion } from '@/lib/motion'
import { curveRange } from '@/lib/calc/monthCurve'
import type { YearRecap } from '@/lib/calc/recap'
import { eio, readPalette } from './palette'
import { drawYear, monthNames, siteFonts, yearScene } from './yearScene'

const H = 370
const PAD = 24
const BAND = 164
const REVEAL_MS = 1700

export function YearCurve({ recap, animate, onMonth }: { recap: YearRecap; animate: boolean; onMonth: (month: string) => void }) {
  const t = useT()
  const r = t.recap
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const hoverRef = useRef(hover)
  const redraw = useRef<() => void>(() => {})
  const names = useMemo(() => monthNames(recap, intlLocale(), 'long'), [recap])

  useEffect(() => {
    const el = box.current
    const cv = canvas.current
    const ctx = cv?.getContext('2d')
    if (!el || !cv || !ctx) return
    const scene = yearScene(recap)
    const range = curveRange(recap.days.map((d) => d.cum))
    const short = monthNames(recap, intlLocale(), 'short')
    const fonts = siteFonts()
    let pal = readPalette(el)
    let w = 0
    let pen = scene.n
    const draw = () => {
      if (!w) return
      const dpr = cv.width / w
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, H)
      drawYear(ctx, recap, scene, { w, h: H, pad: PAD, band: BAND, pal, fonts, view: { x0: 0, x1: scene.n, ...range }, pen, names: short, text: 12.5, hover: hoverRef.current })
    }
    const size = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      w = el.clientWidth
      cv.width = Math.round(w * dpr)
      cv.height = Math.round(H * dpr)
      draw()
    }
    redraw.current = draw
    size()
    let raf = 0
    if (animate && !prefersReducedMotion()) {
      const t0 = performance.now()
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / REVEAL_MS)
        pen = eio(k) * scene.n
        draw()
        if (k < 1) raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    }
    const ro = new ResizeObserver(size)
    ro.observe(el)
    const mo = new MutationObserver(() => {
      pal = readPalette(el)
      draw()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant', 'data-palette'] })
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
    }
  }, [recap, animate])

  useEffect(() => {
    hoverRef.current = hover
    redraw.current()
  }, [hover])

  const n = recap.days.length
  const at = (d: number) => `calc(${PAD}px + (100% - ${PAD * 2}px) * ${(d / n).toFixed(5)})`
  const card = hover === null ? null : recap.months[hover]
  return (
    <div className="-mx-6 mt-4">
      <div ref={box} data-year-curve className="relative" style={{ height: H }} onPointerLeave={() => setHover(null)}>
        <canvas
          ref={canvas}
          className="absolute inset-0 h-full w-full"
          role="img"
          aria-label={fmt(r.year.curveLabel, { n: plural(recap.summary.closed, r.tradesN), pnl: formatPnl(recap.summary.totalPnl) })}
        />
        {recap.months.map((m, i) => (
          <button
            key={m.month}
            type="button"
            data-year-month={m.month}
            disabled={!m.count}
            aria-label={fmt(r.year.monthLabel, { month: names[i], pnl: formatPnl(m.pnl), n: plural(m.count, r.tradesN) })}
            onPointerEnter={() => setHover(m.count ? i : null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onClick={() => onMonth(m.month)}
            className="absolute inset-y-1 rounded-[10px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            style={{ left: at(m.from), width: `calc((100% - ${PAD * 2}px) * ${((m.to + 1 - m.from) / n).toFixed(5)})` }}
          />
        ))}
        {card && hover !== null && (
          <div
            data-year-card
            className="pointer-events-none absolute top-3 z-10 w-[220px] rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm shadow-xl"
            // первая половина года — карточка справа от месяца, вторая — слева: сам месяц не закрываем
            style={hover < recap.months.length / 2 ? { left: `calc(${at(card.to + 1)} + 8px)` } : { right: `calc(100% - ${at(card.from)} + 8px)` }}
          >
            <p className="flex items-baseline justify-between gap-3">
              <span className="font-medium">{names[hover]}</span>
              <span className={`num font-semibold ${pnlClass(card.pnl)}`}>{formatPnl(card.pnl)}</span>
            </p>
            <p className="mt-1 text-xs text-muted">
              {plural(card.count, r.tradesN)} · {r.winrate.toLowerCase()} {formatPercent(card.winrate, 0)}
            </p>
            <p className="mt-2 flex justify-between gap-3 border-t border-border pt-2 text-xs">
              <span className="text-muted">{r.year.sinceStart}</span>
              <span className={`num font-semibold ${pnlClass(recap.days[card.to].cum)}`}>{formatPnl(recap.days[card.to].cum)}</span>
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
