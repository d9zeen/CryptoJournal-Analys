import { describe, expect, it } from 'vitest'
import { baseCoin, coinKey, optionDateLabel, quoteCoin } from './coin'

describe('baseCoin — монета из тикера пары', () => {
  it.each([
    ['BTCUSDT', 'BTC'],
    ['ETH-USDT-SWAP', 'ETH'],
    ['SOL/USDC', 'SOL'],
    ['HYPEUSDC', 'HYPE'],
    ['HYPE-PERP', 'HYPE'],
    ['1000PEPEUSDT', 'PEPE'],
    ['kPEPEUSDC', 'PEPE'],
    // так пара записана в дневнике (lib/sync/hyperliquid hlSymbol — заглавными)
    ['KPEPEUSDC', 'PEPE'],
    ['KBONKUSDC', 'BONK'],
    ['KAITOUSDT', 'KAITO'],
    ['KAVAUSDC', 'KAVA'],
    ['KASUSDC', 'KAS'],
    ['BTC_USDT', 'BTC'],
    ['XAUT', 'XAUT'],
    ['USDT', 'USDT'],
    ['near', 'NEAR'],
    ['SHIB1000USDT', 'SHIB'],
    ['TONUSDT', 'TON'],
    ['', ''],
  ])('%s → %s', (input, out) => expect(baseCoin(input)).toBe(out))
})

describe('quoteCoin — котировка пары', () => {
  it.each([
    ['BTCUSDT', 'USDT'],
    ['ETH-USDT-SWAP', 'USDT'],
    ['HYPEUSDC', 'USDC'],
    ['SOL/USD', 'USD'],
    ['BTC_FDUSD', 'FDUSD'],
    ['kPEPEUSDC', 'USDC'],
    ['XAUT', null],
    ['HYPE-PERP', null],
    ['USDT', null],
    ['USDC', null],
  ])('%s → %s', (input, out) => expect(quoteCoin(input)).toBe(out))
})

describe('coinKey — монета в нашей базе', () => {
  it.each([
    ['TONUSDT', 'GRAM'],
    ['PUMPFUNUSDT', 'PUMP'],
    ['BTCUSDT', 'BTC'],
    ['kPEPEUSDC', 'PEPE'],
  ])('%s → %s', (input, out) => expect(coinKey(input)).toBe(out))
})


describe('опционы Bybit', () => {
  it('базовая монета и котировка', () => {
    expect(baseCoin('BTC-27DEC24-100000-C')).toBe('BTC')
    expect(baseCoin('ETH-3JAN25-3500-P-USDT')).toBe('ETH')
    expect(coinKey('TON-27DEC24-5.5-C')).toBe('GRAM')
    expect(quoteCoin('BTC-27DEC24-100000-C')).toBe('USDC')
    expect(quoteCoin('SOL-27DEC24-200-P-USDT')).toBe('USDT')
  })
  it('опционы Binance (дата ГГММДД) и срочные фьючерсы', () => {
    expect(baseCoin('BTC-241227-100000-C')).toBe('BTC')
    expect(quoteCoin('BTC-241227-100000-C')).toBe('USDT')
    expect(optionDateLabel('241227')).toBe('27DEC24')
    expect(optionDateLabel('3JAN25')).toBe('3JAN25')
    expect(baseCoin('BTCUSDT-261225')).toBe('BTC')
    expect(quoteCoin('BTCUSDT-261225')).toBe('USDT')
    expect(baseCoin('BTCUSDT-26DEC25')).toBe('BTC')
    expect(baseCoin('BTC-26DEC25')).toBe('BTC')
  })
})
