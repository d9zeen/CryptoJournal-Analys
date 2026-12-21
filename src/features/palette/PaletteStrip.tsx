/**
 * Палитра прибыли / убытка — компактная полоска в двух местах: под календарём прибыли (под «Итогом месяца») и в «Настройки → Оформление».
 * Один компонент; inline — подпись и ссылка на тарифы в одну строку с плашками (под календарём), иначе подпись над ссылкой (настройки).
 * Выбор сразу перекрашивает страницу (applyPalette) и сохраняется в профиль.
 * На палитру — плашка W / L в её цветах (без подписей — выбор владельца; название только во всплывающей подсказке). Три палитры — всем; остальные на Basic под замком (ссылка на тарифы).
 */
import { useState } from 'react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { useProfile, useUpdateProfile, useUsage } from '@/features/settings/api'
import { applyPalette, canUsePalette, isPalette, PALETTES, type Palette } from '@/lib/palette'
import { dbErrorMessage } from '@/lib/errors'
import { radioKeys } from '@/lib/radioKeys'

export function PaletteStrip({ inline = false }: { inline?: boolean }) {
  const t = useT()
  const a = t.settings.appearance
  const { data: profile } = useProfile()
  const { data: usage } = useUsage()
  const update = useUpdateProfile()
  const [error, setError] = useState<string | null>(null)
  const plan = usage?.plan
  const current: Palette = isPalette(profile?.palette) && canUsePalette(profile.palette, plan) ? profile.palette : 'classic'
  const anyLocked = PALETTES.some((p) => !canUsePalette(p, plan))

  async function choose(p: Palette) {
    if (!canUsePalette(p, plan) || p === current) return
    setError(null)
    applyPalette(p) // сразу видно на странице
    try {
      await update.mutateAsync({ palette: p })
    } catch (e) {
      applyPalette(current)
      setError(dbErrorMessage(e, t))
    }
  }

  if (!usage) return null
  return (
    <div data-shot="palette" className={`flex flex-wrap gap-x-4 ${inline ? 'items-center gap-y-2 text-xs' : 'flex-col gap-y-2 text-sm'}`}>
      {/* в настройках (не inline) — крупнее: заголовок как у «Темы» и «Оттенка», плашки больше (владелец 21.12.2026) */}
      <div className="flex flex-wrap items-baseline gap-1 gap-x-3">
        <span className={inline ? 'text-muted' : 'text-base font-semibold'}>{a.palette}</span>
        {anyLocked && (
          <Link to="/settings#plan" className="flex items-center gap-1 font-semibold text-primary hover:underline">
            {a.paletteLocked}
          </Link>
        )}
      </div>
      <div role="radiogroup" aria-label={a.palette} onKeyDown={radioKeys} className={`flex flex-wrap ${inline ? 'gap-1.5' : 'gap-2'}`}>
        {PALETTES.map((p) => {
          const active = p === current
          const locked = !canUsePalette(p, plan)
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              aria-label={a.palettes[p]}
              title={locked ? `${a.palettes[p]} · ${a.paletteLocked}` : a.palettes[p]}
              disabled={locked}
              onClick={() => void choose(p)}
              data-palette={p}
              className={`relative flex items-center rounded-md border px-1.5 py-1.5 transition-colors disabled:cursor-not-allowed ${
                active ? 'border-primary bg-primary/10' : 'border-border bg-surface-2/40 hover:border-muted'
              }`}
            >
              {locked && (
                <svg viewBox="0 0 24 24" className="absolute top-1 right-1 size-3 text-muted" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
                  <rect x="5" y="11" width="14" height="9" rx="2" />
                  <path d="M8.5 11V8a3.5 3.5 0 017 0v3" strokeLinecap="round" />
                </svg>
              )}
              <span className={`flex gap-1 ${locked ? 'opacity-45' : ''}`}>
                <span className={`num flex items-center justify-center rounded bg-profit/15 font-bold text-profit ${inline ? 'size-6 text-xs' : 'size-8 text-sm'}`}>W</span>
                <span className={`num flex items-center justify-center rounded bg-loss/15 font-bold text-loss ${inline ? 'size-6 text-xs' : 'size-8 text-sm'}`}>L</span>
              </span>
            </button>
          )
        })}
      </div>
      {error && <span className="text-loss">{error}</span>}
    </div>
  )
}
