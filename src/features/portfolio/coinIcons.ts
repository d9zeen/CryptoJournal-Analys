/**
 * Логотипы монет для плашек (CoinChip) и «Мозга» — без всей таблицы coins (аудит 04.12.2026: ~1141 монета с мини-графиками,
 * ~0,5 МБ на каждой странице ради нескольких логотипов). Плашки просят свои тикеры, запросы собираются в один (через 30 мс)
 * и идут только за этими монетами и только за полями логотипа: symbol, rank, price, icon, color.
 * Монет с одним тикером несколько — берём ту же, что «Портфель» (coinsBySymbol: с ценой, потом с большей капитализацией).
 * Полная таблица уже в кэше (открыт «Портфель») — берём из неё, без запроса.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { supabase } from '@/lib/supabase'
import { queryClient } from '@/lib/queryClient'
import { coinsBySymbol, type Coin } from '@/lib/calc/portfolio'

export type CoinLook = { icon: string | null; color: string | null }

const known = new Map<string, CoinLook | null>()
const asked = new Set<string>()
let queue = new Set<string>()
let timer = 0
let version = 0
const listeners = new Set<() => void>()
/** сколько раз ходили в базу — для тестов */
export const coinIconStats = { requests: 0 }

const notify = () => {
  version++
  listeners.forEach((l) => l())
}

/** из полной таблицы, если она уже загружена «Портфелем» */
function fromCache(key: string): CoinLook | null | undefined {
  const all = queryClient.getQueryData<Coin[]>(['coins'])
  if (!all) return undefined
  const c = coinsBySymbol(all).get(key)
  return c ? { icon: c.icon, color: c.color ?? null } : null
}

const CHUNK = 150

async function flush() {
  timer = 0
  const keys = [...queue]
  queue = new Set()
  for (let i = 0; i < keys.length; i += CHUNK) {
    const part = keys.slice(i, i + CHUNK)
    coinIconStats.requests++
    const { data, error } = await supabase.from('coins').select('id, symbol, rank, price, icon, color').in('symbol', part)
    if (error) {
      // не вышло (сеть) — спросим снова при следующей плашке
      part.forEach((k) => asked.delete(k))
      continue
    }
    const best = coinsBySymbol((data ?? []) as Coin[])
    for (const k of part) {
      const c = best.get(k)
      known.set(k, c ? { icon: c.icon, color: c.color ?? null } : null)
    }
  }
  notify()
}

/** попросить логотипы этих тикеров (coinKey); повторно не спрашиваем */
export function requestCoinIcons(keys: Iterable<string>) {
  let added = false
  for (const k of keys) {
    if (!k || asked.has(k) || known.has(k)) continue
    asked.add(k)
    const cached = fromCache(k)
    if (cached !== undefined) {
      known.set(k, cached)
      added = true
      continue
    }
    queue.add(k)
  }
  if (added) notify()
  if (queue.size && !timer) timer = window.setTimeout(() => void flush(), 30)
}

/** логотип и цвет монеты по тикеру; ещё не загружен / нет в базе — null */
export function coinLook(key: string): CoinLook | null {
  return known.get(key) ?? fromCache(key) ?? null
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/**
 * Хук: попросить тикеры и перерисоваться, когда их логотипы придут. enabled = false (гость на главной: таблица coins закрыта RLS) — без запросов.
 * Полная таблица пришла позже («Портфель») — тоже перерисуемся: подписка на кэш.
 */
export function useCoinLooks(keys: string[], enabled = true): (key: string) => CoinLook | null {
  useSyncExternalStore(subscribe, () => version)
  const sig = keys.join('|')
  useEffect(() => {
    if (enabled) requestCoinIcons(sig ? sig.split('|') : [])
  }, [sig, enabled])
  return coinLook
}

/** сброс (тесты) */
export function resetCoinIcons() {
  known.clear()
  asked.clear()
  queue.clear()
  coinIconStats.requests = 0
}
