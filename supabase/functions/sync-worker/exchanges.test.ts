import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImportedTrade } from '../../../src/lib/import/types'
import type { SyncDeps } from '../../../src/lib/sync/run'
import { callExchange, isCex, READ_PATHS } from '../exchange-proxy/sign'
import * as engine from './engine.js'

// Запускаем именно развёртываемую сборку. Подменяем HTTP и запись в базу, а не парсеры или подпись.
const { runSync, fetchBalances }: typeof import('../../../src/lib/sync/server') = engine
const DAY = 86_400_000
const now = Date.UTC(2026, 10, 20, 12)
const open = now - 3_600_000
const close = now - 60_000
const iso = (ms: number) => new Date(ms).toISOString()
const wallet = '0x' + '1'.repeat(40)
const credentials = { apiKey: 'fixture-only', secret: 'fixture-secret', passphrase: 'fixture-passphrase' }

function session(exchange: string, fetchFn: typeof fetch, cursor: number | null = now - DAY) {
  const saved: ImportedTrade[] = []
  const updates: [string | null, string | null][] = []
  const api_key = isCex(exchange) ? credentials.apiKey : exchange === 'solana' ? 'A'.repeat(44) : wallet
  const conn = { id: 'test', label: null, exchange, api_key, cursor_at: cursor === null ? null : iso(cursor) }
  const deps: SyncDeps = {
    now: () => now,
    fetchFn,
    cexCall: async (path, params) => {
      if (!isCex(exchange) || !READ_PATHS[exchange].has(path)) throw new Error(`Unexpected path: ${path}`)
      const reply = await callExchange(exchange, credentials, path, params, fetchFn)
      if (reply.status >= 500 || reply.json === null) throw new Error(`EXCHANGE_HTTP_${reply.status} network`)
      return reply.json
    },
    existingIds: async (ex, ids) => new Set(saved.filter((t) => t.exchange === ex && ids.includes(t.external_id)).map((t) => t.external_id)),
    remaining: async () => null,
    insert: async ({ trades }) => {
      saved.push(...trades)
      return { inserted: trades.length, error: null }
    },
    touch: async (at, err) => { updates.push([at, err]) },
  }
  // Повторяем то же окно, как при повторной доставке задания.
  return { run: () => runSync(conn, deps), saved, updates, conn, deps }
}

const inWindow = (query: URLSearchParams, time: number) =>
  Number(query.get('startTime')) <= time && time <= Number(query.get('endTime'))

// Сокращённые ответы из спецификаций API. Числа и идентификаторы синтетические.
// https://bybit-exchange.github.io/docs/v5/position/close-pnl
function bybit(query: URLSearchParams, time: number) {
  const category = query.get('category')
  const item = {
    symbol: 'SOLUSDT', orderId: 'sample-1', side: 'Sell', closedSize: '2', leverage: '5',
    cumEntryValue: '200', avgEntryPrice: '100', cumExitValue: '220', avgExitPrice: '110',
    closedPnl: '19.65', openFee: '0.1', closeFee: '0.1', createdTime: String(time - 500), updatedTime: String(time),
  }
  const list = category === 'linear' && inWindow(query, time) ? [item] : []
  return { retCode: 0, retMsg: 'OK', result: { category, list, nextPageCursor: '' } }
}

// https://developers.binance.com/docs/derivatives/usds-margined-futures/trade/rest-api/Account-Trade-List
function fill(id: number, time: number, side: string, price: string, qty: string, realizedPnl: string, commission: string) {
  return { id, time, symbol: 'SOLUSDT', side, price, qty, realizedPnl, commission, commissionAsset: 'USDT', positionSide: 'BOTH', orderId: id + 10 }
}

