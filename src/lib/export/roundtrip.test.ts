/** Скачал свои сделки → загрузил файл обратно: те же сделки, те же деньги, ничего не потерялось (аудит 23.12.2026) */
import { describe, expect, it } from 'vitest'
import { detectExchange } from '@/lib/import/detect'
import { prepareImport } from '@/lib/import/plan'
import { parserFor } from '@/lib/import/registry'
import type { TradeWithTags } from '@/types/db'
import { tradesToCsv } from './tradesCsv'

const names = {
  setups: new Map([['s1', 'Пробой; уровня']]),
  emotions: new Map([['e1', 'Азарт']]),
  tags: new Map([['m1', 'FOMO'], ['m2', 'Без стопа']]),
  groupTags: new Map([['g1', 'Таймфрейм: 4ч']]),
}
const trade = (i: number, over: Partial<TradeWithTags>): TradeWithTags =>
  ({
    id: `00000000-0000-0000-0000-00000000000${i}`, exchange: 'bybit', market_type: 'linear', symbol: 'BTCUSDT', side: 'long',
    entry_at: '2026-11-03T10:00:00+00:00', exit_at: '2026-11-03T14:30:00+00:00', entry_price: 100, exit_price: 110, size_usd: 1000, leverage: 5,
    fee: 1.1, funding: -0.5, stop_loss: 95, take_profit: 120, pnl: 98.4, pnl_manual: false, r_multiple: 1.97, setup_id: null, emotion_id: null,
    trade_mistakes: [], note: null, source: 'manual', external_id: null, created_at: '2026-11-03T15:00:00+00:00', ...over,
  }) as unknown as TradeWithTags

const src = [
  trade(1, { setup_id: 's1', emotion_id: 'e1', trade_mistakes: [{ tag_id: 'm1' }, { tag_id: 'm2' }], trade_group_tags: [{ tag_id: 'g1' }], external_id: 'o:77' }),
  trade(2, { exchange: 'okx', side: 'short', symbol: 'ETH-USDT-SWAP', pnl: 199, pnl_manual: true, stop_loss: null, r_multiple: null, note: '=вход; «по рынку»\nвторая "строка"' }),
  trade(3, { symbol: 'PEPEUSDT', entry_price: 1e-7, exit_price: 2.5e-8, size_usd: 0.00000001, pnl: -6.02, market_type: 'spot' }),
  trade(4, { exchange: 'polymarket', market_type: 'prediction', symbol: 'PM-ABC', entry_price: 0.4, exit_price: 0, pnl: -40, title: 'Будет ли BTC выше 100k?' }),
  trade(5, { market_type: 'option', symbol: 'BTC-26DEC26-100000-C' }),
]
const read = (csv: string) => {
  const p = prepareImport(csv, parserFor(detectExchange(csv.replace(/^\uFEFF/, '').split('\r\n')[0].split(';'), 'trades.csv'))!)
  expect(p.missing).toEqual([])
  return p.rows
}

describe('выгрузка → загрузка', () => {
  it('всё, что было у сделки, возвращается', () => {
    const rows = read(tradesToCsv(src, names))
    expect(rows.map((r) => r.error)).toEqual(src.map(() => null))
    rows.forEach(({ trade: t }, i) => {
      const s = src[i]
      expect(t).toMatchObject({
        exchange: s.exchange, market_type: s.market_type, symbol: s.symbol, side: s.side, entry_price: s.entry_price, exit_price: s.exit_price,
        size_usd: s.size_usd, leverage: s.leverage, fee: s.fee, funding: s.funding, pnl: s.pnl, pnl_manual: s.pnl_manual,
        stop_loss: s.stop_loss, take_profit: s.take_profit, r_multiple: s.r_multiple, note: s.note,
      })
      expect(Date.parse(t!.entry_at)).toBe(Date.parse(s.entry_at))
      expect(Date.parse(t!.exit_at)).toBe(Date.parse(s.exit_at!))
      expect(t!.title).toBe(s.title)
    })
    expect(rows[0].trade!.names).toEqual({ setup: 'Пробой; уровня', emotion: 'Азарт', mistakes: ['FOMO', 'Без стопа'], groupTags: ['Таймфрейм: 4ч'] })
    // номер биржи — прежний, у записанных руками — свой: второй раз тот же файл ничего не добавит
    expect(rows[0].trade!.external_id).toBe('o:77')
    expect(new Set(rows.map((r) => r.trade!.external_id)).size).toBe(src.length)
    expect(read(tradesToCsv(src, names)).map((r) => r.trade!.external_id)).toEqual(rows.map((r) => r.trade!.external_id))
  })

  it('открытая сделка — не потеря молча, а понятная причина; испорченная строка не роняет остальные', () => {
    const rows = read(tradesToCsv([trade(1, { exit_at: null, exit_price: null, pnl: null }), trade(2, { symbol: '???' }), trade(3, {})], names))
    expect(rows.map((r) => r.error)).toEqual(['stillOpen', 'symbol', null])
  })

  it('то, что база не примет, отсеивается построчно, а не останавливает весь файл', () => {
    const rows = read(tradesToCsv([trade(1, { exit_price: 0 }), trade(2, { stop_loss: 0, take_profit: -5 }), trade(3, { market_type: 'option', symbol: 'BTC-26DEC26-100000-C', exit_price: 0 })], names))
    expect(rows.map((r) => r.error)).toEqual(['exitPrice', null, null])
    expect(rows[1].trade).toMatchObject({ stop_loss: null, take_profit: null })
  })
})
