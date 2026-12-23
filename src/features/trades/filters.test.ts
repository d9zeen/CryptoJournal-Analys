import { describe, expect, it } from 'vitest'
import { applyFilters, EMPTY_FILTERS } from './filters'
import type { TradeWithTags } from '@/types/db'

const base = { exchange: 'bybit', side: 'long', exit_at: '2026-11-01T10:00:00Z', setup_id: 's1', symbol: 'BTCUSDT', trade_mistakes: [] }
const trades = [
  { ...base, id: '1' },
  { ...base, id: '2', side: 'short', exchange: 'okx', symbol: 'ETHUSDT', trade_mistakes: [{ tag_id: 'fomo' }] },
  { ...base, id: '3', exit_at: null, setup_id: null },
] as unknown as TradeWithTags[]
const ids = (f: Partial<typeof EMPTY_FILTERS>) => applyFilters(trades, { ...EMPTY_FILTERS, ...f }).map((t) => t.id)

describe('applyFilters', () => {
  it('без фильтров — всё', () => expect(ids({})).toEqual(['1', '2', '3']))
  it('по бирже', () => expect(ids({ exchange: 'okx' })).toEqual(['2']))
  it('по направлению', () => expect(ids({ side: 'long' })).toEqual(['1', '3']))
  it('открытые / закрытые', () => {
    expect(ids({ status: 'open' })).toEqual(['3'])
    expect(ids({ status: 'closed' })).toEqual(['1', '2'])
  })
  it('по сетапу и тегу ошибки', () => {
    expect(ids({ setupId: 's1' })).toEqual(['1', '2'])
    expect(ids({ tagId: 'fomo' })).toEqual(['2'])
  })
  it('по паре без учёта регистра', () => expect(ids({ symbol: 'eth' })).toEqual(['2']))
})

import { DEFAULT_SORT, durationMs, fromParams, hiddenFiltersCount, sortTrades, toParams } from './filters'
const mk = (id: string, over: Record<string, unknown>) =>
  ({ id, exchange: 'bybit', side: 'long', entry_at: '2026-11-01T10:00:00Z', exit_at: '2026-11-01T11:00:00Z', setup_id: null, emotion_id: null,
     symbol: 'BTCUSDT', title: null, size_usd: 100, pnl: 0, r_multiple: null, trade_mistakes: [], ...over }) as unknown as TradeWithTags

describe('быстрые фильтры и адрес', () => {
  const list = [mk('w', { pnl: 50, emotion_id: 'calm' }), mk('l', { pnl: -20 }), mk('o', { pnl: null, exit_at: null })]
  it('плюс / минус — по PnL, открытые не попадают; эмоция', () => {
    expect(applyFilters(list, { ...EMPTY_FILTERS, result: 'win' }).map((t) => t.id)).toEqual(['w'])
    expect(applyFilters(list, { ...EMPTY_FILTERS, result: 'loss' }).map((t) => t.id)).toEqual(['l'])
    expect(applyFilters(list, { ...EMPTY_FILTERS, emotionId: 'calm' }).map((t) => t.id)).toEqual(['w'])
  })
  it('в адрес и обратно; число скрытых фильтров', () => {
    const f = { ...EMPTY_FILTERS, side: 'long' as const, result: 'win' as const, setupId: 's1', tagId: 'fomo', symbol: 'btc' }
    const p = toParams(new URLSearchParams('day=2026-11-04'), f, { key: 'pnl', dir: 'asc' })
    expect(p.toString()).toBe('day=2026-11-04&side=long&result=win&setup=s1&mistake=fomo&q=btc&sort=pnl&dir=asc')
    expect(fromParams(p)).toEqual({ filters: f, sort: { key: 'pnl', dir: 'asc' } })
    expect(hiddenFiltersCount(f)).toBe(1)
    // по умолчанию в адресе ничего лишнего; мусор в адресе — игнорируется
    expect(toParams(new URLSearchParams(), EMPTY_FILTERS, DEFAULT_SORT).toString()).toBe('')
    expect(fromParams(new URLSearchParams('side=up&sort=hack'))).toEqual({ filters: EMPTY_FILTERS, sort: DEFAULT_SORT })
  })
})

