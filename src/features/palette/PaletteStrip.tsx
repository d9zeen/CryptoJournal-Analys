/**
 * Палитра прибыли / убытка — плашки W / L в двух местах: под календарём прибыли (inline, в строку) и в «Настройки → Оформление» (сеткой по 5, как «Оттенок» над ними).
 * Выбор сразу перекрашивает страницу (applyPalette) и сохраняется в профиль. Подписей нет — выбор владельца; название — во всплывающей подсказке.
 * 26.12.2026 (владелец: «как на проф сайтах… какие к ним подойдут… и сделать свою»): сверху — пары, которые подходят к нынешней теме (useThemePalettes),
 * остальные — по кнопке «Ещё N — к этой теме подходят хуже»; последняя плашка — своя пара (меню settings/ThemeEditor, kind 'pair').
 * Три палитры — всем; остальные и своя на Basic под замком (ссылка на тарифы), доступные — первыми.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { fmt, useT } from '@/i18n'
import { useProfile, useUpdateProfile, useUsage } from '@/features/settings/api'
import { setThemeEditor } from '@/features/settings/themeEditorStore'
import { applyPalette, canUsePalette, chosenPalette, OWN, PALETTES, type Palette, type PaletteChoice } from '@/lib/palette'
import { pairTokens } from '@/lib/customTheme'
import { dbErrorMessage } from '@/lib/errors'
import { radioKeys } from '@/lib/radioKeys'
import { useTheme } from '@/lib/theme'
import { useThemePalettes } from './useThemePalettes'

export function PaletteStrip({ inline = false }: { inline?: boolean }) {
  const t = useT()
  const a = t.settings.appearance
  const { data: profile } = useProfile()
  const { data: usage } = useUsage()
  const update = useUpdateProfile()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const mode = useTheme()
  const { fits, twins } = useThemePalettes()
  const [all, setAll] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const plan = usage?.plan
  const { palette: current, own } = chosenPalette(profile, plan)
  const paid = canUsePalette(OWN, plan)
  // выбрали пару из «Ещё N» — она переезжает наверх, фокус клавиатуры едет за ней
  const box = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    box.current?.querySelector<HTMLElement>(`[data-palette="${current}"]`)?.focus({ preventScroll: true })
  }, [current])

  async function choose(p: PaletteChoice) {
    if (!canUsePalette(p, plan) || p === current) return
    setError(null)
    moved.current = p !== OWN && !fits.has(p)
    applyPalette(p, own) // сразу видно на странице
    try {
      await update.mutateAsync({ palette: p })
    } catch (e) {
      moved.current = false
      applyPalette(current, own)
      setError(dbErrorMessage(e, t))
    }
  }
  const edit = () => {
    setThemeEditor({ kind: 'pair', back: pathname === '/settings' ? '/settings#look' : pathname })
    navigate('/dashboard')
  }

  if (!usage) return null
  // доступные на тарифе — первыми; выбранная (а на Basic и все бесплатные) видна всегда, даже если к этой теме подходит хуже
  // две пары с одинаковыми цветами на этой теме — одна плашка: выбранная, а если не выбрана ни одна — первая
  const hidden = new Set([...twins].map(([twin, first]) => (twin === current ? first : twin)))
  const shown = PALETTES.filter((p) => !hidden.has(p))
  const order = [...shown].sort((x, y) => Number(canUsePalette(y, plan)) - Number(canUsePalette(x, plan)))
  const main = order.filter((p) => fits.has(p) || p === current || (!paid && canUsePalette(p, plan)))
  const rest = order.filter((p) => !main.includes(p))
  const locked = shown.filter((p) => !canUsePalette(p, plan)).length
  const lockedText = fmt(a.paletteLocked, { n: locked })
  const grid = inline ? 'flex flex-wrap gap-1.5' : 'grid grid-cols-4 gap-2 sm:grid-cols-5'
  const frame = (on: boolean) =>
    `relative flex items-center justify-center rounded-md border px-1.5 py-1.5 transition-colors disabled:cursor-not-allowed ${on ? 'border-primary bg-primary/10' : 'border-border bg-surface-2/40 hover:border-muted'}`
  const cell = `num flex items-center justify-center rounded font-bold ${inline ? 'size-6 text-xs' : 'h-8 flex-1 text-sm'}`

  const tile = (p: PaletteChoice, style?: CSSProperties, first = false) => {
    const active = p === current
    const lock = !canUsePalette(p, plan)
    const name = p === OWN ? a.paletteOwn.title : a.palettes[p as Palette]
    return (
      <button
        key={p}
        type="button"
        role="radio"
        aria-checked={active}
        tabIndex={active || first ? 0 : -1}
        aria-label={name}
        title={lock ? `${name} · ${lockedText}` : name}
        disabled={lock}
        onClick={() => void choose(p)}
        data-palette={p}
        style={style}
        className={frame(active)}
      >
        {lock && <Lock />}
        <span className={`flex gap-1 ${inline ? '' : 'w-full'} ${lock ? 'opacity-45' : ''}`}>
          <span className={`${cell} bg-profit/15 text-profit`}>W</span>
          <span className={`${cell} bg-loss/15 text-loss`}>L</span>
        </span>
      </button>
    )
  }

  return (
    <div ref={box} data-shot="palette" className={`flex flex-wrap gap-x-4 ${inline ? 'items-center gap-y-2 text-xs' : 'flex-col gap-y-2 text-sm'}`}>
      {/* в настройках (не inline) — крупнее: заголовок как у «Темы» и «Оттенка», плашки больше (владелец 21.12.2026) */}
      <div className={`flex flex-wrap items-baseline gap-1 gap-x-3 ${inline ? '' : 'justify-between'}`}>
        <span className={inline ? 'text-muted' : 'text-base font-semibold'}>{a.palette}</span>
        {locked > 0 && (
          <Link to="/settings#plan" className="flex items-center gap-1 font-semibold text-primary hover:underline">
            {lockedText}
          </Link>
        )}
        {current === OWN && (
          <button type="button" data-own-edit onClick={edit} className="text-primary hover:underline">
            {a.paletteOwn.edit}
          </button>
        )}
      </div>
      <div className={grid}>
        <div role="radiogroup" aria-label={a.palette} onKeyDown={radioKeys} className="contents">
          {main.map((p) => tile(p))}
          {paid && own && tile(OWN, pairTokens(mode, own) as CSSProperties)}
        </div>
        {!(paid && own) && (
          <button
            type="button"
            data-own-new
            disabled={!paid}
            onClick={edit}
            title={paid ? a.paletteOwn.title : `${a.paletteOwn.title} · ${lockedText}`}
            className={`${frame(false)} text-muted enabled:hover:text-text`}
          >
            {!paid && <Lock />}
            <span className={`flex items-center gap-1 ${inline ? 'h-6 px-1' : 'h-8'} ${paid ? '' : 'opacity-60'}`}>
              <svg viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                <path d="M12 5v14M5 12h14" />
              </svg>
              {a.paletteOwn.add}
            </span>
          </button>
        )}
      </div>
      {rest.length > 0 && (
        <>
          <button type="button" data-palette-more aria-expanded={all} onClick={() => setAll(!all)} title={inline ? fmt(a.paletteMore, { n: rest.length }) : undefined} className={`flex items-center gap-1 text-muted hover:text-text ${inline ? '' : 'self-start'}`}>
            {inline ? fmt(a.paletteMoreShort, { n: rest.length }) : fmt(a.paletteMore, { n: rest.length })}
            <svg viewBox="0 0 24 24" className={`size-3.5 shrink-0 transition-transform ${all ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
          {all && (
            <div role="radiogroup" aria-label={fmt(a.paletteMore, { n: rest.length })} data-palette-rest onKeyDown={radioKeys} className={grid}>
              {rest.map((p, i) => tile(p, undefined, i === 0))}
            </div>
          )}
        </>
      )}
      {error && <span className="text-loss">{error}</span>}
    </div>
  )
}

const Lock = () => (
  <svg viewBox="0 0 24 24" className="absolute top-1 right-1 size-3 text-muted" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8.5 11V8a3.5 3.5 0 017 0v3" strokeLinecap="round" />
  </svg>
)
