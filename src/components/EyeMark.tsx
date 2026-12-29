import { useEffect, useRef, type RefObject } from 'react'
import { AsciiEye, parseHex, type EyeColors, type Gaze, type Rgb } from '@/lib/asciiEye'

/**
 * Значок-глаз (22.12.2026, вариант B владельца: «больше и красивее, как на видео»): широкий живой глаз без плитки, прямо на фоне шапки.
 * Следит за курсором по всей странице, моргает, зрачок сужается и расширяется, изредка и по нажатию — змеиный. Мышь не двигается 5 с —
 * засыпает (веко закрыто), шевельнёшь — просыпается. На сенсорном экране не спит: смотрит по сторонам, касание — смотрит туда.
 * Настройку системы «уменьшить движение» глаз НЕ слушает (владелец 06.12.2026: «чтобы работал даже при такой настройке») — раньше
 * там был один неподвижный кадр, и у людей с выключенными анимациями Windows глаз «стоял». Невидимый (скрыт по ширине, ниже экрана, вкладка скрыта) — цикл кадров стоит;
 * на телефоне без касаний — 15 кадров/с; уснул и веко закрылось — 4 кадра/с вместо 60 (аудит 04.12.2026: глаз крутил 60 кадров/с и во сне, и вне экрана).
 * Цвета — токены --color-eye-* (theme.css), у каждого оттенка сайта свои. Движок — lib/asciiEye.ts.
 */

const SLEEP_MS = 5000
const TOUCH_LOOK_MS = 2000
/** после засыпания веко закрывается ~1 с — дальше дремлет редкими кадрами */
const DOZE_AFTER_MS = 1500
const DOZE_FRAME_MS = 250
/** сенсорный экран без касаний — глаз «смотрит по сторонам» 15 кадрами в секунду, не 60 (аудит телефона 22.12.2026:
 * 60 кадров без остановки на каждой странице занимали треть слабого процессора и сажали батарею) */
const TOUCH_IDLE_FRAME_MS = 1000 / 15

type Instance = { eye: AsciiEye; canvas: HTMLCanvasElement; visible: boolean; paint: () => void; ctl: Control | null }

/** Ручное управление глазом (заставка главной, landing/LandingIntro; регистрация, auth/WatchingEye): куда смотреть, веко, змеиный зрачок. Управляемый глаз не засыпает */
export type EyeDriver = {
  /** смотреть в точку экрана (null — снова сам по сторонам) */
  look: (x: number | null, y?: number) => void
  lid: (v: number) => void
  poke: () => void
  /** быстрые рывки взгляда */
  quick: (on: boolean) => void
}
/** last — когда глазом управляли последний раз: дальше он стоит, и кадры реже */
type Control = { at: { x: number; y: number } | null; last: number }

const instances = new Set<Instance>()
const pointer = { x: 0, y: 0, has: false, last: typeof performance !== 'undefined' ? performance.now() : 0 }
let raf = 0
let lastFrame = 0
let listening = false

const touchQuery = typeof window !== 'undefined' ? window.matchMedia('(hover: none)') : null
function isTouch() {
  return touchQuery?.matches ?? false
}

function onPointer(e: PointerEvent) {
  pointer.x = e.clientX
  pointer.y = e.clientY
  pointer.has = true
  pointer.last = performance.now()
  start()
}
function onKey() {
  pointer.last = performance.now()
  start()
}

function listen() {
  if (listening) return
  listening = true
  window.addEventListener('pointermove', onPointer, { passive: true })
  window.addEventListener('pointerdown', onPointer, { passive: true })
  window.addEventListener('keydown', onKey, { passive: true })
  document.addEventListener('visibilitychange', () => start())
}

/** Цвета глаза из токенов theme.css; --color-eye-ink есть только в светлой теме */
function readColors(): EyeColors {
  const css = getComputedStyle(document.documentElement)
  const hex = (name: string) => parseHex(css.getPropertyValue(`--color-eye-${name}`))
  const get = (name: string): Rgb => hex(name) ?? [0, 0, 0]
  return { sclera: get('sclera'), irisCore: get('iris-core'), iris: get('iris'), irisEdge: get('iris-edge'), glint: get('glint'), ink: hex('ink') }
}

/** Шаг одного глаза: куда смотреть, открыт ли */
function stepOne(inst: Instance, dt: number, now: number) {
  const r = inst.canvas.getBoundingClientRect()
  const touch = isTouch()
  const fresh = now - pointer.last
  let gaze: Gaze = null
  const at = inst.ctl ? inst.ctl.at : pointer.has && (!touch || fresh < TOUCH_LOOK_MS) ? pointer : null
  if (at) gaze = { dx: at.x - r.left - r.width / 2, dy: -(at.y - r.top - r.height / 2) }
  inst.eye.step(dt, gaze, !!inst.ctl || touch || fresh < SLEEP_MS)
  inst.paint()
}

