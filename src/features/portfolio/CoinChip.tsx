/**
 * Плашка монеты «логотип + тикер» (владелец 28.11.2026, образец — его скриншоты NEAR / VVV / HYPE: тёмная плашка, круглый логотип, жирный тикер;
 * «везде, где есть монета»): список сделок, страница сделки, «Разбор», календарь, «Статистика», импорт, кольцо «Портфеля».
 * Логотип — тот же, что в «Портфеле» (coins.icon из нашего Storage, у тикера — монета с большей капитализацией); монеты нет в базе — буквы.
 * Сделка Polymarket (есть title) — не монета: текст вопроса, как раньше.
 */
import { createContext, useContext, useMemo } from 'react'
import { baseCoin, coinKey, quoteCoin } from '@/lib/coin'
import { coinsBySymbol } from '@/lib/calc/portfolio'
import { useCoins } from './api'
import { CoinIcon } from './CoinIcon'

/**
 * Свои логотипы для куска страницы: тикер монеты (coinKey) → файл в Storage coin-icons. Нужен главной:
 * гость не читает таблицу coins (RLS), а живой пример «Как выглядит дневник изнутри» показывает монеты с логотипами.
 * Кэш ['coins'] для этого не трогаем — иначе после входа портфель остался бы с одиннадцатью монетами.
 */
export const CoinIconsOverride = createContext<ReadonlyMap<string, string> | null>(null)

/** монеты по тикеру — один раз на всё приложение (кэш TanStack Query) */
export function useCoinMap() {
  const { data } = useCoins()
  return useMemo(() => coinsBySymbol(data ?? []), [data])
}

type Props = {
  /** тикер пары как в сделке: BTCUSDT, ETH-USDT-SWAP… */
  symbol: string
  /** вопрос Polymarket — тогда текст, а не плашка */
  title?: string | null
  /** xs — без подложки, в тесных строках (пары месяца в календаре); sm — в строках таблиц; md — в заголовках */
  size?: 'xs' | 'sm' | 'md'
  className?: string
}

export function CoinChip({ symbol, title, size = 'sm', className = '' }: Props) {
  const coins = useCoinMap()
  const own = useContext(CoinIconsOverride)
  const iconOf = (key: string) => (own ? (own.get(key) ?? null) : (coins.get(key)?.icon ?? null))
  if (title) return <span className={`line-clamp-2 ${className}`}>{title}</span>
  // тикер — как у биржи (TON), логотип — монеты в нашей базе (GRAM)
  const coin = baseCoin(symbol)
  const icon = iconOf(coinKey(symbol))
  // котировка пары (USDT / USDC) — маленьким логотипом поверх и «/ USDT» после тикера (владелец 28.11.2026: «а USDT где потерял?»)
  const quote = quoteCoin(symbol)
  const qIcon = quote ? iconOf(quote) : null
  const big = size === 'md' ? 24 : size === 'sm' ? 18 : 14
  const small = size === 'md' ? 13 : size === 'sm' ? 11 : 9
  const box = size === 'md' ? 'gap-2 rounded-md bg-surface-2 py-1 pr-2.5 pl-1 text-base' : size === 'sm' ? 'gap-1.5 rounded-md bg-surface-2 py-0.5 pr-2 pl-0.5 text-xs' : 'gap-1 text-xs'
  return (
    <span data-coin-chip={coin} data-quote={quote ?? undefined} title={symbol} className={`inline-flex max-w-full min-w-0 items-center align-middle font-semibold ${box} ${className}`}>
      <span className="relative shrink-0" style={{ width: big, height: big }}>
        <CoinIcon symbol={coin} icon={icon} size={big} />
        {quote && (
          <span data-quote-icon className="absolute -right-1 -bottom-1 rounded-full bg-surface-2 p-px">
            <CoinIcon symbol={quote} icon={qIcon} size={small} />
          </span>
        )}
      </span>
      <span className={`truncate ${quote ? 'ml-0.5' : ''}`}>
        {coin}
        {quote && <span className="font-normal text-muted">/{quote}</span>}
      </span>
    </span>
  )
}
