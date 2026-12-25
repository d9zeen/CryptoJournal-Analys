/**
 * «Что нового» (23.12.2026, владелец): короткий список заметных изменений — страница /whats-new (features/legal/WhatsNewPage),
 * строка в окошке «Поддержка» и маленькая точка у «Поддержки», пока человек не открыл страницу после последнего изменения.
 * Здесь — какие изменения и когда (свежие сверху); названия и пояснения — t.whatsNew.items[id] в словарях.
 * Новое изменение = строка сюда + тексты в ru.ts и en.ts.
 */
import { useSyncExternalStore } from 'react'

export const WHATS_NEW = [
  { id: 'tradePaper', date: '2026-12-25' },
  { id: 'newTrade', date: '2026-12-24' },
  { id: 'spotTrades', date: '2026-12-24' },
  { id: 'yearRecap', date: '2026-12-23' },
  { id: 'customTheme', date: '2026-12-23' },
  { id: 'report', date: '2026-12-23' },
  { id: 'eye', date: '2026-12-22' },
  { id: 'planCredit', date: '2026-12-22' },
  { id: 'shades', date: '2026-12-22' },
  { id: 'bybitEntry', date: '2026-12-20' },
  { id: 'lighter', date: '2026-12-19' },
  { id: 'monthRecap', date: '2026-12-12' },
] as const

export type WhatsNewId = (typeof WHATS_NEW)[number]['id']

/** Дата последнего изменения (YYYY-MM-DD) */
export const WHATS_NEW_LATEST = WHATS_NEW.reduce((max, x) => (x.date > max ? x.date : max), '')

const KEY = 'cj-whats-new-seen'
/** Точку показываем только про свежее: изменению больше 30 дней — человек его уже не ждёт */
const FRESH_DAYS = 30

/**
 * Есть ли новое, чего человек не видел: последнее изменение позже даты, когда он открывал страницу, и ему не больше 30 дней.
 * seen — дата из браузера (YYYY-MM-DD) или null, now — сегодня (YYYY-MM-DD).
 */
export function hasUnseen(latest: string, seen: string | null, now: string): boolean {
  if (!latest || (seen && seen >= latest)) return false
  const age = (Date.parse(`${now}T00:00:00Z`) - Date.parse(`${latest}T00:00:00Z`)) / 86_400_000
  return age >= 0 && age <= FRESH_DAYS
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

const listeners = new Set<() => void>()
let seenCache = readSeen()

/** Человек открыл страницу — всё, что там есть, он видел */
export function markWhatsNewSeen(): void {
  if (seenCache && seenCache >= WHATS_NEW_LATEST) return
  seenCache = WHATS_NEW_LATEST
  try {
    localStorage.setItem(KEY, WHATS_NEW_LATEST)
  } catch {
    /* нет хранилища — точка просто вернётся после перезагрузки */
  }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return
    seenCache = readSeen()
    l()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(l)
    window.removeEventListener('storage', onStorage)
  }
}

const today = () => new Date().toISOString().slice(0, 10)

/** Показывать ли точку у «Поддержки» */
export function useWhatsNewUnseen(): boolean {
  const seen = useSyncExternalStore(subscribe, () => seenCache, () => null)
  return hasUnseen(WHATS_NEW_LATEST, seen, today())
}