let timer = 0

function loop(now: number) {
  raf = 0
  // ни одного глаза на экране или вкладка скрыта — цикл останавливается; будит движение мыши, появление на экране, возврат на вкладку
  if (document.hidden || ![...instances].some((i) => i.visible)) return
  const touch = isTouch()
  const idle = now - pointer.last
  const dt = Math.min(0.1, (now - (lastFrame || now)) / 1000)
  lastFrame = now
  for (const inst of instances) if (inst.visible) stepOne(inst, dt, now)
  // спит (мышь стоит, веко закрыто) или телефон без касаний — следующий кадр по таймеру, а не 60 раз в секунду:
  // пустые кадры requestAnimationFrame сами по себе съедали процессор телефона (аудит 22.12.2026)
  // управляемый глаз не спит, но если им 5 с никто не управлял и мышь стоит — 15 кадров/с: регистрация может быть открыта долго
  const led = Math.max(0, ...[...instances].map((i) => (i.visible && i.ctl ? i.ctl.last : 0)))
  const wait = led ? (idle > SLEEP_MS && now - led > SLEEP_MS ? TOUCH_IDLE_FRAME_MS : 0) : !touch && idle > SLEEP_MS + DOZE_AFTER_MS ? DOZE_FRAME_MS : touch && idle > TOUCH_LOOK_MS ? TOUCH_IDLE_FRAME_MS : 0
  if (wait) timer = window.setTimeout(() => {
    timer = 0
    start()
  }, wait)
  else raf = requestAnimationFrame(loop)
}

function start() {
  if (timer) {
    window.clearTimeout(timer)
    timer = 0
  }
  if (!raf && instances.size) raf = requestAnimationFrame(loop)
}

/** Размер — классами, пропорция 3 : 2 (h-10 w-15 = 60 × 40). density — подробность управляемого глаза: точек на CSS-пиксель */
export function EyeMark({ className = 'h-10 w-15', driver, density = 1 }: { className?: string; driver?: RefObject<EyeDriver | null>; density?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const eye = new AsciiEye(readColors())
    // обычный экран (до 1,5×): считаем вдвое подробнее и ужимаем — края без лесенки; на чётких экранах — точка в точку
    const buffer = document.createElement('canvas')
    const bufferCtx = buffer.getContext('2d')
    let image: ImageData | null = null
    let line = 3
    const paint = () => {
      if (!image || !bufferCtx) return
      eye.draw(image.data, image.width, image.height, line)
      bufferCtx.putImageData(image, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(buffer, 0, 0, canvas.width, canvas.height)
    }
    const resize = () => {
      const { width, height } = canvas.getBoundingClientRect()
      if (!width || !height) return
      // большой управляемый глаз заставки — точка в точку по CSS-пикселям: каждая точка считается на процессоре,
      // и с запасом ×2 кадр выходил 40–70 мс (рывки вместо 60 кадров/с, владелец 25.12.2026)
      const dpr = driver ? density : Math.min(window.devicePixelRatio || 1, 2)
      const over = !driver && dpr < 1.5 ? 2 : 1
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      buffer.width = canvas.width * over
      buffer.height = canvas.height * over
      image = new ImageData(buffer.width, buffer.height)
      line = over === 2 ? 4 : 3
      paint() // сразу кадр, не дожидаясь цикла (и на случай, если вкладка в фоне)
    }
    const inst: Instance = { eye, canvas, visible: false, paint, ctl: driver ? { at: null, last: performance.now() } : null }
    if (driver && inst.ctl) {
      const ctl = inst.ctl
      driver.current = {
        look: (x, y = 0) => {
          ctl.at = x === null ? null : { x, y }
          if (x !== null) ctl.last = performance.now()
          start()
        },
        lid: (v) => {
          eye.lid = v
          ctl.last = performance.now()
          start()
        },
        poke: () => {
          eye.poke()
          ctl.last = performance.now()
          start()
        },
        quick: (on) => {
          eye.quick = on
        },
      }
    }
    resize()

    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    const io = new IntersectionObserver(([e]) => {
      inst.visible = e.isIntersecting
      if (inst.visible) start()
    })
    io.observe(canvas)
    // тема / оттенок поменялись — перечитать цвета
    const mo = new MutationObserver(() => {
      eye.colors = readColors()
      paint()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant', 'data-palette'] })
    const poke = () => eye.poke()
    canvas.addEventListener('pointerdown', poke)

    instances.add(inst)
    listen()
    start()
    return () => {
      instances.delete(inst)
      if (driver) driver.current = null
      ro.disconnect()
      io.disconnect()
      mo.disconnect()
      canvas.removeEventListener('pointerdown', poke)
    }
  }, [driver, density])

  return <canvas ref={ref} aria-hidden className={`${className} block shrink-0`} />
}
