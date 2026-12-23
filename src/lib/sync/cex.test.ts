import { describe, expect, it } from 'vitest'
import { grossPnl } from '@/lib/calc/trade'
import type { ImportedTrade } from '@/lib/import/types'
import { paced, weighted, type CexCall } from './cex'
import { checkOkxKey, fetchOkxTrades, okxInstrumentFor, okxPositionToTrade, okxSymbol, type OkxPosition } from './okx'
import { bitgetPositionToTrade, checkBitgetKey, fetchBitgetTrades } from './bitget'
import { bingxPositionToTrade, bingxSymbols, checkBingxKey, fetchBingxTrades } from './bingx'
import { binanceFillsToTrades, binanceOptionsToTrades, checkBinanceKey, fetchBinanceOptions, fetchBinanceTrades, type BinanceFill, type BinanceOptionFill } from './binance'

/** PnL биржи сходится с формулой дневника: валовый − комиссии + фандинг */
const consistent = (t: ImportedTrade) => {
  const gross = grossPnl({ marketType: t.market_type, side: t.side, entryPrice: t.entry_price, exitPrice: t.exit_price, sizeUsd: t.size_usd })!
  expect(gross - t.fee + t.funding).toBeCloseTo(t.pnl, 6)
}

describe('OKX', () => {
  // пример из документации OKX (positions-history), BTC-USDT-SWAP: контракт = 0.01 BTC
  const p: OkxPosition = {
    instId: 'BTC-USDT-SWAP', posId: '452587086133239818', direction: 'long', type: '2', openAvgPx: '60000', closeAvgPx: '61000',
    closeTotalPos: '3', realizedPnl: '29.1', fee: '-0.72', fundingFee: '-0.18', lever: '10', cTime: '1730000000000', uTime: '1730100000000',
  }
  const inst = { instId: 'BTC-USDT-SWAP', ctVal: '0.01', ctType: 'linear' }

  it('позиция → сделка: размер из контрактов, PnL / комиссия / фандинг от биржи', () => {
    const t = okxPositionToTrade(p, inst)!
    expect(t).toMatchObject({ exchange: 'okx', symbol: 'BTCUSDT', market_type: 'linear', side: 'long', entry_price: 60000, exit_price: 61000, size_usd: 1800, leverage: 10, fee: 0.72, funding: -0.18, pnl: 29.1, external_id: 'okx:452587086133239818:1730000000000' })
    expect(t.entry_at).toBe(new Date(1730000000000).toISOString())
    consistent(t)
  })
  it('инверсный контракт: размер в долларах, PnL в монете → в доллары по цене выхода', () => {
    // 10 контрактов по 100 $: шорт 60000 → 59000
    const coinPnl = 1000 * (1 / 59000 - 1 / 60000) // валовый в BTC
    const t = okxPositionToTrade({ ...p, instId: 'BTC-USD-SWAP', direction: 'short', closeAvgPx: '59000', closeTotalPos: '10', realizedPnl: String(coinPnl), fee: '0', fundingFee: '0' }, { instId: 'BTC-USD-SWAP', ctVal: '100', ctType: 'inverse' })!
    expect(t).toMatchObject({ market_type: 'inverse', symbol: 'BTCUSD', size_usd: 1000, side: 'short' })
    consistent(t)
  })
  it('частичное закрытие и незнакомый инструмент — пропуск', () => {
    expect(okxPositionToTrade({ ...p, type: '1' }, inst)).toBeNull()
    // ADL: 5 — закрыта не до конца (придёт позже целиком), 6 — закрыта полностью
    expect(okxPositionToTrade({ ...p, type: '5' }, inst)).toBeNull()
    expect(okxPositionToTrade({ ...p, type: '6' }, inst)).toMatchObject({ pnl: 29.1 })
    // инструмента нет в списках и валового PnL нет — размер не узнать
    expect(okxPositionToTrade(p, undefined)).toBeNull()
  })
  it('контракт сняли с торгов: размер — по PnL и ценам, сделка не теряется', () => {
    const t = okxPositionToTrade({ ...p, pnl: '30' }, undefined)!
    expect(t).toMatchObject({ symbol: 'BTCUSDT', market_type: 'linear', size_usd: 1800, pnl: 29.1 })
    consistent(t)
    const coin = 1000 * (1 / 59000 - 1 / 60000)
    const inv = okxPositionToTrade({ ...p, instId: 'BTC-USD-SWAP', direction: 'short', closeAvgPx: '59000', pnl: String(coin), realizedPnl: String(coin), fee: '0', fundingFee: '0' }, undefined)!
    expect(inv).toMatchObject({ market_type: 'inverse', side: 'short' })
    expect(inv.size_usd).toBeCloseTo(1000, 4)
  })
  it('X-Perps (Европа) — обычный бессрочный за доллары; срочные _UM — с датой', () => {
    expect(okxSymbol('BTC-USD_UM_XPERP-310404')).toBe('BTCUSD')
    expect(okxSymbol('XAU-USD_UM-270625')).toBe('XAUUSD-270625')
    const xp = { instId: 'BTC-USD_UM_XPERP-310404', ctVal: '0.01', ctType: 'linear' }
    const t = okxPositionToTrade({ ...p, instId: xp.instId, instType: 'FUTURES' }, xp)!
    expect(t).toMatchObject({ symbol: 'BTCUSD', market_type: 'linear', size_usd: 1800 })
    // истёкший срочный _UM — стоимость контракта у соседнего срока
    const near = { instId: 'XAU-USD_UM-270625', ctVal: '0.001', ctType: 'linear' }
    expect(okxInstrumentFor('XAU-USD_UM-261225', new Map([[near.instId, near]]))).toBe(near)
  })
  it('срочный на общей марже: вход — до ежедневных расчётов, PnL — вместе с рассчитанным', () => {
    // купил по 60000, биржа рассчитала по 60500 (+15), закрыл по 61000 (+15)
    const t = okxPositionToTrade({ ...p, instId: 'BTC-USDT-261225', openAvgPx: '60500', nonSettleAvgPx: '60000', pnl: '15', settledPnl: '15', realizedPnl: '29.1' }, inst)!
    expect(t).toMatchObject({ entry_price: 60000, exit_price: 61000, size_usd: 1800, pnl: 29.1 })
    consistent(t)
  })
  it('страницы от новых к старым, остановка на начале периода', async () => {
    const calls: Record<string, unknown>[] = []
    const call: CexCall = async (path, params) => {
      if (path === '/api/v5/public/instruments') return { code: '0', data: params.instType === 'SWAP' ? [inst] : [] }
      if (params.instType === 'FUTURES') return { code: '0', data: [] }
      calls.push(params)
      const after = Number(params.after)
      const page = Array.from({ length: 100 }, (_, i) => ({ ...p, posId: `x${after - i}`, uTime: String(after - 1 - i) }))
      return { code: '0', data: after > 900 ? page : [] }
    }
    const trades = await fetchOkxTrades(call, 950, 1100)
    expect(trades.length).toBe(150) // uTime 950…1099
    expect(calls.map((c) => c.after)).toEqual(['1100', '1000'])
  })
  it('срочные фьючерсы: тикер с датой, контракт — как у бессрочного той же пары (истёкшего в списке уже нет)', () => {
    expect(okxSymbol('BTC-USDT-261225')).toBe('BTCUSDT-261225')
    expect(okxSymbol('BTC-USDT-SWAP')).toBe('BTCUSDT')
    const list = new Map([[inst.instId, inst]])
    expect(okxInstrumentFor('BTC-USDT-261225', list)).toBe(inst)
    expect(okxInstrumentFor('ETH-USDT-261225', list)).toBeUndefined()
    const t = okxPositionToTrade({ ...p, instId: 'BTC-USDT-261225', instType: 'FUTURES' }, okxInstrumentFor('BTC-USDT-261225', list))!
    expect(t).toMatchObject({ symbol: 'BTCUSDT-261225', market_type: 'linear', size_usd: 1800, pnl: 29.1 })
    consistent(t)
  })
  it('синхронизация берёт и бессрочные, и срочные; срочные не ответили — бессрочные всё равно приходят', async () => {
    const types: string[] = []
    const make = (futuresFail: boolean): CexCall => async (path, params) => {
      if (path === '/api/v5/public/instruments') return { code: '0', data: params.instType === 'SWAP' ? [inst] : [] }
      types.push(String(params.instType))
      if (params.instType === 'FUTURES') {
        if (futuresFail) return { code: '51000', msg: 'nope' }
        return { code: '0', data: [{ ...p, instId: 'BTC-USDT-261225', posId: 'f1', uTime: '1050' }] }
      }
      return { code: '0', data: [{ ...p, posId: 's1', uTime: '1060' }] }
    }
    const trades = await fetchOkxTrades(make(false), 1000, 1100)
    expect(trades.map((t) => t.symbol).sort()).toEqual(['BTCUSDT', 'BTCUSDT-261225'])
    expect(types).toEqual(['SWAP', 'FUTURES'])
    expect((await fetchOkxTrades(make(true), 1000, 1100)).map((t) => t.symbol)).toEqual(['BTCUSDT'])
  })
  it('права ключа: read_only — да, trade / withdraw — нет', async () => {
    const call = (perm: string): CexCall => async () => ({ code: '0', data: [{ perm }] })
    expect(await checkOkxKey(call('read_only'))).toMatchObject({ readOnly: true })
    expect(await checkOkxKey(call('read_only,trade'))).toMatchObject({ readOnly: false })
    await expect(checkOkxKey(async () => ({ code: '50110', msg: 'IP' }))).rejects.toMatchObject({ kind: 'KEY_IP' })
  })
})

