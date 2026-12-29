/**
 * Человек пришёл по ссылке «Подтвердить почту» (29.12.2026): Supabase приводит на сайт с #access_token=…&type=signup в адресе и сам
 * входит, а адрес чистит. Поэтому пометку читаем сразу при загрузке файла, до этого. По ней вместо дневника открывается чек
 * «Принято» (auth/ConfirmedPage). Вход, сброс пароля и Google приходят с другой пометкой или без неё — чека нет.
 */
export function isSignupReturn(hash: string): boolean {
  const q = new URLSearchParams(hash.replace(/^#/, ''))
  return q.get('type') === 'signup' && Boolean(q.get('access_token'))
}

let arrived = typeof window !== 'undefined' && isSignupReturn(window.location.hash)

export const justConfirmed = () => arrived

/** «Открыть дневник» нажали — чек больше не показываем */
export function confirmedSeen() {
  arrived = false
}

/** Куда вести вошедшего со страниц входа и с главной */
export const afterLogin = () => (arrived ? '/confirmed' : '/dashboard')

/** Чек можно открыть заново (обновил страницу) в первый час после подтверждения; потом /confirmed ведёт в дневник */
const REOPEN_MS = 60 * 60_000
export function confirmedLately(confirmedAt: string | null | undefined, now = Date.now()): boolean {
  if (!confirmedAt) return false
  return Math.abs(now - Date.parse(confirmedAt)) < REOPEN_MS
}
