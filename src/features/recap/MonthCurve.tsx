/**
 * Кривая месяца в окне «Итоги месяца» (canvas во всю ширину окна).
 * Светящаяся фиолетовая линия по сделкам (до сделки уровень держится, потом мягкий шаг — lib/calc/monthCurve.ts),
 * маленькие точки сделок цветом плюс / минус, пунктир — только у нуля, под кривой полоса дней (цвет — итог дня).
 * Наведение — карточка сделки (у кривой) или дня (у полосы). При открытии без заставки линия рисуется пером за 1,7 с.
 * Линзы по датам больше нет (владелец 23.12.2026: «убирай эту крутилку по датам»); «лесенки» прошлого месяца — тоже.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { fmt, plural, useT } from '@/i18n'
import { useTimeZone } from '@/lib/useTimeZone'
import { zonedMidnight, zonedParts } from '@/lib/tz'
import { dtf, formatPnl, formatPnlShort, pnlClass } from '@/lib/format'
import { intlLocale } from '@/lib/locale'
import { prefersReducedMotion } from '@/lib/motion'
import { curveRange, holdSeries, monotoneSample, yAt } from '@/lib/calc/monthCurve'
import type { RecapDay } from '@/lib/calc/recap'
import { CoinChip } from '@/features/portfolio/CoinChip'

export type CurveTrade = { id: string; exit_at: string; pnl: number; symbol: string; hasStop: boolean }

type Pt = CurveTrade & { t: number; cum: number }
type Rgb = [number, number, number]
type Pal = Record<'bg' | 'surface' | 'surface2' | 'border' | 'text' | 'muted' | 'primary' | 'up' | 'down', Rgb>

const TOKENS: Record<keyof Pal, string> = {
  bg: '--color-bg',
  surface: '--color-surface',
  surface2: '--color-surface-2',
  border: '--color-border',
  text: '--color-text',
  muted: '--color-muted',
  primary: '--color-primary',
  up: '--color-up',
  down: '--color-down',
}
/** высота рисунка и отступы */
const H = 360
const LEFT = 24
const RIGHT = 72
const TOP = 22
const BOTTOM = 80
const REVEAL_MS = 1700

/** Цвета темы для canvas: из CSS-переменных (меняются темой, оттенком и палитрой) */
function readPalette(el: HTMLElement): Pal {
  const probe = document.createElement('i')
  probe.style.display = 'none'
  el.appendChild(probe)
  const out = {} as Pal
  for (const k of Object.keys(TOKENS) as (keyof Pal)[]) {
    probe.style.color = `var(${TOKENS[k]})`
    const n = (getComputedStyle(probe).color.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number)
    out[k] = [n[0], n[1], n[2]]
  }
  probe.remove()
  return out
}
const rgba = (c: Rgb, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
const eio = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)

type Card = { x: number; y: number; kind: 'trade'; tr: Pt } | { x: number; y: number; kind: 'day'; day: RecapDay }

