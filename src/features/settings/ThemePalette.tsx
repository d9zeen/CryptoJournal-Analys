/**
 * Палитра меню «Своя тема» и «Свои цвета» (23.12.2026, выбор владельца: «просто обычная палитра», но красивая; образец — 21st.dev apple-color-picker):
 * клетки — вбок цвет, вниз спокойнее, первый столбик серый; под ними полоса «Темнее — Светлее». Обе — нажать или вести с зажатой кнопкой.
 * Клетки под мышкой подрастают (только transform). Клавиатура: в палитре — стрелки, на полосе — стрелки, Home / End.
 */
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { fmt, useT } from '@/i18n'
import { isSurface, partColor, rightIsDarker, swatchColor, type AnyPart, type Mode, type Paint } from '@/lib/customTheme'

const COLS = 13
const SATS = [1, 0.84, 0.68, 0.52, 0.36]
const ROWS = SATS.length
const STEPS = 16
const hueOf = (x: number) => ((x - 1) * 30 + 15) % 360
/** серый столбик: у фона и карточек — вся полоса сверху вниз, у красок — от самого заметного */
const greyOf = (part: AnyPart, y: number) => (isSurface(part) ? y / (ROWS - 1) : 0.98 - y * 0.2)
const nearest = (list: number[], v: number) => list.reduce((best, x, i) => (Math.abs(x - v) < Math.abs(list[best] - v) ? i : best), 0)
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))

type Props = { mode: Mode; part: AnyPart; value: Paint; onChange: (v: Paint) => void }

export function ThemePalette({ mode, part, value: v, onChange }: Props) {
  const t = useT().settings.appearance.custom
  const box = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const drag = useRef(false)
  const [over, setOver] = useState<[number, number] | null>(null)

  // с чёрного / белого на цвет: на краю полосы цвета не видно — берём середину
  const l = !isSurface(part) && v.s === 0 && v.l > 0.85 ? (mode === 'dark' ? 0.6 : 0.42) : v.l
  const cellPaint = (x: number, y: number): Paint => (x ? { h: hueOf(x), s: SATS[y], l } : { h: v.h, s: 0, l: greyOf(part, y) })
  const sx = v.s < 0.12 ? 0 : 1 + (Math.round((v.h - 15 + 360) / 30) % 12)
  const sy = sx ? nearest(SATS, v.s) : nearest(SATS.map((_, y) => greyOf(part, y)), v.l)

  const cellAt = (e: PointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect()
    return [clamp(Math.floor(((e.clientX - r.left) / r.width) * COLS), 0, COLS - 1), clamp(Math.floor(((e.clientY - r.top) / r.height) * ROWS), 0, ROWS - 1)]
  }
  const onGridKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!step) return
    e.preventDefault()
    onChange(cellPaint((sx + step[0] + COLS) % COLS, clamp(sy + step[1], 0, ROWS - 1)))
  }
  const slide = (e: PointerEvent) => {
    const r = bar.current!.getBoundingClientRect()
    onChange({ ...v, l: clamp((e.clientX - r.left) / r.width, 0, 1) })
  }
  const onBarKey = (e: KeyboardEvent) => {
    const to = { ArrowRight: v.l + 1 / STEPS, ArrowUp: v.l + 1 / STEPS, ArrowLeft: v.l - 1 / STEPS, ArrowDown: v.l - 1 / STEPS, Home: 0, End: 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    onChange({ ...v, l: clamp(to, 0, 1) })
  }
  const darker = rightIsDarker(mode, part)

  return (
    <div className="select-none">
      <div
        ref={box}
        role="group"
        tabIndex={0}
        aria-label={fmt(t.paletteLabel, { part: t.parts[part] })}
        data-theme-grid
        style={{ '--cols': COLS } as CSSProperties}
        className="grid cursor-pointer touch-none grid-cols-[repeat(var(--cols),minmax(0,1fr))] rounded-lg outline-offset-4 outline-text focus-visible:outline-2"
        onKeyDown={onGridKey}
        onPointerDown={(e) => {
          drag.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          onChange(cellPaint(...cellAt(e)))
        }}
        onPointerMove={(e) => {
          const c = cellAt(e)
          if (over && c[0] === over[0] && c[1] === over[1]) return
          setOver(c)
          if (drag.current) onChange(cellPaint(...c))
        }}
        onPointerUp={() => (drag.current = false)}
        onPointerCancel={() => (drag.current = false)}
        onPointerLeave={() => setOver(null)}
      >
        {SATS.map((_, y) =>
          Array.from({ length: COLS }, (_, x) => {
            const on = x === sx && y === sy
            const d = over ? Math.hypot(x - over[0], y - over[1]) : 9
            const scale = on ? 1.2 : 1 + 0.24 * Math.exp((-d * d) / 0.9)
            return (
              <i
                key={`${x}-${y}`}
                data-cell={`${x}-${y}`}
                data-on={on || undefined}
                className={`theme-cell m-0.5 aspect-square rounded-[7px] ${on ? 'z-3' : scale > 1.05 ? 'z-2' : ''}`}
                style={{ background: swatchColor(mode, part, cellPaint(x, y)), transform: `scale(${scale.toFixed(3)})` }}
              />
            )
          }),
        )}
      </div>

      <div className="mt-5 flex justify-between text-xs text-muted" aria-hidden>
        <span>{darker ? t.lighter : t.darker}</span>
        <span>{darker ? t.darker : t.lighter}</span>
      </div>
      <div
        ref={bar}
        role="slider"
        tabIndex={0}
        aria-label={fmt(t.brightnessLabel, { part: t.parts[part] })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v.l * 100)}
        data-theme-bar
        className="relative mt-1.5 h-9 cursor-pointer touch-none rounded-lg outline-offset-6 outline-text focus-visible:outline-2"
        onKeyDown={onBarKey}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          slide(e)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e)
        }}
      >
        <span className="absolute inset-0 flex overflow-hidden rounded-lg border border-border">
          {Array.from({ length: STEPS + 1 }, (_, i) => (
            <i key={i} className="flex-1" style={{ background: partColor(mode, part, { ...v, l: i / STEPS }) }} />
          ))}
        </span>
        <i className="theme-knob absolute -top-1 h-11 w-5 rounded-md" style={{ left: `calc(${v.l} * (100% - 20px))`, background: partColor(mode, part, v) }} />
      </div>
    </div>
  )
}