describe('Bitget', () => {
  // примеры ответов UTA (v3) и классического аккаунта (v2) — из документации Bitget / CCXT
  const v3 = {
    positionId: '1322441328637100049', category: 'USDT-FUTURES', symbol: 'BTCUSDT', posSide: 'long', openPriceAvg: '107003.7', closePriceAvg: '107005.4',
    openTotalPos: '0.0001', closeTotalPos: '0.0001', cumRealisedPnl: '0.00017', netProfit: '-0.01267055', totalFunding: '0',
    openFeeTotal: '-0.00642022', closeFeeTotal: '-0.00642032', createdTime: '1751020503195', updatedTime: '1751020520458',
  }
  const v2 = {
    symbol: 'XRPUSDT', holdSide: 'long', openAvgPrice: '0.64967', closeAvgPrice: '0.58799', openTotalPos: '10', closeTotalPos: '10', pnl: '-0.6168',
    netProfit: '-0.65356802', totalFunding: '-0.02934206', openFee: '-0.00389802', closeFee: '-0.00352794', ctime: '1709590322199', utime: '1709667583395',
  }
  it('UTA: позиция → сделка, PnL сходится', () => {
    const t = bitgetPositionToTrade(v3, 'USDT-FUTURES')!
    expect(t).toMatchObject({ exchange: 'bitget', symbol: 'BTCUSDT', side: 'long', entry_price: 107003.7, exit_price: 107005.4, pnl: -0.01267055, funding: 0, external_id: 'bg:BTCUSDT:long:1751020503195' })
    expect(t.fee).toBeCloseTo(0.01284054, 8)
    consistent(t)
  })
  it('классический аккаунт: те же поля под другими именами', () => {
    const t = bitgetPositionToTrade(v2, 'USDT-FUTURES')!
    expect(t).toMatchObject({ symbol: 'XRPUSDT', size_usd: 6.4967, pnl: -0.65356802, external_id: 'bg:XRPUSDT:long:1709590322199' })
    consistent(t)
  })
  it('UTA или классический — по /api/v3/account/settings; все три вида фьючерсов', async () => {
    const seen: string[] = []
    const call: CexCall = async (path, params) => {
      seen.push(`${path} ${params.category ?? params.productType ?? ''}`)
      if (path === '/api/v3/account/settings') return { code: '40084', msg: 'not unified' }
      return { code: '00000', data: { list: params.productType === 'USDT-FUTURES' ? [v2] : [], endId: '' } }
    }
    const trades = await fetchBitgetTrades(call, 1709000000000, 1709000000000 + 10 * 86_400_000)
    expect(trades).toHaveLength(1)
    expect(seen.filter((s) => s.startsWith('/api/v2/'))).toEqual(['/api/v2/mix/position/history-position USDT-FUTURES', '/api/v2/mix/position/history-position USDC-FUTURES', '/api/v2/mix/position/history-position COIN-FUTURES'])
  })
  it('права ключа: read-only — да, read-and-write — нет; неверный ключ — KEY_INVALID', async () => {
    expect(await checkBitgetKey(async () => ({ code: '00000', data: { permType: 'read-only' } }))).toMatchObject({ readOnly: true })
    expect(await checkBitgetKey(async () => ({ code: '00000', data: { permType: 'read-and-write' } }))).toMatchObject({ readOnly: false })
    await expect(checkBitgetKey(async () => ({ code: '40037', msg: 'Apikey does not exist' }))).rejects.toMatchObject({ kind: 'KEY_INVALID' })
    // классический аккаунт: v3 отвечает ошибкой, права — из /api/v2/spot/account/info
    const classic = (authorities: unknown) => async (path: string) =>
      path === '/api/v3/account/info' ? { code: '40084', msg: 'not uta' } : path === '/api/v2/spot/account/info' ? { code: '00000', data: { authorities } } : { code: '00000', data: { list: [] } }
    expect(await checkBitgetKey(classic(['readonly']))).toMatchObject({ readOnly: true })
    expect(await checkBitgetKey(classic(['trade', 'readonly']))).toMatchObject({ readOnly: false })
    expect(await checkBitgetKey(classic(['readonly', 'withdraw']))).toMatchObject({ readOnly: false })
    expect(await checkBitgetKey(classic([]))).toMatchObject({ readOnly: false })
    // прав не прислали — ключ рабочий, принимаем
    expect(await checkBitgetKey(classic(undefined))).toMatchObject({ readOnly: true })
  })
})

