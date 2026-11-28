/**
 * «Скрыть суммы» (владелец 28.11.2026): одним переключателем все суммы в $ на сайте — «••••»,
 * проценты и R остаются (для стримов и скриншотов, как «глаз» у Bybit). Запоминается в этом браузере (localStorage).
 * Форматирование — src/lib/format.ts (formatUsd, formatPnl, formatPnlShort, formatUsdShort, formatAmount);
 * смена перерисовывает всё приложение (key у RouterProvider в App.tsx), как смена языка.
 */
import { useSyncExternalStore } from 'react'

const KEY = 'cj-hide-amounts'

function read(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === '1'
  } catch {
    return false
  }
}

let hidden = read()
const listeners = new Set<() => void>()

export const amountsHidden = (): boolean => hidden

export function setAmountsHidden(v: boolean): void {
  if (v === hidden) return
  hidden = v
  try {
    globalThis.localStorage?.setItem(KEY, v ? '1' : '0')
  } catch {
    /* нет хранилища — просто не запомнится */
  }
  listeners.forEach((f) => f())
}

function subscribe(f: () => void): () => void {
  listeners.add(f)
  return () => listeners.delete(f)
}

export function useAmountsHidden(): boolean {
  return useSyncExternalStore(subscribe, amountsHidden, amountsHidden)
}
