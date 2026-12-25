/**
 * Рисунок чека сделки (canvas): одна и та же бумага и в окне «Поделиться», и в картинке PNG — разойтись им негде.
 * Цвета — токены бумаги чеков главной (--color-paper / --color-paper-ink) и фон страницы текущей темы, шрифты — сайта.
 * Размеры — в пикселях страницы; картинка рисуется в SCALE раз крупнее.
 */
import { fmt } from '@/i18n'
import type { Dict } from '@/i18n/ru'
import { OPTION_SYMBOL, baseCoin, optionDateLabel, quoteCoin } from '@/lib/coin'
import { formatNumber, formatPercent, formatPrice, formatR } from '@/lib/format'
import { pctDigits, receiptNumbers } from '@/lib/calc/receipt'
import type { Trade } from '@/types/db'

/** 18 зубцов по 18 px — край ровный с обеих сторон */
export const PAPER_W = 324
const TOOTH = 9
const PAD = 26
/** прорезь: выше на неё заходит бумага, по бокам она шире бумаги на 12 px — как на главной */
const SLOT_H = 12
const SLOT_OUT = 12
/** поле картинки вокруг чека */
const MARGIN = 56
const SCALE = 3

export type ReceiptText = {
  /** монета крупно и «/USDT» (дата и страйк опциона) бледнее; у Polymarket — вопрос целиком */
  coin: string
  rest: string
  title: string | null
  side: string
  rows: [string, string][]
  totalLabel: string
  total: string
  brand: string
}

/** Процент со знаком: +34,9 % · −15 % · 0 % (знак — по уже округлённому числу) */
export function signedPct(pct: number): string {
  const digits = pctDigits(pct)
  const zero = Math.round(Math.abs(pct) * 10 ** digits) === 0
  return (zero ? '' : pct > 0 ? '+' : '−') + formatPercent(Math.abs(pct) / 100, digits)
}

/** Шапка чека: монета, котировка (у опциона — дата и страйк), сторона с плечом. Она же — у чека на странице сделки (TradePaper) */
export function receiptHead(symbol: string, side: Trade['side'], leverage: number | null, t: Dict) {
  const opt = OPTION_SYMBOL.exec(symbol.trim().toUpperCase())
  const quote = quoteCoin(symbol)
  return {
    coin: baseCoin(symbol),
    rest: opt ? ` ${optionDateLabel(opt[2])} ${opt[3]} ${opt[4]}` : quote ? `/${quote}` : '',
    side: leverage ? `${t.side[side]} ×${formatNumber(leverage, 1)}` : t.side[side],
  }
}

/** Что написано в чеке. Долларов и комиссии здесь нет — и быть не должно */
export function receiptText(trade: Trade, t: Dict): ReceiptText {
  const n = receiptNumbers(trade)
  const rows: [string, string][] = [
    [t.receipt.entry, formatPrice(trade.entry_price)],
    [t.receipt.exit, formatPrice(trade.exit_price)],
  ]
  if (n.r !== null) rows.push([t.receipt.r, formatR(n.r)])
  return {
    ...receiptHead(trade.symbol, trade.side, n.leverage, t),
    title: trade.title ?? null,
    rows,
    totalLabel: t.receipt.total,
    total: n.pct === null ? '—' : signedPct(n.pct),
    brand: t.app.name,
  }
}

/** Тот же чек словами — для дикторов */
export const receiptAlt = (x: ReceiptText, t: Dict) =>
  fmt(t.receipt.alt, { pair: x.title ?? x.coin + x.rest, side: x.side, rows: x.rows.map((r) => r.join(' ')).join(', '), total: x.total })

/* ---------- Шрифты и цвета ---------- */

const SANS = '"Manrope Variable", ui-sans-serif, system-ui, sans-serif'
const DISPLAY = '"Unbounded Variable", "Manrope Variable", ui-sans-serif, sans-serif'
const font = (weight: number, size: number, family = SANS) => `${weight} ${size}px ${family}`