describe('sortTrades', () => {
  const list = [
    mk('a', { pnl: 10, entry_at: '2026-11-01T10:00:00Z', symbol: 'ETHUSDT', size_usd: 300 }),
    mk('b', { pnl: -50, entry_at: '2026-11-03T10:00:00Z', exit_at: '2026-11-03T10:10:00Z', symbol: 'BTCUSDT', size_usd: 100, r_multiple: -1 }),
    mk('c', { pnl: null, exit_at: null, entry_at: '2026-11-02T10:00:00Z', symbol: 'SOLUSDT', size_usd: 200 }),
    mk('d', { pnl: 90, entry_at: '2026-11-04T10:00:00Z', exit_at: '2026-11-04T14:12:00Z', symbol: 'ADAUSDT', size_usd: 50, r_multiple: 2 }),
  ]
  const ids = (key: Parameters<typeof sortTrades>[1]['key'], dir: 'asc' | 'desc') => sortTrades(list, { key, dir }).map((t) => t.id)
  it('по умолчанию — дата, новые сверху', () => expect(ids('date', 'desc')).toEqual(['d', 'b', 'c', 'a']))
  it('дата сделки — закрытие: открытая раньше, но закрытая позже — выше', () => {
    const late = mk('late', { entry_at: '2026-10-01T10:00:00Z', exit_at: '2026-11-05T10:00:00Z' })
    expect(sortTrades([...list, late], DEFAULT_SORT).map((t) => t.id)).toEqual(['late', 'd', 'b', 'c', 'a'])
  })
  it('PnL: по убыванию и возрастанию, открытая — в конце всегда', () => {
    expect(ids('pnl', 'desc')).toEqual(['d', 'a', 'b', 'c'])
    expect(ids('pnl', 'asc')).toEqual(['b', 'a', 'd', 'c'])
  })
  it('пара, размер, R, «в сделке»', () => {
    expect(ids('symbol', 'asc')).toEqual(['d', 'b', 'a', 'c'])
    expect(ids('size', 'desc')).toEqual(['a', 'c', 'b', 'd'])
    expect(ids('r', 'desc')).toEqual(['d', 'b', 'c', 'a'])
    expect(ids('duration', 'desc')).toEqual(['d', 'a', 'b', 'c'])
  })
  it('durationMs: открытая — null', () => {
    expect(durationMs(list[3])).toBe((4 * 60 + 12) * 60_000)
    expect(durationMs(list[2])).toBeNull()
    expect(durationMs({ entry_at: '2026-11-03T10:00:00Z', exit_at: '2026-11-01T11:00:00Z' })).toBeNull() // выход раньше входа
  })
  it('durationMs: время открытия неизвестно (Bybit по API: открытие = закрытие) — null, а не «< 1 мин»', () => {
    expect(durationMs({ entry_at: '2026-11-05T15:35:18Z', exit_at: '2026-11-05T15:35:18Z' })).toBeNull()
    expect(durationMs({ entry_at: '2026-11-05T15:35:00Z', exit_at: '2026-11-05T15:35:30Z' })).toBe(30_000)
  })
})

import { hasActiveFilters, marketTabOf } from './filters'
describe('вкладки рынка', () => {
  const m = [
    mk('lin', { market_type: 'linear' }),
    mk('inv', { market_type: 'inverse' }),
    mk('opt', { market_type: 'option', symbol: 'BTC-26DEC26-100000-C' }),
    mk('spot', { market_type: 'spot' }),
    mk('pm', { market_type: 'prediction' }),
  ]
  const pick = (market: typeof EMPTY_FILTERS.market) => applyFilters(m, { ...EMPTY_FILTERS, market }).map((t) => t.id)
  it('фьючерсы = USDT-фьючерсы + Coin-M; опционы, спот, предсказания — отдельно', () => {
    expect(marketTabOf('inverse')).toBe('futures')
    expect(pick('futures')).toEqual(['lin', 'inv'])
    expect(pick('option')).toEqual(['opt'])
    expect(pick('spot')).toEqual(['spot'])
    expect(pick('prediction')).toEqual(['pm'])
    expect(pick('')).toHaveLength(5)
  })
  it('в адресе ?market=option; неизвестное — все; вкладка не считается фильтром для «Сбросить»', () => {
    const p = toParams(new URLSearchParams(), { ...EMPTY_FILTERS, market: 'option' }, DEFAULT_SORT)
    expect(p.get('market')).toBe('option')
    expect(fromParams(p).filters.market).toBe('option')
    expect(fromParams(new URLSearchParams('market=bonds')).filters.market).toBe('')
    expect(hasActiveFilters({ ...EMPTY_FILTERS, market: 'spot' })).toBe(false)
    expect(hiddenFiltersCount({ ...EMPTY_FILTERS, market: 'spot' })).toBe(0)
  })
})

describe('фильтр «Плюс / Минус» и безубыток (0039)', () => {
  const rows = [
    { ...base, id: 'w', pnl: 10 },
    { ...base, id: 'l', pnl: -10 },
    { ...base, id: 'e', pnl: 2, even: true },
  ] as unknown as TradeWithTags[]
  it('сделка в безубыток не попадает ни в плюс, ни в минус', () => {
    expect(applyFilters(rows, { ...EMPTY_FILTERS, result: 'win' }).map((t) => t.id)).toEqual(['w'])
    expect(applyFilters(rows, { ...EMPTY_FILTERS, result: 'loss' }).map((t) => t.id)).toEqual(['l'])
  })
})

import { fromView, sameView, viewQuery } from './filters'
describe('наборы фильтров (0049)', () => {
  const sort = { key: 'pnl', dir: 'asc' } as const
  it('вид → строка → тот же вид; ничего не включено — пустая строка', () => {
    const f = { ...EMPTY_FILTERS, side: 'short' as const, result: 'loss' as const, symbol: ' SOL ', market: 'futures' as const, setupId: 's1' }
    const q = viewQuery(f, sort)
    expect(fromView(q, { setupId: [{ id: 's1' }], tagId: [], emotionId: [] })).toEqual({ filters: { ...f, symbol: 'SOL' }, sort })
    expect(viewQuery(EMPTY_FILTERS, DEFAULT_SORT)).toBe('')
  })
  it('один и тот же вид — без оглядки на порядок, регистр пары и незнакомое', () => {
    expect(sameView('side=long&q=btc', 'q=BTC&side=long&day=2026-12-01')).toBe(true)
    expect(sameView('side=long', 'side=long&sort=pnl&dir=asc')).toBe(false)
  })
  it('сетап удалили — набор без него; списки ещё не загрузились — ничего не выкидываем', () => {
    expect(fromView('setup=gone&side=long', { setupId: [], tagId: [], emotionId: [] }).filters).toEqual({ ...EMPTY_FILTERS, side: 'long' })
    expect(fromView('setup=s1', { setupId: undefined, tagId: undefined, emotionId: undefined }).filters.setupId).toBe('s1')
  })
})
