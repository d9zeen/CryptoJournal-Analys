import { describe, expect, it } from 'vitest'
import { confirmedLately, isSignupReturn } from './confirmed'

describe('возврат по ссылке «Подтвердить почту»', () => {
  it('узнаёт только подтверждение регистрации со входом', () => {
    expect(isSignupReturn('#access_token=a.b.c&expires_in=3600&refresh_token=r&token_type=bearer&type=signup')).toBe(true)
    expect(isSignupReturn('#access_token=a.b.c&refresh_token=r&type=recovery')).toBe(false)
    expect(isSignupReturn('#access_token=a.b.c&refresh_token=r')).toBe(false) // Google
    expect(isSignupReturn('#type=signup')).toBe(false)
    expect(isSignupReturn('#error=access_denied&error_code=otp_expired&type=signup')).toBe(false)
    expect(isSignupReturn('#pricing')).toBe(false)
    expect(isSignupReturn('')).toBe(false)
  })

  it('чек открывается заново только в первый час', () => {
    const now = Date.parse('2026-12-29T17:00:00Z')
    expect(confirmedLately('2026-12-29T16:30:00Z', now)).toBe(true)
    expect(confirmedLately('2026-12-29T17:02:00Z', now)).toBe(true) // часы компьютера отстают
    expect(confirmedLately('2026-12-29T15:30:00Z', now)).toBe(false)
    expect(confirmedLately(undefined, now)).toBe(false)
  })
})
