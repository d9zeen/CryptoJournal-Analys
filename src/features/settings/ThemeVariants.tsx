/**
 * «Оттенок» в «Настройки → Оформление» (04.12.2026; с 22.12.2026 — четыре): превью для включённого режима (светлая / тёмная), без названий — владелец:
 * «не ставь названия». Превью — маленькое окно в цветах оттенка: фон, карточка с двумя строками текста, кнопка (класс .tv-* в theme.css).
 * Пятая плитка (23.12.2026) — «Своя тема»: ещё нет — открывает меню (ThemeEditor) поверх «Статистики», есть — включает её, включена — «Изменить цвета».
 * Стрелки ← → — по правилам ARIA (lib/radioKeys); подпись для дикторов — «Светлая, оттенок 2».
 */
import type { CSSProperties } from 'react'
import { useNavigate } from 'react-router'
import { fmt, useT } from '@/i18n'
import { customTokens, readCustom } from '@/lib/customTheme'
import { radioKeys } from '@/lib/radioKeys'
import { CUSTOM, setVariant, useTheme, useVariant, VARIANTS, type Variant } from '@/lib/theme'
import { setThemeEditor } from './themeEditorStore'

export function ThemeVariants() {
  const t = useT()
  const a = t.settings.appearance
  const theme = useTheme()
  const current = useVariant(theme)
  const mode = theme === 'light' ? a.light : a.dark
  const navigate = useNavigate()
  const own = readCustom(theme)
  const ownOn = current === CUSTOM
  const edit = () => {
    setThemeEditor({ kind: 'theme', back: '/settings#look' })
    navigate('/dashboard')
  }
  const frame = (on: boolean) => `rounded-lg p-0.5 outline-offset-2 transition-shadow focus-visible:outline-2 focus-visible:outline-primary ${on ? 'ring-2 ring-primary' : 'ring-1 ring-border hover:ring-muted'}`
  /** превью: маленькое окно — фон, карточка с двумя строками, кнопка */
  const mini = (
    <>
      <span className="flex h-full flex-1 flex-col justify-center gap-1 rounded border border-border bg-surface px-1.5">
        <span className="block h-2 w-full rounded-full bg-text" />
        <span className="block h-2 w-2/3 rounded-full bg-muted" />
      </span>
      <span className="mb-0.5 block size-4 shrink-0 rounded-full bg-primary" />
    </>
  )
  const box = 'flex h-12 w-full items-end gap-2 rounded-md bg-bg p-2 sm:h-16'
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-base font-semibold">{a.variant}</span>
        {ownOn && (
          <button type="button" data-custom-edit onClick={edit} className="text-sm text-primary hover:underline">
            {a.custom.edit}
          </button>
        )}
      </div>
      <div className="grid grid-cols-5 gap-2">
        <div role="radiogroup" aria-label={a.variant} onKeyDown={radioKeys} className="col-span-4 grid grid-cols-4 gap-2">
          {(VARIANTS[theme] as readonly Variant[]).map((v, i) => {
            const on = v === current
            return (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on || (ownOn && i === 0) ? 0 : -1}
                aria-label={fmt(a.variantLabel, { mode, n: i + 1 })}
                title={fmt(a.variantLabel, { mode, n: i + 1 })}
                data-variant-choice={v}
                onClick={() => setVariant(theme, v)}
                className={frame(on)}
              >
                {/* превью: цвета оттенка (класс .tv-*), рамка выбора — цветами сайта (на кнопке снаружи) */}
                <span className={`tv-${theme}-${v} ${box}`}>{mini}</span>
              </button>
            )
          })}
        </div>
        <button type="button" data-custom-theme aria-pressed={ownOn} aria-label={a.custom.title} title={a.custom.title} onClick={() => (own && !ownOn ? setVariant(theme, CUSTOM) : edit())} className={frame(ownOn)}>
          {own ? (
            <span style={customTokens(theme, own) as CSSProperties} className={box}>
              {mini}
            </span>
          ) : (
            <span className="flex h-12 w-full flex-col items-center justify-center gap-0.5 rounded-md bg-surface-2 text-muted sm:h-16">
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span className="hidden text-xs sm:block">{a.custom.title}</span>
            </span>
          )}
        </button>
      </div>
    </div>
  )
}
