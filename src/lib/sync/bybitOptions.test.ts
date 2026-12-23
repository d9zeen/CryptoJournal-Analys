import { describe, expect, it } from 'vitest'
import { bybitOptionsToTrades, intrinsic, parseOption, type BybitExecution } from './bybitOptions'
import { fetchBybitOptions, type BybitCall } from './bybit'

const T0 = Date.UTC(2026, 11, 1, 10)
const H = 3_600_000
const ex = (p: Partial<BybitExecution> & { execId: string }): BybitExecution => ({
  symbol: 'BTC-26DEC26-100000-C',
  side: 'Buy',
  execPrice: '1000',
  execQty: '0.1',
  execFee: '0.5',
  execType: 'Trade',
  execTime: String(T0),
  ...p,
})

describe('опцион по тикеру', () => {
  it('страйк, тип, экспирация 08:00 UTC', () => {
    expect(parseOption('BTC-26DEC26-100000-C')).toEqual({ coin: 'BTC', strike: 100000, type: 'C', expiry: Date.UTC(2026, 11, 26, 8) })
    expect(parseOption('ETH-3JAN27-3500-P-USDT')?.type).toBe('P')
    expect(parseOption('BTC-261226-100000-P')).toEqual({ coin: 'BTC', strike: 100000, type: 'P', expiry: Date.UTC(2026, 11, 26, 8) })
    expect(parseOption('BTCUSDT')).toBeNull()
  })
  it('стоимость на экспирации: колл, пут, вне денег — 0', () => {
    expect(intrinsic('BTC-26DEC26-100000-C', 103000)).toBe(3000)
    expect(intrinsic('BTC-26DEC26-100000-C', 95000)).toBe(0)
    expect(intrinsic('BTC-26DEC26-100000-P', 95000)).toBe(5000)
  })
})

describe('исполнения опционов → сделки', () => {
  it('купил и продал — одна сделка long, PnL = разница премий × количество − комиссии', () => {
    const { trades, openStarts } = bybitOptionsToTrades([
      ex({ execId: 'a', side: 'Buy', execPrice: '1000', execQty: '0.1' }),
      ex({ execId: 'b', side: 'Sell', execPrice: '1500', execQty: '0.1', execTime: String(T0 + H), closedSize: '0.1' }),
    ])
    expect(openStarts).toEqual([])
    expect(trades).toHaveLength(1)
    expect(trades[0]).toMatchObject({
      exchange: 'bybit', market_type: 'option', symbol: 'BTC-26DEC26-100000-C', side: 'long',
      entry_price: 1000, exit_price: 1500, size_usd: 100, leverage: 1, fee: 1, funding: 0, pnl: 49, external_id: 'opt:BTC-26DEC26-100000-C:a',
    })
  })

  it('продал первым — short; доживший до экспирации вне денег закрывается по 0', () => {
    const { trades } = bybitOptionsToTrades(
      [ex({ execId: 'a', symbol: 'BTC-26DEC26-100000-P', side: 'Sell', execPrice: '800', execQty: '0.2' })],
      [{ symbol: 'BTC-26DEC26-100000-P', deliveryTime: String(Date.UTC(2026, 11, 26, 8)), deliveryPrice: '104000', fee: '0' }],
    )
    expect(trades[0]).toMatchObject({ side: 'short', entry_price: 800, exit_price: 0, size_usd: 160, pnl: 159.5 })
  })

  it('купленный колл в деньгах на экспирации — по стоимости (цена монеты − страйк)', () => {
    const { trades } = bybitOptionsToTrades(
      [ex({ execId: 'a', execPrice: '1000', execQty: '0.1', execFee: '0' })],
      [{ symbol: 'BTC-26DEC26-100000-C', deliveryTime: String(Date.UTC(2026, 11, 26, 8)), deliveryPrice: '102500', fee: '1' }],
    )
    expect(trades[0]).toMatchObject({ exit_price: 2500, pnl: 149, exit_at: new Date(Date.UTC(2026, 11, 26, 8)).toISOString() })
  })

  it('экспирация исполнением Delivery (цена монеты) — если записи нет', () => {
    const { trades } = bybitOptionsToTrades([
      ex({ execId: 'a', execPrice: '1000', execQty: '0.1', execFee: '0' }),
      ex({ execId: 'd', execType: 'Delivery', side: 'Sell', execPrice: '99000', execQty: '0.1', execFee: '0', execTime: String(T0 + 100 * H) }),
    ])
    expect(trades[0]).toMatchObject({ exit_price: 0, pnl: -100 })
  })

  it('ещё открыт — сделки нет, курсор держится на начале; давно истёк без экспирации — не держит', () => {
    const open = bybitOptionsToTrades([ex({ execId: 'a' })], [], T0 + H)
    expect(open.trades).toEqual([])
    expect(open.openStarts).toEqual([T0])
    const stale = bybitOptionsToTrades([ex({ execId: 'a' })], [], Date.UTC(2027, 0, 5))
    expect(stale.openStarts).toEqual([])
  })

  it('частичные закрытия складываются; «хвост» позиции, открытой до периода, пропускается', () => {
    const { trades } = bybitOptionsToTrades([
      ex({ execId: 'x', side: 'Sell', execQty: '0.3', closedSize: '0.3', execTime: String(T0 - H) }),
      ex({ execId: 'a', side: 'Buy', execPrice: '1000', execQty: '0.2', execFee: '0' }),
      ex({ execId: 'b', side: 'Sell', execPrice: '1200', execQty: '0.1', execFee: '0', execTime: String(T0 + H), closedSize: '0.1' }),
      ex({ execId: 'c', side: 'Sell', execPrice: '1400', execQty: '0.1', execFee: '0', execTime: String(T0 + 2 * H), closedSize: '0.1' }),
    ])
    expect(trades).toHaveLength(1)
    expect(trades[0]).toMatchObject({ entry_price: 1000, exit_price: 1300, size_usd: 200, pnl: 60 })
  })
})

