/**
 * Опционы Bybit → сделки (владелец 09.12.2026: «купил опцион — его нет в статистике»).
 * Готовой истории закрытых позиций по опционам у Bybit нет (closed-pnl — только linear / inverse), поэтому, как у Binance,
 * собираем позиции из исполнений:
 *  1. исполнения /v5/execution/list?category=option — окнами по 7 дней;
 *  2. экспирации /v5/asset/delivery-record?category=option — опцион, доживший до даты, закрывается по стоимости на экспирации:
 *     колл — max(0, цена монеты − страйк), пут — max(0, страйк − цена монеты); «вне денег» — 0;
 *  3. исполнения → позиции от нуля до нуля по каждому опциону (купил — long, продал первым — short).
 * Цена в сделке — премия за 1 монету (в USDC / USDT), size_usd — премия входа (цена × количество), плечо 1.
 * PnL = ±(премия выхода − премия входа) × количество − комиссии.
 * Ещё открытая позиция держит курсор синхронизации на своём первом исполнении (как Binance / Hyperliquid).
 */
import { round, type Side } from '@/lib/calc/trade'
import type { ImportedTrade } from '@/lib/import/types'
import { OPTION_SYMBOL } from '@/lib/coin'

export type BybitExecution = {
  symbol: string
  side: string // Buy / Sell
  execPrice: string
  execQty: string
  execFee?: string
  execType?: string // Trade, BlockTrade, BustTrade, Delivery, Settle…
  execTime: string
  execId: string
  orderId?: string
  closedSize?: string
}

export type BybitDelivery = {
  deliveryTime: string | number
  symbol: string
  side?: string
  position?: string
  deliveryPrice: string // цена монеты на экспирации
  strike?: string
  fee?: string
  deliveryRpl?: string
}

