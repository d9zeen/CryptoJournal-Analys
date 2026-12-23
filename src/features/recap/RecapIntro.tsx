/**
 * Заставка «Итогов месяца» — вариант B «Кривая месяца» (владелец 22.12.2026: «длиннее, красиво, чтобы вау-эффект»).
 * Полный экран, ~7 с, четыре акта:
 *  1. проявляется «Итоги ноября 2026» по буквам, через экран прочерчивается нулевая линия;
 *  2. светящееся «перо» ведёт кривую PnL по дням через весь экран: за ним — заливка, вертикальный луч и подпись с датой,
 *     крупный итог набегает вместе с пером, дни в плюс / минус вспыхивают точкой своего цвета с кругом, снизу растут столбики дней,
 *     у лучшего и худшего дня — подписи;
 *  3. итог «садится», выходят показатели и сравнение с прошлым месяцем;
 *  4. сцена растворяется, открываются итоги.
 * Клик, Esc, Enter или пробел — пропустить. Только transform / opacity / stroke-dashoffset (+ атрибуты SVG по кадру), рисуется по requestAnimationFrame.
 * Плавность (владелец 23.12.2026: «не такой ломаной, более плавной, добавить FPS»): кривая — монотонный сплайн (monotonePath),
 * точки пера посчитаны заранее (без getPointAtLength на каждом кадре), текст меняется только когда меняется, без размытия фона.
 * Показывается при каждом открытии итогов (MonthRecap).
 * «Уменьшить движение» — заставку не показываем вовсе (решает MonthRecap).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fmt, useT } from '@/i18n'
import { dtf, formatPnl, pnlClass } from '@/lib/format'
import { intlLocale } from '@/lib/locale'
import type { RecapDay } from '@/lib/calc/recap'
import { monotonePath } from '@/lib/calc/monthCurve'

export type IntroKpi = { label: string; value: string }

type Props = {
  /** 'YYYY-MM' */
  month: string
  days: RecapDay[]
  /** итог прошлого месяца — для строки «▲ +312 $ к октябрю», null — не показываем */
  prevPnl: number | null
  prevLabel: string
  kpis: IntroKpi[]
  onDone: () => void
}

/** время актов, мс */
const DRAW_FROM = 900
const EXIT_MS = 560
const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2)