/** Canvas сам шрифт не ждёт: без этого первый чек нарисовался бы системным */
export async function loadReceiptFonts(x: ReceiptText): Promise<void> {
  const text = [x.title ?? x.coin + x.rest, x.side, x.totalLabel, x.total, ...x.rows.flat()].join(' ')
  await Promise.allSettled([450, 550, 640].map((w) => document.fonts.load(font(w, 18), text)).concat(document.fonts.load(font(550, 15, DISPLAY), x.brand)))
}

type Colors = { paper: string; ink: string; bg: string; slot: string; border: string; shadow: boolean }

function themeColors(): Colors {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    paper: v('--color-paper'),
    ink: v('--color-paper-ink'),
    bg: v('--color-bg'),
    slot: v('--color-surface-2'),
    border: v('--color-border'),
    shadow: v('--receipt-shadow') !== 'none',
  }
}

/** Логотип монеты: через fetch — картинка с чужого адреса «запирает» canvas, и сохранить его уже нельзя. Не вышло — чек без логотипа */
export async function loadCoinImage(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return null
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const src = URL.createObjectURL(await res.blob())
    const img = new Image()
    img.src = src
    await img.decode()
    return img
  } catch {
    return null
  }
}

/* ---------- Рисование ---------- */

type Ctx = CanvasRenderingContext2D

/** Текст не шире max: крупный — уменьшаем */
function fitFont(ctx: Ctx, text: string, weight: number, size: number, max: number): number {
  let s = size
  for (; s > 12; s--) {
    ctx.font = font(weight, s)
    if (ctx.measureText(text).width <= max) break
  }
  return s
}

/** Вопрос Polymarket — по словам, до четырёх строк */
function wrap(ctx: Ctx, text: string, max: number, lines = 4): string[] {
  const out: string[] = []
  let cur = ''
  for (const word of text.split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word
    if (!cur || ctx.measureText(next).width <= max) cur = next
    else {
      out.push(cur)
      cur = word
    }
  }
  out.push(cur)
  if (out.length > lines) {
    out.length = lines
    out[lines - 1] = `${out[lines - 1]}…`
  }
  return out
}

const TITLE_FONT = font(640, 18)
const ROW = 31
const INNER = PAPER_W - PAD * 2

function measure(ctx: Ctx, x: ReceiptText) {
  ctx.font = TITLE_FONT
  const title = x.title ? wrap(ctx, x.title, INNER) : null
  const head = title ? title.length * 24 : 34
  // верх (под прорезью) · пара · сторона · черта · строки · черта · итог · черта · название · низ с зубцами
  const height = 36 + head + 30 + 18 + x.rows.length * ROW + 18 + 62 + 52 + 16 + TOOTH
  return { title, head, height }
}

function dashed(ctx: Ctx, y: number) {
  ctx.save()
  ctx.globalAlpha = 0.4
  ctx.setLineDash([4, 4])
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(PAD, y)
  ctx.lineTo(PAPER_W - PAD, y)
  ctx.stroke()
  ctx.restore()
}

