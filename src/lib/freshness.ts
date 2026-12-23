/**
 * Сайт обновили, а вкладка осталась открытой со вчера: её файлов страниц на сервере уже нет (GitHub Pages хранит только последнюю сборку),
 * и переход на другую страницу падал с белым экраном (аудит 22.12.2026). Здесь — как это узнать и один раз перезагрузить вкладку.
 */
const KEY = 'cj-reloaded-for'

/** Главный файл сборки, с которой открыта вкладка: index-<хэш>.js */
const entryFile = () => document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src') ?? null

/** На сервере уже другая сборка? Нет связи или ответ непонятен — false: перезагрузка без интернета показала бы страницу ошибки браузера */
export async function isOutdated(): Promise<boolean> {
  const entry = entryFile()
  if (!entry) return false
  try {
    const res = await fetch(import.meta.env.BASE_URL, { cache: 'no-store' })
    if (!res.ok) return false
    const html = await res.text()
    return html.includes('type="module"') && !html.includes(entry)
  } catch {
    return false
  }
}

/** Перезагрузить вкладку, если вышла новая сборка; для одной и той же сборки — только раз (без бесконечного круга). true — перезагружаемся */
export async function reloadIfOutdated(): Promise<boolean> {
  const entry = entryFile()
  try {
    if (!entry || sessionStorage.getItem(KEY) === entry) return false
    if (!(await isOutdated())) return false
    sessionStorage.setItem(KEY, entry)
  } catch {
    // нет sessionStorage — не перезагружаем сами: не смогли бы остановиться
    return false
  }
  window.location.reload()
  return true
}
