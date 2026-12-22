import { describe, expect, it } from 'vitest'
import { fetchHlFills, hlFillsToTrades, hlSymbol, type HlFill } from './hyperliquid'

const f = (p: Partial<HlFill>): HlFill => ({ coin: 'BTC', px: '60000', sz: '0.1', side: 'B', time: 1, dir: 'Open Long', fee: '1.2', feeToken: 'USDC', oid: 1, tid: 1, ...p })

describe('hyperliquid', () => {
  it('символы', () => {
    expect(hlSymbol('BTC')).toBe('BTCUSDC')
    expect(hlSymbol('kPEPE')).toBe('KPEPEUSDC')
    expect(hlSymbol('xyz:TSLA')).toBe('XYZ-TSLAUSDC')
  })

  it('открытие + закрытие → одна сделка; курсор после последнего исполнения', () => {
    const fills = [
      f({ time: 1_000, oid: 1, tid: 1 }),
      f({ time: 2_000, oid: 2, tid: 2, side: 'A', px: '61000', dir: 'Close Long' }),
    ]
    const { trades, cursor } = hlFillsToTrades(fills)
    expect(trades).toHaveLength(1)
    expect(trades[0]).toMatchObject({ exchange: 'hyperliquid', symbol: 'BTCUSDC', side: 'long', entry_price: 60000, exit_price: 61000 })
    expect(trades[0].pnl).toBeCloseTo(100 - 2.4)
    expect(cursor).toBe(2_001)
  })

  it('незакрытая позиция: курсор — с её первого исполнения', () => {
    const fills = [
      f({ time: 1_000, oid: 1, tid: 1 }),
      f({ time: 2_000, oid: 2, tid: 2, side: 'A', px: '61000', dir: 'Close Long' }),
      f({ coin: 'ETH', px: '3000', sz: '1', side: 'A', time: 3_000, oid: 3, tid: 3, dir: 'Open Short' }),
    ]
    const { trades, cursor } = hlFillsToTrades(fills)
    expect(trades).toHaveLength(1)
    expect(cursor).toBe(3_000)
  })

  it('закрытие позиции, открытой до периода, пропускается', () => {
    const fills = [
      f({ time: 500, oid: 9, tid: 9, side: 'A', dir: 'Close Long', startPosition: '0.1' }),
      f({ time: 1_000, oid: 1, tid: 1, startPosition: '0' }),
      f({ time: 2_000, oid: 2, tid: 2, side: 'A', px: '61000', dir: 'Close Long', startPosition: '0.1' }),
    ]
    const { trades, cursor } = hlFillsToTrades(fills)
    expect(trades).toHaveLength(1)
    expect(cursor).toBe(2_001)
  })

  it('спот пропускается', () => {
    const { trades, cursor } = hlFillsToTrades([f({ coin: '@107', dir: 'Buy' }), f({ coin: 'PURR/USDC', dir: 'Sell', side: 'A' })])
    expect(trades).toHaveLength(0)
    expect(cursor).toBeNull()
  })

  it('загрузка страницами по 2000', async () => {
    const bodies: { startTime: number }[] = []
    const fake = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      bodies.push(body)
      const n = bodies.length === 1 ? 2000 : 5
      return new Response(JSON.stringify(Array.from({ length: n }, (_, i) => f({ time: body.startTime + i, tid: body.startTime + i }))))
    }) as typeof fetch
    const all = await fetchHlFills('0xabc', 100, fake)
    // вторая страница начинается с последней миллисекунды первой (её остальные исполнения могли не влезть), повтор отсеян
    expect(bodies[1].startTime).toBe(100 + 1999)
    expect(all).toHaveLength(2004)
  })

  it('принудительное закрытие (ADL) закрывает позицию, следующие сделки не склеиваются (21.12.2026)', () => {
    const row = (time: number, side: 'A' | 'B', dir: string, px: string, startPosition: string) => f({ time, tid: time, oid: time, side, dir, px, sz: '1', fee: '0', startPosition })
    const { trades } = hlFillsToTrades([
      row(1000, 'B', 'Open Long', '100', '0'),
      row(2000, 'A', 'Auto-Deleveraging', '120', '1'),
      row(3000, 'A', 'Open Short', '130', '0'),
      row(4000, 'B', 'Close Short', '125', '-1'),
      row(5000, 'B', 'Open Long', '100', '0'),
      row(6000, 'A', 'Close Long', '105', '1'),
    ])
    expect(trades.map((t) => [t.side, t.entry_price, t.exit_price, t.pnl])).toEqual([['long', 100, 120, 20], ['short', 130, 125, 5], ['long', 100, 105, 5]])
  })

  it('закрытие до нас не дошло (биржа говорит: позиции уже нет) — выбрасываем только эту позицию', () => {
    const row = (time: number, side: 'A' | 'B', px: string, startPosition: string) => f({ time, tid: time, oid: time, side, px, sz: '1', fee: '0', startPosition })
    const { trades, cursor } = hlFillsToTrades([row(1000, 'B', '100', '0'), row(3000, 'B', '200', '0'), row(4000, 'A', '210', '1')])
    expect(trades.map((t) => [t.entry_price, t.exit_price])).toEqual([[200, 210]])
    expect(cursor).toBe(4001)
  })

  it('переворот делит комиссию; в одной миллисекунде порядок — по размеру позиции, а не по tid', () => {
    const { trades } = hlFillsToTrades([
      f({ time: 1000, tid: 9, oid: 1, side: 'B', px: '100', sz: '1', fee: '0', startPosition: '0' }),
      f({ time: 1000, tid: 2, oid: 1, side: 'B', px: '102', sz: '1', fee: '0', startPosition: '1' }),
      f({ time: 2000, tid: 3, oid: 2, side: 'A', px: '110', sz: '3', fee: '3', startPosition: '2', dir: 'Long > Short' }),
      f({ time: 3000, tid: 4, oid: 3, side: 'B', px: '105', sz: '1', fee: '0', startPosition: '-1', dir: 'Close Short' }),
    ])
    expect(trades.map((t) => [t.side, t.entry_price, t.exit_price, t.fee])).toEqual([['long', 101, 110, 2], ['short', 110, 105, 1]])
  })

  it('одна миллисекунда, размер повторяется (0 → −2 → −5 → −2 → 0) — позиция собирается целиком при любом порядке tid', () => {
    const row = (tid: number, side: 'A' | 'B', sz: string, startPosition: string) => f({ time: 1000, tid, oid: tid, side, px: side === 'A' ? '110' : '100', sz, fee: '0', startPosition })
    for (const [a, b, c, d] of [[1, 2, 3, 4], [4, 3, 2, 1], [3, 4, 1, 2], [2, 4, 3, 1]]) {
      const { trades } = hlFillsToTrades([row(a, 'A', '2', '0'), row(b, 'A', '3', '-2'), row(c, 'B', '3', '-5'), row(d, 'B', '2', '-2')])
      expect(trades.map((t) => [t.side, t.pnl])).toEqual([['short', 50]])
    }
  })

  it('синхронизация между переворотом и закрытием: шорт не пропадает, id — как при загрузке целиком', () => {
    const fills = [
      f({ time: 1000, tid: 1, oid: 1, side: 'B', px: '100', sz: '1', fee: '0', startPosition: '0' }),
      f({ time: 2000, tid: 2, oid: 2, side: 'A', px: '110', sz: '5', fee: '5', startPosition: '1', dir: 'Long > Short' }),
      f({ time: 3000, tid: 3, oid: 3, side: 'B', px: '105', sz: '4', fee: '0', startPosition: '-4', dir: 'Close Short' }),
    ]
    const whole = hlFillsToTrades(fills).trades
    const first = hlFillsToTrades(fills.slice(0, 2))
    expect(first.trades).toEqual([whole.find((t) => t.side === 'long')])
    const rest = hlFillsToTrades(fills.filter((x) => x.time >= first.cursor!)).trades
    expect(rest).toEqual([whole.find((t) => t.side === 'short')])
    expect(rest[0]).toMatchObject({ entry_price: 110, exit_price: 105, fee: 4, pnl: 16 })
  })
})
