/**
 * «Воронка» (главная, блок «Сделки приходят сами»; 22.12.2026, владелец: «биржи сверху, из них капают капли в воронку,
 * капля идёт по кругу и в итоге попадает в плашку со сделками» — вместо прежней воронки с цветными значками, которые «выделяются и мешают»).
 * Сверху дугой стоят биржи одноцветными знаками; одна загорается, под ней набухает капля с монетой, срывается, шлёпается в воронку
 * (рябь и брызги), её закручивает всё быстрее и смывает в список: сверху появляется новая строка. Цвет капли — результат сделки (--color-up / --color-down).
 * Воронка и капли — canvas, биржи и список — обычная разметка. Вне экрана и во фоне вкладки стоит; «уменьшить движение» — неподвижный кадр.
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
const H = 440 // высота сцены
const RIM = 196 // высота края воронки
const EVERY = 1.9 // раз в сколько секунд капает
const HANG = 0.75 // капля набухает
const FALL = 0.5 // капля летит

const iconOf = (symbol: string) => coinIconUrl(DIARY_COIN_ICONS.get(coinKey(symbol)) ?? null)
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

type Drop = { n: number; ex: number; up: boolean; age: number; k: number; a: number; tail: [number, number][] }
type Splash = { x: number; y: number; age: number; up: boolean }
type Row = { n: number; ex: number }

function readColors() {
  const s = getComputedStyle(document.documentElement)
  const v = (n: string) => s.getPropertyValue(n).trim()
  return { line: v('--color-muted'), up: v('--color-up'), down: v('--color-down') }
}

export function TradeFunnel({ trades, className = '' }: { trades: ClosedTrade[]; className?: string }) {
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

    let colors = readColors()
    let W = 0
    let R = 0
    let turn = 0
    let next = 0.4
    let n = FIRST
    let drops: Drop[] = []
    let splashes: Splash[] = []
    let from: { x: number; y: number }[] = []

    // форма воронки: k — глубина 0…1, a — угол
    const radius = (k: number) => 13 + (R - 13) * Math.pow(1 - k, 2.3)
    const depth = (k: number) => RIM + (H - RIM) * Math.pow(k, 0.85)
    const at = (k: number, a: number): [number, number] => [W / 2 + Math.cos(a) * radius(k), depth(k) + Math.sin(a) * radius(k) * 0.2 * (1 - k * 0.3)]

    const make = (i: number, k = 0): Drop => {
      const ex = exchangeOf(i)
      // падает на дальнюю стенку почти отвесно под своей биржей
      const x = clamp01((from[ex].x - W / 2) / R / 1.86 + 0.5) * 1.86 - 0.93
      return { n: i, ex, up: tradeOf(i).pnl > 0, age: k ? HANG + FALL : 0, k: k || 0.05, a: -Math.acos(x), tail: [] }
    }

    const mesh = () => {
      g.strokeStyle = colors.line
      g.lineWidth = 1
      for (let i = 0; i <= 9; i++)
        for (const back of [true, false]) {
          g.globalAlpha = (back ? 0.12 : 0.3) * (i ? 1 : 1.6)
          g.beginPath()
          for (let j = 0; j <= 40; j++) g.lineTo(...at(i / 9.2, (back ? Math.PI : 0) + (j / 40) * Math.PI))
          g.stroke()
        }
      // закрученные линии стенок: спереди ярче, чем сзади
      for (let m = 0; m < 14; m++) {
        const a0 = (m / 14) * Math.PI * 2 + turn
        for (const front of [false, true]) {
          g.globalAlpha = front ? 0.24 : 0.08
          g.beginPath()
          let pen = false
          for (let j = 0; j <= 40; j++) {
            const a = a0 + (j / 40) * 1.7
            const on = Math.sin(a) > 0 === front
            const p = at(j / 40, a)
            if (on || pen) {
              if (pen) g.lineTo(...p)
              else g.moveTo(...p)
            }
            pen = on
          }
          g.stroke()
        }
      }
    }

    /** капля: круг радиуса r, верх вытянут в хвостик на pull */
    const blob = (x: number, y: number, r: number, pull: number, squeeze = 1) => {
      g.beginPath()
      if (pull < 0.5) g.ellipse(x, y, r * squeeze, r / squeeze, 0, 0, Math.PI * 2)
      else {
        g.moveTo(x, y - r - pull)
        g.bezierCurveTo(x + r * 0.25, y - r - pull * 0.35, x + r, y - r * 0.75, x + r, y)
        g.arc(x, y, r, 0, Math.PI)
        g.bezierCurveTo(x - r, y - r * 0.75, x - r * 0.25, y - r - pull * 0.35, x, y - r - pull)
      }
      g.fill()
    }
    const coin = (d: Drop, x: number, y: number, r: number, squeeze = 1) => {
      const im = image(tradeOf(d.n).symbol)
      if (!im || r < 3) return
      g.save()
      g.beginPath()
      g.ellipse(x, y, r * squeeze, r / squeeze, 0, 0, Math.PI * 2)
      g.clip()
      g.drawImage(im, x - r * squeeze, y - r / squeeze, r * 2 * squeeze, (r * 2) / squeeze)
      g.restore()
    }

    const drawDrop = (d: Drop) => {
      g.fillStyle = d.up ? colors.up : colors.down
      const s = from[d.ex]
      const [lx, ly] = at(d.k, d.a)
      if (d.age < HANG) {
        const u = clamp01(d.age / HANG)
        const r = 14 * Math.pow(u, 0.7)
        const y = s.y + r + 5 * u * u
        g.globalAlpha = clamp01(u * 3)
        blob(s.x, y, r, r * 0.5 * u)
        coin(d, s.x, y, r - 4)
        return
      }
      if (d.age < HANG + FALL) {
        const u = (d.age - HANG) / FALL
        const y0 = s.y + 19
        g.globalAlpha = 1
        const x = s.x + (lx - s.x) * u
        const y = y0 + (ly - y0) * u * u
        blob(x, y, 14 - 2 * u, 7 + 16 * u)
        coin(d, x, y, 10 - 1.5 * u)
        return
      }
      // едет по стенке: сужающийся мокрый след и капля-голова
      const near = Math.sin(d.a) > 0
      const r = 14 - d.k * 5
      const T = d.tail
      if (T.length > 2) {
        const left: [number, number][] = []
        const right: [number, number][] = []
        T.forEach(([x, y], i) => {
          const [px, py] = T[Math.max(0, i - 1)]
          const [qx, qy] = T[Math.min(T.length - 1, i + 1)]
          const len = Math.hypot(qx - px, qy - py) || 1
          const w = r * 0.72 * Math.pow(i / (T.length - 1), 1.4)
          left.push([x - ((qy - py) / len) * w, y + ((qx - px) / len) * w])
          right.push([x + ((qy - py) / len) * w, y - ((qx - px) / len) * w])
        })
        g.globalAlpha = near ? 0.5 : 0.32
        g.beginPath()
        left.concat(right.reverse()).forEach((p) => g.lineTo(...p))
        g.fill()
      }
      const squeeze = 1 - 0.28 * clamp01((d.k - 0.8) / 0.2)
      g.globalAlpha = near ? 1 : 0.85
      blob(lx, ly, r, 0, squeeze)
      coin(d, lx, ly, r - 3.5, squeeze)
    }

    const drawSplash = (s: Splash) => {
      const u = s.age / 0.75
      g.strokeStyle = g.fillStyle = s.up ? colors.up : colors.down
      g.lineWidth = 1.5
      for (const lag of [0, 0.25]) {
        const v = clamp01((u - lag) / (1 - lag))
        if (v <= 0) continue
        g.globalAlpha = 0.7 * (1 - v)
        g.beginPath()
        g.ellipse(s.x, s.y, 10 + 44 * v, (10 + 44 * v) * 0.26, 0, 0, Math.PI * 2)
        g.stroke()
      }
      // брызги
      g.globalAlpha = 1 - u
      for (const [vx, vy] of [[-46, -74], [-20, -104], [16, -96], [44, -68]]) {
        g.beginPath()
        g.arc(s.x + vx * s.age, s.y + vy * s.age + 190 * s.age * s.age, 2.6 * (1 - u * 0.6), 0, Math.PI * 2)
        g.fill()
      }
    }

    const draw = () => {
      g.clearRect(0, 0, W, H)
      if (R <= 0) return
      mesh()
      splashes.forEach(drawSplash)
      const wall = (d: Drop) => (d.age < HANG + FALL ? 2 : Math.sin(d.a))
      ;[...drops].sort((a, b) => wall(a) - wall(b)).forEach(drawDrop)
      g.globalAlpha = 1
    }

    const light = (ex: number) => labels.forEach((el, i) => el.toggleAttribute('data-lit', i === ex))

    const step = (dt: number) => {
      turn += dt * 0.45
      next -= dt
      if (next <= 0) {
        next = EVERY
        const d = make(n++)
        drops.push(d)
        light(d.ex)
      }
      splashes = splashes.filter((s) => (s.age += dt) < 0.75)
      drops = drops.filter((d) => {
        const flying = d.age < HANG + FALL
        d.age += dt
        if (d.age < HANG + FALL) return true
        if (flying) {
          const [x, y] = at(d.k, d.a)
          splashes.push({ x, y, age: 0, up: d.up })
        }
        // чем глубже, тем быстрее — как вода в сливе
        d.k += dt * (0.13 + 0.36 * d.k * d.k)
        d.a += dt * (1 + 9 * d.k * d.k)
        if (d.k >= 1) {
          setRows((old) => [{ n: d.n, ex: d.ex }, ...old].slice(0, ROWS + 1))
          return false
        }
        d.tail.push(at(d.k, d.a))
        if (d.tail.length > (skip ? 16 : 32)) d.tail.shift()
        return true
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
      drops.forEach((d) => (d.tail = []))
      if (!drops.length) {
        // уже идёт: одна капля на стенке, вторая у горлышка («уменьшить движение» — это и есть картинка)
        drops = [0.62, 0.3].map((k, i) => ({ ...make(n + i, k), a: 0.7 + i * 1.6 }))
        n += 2
      }
      draw()
    }

    let raf = 0
    let last = 0
    let odd = false
    let seen = false
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (skip && (odd = !odd)) return
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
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
      colors = readColors()
      if (!raf) draw()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant', 'data-palette'] })
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      mo.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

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
    ul.firstElementChild?.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 500 })
  }, [top])
  return (
    <div className="mx-auto max-w-[620px] overflow-hidden rounded-xl border border-border bg-surface" style={{ height: ROWS * ROW_H + 1 }}>
      <ul ref={ref} aria-label={label} data-funnel-rows>
        {rows.map((r, i) => {
          const tr = trades[r.n % trades.length]
          const [id, name] = FUNNEL_EXCHANGES[r.ex]
          const icon = iconOf(tr.symbol)
          return (
            <li key={r.n} aria-hidden={i >= ROWS} className="flex items-center gap-3 border-b border-border px-4 text-sm sm:px-5" style={{ height: ROW_H }}>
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
