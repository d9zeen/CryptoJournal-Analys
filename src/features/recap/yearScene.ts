/**
 * Рисунок года для «Итогов года» (canvas): кривая по дням, под ней — столбик на каждый месяц.
 * Один и тот же рисунок — в окне (YearCurve, весь год сразу) и в заставке (YearIntro, камера идёт за пером).
 * Камера — только окно [x0, x1] в днях и [lo, hi] в долларах: линия и буквы при наезде остаются чёткими.
 */
import { formatPnlShort } from '@/lib/format'
import { monotoneSample, yAt } from '@/lib/calc/monthCurve'
import type { YearRecap } from '@/lib/calc/recap'
import { rgba, type Pal } from './palette'

export type View = { x0: number; x1: number; lo: number; hi: number }
export type YearScene = {
  /** точки кривой в данных: [день от начала, накопленный PnL] */
  poly: [number, number][]
  /** всего дней */
  n: number
  maxUp: number
  maxDown: number
}

export function yearScene(recap: YearRecap): YearScene {
  const pts: [number, number][] = [[0, 0], ...recap.days.map((d, i): [number, number] => [i + 1, d.cum])]
  return {
    // сплайн считаем один раз в данных: по каждой оси он растягивается вместе с камерой
    poly: monotoneSample(pts, 0.25),
    n: recap.days.length,
    maxUp: Math.max(0, ...recap.months.map((m) => m.pnl)),
    maxDown: Math.max(0, ...recap.months.map((m) => -m.pnl)),
  }
}

/** Накопленный итог к моменту d (в днях, дробное) */
export const cumAt = (recap: YearRecap, d: number): number => {
  const i = Math.min(recap.days.length - 1, Math.max(0, Math.floor(d)))
  const before = i === 0 ? 0 : recap.days[i - 1].cum
  return before + (recap.days[i].cum - before) * Math.max(0, Math.min(1, d - i))
}

type Opts = {
  w: number
  h: number
  /** отступы слева и справа */
  pad: number
  /** высота полосы столбиков вместе с подписями месяцев */
  band: number
  pal: Pal
  fonts: string
  view: View
  /** докуда дошло перо, в днях; n — год нарисован */
  pen: number
  /** названия месяцев по порядку recap.months */
  names: string[]
  /** размер подписей, px */
  text: number
  hover?: number | null
  /** 0…1: гасим все столбики, кроме лучшего и худшего месяца */
  spotlight?: number
  marks?: { best: string; worst: string }
  /** для каждого месяца — сколько мс назад перо его закончило (круг вспышки); нет — не рисуем */
  since?: (monthIndex: number) => number | null
}

