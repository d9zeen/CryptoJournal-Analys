/** Открыто ли меню «Своя тема» (settings/ThemeEditor). Открывается из «Настройки → Оформление», живёт в AppLayout поверх «Статистики» */
import { useSyncExternalStore } from 'react'

let open = false
const listeners = new Set<() => void>()
export function setThemeEditorOpen(v: boolean) {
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
