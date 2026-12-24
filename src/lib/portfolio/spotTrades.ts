/**
 * Спот по API → сделки дневника (24.12.2026; владелец: «в разделе сделки нету спота»).
 * Источник — та же история покупок / продаж, что у «Портфеля» (spot_fills): отсюда же средняя цена входа и «Зафиксировано».
 *
 *  - Сделка = продажа купленного: вход — средняя цена покупок с тех пор, как монеты не было, выход — средняя цена продажи.
 *    Один ордер исполняется кусками, поэтому продажи подряд с перерывом до 10 минут — одна сделка. Продали часть — сделка на эту часть
 *    (так же Bybit отдаёт частичные закрытия фьючерсов); остаток ждёт своей продажи.
 *  - Купленное и не проданное сделкой не становится — это «Портфель».
 *  - Продали то, чего по истории не покупали (пришло переводом, стейкинг), — цены входа нет, не пишем; пришла переводом часть — считаем купленную.
 *  - Ушедшее без продажи (вывод, обмен на другую монету) среднюю не портит — leavingCoins, как в «Портфеле».
 *  - Покупки берём со всех подключений (купил на Bybit, продал на OKX), сделку пишем той бирже, где продали.
 *  - Хвост, который не продать (комиссия монетой, округление), закрывает позицию — isDust, как при импорте файла: тогда сделка из файла
 *    и сделка по API сходятся, и двойник не пишется (lib/import/twins.ts).
 */
import { STABLES, USD_QUOTES, coinOf, feeIn, leavingCoins, type SpotFillLike } from '@/lib/calc/portfolio'
import { grossPnl, round } from '@/lib/calc/trade'
import { isDust } from '@/lib/import/fills'
import type { ImportedTrade } from '@/lib/import/types'

/** Какие биржи умеют отдавать историю спота (у остальных — цена входа руками, сделок спота нет) */
export const SPOT_HISTORY: ReadonlySet<string> = new Set(['bybit', 'binance', 'okx', 'bitget', 'bingx', 'hyperliquid'])

export type StoredSpotFill = SpotFillLike & { connection_id: string; external_id: string }

/** Продажи с перерывом не больше этого — одна сделка; столько же ждём после последней: ордер мог ещё не исполниться до конца */
export const SALE_GAP_MS = 10 * 60_000
/** Дешевле — «мелочь» (как в «Портфеле»): обмен пыли сделкой не считаем */
const MIN_SALE_USD = 1
const EPS = 1e-12

type Position = {
  /** монет на руках (без комиссии монетой) */
  qty: number
  /** куплено (с комиссией), отдано $, комиссии покупок $ — на те монеты, что на руках */
  gross: number
  paid: number
  fee: number
  /** всего куплено с тех пор, как монеты не было */
  bought: number
  openedAt: string
}
type Sale = { first: StoredSpotFill; last: StoredSpotFill; entryAt: string; entryQty: number; paid: number; fee: number; qty: number; got: number }

/** Забрать долю позиции (0…1) */
function take(p: Position, share: number) {
  const part = { gross: p.gross * share, paid: p.paid * share, fee: p.fee * share }
  p.qty *= 1 - share
  p.gross -= part.gross
  p.paid -= part.paid
  p.fee -= part.fee
  return part
}

export type SpotTradesOptions = {
  /** подключение, чьи продажи пишем, и его биржа */
  connection: string
  exchange: string
  now: number
  /** сколько монет сейчас на самом деле (heldAmounts); нет — считаем, что без продажи ничего не уходило */
  held?: Record<string, number>
  /** цена BNB в момент исполнения — комиссия Binance, списанная в BNB */
  bnbPrice?: (time: number) => number | null
}

export function spotTrades(fills: StoredSpotFill[], o: SpotTradesOptions): ImportedTrade[] {
  const byCoin = new Map<string, StoredSpotFill[]>()
  for (const f of fills) {
    const coin = coinOf(f.asset)
    if (!USD_QUOTES.has(f.quote) || STABLES.has(coin) || USD_QUOTES.has(coin) || !(f.qty > 0) || !(f.price > 0)) continue
    const list = byCoin.get(coin)
    if (list) list.push(f)
    else byCoin.set(coin, [f])
  }
  const out: ImportedTrade[] = []
  for (const [coin, list] of byCoin) if (list.some((f) => f.side === 'sell' && f.connection_id === o.connection)) out.push(...coinTrades(coin, list, o))
  return out.sort((a, b) => a.exit_at.localeCompare(b.exit_at))
}

