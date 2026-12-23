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

it('число не помещается в базу — «проверьте поля», а не «попробуйте ещё раз»', () => {
  const t = getT()
  expect(dbErrorMessage({ message: 'numeric field overflow', code: '22003' }, t)).toBe(t.errors.invalidData)
})