function reply(url: URL, bybitTime: number) {
  const q = url.searchParams
  switch (url.pathname) {
    case '/v5/user/query-api': return { retCode: 0, retMsg: 'OK', result: { readOnly: 1 } }
    case '/v5/position/closed-pnl': return bybit(q, bybitTime)
    case '/v5/execution/list':
    case '/v5/position/list':
    case '/v5/asset/delivery-record': return { retCode: 0, result: { list: [], nextPageCursor: '' } }

    case '/sapi/v1/account/apiRestrictions': return { enableReading: true, enableWithdrawals: false, enableFutures: false }
    case '/api/v3/account': return { uid: 12345 }
    case '/fapi/v1/income': return [
      { symbol: 'SOLUSDT', incomeType: 'REALIZED_PNL', income: '12', time: close, tranId: 1 },
      { symbol: 'SOLUSDT', incomeType: 'FUNDING_FEE', income: '-0.15', time: open + 1000, tranId: 2 },
    ].filter((r) => inWindow(q, r.time))
    case '/fapi/v1/userTrades': return [
      fill(1, open, 'BUY', '100', '2', '0', '0.1'),
      fill(2, close - 1000, 'SELL', '108', '1', '8', '0.05'),
      fill(3, close, 'SELL', '112', '1', '12', '0.05'),
    ].filter((r) => q.get('symbol') === r.symbol && inWindow(q, r.time))
    case '/fapi/v3/positionRisk':
    case '/eapi/v1/userTrades':
    case '/eapi/v1/position':
    case '/eapi/v1/exerciseRecord': return []

    // https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-positions-history
    case '/api/v5/account/config': return { code: '0', data: [{ perm: 'read_only' }] }
    case '/api/v5/public/instruments': return {
      code: '0', data: q.get('instType') === 'SWAP' ? [{ instId: 'SOL-USDT-SWAP', ctVal: '1', ctType: 'linear' }] : [],
    }
    case '/api/v5/account/positions-history': {
      const position = {
        instId: 'SOL-USDT-SWAP', posId: '11', direction: 'long', type: '2', openAvgPx: '100', closeAvgPx: '110',
        closeTotalPos: '2', realizedPnl: '19.65', fee: '-0.2', fundingFee: '-0.15', cTime: String(open), uTime: String(close),
      }
      return { code: '0', data: q.get('instType') === 'SWAP' ? [
        position, { ...position, posId: '12', type: '1' }, // частичное закрытие
        { ...position, posId: '13', cTime: String(open - 91 * DAY), uTime: String(close - 91 * DAY) },
      ] : [] }
    }

    // https://github.com/BingX-API/api-ai-skills/blob/main/skills/swap-trade/api-reference.md
    case '/openApi/v1/account/apiPermissions': return { code: 0, data: { permissions: [2] } }
    case '/openApi/swap/v2/user/income': return {
      code: 0, data: q.get('currency') === 'USDT' && inWindow(q, close)
        ? [{ symbol: 'SOL-USDT', incomeType: 'REALIZED_PNL', income: '20', time: close }] : [],
    }
    case '/openApi/swap/v1/trade/positionHistory': return {
      code: 0, data: { positionHistory: q.get('symbol') === 'SOL-USDT' && close >= Number(q.get('startTs')) && close <= Number(q.get('endTs')) ? [{
        symbol: 'SOL-USDT', positionId: '41', positionSide: 'LONG', openTime: open, updateTime: close, closeAllPositions: true,
        avgPrice: '100', avgClosePrice: '110', closePositionAmt: '2', realisedProfit: '20', netProfit: '19.65',
        positionCommission: '-0.2', totalFunding: '-0.15',
      }] : [] },
    }

    // https://www.bitget.com/api-doc/uta/trade/Get-Position-History
    case '/api/v3/account/info': return { code: '00000', data: { permType: 'read-only' } }
    case '/api/v3/account/settings': return { code: '00000', data: { accountMode: 'unified' } }
    case '/api/v3/position/history-position': return {
      code: '00000', data: { cursor: '', list: q.get('category') === 'USDT-FUTURES' && inWindow(q, close) ? [{
        positionId: '51', category: 'USDT-FUTURES', symbol: 'SOLUSDT', posSide: 'long', openPriceAvg: '100', closePriceAvg: '110',
        closeTotalPos: '2', cumRealisedPnl: '20', netProfit: '19.65', totalFunding: '-0.15', openFeeTotal: '-0.1',
        closeFeeTotal: '-0.1', createdTime: String(open), updatedTime: String(close),
      }] : [] },
    }
    default: throw new Error(`Unexpected endpoint: ${url.pathname}`)
  }
}

