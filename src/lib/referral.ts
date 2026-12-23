/**
 * «Пригласите друга» (0050): код из ссылки …/register?ref=КОД.
 * Код запоминаем в браузере на 30 дней: регистрация почтой отдаёт его в user_metadata.ref (начисляет триггер базы),
 * вход через Google — функцией claim_referral сразу после входа (AuthProvider). Дни начисляет только база.
 */
import { appUrl } from './url'

const KEY = 'cj-ref'
const TTL_MS = 30 * 86_400_000
const CODE = /^[A-Za-z0-9]{8}$/

/** ?ref=КОД в адресе — запомнить */
export function captureRef(search: string, now = Date.now()): void {
  const code = new URLSearchParams(search).get('ref')
  if (!code || !CODE.test(code)) return
  try {
    localStorage.setItem(KEY, JSON.stringify({ code: code.toUpperCase(), at: now }))
  } catch {
    /* хранилище закрыто — останется только ссылка */
  }
}

/** Запомненный код, если не старше 30 дней */
export function pendingRef(now = Date.now()): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { code?: string; at?: number } | null
    return v?.code && CODE.test(v.code) && typeof v.at === 'number' && now - v.at < TTL_MS ? v.code : null
  } catch {
    return null
  }
}

export function clearRef(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* нечего чистить */
  }
}

/** Ссылка-приглашение: сразу на регистрацию */
export const inviteUrl = (code: string) => `${appUrl('register')}?ref=${code}`
