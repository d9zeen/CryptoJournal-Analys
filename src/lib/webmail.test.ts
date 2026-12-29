import { describe, expect, it } from 'vitest'
import { webmailUrl } from './webmail'

describe('webmailUrl — сайт почты по адресу', () => {
  it('известные почты', () => {
    expect(webmailUrl('a@gmail.com')).toBe('https://mail.google.com/')
    expect(webmailUrl(' Trader@Yandex.RU ')).toBe('https://mail.yandex.ru/')
    expect(webmailUrl('a@ya.ru')).toBe('https://mail.yandex.ru/')
    expect(webmailUrl('a@bk.ru')).toBe('https://e.mail.ru/')
    expect(webmailUrl('a@hotmail.co.uk')).toBe('https://outlook.live.com/mail/')
    expect(webmailUrl('a@proton.me')).toBe('https://mail.proton.me/')
  })
  it('своя почта на домене и похожие адреса — кнопки нет', () => {
    expect(webmailUrl('a@company.com')).toBeNull()
    expect(webmailUrl('a@notgmail.com')).toBeNull()
    expect(webmailUrl('a@gmail.com.evil.dev')).toBeNull()
    expect(webmailUrl('')).toBeNull()
  })
})