function coinTrades(coin: string, list: StoredSpotFill[], o: SpotTradesOptions): ImportedTrade[] {
  const time = (f: SpotFillLike) => Date.parse(f.at)
  // в один момент: сначала покупка; дальше — по номеру, чтобы номер сделки не зависел от порядка строк в базе
  const fills = [...list].sort((a, b) => time(a) - time(b) || a.side.localeCompare(b.side) || (a.external_id < b.external_id ? -1 : 1))
  const feeUsd = (f: StoredSpotFill): number => {
    if (!f.fee || !f.fee_asset) return 0
    if (USD_QUOTES.has(f.fee_asset)) return f.fee
    if (coinOf(f.fee_asset) === coin) return f.fee * f.price
    return f.fee_asset === 'BNB' ? f.fee * (o.bnbPrice?.(time(f)) ?? 0) : 0
  }
  const leaves = leavingCoins(fills, coin, o.held ? (o.held[coin] ?? 0) : null)
  const out: ImportedTrade[] = []
  let pos: Position | null = null
  let sale: Sale | null = null
  let left = 0

  const finish = () => {
    if (!sale) return
    const s = sale
    sale = null
    const exit = s.got / s.qty
    if (pos && isDust(pos.qty, pos.bought, exit)) {
      const rest = take(pos, 1)
      s.entryQty += rest.gross
      s.paid += rest.paid
      s.fee += rest.fee
      pos = null
    }
    if (s.last.connection_id !== o.connection || s.got < MIN_SALE_USD || o.now - time(s.last) < SALE_GAP_MS) return
    const entry = s.paid / s.entryQty
    const gross = grossPnl({ marketType: 'spot', side: 'long', entryPrice: entry, exitPrice: exit, sizeUsd: s.paid })!
    out.push({
      exchange: o.exchange,
      market_type: 'spot',
      symbol: `${s.first.asset}${s.first.quote}`,
      side: 'long',
      entry_at: s.entryAt,
      exit_at: s.last.at,
      entry_price: round(entry, 12),
      exit_price: round(exit, 12),
      size_usd: round(s.paid, 8),
      leverage: 1,
      fee: round(s.fee, 8),
      funding: 0,
      pnl: round(gross - s.fee, 8),
      pnl_manual: false,
      external_id: `s:${s.first.external_id}`.slice(0, 200),
    })
  }

  fills.forEach((f, i) => {
    if (sale && (f.side === 'buy' || f.connection_id !== sale.last.connection_id || time(f) - time(sale.last) > SALE_GAP_MS)) finish()
    if (f.side === 'buy') {
      pos ??= { qty: 0, gross: 0, paid: 0, fee: 0, bought: 0, openedAt: f.at }
      pos.qty += Math.max(0, f.qty - feeIn(f, coin))
      pos.gross += f.qty
      pos.bought += f.qty
      pos.paid += f.qty * f.price
      pos.fee += feeUsd(f)
    } else if (pos && pos.qty > EPS) {
      const spent = f.qty + feeIn(f, coin)
      const sold = Math.min(spent, pos.qty)
      const part = sold / spent
      const cost = take(pos, sold / pos.qty)
      sale ??= { first: f, last: f, entryAt: pos.openedAt, entryQty: 0, paid: 0, fee: 0, qty: 0, got: 0 }
      sale.last = f
      sale.entryQty += cost.gross
      sale.paid += cost.paid
      sale.fee += cost.fee + feeUsd(f) * part
      sale.qty += f.qty * part
      sale.got += f.qty * part * f.price
    }
    const gone = leaves[i] - left
    if (gone > 0) {
      left += gone
      if (pos && pos.qty > EPS) take(pos, Math.min(1, gone / pos.qty))
    }
    // монет не осталось: следующая покупка — новая позиция со своим временем входа
    if (pos && pos.qty <= EPS) pos = null
  })
  finish()
  return out
}