export function RecapIntro({ month, days, prevPnl, prevLabel, kpis, onDone }: Props) {
  const t = useT()
  const r = t.recap
  const root = useRef<HTMLDivElement>(null)
  const chart = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const total = days.length ? days[days.length - 1].cum : 0
  // кривая дольше, если дней с торговлей много: 3,6…4,6 с
  const drawMs = 3600 + Math.min(1000, days.filter((d) => d.count).length * 40)
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  // размер сцены: окно открывается (showModal) после первой отрисовки — меряем, когда у блока появится размер; дальше не пересчитываем, чтобы не сбить анимацию
  useLayoutEffect(() => {
    const el = chart.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const box = el.getBoundingClientRect()
      if (box.width > 0 && box.height > 0) {
        setSize((s) => s ?? { w: Math.round(box.width), h: Math.round(box.height) })
        ro.disconnect()
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const title = fmt(r.introTitle, { title: r.titles[Number(month.slice(5, 7)) - 1], year: month.slice(0, 4) })
  const dayFmt = useMemo(() => dtf(intlLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }), [])
  const label = (date: string) => dayFmt.format(new Date(`${date}T12:00:00Z`))

  // геометрия: точка 0 — начало месяца, дальше по дню; ось Y — от минимума до максимума накопленного итога (0 всегда в кадре)
  const geo = useMemo(() => {
    if (!size) return null
    const { w, h } = size
    const pad = 28
    const cums = [0, ...days.map((d) => d.cum)]
    const min = Math.min(0, ...cums)
    const max = Math.max(0, ...cums)
    const span = max - min || 1
    const x = (i: number) => (i / days.length) * w
    const y = (v: number) => pad + (1 - (v - min) / span) * (h - pad * 2)
    const pts = cums.map((v, i) => ({ x: x(i), y: y(v) }))
    const line = monotonePath(pts)
    const traded = days.map((d, i) => ({ ...d, i: i + 1, x: x(i + 1), y: y(d.cum) })).filter((d) => d.count > 0)
    const best = traded.reduce<(typeof traded)[number] | null>((a, d) => (d.pnl > 0 && (!a || d.pnl > a.pnl) ? d : a), null)
    const worst = traded.reduce<(typeof traded)[number] | null>((a, d) => (d.pnl < 0 && (!a || d.pnl < a.pnl) ? d : a), null)
    const maxBar = Math.max(1, ...days.map((d) => Math.abs(d.pnl)))
    return { w, h, pts, line, zero: y(0), traded, best, worst, maxBar, slot: w / days.length }
  }, [size, days])

  // кадр за кадром: перо, заливка, луч, подпись, итог, вспышки дней
  useEffect(() => {
    if (!geo) return
    const el = root.current
    if (!el) return
    const q = <T extends Element>(s: string) => el.querySelector<T>(s)
    const path = q<SVGPathElement>('[data-ri-line]')
    const halo = q<SVGPathElement>('[data-ri-halo]')
    const clip = q<SVGRectElement>('[data-ri-clip]')
    const pen = q<SVGGElement>('[data-ri-pen]')
    const beam = q<SVGLineElement>('[data-ri-beam]')
    const tag = q<HTMLDivElement>('[data-ri-tag]')
    const tagDate = q<HTMLSpanElement>('[data-ri-tag-date]')
    const tagSum = q<HTMLSpanElement>('[data-ri-tag-sum]')
    const tot = q<HTMLParagraphElement>('[data-recap-intro-total]')
    const glow = q<HTMLDivElement>('[data-ri-glow]')
    if (!path || !halo || !clip || !pen || !beam || !tag || !tagDate || !tagSum || !tot || !glow) return
    const len = path.getTotalLength()
    for (const p of [path, halo]) {
      p.style.strokeDasharray = `${len}`
      p.style.strokeDashoffset = `${len}`
    }
    // точки пера заранее — шаг ~1,5 px; на кадре только интерполяция (getPointAtLength на каждом кадре тормозит)
    const steps = Math.max(64, Math.ceil(len / 1.5))
    const lut = new Float32Array((steps + 1) * 2)
    for (let k = 0; k <= steps; k++) {
      const pt = path.getPointAtLength((len * k) / steps)
      lut[k * 2] = pt.x
      lut[k * 2 + 1] = pt.y
    }
    const at = (e: number) => {
      const f = e * steps
      const k = Math.min(steps - 1, Math.floor(f))
      const u = f - k
      return { x: lut[k * 2] + (lut[k * 2 + 2] - lut[k * 2]) * u, y: lut[k * 2 + 1] + (lut[k * 2 + 3] - lut[k * 2 + 1]) * u }
    }
    let lastTotal = ''
    let lastDate = ''
    const marks = [...el.querySelectorAll<SVGElement | HTMLElement>('[data-ri-at]')]
    let shown = 0
    let lastSign = 0
    let raf = 0
    let finished = false
    const t0 = performance.now()
    const timers: number[] = []

    const setTotal = (v: number) => {
      const text = formatPnl(v)
      if (text !== lastTotal) {
        lastTotal = text
        tot.textContent = text
        tagSum.textContent = text
      }
      const sign = Math.sign(Math.round(v * 100))
      if (sign !== lastSign) {
        lastSign = sign
        tot.className = tot.className.replace(/\b(text-profit|text-loss|text-muted|text-text)\b/g, '').trim() + ' ' + (pnlClass(v) || 'text-text')
      }
    }
    setTotal(0)

    const frame = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - t0 - DRAW_FROM) / drawMs))
      const e = ease(p)
      const pt = at(e)
      const off = `${(len * (1 - e)).toFixed(1)}`
      path.style.strokeDashoffset = off
      halo.style.strokeDashoffset = off
      clip.setAttribute('width', pt.x.toFixed(1))
      pen.setAttribute('transform', `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)})`)
      beam.setAttribute('x1', pt.x.toFixed(1))
      beam.setAttribute('x2', pt.x.toFixed(1))
      beam.setAttribute('y1', pt.y.toFixed(1))
      tag.style.transform = `translate(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px)`
      glow.style.transform = `translateX(${(pt.x - geo.w / 2).toFixed(1)}px)`
      // итог — по положению пера между днями
      const fi = (pt.x / geo.w) * days.length
      const i = Math.min(days.length - 1, Math.floor(fi))
      const before = i === 0 ? 0 : days[i - 1].cum
      const cur = before + (days[i].cum - before) * Math.max(0, Math.min(1, fi - i))
      setTotal(p >= 1 ? total : cur)
      const date = label(days[Math.max(0, Math.min(days.length - 1, Math.round(fi) - 1))].date)
      if (date !== lastDate) {
        lastDate = date
        tagDate.textContent = date
      }
      // дни, мимо которых прошло перо, вспыхивают
      const passed = Math.floor(fi + 0.0001)
      while (shown < passed) {
        shown++
        for (const m of marks) if (Number(m.dataset.riAt) === shown) m.classList.add('ri-on')
      }
      if (p < 1) raf = requestAnimationFrame(frame)
      else finale()
    }

    const finale = () => {
      for (const m of marks) m.classList.add('ri-on')
      el.classList.add('ri-final')
      timers.push(window.setTimeout(leave, 2400))
    }
    const leave = () => {
      if (finished) return
      finished = true
      cancelAnimationFrame(raf)
      const a = el.querySelector('[data-ri-stage]')?.animate(
        [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'scale(0.97)' },
        ],
        { duration: EXIT_MS, easing: 'cubic-bezier(0.7, 0, 0.84, 0)', fill: 'forwards' },
      )
      if (a) a.onfinish = () => doneRef.current()
      else doneRef.current()
    }
    // пропустить: нажатие или клавиша
    const skip = () => {
      if (finished) return
      for (const id of timers) window.clearTimeout(id)
      finished = true
      cancelAnimationFrame(raf)
      doneRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        skip()
      }
    }
    el.addEventListener('pointerdown', skip)
    window.addEventListener('keydown', onKey, true)
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      for (const id of timers) window.clearTimeout(id)
      el.removeEventListener('pointerdown', skip)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [geo])

  const diff = prevPnl === null ? null : total - prevPnl
  let letter = 0

  return (
    <div ref={root} data-recap-intro className="ri fixed inset-0 overflow-hidden" style={{ ['--ri-draw' as string]: `${drawMs}ms` }}>
      <div className="ri-veil absolute inset-0 bg-bg" />
      <div data-ri-glow className="ri-glow pointer-events-none absolute top-[38%] left-1/2 -ml-[32vw] h-[64vw] w-[64vw] -translate-y-1/2 rounded-full" aria-hidden />
      <div data-ri-stage className="relative flex h-full flex-col px-[6vw] pt-[7vh] pb-[6vh]">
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
        <p data-recap-intro-total className="ri-total num mt-1 text-[clamp(3.5rem,8.5vw,8.5rem)] leading-none font-bold tracking-tight text-text">
          {formatPnl(0)}
        </p>
        <p className={`ri-compare num mt-3 text-base ${diff === null ? 'invisible' : pnlClass(diff)}`}>
          {diff !== null && (
            <>
              {diff >= 0 ? '▲' : '▼'} {formatPnl(diff)} {prevLabel}
            </>
          )}
        </p>

        {/* кривая */}
        <div ref={chart} className="relative mt-[4vh] min-h-0 flex-1">
          {geo && (
            <>
              <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${geo.w} ${geo.h}`} aria-hidden>
                <defs>
                  <linearGradient id="ri-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="var(--color-primary)" stopOpacity="0.26" />
                    <stop offset="1" stopColor="var(--color-primary)" stopOpacity="0" />
                  </linearGradient>
                  <radialGradient id="ri-pen">
                    <stop offset="0" stopColor="var(--color-primary)" stopOpacity="0.55" />
                    <stop offset="0.45" stopColor="var(--color-primary)" stopOpacity="0.16" />
                    <stop offset="1" stopColor="var(--color-primary)" stopOpacity="0" />
                  </radialGradient>
                  <clipPath id="ri-clip">
                    <rect data-ri-clip x="0" y="-40" width="0" height={geo.h + 80} />
                  </clipPath>
                </defs>
                <line className="ri-zero" x1="0" x2={geo.w} y1={geo.zero} y2={geo.zero} stroke="var(--color-border)" strokeWidth="1" />
                <path d={`${geo.line} L${geo.w} ${geo.h} L0 ${geo.h}Z`} fill="url(#ri-fill)" clipPath="url(#ri-clip)" />
                <line data-ri-beam className="ri-beam" x1="0" x2="0" y1="0" y2={geo.h} stroke="var(--color-primary)" strokeWidth="1" />
                {/* мягкий ореол под линией — широкий бледный штрих, без фильтров (фильтр SVG на каждом кадре роняет FPS) */}
                <path data-ri-halo className="ri-halo" d={geo.line} fill="none" stroke="var(--color-primary)" strokeWidth="12" strokeLinejoin="round" strokeLinecap="round" />
                <path data-ri-line d={geo.line} fill="none" stroke="var(--color-primary)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
                {geo.traded.map((d) => (
                  <g key={d.date} transform={`translate(${d.x.toFixed(1)} ${d.y.toFixed(1)})`}>
                    <circle data-ri-at={d.i} className="ri-ripple" r="6" fill="none" stroke={d.pnl >= 0 ? 'var(--color-up)' : 'var(--color-down)'} strokeWidth="2" />
                    <circle data-ri-at={d.i} className="ri-dot" r="5" fill={d.pnl >= 0 ? 'var(--color-up)' : 'var(--color-down)'} stroke="var(--color-bg)" strokeWidth="2" />
                  </g>
                ))}
                <g data-ri-pen className="ri-pen">
                  <circle r="34" fill="url(#ri-pen)" />
                  <circle r="7" fill="var(--color-primary)" stroke="var(--color-bg)" strokeWidth="2.5" />
                </g>
              </svg>
              {/* подпись у пера: дата и итог на этот день */}
              <div data-ri-tag className="ri-tag pointer-events-none absolute top-0 left-0" aria-hidden>
                <div className="num -translate-x-1/2 -translate-y-[calc(100%+22px)] rounded-full border border-border bg-surface px-3 py-1 text-xs whitespace-nowrap shadow-md">
                  <span data-ri-tag-date className="text-muted" /> · <span data-ri-tag-sum className="font-semibold" />
                </div>
              </div>
              {/* лучший и худший день */}
              {[geo.best && { d: geo.best, text: r.bestDay, up: true }, geo.worst && { d: geo.worst, text: r.worstDay, up: false }]
                .filter((c): c is NonNullable<typeof c> => !!c)
                .map(({ d, text, up }) => (
                  <div
                    key={text}
                    data-ri-at={d.i}
                    data-ri-callout={up ? 'best' : 'worst'}
                    className="ri-callout pointer-events-none absolute top-0 left-0"
                    style={{ transform: `translate(${d.x.toFixed(1)}px, ${d.y.toFixed(1)}px)` }}
                  >
                    <div
                      className={`ri-callout-box num rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs whitespace-nowrap shadow-md ${
                        up ? '-translate-y-[calc(100%+18px)]' : 'translate-y-[18px]'
                      } ${d.x > geo.w * 0.8 ? '-translate-x-full' : d.x < geo.w * 0.2 ? '' : '-translate-x-1/2'}`}
                    >
                      <span className="text-muted">{text}</span> · {label(d.date)} · <span className={pnlClass(d.pnl)}>{formatPnl(d.pnl)}</span>
                    </div>
                  </div>
                ))}
            </>
          )}
        </div>

        {/* столбики дней */}
        <div className="relative mt-3 h-[7vh] min-h-10">
          {geo &&
            days.map((d, i) =>
              d.count ? (
                <span
                  key={d.date}
                  data-ri-at={i + 1}
                  className={`ri-bar absolute rounded-[2px] ${d.pnl >= 0 ? 'ri-bar-up bg-up' : 'ri-bar-down bg-down'}`}
                  style={{
                    left: `${(i + 0.22) * geo.slot}px`,
                    width: `${geo.slot * 0.56}px`,
                    height: `${(Math.abs(d.pnl) / geo.maxBar) * 50}%`,
                    ...(d.pnl >= 0 ? { bottom: '50%' } : { top: '50%' }),
                  }}
                />
              ) : null,
            )}
          <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
        </div>

        {/* показатели */}
        <dl className="ri-kpis mt-[4vh] flex flex-wrap items-end gap-x-[4vw] gap-y-3">
          {kpis.map((k, i) => (
            <div key={k.label} className="ri-kpi" style={{ ['--d' as string]: `${i * 110}ms` }}>
              <dt className="text-sm text-muted">{k.label}</dt>
              <dd className="num text-[clamp(1.5rem,2.4vw,2.25rem)] font-bold">{k.value}</dd>
            </div>
          ))}
          <p className="ri-hint ml-auto text-xs text-muted">{r.introSkip}</p>
        </dl>
      </div>
    </div>
  )
}
