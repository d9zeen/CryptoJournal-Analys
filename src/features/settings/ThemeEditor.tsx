/**
 * Меню «Своя тема» (23.12.2026, выбор владельца — «Обычная палитра» из живых макетов). Открывается из «Настройки → Оформление»
 * поверх «Статистики»: там видны все пять частей сразу. Выбрал часть (кружок или нажал прямо на неё на странице) — красится только она.
 * У светлой и тёмной — свои краски. «Сохранить» — запомнить (localStorage), ✕ / Esc / уход со страницы — вернуть как было.
 * Расчёт цветов — lib/customTheme.ts, само меню — ThemeEditorPanel. Плюс и минус — отдельное меню PairEditor (kind 'pair').
 */
import { useEffect, useState } from 'react'
import { useT } from '@/i18n'
import { PARTS, type CustomTheme, type Mode, type Paint, type Part } from '@/lib/customTheme'
import { applyTheme, readTheme, saveCustomThemes, startingTheme } from '@/lib/theme'
import { flash, ThemeEditorPanel, useCloseEditor } from './ThemeEditorPanel'
import { PairEditor } from './PairEditor'
import type { EditorKind } from './themeEditorStore'

/** линия графика на странице — svg, где есть цвет --color-chart */
const CHART = '[stroke="var(--color-chart)"], .stroke-chart'

/** какую часть сайта нажали */
function partOf(el: Element): Part {
  if (el.closest('header') && el.closest('a')?.querySelector('canvas')) return 'logo'
  if (el.closest('.bg-primary')) return 'buttons'
  if (el.closest('svg')?.querySelector(CHART)) return 'chart'
  return el.closest('.bg-surface') ? 'cards' : 'bg'
}

const all = (sel: string) => [...document.querySelectorAll(sel)]
const onPage: Record<Part, () => Element[]> = {
  logo: () => all('header canvas'),
  buttons: () => all('main button.bg-primary, main a.bg-primary, header .bg-primary'),
  chart: () => all(CHART).map((e) => e.closest('svg')!),
  cards: () => all('main .bg-surface, header nav'),
  bg: () => all('main'),
}

export default function ThemeEditor({ kind, back }: { kind: EditorKind; back: string }) {
  return kind === 'pair' ? <PairEditor back={back} /> : <SiteThemeEditor back={back} />
}

function SiteThemeEditor({ back }: { back: string }) {
  const t = useT()
  const [mode, setMode] = useState<Mode>(readTheme)
  // краски при открытии (к ним возвращает «Сбросить») и нынешние
  const [start] = useState(() => ({ light: startingTheme('light'), dark: startingTheme('dark') }))
  const [draft, setDraft] = useState<Record<Mode, CustomTheme>>(start)
  const [part, setPart] = useState<Part>('buttons')
  const theme = draft[mode]
  const close = useCloseEditor(back, '[data-custom-theme]')

  const pick = (p: Part) => {
    setPart(p)
    flash(onPage[p]())
  }
  const paint = (v: Paint) => setDraft((d) => ({ ...d, [mode]: { ...d[mode], [part]: v } }))

  useEffect(() => applyTheme(mode, theme), [mode, theme])
  // закрыли без сохранения — страница снова как была; после «Сохранить» это уже своя тема
  useEffect(() => () => applyTheme(readTheme()), [])

  const save = () => {
    const changed = (['light', 'dark'] as const).filter((m) => m === mode || draft[m] !== start[m])
    saveCustomThemes(mode, Object.fromEntries(changed.map((m) => [m, draft[m]])))
    close()
  }
  const random = () => {
    const surface = part === 'bg' || part === 'cards'
    paint({ h: Math.round(Math.random() * 359), s: 0.5 + Math.random() * 0.5, l: surface ? theme[part].l : 0.35 + Math.random() * 0.35 })
  }

  return (
    <ThemeEditorPanel
      title={t.settings.appearance.custom.title}
      mode={mode}
      onMode={setMode}
      parts={PARTS}
      paints={theme}
      part={part}
      onPart={pick}
      onPaint={paint}
      partOf={partOf}
      onRandom={random}
      onReset={() => setDraft((d) => ({ ...d, [mode]: start[mode] }))}
      onSave={save}
      onClose={close}
    />
  )
}
