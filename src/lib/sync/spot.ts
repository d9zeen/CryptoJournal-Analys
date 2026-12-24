/**
 * Спот в дневнике (24.12.2026, владелец: «спот — везде»): покупки и продажи с биржи (spot_fills, их копит «Портфель») → обычные сделки.
 *
 * Сделка — от первой покупки монеты до момента, когда она продана целиком; докупки усредняют вход, продажи частями — одна сделка.
 * Границы сделок — как у файла «История спота» (lib/import/fills.ts), а сумма PnL — ровно «Зафиксировано» в «Портфеле» (costBasis):
 * комиссия, взятая монетой, стоит столько, за сколько эту монету продали бы (spot.test.ts).
 *  - продали монету, покупки которой не видели (пополнение, стейкинг, раньше истории биржи), — не сделка: цены входа нет;
 *  - продали больше, чем купили, — считаем только купленное;
 *  - остались непродаваемые крохи (isDust) — сделка закрыта, в ней — только проданное;
 *  - часть монет ушла без продажи (вывод на кошелёк, обмен на другую монету) — held, как в «Портфеле» (goneAfter): в сделке только проданное;
 *  - котировки не в долларах (ETH/BTC) пропускаем: цены в долларах нет. Сами стейблкоины — не сделки.
 * Номер сделки — первая покупка: продали остаток позже — это продолжение той же сделки (spotChanges), а не новая.
 */
import { coinOf, coinsMoved, goneAfter, type SpotFillLike } from '@/lib/calc/portfolio'
import { grossPnl, rMultiple, riskUsd, round } from '@/lib/calc/trade'
import { isDust } from '@/lib/import/fills'
import type { ImportedTrade } from '@/lib/import/types'
import { USD_QUOTES } from '@/lib/portfolio/fills'
import { hourPrices } from './hourPrices'
import type { PmChange, PmStored } from './polymarket'

/** Строка spot_fills */
export type StoredFill = SpotFillLike & { external_id: string }
/** История подключения; held — сколько монет на нём сейчас (null — балансы старше последней сделки, судить нельзя) */
export type SpotHistory = { fills: StoredFill[]; held: Record<string, number> | null }

/** sells — время всех продаж: по ним узнаём, что записанная сделка продолжилась */
export type SpotDeal = { coin: string; trade: ImportedTrade; sells: string[] }

/** Номер сделки — её первая покупка */
const dealId = (first: StoredFill) => `s:${first.external_id}`.slice(0, 200)
const EPS = 1e-9
/** Котировки, которые понимают плашка монеты и график; остальные доллары (DAI, TUSD, USD1) — просто USD */
const PAIR_QUOTES = new Set(['USDT', 'USDC', 'FDUSD', 'BUSD', 'USDE'])

/** Цена монеты, которой взяли комиссию (BNB, MNT, BGB), в долларах на момент исполнения; null — неизвестна */
export type FeePrice = (coin: string, time: number) => number | null

const thirdCoin = (f: StoredFill) => f.fee > 0 && f.fee_asset !== null && !USD_QUOTES.has(f.fee_asset) && coinOf(f.fee_asset) !== coinOf(f.asset)

/** Комиссия в самой монете: уменьшает купленное, в доллары переводим по цене продажи */
const coinFee = (f: StoredFill) => (f.fee_asset !== null && coinOf(f.fee_asset) === coinOf(f.asset) ? f.fee : 0)

/** Остальная комиссия в долларах: третьей монетой — по её цене в тот час; BNB без цены — обычная ставка со скидкой 0,075 % */
function feeUsd(f: StoredFill, priceOf: FeePrice): number {
  if (!f.fee || coinFee(f)) return 0
  if (!thirdCoin(f)) return f.fee
  const p = priceOf(f.fee_asset!, Date.parse(f.at))
  return p !== null ? f.fee * p : f.fee_asset === 'BNB' ? f.qty * f.price * 0.00075 : 0
}

/** Почасовые цены монет, которыми взяты комиссии в этих сделках (таких нет — никого не спрашиваем) */
export async function feePrices(fills: StoredFill[], fetchFn?: typeof fetch): Promise<FeePrice> {
  const times = new Map<string, number[]>()
  for (const f of fills) if (thirdCoin(f)) times.set(f.fee_asset!, [...(times.get(f.fee_asset!) ?? []), Date.parse(f.at)])
  const by = new Map<string, (time: number) => number | null>()
  for (const [coin, list] of times) by.set(coin, await hourPrices(`${coin}USDT`, 'spot', list, fetchFn))
  return (coin, time) => by.get(coin)?.(time) ?? null
}

/** С каких покупок могла начаться сделка: номер, монета, время */
export const spotStarts = ({ fills }: SpotHistory) => fills.flatMap((f) => (f.side === 'buy' ? [{ id: dealId(f), coin: coinOf(f.asset), at: Date.parse(f.at) }] : []))

/** Покупки и продажи этих сделок */
export function fillsOf({ fills }: SpotHistory, deals: SpotDeal[]): StoredFill[] {
  const spans = new Map<string, [number, number][]>()
  for (const d of deals) spans.set(d.coin, [...(spans.get(d.coin) ?? []), [Date.parse(d.trade.entry_at), Date.parse(d.trade.exit_at)]])
  return fills.filter((f) => spans.get(coinOf(f.asset))?.some(([from, to]) => Date.parse(f.at) >= from && Date.parse(f.at) <= to))
}

/** Часть позиции: купленное количество, сколько из него удержано комиссией, стоимость и комиссия в долларах */
type Lot = { gross: number; kept: number; cost: number; fee: number }
type Position = { first: StoredFill; open: Lot; closed: Lot; exitQty: number; exitCost: number; sells: string[] }

