/**
 * Заставка «Итогов года» (владелец 23.12.2026: «анимашку красивую», «чтобы там была кривая»). Полный экран, ~11 с:
 *  1. «Итоги года 2026» по буквам;
 *  2. камера вплотную к перу: оно ведёт кривую по дням, экран едет за ним, крупно сменяются месяцы, итог года набегает,
 *     снизу растут столбики — у идущего месяца столбик живой, на границе месяца — круг цвета плюс / минус;
 *  3. камера отъезжает — виден весь год и двенадцать месяцев, лучший и худший остаются яркими;
 *  4. показатели и «Дороже всего обошлось», потом открываются итоги.
 * Клик, Esc, Enter или пробел — пропустить. Рисунок — canvas (yearScene), буквы — DOM; «уменьшить движение» — заставки нет (решает MonthRecap).
 */
import { useEffect, useMemo, useRef } from 'react'
import { fmt, useT } from '@/i18n'
import { formatPnl, pnlClass } from '@/lib/format'
import { intlLocale } from '@/lib/locale'
import { curveRange } from '@/lib/calc/monthCurve'
import type { YearRecap } from '@/lib/calc/recap'
import { eio, readPalette } from './palette'
import { cumAt, drawYear, monthNames, siteFonts, yearScene, type View } from './yearScene'

const DRAW_FROM = 900
const PULL_MS = 1900
const HOLD_MS = 3400
const EXIT_MS = 560
/** сколько дней видно, пока камера идёт за пером, и где в кадре перо */
const WINDOW = 100
const PEN_AT = 0.74

/** Границы Y вдоль года для «близкой» камеры: разброс видимого куска, сглаженный — чтобы ось не дёргалась */
function nearRanges(recap: YearRecap, n: number, win: number, full: { lo: number; hi: number }) {
  const cum = [0, ...recap.days.map((d) => d.cum)]
  const minSpan = (full.hi - full.lo) * 0.2
  const raw = cum.map((_, i) => {
    const part = cum.slice(Math.max(0, Math.floor(i - win * PEN_AT)), Math.min(n, Math.ceil(i + win * 0.12)) + 1)
    const lo = Math.min(...part)
    const hi = Math.max(...part)
    const span = Math.max(minSpan, (hi - lo) * 1.12)
    const mid = (lo + hi) / 2
    return [mid - span / 2, mid + span / 2]
  })
  const smooth = (k: 0 | 1) => raw.map((_, i) => {
    const part = raw.slice(Math.max(0, i - 14), i + 15)
    return part.reduce((a, x) => a + x[k], 0) / part.length
  })
  return { lo: smooth(0), hi: smooth(1) }
}
const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const sample = (list: number[], x: number) => {
  const i = Math.min(list.length - 2, Math.max(0, Math.floor(x)))
  return list.length < 2 ? list[0] : lerp(list[i], list[i + 1], Math.min(1, x - i))
}

export type YearKpi = { label: string; value: string; tone?: string }

