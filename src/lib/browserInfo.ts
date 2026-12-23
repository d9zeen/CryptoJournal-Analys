/**
 * Коротко о браузере для «Сообщить о проблеме»: «Chrome 142 · Windows · 1920×969». Длинная строка user agent в Телеграме нечитаема.
 * Порядок важен: Edge, Opera и Яндекс пишут в неё и «Chrome», а Chrome — ещё и «Safari».
 */
const BROWSERS: [RegExp, string][] = [
  [/YaBrowser\/(\d+)/, 'Yandex'],
  [/EdgA?\/(\d+)/, 'Edge'],
  [/OPR\/(\d+)/, 'Opera'],
  [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
  [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/Version\/(\d+).*Safari/, 'Safari'],
]
const SYSTEMS: [RegExp, string][] = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPod/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
]

export function browserInfo(ua: string, width: number, height: number): string {
  const found = BROWSERS.map(([re, name]) => ({ name, version: re.exec(ua)?.[1] })).find((b) => b.version)
  const system = SYSTEMS.find(([re]) => re.test(ua))?.[1]
  // незнакомый браузер — как есть, но не простынёй
  return [found ? `${found.name} ${found.version}` : ua.slice(0, 120), system, `${width}×${height}`].filter(Boolean).join(' · ')
}