const lot = (): Lot => ({ gross: 0, kept: 0, cost: 0, fee: 0 })
/** Сколько монет в этой части можно продать */
const net = (l: Lot) => l.gross - l.kept
/** Перенести долю k из одной части в другую (to нет — монеты ушли без продажи) */
function move(from: Lot, k: number, to: Lot = lot()) {
  for (const key of ['gross', 'kept', 'cost', 'fee'] as const) {
    to[key] += from[key] * k
    from[key] *= 1 - k
  }
}

export function spotDeals({ fills, held }: SpotHistory, exchange: string, priceOf: FeePrice = () => null): SpotDeal[] {
  const byCoin = new Map<string, StoredFill[]>()
  for (const f of fills) {
    if (!USD_QUOTES.has(f.quote) || !(f.qty > 0) || !(f.price > 0)) continue
    const coin = coinOf(f.asset)
    if (USD_QUOTES.has(coin)) continue
    const list = byCoin.get(coin)
    if (list) list.push(f)
    else byCoin.set(coin, [f])
  }
  const out: SpotDeal[] = []
  for (const [coin, list] of byCoin) {
    // порядок всегда один и тот же: время, в одну миллисекунду — сначала покупка, потом номер
    list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.side.localeCompare(b.side) || a.external_id.localeCompare(b.external_id))
    out.push(...coinDeals(coin, list, held ? (held[coin] ?? 0) : null, exchange, priceOf))
  }
  return out.sort((a, b) => a.trade.exit_at.localeCompare(b.trade.exit_at))
}

function coinDeals(coin: string, fills: StoredFill[], held: number | null, exchange: string, priceOf: FeePrice): SpotDeal[] {
  const out: SpotDeal[] = []
  const gone = goneAfter(fills, coin, held)
  let p: Position | null = null

  const emit = (x: Position) => {
    const { gross, kept, cost } = x.closed
    const entry = cost / gross
    const exit = x.exitCost / x.exitQty
    const fee = x.closed.fee + kept * exit
    const pnl = grossPnl({ marketType: 'spot', side: 'long', entryPrice: entry, exitPrice: exit, sizeUsd: cost })! - fee
    out.push({
      coin,
      sells: x.sells,
      trade: {
        exchange,
        market_type: 'spot',
        symbol: `${x.first.asset}${PAIR_QUOTES.has(x.first.quote) ? x.first.quote : 'USD'}`,
        side: 'long',
        entry_at: new Date(x.first.at).toISOString(),
        exit_at: x.sells[x.sells.length - 1],
        entry_price: round(entry, 12),
        exit_price: round(exit, 12),
        size_usd: round(cost, 8),
        leverage: 1,
        fee: round(fee, 8),
        funding: 0,
        pnl: round(pnl, 8),
        pnl_manual: false,
        external_id: dealId(x.first),
      },
    })
  }

  fills.forEach((f, i) => {
    const fee = feeUsd(f, priceOf)
    if (f.side === 'buy') {
      // остались крохи, а дальше — новая покупка: прошлая сделка уже закрыта
      if (p && p.exitQty > 0 && isDust(net(p.open), p.closed.gross + p.open.gross, f.price)) {
        emit(p)
        p = null
      }
      p ??= { first: f, open: lot(), closed: lot(), exitQty: 0, exitCost: 0, sells: [] }
      p.open.gross += f.qty
      p.open.kept += Math.min(f.qty, coinFee(f))
      p.open.cost += f.qty * f.price
      p.open.fee += fee
    } else if (p) {
      const out = coinsMoved(f, coin)
      const sold = Math.min(out, net(p.open))
      move(p.open, sold / net(p.open), p.closed)
      p.closed.fee += fee * (sold / out) + ((coinFee(f) * sold) / out) * f.price
      p.exitQty += sold
      p.exitCost += sold * f.price
      p.sells.push(new Date(f.at).toISOString())
    }
    if (p && gone[i] > 0 && net(p.open) > 0) move(p.open, Math.min(1, gone[i] / net(p.open)))
    if (p && net(p.open) <= EPS * (p.closed.gross + p.open.gross || 1)) {
      if (p.exitQty > 0) emit(p)
      p = null
    }
  })
  const last = p as Position | null
  if (last && last.exitQty > 0 && isDust(net(last.open), last.closed.gross + last.open.gross, last.exitCost / last.exitQty)) emit(last)
  return out
}

/**
 * Записанная сделка продолжилась: после неё продали остаток этой же покупки (раньше он лежал на кошельке или был крохами).
 * Обновляем, только если записано ровно то, что записали мы: выход — одна из продаж этой сделки. PnL поправлен руками — не трогаем.
 */
export function spotChanges(deals: SpotDeal[], stored: PmStored[]): PmChange[] {
  const byId = new Map(stored.map((s) => [s.external_id, s]))
  return deals.flatMap(({ trade: t, sells }) => {
    const s = byId.get(t.external_id)
    if (!s?.exit_at || s.pnl_manual) return []
    const was = Date.parse(s.exit_at)
    if (Date.parse(t.exit_at) <= was + 1000 || !sells.some((x) => Date.parse(x) === was)) return []
    const r = rMultiple(t.pnl, riskUsd({ entryPrice: t.entry_price, sizeUsd: t.size_usd, stopLoss: s.stop_loss === null ? null : Number(s.stop_loss) }))
    return [
      {
        external_id: t.external_id,
        was: s.exit_at,
        set: { exit_at: t.exit_at, entry_price: t.entry_price, exit_price: t.exit_price, size_usd: t.size_usd, fee: t.fee, pnl: t.pnl, r_multiple: r === null ? null : round(r, 4) },
      },
    ]
  })
}
