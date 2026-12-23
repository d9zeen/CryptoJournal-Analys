/**
 * Своя выгрузка («Настройки → Аккаунт → Скачать → Сделки», lib/export/tradesCsv.ts) → сделки обратно (аудит 23.12.2026).
 * Раньше резервную копию нельзя было вернуть: «Начать с нуля» — и файл с тысячей сделок сайт не понимал.
 * Берём всё как было: биржа у каждой сделки своя, PnL и R не пересчитываем, стоп, тейк, заметка и названия тегов — тоже
 * (теги привязывает runImport — по названиям из списков пользователя). Скриншотов в файле нет.
 */
import type { MarketType } from '@/lib/calc/trade'
import { FIELDS } from './fields'
import { normalizeHeader } from './mapping'
import type { ImportedTrade, ImportParser, ParsedRow, RowError, TradeNames } from './types'
import { makeParser } from './universal'
import { parseDateCell, parseNumberCell } from './values'

export const OWN = 'cryptohex'

const OWN_COLUMNS: Partial<Record<keyof typeof FIELDS, string>> = {
  symbol: 'symbol', side: 'side', entryValue: 'size_usd', entryPrice: 'entry_price', exitPrice: 'exit_price', pnl: 'pnl',
  fee: 'fee', funding: 'funding', leverage: 'leverage', openTime: 'entry_at', closeTime: 'exit_at',
}
const fields = Object.fromEntries(Object.keys(FIELDS).map((f) => [f, [OWN_COLUMNS[f as keyof typeof FIELDS]].filter(Boolean)])) as unknown as ImportParser['fields']

const MARKETS: readonly string[] = ['linear', 'inverse', 'spot', 'option', 'prediction'] satisfies MarketType[]

/** Апостроф, которым выгрузка прикрывает текст, похожий на формулу (csvCell): «'=1+1» → «=1+1» */
const unquote = (s: string) => (/^'[=+@\t\r-]/.test(s) ? s.slice(1) : s)
const list = (s: string) => s.split(' | ').map((x) => x.trim()).filter(Boolean)

export const ownParser: ImportParser = {
  ...makeParser(OWN, 'opening', { fields }),
  parse(table, _mapping, { utcOffsetMinutes, dayFirst }) {
    const col = new Map(table.headers.map((h, i) => [normalizeHeader(h), i]))
    return table.rows.map((row, i): ParsedRow => {
      const line = i + 2
      const text = (name: string) => unquote(row[col.get(normalizeHeader(name)) ?? -1] ?? '')
      const num = (name: string) => parseNumberCell(text(name))
      /** цена или null: ноль и минус база не примет, из-за одной строки встал бы весь файл */
      const price = (name: string) => { const n = num(name); return n !== null && n > 0 ? n : null }
      const fail = (error: RowError, detail?: string): ParsedRow => ({ line, trade: null, error, detail, warnings: [] })

      const symbol = text('symbol').toUpperCase()
      if (!/^[A-Z0-9._/-]{2,30}$/.test(symbol)) return fail('symbol', symbol)
      const side = text('side').toLowerCase()
      if (side !== 'long' && side !== 'short') return fail('side', side)
      const market = text('market_type')
      if (!MARKETS.includes(market)) return fail('symbol', market)
      const entryPrice = num('entry_price')
      if (entryPrice === null || entryPrice <= 0) return fail('entryPrice')
      if (!text('exit_at')) return fail('stillOpen')
      const exitPrice = num('exit_price')
      if (exitPrice === null || exitPrice < 0 || (exitPrice === 0 && market !== 'prediction' && market !== 'option')) return fail('exitPrice')
      const size = num('size_usd')
      if (size === null || size <= 0) return fail('size')
      const entryAt = parseDateCell(text('entry_at'), utcOffsetMinutes, dayFirst)
      const exitAt = parseDateCell(text('exit_at'), utcOffsetMinutes, dayFirst)
      if (!entryAt || !exitAt || entryAt > exitAt) return fail('time')
      const pnl = num('pnl')
      if (pnl === null) return fail('pnl')

      const exchange = text('exchange').toLowerCase()
      const names: TradeNames = { setup: text('setup') || null, emotion: text('emotion') || null, mistakes: list(text('mistakes')), groupTags: list(text('custom_tags')) }
      const trade: ImportedTrade = {
        exchange: /^[a-z0-9_]{2,20}$/.test(exchange) ? exchange : 'other',
        market_type: market as MarketType,
        symbol,
        side,
        entry_at: entryAt,
        exit_at: exitAt,
        entry_price: entryPrice,
        exit_price: exitPrice,
        size_usd: size,
        leverage: Math.min(Math.max(num('leverage') ?? 1, 1), 1000),
        fee: Math.abs(num('fee') ?? 0),
        funding: num('funding') ?? 0,
        pnl,
        pnl_manual: text('pnl_manual').toLowerCase() === 'true',
        // номер биржи — прежний: синхронизация узнает сделку и не запишет её второй раз
        external_id: (text('external_id') || `x:${text('id') || line}`).slice(0, 200),
        stop_loss: price('stop_loss'),
        take_profit: price('take_profit'),
        r_multiple: num('r_multiple'),
        note: text('note').slice(0, 5000) || null,
        names,
        ...(text('title') ? { title: text('title') } : {}),
      }
      return { line, trade, error: null, warnings: [] }
    })
  },
}
