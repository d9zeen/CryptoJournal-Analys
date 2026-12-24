/** Цена монеты в час исполнения — чтобы перевести в доллары комиссию, взятую третьей монетой (BNB, MNT, BGB) */
import { fetchCandles, type CandleSource } from '@/lib/candles'
import type { MarketType } from '@/lib/calc/trade'

const HOUR = 3_600_000

/** Открытые свечи: Binance, не ответила — Bybit, OKX. Времён нет — никого не спрашиваем */
export async function hourPrices(symbol: string, market: MarketType, times: number[], fetchFn: typeof fetch = fetch): Promise<(time: number) => number | null> {
  const hours = [...new Set(times.map((t) => Math.floor(t / HOUR) * HOUR))].sort((a, b) => a - b)
  const price = new Map<number, number>()
  const load = async (source: CandleSource, size: number) => {
    let left = hours.filter((h) => !price.has(h))
    while (left.length) {
      const [from] = left
      for (const c of await fetchCandles(source, symbol, market, '1h', from, from + size * HOUR, fetchFn)) price.set(c.t, c.o)
      left = left.filter((h) => h >= from + size * HOUR)
    }
  }
  for (const [source, size] of [['binance', 900], ['bybit', 900], ['okx', 300]] as const) {
    if (hours.every((h) => price.has(h))) break
    await load(source, size).catch(() => undefined)
  }
  return (time) => price.get(Math.floor(time / HOUR) * HOUR) ?? null
}