export function YearIntro({ recap, kpis, prevLabel, onDone }: { recap: YearRecap; kpis: YearKpi[]; prevLabel: string; onDone: () => void }) {
  const t = useT()
  const r = t.recap
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const totalEl = useRef<HTMLParagraphElement>(null)
  const monthEl = useRef<HTMLParagraphElement>(null)
  const doneRef = useRef(onDone)
  doneRef.current = onDone
  const names = useMemo(() => monthNames(recap, intlLocale(), 'long'), [recap])
  const total = recap.summary.totalPnl
  const diff = recap.prev ? total - recap.prev.pnl : null

  useEffect(() => {
    const el = root.current
    const area = box.current
    const cv = canvas.current
    const ctx = cv?.getContext('2d')
    const tot = totalEl.current
    const mon = monthEl.current
    if (!el || !area || !cv || !ctx || !tot || !mon) return
    const scene = yearScene(recap)
    const n = scene.n
    const full = curveRange(recap.days.map((d) => d.cum))
    const win = Math.min(n, WINDOW)
    const near = nearRanges(recap, n, win, full)
    const pal = readPalette(el)
    const fonts = siteFonts()
    const short = monthNames(recap, intlLocale(), 'short')
    const runMs = 2600 + Math.min(4200, recap.months.length * 350)
    const pullFrom = win < n ? runMs * 0.88 : runMs - PULL_MS
    const closedAt = new Map<number, number>()
    let w = 0
    let h = 0
    let raf = 0
    let t0 = 0
    let finished = false
    let final = false
    let lastText = ''
    let lastMonth = -1
    let lastSign = 0
    let last = 0
    const timers: number[] = []

    const size = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      w = area.clientWidth
      h = area.clientHeight
      cv.width = Math.round(w * dpr)
      cv.height = Math.round(h * dpr)
    }
    const setTotal = (v: number) => {
      const text = formatPnl(v)
      if (text !== lastText) tot.textContent = lastText = text
      const sign = Math.sign(Math.round(v * 100))
      if (sign !== lastSign) {
        lastSign = sign
        tot.style.color = sign > 0 ? 'var(--color-profit)' : sign < 0 ? 'var(--color-loss)' : ''
      }
    }
    const setMonth = (i: number) => {
      if (i === lastMonth) return
      lastMonth = i
      mon.textContent = names[i]
      mon.animate(
        [
          { opacity: 0, transform: 'translateY(0.4em)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
      )
    }

    const frame = (now: number) => {
      if (!t0) t0 = now
      last = now
      if (!w || !h) size()
      const ms = now - t0 - DRAW_FROM
      const p = Math.min(1, Math.max(0, ms / runMs))
      // мягкий разгон и торможение, середина — ровным ходом
      const pen = p * p * (3 - 2 * p) * n
      const q = eio((ms - pullFrom) / PULL_MS)
      // камера догоняет перо без рывка: пока перо у левого края, она стоит
      const x0 = 6 * Math.log1p(Math.exp((pen - win * PEN_AT) / 6))
      const view: View = {
        x0: lerp(win < n ? x0 : 0, 0, q),
        x1: lerp(win < n ? x0 + win : n, n, q),
        lo: lerp(sample(near.lo, pen), full.lo, q),
        hi: lerp(sample(near.hi, pen), full.hi, q),
      }
      recap.months.forEach((m, i) => {
        if (m.count && pen >= m.to + 1 && !closedAt.has(i)) closedAt.set(i, now)
      })
      const dpr = cv.width / (w || 1)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const text = Math.max(13.5, Math.min(18, w / 95))
      if (w && h)
        drawYear(ctx, recap, scene, {
          w,
          h,
          // canvas — от края до края экрана, рисунок — по полям страницы
          pad: w * 0.06,
          band: Math.min(h * 0.46, 250),
          pal,
          fonts,
          view,
          pen,
          names: short,
          text,
          spotlight: eio((ms - pullFrom - PULL_MS * 0.7) / 900),
          marks: { best: r.year.bestShort, worst: r.year.worstShort },
          since: (i) => (closedAt.has(i) ? now - closedAt.get(i)! : null),
        })
      setTotal(p >= 1 ? total : cumAt(recap, pen))
      setMonth(Math.max(0, recap.months.findIndex((m) => pen < m.to + 1 || m === recap.months[recap.months.length - 1])))
      const end = Math.max(runMs, pullFrom + PULL_MS)
      if (!final && ms > end - 500) {
        final = true
        el.classList.add('ri-final')
        mon.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' })
        timers.push(window.setTimeout(leave, HOLD_MS))
      }
      if (ms < end + 400) raf = requestAnimationFrame(frame)
    }

    const leave = () => {
      if (finished) return
      finished = true
      cancelAnimationFrame(raf)
      const a = stage.current?.animate(
        [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'scale(0.97)' },
        ],
        { duration: EXIT_MS, easing: 'cubic-bezier(0.7, 0, 0.84, 0)', fill: 'forwards' },
      )
      if (a) a.onfinish = () => doneRef.current()
      else doneRef.current()
    }
    const skip = () => {
      if (finished) return
      finished = true
      cancelAnimationFrame(raf)
      for (const id of timers) window.clearTimeout(id)
      doneRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        skip()
      }
    }
    // окно браузера растянули — новый размер; если всё уже нарисовано, перерисовать один кадр
    const ro = new ResizeObserver(() => {
      size()
      if (final && !finished) raf = requestAnimationFrame(() => frame(last))
    })
    ro.observe(area)
    el.addEventListener('pointerdown', skip)
    window.addEventListener('keydown', onKey, true)
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      for (const id of timers) window.clearTimeout(id)
      el.removeEventListener('pointerdown', skip)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [recap])

  const title = fmt(r.introTitle, { title: r.year.title, year: recap.year })
  let letter = 0
  return (
    <div ref={root} data-year-intro className="ri fixed inset-0 overflow-hidden">
      <div className="ri-veil absolute inset-0 bg-bg" />
      <div ref={stage} className="relative flex h-full flex-col px-[6vw] pt-[6vh] pb-[5vh]">
        <div className="flex items-start justify-between gap-8">
          <div>
            <h2 id="recap-title" className="text-[clamp(1.25rem,2.2vw,2rem)] font-semibold tracking-tight" aria-label={title}>
              {title.split(' ').map((word, wi) => (
                <span key={wi} aria-hidden className="inline-block whitespace-nowrap">
                  {[...word].map((ch) => (
                    <span key={letter} className="ri-letter inline-block" style={{ ['--d' as string]: `${120 + letter++ * 32}ms` }}>
                      {ch}
                    </span>
                  ))}
                  {'\u00a0'}
                </span>
              ))}
            </h2>
            <p ref={totalEl} data-year-intro-total className="ri-total num mt-1 text-[clamp(3.25rem,7.6vw,7.75rem)] leading-none font-bold tracking-tight">
              {formatPnl(0)}
            </p>
            <p className={`ri-compare num mt-3 text-base ${diff === null ? 'invisible' : pnlClass(diff)}`}>
              {diff !== null && (
                <>
                  {diff >= 0 ? '▲' : '▼'} {formatPnl(diff)} {prevLabel}
                </>
              )}
            </p>
          </div>
          <p ref={monthEl} aria-hidden className="font-display text-[clamp(1.75rem,4vw,4rem)] leading-none font-semibold tracking-tight text-muted" />
        </div>

        <div ref={box} className="relative -mx-[6vw] mt-[2vh] min-h-0 flex-1">
          <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden />
        </div>

        <dl className="ri-kpis mt-[3vh] flex flex-wrap items-end gap-x-[4vw] gap-y-3">
          {kpis.map((k, i) => (
            <div key={k.label} data-year-kpi className="ri-kpi" style={{ ['--d' as string]: `${i * 110}ms` }}>
              <dt className="text-sm text-muted">{k.label}</dt>
              <dd className={`num text-[clamp(1.35rem,2.1vw,2rem)] font-bold ${k.tone ?? ''}`}>{k.value}</dd>
            </div>
          ))}
          <p className="ri-hint ml-auto text-xs text-muted">{r.introSkip}</p>
        </dl>
      </div>
    </div>
  )
}
