/**
 * Логотипы монет примеров на главной — файлы, которые prices-worker кладёт в Storage coin-icons под id монеты CoinGecko (проверено по базе 01.12.2026).
 * Ключ — как у CoinChip (coinKey: TON → GRAM). Гость главной таблицу coins не читает, а картинки в bucket публичные.
 */
export const DIARY_COIN_ICONS: ReadonlyMap<string, string> = new Map([
  ['BTC', 'bitcoin.svg'], ['ETH', 'ethereum.svg'], ['SOL', 'solana.svg'], ['GRAM', 'the-open-network.svg'], ['XRP', 'ripple.svg'],
  ['DOGE', 'dogecoin.svg'], ['BNB', 'binancecoin.svg'], ['SUI', 'sui.svg'], ['LINK', 'chainlink.svg'], ['AVAX', 'avalanche-2.svg'], ['USDT', 'tether.svg'],
])
