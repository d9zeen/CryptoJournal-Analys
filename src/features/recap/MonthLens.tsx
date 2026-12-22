/**
 * «Линза» — кривая месяца в окне «Итоги месяца» (вариант C владельца 22.12.2026: «вариант C мне нравится»;
 * точки маленькие красные / зелёные, без «лесенки» прошлого месяца, пунктир — только у нуля).
 *
 * Canvas во всю ширину окна: светящаяся фиолетовая линия по сделкам (кривая капитала, как на «Статистике»),
 * под ней полоса дней. Курсор — линза: дни под ним раздвигаются, соседние сжимаются (lib/calc/lens.ts),
 * и сделки одного дня расходятся — у каждой подпись «монета · время · PnL». При открытии линия рисуется,
 * потом линза сама проезжает по месяцу и встаёт на главный день (худший, если он съел больше 40 % убытков, иначе лучший).
 * «Уменьшить движение» — без рисования и проезда: линза сразу стоит на главном дне, за мышью ходит без сглаживания.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { fmt, plural, useT } from '@/i18n'
import { useTimeZone } from '@/lib/useTimeZone'
import { zonedMidnight, zonedParts } from '@/lib/tz'
import { dtf, formatPnl, formatPnlShort, pnlClass } from '@/lib/format'
import { intlLocale } from '@/lib/locale'
import { baseCoin } from '@/lib/coin'
import { prefersReducedMotion } from '@/lib/motion'
import { curveRange, holdSeries, invertWarp, lensWarp, monotoneSample, yAt, type Warp } from '@/lib/calc/lens'
import type { RecapDay } from '@/lib/calc/recap'
import { CoinChip } from '@/features/portfolio/CoinChip'

export type LensTrade = { id: string; exit_at: string; pnl: number; symbol: string; hasStop: boolean }

type Pt = LensTrade & { t: number; cum: number; i: number }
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
/** сила линзы, её ширина (доля месяца), высота полосы дней и отступы рисунка */
const AMOUNT = 34
const SIGMA = 0.032
const H = 400
const LEFT = 24
const RIGHT = 72
const TOP = 26
const BOTTOM = 86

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

type Card = { x: number; y: number; kind: 'trade'; tr: Pt } | { x: number; y: number; kind: 'day'; day: RecapDay }

