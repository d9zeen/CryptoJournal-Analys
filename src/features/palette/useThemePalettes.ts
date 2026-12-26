/** Какие палитры «плюса / минуса» подходят к теме на странице (lib/palette.ts themePalettes); сменили тему или оттенок — пересчитать */
import { useEffect, useState } from 'react'
import { themePalettes, type ThemePalettes } from '@/lib/palette'

export function useThemePalettes(): ThemePalettes {
  const [now, setNow] = useState(themePalettes)
  useEffect(() => {
    const seen = new MutationObserver(() => setNow(themePalettes()))
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant'] })
    return () => seen.disconnect()
  }, [])
  return now
}
