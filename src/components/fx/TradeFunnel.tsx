/**
 * «Воронка» (главная, блок «Сделки приходят сами»; 22.12.2026, владелец: «биржи сверху, из них капают капли в воронку,
 * капля идёт по кругу и в итоге попадает в плашку со сделками»; потом — «сделай более цветной и нормальный спуск»).
 * Сверху дугой стоят биржи одноцветными знаками; одна загорается, под ней набухает капля с монетой, срывается, шлёпается в водоворот,
 * и вода уносит её по кругу: широкие круги наверху, всё уже и быстрее к горлышку (flow — закон водоворота). За каплей тянутся нити краски
 * цвета монеты (--coin-* в theme.css), в конце краска разливается по новой строке списка.
 * Всё положение считается формулой от времени, а не накоплением шагов: движение ровное при любой частоте кадров.
 * Воронка — canvas, биржи и список — обычная разметка. Вне экрана и во фоне вкладки стоит; «уменьшить движение» — неподвижный кадр.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useT } from '@/i18n'
import { ExchangeGlyph } from '@/components/ExchangeGlyph'
import { formatPnl, pnlClass } from '@/lib/format'
import { hasFinePointer, prefersReducedMotion } from '@/lib/motion'
import type { ClosedTrade } from '@/lib/calc/stats'
import { baseCoin, coinKey } from '@/lib/coin'
import { coinIconUrl } from '@/lib/coinIconUrl'
import { DIARY_COIN_ICONS } from '@/features/landing/coins'

/** Биржи по дуге слева направо (названия не переводятся) */
export const FUNNEL_EXCHANGES: [id: string, name: string][] = [
  ['bybit', 'Bybit'],
  ['binance', 'Binance'],
  ['okx', 'OKX'],
  ['bingx', 'BingX'],
  ['bitget', 'Bitget'],
  ['hyperliquid', 'Hyperliquid'],
  ['polymarket', 'Polymarket'],
]
/** Кто капает следующим: по кругу, не подряд соседние. Polymarket — не монеты, поэтому в примере не капает */
const ORDER = [0, 4, 2, 5, 1, 3]
const exchangeOf = (n: number) => ORDER[n % ORDER.length]
/** С какой демо-сделки начинается показ: дальше по счёту и плюсы, и минусы */
const FIRST = 42
const ROWS = 3
const ROW_H = 58
const H = 480 // высота сцены
const RIM = 214 // высота середины края воронки
const TILT = 0.27 // насколько круги сплюснуты: взгляд чуть сверху
const EVERY = 2 // раз в сколько секунд капает
const HANG = 0.8 // капля набухает
const GRAVITY = 1100 // px/с² — капля летит с ускорением, длина полёта у каждой биржи своя
const DOWN = 5.4 // секунд от всплеска до списка
const TURN = 10.4 // сколько воды «накручивает»: ~3,5 круга, первый ~2 с, последний ~0,4 с
const SOFT = 0.13 // предел скорости у горлышка
const WATER = 84 // струй воды
const THREADS = 34 // нитей краски за каплей

const iconOf = (symbol: string) => coinIconUrl(DIARY_COIN_ICONS.get(coinKey(symbol)) ?? null)
const coinVar = (symbol: string) => `var(--coin-${baseCoin(symbol).toLowerCase()}, var(--color-primary))`
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
/** «случайное» число 0…1, одно и то же для одного i: у каждой струи своё место */
const rnd = (i: number) => {
  const v = Math.sin(i * 127.1 + 11.7) * 43758.5453
  return v - Math.floor(v)
}

/** Водоворот: где вода через t секунд после края. k — глубина 0…1, a — на сколько повернулась (чем ближе к горлышку, тем быстрее) */
function flow(t: number): { k: number; a: number } {
  const u = 1 - clamp01(t / DOWN)
  return { k: 1 - Math.pow(u, 0.56), a: TURN * Math.log((1 + SOFT) / (u + SOFT)) }
}
/** Скорость поворота, рад/с */
const spin = (t: number) => TURN / DOWN / (1 - clamp01(t / DOWN) + SOFT)
/** Упавшее не срывается с места рывком: вода подхватывает его за ~0,3 с */
const carried = (t: number) => (t <= 0 ? 0 : t - 0.22 * (1 - Math.exp(-t / 0.22)))

