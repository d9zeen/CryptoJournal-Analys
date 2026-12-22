import { describe, expect, it } from 'vitest'
import { AsciiEye, parseHex, type EyeColors } from './asciiEye'

const DARK: EyeColors = { sclera: [236, 235, 246], irisCore: [236, 230, 255], iris: [152, 128, 255], irisEdge: [58, 38, 150], glint: [255, 255, 255], ink: null }
const LIGHT: EyeColors = { ...DARK, ink: [26, 22, 38] }
const W = 120
const H = 80

/** Положение зрачка, веки — из приватного состояния (только для теста) */
const state = (eye: AsciiEye) => (eye as unknown as { s: { gx: number; gy: number; wake: number; slit: number; pupil: number } }).s

function shot(eye: AsciiEye) {
  const d = new Uint8ClampedArray(W * H * 4)
  eye.draw(d, W, H, 3)
  const at = (x: number, y: number) => [...d.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)]
  let white = 0
  let drawn = 0
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] > 0) drawn++
    if (d[i + 3] > 0 && Math.min(d[i], d[i + 1], d[i + 2]) > 170) white++
  }
  return { at, white, drawn }
}
const run = (eye: AsciiEye, sec: number, gaze: { dx: number; dy: number } | null, awake = true, fps = 60) => {
  for (let i = 0; i < sec * fps; i++) eye.step(1 / fps, gaze, awake)
}

describe('asciiEye', () => {
  it('parseHex: #rrggbb и #rgb, остальное — null', () => {
    expect(parseHex('#8d78ff')).toEqual([141, 120, 255])
    expect(parseHex(' #FFF ')).toEqual([255, 255, 255])
    expect(parseHex('rgb(1, 2, 3)')).toBeNull()
    expect(parseHex('')).toBeNull()
  })

  it('взгляд идёт за курсором и не уходит из глаза; на редких кадрах (телефон) не раскачивается', () => {
    for (const fps of [60, 15, 10]) {
      const eye = new AsciiEye(DARK)
      run(eye, 2, { dx: 900, dy: 0 }, true, fps)
      expect(state(eye).gx).toBeCloseTo(0.5, 1)
      run(eye, 2, { dx: 0, dy: -900 }, true, fps)
      expect(state(eye).gx).toBeCloseTo(0, 1)
      expect(state(eye).gy).toBeCloseTo(-0.2, 1)
    }
  })

  it('засыпает без мыши (веко закрывает белок) и просыпается от движения', () => {
    const eye = new AsciiEye(DARK)
    run(eye, 1, { dx: 0, dy: 0 })
    const open = shot(eye)
    expect(open.white).toBeGreaterThan(200)
    run(eye, 4, null, false)
    const closed = shot(eye)
    expect(state(eye).wake).toBeLessThan(0.01)
    expect(closed.white).toBeLessThan(open.white / 10)
    expect(closed.drawn).toBeGreaterThan(1000)
    run(eye, 1, { dx: 0, dy: 0 })
    expect(state(eye).wake).toBeGreaterThan(0.95)
  })

  it('нажатие — змеиный зрачок на пару секунд, потом снова круглый', () => {
    const eye = new AsciiEye(DARK)
    run(eye, 1, { dx: 0, dy: 0 })
    eye.poke()
    run(eye, 1, { dx: 0, dy: 0 })
    expect(state(eye).slit).toBeGreaterThan(0.95)
    run(eye, 3, { dx: 0, dy: 0 })
    expect(state(eye).slit).toBeLessThan(0.05)
  })

  it('углы и зрачок: на тёмном прозрачные (виден фон шапки), на светлом зрачок — тёмный', () => {
    const dark = new AsciiEye(DARK)
    const light = new AsciiEye(LIGHT)
    for (const eye of [dark, light]) run(eye, 1, { dx: 0, dy: 0 })
    // чуть ниже центра — зрачок (выше может попасть блик)
    const y = Math.round(H * 0.58)
    expect(shot(dark).at(W / 2, y)[3]).toBe(0)
    expect(shot(light).at(W / 2, y).slice(0, 3)).toEqual([26, 22, 38])
    for (const eye of [dark, light]) expect(shot(eye).at(0, 0)[3]).toBe(0)
  })
})
