import { describe, expect, it } from 'vitest'
import { parseCsv } from '../import/csv'
import { prepareImport } from '../import/plan'
import { lighterParser } from '../import/lighter'
import { findTwins } from '../import/twins'
import { fetchLighterTrades } from './lighter'
import type { CexCall } from './cex'

const key = '0x' + 'a'.repeat(40) + ':12'
const start = Date.UTC(2026, 0, 3)
const now = start + 120 * 86400_000
// Поля из mainnet /api/v1/aggregatedTrades. Значения синтетические.
function fill(i: number, before: number, qty: number, price: number, pnl = 0) {
  return {
    account_index: 12, market_id: 2, market_kind: 'perps', market_symbol: 'SOL', type: 'trade',
    first_trade_id: String(100 + i), last_trade_id: String(100 + i), is_ask: qty < 0,
    first_timestamp: start + i * 60_000, last_timestamp: start + i * 60_000,
    position_size_before: String(before), size: String(Math.abs(qty)), average_price: String(price),
    pnl: String(pnl), fee: '0.1', integrator_fee: '0',
  }
}
const opening = fill(0, 0, 2, 100)
const closing = fill(2, 2, -2, 110, 20)
const payment = { funding_id: 42, market_id: 2, position_side: 'long', change: '-0.15', timestamp: start / 1000 + 30 }
const history = (trades: unknown[]): CexCall => async (path) => path === 'positionFunding'
  ? { code: 200, position_fundings: [payment] }
  : { code: 200, trades }