describe('sync-worker и exchange-proxy', () => {
  afterEach(() => vi.unstubAllGlobals())
  for (const exchange of ['bybit', 'binance', 'okx', 'bingx', 'bitget']) {
    it(`${exchange}: подписанные запросы, одна закрытая позиция, повтор задания`, async () => {
      // BingX: паузы между запросами (paced, тест — в cex.test.ts) не ждём
      vi.stubGlobal('setTimeout', (fn: () => void) => queueMicrotask(fn))
      const urls: URL[] = []
      const time = exchange === 'bybit' ? close - 91 * DAY : close
      // Старый курсор: Bybit отдаёт сделку за 91-й день, остальные ограничены 90 днями.
      const s = session(exchange, async (input, init) => {
        const url = new URL(String(input))
        urls.push(url)
        expect(init?.method).toBe('GET')
        return Response.json(reply(url, time))
      }, now - 95 * DAY)
      expect(await s.run()).toEqual({ found: 1, inserted: 1, overLimit: 0 })
      expect(s.saved[0]).toMatchObject({
        exchange, symbol: 'SOLUSDT', side: 'long', entry_price: 100, exit_price: 110, size_usd: 200,
        fee: 0.2, funding: -0.15, pnl: 19.65, exit_at: iso(time),
      })
      expect(s.saved[0].external_id).toBeTruthy()
      expect(s.updates[0][0]).toBeTruthy()
      expect(s.updates[0][1]).toBeNull()
      if (['binance', 'bingx', 'bitget'].includes(exchange)) {
        const starts = urls.filter((u) => u.searchParams.has('startTime')).map((u) => Number(u.searchParams.get('startTime')))
        expect(Math.min(...starts)).toBe(now - 90 * DAY)
      }
      expect(await s.run()).toEqual({ found: 1, inserted: 0, overLimit: 0 })
      expect(s.saved).toHaveLength(1)
    })
  }

  it('сбой биржи не записывает сделки и не сдвигает курсор', async () => {
    const s = session('bybit', async (input) => {
      const url = new URL(String(input))
      if (url.pathname === '/v5/user/query-api') return Response.json(reply(url, close))
      return Response.json({ error: 'temporarily unavailable' }, { status: 503 })
    })
    await expect(s.run()).rejects.toMatchObject({ code: 'EXCHANGE_DOWN' })
    expect(s.updates).toHaveLength(1)
    expect(s.updates[0][0]).toBeNull()
    expect(s.updates[0][1]).toContain('EXCHANGE_DOWN')
    expect(s.saved).toEqual([])
  })

  it.each(['mexc', 'trading212', 'other'])('%s: только файл, сетевых запросов нет', async (id) => {
    let calls = 0
    const s = session(id, async () => { calls++; throw new Error('Unexpected HTTP') })
    await expect(s.run()).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    expect(calls).toBe(0)
    expect(s.updates).toEqual([[null, 'UNSUPPORTED']])
    expect(s.saved).toEqual([])
  })
})

