/** Цвета темы для рисунков «Итогов» на canvas: из CSS-переменных (меняются темой, оттенком и палитрой) */
export type Rgb = [number, number, number]
export type Pal = Record<'bg' | 'surface' | 'surface2' | 'border' | 'text' | 'muted' | 'primary' | 'up' | 'down', Rgb>

const TOKENS: Record<keyof Pal, string> = {
  bg: '--color-bg',
  surface: '--color-surface',
  surface2: '--color-surface-2',
  border: '--color-border',
  text: '--color-text',
  muted: '--color-muted',
  primary: '--color-chart',
  up: '--color-up',
  down: '--color-down',
}

export function readPalette(el: HTMLElement): Pal {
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
export const rgba = (c: Rgb, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
/** плавный разгон и торможение */
export const eio = (k: number) => (k <= 0 ? 0 : k >= 1 ? 1 : k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
