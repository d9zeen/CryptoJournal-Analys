/** Аудит 22.12.2026: файл начинается посреди позиции, комиссия монетой на споте, порядок дня и месяца в датах. */
import { describe, expect, it } from 'vitest'
import { prepareImport } from './plan'
import { parserFor } from './registry'
import { parseDateCell, slashDateOrder } from './values'

const p = (ex: string) => parserFor(ex)!
const run = (rows: string[], ex = 'binance', market: 'auto' | 'spot' = 'auto', header = 'Date(UTC),Symbol,Side,Price,Quantity,Fee,Realized Profit') => {
  const prep = prepareImport([header, ...rows].join('\n'), p(ex), { market })
  return { prep, trades: prep.rows.flatMap((r) => (r.trade ? [r.trade] : [])), errors: prep.rows.flatMap((r) => (r.error ? [[r.line, r.error]] : [])) }
}

describe('файл начинается посреди открытой позиции', () => {
  it('закрытия без входа — не шорт с нулевым PnL, а понятная причина; следующие сделки целы', () => {
    const { trades, errors } = run([
      '2026-11-01 10:00:00,BTCUSDT,SELL,62000,0.4,1,800', // закрывает лонг, открытый в октябре
      '2026-11-01 11:00:00,BTCUSDT,SELL,63000,0.6,1,1800',
      '2026-11-02 10:00:00,BTCUSDT,BUY,60000,1,2,0',
      '2026-11-02 12:00:00,BTCUSDT,SELL,61000,1,2,1000',
    ])
    expect(errors).toEqual([[2, 'closeNoOpen'], [3, 'closeNoOpen']])
    expect(trades).toHaveLength(1)
    expect(trades[0]).toMatchObject({ side: 'long', entry_price: 60000, exit_price: 61000, size_usd: 60000 })
    expect(trades[0].pnl).toBeCloseTo(1000 - 4, 6)
  })

  it('первой в файле — доливка: закрытие больше позиции не открывает шорт', () => {
    const { trades, errors } = run([
      '2026-11-01 10:00:00,ETHUSDT,BUY,3000,1,1,0', // доливка к позиции 2 ETH по 2000 из прошлого периода
      '2026-11-01 12:00:00,ETHUSDT,SELL,3100,3,3,2300', // средняя 2333,33: (3100 − 2333,33) × 3
      '2026-11-02 10:00:00,ETHUSDT,SELL,3200,1,1,0',
      '2026-11-02 11:00:00,ETHUSDT,BUY,3100,1,1,100',
    ])
    expect(errors).toEqual([[3, 'closeNoOpen']])
    expect(trades.map((t) => [t.side, t.entry_at.slice(0, 10)])).toEqual([['long', '2026-11-01'], ['short', '2026-11-02']])
    expect(trades[0].size_usd).toBe(3000)
    expect(trades[0].pnl).toBeLessThan(2300 / 3 + 1)
    expect(trades[1].pnl).toBeCloseTo(100 - 2, 6)
  })

  it('настоящий разворот (PnL биржи сходится со средней ценой входа) — по-прежнему две сделки', () => {
    const { trades, errors } = run([
      '2026-11-01 10:00:00,SOLUSDT,BUY,100,10,0.4,0',
      '2026-11-01 11:00:00,SOLUSDT,SELL,110,5,0.2,50',
      '2026-11-01 11:30:00,SOLUSDT,BUY,120,5,0.2,0', // средняя 110
      '2026-11-01 12:00:00,SOLUSDT,SELL,115,15,0.6,50', // закрыл 10 по 110 → +50, открыл шорт 5
      '2026-11-01 13:00:00,SOLUSDT,BUY,105,5,0.2,50',
    ])
    expect(errors).toEqual([])
    expect(trades.map((t) => t.side)).toEqual(['long', 'short'])
    expect(trades[1]).toMatchObject({ entry_price: 115, exit_price: 105 })
  })

  it('«Close Long» без открытия — тоже не шорт, и без колонки PnL', () => {
    const { trades, errors } = run(
      ['2026-11-01 10:00,BTC-USDT,Close Long,62000,0.4,1', '2026-11-02 10:00,BTC-USDT,Open Long,60000,1,1', '2026-11-02 12:00,BTC-USDT,Close Long,61000,1,1'],
      'bitget',
      'auto',
      'Time,Symbol,Side,Price,Quantity,Fee',
    )
    expect(errors).toEqual([[2, 'closeNoOpen']])
    expect(trades.map((t) => t.side)).toEqual(['long'])
  })

  it('биржа пишет в PnL открытия минус комиссию — это всё равно открытие', () => {
    const { trades, errors } = run(['2026-11-01 10:00:00,BTCUSDT,BUY,60000,1,30,-30', '2026-11-01 11:00:00,BTCUSDT,SELL,61000,1,30,970'])
    expect(errors).toEqual([])
    expect(trades).toHaveLength(1)
  })
})

