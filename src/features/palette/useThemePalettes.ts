/** Какие палитры «плюса / минуса» подходят к теме на странице (lib/palette.ts palettesForTheme); сменили тему или оттенок — пересчитать */
import { useEffect, useState } from 'react'
import { palettesForTheme, type Palette } from '@/lib/palette'

export function useThemePalettes(): ReadonlySet<Palette> {
  const [fits, setFits] = useState(palettesForTheme)
  useEffect(() => {
    const seen = new MutationObserver(() => setFits(palettesForTheme()))
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-variant'] })
    return () => seen.disconnect()
  }, [])
  return fits
}
