import { describe, expect, it } from 'vitest'
import { buildTrade, changedFields, computeDerived, emptyForm, mergeFresh, normalizeSymbol, type FormState } from './formLogic'

const base = { id: 'id-1', screenshot_path: null }
const valid = (over: Partial<FormState> = {}) =>
  emptyForm({
    symbol: 'btcusdt',
    entryAt: '2026-11-01T10:00',
    exitAt: '2026-11-01T12:00',
    entryPrice: '60000',
    exitPrice: '61 000',
    sizeUsd: '6000',
    leverage: '10',
    stopLoss: '59000',
    fee: '6',
    funding: '-1',
    ...over,
  })

describe('buildTrade', () => {
  it('закрытая сделка: считает PnL и R', () => {
    const { trade, errors } = buildTrade(valid(), base)
    expect(errors).toEqual({})
    expect(trade!.symbol).toBe('BTCUSDT')
    expect(trade!.pnl).toBeCloseTo(93)
    expect(trade!.r_multiple).toBeCloseTo(0.93)
    expect(trade!.pnl_manual).toBe(false)
  })
  it('открытая сделка: без выхода и без PnL', () => {
    const { trade } = buildTrade(valid({ isClosed: false, exitPrice: '' }), base)
    expect(trade!.exit_at).toBeNull()
    expect(trade!.exit_price).toBeNull()
    expect(trade!.pnl).toBeNull()
    expect(trade!.r_multiple).toBeNull()
  })
  it('ручной PnL перекрывает расчёт, R считается от него', () => {
    const { trade } = buildTrade(valid({ pnlManual: true, pnl: '150' }), base)
    expect(trade!.pnl).toBe(150)
    expect(trade!.pnl_manual).toBe(true)
    expect(trade!.r_multiple).toBeCloseTo(1.5)
  })
  it('спот: принудительно long и плечо 1', () => {
    const { trade } = buildTrade(valid({ marketType: 'spot', side: 'short', leverage: '20' }), base)
    expect(trade!.side).toBe('long')
    expect(trade!.leverage).toBe(1)
  })
  it('ошибки обязательных полей', () => {
    const { trade, errors } = buildTrade(emptyForm({ symbol: '', entryPrice: '', sizeUsd: 'abc' }), base)
    expect(trade).toBeNull()
    expect(errors.symbol).toBe('symbol')
    expect(errors.entryPrice).toBe('entryPrice')
    expect(errors.sizeUsd).toBe('number')
    expect(errors.exitPrice).toBe('exitPrice')
  })
  it('выход раньше входа', () => {
    const { errors } = buildTrade(valid({ exitAt: '2026-11-01T09:00' }), base)
    expect(errors.exitAt).toBe('exitBeforeEntry')
  })
  it('отрицательная комиссия и плечо вне диапазона', () => {
    const { errors } = buildTrade(valid({ fee: '-5', leverage: '0.5' }), base)
    expect(errors.fee).toBe('fee')
    expect(errors.leverage).toBe('leverage')
  })
  it('пустые необязательные поля → null/0', () => {
    const { trade } = buildTrade(valid({ stopLoss: '', fee: '', funding: '' }), base)
    expect(trade!.stop_loss).toBeNull()
    expect(trade!.fee).toBe(0)
    expect(trade!.r_multiple).toBeNull()
  })
})

describe('normalizeSymbol', () => {
  it('приводит к верхнему регистру и убирает пробелы', () => expect(normalizeSymbol(' eth usdt ')).toBe('ETHUSDT'))
})

describe('настройки торговли в форме (0028)', () => {
  const base = { id: 'x', screenshot_path: null }
  const f = emptyForm({ symbol: 'BTCUSDT', entryPrice: '100', exitPrice: '110', sizeUsd: '1000', entryAt: '2026-11-01T10:00', exitAt: '2026-11-01T11:00' })
  it('пустая комиссия — по ставке из настроек, PnL с её учётом', () => {
    const { trade } = buildTrade(f, base, { feeRatePct: 0.11 })
    expect(trade!.fee).toBe(1.1)
    expect(trade!.pnl).toBeCloseTo(100 - 1.1)
  })
  it('введённая комиссия (даже 0) важнее настроек', () => {
    expect(buildTrade({ ...f, fee: '0' }, base, { feeRatePct: 0.11 }).trade!.fee).toBe(0)
    expect(buildTrade({ ...f, fee: '3' }, base, { feeRatePct: 0.11 }).trade!.fee).toBe(3)
  })
  it('без стопа R от риска из настроек показывается, но в базу не пишется', () => {
    const d = computeDerived(f, { riskUsd: 50 })
    expect(d.riskAssumed).toBe(true)
    expect(d.r).toBe(2)
    expect(buildTrade(f, base, { riskUsd: 50 }).trade!.r_multiple).toBeNull()
  })
  it('стоп вписан, размера ещё нет — не «Стопа нет», а просто риска пока не знаем', () => {
    const d = computeDerived({ ...f, stopLoss: '95', sizeUsd: '' }, { riskUsd: 50 })
    expect(d.riskAssumed).toBe(false)
    expect(d.risk).toBeNull()
  })
  it('со стопом — R от стопа, сохраняется', () => {
    const d = computeDerived({ ...f, stopLoss: '95' }, { riskUsd: 50 })
    expect(d.riskAssumed).toBe(false)
    expect(buildTrade({ ...f, stopLoss: '95' }, base, { riskUsd: 50 }).trade!.r_multiple).toBe(2)
  })
})

describe('сделка изменилась, пока форма открыта', () => {
  it('нетронутые поля берём свежие, поправленные человеком — оставляем', () => {
    const opened = valid({ setupId: '', note: 'было', tagIds: ['a', 'b'] })
    const form = { ...opened, note: 'моя правка', tagIds: ['b', 'a'] } // порядок тегов — не правка
    const fresh = valid({ setupId: 's2', note: 'с телефона', tagIds: ['a'] })
    expect(mergeFresh(form, opened, fresh)).toMatchObject({ setupId: 's2', note: 'моя правка', tagIds: ['a'] })
  })
  it('в базу уходят только изменённые поля; цена выхода тянет за собой PnL и R', () => {
    const saved = buildTrade(valid(), base).trade!
    expect(changedFields(buildTrade(valid(), base).trade!, saved)).toEqual({})
    expect(changedFields(buildTrade(valid({ note: 'план' }), base).trade!, saved)).toEqual({ note: 'план' })
    expect(Object.keys(changedFields(buildTrade(valid({ exitPrice: '62000' }), base).trade!, saved)).sort()).toEqual(['exit_price', 'pnl', 'r_multiple'])
  })
})