describe('BingX', () => {
  // пример из CCXT (реальный ответ): LTC-USDT, positionAmt «30.0» — в контрактах, а не в монетах
  const p = {
    positionId: '1861675561156571136', symbol: 'LTC-USDT', isolated: false, positionSide: 'LONG', openTime: 1732693017000, updateTime: 1733310292000,
    avgPrice: '95.18', avgClosePrice: '129.48', realisedProfit: '102.89', netProfit: '99.63', positionAmt: '30.0', closePositionAmt: '30.0',
    leverage: 6, closeAllPositions: true, positionCommission: '-0.33699650000000003', totalFunding: '-2.921461693902908',
  }
  it('позиция → сделка: количество из валового PnL (≈ 3 LTC), итог — netProfit', () => {
    const t = bingxPositionToTrade(p)!
    expect(t).toMatchObject({ exchange: 'bingx', symbol: 'LTCUSDT', side: 'long', leverage: 6, pnl: 99.63, external_id: 'bx:1861675561156571136' })
    expect(t.size_usd).toBeCloseTo(285.5, 0)
    expect(t.fee).toBeCloseTo(0.337, 3)
    expect(t.funding).toBeCloseTo(-2.9215, 4)
    // у BingX netProfit округлён до центов — сходится с точностью до цента
    const gross = grossPnl({ marketType: 'linear', side: t.side, entryPrice: t.entry_price, exitPrice: t.exit_price, sizeUsd: t.size_usd })!
    expect(Math.abs(gross - t.fee + t.funding - t.pnl)).toBeLessThan(0.01)
  })
  it('шорт и незакрытая до конца позиция', () => {
    expect(bingxPositionToTrade({ ...p, positionSide: 'SHORT', avgClosePrice: '90', realisedProfit: '15.54' })!.side).toBe('short')
    expect(bingxPositionToTrade({ ...p, closeAllPositions: false })).toBeNull()
  })
  it('пары — из движения средств, история — по каждой паре', async () => {
    const seen: string[] = []
    const call: CexCall = async (path, params) => {
      seen.push(path)
      if (path === '/openApi/swap/v2/user/income') return { code: 0, data: params.currency === 'USDT' && params.startTime === 0 ? [{ symbol: 'LTC-USDT' }, { symbol: 'LTC-USDT' }] : [] }
      return { code: 0, data: { positionHistory: [p] } }
    }
    const { trades, cursor } = await fetchBingxTrades(call, 0, 10 * 86_400_000)
    expect(trades).toHaveLength(1)
    expect(cursor).toBe(10 * 86_400_000)
    expect(seen.filter((s) => s.endsWith('positionHistory'))).toEqual(['/openApi/swap/v1/trade/positionHistory'])
  })
  it('страницы: с нуля или с единицы — ничего не теряем и не зацикливаемся', async () => {
    const all = Array.from({ length: 230 }, (_, i) => ({ ...p, positionId: `p${i}` }))
    const run = async (page: (i: number, size: number) => unknown) => {
      let n = 0
      const call: CexCall = async (path, q) => {
        if (path === '/openApi/swap/v2/user/income') return { code: 0, data: q.currency === 'USDT' ? [{ symbol: 'LTC-USDT' }] : [] }
        n++
        expect(q).toMatchObject({ symbol: 'LTC-USDT', startTs: 0, endTs: 86_400_000 })
        return page(Number(q.pageIndex), Number(q.pageSize))
      }
      const { trades } = await fetchBingxTrades(call, 0, 86_400_000)
      return [trades.length, n]
    }
    const ok = (list: unknown[]) => ({ code: 0, data: { positionHistory: list } })
    expect(await run((i, size) => ok(all.slice(i * size, (i + 1) * size)))).toEqual([230, 3])
    // нулевая страница — то же, что первая
    expect(await run((i, size) => ok(all.slice(Math.max(0, i - 1) * size, Math.max(1, i) * size)))).toEqual([230, 4])
    // нулевая страница — пусто или отказ
    expect(await run((i, size) => ok(i ? all.slice((i - 1) * size, i * size) : []))).toEqual([230, 4])
    expect(await run((i, size) => (i ? ok(all.slice((i - 1) * size, i * size)) : { code: 109400, msg: 'pageIndex must be > 0' }))).toEqual([230, 4])
  })
  it('права ключа: только «Чтение» (2)', async () => {
    expect(await checkBingxKey(async () => ({ apiKey: 'x', permissions: [2], ipAddresses: [] }))).toMatchObject({ readOnly: true })
    expect(await checkBingxKey(async () => ({ code: 0, data: { permissions: [1, 2] } }))).toMatchObject({ readOnly: false })
    await expect(checkBingxKey(async () => ({ code: 100413, msg: 'Incorrect apiKey' }))).rejects.toMatchObject({ kind: 'KEY_INVALID' })
  })
})