describe('спот: комиссия удержана самой монетой', () => {
  const H = 'Date(UTC),Pair,Side,Price,Executed,Amount,Fee'
  it('купил 0,001 BTC, пришло 0,000999, продал 0,00099 — сделка закрыта', () => {
    const { trades, errors } = run(
      ['2026-11-01 10:00:00,BTCUSDT,BUY,60000,0.001BTC,60USDT,0.000001BTC', '2026-11-01 12:00:00,BTCUSDT,SELL,63000,0.00099BTC,62.37USDT,0.06237USDT'],
      'binance',
      'spot',
      H,
    )
    expect(errors).toEqual([])
    expect(trades).toHaveLength(1)
    expect(trades[0]).toMatchObject({ side: 'long', size_usd: 60, exit_price: 63000, exit_at: '2026-11-01T12:00:00.000Z' })
    expect(trades[0].fee).toBeCloseTo(0.06 + 0.06237, 8)
  })
  it('несколько покупок подряд не склеиваются в одну', () => {
    const buySell = (day: string) => [`2026-11-${day} 10:00:00,SOLUSDT,BUY,150,10SOL,1500USDT,0.01SOL`, `2026-11-${day} 12:00:00,SOLUSDT,SELL,151,9.99SOL,1508.49USDT,1.5USDT`]
    const { trades, errors } = run([...buySell('01'), ...buySell('02'), ...buySell('03')], 'binance', 'spot', H)
    expect(errors).toEqual([])
    expect(trades.map((t) => t.entry_at.slice(8, 10))).toEqual(['01', '02', '03'])
  })
  it('продал частями, хвост — последней продажей: одна сделка', () => {
    const { trades, errors } = run(
      ['2026-11-01 10:00:00,XRPUSDT,BUY,1,1000XRP,1000USDT,1XRP', '2026-11-01 11:00:00,XRPUSDT,SELL,1.1,996XRP,1095.6USDT,1USDT', '2026-11-01 12:00:00,XRPUSDT,SELL,1.2,3XRP,3.6USDT,0.01USDT'],
      'binance',
      'spot',
      H,
    )
    expect(errors).toEqual([])
    expect(trades).toHaveLength(1)
    expect(trades[0].exit_at).toBe('2026-11-01T12:00:00.000Z')
  })
  it('осталась заметная часть — позиция ещё открыта', () => {
    const { trades, errors } = run(
      ['2026-11-01 10:00:00,BTCUSDT,BUY,60000,0.1BTC,6000USDT,0.0001BTC', '2026-11-01 12:00:00,BTCUSDT,SELL,63000,0.09BTC,5670USDT,5USDT'],
      'binance',
      'spot',
      H,
    )
    expect(trades).toEqual([])
    expect(errors).toEqual([[2, 'stillOpen']])
  })
})

describe('даты через косую черту: порядок один на весь файл', () => {
  const now = new Date('2026-12-22T12:00:00Z')
  it('число больше 12 решает за весь файл', () => {
    expect(slashDateOrder(['03/11/2026 10:00', '25/11/2026 10:00'], now)).toMatchObject({ dayFirst: true, sure: true })
    expect(slashDateOrder(['11/03/2026 10:00', '11/25/2026 10:00'], now)).toMatchObject({ dayFirst: false, sure: true })
  })
  it('дата в будущем невозможна', () => {
    expect(slashDateOrder(['05/12/2026'], new Date('2026-05-20T00:00:00Z'))).toMatchObject({ dayFirst: false, sure: true })
    expect(slashDateOrder(['12/05/2026'], new Date('2026-05-20T00:00:00Z'))).toMatchObject({ dayFirst: true, sure: true })
  })
  it('порядок строк: по времени идёт только один вариант', () => {
    expect(slashDateOrder(['09/10/2026', '02/11/2026', '05/11/2026', '01/12/2026'], now)).toMatchObject({ dayFirst: true, sure: true })
    expect(slashDateOrder(['10/09/2026', '11/02/2026', '11/05/2026', '12/01/2026'], now)).toMatchObject({ dayFirst: false, sure: true })
  })
  it('оба варианта по порядку — дни меняются чаще месяцев, но человек может поправить', () => {
    expect(slashDateOrder(['03/11/2026', '04/11/2026', '05/11/2026'], now)).toEqual({ dayFirst: true, sure: false, sample: '03/11/2026' })
    expect(slashDateOrder(['03/11/2026'], now)).toMatchObject({ dayFirst: false, sure: false })
    expect(slashDateOrder(['2026-11-03 10:00', undefined], now)).toBeNull()
  })
  it('в файле с 25/11 дата 03/11 — 3 ноября, а не 11 марта', () => {
    const csv = ['Time,Symbol,Side,Price,Qty', '03/11/2026 10:00,BTCUSDT,Buy,60000,1', '25/11/2026 10:00,BTCUSDT,Sell,61000,1'].join('\n')
    const [r] = prepareImport(csv, p('other')).rows
    expect(r.trade).toMatchObject({ entry_at: '2026-11-03T10:00:00.000Z', exit_at: '2026-11-25T10:00:00.000Z', side: 'long' })
    // выбор руками важнее догадки
    const one = ['Time,Symbol,Side,Price,Qty', '03/11/2026 10:00,BTCUSDT,Buy,60000,1', '03/11/2026 11:00,BTCUSDT,Sell,61000,1'].join('\n')
    expect(prepareImport(one, p('other'), { dayFirst: true }).rows[0].trade!.entry_at).toBe('2026-11-03T10:00:00.000Z')
    expect(prepareImport(one, p('other'), { dayFirst: false }).rows[0].trade!.entry_at).toBe('2026-03-11T10:00:00.000Z')
  })
  it('сначала время, потом дата — то же правило', () => {
    expect(parseDateCell('12:00 03/11/2026', 0, true)).toBe('2026-11-03T12:00:00.000Z')
    expect(parseDateCell('11/25/2026 12:00', 0, true)).toBe('2026-11-25T12:00:00.000Z')
  })
})
