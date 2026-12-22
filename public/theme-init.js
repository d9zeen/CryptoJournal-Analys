// Тема до первой отрисовки, чтобы не мигал фон. Логика — как readTheme / applyTheme в src/lib/theme.ts.
// Светлая по умолчанию; тёмная — только если пользователь её выбрал (cj-theme-v2 = 'dark'; ключ как в src/lib/theme.ts).
;(function () {
  var dark = false
  try {
    dark = localStorage.getItem('cj-theme-v2') === 'dark'
  } catch (e) {
    // хранилище недоступно — остаётся светлая по умолчанию
  }
  if (!dark) document.documentElement.dataset.theme = 'light'
  // оттенок режима (04.12.2026; ключи и значения — как VARIANTS в src/lib/theme.ts, фоны — --color-bg из theme.css)
  var BG = dark
    ? { graphite: '#17181b', blue: '#0e1016', black: '#000000', cobalt: '#101113', ink: '#0c0c0b', honey: '#12110f' }
    : { warm: '#efe9dc', white: '#f5f7fb', sage: '#e9ece6', cobalt: '#f2f4f7', ink: '#f6f6f5', honey: '#f5f4f2' }
  var variant = dark ? 'graphite' : 'warm'
  try {
    var v = localStorage.getItem(dark ? 'cj-theme-dark' : 'cj-theme-light')
    if (v && Object.prototype.hasOwnProperty.call(BG, v)) variant = v
  } catch (e) {
    // хранилище недоступно — основной оттенок
  }
  if (variant !== 'warm' && variant !== 'graphite') document.documentElement.dataset.variant = variant
  var m = document.querySelector('meta[name="theme-color"]')
  if (m) m.setAttribute('content', BG[variant])
})()
// Язык до первой отрисовки: <html lang> (для экранных дикторов и переносов). Ключ и значения — как в src/lib/locale.ts, по умолчанию английский.
;(function () {
  try {
    var l = localStorage.getItem('cj-lang')
    if (l === 'ru' || l === 'en') document.documentElement.lang = l
  } catch (e) {
    // хранилище недоступно — остаётся lang="en" из index.html
  }
})()
// Шрифты первого экрана — предзагрузка для языка сайта (адреса с хешем сборки кладёт vite.config.ts → <meta name="cj-fonts">)
;(function () {
  var m = document.querySelector('meta[name="cj-fonts"]')
  if (!m) return
  var lang = document.documentElement.lang === 'ru' ? 'ru' : 'en'
  var parts = (m.getAttribute('content') || '').split(';')
  for (var i = 0; i < parts.length; i++) {
    var kv = parts[i].split(':')
    if (kv[0] !== lang || !kv[1]) continue
    var urls = kv[1].split(',')
    for (var j = 0; j < urls.length; j++) {
      var link = document.createElement('link')
      link.rel = 'preload'
      link.as = 'font'
      link.type = 'font/woff2'
      link.crossOrigin = 'anonymous'
      link.href = urls[j]
      document.head.appendChild(link)
    }
  }
})()
