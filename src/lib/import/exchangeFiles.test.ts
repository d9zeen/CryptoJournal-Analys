import { describe, expect, it } from 'vitest'
import { hlFillsToTrades } from '../sync/hyperliquid'
import { findTwins } from './twins'
import { parseCsv } from './csv'
import { detectExchange } from './detect'
import { prepareImport, planImport } from './plan'
import { IMPORT_PARSERS, parserFor } from './registry'

// Архивные выгрузки. Лимит истории некоторых API не должен применяться к файлам.
const files = {
  bybit: [
    'Contracts,Closing Direction,Closed Qty,Entry Price,Exit Price,Closed P&L,Opening Fee,Closing Fee,Funding Fee,Trade Time,Order ID',
    'SOLUSDT,Sell,2,100,110,19.65,0.1,0.1,-0.15,2024-02-20 12:00:00,test-order',
  ],
  binance: [
    'Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Realized Profit',
    '2024-02-20 10:00:00,SOLUSDT,BUY,100,2,200,0.1USDT,0',
    '2024-02-20 11:00:00,SOLUSDT,SELL,108,1,108,0.05USDT,8',
    '2024-02-20 12:00:00,SOLUSDT,SELL,112,1,112,0.05USDT,12',
  ],
  okx: [
    'Instrument,Position direction,Avg. open price,Avg. close price,Closed amount,Fee,Funding fee,Realized PnL,Opened,Closed',
    'SOL-USDT-SWAP,Long,100,110,2,-0.2,-0.15,19.65,2024-02-20 10:00,2024-02-20 12:00',
  ],
  bingx: [
    'Symbol,Side,Avg Open Price,Avg Close Price,Position Size,Trading Fee,Funding Fee,Realized PnL,Open Time,Close Time',
    'SOL-USDT,Buy,100,110,2,-0.2,-0.15,19.65,2024-02-20 10:00,2024-02-20 12:00',
  ],
  bitget: [
    'Futures,Direction,Average opening price,Average closing price,Closed quantity,Opening fee,Closing fee,Funding fee,Realized PnL,Opening time,Closing time',
    'SOLUSDT,Long,100,110,2,-0.1,-0.1,-0.15,19.65,2024-02-20 10:00,2024-02-20 12:00',
  ],
  hyperliquid: [
    'time,coin,dir,px,sz,ntl,fee,closedPnl',
    '2/20/2024 - 10:00:00,SOL,Open Long,100,2,200,0.1,0',
    '2/20/2024 - 12:00:00,SOL,Close Long,110,2,220,0.1,20',
  ],
  lighter: [
    'Market,Side,Date,Trade Value,Size,Price,Closed PnL,Fee,Role,Type',
    'SOL,Close Long,2024-02-20 12:00:00,220,2,110,20,0.1,Taker,Trade',
    'SOL,Open Long,2024-02-20 10:00:00,200,2,100,-,0.1,Maker,Trade',
  ],
  mexc: [
    'Futures,Position Side,Avg. Entry Price,Avg. Exit Price,Closed Qty,Trading Fee,Funding Fee,Realized PNL,Open Time,Close Time',
    'SOL_USDT,Long,100,110,2,-0.2,-0.15,19.65,2024-02-20 10:00,2024-02-20 12:00',
  ],
  trading212: [
    'Action,Time,Ticker,No. of shares,Price / share,Exchange rate,Result,Currency conversion fee,ID',
    'Market buy,2024-02-20 10:00:00,AAPL,2,100,1,,0.1,sample-buy',
    'Market sell,2024-02-20 12:00:00,AAPL,2,110,1,20,0.1,sample-sell',
  ],
  other: [
    'Symbol,Side,Qty,Entry Price,Exit Price,Fee,Funding,Open Time,Close Time',
    'SOLUSDT,Buy,2,100,110,0.2,-0.15,2024-02-20 10:00,2024-02-20 12:00',
  ],
}

