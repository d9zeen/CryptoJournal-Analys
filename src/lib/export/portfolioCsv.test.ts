import { describe, expect, it } from 'vitest'
import { portfolioRows, type Coin, type Holding } from '@/lib/calc/portfolio'
import { portfolioFilename, portfolioToCsv, whereLabel } from './portfolioCsv'

const coin = (symbol: string, price: number | null, name = symbol): Coin => ({ id: symbol.toLowerCase(), symbol, name, rank: 1, price, change_24h: null, change_7d: null, spark: null, icon: null })
const h = (id: string, symbol: string, amount: number, connection_id: string | null = 'c1', account = 'spot'): Holding => ({ id, connection_id, account, symbol, amount, value_usd: null, note: null, updated_at: '2026-12-23T00:00:00Z' })

describe('портфель в CSV', () => {
  const coins = [coin('BTC', 100_000, 'Bitcoin'), coin('USDT', 1, 'Tether'), coin('PEPE', 0.00001, 'Pepe')]
  const holdings = [h('1', 'BTC', 0.5), h('2', 'BTC', 0.1, null, 'manual'), h('3', 'USDT', 1000, 'c1', 'fund'), h('4', 'PEPE', 10_000)]
  const rows = portfolioRows(holdings, coins, { BTC: 80_000 })
  const conns = [{ id: 'c1', exchange: 'bybit', label: null }]
  const lines = portfolioToCsv(rows, conns).replace(/^\uFEFF/, '').trim().split('\r\n')

  it('заголовок, все монеты — и мелочь дешевле 1 $', () => {
    expect(lines[0]).toBe('symbol;name;where;amount;avg_price;avg_source;price;value_usd;pnl_usd;pnl_pct;share_pct')
    expect(lines).toHaveLength(4)
    expect(lines[3]).toMatch(/^PEPE;Pepe;Bybit spot: 10000;10000;;;0.00001;0.1;;;0$/)
  })

  it('цена входа, откуда она, прибыль в $ и %, доля', () => {
    // 0,6 BTC по 100 000 = 60 000; вложено 0,6 × 80 000 = 48 000 → +12 000, +25 %; доля 60 000 / 61 000,1
    expect(lines[1]).toBe('BTC;Bitcoin;Bybit spot: 0.5 | manual: 0.1;0.6;80000;manual;100000;60000;12000;25;98.36')
    // стейблкоин: цена входа 1 $, прибыли нет
    expect(lines[2]).toBe('USDT;Tether;Bybit fund: 1000;1000;1;stable;1;1000;;;1.64')
  })

  it('своё название подключения важнее названия биржи', () => {
    expect(whereLabel({ holdings: [h('1', 'ETH', 2)] }, [{ id: 'c1', exchange: 'okx', label: 'Основной' }])).toBe('Основной spot: 2')
  })

  it('имя файла', () => {
    expect(portfolioFilename(new Date(2026, 11, 3))).toBe('cryptohex-portfolio-2026-12-03.csv')
  })
})
