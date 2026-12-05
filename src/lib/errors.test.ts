import { describe, expect, it } from 'vitest'
import { dbErrorMessage } from './errors'
import { getT } from '@/i18n'

describe('GUEST_FORBIDDEN — общий текст, не про оплату (аудит 04.12.2026)', () => {
  it('подключение / ссылка / скриншот у гостя демо', () => {
    const t = getT()
    const msg = dbErrorMessage({ message: 'GUEST_FORBIDDEN', code: '42501' }, t)
    expect(msg).toBe(t.errors.guestForbidden)
    expect(msg).not.toContain('оплат')
  })
})