const round8 = (x: number) => Math.round(x * 1e8) / 1e8

describe('вес запросов (Binance считает вес, а не число)', () => {
  it('лёгкая загрузка — без пауз, тяжёлая — ждёт, пока за минуту освободится место', async () => {
    let clock = 0
    const at: number[] = []
    const call = weighted(async () => void at.push(clock), 100, (path) => (path === '/heavy' ? 60 : 10), async (ms) => void (clock += ms), () => clock)
    await Promise.all([call('/x', {}), call('/x', {}), call('/heavy', {}), call('/heavy', {}), call('/x', {})])
    expect(at).toEqual([0, 0, 0, 60_000, 60_000])
  })
})

describe('BingX: лимит запросов и временные отказы (21.12.2026)', () => {
  it('не больше N запросов за любую секунду', async () => {
    let clock = 0
    const at: number[] = []
    const call = paced(async () => void at.push(clock), 4, async (ms) => void (clock += ms), () => clock)
    await Promise.all(Array.from({ length: 10 }, () => call('/x', {})))
    expect(at).toEqual([0, 0, 0, 0, 1000, 1000, 1000, 1000, 2000, 2000])
  })
  it('упёрлись в лимит посередине — загруженное отдаём вместе с ошибкой, курсор на месте', async () => {
    const pos = (id: string) => ({ positionId: id, symbol: 'A-USDT', positionSide: 'LONG', openTime: 1, updateTime: 2, avgPrice: '100', avgClosePrice: '110', realisedProfit: '10', netProfit: '9' })
    const call: CexCall = async (path, params) => {
      if (path.endsWith('income')) return { code: 0, data: params.currency === 'USDT' ? [{ symbol: 'A-USDT' }, { symbol: 'B-USDT' }] : [] }
      return params.symbol === 'A-USDT' ? { code: 0, data: { positionHistory: [pos('1')] } } : { code: 100410, msg: 'rate limited' }
    }
    const r = await fetchBingxTrades(call, 0, 1000)
    expect(r.trades.map((t) => t.external_id)).toEqual(['bx:1'])
    expect(r).toMatchObject({ cursor: null, error: { kind: 'RATE_LIMIT' } })
  })
  it('расхождение часов (100421) — временная ошибка, а не сломанный ключ; 109400 — не лимит', async () => {
    await expect(checkBingxKey(async () => ({ code: 100421, msg: 'timestamp' }))).rejects.toMatchObject({ kind: 'EXCHANGE_DOWN' })
    await expect(checkBingxKey(async () => ({ code: 109400, msg: 'invalid parameters' }))).rejects.toMatchObject({ kind: 'EXCHANGE' })
  })
  it('больше 1000 записей в окне — берём половинами, пары не теряются', async () => {
    const all = Array.from({ length: 1500 }, (_, i) => ({ symbol: i === 0 ? 'OLD-USDT' : 'A-USDT', time: i * 1000 }))
    const call: CexCall = async (_p, q) => ({ code: 0, data: q.currency === 'USDT' ? all.filter((r) => r.time >= Number(q.startTime) && r.time <= Number(q.endTime)).slice(-1000) : [] })
    expect(await bingxSymbols(call, 0, 1_500_000)).toEqual(['A-USDT', 'OLD-USDT'])
  })
})

