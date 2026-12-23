import { describe, expect, it } from 'vitest'
import { bybitClosedToTrade, bybitEntryTimes, checkBybitKey, fetchBybitTrades, fillBybitEntryTimes, findBybitEntryTimes, type BybitCall, type BybitClosedPnl } from './bybit'
import type { BybitExecution } from './bybitOptions'

const base: BybitClosedPnl = {
  symbol: 'BTCUSDT',
  orderId: 'abc-1',
  side: 'Sell',
  closedSize: '0.01',
  cumEntryValue: '600',
  avgEntryPrice: '60000',
  cumExitValue: '610',
  avgExitPrice: '61000',
  closedPnl: '9.4',
  leverage: '10',
  createdTime: '1730000000000',
  updatedTime: '1730000100000',
}

describe('bybitClosedToTrade', () => {
  it('Sell закрывает лонг; комиссии — разница между валовым PnL и PnL биржи', () => {
    const t = bybitClosedToTrade(base, 'linear')!
    expect(t).toMatchObject({ exchange: 'bybit', market_type: 'linear', symbol: 'BTCUSDT', side: 'long', entry_price: 60000, exit_price: 61000, size_usd: 600, leverage: 10, pnl: 9.4, external_id: 'o:abc-1' })
    expect(t.fee).toBeCloseTo(0.6)
    expect(t.funding).toBe(0)
    expect(t.exit_at).toBe(new Date(1730000100000).toISOString())
  })

  it('Buy закрывает шорт', () => {
    const t = bybitClosedToTrade({ ...base, side: 'Buy', avgExitPrice: '59000', closedPnl: '9.5' }, 'linear')!
    expect(t.side).toBe('short')
    expect(t.fee).toBeCloseTo(0.5)
  })

  it('отдельные комиссии: остаток до PnL — фандинг', () => {
    const t = bybitClosedToTrade({ ...base, openFee: '0.33', closeFee: '0.34', closedPnl: '9.0' }, 'linear')!
    expect(t.fee).toBeCloseTo(0.67)
    expect(t.funding).toBeCloseTo(-0.33)
  })

  it('неполная запись — пропуск', () => {
    expect(bybitClosedToTrade({ ...base, avgEntryPrice: '0' }, 'linear')).toBeNull()
    expect(bybitClosedToTrade({ ...base, closedPnl: '' }, 'linear')).toBeNull()
  })
})

describe('fetchBybitTrades', () => {
  it('окна по 7 дней, страницы по курсору, обе категории', async () => {
    const calls: Record<string, unknown>[] = []
    const call: BybitCall = async (_path, params) => {
      calls.push(params)
      if (params.category === 'linear' && params.startTime === 0 && !params.cursor)
        return { retCode: 0, retMsg: 'OK', result: { list: [base], nextPageCursor: 'next' } }
      if (params.cursor === 'next') return { retCode: 0, retMsg: 'OK', result: { list: [{ ...base, orderId: 'abc-2' }], nextPageCursor: '' } }
      return { retCode: 0, retMsg: 'OK', result: { list: [], nextPageCursor: '' } }
    }
    const trades = await fetchBybitTrades(call, 0, 10 * 86_400_000)
    expect(trades.map((t) => t.external_id).sort()).toEqual(['o:abc-1', 'o:abc-2'])
    // 2 окна × 2 категории + 1 страница
    expect(calls).toHaveLength(5)
    expect(calls.every((c) => Number(c.endTime) - Number(c.startTime) < 7 * 86_400_000)).toBe(true)
  })

  it('ошибка биржи — исключение с кодом', async () => {
    const call: BybitCall = async () => ({ retCode: 10003, retMsg: 'API key is invalid.', result: {} })
    await expect(fetchBybitTrades(call, 0, 1000)).rejects.toMatchObject({ code: 10003 })
  })
})

describe('checkBybitKey', () => {
  it('readOnly = 1 → только чтение', async () => {
    const call: BybitCall = async () => ({ retCode: 0, retMsg: 'OK', result: { readOnly: 1, expiredAt: '2027-01-01T00:00:00Z' } })
    expect(await checkBybitKey(call)).toMatchObject({ readOnly: true, expiresAt: '2027-01-01T00:00:00Z' })
  })
  it('ключ с правом торговли', async () => {
    const call: BybitCall = async () => ({ retCode: 0, retMsg: 'OK', result: { readOnly: 0 } })
    expect((await checkBybitKey(call)).readOnly).toBe(false)
  })
})

