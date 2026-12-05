import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles/theme.css'
import { App } from './App'
import { applyTheme, readTheme } from '@/lib/theme'
import { applyPalette, readPalette } from '@/lib/palette'
import { loadLang } from '@/i18n'
import { getLang } from '@/lib/locale'

// тема и палитра — до первой отрисовки, чтобы цвета не мигали
applyTheme(readTheme())
applyPalette(readPalette())

// Защита от «кликджекинга»: сайт не работает внутри чужой страницы (iframe).
// Заголовок frame-ancestors на GitHub Pages задать нельзя, поэтому проверяем в коде.
if (window.top !== window.self) {
  document.body.textContent = ''
} else {
  // словарь языка сайта — до первой отрисовки (второй язык грузится, только если его выберут)
  const render = () =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  loadLang(getLang()).then(render, render)
}