describe('Binance: вход с нулевой комиссией (21.12.2026)', () => {
  const T = Date.UTC(2026, 11, 1)
  const H = 3_600_000
  const fill = (id: number, side: string, price: string, realizedPnl: string, time: number) => ({ id, symbol: 'BTCUSDC', side, positionSide: 'BOTH', price, qty: '1', commission: '0', commissionAsset: 'USDC', realizedPnl, time })
  const fills = [fill(1, 'BUY', '100', '0', T + H), fill(2, 'SELL', '110', '10', T + 3 * H)]
  const exchange = (now: number, positions: boolean): CexCall => async (path, q) => {
    const seen = (x: { time: number }) => x.time <= now && x.time >= Number(q.startTime ?? 0) && x.time <= Number(q.endTime ?? now)
    if (path === '/fapi/v1/income') return [{ symbol: 'BTCUSDC', incomeType: 'REALIZED_PNL', income: '10', time: T + 3 * H, tranId: 1 }].filter(seen)
    if (path === '/fapi/v1/userTrades') return fills.filter(seen)
    if (path === '/fapi/v3/positionRisk') return positions ? [{ symbol: 'BTCUSDC', positionAmt: now < T + 3 * H ? '1' : '0' }] : { code: -1121, msg: 'x' }
    return []
  }
  it('открытая позиция держит курсор — закрытие попадает в дневник', async () => {
    const a = await fetchBinanceTrades(exchange(T + 2 * H, true), T, T + 2 * H)
    expect(a).toMatchObject({ trades: [], cursor: T + H })
    const b = await fetchBinanceTrades(exchange(T + 4 * H, true), a.cursor!, T + 4 * H)
    expect(b.trades).toMatchObject([{ external_id: 'bn:BTCUSDC|BOTH:1', entry_price: 100, exit_price: 110, pnl: 10 }])
  })
  it('курсор уже ушёл вперёд — начало позиции дочитываем назад', async () => {
    const b = await fetchBinanceTrades(exchange(T + 4 * H, false), T + 2 * H, T + 4 * H)
    expect(b.trades).toMatchObject([{ external_id: 'bn:BTCUSDC|BOTH:1', pnl: 10 }])
  })
})