describe('Импорт из карточек бирж', () => {
  it('для каждого файлового парсера есть образец', () => {
    expect(Object.keys(files).sort()).toEqual(IMPORT_PARSERS.map((p) => p.exchange).sort())
  })

  for (const [exchange, lines] of Object.entries(files)) {
    const parser = parserFor(exchange)!
    it(`${exchange}: весь CSV, расходы и повторная загрузка`, () => {
      const csv = lines.join('\r\n')
      const table = parseCsv(csv)
      expect(detectExchange(table.headers, exchange === 'mexc' ? 'MEXC_positions.csv' : 'export.csv')).toBe(exchange)
      const prepared = prepareImport(table, parser)
      expect(prepared.missing).toEqual([])
      const first = planImport(prepared.rows, new Set(), null)
      expect(first.counts).toEqual({ new: 1, duplicate: 0, error: 0, overLimit: 0 })
      const funding = ['binance', 'hyperliquid', 'lighter', 'trading212'].includes(exchange) ? 0 : -0.15
      expect(first.toInsert[0]).toMatchObject({
        exchange, side: 'long', entry_price: 100, exit_price: 110, size_usd: 200,
        exit_at: '2024-02-20T12:00:00.000Z', fee: 0.2, funding, pnl: funding ? 19.65 : 19.8,
      })
      const ids = new Set(first.toInsert.map((t) => t.external_id))
      const repeat = planImport(prepareImport(csv, parser).rows, ids, null)
      expect(repeat.toInsert).toEqual([])
      expect(repeat.counts.duplicate).toBe(1)
    })

    it(`${exchange}: пустой файл и только заголовок`, () => {
      for (const source of ['', '\uFEFF  \r\n', lines[0] + '\n']) {
        const prepared = prepareImport(source, parser)
        expect(prepared.rows).toEqual([])
        expect(planImport(prepared.rows, new Set(), null).toInsert).toEqual([])
      }
    })
  }

  it.each(['polymarket', 'evm', 'solana'])('%s: нет файлового парсера', (id) => {
    expect(parserFor(id)).toBeUndefined()
  })

  it('Bybit Closed P&L под именем Binance не меняет биржу', () => {
    expect(detectExchange(files.bybit[0].split(','), 'Binance.csv')).toBe('bybit')
  })

  it('общие названия колонок не переопределяют биржу из имени файла', () => {
    expect(detectExchange(files.bingx[0].split(','), 'MEXC.csv')).toBe('mexc')
  })

  it('Hyperliquid: одинаковая сделка в CSV и кошельке распознаётся даже при разных ID', () => {
    const { rows } = prepareImport(files.hyperliquid.join('\n'), parserFor('hyperliquid')!)
    const [file] = planImport(rows, new Set(), null).toInsert
    const { trades } = hlFillsToTrades([
      { coin: 'SOL', time: Date.UTC(2024, 1, 20, 10), dir: 'Open Long', side: 'B', px: '100', sz: '2', fee: '0.1', oid: 10, tid: 1 },
      { coin: 'SOL', time: Date.UTC(2024, 1, 20, 12), dir: 'Close Long', side: 'A', px: '110', sz: '2', fee: '0.1', oid: 11, tid: 2 },
    ])
    expect(file.symbol).toBe('SOLUSDC')
    expect(file.external_id).not.toBe(trades[0].external_id)
    expect(findTwins([file], trades).has(file.external_id)).toBe(true)
  })

  it('Hyperliquid: разворот закрывает лонг и открывает шорт, время учитывает выбранный пояс', () => {
    const csv = [
      files.hyperliquid[0],
      '2/20/2024 - 10:00:00,SOL,Open Long,100,1,100,0,0',
      '2/20/2024 - 11:00:00,SOL,Long > Short,110,2,220,0,10',
      '2/20/2024 - 12:00:00,SOL,Close Short,105,1,105,0,5',
    ].join('\n')
    const { rows } = prepareImport(csv, parserFor('hyperliquid')!, { utcOffsetMinutes: 60 })
    const plan = planImport(rows, new Set(), null)
    expect(plan.toInsert.map((t) => [t.side, t.pnl, t.exit_at])).toEqual([
      ['long', 10, '2024-02-20T10:00:00.000Z'],
      ['short', 5, '2024-02-20T11:00:00.000Z'],
    ])
  })

  it('Hyperliquid: ADL в файле закрывает позицию, закрытие позиции старше файла — понятная ошибка, а не выдуманный шорт', () => {
    const csv = [
      files.hyperliquid[0],
      '2/20/2024 - 14:00:00,SOL,Close Short,125,1,125,0,5',
      '2/20/2024 - 13:00:00,SOL,Open Short,130,1,130,0,0',
      '2/20/2024 - 12:00:00,SOL,Auto-Deleveraging,120,1,120,0,20',
      '2/20/2024 - 11:00:00,SOL,Open Long,100,1,100,0,0',
      '2/20/2024 - 10:00:00,SOL,Close Long,90,1,90,0,5',
    ].join('\n')
    const { rows } = prepareImport(csv, parserFor('hyperliquid')!)
    expect(rows.find((r) => r.line === 6)?.error).toBe('closeNoOpen')
    expect(planImport(rows, new Set(), null).toInsert.map((t) => [t.side, t.entry_price, t.exit_price, t.pnl]).sort()).toEqual([['long', 100, 120, 20], ['short', 130, 125, 5]])
  })

  it('Hyperliquid: в файле закрыто больше, чем открыто, — остаток не становится шортом', () => {
    const csv = [
      files.hyperliquid[0],
      '2/20/2024 - 10:00:00,SOL,Open Long,100,1,100,0,0',
      '2/20/2024 - 11:00:00,SOL,Close Long,110,11,1210,1.1,110',
      '2/20/2024 - 12:00:00,SOL,Open Long,120,1,120,0,0',
      '2/20/2024 - 13:00:00,SOL,Close Long,125,1,125,0,5',
    ].join('\n')
    const { rows } = prepareImport(csv, parserFor('hyperliquid')!)
    expect(planImport(rows, new Set(), null).toInsert.map((t) => [t.side, t.entry_price, t.exit_price, t.pnl])).toEqual([['long', 100, 110, 9.9], ['long', 120, 125, 5]])
  })

  it('частичная продажа на Binance не закрывает остаток', () => {
    const partial = prepareImport(files.binance.slice(0, 3).join('\n'), parserFor('binance')!)
    expect(partial.rows.map((r) => r.error)).toEqual(['stillOpen'])
    expect(planImport(partial.rows, new Set(), null).toInsert).toEqual([])
  })
})

it('Lighter: CSV с разворотом, ликвидацией и временем UTC в обратном порядке', () => {
  const csv = [
    files.lighter[0],
    'SOL,Close Short,2026-01-03 02:00:00 UTC,105,1,105,5,0.1,Taker,Liquidation',
    'SOL,Long > Short,2026-01-03 01:00:00 UTC,220,2,110,10,0.2,Taker,Trade',
    'SOL,Open Long,2026-01-03 00:00:00 UTC,100,1,100,-,0.1,Taker,Trade',
  ].join('\n')
  const { rows } = prepareImport(parseCsv(csv), parserFor('lighter')!, { utcOffsetMinutes: 60 })
  const plan = planImport(rows, new Set(), null)
  expect(plan.toInsert.map((t) => [t.side, t.pnl, t.exit_at])).toEqual([
    ['long', 9.8, '2026-01-03T01:00:00.000Z'],
    ['short', 4.8, '2026-01-03T02:00:00.000Z'],
  ])
})
