import { describe, expect, it } from 'vitest'
import { lateTrades, type ApiTrade } from './lateTrades'

const conn = [{ exchange: 'bybit', created_at: '2026-11-03T10:00:00Z' }]
const tr = (exit: string, written: string, over: Partial<ApiTrade> = {}): ApiTrade => ({ exchange: 'bybit', market_type: 'linear', exit_at: exit, pnl: 10, created_at: written, ...over })
const spot = (exit: string, pnl: number, written = '2026-12-24T16:35:20Z') => tr(exit, written, { market_type: 'spot', pnl })

describe('старые сделки, записанные сегодня', () => {
  it('случай владельца: спот за январь — сентябрь пришёл 24 декабря, после фьючерсов за 23 декабря', () => {
    const list = [spot('2025-01-06T22:16:00Z', -22.1), spot('2026-06-16T12:35:35Z', 900.81), spot('2026-09-09T10:26:51Z', 30.92)]
    const late = lateTrades(list, { bybit: '2026-12-23T01:17:37Z' }, conn)!
    expect(late.count).toBe(3)
    expect(late.until).toBe('2026-12-24T16:35:20Z')
    expect(late.groups).toEqual([{ exchange: 'bybit', market: 'spot', count: 3, pnl: expect.closeTo(909.63, 6), from: '2025-01-06T22:16:00Z', to: '2026-09-09T10:26:51Z' }])
  })

  it('обычные новые сделки — не старые, даже если сайт неделю не открывали', () => {
    const list = [tr('2026-12-18T10:00:00Z', '2026-12-24T09:00:00Z'), tr('2026-12-23T10:00:00Z', '2026-12-24T09:00:00Z')]
    expect(lateTrades(list, { bybit: '2026-12-17T10:00:00Z' }, conn)).toBeNull()
  })

  it('соседние по времени закрытия (биржа отдала с задержкой) — не старые', () => {
    expect(lateTrades([tr('2026-12-23T00:00:00Z', '2026-12-23T09:00:00Z')], { bybit: '2026-12-23T08:00:00Z' }, conn)).toBeNull()
  })

  it('первая загрузка истории после подключения — не старые', () => {
    const list = [tr('2026-08-01T10:00:00Z', '2026-11-03T10:01:00Z'), tr('2026-11-01T10:00:00Z', '2026-11-03T12:30:00Z'), tr('2026-08-02T10:00:00Z', '2026-11-03T14:30:00Z')]
    expect(lateTrades(list, {}, conn)).toBeNull()
  })

  it('до подключения закрыто, записано позже первых суток — старое, хотя других сделок с биржи нет', () => {
    expect(lateTrades([spot('2026-09-09T10:26:51Z', 30.92)], {}, conn)!.count).toBe(1)
  })

  it('более поздняя сделка записана в той же выборке, но раньше: рядом с ней новая сделка в «старые» не попадает', () => {
    const list = [tr('2026-12-22T21:54:00Z', '2026-12-22T22:03:00Z'), spot('2026-11-20T10:00:00Z', 5), tr('2026-12-24T15:00:00Z', '2026-12-24T16:35:20Z')]
    const late = lateTrades(list, {}, conn)!
    expect(late.groups).toHaveLength(1)
    expect(late.groups[0]).toMatchObject({ market: 'spot', count: 1, pnl: 5 })
  })

  it('пачки одной загрузки друг друга старыми не делают', () => {
    const list = [tr('2026-12-20T10:00:00Z', '2026-12-24T16:00:00Z'), tr('2026-12-10T10:00:00Z', '2026-12-24T16:00:05Z')]
    expect(lateTrades(list, { bybit: '2026-12-09T10:00:00Z' }, conn)).toBeNull()
  })

  it('биржу отключили — молчим; другая биржа не в счёт', () => {
    expect(lateTrades([spot('2025-01-06T22:16:00Z', 1)], { bybit: '2026-12-23T01:17:37Z' }, [])).toBeNull()
    expect(lateTrades([tr('2026-12-10T10:00:00Z', '2026-12-24T16:00:00Z', { exchange: 'okx' })], { bybit: '2026-12-23T01:17:37Z' }, [{ exchange: 'okx', created_at: '2026-11-01T00:00:00Z' }])).toBeNull()
  })
})
