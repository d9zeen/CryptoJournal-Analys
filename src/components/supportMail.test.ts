import { describe, expect, it } from 'vitest'
import { mailHref } from './SupportMenu'

describe('mailHref — письмо в поддержку', () => {
  it('Gmail — окно нового письма в Gmail с адресом, темой и текстом', () => {
    const h = mailHref('help@x.com', 'Вопрос', '\nID: 1', true)
    expect(h.startsWith('https://mail.google.com/mail/?view=cm&fs=1&to=help%40x.com&su=')).toBe(true)
    expect(decodeURIComponent(h)).toContain('su=Вопрос&body=\nID: 1')
  })
  it('остальные — mailto; без текста нет body', () => {
    expect(mailHref('help@x.com', 'Q & A', '', false)).toBe('mailto:help@x.com?subject=Q%20%26%20A')
  })
})