describe('список исполнений начался с середины позиции', () => {
  const dca = [
    ex({ execId: 'b', execQty: '0.1', execPrice: '900', execTime: String(T0 + H) }),
    ex({ execId: 'c', side: 'Sell', execPrice: '1200', execQty: '0.3', execTime: String(T0 + 2 * H), closedSize: '0.3' }),
    ex({ execId: 'd', execQty: '0.1', execPrice: '1000', execTime: String(T0 + 3 * H) }),
    ex({ execId: 'e', side: 'Sell', execPrice: '1100', execTime: String(T0 + 4 * H), closedSize: '0.1' }),
  ]
  it('нынешняя позиция говорит, сколько было до списка: доливка — не новая сделка', () => {
    const r = bybitOptionsToTrades(dca, [], T0 + 5 * H, 'bybit', new Map())
    expect(r.trades.map((t) => t.external_id)).toEqual([expect.stringContaining(':d')])
    expect([...r.tails.values()]).toEqual([T0 + 2 * H])
  })
  it('позиций биржа не дала — видно по closedSize: закрыли больше, чем набрали', () => {
    expect(bybitOptionsToTrades(dca, [], T0 + 5 * H).trades.map((t) => t.external_id)).toEqual([expect.stringContaining(':d')])
  })
  it('дошёл до экспирации бо́льшим размером — начало позиции раньше списка', () => {
    const sym = dca[0].symbol
    const r = bybitOptionsToTrades(dca.slice(0, 1), [{ symbol: sym, deliveryTime: T0 + 9 * H, deliveryPrice: '100000', position: '0.3' }], T0 + 10 * H)
    expect(r.trades).toEqual([])
    expect(r.tails.get(sym)).toBe(T0 + 9 * H)
  })
})

describe('fetchBybitOptions', () => {
  it('опционов нет — экспирации спрашивает одним запросом на 30 дней', async () => {
    const paths: string[] = []
    const call: BybitCall = async (path) => {
      paths.push(path)
      return { retCode: 0, retMsg: 'OK', result: { list: [], nextPageCursor: '' } }
    }
    const r = await fetchBybitOptions(call, 0, 10 * 86_400_000)
    expect(r.trades).toEqual([])
    expect(paths).toEqual(['/v5/position/list', '/v5/execution/list', '/v5/execution/list', '/v5/asset/delivery-record'])
  })

  it('экспирации не ответили — закрытые сделкой всё равно приходят', async () => {
    const call: BybitCall = async (path, params) => {
      if (path === '/v5/asset/delivery-record') return { retCode: 10005, retMsg: 'Permission denied', result: {} }
      expect(params.category).toBe('option')
      const list = Number(params.startTime) === 0
        ? [ex({ execId: 'a', execTime: '1000' }), ex({ execId: 'b', side: 'Sell', execPrice: '1100', execTime: '2000', closedSize: '0.1' })]
        : []
      return { retCode: 0, retMsg: 'OK', result: { list, nextPageCursor: '' } }
    }
    const r = await fetchBybitOptions(call, 0, 10 * 86_400_000)
    expect(r.trades).toHaveLength(1)
    expect(r.trades[0].pnl).toBe(9)
  })
})
