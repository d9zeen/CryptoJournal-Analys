import { describe, expect, it } from 'vitest'
import { syncNews, type ApiTrade } from './syncNews'

const conn = [{ exchange: 'bybit', created_at: '2026-11-03T10:00:00Z' }]
let n = 0
const tr = (exit: string, written: string, over: Partial<ApiTrade> = {}): ApiTrade => ({ id: `t${++n}`, symbol: 'BTCUSDT', title: null, side: 'long', exchange: 'bybit', market_type: 'linear', exit_at: exit, pnl: 10, created_at: written, ...over })
const spot = (exit: string, pnl: number, written = '2026-12-24T16:35:20Z') => tr(exit, written, { market_type: 'spot', pnl })

const AGES = '2020-01-01T00:00:00Z'
type Conns = Parameters<typeof syncNews>[2]
const news = (list: ApiTrade[], last: Record<string, string>, conns: Conns = conn, fresh: string | null = AGES, late = AGES) => syncNews(list, last, conns, { late, fresh })
const lateTrades = (list: ApiTrade[], last: Record<string, string>, conns: Conns) => news(list, last, conns).late
const freshPnl = (list: ApiTrade[], last: Record<string, string>, conns: Conns = conn, seen: string | null = AGES) => news(list, last, conns, seen).fresh?.trades.map((t) => t.pnl) ?? null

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

describe('новые сделки с биржи', () => {
  it('закрытая только что — новая; последние закрытые первыми, until — последняя запись', () => {
    const list = [tr('2026-12-24T10:00:00Z', '2026-12-24T10:15:00Z', { pnl: 1 }), tr('2026-12-24T14:00:00Z', '2026-12-24T14:10:00Z', { pnl: 2 })]
    const r = news(list, { bybit: '2026-12-23T01:17:37Z' })
    expect(r.late).toBeNull()
    expect(r.fresh!.trades.map((t) => t.pnl)).toEqual([2, 1])
    expect(r.fresh!.until).toBe('2026-12-24T14:10:00Z')
  })

  it('сайт неделю был закрыт — всё закрытое за это время новое', () => {
    expect(freshPnl([tr('2026-12-18T10:00:00Z', '2026-12-24T09:00:00Z', { pnl: 1 }), tr('2026-12-23T10:00:00Z', '2026-12-24T09:00:00Z', { pnl: 2 })], { bybit: '2026-12-17T10:00:00Z' })).toEqual([2, 1])
  })

  it('старые и новая одной синхронизацией — каждая в своей части', () => {
    const r = news([spot('2026-06-16T12:35:35Z', 900.81), tr('2026-12-24T16:00:00Z', '2026-12-24T16:35:20Z', { pnl: 5 })], { bybit: '2026-12-23T01:17:37Z' })
    expect(r.late!.count).toBe(1)
    expect(r.fresh!.trades.map((t) => t.pnl)).toEqual([5])
  })

  it('уже видел — не показываем; отметки ещё нет (первый раз в этом браузере) — тоже', () => {
    const list = [tr('2026-12-24T10:00:00Z', '2026-12-24T10:15:00Z', { pnl: 1 }), tr('2026-12-24T14:00:00Z', '2026-12-24T14:10:00Z', { pnl: 2 })]
    expect(freshPnl(list, {}, conn, '2026-12-24T10:15:00Z')).toEqual([2])
    expect(freshPnl(list, {}, conn, '2026-12-24T14:10:00Z')).toBeNull()
    expect(freshPnl(list, {}, conn, null)).toBeNull()
  })

  it('отметки у старых и новых свои: старые закрыли — новая всё равно видна', () => {
    const list = [spot('2026-06-16T12:35:35Z', 900.81), tr('2026-12-24T16:00:00Z', '2026-12-24T16:35:20Z', { pnl: 5 })]
    const r = news(list, { bybit: '2026-12-23T01:17:37Z' }, conn, AGES, '2026-12-24T16:35:20Z')
    expect(r.late).toBeNull()
    expect(r.fresh!.trades).toHaveLength(1)
  })

  it('биржу подключили только что: история — не новость, закрытая после подключения — новая', () => {
    expect(freshPnl([tr('2026-11-03T09:59:00Z', '2026-11-03T10:01:00Z', { pnl: 1 }), tr('2026-11-03T12:00:00Z', '2026-11-03T12:10:00Z', { pnl: 2 })], {})).toEqual([2])
  })

  it('второй счёт той же биржи: его история — не новость', () => {
    const two = [...conn, { exchange: 'bybit', created_at: '2026-12-24T12:00:00Z' }]
    expect(news([tr('2026-12-20T10:00:00Z', '2026-12-24T12:01:00Z')], { bybit: '2026-12-23T01:17:37Z' }, two)).toEqual({ late: null, fresh: null })
  })

  it('биржу отключили и подключили снова: записанное раньше — ни старое, ни новое', () => {
    const again = [{ exchange: 'bybit', created_at: '2026-12-24T12:00:00Z' }]
    expect(news([tr('2026-12-24T10:00:00Z', '2026-12-24T10:15:00Z')], {}, again)).toEqual({ late: null, fresh: null })
  })
})