describe('Lighter — бессрочные контракты', () => {
  it('пагинация, дубли на стыках, частичное закрытие и ликвидация старше 90 дней', async () => {
    const partial = { ...fill(1, 2, -1, 108, 8), integrator_fee: '0.02' }
    const result = await fetchLighterTrades(async (path, params) => {
      if (path === 'positionFunding') return { code: 200, position_fundings: [payment, payment, { ...payment, market_id: 1 }] }
      expect(params.market_type).toBe('perp')
      return params.cursor === 'next'
        ? { code: 200, trades: [partial, opening] }
        : { code: 200, trades: [{ ...fill(2, 1, -1, 112, 12), type: 'liquidation' }, partial], next_cursor: 'next' }
    }, key, 0, now)
    expect(result.trades).toMatchObject([{
      external_id: 'lt:12:2:100:long', entry_price: 100, exit_price: 110, fee: 0.32, funding: -0.15, pnl: 19.53,
    }])
    expect(result.cursor).toBe(now)
  })

  it('разворот распределяет комиссию и открывает шорт, незакрытая позиция удерживает курсор', async () => {
    const flip = { ...fill(1, 2, -4, 105, 10), fee: '0.4' }
    const part = await fetchLighterTrades(history([opening, flip]), key, 0, now)
    expect(part.trades).toMatchObject([{ side: 'long', pnl: 9.55, fee: 0.3 }])
    expect(part.cursor).toBe(flip.first_timestamp)
    const rest = await fetchLighterTrades(history([flip, fill(2, -2, 2, 100, 10)]), key, flip.first_timestamp, now)
    expect(rest.trades).toMatchObject([{ side: 'short', pnl: 9.7, fee: 0.3, funding: 0 }])
  })

  it('при пересечении ордеров уточняет последовательность в trades и переводит ставки в USDC', async () => {
    const raw = (i: number, before: number, sell: boolean, price: number) => ({
      trade_id_str: String(i + 100), timestamp: start + i * 1000, market_id: 2, market_symbol: 'SOL',
      ask_account_id: sell ? 12 : 13, bid_account_id: sell ? 13 : 12, is_maker_ask: true,
      size: '1', price: String(price), usd_amount: String(price), ask_account_pnl: '10',
      maker_position_size_before: String(before), taker_position_size_before: String(before),
      maker_fee: 40, taker_fee: 280,
    })
    const result = await fetchLighterTrades(async (path, params) => {
      if (path === 'positionFunding') return { code: 200, position_fundings: [] }
      if (path === 'trades') {
        expect(params.from).toBe(start + 3001)
        return { code: 200, trades: [raw(3, 1, true, 110), raw(2, 0, false, 100), raw(1, 1, true, 110), raw(0, 0, false, 100)] }
      }
      return { code: 200, trades: [
        { ...opening, last_timestamp: start + 2000 },
        { ...closing, first_timestamp: start + 1000, last_timestamp: start + 3000 },
      ] }
    }, key, 0, now)
    expect(result.trades.map((t) => t.pnl)).toEqual([9.9676, 9.9676])
  })

  it('сверяет CSV и API в обе стороны даже при отличии фандинга, сохраняет разные субаккаунты', async () => {
    const csv = parseCsv([
      'Market,Side,Date,Trade Value,Size,Price,Closed PnL,Fee,Role,Type',
      'SOL,Close Long,2026-01-03 00:02:00,220,2,110,20,0.1,Maker,Trade',
      'SOL,Open Long,2026-01-03 00:00:00,200,2,100,-,0.1,Taker,Trade',
    ].join('\n'))
    const file = prepareImport(csv, lighterParser).rows[0].trade!
    const [api] = (await fetchLighterTrades(history([opening, closing]), key, 0, now)).trades
    expect(file.pnl).toBe(19.8)
    expect(api.pnl).toBe(19.65)
    expect(findTwins([file], [api]).has(file.external_id)).toBe(true)
    expect(findTwins([api], [file]).has(api.external_id)).toBe(true)
    expect(findTwins([api], [{ ...api, external_id: 'lt:13:2:100:long' }]).size).toBe(0)
  })

  it('большая история загружается частями с сохранением границы', async () => {
    const result = await fetchLighterTrades(async (path, params) => {
      if (params.end_timestamp === now) return { code: 200, trades: [opening], next_cursor: String(params.cursor ?? '') + 'n' }
      return history([opening, closing])(path, params)
    }, key, start, now)
    expect(result.cursor).toBe((start + now) / 2)
    expect(result.trades.length).toBe(1)
  })

  it('не записывает незавершённую историю при зацикливании страниц, ошибке фандинга или чужом счёте', async () => {
    await expect(fetchLighterTrades(async () => ({ code: 200, trades: [opening], next_cursor: 'loop' }), key, 0, now)).rejects.toThrow()
    await expect(fetchLighterTrades(async (p) => p === 'positionFunding' ? { code: 429 } : { code: 200, trades: [opening] }, key, 0, now)).rejects.toMatchObject({ kind: 'RATE_LIMIT' })
    await expect(fetchLighterTrades(history([{ ...opening, account_index: 13 }]), key, 0, now)).rejects.toThrow()
  })

  describe('одна нестыковка не блокирует счёт (21.12.2026)', () => {
    const eth = (i: number, before: number, qty: number, price: number, pnl = 0) => ({ ...fill(i, before, qty, price, pnl), market_id: 1, market_symbol: 'ETH' })
    // ETH: исполнение на 1 монету потерялось — биржа говорит «было 3», а по истории 2
    const gap = [eth(0, 0, 2, 100), eth(1, 3, -3, 110, 30), eth(3, 0, 1, 100), eth(4, 1, -1, 105, 5)]

    it('пропускаем только испорченную позицию, остальные сделки на месте', async () => {
      const r = await fetchLighterTrades(history([opening, closing, ...gap]), key, 0, now)
      expect(r.trades.map((t) => [t.symbol, t.external_id]).sort()).toEqual([['ETHUSDC', 'lt:12:1:103:long'], ['SOLUSDC', 'lt:12:2:100:long']])
      expect(r).toMatchObject({ skipped: ['ETHUSDC'], cursor: now, done: true })
    })
    it('свежая нестыковка — сутки ждём недостающее исполнение, курсор держим на её начале', async () => {
      const r = await fetchLighterTrades(history([opening, closing, ...gap]), key, 0, start + 3_600_000)
      expect(r.cursor).toBe(start)
    })
    it('битая строка пропускается; если не читается ни одна — ошибка', async () => {
      const bad = { ...eth(5, 0, 1, 100), average_price: 'oops' }
      expect(await fetchLighterTrades(history([opening, closing, bad]), key, 0, now)).toMatchObject({ trades: [{ symbol: 'SOLUSDC' }], skipped: ['ETHUSDC'] })
      await expect(fetchLighterTrades(history([bad]), key, 0, now)).rejects.toMatchObject({ kind: 'EXCHANGE' })
    })
    it('сырые исполнения без токена не отдают — берём агрегаты', async () => {
      const call: CexCall = async (path) => path === 'trades' ? { code: 403 } : path === 'positionFunding' ? { code: 200, position_fundings: [] } : { code: 200, trades: [
        { ...opening, last_timestamp: start + 90_000 }, { ...closing, first_timestamp: start + 60_000 },
      ] }
      expect((await fetchLighterTrades(call, key, 0, now)).trades).toMatchObject([{ pnl: 19.8 }])
    })
  })

  it('отказ 403: сломанный ключ — только если токен был, иначе временная ошибка (21.12.2026)', async () => {
    await expect(fetchLighterTrades(async () => ({ code: 403 }), key, 0, now)).rejects.toMatchObject({ kind: 'EXCHANGE_DOWN' })
    await expect(fetchLighterTrades(async () => ({ code: 401, token: true }), key, 0, now)).rejects.toMatchObject({ kind: 'KEY_INVALID' })
  })
})
