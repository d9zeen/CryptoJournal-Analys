/**
 * «Оттенок» в «Настройки → Оформление» (04.12.2026; с 22.12.2026 — четыре): превью для включённого режима (светлая / тёмная), без названий — владелец:
 * «не ставь названия». Превью — маленькое окно в цветах оттенка: фон, карточка с двумя строками текста, кнопка (класс .tv-* в theme.css).
 * Стрелки ← → — по правилам ARIA (lib/radioKeys); подпись для дикторов — «Светлая, оттенок 2».
 */
import { fmt, useT } from '@/i18n'
import { radioKeys } from '@/lib/radioKeys'
import { setVariant, useTheme, useVariant, VARIANTS, type Variant } from '@/lib/theme'

export function ThemeVariants() {
  const t = useT()
  const a = t.settings.appearance
  const theme = useTheme()
  const current = useVariant(theme)
  const mode = theme === 'light' ? a.light : a.dark
  return (
    <div className="flex flex-col gap-2">
      <span className="text-base font-semibold">{a.variant}</span>
      <div role="radiogroup" aria-label={a.variant} onKeyDown={radioKeys} className="grid grid-cols-4 gap-2">
        {(VARIANTS[theme] as readonly Variant[]).map((v, i) => {
          const on = v === current
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              aria-label={fmt(a.variantLabel, { mode, n: i + 1 })}
              title={fmt(a.variantLabel, { mode, n: i + 1 })}
              data-variant-choice={v}
              onClick={() => setVariant(theme, v)}
              className={`rounded-lg p-0.5 outline-offset-2 transition-shadow focus-visible:outline-2 focus-visible:outline-primary ${
                on ? 'ring-2 ring-primary' : 'ring-1 ring-border hover:ring-muted'
              }`}
            >
              {/* превью: цвета оттенка (класс .tv-*), рамка выбора — цветами сайта (на кнопке снаружи) */}
              <span className={`tv-${theme}-${v} flex h-12 w-full items-end gap-2 sm:h-16 rounded-md bg-bg p-2`}>
                <span className="flex h-full flex-1 flex-col justify-center gap-1 rounded border border-border bg-surface px-1.5">
                  <span className="block h-2 w-full rounded-full bg-text" />
                  <span className="block h-2 w-2/3 rounded-full bg-muted" />
                </span>
                <span className="mb-0.5 block size-4 shrink-0 rounded-full bg-primary" />
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
