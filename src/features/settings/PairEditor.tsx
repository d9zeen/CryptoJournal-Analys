/**
 * Меню «Свои цвета» (26.12.2026, владелец: «дать тоже возможность сделать свою»): плюс и минус — любые, та же палитра, что у «Своей темы».
 * Открывается поверх «Статистики» из «Настройки → Оформление» и из-под календаря. Пара одна на светлую и тёмную: светлоту под фон подбирает
 * lib/customTheme.ts (контраст ≥ 4,5), переключатель «Светлая | Тёмная» — только посмотреть. «Сохранить» — в профиль (palette = 'own', palette_own),
 * ✕ / Esc — вернуть как было. Плюс и минус почти одного цвета — предупреждаем, но не запрещаем.
 */
import { useEffect, useState } from 'react'
import { useT } from '@/i18n'
import { FormError } from '@/components/FormError'
import { PAIR_PARTS, pairFromText, pairFromTokens, pairToText, pairTooClose, pairTokens, type Mode, type Paint, type Pair, type PairPart } from '@/lib/customTheme'
import { dbErrorMessage } from '@/lib/errors'
import { applyPalette, chosenPalette, OWN, previewPair } from '@/lib/palette'
import { applyTheme, readTheme } from '@/lib/theme'
import { useProfile, useUpdateProfile, useUsage } from './api'
import { flash, ThemeEditorPanel, useCloseEditor } from './ThemeEditorPanel'

const toRgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`

export function PairEditor({ back }: { back: string }) {
  const t = useT()
  const own = t.settings.appearance.paletteOwn
  const { data: profile } = useProfile()
  const { data: usage } = useUsage()
  const update = useUpdateProfile()
  const [mode, setMode] = useState<Mode>(readTheme)
  // начинаем с сохранённой своей пары, а если её нет — с цветов, которые стоят сейчас
  const [start] = useState<Pair>(() => {
    const css = getComputedStyle(document.documentElement)
    return chosenPalette(profile, usage?.plan).own ?? pairFromTokens(readTheme(), (k) => css.getPropertyValue(k))
  })
  const [pair, setPair] = useState(start)
  const [part, setPart] = useState<PairPart>('up')
  const [error, setError] = useState<string | null>(null)
  const close = useCloseEditor(back, '[data-own-edit], [data-own-new]')

  useEffect(() => previewPair(pair), [pair])
  useEffect(() => applyTheme(mode), [mode])
  // закрыли — снова то, что выбрано (после «Сохранить» это уже своя пара)
  useEffect(
    () => () => {
      previewPair(null)
      applyTheme(readTheme())
    },
    [],
  )

  const colors = pairTokens(mode, pair)
  const pick = (p: PairPart) => {
    setPart(p)
    flash(document.querySelectorAll(p === 'up' ? 'main :is(.text-up, .text-profit, .bg-up)' : 'main :is(.text-down, .text-loss, .bg-down)'))
  }
  /** нажали на число, плашку или столбик — выбираем его цвет */
  const partOf = (el: Element): PairPart | null => {
    const up = toRgb(colors['--color-profit'])
    const down = toRgb(colors['--color-loss'])
    for (let e: Element | null = el, i = 0; e && i < 3; e = e.parentElement, i++) {
      const s = getComputedStyle(e)
      const used = [s.backgroundColor, s.fill, s.stroke, s.color]
      if (used.includes(up)) return 'up'
      if (used.includes(down)) return 'down'
    }
    return null
  }
  /** плюс — любой цвет, минус — с другой стороны круга: пара всегда различимая */
  const random = () => {
    const h = Math.round(Math.random() * 359)
    const one = (hue: number): Paint => ({ h: hue % 360, s: 0.65 + Math.random() * 0.35, l: 0.35 + Math.random() * 0.3 })
    setPair({ up: one(h), down: one(h + 120 + Math.round(Math.random() * 120)) })
  }
  const save = async () => {
    setError(null)
    const text = pairToText(pair)
    try {
      await update.mutateAsync({ palette: OWN, palette_own: text })
    } catch (e) {
      setError(dbErrorMessage(e, t))
      return
    }
    applyPalette(OWN, pairFromText(text))
    close()
  }

  return (
    <ThemeEditorPanel
      title={own.title}
      mode={mode}
      onMode={setMode}
      parts={PAIR_PARTS}
      paints={pair}
      part={part}
      onPart={pick}
      onPaint={(v) => setPair((p) => ({ ...p, [part]: v }))}
      partOf={partOf}
      onRandom={random}
      onReset={() => setPair(start)}
      onSave={() => void save()}
      saving={update.isPending}
      onClose={close}
      note={error ? <FormError message={error} /> : pairTooClose(pair) ? <p className="text-warning">{own.tooClose}</p> : null}
    />
  )
}