describe('bybitEntryTimes: время открытия позиции по исполнениям (20.12.2026)', () => {
  let n = 0
  const ex = (time: number, side: 'Buy' | 'Sell', qty: string, closed: string, orderId: string, over: Partial<BybitExecution> = {}): BybitExecution => ({
    symbol: 'BTCUSDT', side, execPrice: '100', execQty: qty, execTime: String(time), execId: `e${++n}`, orderId, closedSize: closed, execType: 'Trade', ...over,
  })

  it('лонг двумя покупками, закрыт одной продажей — вход = первая покупка', () => {
    const m = bybitEntryTimes([ex(1000, 'Buy', '1', '0', 'a'), ex(2000, 'Buy', '1', '0', 'b'), ex(5000, 'Sell', '2', '2', 'c')])
    expect(m.get('c')).toBe(1000)
  })

  it('частичные закрытия — у каждого вход позиции; после нуля новая позиция — свой вход', () => {
    const m = bybitEntryTimes([
      ex(1000, 'Buy', '2', '0', 'a'),
      ex(3000, 'Sell', '1', '1', 'p1'),
      ex(4000, 'Sell', '1', '1', 'p2'),
      ex(6000, 'Buy', '1', '0', 'b'),
      ex(9000, 'Sell', '1', '1', 'p3'),
    ])
    expect([m.get('p1'), m.get('p2'), m.get('p3')]).toEqual([1000, 1000, 6000])
  })

  it('разворот одним ордером: закрыл лонг и открыл шорт — шорт начался в этот момент', () => {
    const m = bybitEntryTimes([ex(1000, 'Buy', '1', '0', 'a'), ex(2000, 'Sell', '3', '1', 'flip'), ex(7000, 'Buy', '2', '2', 'cover')])
    expect(m.get('flip')).toBe(1000)
    expect(m.get('cover')).toBe(2000)
  })

  it('хедж: лонг и шорт одновременно — входы не путаются; фандинг не сделка', () => {
    const m = bybitEntryTimes([
      ex(1000, 'Buy', '1', '0', 'L'),
      ex(1500, 'Sell', '1', '0', 'S'),
      ex(1800, 'Sell', '1', '0', 'fund', { execType: 'Funding' }),
      ex(4000, 'Buy', '1', '1', 'closeS'),
      ex(5000, 'Sell', '1', '1', 'closeL'),
    ])
    expect(m.get('closeS')).toBe(1500)
    expect(m.get('closeL')).toBe(1000)
  })

  it('позиция открыта раньше окна — входа не знаем, номера в ответе нет', () => {
    const m = bybitEntryTimes([ex(5000, 'Sell', '1', '1', 'x')])
    expect(m.has('x')).toBe(false)
  })

  it('видно только докупку (закрыли больше, чем набрали) — это не вход: номеров нет ни у одного закрытия', () => {
    const m = bybitEntryTimes([ex(1000, 'Buy', '1', '0', 'add'), ex(2000, 'Sell', '1', '1', 'p1'), ex(3000, 'Buy', '1', '0', 'add2'), ex(4000, 'Sell', '5', '5', 'p2')])
    // p1 закрыл ровно докупку — на вид обычная позиция; p2 закрыл 5 при видимой 1
    expect(m.has('p2')).toBe(false)
    const part = bybitEntryTimes([ex(1000, 'Buy', '2', '0', 'add'), ex(2000, 'Sell', '1', '1', 'x1'), ex(3000, 'Sell', '4', '4', 'x2')])
    expect([part.has('x1'), part.has('x2')]).toEqual([false, false])
  })

  it('ликвидация без closedSize — закрытие, а не новая позиция', () => {
    const m = bybitEntryTimes([ex(1000, 'Buy', '3', '0', 'a'), ex(9000, 'Sell', '3', '', 'liq', { execType: 'BustTrade' })])
    expect(m.get('liq')).toBe(1000)
  })

  describe('findBybitEntryTimes: долгие позиции, поиск до полугода назад (21.12.2026)', () => {
    const D = 86_400_000
    const exit = 1_790_000_000_000
    const now = exit + 30 * D
    const q = (id: string, symbol: string, at = exit) => ({ external_id: `o:${id}`, symbol, market_type: 'linear', exit_at: new Date(at).toISOString() })
    const api = (list: BybitExecution[], bad?: string) => {
      const asked: { symbol: string; from: number; to: number }[] = []
      const call: BybitCall = async (_path, p) => {
        const [symbol, from, to] = [String(p.symbol), Number(p.startTime), Number(p.endTime)]
        asked.push({ symbol, from, to })
        if (symbol === bad) return { retCode: 10001, retMsg: 'symbol invalid', result: {} }
        return { retCode: 0, retMsg: 'OK', result: { list: list.filter((e) => e.symbol === symbol && Number(e.execTime) >= from && Number(e.execTime) <= to), nextPageCursor: '' } }
      }
      return { call, asked }
    }

    it('вход 60 дней назад, по дороге докупка — берём первый вход; нашли — дальше не листаем', async () => {
      const { call, asked } = api([
        ex(exit - 60 * D, 'Buy', '2', '0', 'open', { symbol: 'VVVUSDT' }),
        ex(exit - 10 * D, 'Buy', '1', '0', 'add', { symbol: 'VVVUSDT' }),
        ex(exit, 'Sell', '3', '3', 'v', { symbol: 'VVVUSDT' }),
      ])
      const m = await findBybitEntryTimes(call, [q('v', 'VVVUSDT')], now)
      expect(m.get('o:v')).toBe(exit - 60 * D)
      expect(asked.every((a) => a.to - a.from < 7 * D)).toBe(true)
      expect(Math.min(...asked.map((a) => a.from))).toBeGreaterThan(exit - 90 * D)
    })

    it('вход старше полугода — не находим и дальше полугода не спрашиваем; ошибка по одной паре другим не мешает', async () => {
      const { call, asked } = api(
        [
          ex(exit - 200 * D, 'Buy', '1', '0', 'o', { symbol: 'OLDUSDT' }),
          ex(exit, 'Sell', '1', '1', 'old', { symbol: 'OLDUSDT' }),
          ex(exit - 40 * D, 'Sell', '1', '0', 'o2', { symbol: 'ZROUSDT' }),
          ex(exit - D, 'Buy', '1', '1', 'z', { symbol: 'ZROUSDT' }),
        ],
        'BADUSDT',
      )
      const m = await findBybitEntryTimes(call, [q('bad', 'BADUSDT', exit + D), q('old', 'OLDUSDT'), q('z', 'ZROUSDT', exit - D)], now)
      expect([...m]).toEqual([['o:z', exit - 40 * D]])
      expect(Math.min(...asked.filter((a) => a.symbol === 'OLDUSDT').map((a) => a.from))).toBe(exit - 180 * D)
    })
  })

  it('fillBybitEntryTimes: сделка closed-pnl получает вход из исполнений, вход раньше выхода', async () => {
    const close = 1730000000000
    const trade = bybitClosedToTrade(
      { symbol: 'BTCUSDT', orderId: 'ord1', side: 'Sell', closedSize: '1', cumEntryValue: '100', avgEntryPrice: '100', cumExitValue: '110', avgExitPrice: '110', closedPnl: '10', leverage: '1', createdTime: String(close), updatedTime: String(close) },
      'linear',
    )!
    const call: BybitCall = async (path, params) => {
      const hit = path === '/v5/execution/list' && params.category === 'linear' && Number(params.startTime) <= close - 3_600_000 && Number(params.endTime) >= close
      return { retCode: 0, retMsg: 'OK', result: { list: hit ? [ex(close - 3_600_000, 'Buy', '1', '0', 'open1'), ex(close, 'Sell', '1', '1', 'ord1')] : [], nextPageCursor: '' } }
    }
    expect(await fillBybitEntryTimes(call, [trade], close - 86_400_000, close + 1000)).toBe(1)
    expect(trade.entry_at).toBe(new Date(close - 3_600_000).toISOString())
    expect(trade.exit_at).toBe(new Date(close).toISOString())
  })
  it('видно только докупку: средняя цена не сходится с ценой Bybit — вход не ставим, а ищем раньше', async () => {
    const close = 1730000000000
    const H = 3_600_000
    // купил 1 по 100, докупил 1 по 120 (средняя 110), закрыл половину — сами исполнения начинаются с докупки
    const mk = () =>
      bybitClosedToTrade(
        { symbol: 'BTCUSDT', orderId: 'ord1', side: 'Sell', closedSize: '1', cumEntryValue: '110', avgEntryPrice: '110', cumExitValue: '130', avgExitPrice: '130', closedPnl: '20', leverage: '1', createdTime: String(close), updatedTime: String(close) },
        'linear',
      )!
    const at = (t: number, side: 'Buy' | 'Sell', qty: string, price: string, closed: string, order: string) => ({ ...ex(t, side, qty, closed, order), execPrice: price })
    const all = [at(close - 20 * 24 * H, 'Buy', '1', '100', '0', 'open1'), at(close - H, 'Buy', '1', '120', '0', 'dca'), at(close, 'Sell', '1', '130', '1', 'ord1')]
    const call: BybitCall = async (path, q) => ({
      retCode: 0, retMsg: 'OK',
      result: { list: path === '/v5/execution/list' && q.category === 'linear' ? all.filter((e) => Number(e.execTime) >= Number(q.startTime) && Number(e.execTime) <= Number(q.endTime)).reverse() : [], nextPageCursor: '' },
    })
    const t = mk()
    expect(await fillBybitEntryTimes(call, [t], close - 10 * H, close + 1000, true)).toBe(0)
    expect(t.entry_at).toBe(t.exit_at)
    const found = await findBybitEntryTimes(call, [t as never], close + 1000)
    expect(found.get(t.external_id)).toBe(close - 20 * 24 * H)
  })
})