describe('sync-worker: кошельки', () => {
  // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
  it('Hyperliquid: после частичного закрытия курсор остаётся на открытии до следующей синхронизации', async () => {
    const fills = [
      { coin: 'SOL', time: open, side: 'B', dir: 'Open Long', px: '100', sz: '2', startPosition: '0', fee: '0.1', feeToken: 'USDC', oid: 10, tid: 1 },
      { coin: 'SOL', time: close - 1000, side: 'A', dir: 'Close Long', px: '108', sz: '1', startPosition: '2', fee: '0.05', feeToken: 'USDC', oid: 11, tid: 2 },
      { coin: 'SOL', time: close, side: 'A', dir: 'Close Long', px: '112', sz: '1', startPosition: '1', fee: '0.05', feeToken: 'USDC', oid: 12, tid: 3 },
    ]
    const starts: number[] = []
    const s = session('hyperliquid', async (input, init) => {
      expect(String(input)).toBe('https://api.hyperliquid.xyz/info')
      expect(init?.method).toBe('POST')
      const body = JSON.parse(String(init?.body))
      expect(body.user).toBe(wallet)
      if (body.type === 'userFunding') return Response.json([{ time: open + 5, delta: { type: 'funding', coin: 'SOL', usdc: '-0.15' } }].filter((x) => x.time >= body.startTime))
      expect(body).toMatchObject({ type: 'userFillsByTime', aggregateByTime: true })
      // следующие страницы той же загрузки — с последнего исполнения: в них только оно
      if (body.startTime > open) return Response.json(fills.filter((f) => f.time >= body.startTime && f.time <= (starts.length === 1 ? close - 1000 : close)))
      starts.push(body.startTime)
      return Response.json(starts.length === 1 ? fills.slice(0, 2) : fills)
    }, null)
    expect(await s.run()).toMatchObject({ found: 0, inserted: 0 })
    expect(s.updates).toEqual([[iso(open), null]])
    s.conn.cursor_at = s.updates[0][0]
    expect(await s.run()).toMatchObject({ found: 1, inserted: 1 })
    expect(starts).toEqual([0, open])
    expect(s.saved[0]).toMatchObject({ exchange: 'hyperliquid', symbol: 'SOLUSDC', side: 'long', exit_price: 110, fee: 0.2, funding: -0.15, pnl: 19.65 })
    expect(s.updates[1]).toEqual([iso(close + 1), null])
    expect((await s.run()).inserted).toBe(0)
  })

  // https://docs.polymarket.com/migrate/data-api-v1-to-v2
  it('Polymarket: закрытые позиции, продолжение по курсору и повтор на границе страниц', async () => {
    const pos = {
      condition_id: '0x' + 'a'.repeat(64), title: 'Sample market', outcome: 'Yes', avg_price: 0.4,
      total_size: 100, realized_pnl: 60, first_entry_at: open / 1000, last_event_at: close / 1000,
    }
    const s = session('polymarket', async (input) => {
      const url = new URL(String(input))
      expect(url.pathname).toBe('/v2/positions')
      expect(url.searchParams.get('user')).toBe(wallet)
      expect(url.searchParams.get('status')).toBe('CLOSED')
      const cursor = url.searchParams.get('cursor')
      if (!cursor) return Response.json({ data: [pos], pagination: { has_more: true, next_cursor: 'page2' } })
      expect(cursor).toBe('page2')
      return Response.json({ data: [pos, { ...pos, outcome: 'No', realized_pnl: -40 }], pagination: { has_more: false, next_cursor: null } })
    })
    expect(await s.run()).toMatchObject({ found: 2, inserted: 2 })
    expect(s.saved.map((t) => [t.market_type, t.exit_price, t.pnl])).toEqual([['prediction', 1, 60], ['prediction', 0, -40]])
    expect((await s.run()).inserted).toBe(0)
  })

  // https://ethereum.org/developers/docs/apis/json-rpc/ и https://solana.com/docs/rpc/http/getbalance
  for (const exchange of ['evm', 'solana']) {
    it(`${exchange}: баланс в монетах, без создания сделок`, async () => {
      const evm = exchange === 'evm'
      const requests: string[] = []
      const s = session(exchange, async (input, init) => {
        const batch: { method: string; id: number; params: unknown[] }[] = JSON.parse(String(init?.body))
        return Response.json(batch.map(({ method, id, params }) => {
          requests.push(method)
          expect(params[0]).toBe(evm ? wallet : 'A'.repeat(44))
          if (evm) {
            expect(method).toBe('eth_getBalance')
            const result = new URL(String(input)).hostname === 'ethereum-rpc.publicnode.com' ? '0xde0b6b3a7640000' : '0x0'
            return { jsonrpc: '2.0', id, result }
          }
          const value = method === 'getBalance' ? 1_500_000_000 : []
          return { jsonrpc: '2.0', id, result: { context: { slot: 42 }, value } }
        }).reverse())
      })
      expect(await s.run()).toEqual({ found: 0, inserted: 0, overLimit: 0 })
      expect(s.saved).toEqual([])
      expect(requests).toEqual([])
      expect(await fetchBalances(s.conn, s.deps)).toEqual([
        { account: 'wallet', symbol: evm ? 'ETH' : 'SOL', amount: evm ? 1 : 1.5 },
      ])
      expect(requests).toContain(evm ? 'eth_getBalance' : 'getTokenAccountsByOwner')
    })
  }
})

it('Lighter: серверный движок загружает историю выбранного счёта и не дублирует повторный запуск', async () => {
  const s = session('lighter', async () => { throw new Error('unexpected direct fetch') }, null)
  s.conn.api_key = wallet + ':22'
  const row = { account_index: 22, market_id: 1, market_symbol: 'BTC', market_kind: 'perps', size: '0.1', fee: '0.1' }
  s.deps.cexCall = async (path) => {
    if (path === 'positionFunding') return { code: 200, position_fundings: [
      { funding_id: 10, market_id: 1, timestamp: open / 1000 + 60, change: '0.05', position_side: 'short' },
    ] }
    expect(path).toBe('aggregatedTrades')
    return { code: 200, trades: [
      { ...row, is_ask: false, first_trade_id: '13', first_timestamp: close, last_timestamp: close, position_size_before: '-0.1', pnl: '10', average_price: '60000' },
      { ...row, is_ask: true, first_trade_id: '12', first_timestamp: open, last_timestamp: open, position_size_before: '0', average_price: '60100' },
    ] }
  }
  expect((await s.run()).inserted).toBe(1)
  expect((await s.run()).inserted).toBe(0)
  expect(s.saved).toMatchObject([{ external_id: 'lt:22:1:12:short', symbol: 'BTCUSDC', side: 'short', fee: 0.2, funding: 0.05, pnl: 9.85 }])
})