export function MonthCurve({ month, trades, days, animate, onProgress }: {
  month: string
  trades: readonly CurveTrade[]
  days: readonly RecapDay[]
  /** рисовать линию при открытии (после заставки — нет: кривую только что показали) */
  animate: boolean
  /** итог под пером, пока линия рисуется; null — дорисовали */
  onProgress?: (v: number | null) => void
}) {
  const t = useT()
  const r = t.recap
  const tz = useTimeZone()
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [card, setCard] = useState<Card | null>(null)
  const len = days.length || 30

  const pts = useMemo<Pt[]>(() => {
    const start = zonedMidnight(`${month}-01`, tz).getTime()
    let cum = 0
    return [...trades]
      .sort((a, b) => a.exit_at.localeCompare(b.exit_at))
      .map((tr) => ({ ...tr, t: Math.min(len, Math.max(0, (Date.parse(tr.exit_at) - start) / 864e5)), cum: (cum += tr.pnl) }))
  }, [trades, month, tz, len])

  const time = (iso: string) => dtf(intlLocale(), { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(iso))
  const dayLabel = (date: string, long: boolean) =>
    long ? dtf(intlLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`)) : String(Number(date.slice(8, 10)))

  // геометрия для наведения — та же, что у рисунка
  const geo = useRef({ w: 0, X: (tm: number) => tm, Y: (v: number) => v })

  useEffect(() => {
    const cv = canvas.current
    const box = wrap.current
    if (!cv || !box) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    const css = getComputedStyle(document.documentElement)
    const sans = css.getPropertyValue('--font-sans').trim() || 'sans-serif'
    const mono = css.getPropertyValue('--font-mono').trim() || 'monospace'
    let pal = readPalette(box)
    let dpr = 1
    let w = 0
    let reveal = len
    const range = curveRange(pts.map((p) => p.cum))
    // шаг к новому итогу — плавный, до ¾ дня (как кривая заставки, не «ступенькой»)
    const series = holdSeries(pts, len, 0.75)
    const maxDay = Math.max(1, ...days.map((d) => Math.abs(d.pnl)))
    const X = (tm: number) => LEFT + (tm / len) * (w - LEFT - RIGHT)
    const Y = (v: number) => TOP + ((range.hi - v) / (range.hi - range.lo)) * (H - TOP - BOTTOM)

    const size = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      w = box.clientWidth
      cv.width = Math.round(w * dpr)
      cv.height = Math.round(H * dpr)
      geo.current = { w, X, Y }
    }

    const draw = () => {
      if (!w) return
      const dark = pal.bg[0] + pal.bg[1] + pal.bg[2] < 300
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, H)
      const R = w - RIGHT
      const B = H - BOTTOM
      const z = Y(0)

      // ноль — пунктир (единственный пунктир на графике)
      ctx.strokeStyle = rgba(pal.muted, 0.4)
      ctx.setLineDash([3, 5])
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(LEFT, z)
      ctx.lineTo(R, z)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.font = `500 11.5px ${mono}`
      ctx.fillStyle = rgba(pal.muted, 0.9)
      ctx.fillText(formatPnlShort(0), R + 8, z + 4)

      // подписи дней: 1, 5, 10 … и последний
      ctx.font = `500 11.5px ${sans}`
      ctx.textAlign = 'center'
      days.forEach((d, i) => {
        if (i === 0 || i === len - 1 || (i + 1) % 5 === 0) ctx.fillText(dayLabel(d.date, i === 0 || i === len - 1), (X(i) + X(i + 1)) / 2, H - 10)
      })
      ctx.textAlign = 'left'

      // полоса дней — цвет итога дня
      const sy = H - 70
      days.forEach((d, i) => {
        const x0 = X(i) + 1
        const cw = X(i + 1) - 1 - x0
        if (cw < 1) return
        const alpha = d.count ? 0.2 + 0.6 * Math.sqrt(Math.abs(d.pnl) / maxDay) : 0.08
        ctx.fillStyle = d.count ? rgba(d.pnl >= 0 ? pal.up : pal.down, alpha) : rgba(pal.muted, alpha)
        ctx.beginPath()
        ctx.roundRect(x0, sy, cw, 26, Math.min(6, cw / 3))
        ctx.fill()
      })

      // кривая
      const poly = monotoneSample(series.map(([tm, v]) => [X(tm), Y(v)] as [number, number]))
      const rx = Math.min(w, X(reveal))
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, rx, H)
      ctx.clip()
      const path = () => {
        ctx.beginPath()
        poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      }
      path()
      ctx.lineTo(poly[poly.length - 1][0], B)
      ctx.lineTo(poly[0][0], B)
      ctx.closePath()
      const fill = ctx.createLinearGradient(0, TOP, 0, B)
      fill.addColorStop(0, rgba(pal.primary, dark ? 0.32 : 0.24))
      fill.addColorStop(1, rgba(pal.primary, 0))
      ctx.fillStyle = fill
      ctx.fill()
      // ниже нуля — тихий красный между нулём и линией
      if (z > TOP - 6 && z < B) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(0, z, w, B - z)
        ctx.clip()
        ctx.beginPath()
        ctx.moveTo(poly[0][0], z)
        poly.forEach(([x, y]) => ctx.lineTo(x, y))
        ctx.lineTo(poly[poly.length - 1][0], z)
        ctx.closePath()
        const under = ctx.createLinearGradient(0, z, 0, B)
        under.addColorStop(0, rgba(pal.down, dark ? 0.04 : 0.03))
        under.addColorStop(1, rgba(pal.down, dark ? 0.2 : 0.14))
        ctx.fillStyle = under
        ctx.fill()
        ctx.restore()
      }
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      path()
      ctx.strokeStyle = rgba(pal.primary, dark ? 0.22 : 0.16)
      ctx.lineWidth = 8
      ctx.stroke()
      ctx.shadowColor = rgba(pal.primary, dark ? 0.9 : 0.5)
      ctx.shadowBlur = dark ? 16 : 9
      path()
      ctx.strokeStyle = rgba(pal.primary)
      ctx.lineWidth = 2.4
      ctx.stroke()
      ctx.shadowBlur = 0
      ctx.restore()

      // сделки — маленькие точки плюс / минус
      for (const p of pts) {
        if (p.t > reveal) continue
        ctx.fillStyle = rgba(p.pnl >= 0 ? pal.up : pal.down)
        ctx.strokeStyle = rgba(pal.surface)
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(X(p.t), Y(p.cum), 3, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }

      // перо, пока линия рисуется
      if (reveal < len) {
        const y = yAt(poly, rx)
        const g = ctx.createRadialGradient(rx, y, 0, rx, y, 30)
        g.addColorStop(0, rgba(pal.primary, 0.7))
        g.addColorStop(1, rgba(pal.primary, 0))
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(rx, y, 30, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = dark ? rgba(pal.text) : rgba(pal.primary)
        ctx.beginPath()
        ctx.arc(rx, y, 3.4, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    size()
    let raf = 0
    if (animate && !prefersReducedMotion()) {
      reveal = 0
      const t0 = performance.now()
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / REVEAL_MS)
        reveal = eio(k) * len
        onProgress?.(k < 1 ? pts.filter((p) => p.t <= reveal).reduce((a, p) => a + p.pnl, 0) : null)
        draw()
        if (k < 1) raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    } else draw()

    const ro = new ResizeObserver(() => {
      size()
      draw()
    })
    ro.observe(box)
    // тема / оттенок / палитра сменились при открытом окне — перечитать цвета
    const mo = new MutationObserver(() => {
      pal = readPalette(box)
      draw()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant', 'data-palette'] })
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
      onProgress?.(null)
    }
  }, [pts, days, len, animate])

  const onMove = (e: React.PointerEvent) => {
    const g = geo.current
    if (!wrap.current || !g.w) return
    const rect = wrap.current.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    // у полосы дней — карточка дня
    if (py > H - 74 && py < H - 40) {
      const i = Math.max(0, Math.min(len - 1, Math.floor(((px - LEFT) / (g.w - LEFT - RIGHT)) * len)))
      setCard({ kind: 'day', day: days[i], x: px, y: H - 78 })
      return
    }
    // у кривой — ближайшая сделка
    let best: Pt | null = null
    let bd = 36
    for (const p of pts) {
      const d = Math.hypot(g.X(p.t) - px, g.Y(p.cum) - py)
      if (d < bd) {
        bd = d
        best = p
      }
    }
    setCard(best ? { kind: 'trade', tr: best, x: g.X(best.t), y: g.Y(best.cum) } : null)
  }

  const total = pts.length ? pts[pts.length - 1].cum : 0
  return (
    <div className="-mx-6 mt-4">
      <div ref={wrap} data-recap-curve className="relative" style={{ height: H }} onPointerMove={onMove} onPointerLeave={() => setCard(null)}>
        <canvas ref={canvas} className="absolute inset-0 h-full w-full" role="img" aria-label={fmt(r.curveLabel, { n: plural(pts.length, r.tradesN), pnl: formatPnl(total) })} />
        {card && <CurveCard card={card} when={(iso) => `${dayLabel(zonedParts(iso, tz).date, true)}, ${time(iso)}`} width={geo.current.w} />}
      </div>
    </div>
  )
}

function CurveCard({ card, when, width }: { card: Card; when: (iso: string) => string; width: number }) {
  const t = useT()
  const r = t.recap
  const date = (iso: string) => dtf(intlLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`))
  const left = Math.min(width - 236, Math.max(12, card.x + 16))
  return (
    <div
      data-curve-card={card.kind}
      className="pointer-events-none absolute z-10 w-[220px] rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm shadow-xl"
      style={card.kind === 'day' ? { left, bottom: H - card.y } : { left, top: Math.max(4, card.y - 44) }}
    >
      {card.kind === 'trade' ? (
        <>
          <p className="text-xs text-muted">{when(card.tr.exit_at)}</p>
          <p className="mt-1.5 flex items-center justify-between gap-3">
            <CoinChip symbol={card.tr.symbol} size="xs" />
            <span className={`num font-semibold ${pnlClass(card.tr.pnl)}`}>{formatPnl(card.tr.pnl)}</span>
          </p>
          {!card.tr.hasStop && <p className="mt-1 text-xs text-muted">{r.noStop}</p>}
          <p className="mt-2 flex justify-between gap-3 border-t border-border pt-2 text-xs">
            <span className="text-muted">{r.sinceStart}</span>
            <span className={`num font-semibold ${pnlClass(card.tr.cum)}`}>{formatPnl(card.tr.cum)}</span>
          </p>
        </>
      ) : (
        <>
          <p className="flex justify-between gap-3 text-xs text-muted">
            <span>{date(card.day.date)}</span>
            <span>{card.day.count ? plural(card.day.count, r.tradesN) : r.noTrades}</span>
          </p>
          {card.day.count > 0 && <p className={`num mt-1 font-semibold ${pnlClass(card.day.pnl)}`}>{formatPnl(card.day.pnl)}</p>}
        </>
      )}
    </div>
  )
}