export function MonthLens({ month, trades, days, animate, onProgress }: {
  month: string
  trades: readonly LensTrade[]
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
  const [touched, setTouched] = useState(false)
  const len = days.length || 30

  const pts = useMemo<Pt[]>(() => {
    const start = zonedMidnight(`${month}-01`, tz).getTime()
    let cum = 0
    return [...trades]
      .sort((a, b) => a.exit_at.localeCompare(b.exit_at))
      .map((tr, i) => ({ ...tr, i, t: Math.min(len, Math.max(0, (Date.parse(tr.exit_at) - start) / 864e5)), cum: (cum += tr.pnl) }))
  }, [trades, month, tz, len])

  // главный день: худший, если он съел больше 40 % убытков, иначе лучший
  const focusDay = useMemo(() => {
    const loss = pts.reduce((s, p) => s + Math.min(0, p.pnl), 0)
    const traded = days.map((d, i) => ({ ...d, i })).filter((d) => d.count > 0)
    if (!traded.length) return null
    const worst = traded.reduce((a, d) => (d.pnl < a.pnl ? d : a))
    const best = traded.reduce((a, d) => (d.pnl > a.pnl ? d : a))
    return worst.pnl < 0 && loss < 0 && worst.pnl / loss > 0.4 ? worst : best.pnl > 0 ? best : worst
  }, [pts, days])
  const focusU = focusDay ? (focusDay.i + 0.5) / len : 0.5

  const time = (iso: string) => dtf(intlLocale(), { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(iso))
  const dayLabel = (date: string, long: boolean) =>
    long ? dtf(intlLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`)) : String(Number(date.slice(8, 10)))

  // всё, что меняется каждый кадр, — в ref, без перерисовки React
  const lensRef = useRef<{ X: (tm: number) => number; Y: (v: number) => number; warp: () => Warp; kick: () => void } | null>(null)
  const stopSweep = useRef(() => {})
  const st = useRef({ f: focusU, a: 0, tf: focusU, ta: 0, reveal: len, raf: 0, v: 0, last: 0, w: 0, pal: null as Pal | null, sans: 'sans-serif', mono: 'monospace' })

  useEffect(() => {
    const cv = canvas.current
    const box = wrap.current
    if (!cv || !box) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    const s = st.current
    const reduced = prefersReducedMotion()
    const css = getComputedStyle(document.documentElement)
    s.sans = css.getPropertyValue('--font-sans').trim() || 'sans-serif'
    s.mono = css.getPropertyValue('--font-mono').trim() || 'monospace'
    s.pal = readPalette(box)
    let dpr = 1
    let warp: Warp = (u) => u
    const range = curveRange(pts.map((p) => p.cum))
    const series = holdSeries(pts, len)
    const maxDay = Math.max(1, ...days.map((d) => Math.abs(d.pnl)))

    const size = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      s.w = box.clientWidth
      cv.width = Math.round(s.w * dpr)
      cv.height = Math.round(H * dpr)
    }
    const X = (tm: number) => LEFT + warp(tm / len) * (s.w - LEFT - RIGHT)
    const Y = (v: number) => TOP + ((range.hi - v) / (range.hi - range.lo)) * (H - TOP - BOTTOM)

    const pill = (x: number, y: number, parts: [string, Rgb | null][], align: 'c' | 'l' = 'c') => {
      const pal = s.pal!
      ctx.font = `600 12px ${s.sans}`
      const ws = parts.map(([p]) => ctx.measureText(p).width)
      const w = ws.reduce((a, b) => a + b, 0) + 20
      const lx = Math.max(6, Math.min(s.w - w - 6, align === 'c' ? x - w / 2 : x))
      ctx.fillStyle = rgba(pal.surface2, 0.95)
      ctx.strokeStyle = rgba(pal.border)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(lx, y - 12, w, 24, 8)
      ctx.fill()
      ctx.stroke()
      let cx = lx + 10
      parts.forEach(([p, c], i) => {
        ctx.fillStyle = rgba(c ?? pal.text)
        ctx.fillText(p, cx, y + 4.5)
        cx += ws[i]
      })
      return { lx, w }
    }

    const draw = () => {
      const pal = s.pal
      if (!pal || !s.w) return
      warp = lensWarp(s.f, s.a, SIGMA)
      const dark = pal.bg[0] + pal.bg[1] + pal.bg[2] < 300
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, s.w, H)
      const R = s.w - RIGHT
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
      ctx.font = `500 11.5px ${s.mono}`
      ctx.fillStyle = rgba(pal.muted, 0.9)
      ctx.fillText(formatPnlShort(0), R + 8, z + 4)

      // подписи дней: широкий день — «21 нояб.», узкий — число, совсем узкий — ничего
      ctx.font = `500 11.5px ${s.sans}`
      ctx.textAlign = 'center'
      ctx.fillStyle = rgba(pal.muted, 0.9)
      days.forEach((d, i) => {
        const x0 = X(i)
        const x1 = X(i + 1)
        const w = x1 - x0
        if (s.a < 0.5 ? (i + 1) % 5 === 0 || i === 0 || i === len - 1 : w > 22) ctx.fillText(dayLabel(d.date, w > 70 || i === 0 || i === len - 1), (x0 + x1) / 2, H - 12)
      })
      ctx.textAlign = 'left'

      // полоса дней — ширина клетки по той же линзе, цвет — итог дня
      const sy = H - 76
      days.forEach((d, i) => {
        const x0 = X(i) + 1
        const w = X(i + 1) - 1 - x0
        if (w < 1) return
        const alpha = d.count ? 0.2 + 0.6 * Math.sqrt(Math.abs(d.pnl) / maxDay) : 0.08
        ctx.fillStyle = d.count ? rgba(d.pnl >= 0 ? pal.up : pal.down, alpha) : rgba(pal.muted, alpha)
        ctx.beginPath()
        ctx.roundRect(x0, sy, w, 30, Math.min(6, w / 3))
        ctx.fill()
        if (w > 52 && d.count) {
          ctx.font = `600 11.5px ${s.mono}`
          ctx.fillStyle = rgba(pal.text)
          ctx.textAlign = 'center'
          ctx.fillText(formatPnlShort(d.pnl), x0 + w / 2, sy + 19)
          ctx.textAlign = 'left'
        }
      })

      // кривая: удержание уровня до сделки, мягкий шаг после
      const poly = monotoneSample(series.map(([tm, v]) => [X(tm), Y(v)] as [number, number]))
      const rx = Math.min(s.w, X(s.reveal))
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
        ctx.rect(0, z, s.w, B - z)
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

      // сделки — маленькие точки плюс / минус (владелец: «не так жирно»)
      for (const p of pts) {
        if (p.t > s.reveal) continue
        const x = X(p.t)
        const y = Y(p.cum)
        ctx.fillStyle = rgba(p.pnl >= 0 ? pal.up : pal.down)
        ctx.strokeStyle = rgba(pal.surface)
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(x, y, 3, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }

      // перо, пока линия рисуется
      if (s.reveal < len) {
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

      // подписи сделок — там, где линза развела их достаточно; не наезжают друг на друга
      if (s.a > 4 && s.reveal >= len) {
        const xs = pts.map((p) => X(p.t))
        const placed: { x: number; y: number; w: number }[] = []
        // пока линза едет — подписи притушены, встала — проявляются (не мелькают на каждом дне)
        ctx.globalAlpha = Math.min(1, (s.a - 4) / 10) * Math.max(0, 1 - Math.abs(s.v) / 0.0035)
        let n = 0
        pts.forEach((p, i) => {
          const gap = Math.min(i ? xs[i] - xs[i - 1] : 1e9, i < pts.length - 1 ? xs[i + 1] - xs[i] : 1e9)
          if (Math.abs(p.t / len - s.f) > 0.09 || gap < 52) return
          const y = Y(p.cum)
          const parts: [string, Rgb | null][] = [[`${baseCoin(p.symbol)} · ${time(p.exit_at)}  `, null], [formatPnlShort(p.pnl), p.pnl >= 0 ? pal.up : pal.down]]
          ctx.font = `600 12px ${s.sans}`
          const w = parts.reduce((a, [q]) => a + ctx.measureText(q).width, 0) + 20
          const lx = Math.max(6, Math.min(s.w - w - 6, xs[i] - w / 2))
          const below = n % 2 === 1 || y - 40 < TOP
          const tries = [below ? y + 28 : y - 26, below ? y - 26 : y + 28].filter((yy) => yy > 10 && yy < B)
          const yy = tries.find((c) => !placed.some((q) => Math.abs(q.y - c) < 26 && lx < q.x + q.w + 6 && lx + w + 6 > q.x))
          if (yy === undefined) return
          placed.push({ x: lx, y: yy, w })
          pill(xs[i], yy, parts)
          n++
        })
        ctx.globalAlpha = 1
      }
    }

    // кадры — только пока что-то движется
    // линза едет на пружине (владелец 22.12.2026: «так быстро летит — плавнее»): мягкий разгон и торможение,
    // чуть-чуть доезжает за день и возвращается; шаг не зависит от частоты кадров
    const loop = (now: number) => {
      const dt = Math.min(3, s.last ? (now - s.last) / 16.67 : 1)
      s.last = now
      if (reduced) {
        s.f = s.tf
        s.a = s.ta
        s.v = 0
      } else {
        for (let i = 0; i < 4; i++) {
          const h = dt / 4
          s.v += ((s.tf - s.f) * 0.0065 - s.v * 0.13) * h
          s.f += s.v * h
        }
        s.a += (s.ta - s.a) * (1 - Math.pow(1 - 0.06, dt))
      }
      draw()
      const moving = Math.abs(s.tf - s.f) > 0.0004 || Math.abs(s.v) > 0.00005 || Math.abs(s.ta - s.a) > 0.05
      s.raf = moving ? requestAnimationFrame(loop) : 0
      if (!moving) {
        s.last = 0
        s.v = 0
      }
    }
    const kick = () => {
      if (!s.raf) s.raf = requestAnimationFrame(loop)
    }
    const tweens: number[] = []
    let timer = 0
    const tween = (ms: number, fn: (k: number) => void, done?: () => void) => {
      const t0 = performance.now()
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / ms)
        fn(k)
        if (k < 1) tweens.push(requestAnimationFrame(step))
        else done?.()
      }
      tweens.push(requestAnimationFrame(step))
    }
    const eio = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
    let auto = true
    stopSweep.current = () => {
      auto = false
    }

    size()
    if (reduced) {
      Object.assign(s, { f: focusU, tf: focusU, a: AMOUNT, ta: AMOUNT, reveal: len })
      draw()
    } else {
      const sweep = () => {
        Object.assign(s, { f: 0.02, tf: 0.02, ta: AMOUNT })
        kick()
        tween(3600, (k) => {
          if (!auto) return
          s.tf = 0.02 + (focusU - 0.02) * eio(k)
          kick()
        })
      }
      if (animate) {
        s.reveal = 0
        tween(
          1700,
          (k) => {
            s.reveal = eio(k) * len
            onProgress?.(pts.filter((p) => p.t <= s.reveal).reduce((a, p) => a + p.pnl, 0))
            draw()
          },
          () => {
            s.reveal = len
            onProgress?.(null)
            draw()
            sweep()
          },
        )
      } else {
        s.reveal = len
        draw()
        timer = window.setTimeout(sweep, 250)
      }
    }

    const ro = new ResizeObserver(() => {
      size()
      draw()
    })
    ro.observe(box)
    // тема / оттенок / палитра сменились при открытом окне — перечитать цвета
    const mo = new MutationObserver(() => {
      s.pal = readPalette(box)
      draw()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant', 'data-palette'] })
    lensRef.current = { X: (tm) => X(tm), Y, warp: () => warp, kick }
    return () => {
      cancelAnimationFrame(s.raf)
      s.raf = 0
      tweens.forEach((id) => cancelAnimationFrame(id))
      clearTimeout(timer)
      ro.disconnect()
      mo.disconnect()
      onProgress?.(null)
    }
  }, [pts, days, len, animate, focusU])

  const onMove = (e: React.PointerEvent) => {
    const l = lensRef.current
    const s = st.current
    if (!l || s.reveal < len || !wrap.current) return
    stopSweep.current()
    setTouched(true)
    const rect = wrap.current.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    // фокус — по неискажённой оси: курсор стоит над днём — линза встаёт на этот день и не убегает
    const u = invertWarp(l.warp(), (px - LEFT) / (s.w - LEFT - RIGHT))
    s.tf = Math.max(0, Math.min(1, u))
    s.ta = AMOUNT
    l.kick()
    // карточка: у полосы дней — день, у кривой — ближайшая сделка
    if (py > H - 80 && py < H - 40) {
      const i = Math.max(0, Math.min(len - 1, Math.floor(s.tf * len)))
      setCard({ kind: 'day', day: days[i], x: px, y: H - 84 })
      return
    }
    let best: Pt | null = null
    let bd = 36
    for (const p of pts) {
      const d = Math.hypot(l.X(p.t) - px, l.Y(p.cum) - py)
      if (d < bd) {
        bd = d
        best = p
      }
    }
    setCard(best ? { kind: 'trade', tr: best, x: l.X(best.t), y: l.Y(best.cum) } : null)
  }

  const total = pts.length ? pts[pts.length - 1].cum : 0
  return (
    <div className="-mx-6 mt-2">
      <p className={`px-6 text-right text-xs text-muted transition-opacity duration-300 ${touched ? 'opacity-0' : ''}`} aria-hidden>
        {r.lensHint}
      </p>
      <div
        ref={wrap}
        data-recap-curve
        data-lens-focus={focusDay?.date ?? ''}
        className="relative"
        style={{ height: H }}
        onPointerMove={onMove}
        onPointerLeave={() => setCard(null)}
      >
        <canvas ref={canvas} className="absolute inset-0 h-full w-full" role="img" aria-label={fmt(r.lensLabel, { n: plural(pts.length, r.tradesN), pnl: formatPnl(total) })} />
        {card && <LensCard card={card} when={(iso) => `${dayLabel(zonedParts(iso, tz).date, true)}, ${time(iso)}`} width={st.current.w} />}
      </div>
    </div>
  )
}

function LensCard({ card, when, width }: { card: Card; when: (iso: string) => string; width: number }) {
  const t = useT()
  const r = t.recap
  const date = (iso: string) => dtf(intlLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`))
  const left = Math.min(width - 236, Math.max(12, card.x + 16))
  return (
    <div
      data-lens-card={card.kind}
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