/** Бумага с рваным нижним краем и всем текстом; начало координат — левый верхний угол бумаги */
function drawPaper(ctx: Ctx, x: ReceiptText, icon: HTMLImageElement | null, c: Colors, withShadow: boolean) {
  const { title, head, height } = measure(ctx, x)
  ctx.save()
  if (withShadow && c.shadow) {
    // тень у canvas — в пикселях картинки, масштаб на неё не действует
    ctx.shadowColor = 'rgb(0 0 0 / 0.13)'
    ctx.shadowBlur = 16 * SCALE
    ctx.shadowOffsetY = 8 * SCALE
  }
  ctx.fillStyle = c.paper
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(PAPER_W, 0)
  ctx.lineTo(PAPER_W, height - TOOTH)
  for (let px = PAPER_W; px > 0; px -= TOOTH * 2) {
    ctx.lineTo(px - TOOTH, height)
    ctx.lineTo(px - TOOTH * 2, height - TOOTH)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  ctx.fillStyle = c.ink
  ctx.strokeStyle = c.ink
  ctx.textBaseline = 'alphabetic'
  const text = (s: string, px: number, py: number, f: string, align: CanvasTextAlign = 'left', alpha = 1) => {
    ctx.font = f
    ctx.textAlign = align
    ctx.globalAlpha = alpha
    ctx.fillText(s, px, py)
    ctx.globalAlpha = 1
  }

  let y = 36
  if (title) title.forEach((line, i) => text(line, PAD, y + 18 + i * 24, TITLE_FONT))
  else {
    let left = PAD
    if (icon) {
      ctx.save()
      ctx.beginPath()
      ctx.arc(PAD + 16, y + 16, 16, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(icon, PAD, y, 32, 32)
      ctx.restore()
      left += 42
    }
    const size = fitFont(ctx, x.coin + x.rest, 640, 25, PAPER_W - PAD - left)
    text(x.coin, left, y + 25, font(640, size))
    const w = ctx.measureText(x.coin).width
    text(x.rest, left + w, y + 25, font(450, size), 'left', 0.75)
  }
  y += head
  text(x.side, PAD, y + 23, font(550, 16), 'left', 0.8)
  y += 30 + 9
  dashed(ctx, y)
  y += 9
  for (const [label, value] of x.rows) {
    text(label, PAD, y + 21, font(450, 15.5), 'left', 0.8)
    text(value, PAPER_W - PAD, y + 21, font(550, 16.5), 'right')
    y += ROW
  }
  y += 9
  dashed(ctx, y)
  y += 9
  text(x.totalLabel, PAD, y + 41, font(640, 17))
  const labelW = ctx.measureText(x.totalLabel).width
  text(x.total, PAPER_W - PAD, y + 43, font(640, fitFont(ctx, x.total, 640, 38, INNER - labelW - 16)), 'right')
  y += 62
  dashed(ctx, y)
  text(x.brand, PAPER_W / 2, y + 37, font(550, 15, DISPLAY), 'center')
}

/** Чек для окна: только бумага, фон прозрачный (прорезь, тень и печать — на странице) */
export function paintReceipt(canvas: HTMLCanvasElement, x: ReceiptText, icon: HTMLImageElement | null) {
  const ctx = canvas.getContext('2d')!
  const { height } = measure(ctx, x)
  // точка в точку с экраном: картинка крупнее экрана, сжатая браузером, даёт рваные буквы
  const k = Math.max(1, window.devicePixelRatio || 1)
  canvas.width = Math.round(PAPER_W * k)
  canvas.height = Math.round(height * k)
  canvas.style.aspectRatio = `${PAPER_W} / ${height}`
  ctx.setTransform(k, 0, 0, k, 0, 0)
  drawPaper(ctx, x, icon, themeColors(), false)
}

/** Картинка PNG: тот же чек из прорези на фоне сайта, поля одинаковые */
export async function receiptPng(x: ReceiptText, icon: HTMLImageElement | null): Promise<Blob> {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const { height } = measure(ctx, x)
  const c = themeColors()
  const [w, h] = [PAPER_W + MARGIN * 2, height + MARGIN * 2]
  canvas.width = w * SCALE
  canvas.height = h * SCALE
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0)
  ctx.fillStyle = c.bg
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  ctx.translate(MARGIN, MARGIN)
  drawPaper(ctx, x, icon, c, true)
  ctx.beginPath()
  ctx.roundRect(-SLOT_OUT + 0.5, 0.5, PAPER_W + SLOT_OUT * 2 - 1, SLOT_H - 1, SLOT_H / 2)
  ctx.fillStyle = c.slot
  ctx.fill()
  ctx.strokeStyle = c.border
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.restore()
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'))
}

/** cryptohex-SOLUSDT.png */
export const receiptFileName = (trade: Pick<Trade, 'symbol'>) => `cryptohex-${trade.symbol.replace(/[^\w-]+/g, '').slice(0, 40) || 'trade'}.png`
