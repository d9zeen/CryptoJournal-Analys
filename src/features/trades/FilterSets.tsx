/**
 * «Наборы» — сохранённые фильтры списка сделок (владелец 23.12.2026: «„Шорты SOL в минус“ — включать одной кнопкой»;
 * «не добавляй новую полосу плашек» — поэтому одна кнопка рядом с «Фильтрами» и окошко под ней).
 * В окошке: наборы (нажал — включились фильтры и сортировка), карандаш — переименовать, корзина — удалить, внизу — сохранить то, что включено сейчас.
 * На экране ровно тот вид, что в наборе, — на кнопке его название. Название уже есть — «Заменить»: в набор запишутся новые фильтры.
 * Период в набор не входит (он и в адресе не хранится), вкладка рынка — входит. Окошко закрывается как «Поддержка»: Esc, клик мимо, выбор набора.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { fmt, useT } from '@/i18n'
import { LoadError } from '@/components/LoadError'
import { useConfirm } from '@/components/ui/useConfirm'
import { dbErrorMessage } from '@/lib/errors'
import type { FilterSet } from '@/types/db'
import { SET_LIMIT, SET_NAME_MAX, useFilterSetMutations, useFilterSets } from './filterSetsApi'
import { sameView } from './filters'

const WIDTH = 320
const ICON = 'grid size-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-text'
const FIELD = 'h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-2.5 text-sm text-text field-focus placeholder:text-muted/70'

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)
const PENCIL = 'M4 20h4L19 9l-4-4L4 16v4zm9-13 4 4'
const TRASH = 'M5 7h14M10 7V4.5h4V7m-7.5 0 .8 12.5h9.4L17.5 7M10 11v5m4-5v5'
const CHECK = 'M5 12.5 10 17.5 19 7'

export function FilterSets({ query, onApply }: { /** фильтры и сортировка на экране строкой адреса; '' — ничего не включено */ query: string; onApply: (query: string) => void }) {
  const t = useT()
  const s = t.trades.sets
  const setsQuery = useFilterSets()
  const { save, rename, remove } = useFilterSetMutations()
  const [confirmDialog, ask] = useConfirm()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** окошко — под кнопкой, но целиком на экране: насколько сдвинуть влево */
  const [shift, setShift] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()

  const close = () => {
    setOpen(false)
    setEditing(null)
    setError(null)
  }
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      // Esc в окне «Удалить набор?» закрывает только его
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return
      close()
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (setsQuery.data?.ready === false) return null
  const sets = setsQuery.data?.sets ?? []
  const active = query ? sets.find((x) => sameView(x.query, query)) : undefined
  const typed = name.trim()
  const same = sets.find((x) => x.name === typed)

  const run = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(dbErrorMessage(e, t))
      return false
    }
  }
  const row = (x: FilterSet) =>
    editing === x.id ? (
      <Rename
        name={x.name}
        onCancel={() => setEditing(null)}
        onSave={async (next) => {
          if (next === x.name || (await run(() => rename.mutateAsync({ id: x.id, name: next })))) setEditing(null)
        }}
      />
    ) : (
      <>
        <button
          type="button"
          data-set={x.id}
          aria-pressed={x === active}
          title={x.name}
          onClick={() => {
            onApply(x.query)
            close()
            button.current?.focus()
          }}
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left text-sm transition-colors hover:bg-surface-2"
        >
          <span className={`truncate ${x === active ? 'font-semibold' : ''}`}>{x.name}</span>
          {x === active && (
            <span className="ml-auto text-primary-ink">
              <Icon d={CHECK} />
            </span>
          )}
        </button>
        <button type="button" onClick={() => setEditing(x.id)} aria-label={fmt(s.rename, { name: x.name })} title={fmt(s.rename, { name: x.name })} className={ICON}>
          <Icon d={PENCIL} />
        </button>
        <button
          type="button"
          onClick={async () => {
            if (await ask({ title: fmt(s.deleteConfirm, { name: x.name }), text: s.deleteText, confirm: t.common.delete })) await run(() => remove.mutateAsync(x.id))
          }}
          aria-label={fmt(s.delete, { name: x.name })}
          title={fmt(s.delete, { name: x.name })}
          className={ICON}
        >
          <Icon d={TRASH} />
        </button>
      </>
    )

  let foot: ReactNode
  if (!query) foot = <p className="px-2.5 py-1 text-xs text-muted">{s.nothing}</p>
  else if (active) foot = null
  else if (sets.length >= SET_LIMIT && !same) foot = <p className="px-2.5 py-1 text-xs text-muted">{fmt(s.limit, { n: SET_LIMIT })}</p>
  else
    foot = (
      <form
        data-set-save
        className="flex flex-col gap-2 px-2.5 py-1"
        onSubmit={async (e) => {
          e.preventDefault()
          if (typed && !save.isPending && (await run(() => save.mutateAsync({ id: same?.id, name: typed, query })))) setName('')
        }}
      >
        <label htmlFor={`${id}-name`} className="text-xs text-muted">
          {s.saveLabel}
        </label>
        <span className="flex gap-2">
          <input id={`${id}-name`} value={name} maxLength={SET_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder={s.placeholder} autoComplete="off" className={FIELD} />
          <button
            type="submit"
            disabled={!typed || save.isPending}
            className="h-9 shrink-0 rounded-lg bg-primary px-3 text-sm font-medium text-on-primary transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-50"
          >
            {same ? s.replace : s.save}
          </button>
        </span>
      </form>
    )

  return (
    <div ref={root} className="relative">
      {confirmDialog}
      <button
        ref={button}
        type="button"
        data-filter-sets
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          const box = button.current!.getBoundingClientRect()
          const width = Math.min(WIDTH, window.innerWidth - 32)
          setShift(Math.min(0, document.documentElement.clientWidth - 16 - width - box.left))
          if (open) close()
          else setOpen(true)
        }}
        className={`flex h-9 max-w-52 items-center gap-1.5 rounded-lg border bg-surface-2 px-3 text-sm font-medium transition-colors hover:border-muted ${active ? 'border-primary text-text' : 'border-border text-text'}`}
      >
        <span className="truncate">{active ? active.name : s.button}</span>
        <svg viewBox="0 0 16 16" className={`size-3.5 shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div
          id={id}
          role="dialog"
          aria-label={s.title}
          data-filter-sets-panel
          style={{ left: shift, width: `min(${WIDTH}px, calc(100vw - 32px))` }}
          className="rise absolute top-full z-30 mt-2 flex flex-col gap-2 rounded-xl border border-border bg-surface p-2 text-text shadow-xl"
        >
          {setsQuery.isError && !setsQuery.data ? (
            <LoadError queries={[setsQuery]} inline />
          ) : setsQuery.isPending ? (
            <p className="px-2.5 py-1 text-sm text-muted">{t.common.loading}</p>
          ) : (
            <>
              {sets.length > 0 && (
                <ul aria-label={s.title} className="max-h-72 overflow-y-auto">
                  {sets.map((x) => (
                    <li key={x.id} className="flex items-center">
                      {row(x)}
                    </li>
                  ))}
                </ul>
              )}
              {foot && <div className={sets.length ? 'border-t border-border pt-2' : ''}>{foot}</div>}
            </>
          )}
          {error && (
            <p role="alert" className="px-2.5 pb-1 text-xs text-loss">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** Переименовать прямо в строке: Enter — готово, Esc — как было */
function Rename({ name, onSave, onCancel }: { name: string; onSave: (name: string) => void; onCancel: () => void }) {
  const t = useT()
  const [value, setValue] = useState(name)
  return (
    <form
      data-set-rename
      className="flex min-w-0 flex-1 items-center gap-1"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.nativeEvent.stopImmediatePropagation()
        onCancel()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) onSave(value.trim())
        else onCancel()
      }}
    >
      <input autoFocus value={value} maxLength={SET_NAME_MAX} onChange={(e) => setValue(e.target.value)} aria-label={t.trades.sets.nameLabel} autoComplete="off" className={FIELD} />
      <button type="submit" className="h-9 shrink-0 rounded-lg px-2.5 text-sm font-medium transition-colors hover:bg-surface-2">
        {t.settings.lists.done}
      </button>
    </form>
  )
}
