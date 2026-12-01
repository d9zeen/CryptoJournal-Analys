/**
 * Данные живого блока «Как выглядит дневник изнутри» на главной (вместо снимков экранов, владелец 01.12.2026: «а то просто фотки»).
 * Те же 60 сделок демо-счёта, что в превью дашборда (landing/demo.ts) и у «Открыть демо» (demo/seed.ts → buildDemoRows),
 * в виде настоящих строк сделок: цены, размер, стоп, сетап, эмоция, ошибки. Всё в браузере, без базы и без сети.
 * PnL и R пересчитаны теми же формулами, что в форме сделки (lib/calc/trade.ts), — цифры в списке, форме и «Разборе» совпадают.
 * Ход цены для «Графика сделки» — выдуманный, но гладкий и одинаковый на любом таймфрейме; проходит ровно через вход и выход сделки.
 */
import { demoAccount } from '../demo'
import { buildDemoRows, CALM, MISTAKE_TAG, NERVOUS, SETUPS, type Lists } from '@/features/demo/seed'
import { netPnl, riskUsd, rMultiple } from '@/lib/calc/trade'
import { candleWindow, INTERVAL_MS, type Candle, type Interval } from '@/lib/candles'
import type { TradeWithTags } from '@/types/db'

/** Списки демо-счёта: id → номер в словаре (landing.inside.demo), имена — как у нового пользователя (по ним buildDemoRows раздаёт сетапы) */
export const DIARY_SETUPS = SETUPS.map((name, i) => ({ id: `setup-${i}`, name }))
export const DIARY_EMOTIONS = [...CALM, ...NERVOUS].map((name, i) => ({ id: `emotion-${i}`, name }))
export const DIARY_MISTAKES = (Object.keys(MISTAKE_TAG) as (keyof typeof MISTAKE_TAG)[]).map((key) => ({ id: `mistake-${key}`, key, name: MISTAKE_TAG[key] }))

/**
 * Логотипы монет примера — файлы, которые prices-worker кладёт в Storage coin-icons под id монеты CoinGecko (проверено по базе 01.12.2026).
 * Ключ — как у CoinChip (coinKey: TON → GRAM). Гость главной таблицу coins не читает, а картинки в bucket публичные.
 */
export const DIARY_COIN_ICONS: ReadonlyMap<string, string> = new Map([
  ['BTC', 'bitcoin.svg'], ['ETH', 'ethereum.svg'], ['SOL', 'solana.svg'], ['GRAM', 'the-open-network.svg'], ['XRP', 'ripple.svg'],
  ['DOGE', 'dogecoin.svg'], ['BNB', 'binancecoin.svg'], ['SUI', 'sui.svg'], ['LINK', 'chainlink.svg'], ['AVAX', 'avalanche-2.svg'], ['USDT', 'tether.svg'],
])

const LISTS: Lists = { setups: DIARY_SETUPS, emotions: DIARY_EMOTIONS, mistakes: DIARY_MISTAKES }
const round2 = (v: number) => Math.round(v * 100) / 100

/** 60 сделок демо-счёта строками таблицы trades (самая новая — первой, как в списке сделок) */
export function diaryTrades(now = Date.now()): TradeWithTags[] {
  const { trades } = demoAccount(now)
  let n = 0
  const { trades: rows, mistakes } = buildDemoRows(trades, LISTS, {}, () => `diary-${n++}`)
  const stamp = new Date(now).toISOString()
  return rows
    .map((r): TradeWithTags => {
      const calc = { marketType: r.market_type, side: r.side, entryPrice: r.entry_price, exitPrice: r.exit_price, sizeUsd: r.size_usd, fee: r.fee, funding: r.funding, stopLoss: r.stop_loss }
      const pnl = round2(netPnl(calc) ?? r.pnl)
      const r1 = rMultiple(pnl, riskUsd(calc))
      return {
        ...r,
        user_id: '',
        title: null,
        pnl,
        pnl_manual: false,
        r_multiple: r1 === null ? null : round2(r1),
        screenshot_path: null,
        source: 'manual',
        import_id: null,
        created_at: stamp,
        updated_at: stamp,
        trade_mistakes: mistakes.filter((m) => m.trade_id === r.id).map((m) => ({ tag_id: m.tag_id })),
        trade_screenshots: [],
      }
    })
    .reverse()
}

/** Простое число из строки (зерно хода цены у каждой сделки своё) */
function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0) / 4294967296
}

type ChartTrade = Pick<TradeWithTags, 'id' | 'entry_at' | 'exit_at' | 'entry_price' | 'exit_price'>

/**
 * Цена в момент ms: три волны (в минутах — одна кривая на любом таймфрейме) + прямая поправка,
 * чтобы в момент входа цена была ровно ценой входа, в момент выхода — ценой выхода.
 */
export function diaryPrice(tr: ChartTrade): (ms: number) => number {
  const e = tr.entry_price
  const x = tr.exit_price ?? e
  const t0 = Date.parse(tr.entry_at) / 60_000
  const t1 = Math.max(t0 + 1, Date.parse(tr.exit_at ?? tr.entry_at) / 60_000)
  const amp = Math.max(Math.abs(x - e) / e, 0.004)
  const ph = hash(tr.id) * Math.PI * 2
  const raw = (m: number) => e * (1 + amp * (0.7 * Math.sin(m / 40 + ph) + 0.35 * Math.sin(m / 9 + ph * 2) + 0.15 * Math.sin(m / 2.3 + ph * 3)))
  const d0 = e - raw(t0)
  const d1 = x - raw(t1)
  return (ms: number) => {
    const m = ms / 60_000
    return raw(m) + d0 + ((d1 - d0) * (m - t0)) / (t1 - t0)
  }
}

/** Свечи для «Графика сделки» в том же окне, что у настоящих (candleWindow): максимум и минимум — по 6 точкам внутри свечи */
export function diaryCandles(tr: ChartTrade, iv: Interval, nowMs = Date.now()): { candles: Candle[]; from: number; to: number } {
  const ms = INTERVAL_MS[iv]
  const entry = Date.parse(tr.entry_at)
  const exit = Date.parse(tr.exit_at ?? tr.entry_at)
  const { from, to } = candleWindow(entry, Math.max(entry, exit), iv, nowMs)
  const p = diaryPrice(tr)
  const candles: Candle[] = []
  for (let t = from; t < to; t += ms) {
    const pts = Array.from({ length: 7 }, (_, k) => p(t + (ms * k) / 6))
    candles.push({ t, o: pts[0], c: pts[6], h: Math.max(...pts), l: Math.min(...pts) })
  }
  return { candles, from, to }
}
