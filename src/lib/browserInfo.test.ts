import { describe, expect, it } from 'vitest'
import { browserInfo } from './browserInfo'

const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)'

describe('browserInfo — браузер одной строкой', () => {
  it.each([
    [`${win} Chrome/142.0.0.0 Safari/537.36`, 'Chrome 142 · Windows · 1920×969'],
    [`${win} Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0`, 'Edge 142 · Windows · 1920×969'],
    [`${win} Chrome/140.0.0.0 Safari/537.36 OPR/125.0.0.0`, 'Opera 125 · Windows · 1920×969'],
    [`${win} Chrome/140.0.0.0 YaBrowser/25.10.0 Safari/537.36`, 'Yandex 25 · Windows · 1920×969'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15', 'Safari 18 · macOS · 1920×969'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0 Mobile/15E148 Safari/604.1', 'Chrome 142 · iPhone · 1920×969'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0', 'Firefox 144 · Linux · 1920×969'],
  ])('%s', (ua, expected) => {
    expect(browserInfo(ua, 1920, 969)).toBe(expected)
  })
  it('незнакомый браузер — начало его строки, не длиннее 120 символов', () => {
    expect(browserInfo('x'.repeat(500), 390, 844)).toBe(`${'x'.repeat(120)} · 390×844`)
  })
})
