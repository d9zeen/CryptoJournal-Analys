import { useAutoSync } from './api'
import { useLateTrades } from './lateTrades'

/**
 * Автосинхронизация подключённых бирж (useAutoSync) — отдельным файлом: AppLayout подключает её лениво,
 * чтобы движок синхронизации, импорт и их зависимости не шли в первую загрузку сайта (аудит 04.12.2026, главная на медленном 3G).
 */
export default function AutoSync() {
  useAutoSync()
  useLateTrades()
  return null
}
