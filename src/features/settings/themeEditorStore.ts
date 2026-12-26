/**
 * Меню цветов поверх «Статистики» (settings/ThemeEditor), живёт в AppLayout: 'theme' — «Своя тема», 'pair' — «Свои цвета» плюса и минуса.
 * back — откуда открыли: туда и вернёмся (пара открывается из «Настройки → Оформление» и из-под календаря).
 */
import { useSyncExternalStore } from 'react'

export type EditorKind = 'theme' | 'pair'
type Open = { kind: EditorKind; back: string } | null

let open: Open = null
const listeners = new Set<() => void>()
export function setThemeEditor(v: Open) {
  open = v
  listeners.forEach((l) => l())
}
export const useThemeEditorOpen = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open,
  )