const num = (s: string | number | undefined | null) => {
  if (s === undefined || s === null || s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** Опцион по тикеру: страйк, колл / пут, время экспирации (Bybit — 08:00 UTC). null — не опцион */
export function parseOption(symbol: string): { coin: string; strike: number; type: 'C' | 'P'; expiry: number | null } | null {
  const m = OPTION_SYMBOL.exec(symbol.trim().toUpperCase())
  if (!m) return null
  const strike = Number(m[3])
  if (!Number.isFinite(strike) || strike <= 0) return null
  const d = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(m[2])
  const mon = d ? MONTHS.indexOf(d[2]) : -1
  const expiry = d && mon >= 0 ? Date.UTC(2000 + Number(d[3]), mon, Number(d[1]), 8) : null
  return { coin: m[1], strike, type: m[4] as 'C' | 'P', expiry }
}

/** Стоимость опциона на экспирации за 1 монету */
export function intrinsic(symbol: string, underlying: number): number | null {
  const o = parseOption(symbol)
  if (!o || !(underlying > 0)) return null
  return Math.max(0, o.type === 'C' ? underlying - o.strike : o.strike - underlying)
}

/**
 * Цена исполнения типа Delivery / Settle: Bybit может отдать в ней цену монеты, а может — премию.
 * Цена близко к страйку (от 30 % страйка) — это цена монеты, считаем стоимость; иначе — уже премия.
 */
function deliveryPremium(symbol: string, price: number): number | null {
  const o = parseOption(symbol)
  if (!o) return null
  return price >= o.strike * 0.3 ? intrinsic(symbol, price) : Math.max(0, price)
}

const EPS = 1e-9
const DELIVERY_TYPES = new Set(['DELIVERY', 'SETTLE'])

type Pos = {
  symbol: string
  side: Side
  firstId: string
  start: number
  end: number
  openQty: number
  openVal: number
  closeQty: number
  closeVal: number
  fee: number
  pos: number // количество со знаком
}

/**
 * Исполнения и экспирации → закрытые позиции и время начала ещё открытых.
 * now — чтобы опцион, истёкший давно, но без записи об экспирации, не держал курсор вечно.
 */
export function bybitOptionsToTrades(
  execs: BybitExecution[],
  deliveries: BybitDelivery[] = [],
  now = Date.now(),
): { trades: ImportedTrade[]; openStarts: number[] } {
  const bySymbol = new Map<string, BybitExecution[]>()
  for (const e of execs) {
    if (!parseOption(e.symbol)) continue
    const k = e.symbol.toUpperCase()
    bySymbol.set(k, [...(bySymbol.get(k) ?? []), e])
  }
  const delivered = new Map<string, BybitDelivery>()
  for (const d of deliveries) if (d?.symbol) delivered.set(d.symbol.toUpperCase(), d)

  const trades: ImportedTrade[] = []
  const openStarts: number[] = []

  const finish = (p: Pos) => {
    if (p.openQty <= EPS || p.closeQty <= EPS) return
    const entry = p.openVal / p.openQty
    const exit = p.closeVal / p.closeQty
    if (!(entry > 0) || exit < 0) return
    const dir = p.side === 'long' ? 1 : -1
    const gross = dir * (exit - entry) * p.closeQty
    trades.push({
      exchange: 'bybit',
      market_type: 'option',
      symbol: p.symbol,
      side: p.side,
      entry_at: new Date(p.start).toISOString(),
      exit_at: new Date(p.end).toISOString(),
      entry_price: round(entry, 10),
      exit_price: round(exit, 10),
      size_usd: round(p.openVal, 8),
      leverage: 1,
      fee: round(p.fee, 8),
      funding: 0,
      pnl: round(gross - p.fee, 8),
      pnl_manual: false,
      external_id: `opt:${p.symbol}:${p.firstId}`,
    })
  }

  for (const [symbol, list] of bySymbol) {
    list.sort((a, b) => (num(a.execTime) ?? 0) - (num(b.execTime) ?? 0) || a.execId.localeCompare(b.execId))
    let cur = null as Pos | null
    let started = false
    type Close = { price: number; time: number; fee: number }
    let lastDeliveryExec = null as Close | null

    for (const e of list) {
      const qty = num(e.execQty) ?? 0
      const price = num(e.execPrice)
      const time = num(e.execTime) ?? 0
      if (qty <= 0 || price === null || price < 0 || !time) continue
      const fee = Math.abs(num(e.execFee) ?? 0)
      if (DELIVERY_TYPES.has((e.execType ?? '').toUpperCase())) {
        // экспирация пришла исполнением — закроем позицию ниже, если нет записи об экспирации
        const prem = deliveryPremium(symbol, price)
        const prevFee: number = lastDeliveryExec ? lastDeliveryExec.fee : 0
        if (prem !== null) lastDeliveryExec = { price: prem, time, fee: prevFee + fee }
        continue
      }
      const sign = e.side === 'Buy' ? 1 : e.side === 'Sell' ? -1 : 0
      if (!sign) continue
      if (!cur) {
        // «с нуля» закрывающее исполнение — хвост позиции, открытой до начала периода
        if (!started && (num(e.closedSize) ?? 0) > 0) continue
        started = true
        cur = { symbol, side: sign > 0 ? 'long' : 'short', firstId: e.execId, start: time, end: time, openQty: 0, openVal: 0, closeQty: 0, closeVal: 0, fee: 0, pos: 0 }
      }
      cur.end = time
      const dirSign: number = cur.side === 'long' ? 1 : -1
      if (sign === dirSign) {
        cur.openQty += qty
        cur.openVal += qty * price
        cur.fee += fee
        cur.pos += sign * qty
        continue
      }
      // уменьшение позиции; остаток сверх позиции — переворот
      const closing = Math.min(qty, Math.abs(cur.pos))
      const share = closing / qty
      cur.closeQty += closing
      cur.closeVal += closing * price
      cur.fee += fee * share
      cur.pos += sign * closing
      if (Math.abs(cur.pos) <= EPS * Math.max(1, cur.openQty)) {
        finish(cur)
        const rest = qty - closing
        cur = null
        if (rest > EPS * qty) {
          cur = { symbol, side: sign > 0 ? 'long' : 'short', firstId: e.execId, start: time, end: time, openQty: rest, openVal: rest * price, closeQty: 0, closeVal: 0, fee: fee * (1 - share), pos: sign * rest }
        }
      }
    }

    if (!cur) continue
    // дожила до экспирации: запись об экспирации, иначе исполнение Delivery
    const d = delivered.get(symbol)
    const dPrice = d ? intrinsic(symbol, num(d.deliveryPrice) ?? 0) : null
    const dTime = d ? num(d.deliveryTime) : null
    const close = d && dPrice !== null && dTime ? { price: dPrice, time: Math.max(dTime, cur.end), fee: Math.abs(num(d.fee) ?? 0) } : lastDeliveryExec
    if (close) {
      const q = Math.abs(cur.pos)
      cur.closeQty += q
      cur.closeVal += q * close.price
      cur.fee += close.fee
      cur.end = Math.max(close.time, cur.end)
      cur.pos = 0
      finish(cur)
      continue
    }
    // ещё открыта — держит курсор; истекла больше 3 дней назад, а экспирации не видно — не держит (иначе застрянет навсегда)
    const exp = parseOption(symbol)?.expiry
    if (!exp || exp + 3 * 86_400_000 > now) openStarts.push(cur.start)
  }
  return { trades, openStarts }
}
