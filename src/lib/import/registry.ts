/**
 * Биржи для импорта. Все работают через один движок (universal.ts) — отличаются только тем,
 * как понимать Buy/Sell в выгрузке закрытых позиций. Новая биржа = строка ниже + подсказка
 * «где взять файл» в i18n (import.howTo).
 */
import { makeParser } from './universal'
import { FIELDS } from './fields'
import { lighterParser } from './lighter'
import { hyperliquidParser } from './hyperliquid'
import { OWN, ownParser } from './own'
import type { ImportParser } from './types'

export const IMPORT_PARSERS: ImportParser[] = [
  makeParser('bybit', 'closing'), // Closed P&L: Sell = закрыл лонг
  makeParser('binance', 'opening'),
  makeParser('okx', 'opening'),
  makeParser('bingx', 'opening'),
  makeParser('bitget', 'opening'),
  makeParser('mexc', 'opening'),
  hyperliquidParser,
  lighterParser,
  // Trading 212: акции (Invest) — история Market buy / sell, спот; CFD — строки «Closed position», цена входа — «Average price»
  makeParser('trading212', 'opening', {
    market: { fills: 'spot', positions: 'linear' },
    fields: { ...FIELDS, entryPrice: ['Average price', ...FIELDS.entryPrice] },
  }),
  makeParser('other', 'opening'),
]

export function parserFor(exchange: string): ImportParser | undefined {
  // своя выгрузка — не биржа: в списке бирж её нет, узнаём только по колонкам
  if (exchange === OWN) return ownParser
  return IMPORT_PARSERS.find((p) => p.exchange === exchange)
}
