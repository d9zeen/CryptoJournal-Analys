/**
 * Живой глаз — движок логотипа (22.12.2026, вариант B владельца: «примерно как на видео» — широкий, без плитки).
 * До этого — глаз из крупных символов в плитке (22.11.2026): на 28px он превращался в кашу.
 * Каждая точка сетки считается отдельно: веки, линия ресниц, белок с тенью, радужка из волокон, зрачок, блик-окно; поверх — тонкие
 * строчки, как на экране с кодом. Взгляд — на пружинке за курсором, моргание (иногда двойное), зрачок сам сужается и расширяется,
 * изредка и по нажатию становится змеиным; без движения мыши засыпает (веко закрыто), от движения просыпается.
 * Здесь только расчёт (draw пишет в массив точек); холст, размеры, события и цикл кадров — components/EyeMark.tsx.
 */

export type Rgb = [number, number, number]

/** Токены theme.css (--color-eye-*). ink — линии и зрачок на светлом фоне; null — тёмная тема: они прозрачные, виден фон шапки */
export type EyeColors = { sclera: Rgb; irisCore: Rgb; iris: Rgb; irisEdge: Rgb; glint: Rgb; ink: Rgb | null }

/** «#rrggbb» / «#rgb» → [r, g, b]; что-то другое — null */
export function parseHex(value: string): Rgb | null {
  const v = value.trim()
  const m6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(v)
  if (m6) return [parseInt(m6[1], 16), parseInt(m6[2], 16), parseInt(m6[3], 16)]
  const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v)
  if (m3) return [parseInt(m3[1] + m3[1], 16), parseInt(m3[2] + m3[2], 16), parseInt(m3[3] + m3[3], 16)]
  return null
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
/** Плавная ступенька от a к b (b < a — в обратную сторону) */
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const hash = (x: number, y: number) => {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
/** Гладкий шум 0…1 — волокна радужки */
const noise = (x: number, y: number) => {
  const a = Math.floor(x)
  const b = Math.floor(y)
  const u = x - a
  const v = y - b
  const p = u * u * (3 - 2 * u)
  const q = v * v * (3 - 2 * v)
  return (hash(a, b) * (1 - p) + hash(a + 1, b) * p) * (1 - q) + (hash(a, b + 1) * (1 - p) + hash(a + 1, b + 1) * p) * q
}

type Paint = { skin: Rgb; skinLo: Rgb; sclera: Rgb; iris: Rgb; irisHi: Rgb; irisLo: Rgb; glint: Rgb; ink: Rgb | null }

/** Краски из токенов: на светлом фоне радужка и веки темнее, белок — с примесью цвета, иначе глаз сливается с шапкой */
function paint(c: EyeColors): Paint {
  if (!c.ink)
    return {
      skin: mix(c.iris, c.irisEdge, 0.12),
      skinLo: mix(c.irisEdge, c.iris, 0.1),
      sclera: c.sclera,
      iris: c.iris,
      irisHi: mix(c.irisCore, c.iris, 0.4),
      irisLo: c.irisEdge,
      glint: c.glint,
      ink: null,
    }
  return {
    skin: mix(c.iris, c.irisEdge, 0.5),
    skinLo: mix(c.iris, c.sclera, 0.12),
    sclera: mix(c.sclera, c.iris, 0.26),
    iris: mix(c.iris, c.irisEdge, 0.42),
    irisHi: mix(c.iris, c.irisCore, 0.1),
    irisLo: mix(c.irisEdge, c.ink, 0.3),
    glint: c.glint,
    ink: c.ink,
  }
}

/** Где курсор относительно глаза: dx, dy — в CSS-пикселях от центра (вверх — плюс); null — мыши нет */
export type Gaze = { dx: number; dy: number } | null

/** Половина ширины глаза, радиус радужки, сколько мира видно по полуширине холста, сдвиг по высоте, высота век */
const W = 1.22
const IRIS = 0.57
const VIEW = 1.24
const LIFT = 0.1
const TALL = 1.08
/** На таком расстоянии от глаза (px) взгляд отклоняется полностью */
const REACH = 160
const NEAR = 40

export class AsciiEye {
  private c: Paint
  private s = {
    t: 0,
    tx: 0,
    ty: 0,
    gx: 0,
    gy: 0,
    vx: 0,
    vy: 0,
    nextLook: 1,
    open: 1,
    wake: 0,
    lid: 1,
    blink: -1,
    nextBlink: 2.4,
    pupil: 0.27,
    pupilV: 0,
    mood: 0.27,
    nextMood: 2,
    slit: 0,
    slitUntil: 0,
    nextSlit: 9,
  }

  /** Насколько открыто веко сверх моргания: 1 — как обычно, 0.4 — прищур, 0 — закрыто (заставка главной; плавно) */
  lid = 1
  /** быстрые рывки взгляда (заставка «ищет»): пружина жёстче, без раскачки */
  quick = false

  constructor(colors: EyeColors) {
    this.c = paint(colors)
  }

  set colors(c: EyeColors) {
    this.c = paint(c)
  }

  /** Нажатие: зрачок становится змеиным на пару секунд */
  poke() {
    this.s.slitUntil = this.s.t + 2.4
  }

  /** Шаг: dt — секунды, gaze — где курсор, awake — должен ли глаз быть открыт. Без курсора сам смотрит по сторонам */
  step(dt: number, gaze: Gaze, awake: boolean) {
    const s = this.s
    const t = (s.t += dt)
    if (gaze) {
      const len = Math.hypot(gaze.dx, gaze.dy) || 1
      const k = Math.min(1, len / REACH)
      s.tx = (gaze.dx / len) * k * 0.5
      s.ty = (gaze.dy / len) * k * 0.2
      // курсор прямо у глаза — зрачок сужается
      if (len < NEAR) {
        s.mood = 0.16
        s.nextMood = t + 0.6
      }
    } else if (t > s.nextLook) {
      s.tx = (Math.random() - 0.5) * 0.95
      s.ty = (Math.random() - 0.5) * 0.26
      s.nextLook = t + 1 + Math.random() * 2.2
    }
    // пружинки — мелкими шагами: на редких кадрах (телефон без касаний, 15 в секунду) одним шагом они раскачиваются
    if (t > s.nextMood) {
      s.mood = [0.17, 0.21, 0.27, 0.32, 0.35][Math.floor(Math.random() * 5)]
      s.nextMood = t + 1.6 + Math.random() * 2.4
    }
    const parts = Math.max(1, Math.ceil(dt / 0.01))
    const h = dt / parts
    const stiff = this.quick ? 420 : 170
    const damp = this.quick ? 40 : 21
    for (let i = 0; i < parts; i++) {
      s.vx += ((s.tx - s.gx) * stiff - s.vx * damp) * h
      s.vy += ((s.ty - s.gy) * stiff - s.vy * damp) * h
      s.gx += s.vx * h
      s.gy += s.vy * h
      s.pupilV += ((s.mood + Math.sin(t * 2.1) * 0.008 - s.pupil) * 46 - s.pupilV * 10) * h
      s.pupil += s.pupilV * h
    }
    // моргание: раз в 2,5–5,5 с, изредка — два подряд
    if (s.blink < 0 && t > s.nextBlink) s.blink = 0
    if (s.blink >= 0) {
      s.blink += dt / 0.3
      const b = Math.min(1, s.blink)
      s.open = 1 - (b < 0.38 ? smooth(0, 0.38, b) : 1 - smooth(0.42, 1, b))
      if (s.blink >= 1) {
        s.blink = -1
        s.open = 1
        s.nextBlink = t + (Math.random() < 0.2 ? 0.12 : 2.4 + Math.random() * 3.2)
      }
    }
    s.wake += ((awake ? 1 : 0) - s.wake) * Math.min(1, dt * (awake ? 7 : 2.6))
    s.lid += (this.lid - s.lid) * Math.min(1, dt * 9)
    // змеиный зрачок — сам раз в 12–20 с, во сне — нет
    if (awake && t > s.nextSlit) this.poke()
    if (t < s.slitUntil) s.nextSlit = t + 12 + Math.random() * 8
    s.slit += ((t < s.slitUntil ? 1 : 0) - s.slit) * Math.min(1, dt * 13)
  }

  /**
   * Нарисовать в массив RGBA (w × h точек). line — высота «строчки» в точках: последняя треть каждой чуть бледнее.
   * Пустые места прозрачные — глаз лежит прямо на фоне шапки.
   */
  draw(out: Uint8ClampedArray, w: number, h: number, line: number) {
    const { s, c } = this
    out.fill(0)
    const open = s.open * s.wake * s.lid
    const px = s.gx
    const py = s.gy - 0.02
    const rx = s.pupil * (1 - 0.76 * s.slit)
    const ry = s.pupil + (0.36 - s.pupil) * s.slit
    const rMin = Math.min(rx, ry)
    const ir = IRIS + 0.05 * s.slit
    const dimRow = c.ink ? 0.8 : 0.55
    const dimFrom = line - Math.max(1, Math.floor(line / 2))
    let r = 0
    let g = 0
    let b = 0
    let a = 0
    // цвет между A и B (k), яркость l, непрозрачность al
    const put = (A: Rgb, B: Rgb, k: number, l: number, al: number) => {
      r = (A[0] + (B[0] - A[0]) * k) * l
      g = (A[1] + (B[1] - A[1]) * k) * l
      b = (A[2] + (B[2] - A[2]) * k) * l
      a = al
    }
    const line0 = () => {
      if (c.ink) put(c.ink, c.ink, 0, 1, 1)
      else a = 0
    }
    for (let i = 0; i < w; i++) {
      const x = (((i + 0.5) / w) * 2 - 1) * VIEW
      const u = (x + W) / (2 * W)
      if (u <= 0 || u >= 1) continue
      // разрез глаза над этой точкой: внутренний угол ниже внешнего
      const arc = 4 * u * (1 - u)
      const base = -0.13 + 0.17 * u
      const top0 = base + 0.56 * TALL * Math.pow(arc, 0.68) * (1.1 - 0.2 * u)
      const bot = base - 0.35 * TALL * Math.pow(arc, 0.82) * (0.86 + 0.28 * u)
      const top = bot + (top0 - bot) * open
      const lash = 0.12 * (0.4 + 0.6 * Math.sqrt(arc))
      const upperH = 0.24 * Math.pow(arc, 0.35) + 0.02
      const lowerH = 0.24 * Math.pow(arc, 0.55) + 0.001
      const corner = smooth(0.5, 1, Math.abs(u - 0.5) * 2) * 0.9
      for (let j = 0; j < h; j++) {
        const y = -((((j + 0.5) / h) * 2 - 1) * VIEW * h) / w + LIFT
        a = 0
        if (y < top && y > bot) {
          const dx = x - px
          const dy = y - py
          const d = Math.hypot(dx, dy)
          const shade = 0.42 + 0.58 * smooth(0, 0.2, top - y)
          if (d < ir) {
            const pe = Math.hypot(dx / rx, dy / ry)
            if (pe < 1) line0()
            else {
              const k = clamp((d - rMin) / (ir - rMin))
              const an = Math.atan2(dy, dx)
              const fibre = noise(an * 7 + 40 + Math.sin(an * 3) * 0.6, k * 2.2 + 7)
              const spike = smooth(0.5 + 0.3 * k, 0.2 + 0.26 * k, fibre) * smooth(0.18, 0.95, k) * (1 - s.slit * 0.8)
              const l = 0.92 * (1 - 0.94 * spike) * (1 - 0.55 * smooth(0.86, 1, k)) * (0.55 + 0.45 * smooth(1, 1.22, pe)) * shade * 1.08
              if (k < 0.5) put(c.irisHi, c.iris, smooth(0, 0.5, k), l, 1)
              else put(c.iris, c.irisLo, smooth(0.7, 1, k) * 0.55, l, 1)
            }
          } else {
            const tint = clamp(corner + (1 - smooth(ir, ir + 0.12, d)) * 0.45)
            put(c.sclera, c.skin, tint, (1 - 0.24 * tint) * shade, 1)
          }
          // блик — окно
          if (Math.abs(x - (px * 0.86 - 0.17)) < 0.1 && Math.abs(y - (py * 0.86 + 0.17)) < 0.092) put(c.glint, c.glint, 0, 1, 1)
        } else if (y >= top && y < top0) {
          // опущенное веко
          if (y < top + lash * 0.6) line0()
          else {
            const k = (y - bot) / (top0 - bot + 0.001)
            put(c.skinLo, c.skin, smooth(0.05, 0.75, k), (0.62 + 0.5 * smooth(0, 0.8, k)) * 0.92, 1)
          }
        } else if (y >= top0) {
          // линия ресниц и складка века
          const e = y - top0
          if (e < lash) line0()
          else {
            const k = (e - lash) / upperH
            if (k < 1) put(c.skin, c.skin, 0, (0.62 + 0.6 * (1 - k)) * 0.92, smooth(1, 0.62, k) * smooth(0, 0.06, arc))
          }
        } else {
          const e = bot - y
          if (e < 0.03) line0()
          else {
            const k = (e - 0.03) / lowerH
            if (k < 1) put(c.skin, c.skinLo, smooth(0.2, 1.1, k), (1.02 - 0.42 * k) * 0.92, smooth(1, 0.5, k))
          }
        }
        if (a > 0) {
          const q = (j * w + i) * 4
          out[q] = r
          out[q + 1] = g
          out[q + 2] = b
          out[q + 3] = a * 255 * (j % line >= dimFrom ? dimRow : 1)
        }
      }
    }
  }
}