type Drop = { n: number; ex: number; born: number; fall: number; start: number; a0: number; done?: boolean }
type Row = { n: number; ex: number }

export function TradeFunnel({ trades, className = '', colorful = false }: { trades: ClosedTrade[]; className?: string; colorful?: boolean }) {
  const t = useT()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: ROWS + 1 }, (_, i) => ({ n: FIRST - 1 - i, ex: exchangeOf(FIRST - 1 - i) })))
  const tradesRef = useRef(trades)
  tradesRef.current = trades

  useEffect(() => {
    const canvas = canvasRef.current
    const list = listRef.current
    const g = canvas?.getContext('2d')
    if (!canvas || !list || !g) return
    const labels = [...list.children] as HTMLElement[]
    const tradeOf = (n: number) => tradesRef.current[n % tradesRef.current.length]
    const still = prefersReducedMotion()
    const skip = !hasFinePointer() // телефон — через кадр
    const images = new Map<string, HTMLImageElement>()
    const image = (symbol: string) => {
      const url = iconOf(symbol)
      if (!url) return null
      let im = images.get(url)
      if (!im) {
        im = new Image()
        im.onload = () => still && draw()
        im.src = url
        images.set(url, im)
      }
      return im.complete && im.naturalWidth ? im : null
    }

    // цвета: вода — приглушённый текст, краска — цвет монеты (читаем из theme.css, меняются вместе с темой)
    let water = ''
    let paints = new Map<string, string>()
    const readColors = () => {
      water = getComputedStyle(document.documentElement).getPropertyValue('--color-muted').trim()
      paints = new Map()
    }
    const paint = (symbol: string) => {
      const name = `--coin-${baseCoin(symbol).toLowerCase()}`
      let c = paints.get(name)
      if (!c) {
        const css = getComputedStyle(document.documentElement)
        c = css.getPropertyValue(name).trim() || css.getPropertyValue('--color-primary').trim()
        paints.set(name, c)
      }
      return c
    }
    readColors()

    let W = 0
    let R = 0
    let now = 0
    let next = 0.3
    let n = FIRST
    let drops: Drop[] = []
    let from: { x: number; y: number }[] = []

    // форма воронки: k — глубина 0…1, a — угол
    const radius = (k: number) => 12 + (R - 12) * Math.pow(Math.max(0, 1 - k), 2.3)
    const depth = (k: number) => RIM + (H - RIM) * Math.pow(k, 0.85)
    const at = (k: number, a: number): [number, number] => [W / 2 + Math.cos(a) * radius(k), depth(k) + Math.sin(a) * radius(k) * TILT * (1 - k * 0.35)]

    /** капля падает отвесно под своей биржей на дальнюю стенку; start — через сколько секунд «от края» это место */
    const make = (i: number, born: number): Drop => {
      const ex = exchangeOf(i)
      const start = 0.3
      const r = radius(flow(start).k)
      const a0 = -Math.acos(Math.max(-0.96, Math.min(0.96, (from[ex].x - W / 2) / r)))
      const y = at(flow(start).k, a0)[1]
      return { n: i, ex, born, start, a0, fall: Math.sqrt((2 * Math.max(20, y - from[ex].y - 20)) / GRAVITY) }
    }
    /** где вещь, упавшая вместе с каплей d, через t секунд после всплеска */
    const drift = (d: Drop, t: number) => {
      const p = flow(d.start + carried(t))
      return { k: p.k, a: d.a0 + p.a - flow(d.start).a }
    }

    /** струя: линия вдоль потока, тает к хвосту; спереди ярче, чем на дальней стенке */
    const stroke = (pos: (t: number) => { k: number; a: number }, t: number, len: number, color: string, alpha: number, width: number) => {
      g.strokeStyle = color
      g.lineCap = 'butt'
      const N = 10
      let prev = at(pos(t - len).k, pos(t - len).a)
      for (let i = 1; i <= N; i++) {
        const p = pos(t - len + (len * i) / N)
        const q = at(p.k, p.a)
        g.globalAlpha = alpha * (i / N) * (0.72 + 0.28 * Math.sin(p.a))
        g.lineWidth = width * (0.4 + (0.6 * i) / N)
        g.beginPath()
        g.moveTo(...prev)
        g.lineTo(...q)
        g.stroke()
        prev = q
      }
    }

    const walls = () => {
      g.strokeStyle = water
      g.lineWidth = 1
      for (const k of [0, 0.16, 0.34, 0.54, 0.76])
        for (const back of [true, false]) {
          g.globalAlpha = (back ? 0.12 : 0.24) * (k ? 0.7 : 1.7)
          g.beginPath()
          for (let j = 0; j <= 48; j++) g.lineTo(...at(k, (back ? Math.PI : 0) + (j / 48) * Math.PI))
          g.stroke()
        }
    }
    const stream = () => {
      for (let i = 0; i < WATER; i++) {
        const t = (now + rnd(i) * DOWN) % DOWN
        const a0 = rnd(i + 500) * Math.PI * 2
        const len = Math.min(t, 0.2 + 0.4 * rnd(i + 900), 1.5 / spin(t))
        const color = colorful ? paint(tradeOf(i * 7).symbol) : water
        stroke((x) => ({ k: flow(x).k, a: a0 + flow(x).a }), t, len, color, (colorful ? 0.9 : 0.55) * clamp01(t / 0.5), colorful ? 2 : 1.3)
      }
    }
    /** краска: нити отстают от капли кто на сколько, поэтому растягиваются в спираль */
    const threads = (d: Drop, t: number) => {
      const color = paint(tradeOf(d.n).symbol)
      for (let i = 0; i < THREADS; i++) {
        const v = i / THREADS
        const late = t - 1.5 * v * v
        if (late <= 0.02 || d.start + carried(late) >= DOWN) continue
        const da = (rnd(i + 40) - 0.5) * 0.34
        const dk = (rnd(i + 80) - 0.5) * 0.07
        const pos = (x: number) => {
          const p = drift(d, x)
          return { k: clamp01(p.k + dk * (1 - p.k)), a: p.a + da }
        }
        const len = Math.min(late, 0.42, 1.7 / spin(d.start + late))
        stroke(pos, late, len, color, 0.95 * (1 - v * 0.75), 3.4 * (1 - v * 0.6) * (1 - 0.45 * pos(late).k))
      }
    }

    /** капля: круг радиуса r, верх вытянут в хвостик на pull */
    const tear = (x: number, y: number, r: number, pull: number) => {
      g.beginPath()
      g.moveTo(x, y - r - pull)
      g.bezierCurveTo(x + r * 0.25, y - r - pull * 0.35, x + r, y - r * 0.75, x + r, y)
      g.arc(x, y, r, 0, Math.PI)
      g.bezierCurveTo(x - r, y - r * 0.75, x - r * 0.25, y - r - pull * 0.35, x, y - r - pull)
      g.fill()
    }
    const logo = (d: Drop, r: number) => {
      const im = image(tradeOf(d.n).symbol)
      if (!im || r < 2) return
      g.save()
      g.beginPath()
      g.arc(0, 0, r, 0, Math.PI * 2)
      g.clip()
      g.drawImage(im, -r, -r, r * 2, r * 2)
      g.restore()
    }

    const drawDrop = (d: Drop) => {
      const age = now - d.born
      const s = from[d.ex]
      g.fillStyle = paint(tradeOf(d.n).symbol)
      const x = s.x
      if (age < HANG + d.fall) {
        // набухает, провисает и срывается
        const u = clamp01(age / HANG)
        const f = Math.max(0, age - HANG)
        const r = 15 * (1 - Math.pow(1 - u, 3))
        const y = s.y + r + 5 * u * u * u + (GRAVITY * f * f) / 2
        g.globalAlpha = clamp01(u * 4)
        tear(x, y, r, r * 0.35 + 5 * u * u * u + Math.min(22, GRAVITY * f * 0.045))
        g.save()
        g.translate(x, y)
        logo(d, r - 3)
        g.restore()
        return
      }
      const t = age - HANG - d.fall
      const p = drift(d, t)
      const [px, py] = at(p.k, p.a)
      // вытягивается вдоль движения, у горлышка сжимается; при ударе на миг сплющена
      const before = drift(d, t - 0.016)
      const [bx, by] = at(before.k, before.a)
      const v = Math.hypot(px - bx, py - by)
      const long = 1 + Math.min(0.3, v * 0.022)
      const flat = 1 + 0.45 * Math.exp(-t * 9) * Math.cos(t * 26)
      const r = 14.5 * (1 - 0.42 * p.k) * (1 + 0.14 * Math.sin(p.a) * (1 - p.k))
      const turn = v > 0.4 ? Math.atan2(py - by, px - bx) : 0
      g.globalAlpha = 1
      g.save()
      g.translate(px, py)
      g.scale(flat, 1 / flat)
      g.rotate(turn)
      g.scale(long, 1 / long)
      g.beginPath()
      g.arc(0, 0, r, 0, Math.PI * 2)
      g.fill()
      g.rotate(-turn)
      logo(d, r - 2.5)
      g.restore()
    }

    const splash = (d: Drop, t: number) => {
      if (t < 0 || t > 0.8) return
      const p = drift(d, 0)
      const [x, y] = at(p.k, p.a)
      const u = t / 0.8
      g.strokeStyle = g.fillStyle = paint(tradeOf(d.n).symbol)
      for (const lag of [0, 0.22]) {
        const v = clamp01((u - lag) / (1 - lag))
        if (v <= 0) continue
        const e = 1 - (1 - v) * (1 - v)
        g.globalAlpha = 0.8 * (1 - v)
        g.lineWidth = 2 * (1 - v) + 0.5
        g.beginPath()
        g.ellipse(x, y, 12 + 58 * e, (12 + 58 * e) * TILT, 0, 0, Math.PI * 2)
        g.stroke()
      }
      for (let i = 0; i < 9; i++) {
        const vx = (i - 4) * 23 + (rnd(i + d.n) - 0.5) * 20
        const vy = -110 - 90 * rnd(i * 3 + d.n)
        const dy = vy * t + 330 * t * t
        if (dy > 6) continue
        g.globalAlpha = 1 - u
        g.beginPath()
        g.arc(x + vx * t, y + dy, 1.4 + 1.8 * rnd(i + 7), 0, Math.PI * 2)
        g.fill()
      }
    }

    const draw = () => {
      g.clearRect(0, 0, W, H)
      if (R <= 0) return
      walls()
      stream()
      const landed = (d: Drop) => now - d.born - HANG - d.fall
      for (const d of drops) threads(d, landed(d))
      for (const d of drops) splash(d, landed(d))
      const front = (d: Drop) => (landed(d) < 0 ? 2 : Math.sin(drift(d, landed(d)).a))
      ;[...drops].filter((d) => !d.done).sort((a, b) => front(a) - front(b)).forEach(drawDrop)
      g.globalAlpha = 1
    }

    const light = (ex: number) => labels.forEach((el, i) => el.toggleAttribute('data-lit', i === ex))

    const step = (dt: number) => {
      now += dt
      next -= dt
      if (next <= 0) {
        next += EVERY
        const d = make(n++, now)
        drops.push(d)
        light(d.ex)
      }
      drops = drops.filter((d) => {
        const t = now - d.born - HANG - d.fall
        if (!d.done && d.start + carried(t) >= DOWN - 0.02) {
          d.done = true
          setRows((old) => [{ n: d.n, ex: d.ex }, ...old].slice(0, ROWS + 1))
        }
        return t < DOWN + 1.7 // нити краски ещё стекают
      })
    }

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      W = canvas.clientWidth
      R = Math.min(330, W / 2 - 14)
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      from = labels.map((el) => ({ x: el.offsetLeft, y: el.offsetTop + el.offsetHeight + 4 }))
      if (R <= 0) return
      if (!drops.length) {
        // уже идёт: одна монета у горлышка, другая на втором круге («уменьшить движение» — это и есть картинка)
        for (const ago of [5.2, 3.1]) drops.push(make(n++, now - ago))
      } else drops = drops.map((d) => ({ ...make(d.n, d.born), done: d.done }))
      draw()
    }

    let raf = 0
    let last = 0
    let odd = false
    let seen = false
    const loop = (ms: number) => {
      raf = requestAnimationFrame(loop)
      if (skip && (odd = !odd)) return
      const dt = Math.max(0, Math.min(0.05, (ms - last) / 1000))
      last = ms
      step(dt)
      draw()
    }
    const sync = () => {
      const run = seen && !document.hidden && !still
      if (run && !raf) {
        last = performance.now()
        raf = requestAnimationFrame(loop)
      } else if (!run && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    const io = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting
      sync()
    })
    io.observe(canvas)
    document.addEventListener('visibilitychange', sync)
    const mo = new MutationObserver(() => {
      readColors()
      if (!raf) draw()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant'] })
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      mo.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [colorful])

  return (
    <div data-funnel className={`@container ${className}`}>
      <div className="relative" style={{ height: H }}>
        <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full" />
        {/* биржи дугой, приглушённые — горит только та, с которой капает; в узкой колонке — в два ряда, чтобы названия не наезжали */}
        <ul ref={listRef}>
          {FUNNEL_EXCHANGES.map(([id, name], i) => {
            const u = (i - 3) / 3
            return (
              <li
                key={id}
                data-funnel-exchange={id}
                className={`group absolute top-(--arc) grid -translate-x-1/2 justify-items-center gap-1.5 text-xs font-medium text-muted transition-colors duration-500 data-lit:text-text @max-[620px]:top-2 ${i % 2 ? '@max-[620px]:mt-13' : ''}`}
                style={{ left: `calc(50% + ${u.toFixed(3)} * min(350px, 43%))`, '--arc': `${Math.round(8 + u * u * 50)}px` } as CSSProperties}
              >
                <ExchangeGlyph id={id} className={`opacity-45 transition-opacity duration-500 group-data-lit:opacity-100 ${id === 'bybit' ? 'h-6 w-10' : 'size-6'}`} />
                {name}
              </li>
            )
          })}
        </ul>
      </div>
      <FunnelRows rows={rows} trades={trades} label={t.landing.exchanges.feed} />
    </div>
  )
}

/** Список, куда «сливаются» сделки: новая строка сдвигает остальные вниз */
function FunnelRows({ rows, trades, label }: { rows: Row[]; trades: ClosedTrade[]; label: string }) {
  const ref = useRef<HTMLUListElement>(null)
  const first = useRef(true)
  const top = rows[0].n
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const ul = ref.current
    if (!ul?.animate || prefersReducedMotion()) return
    ul.animate([{ transform: `translateY(-${ROW_H}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
    // краска капли разливается от горлышка по строке и впитывается
    ul.querySelector('[data-spill]')?.animate(
      [{ transform: 'scaleX(0.04)', opacity: 0.55 }, { transform: 'scaleX(1)', opacity: 0.3, offset: 0.45 }, { transform: 'scaleX(1)', opacity: 0 }],
      { duration: 1300, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    )
  }, [top])
  return (
    <div className="mx-auto max-w-[620px] overflow-hidden rounded-xl border border-border bg-surface" style={{ height: ROWS * ROW_H + 1 }}>
      <ul ref={ref} aria-label={label} data-funnel-rows>
        {rows.map((r, i) => {
          const tr = trades[r.n % trades.length]
          const [id, name] = FUNNEL_EXCHANGES[r.ex]
          const icon = iconOf(tr.symbol)
          return (
            <li key={r.n} aria-hidden={i >= ROWS} className="relative isolate flex items-center gap-3 border-b border-border px-4 text-sm sm:px-5" style={{ height: ROW_H }}>
              <span data-spill={i ? undefined : ''} aria-hidden className="absolute inset-0 -z-10 opacity-0" style={{ background: coinVar(tr.symbol) }} />
              {icon && <img src={icon} alt="" className="size-7 shrink-0 rounded-full" />}
              <span className="font-medium">{baseCoin(tr.symbol)}/USDT</span>
              <span className="hidden text-xs text-muted sm:inline">{tr.side === 'short' ? 'Short' : 'Long'}</span>
              <span className="ml-auto flex items-center gap-2 text-xs text-muted">
                {/* у Bybit вместо знака слово — рядом с названием было бы дважды */}
                {id !== 'bybit' && <ExchangeGlyph id={id} className="size-4" />}
                {name}
              </span>
              <span className={`num min-w-22 text-right text-base font-semibold ${pnlClass(tr.pnl)}`}>{formatPnl(tr.pnl)}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