describe('Binance', () => {
  const f = (id: number, side: 'BUY' | 'SELL', qty: string, price: string, realizedPnl = '0', extra: Partial<BinanceFill> = {}): BinanceFill => ({
    id, symbol: 'BTCUSDT', side, positionSide: 'BOTH', price, qty, realizedPnl, commission: '0.1', commissionAsset: 'USDT', time: 1730000000000 + id * 1000, ...extra,
  })

  it('исполнения → позиция от нуля до нуля: средние цены, комиссии, фандинг за время позиции', () => {
    const fills = [f(1, 'BUY', '0.01', '60000'), f(2, 'BUY', '0.01', '62000'), f(3, 'SELL', '0.02', '63000', '40')]
    const funding = [
      { symbol: 'BTCUSDT', incomeType: 'FUNDING_FEE', income: '-0.5', time: 1730000001500 },
      { symbol: 'BTCUSDT', incomeType: 'FUNDING_FEE', income: '-9', time: 1720000000000 }, // до позиции — не считается
    ]
    const { trades, openStarts } = binanceFillsToTrades(fills, funding)
    expect(openStarts).toEqual([])
    expect(trades).toHaveLength(1)
    const t = trades[0]
    expect(t).toMatchObject({ exchange: 'binance', symbol: 'BTCUSDT', side: 'long', entry_price: 61000, exit_price: 63000, size_usd: 1220, funding: -0.5, external_id: 'bn:BTCUSDT|BOTH:1' })
    expect(t.fee).toBeCloseTo(0.3)
    expect(t.pnl).toBeCloseTo(40 - 0.3 - 0.5)
    consistent(t)
  })
  it('переворот одним исполнением: закрытие лонга и новый шорт', () => {
    const { trades, openStarts } = binanceFillsToTrades([f(1, 'BUY', '1', '100'), f(2, 'SELL', '3', '110', '10'), f(3, 'BUY', '2', '105', '10')])
    expect(trades.map((t) => [t.side, t.entry_price, t.exit_price, t.size_usd])).toEqual([['long', 100, 110, 100], ['short', 110, 105, 220]])
    expect(trades[0].fee).toBeCloseTo(0.1 + 0.1 / 3)
    expect(openStarts).toEqual([])
    // шорт после переворота ещё открыт — читать с начала лонга: сам переворот «с нуля» выглядел бы хвостом
    expect(binanceFillsToTrades([f(1, 'BUY', '1', '100'), f(2, 'SELL', '3', '110', '10')]).openStarts).toEqual([f(1, 'BUY', '1', '100').time])
  })
  it('хвост позиции, открытой до начала периода, пропускаем; открытая позиция — в курсор', () => {
    const { trades, openStarts } = binanceFillsToTrades([f(1, 'SELL', '1', '100', '5'), f(2, 'BUY', '1', '100'), f(3, 'BUY', '1', '101')])
    expect(trades).toEqual([])
    expect(openStarts).toEqual([1730000002000])
  })
  it('режим хеджирования: LONG и SHORT — отдельные позиции', () => {
    const { trades } = binanceFillsToTrades([
      f(1, 'BUY', '1', '100', '0', { positionSide: 'LONG' }),
      f(2, 'SELL', '1', '100', '0', { positionSide: 'SHORT' }),
      f(3, 'SELL', '1', '110', '10', { positionSide: 'LONG' }),
      f(4, 'BUY', '1', '90', '10', { positionSide: 'SHORT' }),
    ])
    expect(trades.map((t) => [t.side, t.pnl.toFixed(1)]).sort()).toEqual([['long', '9.8'], ['short', '9.8']])
  })
  it('хедж: фандинг — той стороне, что была открыта, а не обеим сразу', () => {
    const at = (s: number) => 1730000000000 + s * 1000
    const fund = (time: number, income: string) => ({ symbol: 'BTCUSDT', incomeType: 'FUNDING_FEE', income, time })
    const { trades } = binanceFillsToTrades(
      [
        f(1, 'BUY', '1', '100', '0', { positionSide: 'LONG' }),
        f(10, 'SELL', '3', '100', '0', { positionSide: 'SHORT' }),
        f(20, 'SELL', '1', '110', '10', { positionSide: 'LONG' }),
        f(30, 'BUY', '3', '90', '30', { positionSide: 'SHORT' }),
      ],
      // открыт только лонг; обе стороны — две строки (большая — большей позиции); только шорт
      [fund(at(5), '-0.1'), fund(at(15), '-0.1'), fund(at(15) + 1, '0.3'), fund(at(25), '0.3')],
      new Map(),
    )
    expect(trades.map((t) => [t.side, round8(t.funding)]).sort()).toEqual([['long', -0.2], ['short', 0.6]])
  })
  it('комиссия в BNB — по цене BNB, цены нет — по обычной ставке; не ноль', () => {
    const fills = [f(1, 'BUY', '1', '1000', '0', { commission: '0.0005', commissionAsset: 'BNB' }), f(2, 'SELL', '1', '1100', '100', { commission: '0.4' })]
    expect(binanceFillsToTrades(fills, [], new Map(), () => 800).trades[0].fee).toBeCloseTo(0.8, 8)
    expect(binanceFillsToTrades(fills, [], new Map()).trades[0].fee).toBeCloseTo(0.45 + 0.4, 8)
  })
  it('период начался посреди позиции — лишней сделки нет: начало считаем по нынешней позиции', () => {
    // до периода был лонг 2; видно: докупил 1, продал всё, потом обычный лонг
    const fills = [f(1, 'BUY', '1', '100'), f(2, 'SELL', '3', '110', '30'), f(3, 'BUY', '1', '100'), f(4, 'SELL', '1', '105', '5')]
    const r = binanceFillsToTrades(fills, [], new Map())
    expect(r.trades.map((t) => t.external_id)).toEqual(['bn:BTCUSDT|BOTH:3'])
    expect([...r.tails.keys()]).toEqual(['BTCUSDT'])
  })
  it('синхронизация: пары из движения средств, исполнения по паре; курсор = начало открытой позиции', async () => {
    const seen: string[] = []
    const call: CexCall = async (path, params) => {
      seen.push(`${path} ${params.symbol ?? ''}`)
      if (path.startsWith('/eapi/')) return []
      if (path === '/fapi/v3/positionRisk') return [{ symbol: 'BTCUSDT', positionSide: 'BOTH', positionAmt: '1' }]
      if (path === '/fapi/v1/income') return params.startTime === 0 ? [{ symbol: 'BTCUSDT', incomeType: 'COMMISSION', income: '-0.1', time: 5000 }] : []
      return params.startTime === 0 ? [f(1, 'BUY', '1', '100', '0', { time: 5000 })] : []
    }
    const r = await fetchBinanceTrades(call, 0, 8 * 86_400_000)
    expect(r).toEqual({ trades: [], cursor: 5000 })
    // исполнения — только за ту неделю, где по паре что-то было
    expect(seen.filter((s) => s.startsWith('/fapi/v1/userTrades'))).toEqual(['/fapi/v1/userTrades BTCUSDT'])
    expect(seen.some((s) => s.startsWith('/eapi/v1/userTrades'))).toBe(true)
  })
  describe('опционы', () => {
    // вид — как в ccxt (пример ответа /eapi/v1/userTrades): quantity со знаком, премия за 1 монету в USDT
    const o = (tradeId: number, side: 'BUY' | 'SELL', qty: string, price: string, fee: string, time: number, over: Partial<BinanceOptionFill> = {}): BinanceOptionFill => ({
      id: 1125899906844226012, tradeId, symbol: 'BTC-261225-100000-C', side, quantity: side === 'SELL' ? `-${qty}` : qty, price, fee, realizedProfit: '0', time, ...over,
    })
    it('купил и продал — сделка long; продал первым и откупил — short', () => {
      const { trades, openStarts } = binanceOptionsToTrades(
        [
          o(1, 'BUY', '0.5', '800', '1', 1000),
          o(2, 'SELL', '0.5', '1000', '1', 2000, { realizedProfit: '100' }),
          o(3, 'SELL', '1', '300', '0.5', 3000, { symbol: 'ETH-261225-4000-P' }),
          o(4, 'BUY', '1', '100', '0.5', 4000, { symbol: 'ETH-261225-4000-P', realizedProfit: '200' }),
        ],
        [],
        5000,
      )
      expect(openStarts).toEqual([])
      const long = trades.find((t) => t.symbol === 'BTC-261225-100000-C')!
      expect(long).toMatchObject({ exchange: 'binance', market_type: 'option', side: 'long', entry_price: 800, exit_price: 1000, size_usd: 400, fee: 2, pnl: 98, leverage: 1, external_id: 'opt:BTC-261225-100000-C:1' })
      const short = trades.find((t) => t.symbol === 'ETH-261225-4000-P')!
      expect(short).toMatchObject({ side: 'short', entry_price: 300, exit_price: 100, pnl: 199 })
    })
    it('дожил до экспирации: «вне денег» — выход 0, «в деньгах» — по цене монеты из записи об экспирации', () => {
      const exp = Date.UTC(2026, 11, 25, 8)
      const { trades } = binanceOptionsToTrades(
        [o(1, 'BUY', '1', '500', '1', 1000), o(2, 'BUY', '2', '50', '0', 1000, { symbol: 'BTC-261225-120000-C' })],
        [
          { symbol: 'BTC-261225-100000-C', markPrice: '103000', createDate: exp, fee: '2' },
          { symbol: 'BTC-261225-120000-C', markPrice: '103000', createDate: exp, amount: '0' },
        ],
        exp + 1000,
      )
      expect(trades.find((t) => t.symbol === 'BTC-261225-100000-C')).toMatchObject({ exit_price: 3000, pnl: 2497, exit_at: new Date(exp).toISOString() })
      expect(trades.find((t) => t.symbol === 'BTC-261225-120000-C')).toMatchObject({ exit_price: 0, pnl: -100 })
    })
    it('нет опционного счёта (ошибка биржи) — пусто, фьючерсы не падают', async () => {
      const call: CexCall = async () => ({ code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' })
      expect(await fetchBinanceOptions(call, 0, 86_400_000)).toEqual({ trades: [], openStarts: [] })
    })
    it('открытая позиция держит курсор синхронизации', async () => {
      const call: CexCall = async (path, params) => {
        if (path === '/eapi/v1/userTrades') return Number(params.startTime) <= 5000 && 5000 <= Number(params.endTime) ? [o(1, 'BUY', '1', '500', '1', 5000)] : []
        if (path === '/eapi/v1/position') return [{ symbol: 'BTC-261225-100000-C', side: 'LONG', quantity: '1' }]
        return []
      }
      const r = await fetchBinanceTrades(call, 0, 8 * 86_400_000)
      expect(r.cursor).toBe(5000)
    })
  })
  it('права ключа: только чтение; ошибка ключа -2015 → KEY_INVALID', async () => {
    const base = { ipRestrict: false, enableReading: true, enableWithdrawals: false, enableFutures: false, enableSpotAndMarginTrading: false, permitsUniversalTransfer: false, enableMargin: false }
    expect(await checkBinanceKey(async () => base)).toMatchObject({ readOnly: true })
    expect(await checkBinanceKey(async () => ({ ...base, enableFutures: true }))).toMatchObject({ readOnly: false })
    await expect(checkBinanceKey(async () => ({ code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' }))).rejects.toMatchObject({ kind: 'KEY_INVALID' })
  })
})