export function drawYear(ctx: CanvasRenderingContext2D, recap: YearRecap, scene: YearScene, o: Opts) {
  const { w, h, pad, pal, view, pen } = o
  const dark = pal.bg[0] + pal.bg[1] + pal.bg[2] < 300
  const done = pen >= scene.n
  const top = 18
  const B = h - o.band
  const X = (d: number) => pad + ((d - view.x0) / (view.x1 - view.x0)) * (w - pad * 2)
  const Y = (v: number) => top + ((view.hi - v) / (view.hi - view.lo)) * (B - top - 14)

  // выбранный месяц — подложка во всю высоту
  if (o.hover !== null && o.hover !== undefined && recap.months[o.hover]) {
    const m = recap.months[o.hover]
    ctx.fillStyle = rgba(pal.surface2, 0.9)
    ctx.beginPath()
    ctx.roundRect(X(m.from), 4, X(m.to + 1) - X(m.from), h - 8, 10)
    ctx.fill()
  }

  // границы месяцев
  ctx.lineWidth = 1
  ctx.strokeStyle = rgba(pal.border, 0.75)
  for (const m of recap.months.slice(1)) {
    const x = X(m.from)
    if (x < 0 || x > w) continue
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x, B)
    ctx.stroke()
  }
  // ноль
  const z = Y(0)
  if (z > top - 4 && z < B) {
    ctx.strokeStyle = rgba(pal.muted, 0.4)
    ctx.setLineDash([3, 5])
    ctx.beginPath()
    ctx.moveTo(view.x0 > 0 ? 0 : pad, z)
    ctx.lineTo(w - pad, z)
    ctx.stroke()
    ctx.setLineDash([])
  }

  // кривая до пера
  const pts: [number, number][] = []
  // камера у пера: слева линия уходит за край экрана, а не обрывается на отступе
  const from = view.x0 - (pad / (w - pad * 2)) * (view.x1 - view.x0) - 3
  for (const [d, v] of scene.poly) {
    if (d > pen) break
    if (d >= from) pts.push([X(d), Y(v)])
  }
  const tip: [number, number] = [X(Math.min(pen, scene.n)), Y(yAt(scene.poly, Math.min(pen, scene.n)))]
  pts.push(tip)
  if (pts.length > 1) {
    const path = () => {
      ctx.beginPath()
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    }
    path()
    ctx.lineTo(tip[0], B)
    ctx.lineTo(pts[0][0], B)
    ctx.closePath()
    const fill = ctx.createLinearGradient(0, top, 0, B)
    fill.addColorStop(0, rgba(pal.primary, dark ? 0.3 : 0.22))
    fill.addColorStop(1, rgba(pal.primary, 0))
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    path()
    ctx.strokeStyle = rgba(pal.primary, dark ? 0.2 : 0.14)
    ctx.lineWidth = 9
    ctx.stroke()
    path()
    ctx.strokeStyle = rgba(pal.primary)
    ctx.lineWidth = 2.6
    ctx.stroke()
  }

  // месяцы: точка на кривой, столбик, сумма, название
  const bandTop = B + o.text * 1.7
  const bandH = o.band - o.text * 5.1
  const span = scene.maxUp + scene.maxDown || 1
  const base = bandTop + (bandH * scene.maxUp) / span
  ctx.textAlign = 'center'
  recap.months.forEach((m, i) => {
    const xa = X(m.from)
    const xb = X(m.to + 1)
    if (xb < -40 || xa > w + 40) return
    const cx = (xa + xb) / 2
    const slot = xb - xa
    const started = pen > m.from
    const ended = pen >= m.to + 1
    ctx.font = `${o.hover === i ? 600 : 500} ${o.text}px ${o.fonts}`
    ctx.fillStyle = rgba(o.hover === i ? pal.text : pal.muted, started ? 1 : 0.45)
    ctx.fillText(o.names[i], cx, h - o.text * 0.6)
    if (!started || !m.count) return
    // пока перо внутри месяца, столбик живой: растёт, падает и меняет цвет вместе с итогом месяца
    const v = ended ? m.pnl : cumAt(recap, pen) - cumAt(recap, m.from)
    const tall = Math.min(bandH, (Math.abs(v) / span) * bandH)
    const bw = Math.min(84, slot * 0.58)
    const star = recap.bestMonth?.month === m.month || recap.worstMonth?.month === m.month
    const k = o.spotlight ?? 0
    const color = v >= 0 ? pal.up : pal.down
    ctx.fillStyle = rgba(color, star ? 0.92 : 0.92 - 0.5 * k)
    ctx.beginPath()
    ctx.roundRect(cx - bw / 2, v >= 0 ? base - tall : base, bw, Math.max(1.5, tall), Math.min(5, tall / 2))
    ctx.fill()
    const sum = formatPnlShort(v)
    ctx.font = `600 ${o.text}px ${o.fonts}`
    if (ctx.measureText(sum).width < slot - 4) {
      const y = v >= 0 ? base - tall - o.text * 0.55 : base + tall + o.text * 1.15
      ctx.fillStyle = rgba(pal.text, star ? 1 : 1 - 0.35 * k)
      ctx.fillText(sum, cx, y)
      if (k > 0 && star && o.marks) {
        const label = recap.bestMonth?.month === m.month ? o.marks.best : o.marks.worst
        ctx.font = `500 ${o.text}px ${o.fonts}`
        ctx.fillStyle = rgba(color, k)
        if (ctx.measureText(label).width < slot + 30) ctx.fillText(label, cx, v >= 0 ? y - o.text * 1.25 : base - o.text * 0.6)
      }
    }
    if (ended) {
      const x = X(m.to + 1)
      const y = Y(recap.days[m.to].cum)
      const age = o.since?.(i) ?? null
      if (age !== null && age < 900) {
        const q = 1 - Math.pow(1 - age / 900, 3)
        ctx.strokeStyle = rgba(color, 0.7 * (1 - q))
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(x, y, 5 + 24 * q, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.fillStyle = rgba(color)
      ctx.strokeStyle = rgba(o.text > 13 ? pal.bg : pal.surface)
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(x, y, 4.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  })
  ctx.textAlign = 'left'
  ctx.strokeStyle = rgba(pal.border)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(view.x0 > 0 ? 0 : pad, base)
  ctx.lineTo(w - pad, base)
  ctx.stroke()

  // перо
  if (!done && pen > 0) {
    const g = ctx.createRadialGradient(tip[0], tip[1], 0, tip[0], tip[1], 36)
    g.addColorStop(0, rgba(pal.primary, 0.6))
    g.addColorStop(0.45, rgba(pal.primary, 0.17))
    g.addColorStop(1, rgba(pal.primary, 0))
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(tip[0], tip[1], 36, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = rgba(pal.primary)
    ctx.strokeStyle = rgba(pal.bg)
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(tip[0], tip[1], 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
}

/** Шрифт сайта для canvas */
export const siteFonts = () => getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim() || 'sans-serif'

/** Названия месяцев на языке сайта: short — «янв», long — «январь» */
export function monthNames(recap: YearRecap, locale: string, style: 'short' | 'long'): string[] {
  const f = new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' })
  return recap.months.map((m) => {
    const s = f.format(new Date(`${m.month}-15T12:00:00Z`)).replace('.', '')
    return s[0].toUpperCase() + s.slice(1)
  })
}
