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
  var BG = { warm: '#efe9dc', white: '#f5f7fb', sage: '#e9ece6', graphite: '#17181b', blue: '#0e1016', black: '#000000' }
  var variant = dark ? 'graphite' : 'warm'
  try {
    var v = localStorage.getItem(dark ? 'cj-theme-dark' : 'cj-theme-light')
    if (v && (dark ? v === 'blue' || v === 'black' : v === 'white' || v === 'sage')) variant = v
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
