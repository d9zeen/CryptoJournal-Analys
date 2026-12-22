/**
 * «Теги» внутри «Оформления» (владелец 22.12.2026: «в одну, компактненько и красиво» — вместо отдельной вкладки с тремя карточками):
 * одна карточка, три строки — сетапы, ошибки, эмоции. Правка прямо в плашке: нажал — название, «Скрыть», «Удалить»; «+ Добавить» — в конце строки.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useLocation } from 'react-router'
import { fmt, useT } from '@/i18n'
import { Alert } from '@/components/ui/Alert'
import { useConfirm } from '@/components/ui/useConfirm'
import { dbErrorMessage } from '@/lib/errors'
import type { ListItem, ListKind } from '@/types/db'
import { useList, useListMutations } from './api'
import { Block, ROWS } from './parts'

const CHIP = 'inline-flex h-9 max-w-full items-center rounded-full border px-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const INPUT = 'h-full w-40 min-w-0 flex-1 rounded-full bg-transparent pl-3.5 text-sm text-text outline-none placeholder:text-muted'
const ACT = 'h-7 shrink-0 rounded-full px-2.5 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50'
/** плашка в правке: поле и действия в одной рамке; на узком телефоне действия переносятся под поле */
const FORM = 'flex min-h-9 max-w-full flex-wrap items-center gap-0.5 rounded-2xl border border-primary bg-surface-2 pr-1 sm:rounded-full'

export function TagsBlock({ className }: { className?: string }) {
  const t = useT()
  const { hash } = useLocation()
  const ref = useRef<HTMLDivElement>(null)
  // старые ссылки /settings#tags и #lists открывают «Оформление» — сразу к тегам
  useEffect(() => {
    if (hash === '#tags' || hash === '#lists') ref.current?.scrollIntoView({ block: 'nearest' })
  }, [hash])
  return (
    <Block name="tags" title={t.settings.lists.title} hint={t.settings.lists.titleHint} className={className}>
      <div ref={ref} data-lists className={ROWS}>
        <TagRow kind="setups" />
        <TagRow kind="mistake_tags" />
        <TagRow kind="emotions" />
      </div>
    </Block>
  )
}

function TagRow({ kind }: { kind: ListKind }) {
  const t = useT()
  const l = t.settings.lists
  const { data: items = [], isLoading } = useList(kind)
  const { add, update, remove } = useListMutations(kind)
  const [confirmDialog, ask] = useConfirm()
  /** id плашки в правке, 'new' — поле новой */
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const list = useRef<HTMLUListElement>(null)

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(dbErrorMessage(e, t))
      return false
    }
  }
  /** закрыли правку — фокус обратно на плашку (клавиатура не теряется) */
  const close = (id: string) => {
    setOpen(null)
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tag="${id}"]`)?.focus())
  }

  // скрытые — в конце строки, зачёркнуты
  const sorted = [...items.filter((x) => !x.archived), ...items.filter((x) => x.archived)]
  return (
    <div className="grid gap-x-8 gap-y-3 md:grid-cols-[15rem_minmax(0,1fr)] lg:grid-cols-[18rem_minmax(0,1fr)] md:items-center">
      {confirmDialog}
      <div>
        <h3 className="font-semibold">{l[kind]}</h3>
        <p className="mt-0.5 text-sm text-muted">{l[`${kind}Hint`]}</p>
      </div>
      {isLoading ? (
        <p className="text-sm text-muted">{t.common.loading}</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          <ul ref={list} data-tag-chips={kind} aria-label={l[kind]} className="flex flex-wrap gap-2">
            {sorted.map((x) => (
              <li key={x.id} className="max-w-full min-w-0">
                {open === x.id ? (
                  <EditChip
                    item={x}
                    onClose={() => close(x.id)}
                    onRename={async (name) => (await run(() => update.mutateAsync({ id: x.id, name }))) && close(x.id)}
                    onArchive={async () => (await run(() => update.mutateAsync({ id: x.id, archived: !x.archived }))) && close(x.id)}
                    onDelete={async () => {
                      if (!(await ask({ title: fmt(l.deleteConfirm, { name: x.name }), confirm: t.common.delete }))) return
                      if (await run(() => remove.mutateAsync(x.id))) close('new')
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    data-tag={x.id}
                    title={x.name}
                    aria-label={fmt(x.archived ? l.editHidden : l.editTag, { name: x.name })}
                    onClick={() => setOpen(x.id)}
                    className={`${CHIP} border-border bg-surface-2 hover:border-muted ${x.archived ? 'text-muted line-through' : 'text-text'}`}
                  >
                    <span className="truncate">{x.name}</span>
                  </button>
                )}
              </li>
            ))}
            <li className="max-w-full min-w-0">
              {open === 'new' ? (
                <NewChip label={`${l.addPlaceholder}: ${l[kind]}`} busy={add.isPending} onClose={() => close('new')} onAdd={(name) => run(() => add.mutateAsync(name))} />
              ) : (
                <button
                  type="button"
                  data-tag="new"
                  aria-label={`${t.common.add}: ${l[kind]}`}
                  onClick={() => setOpen('new')}
                  className={`${CHIP} gap-1.5 border-dashed border-muted text-muted hover:border-primary hover:text-text`}
                >
                  <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                    <path d="M8 3v10M3 8h10" />
                  </svg>
                  {t.common.add}
                </button>
              )}
            </li>
          </ul>
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      )}
    </div>
  )
}

const onEscape = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key !== 'Escape') return
  e.stopPropagation()
  fn()
}

function EditChip({ item, onClose, onRename, onArchive, onDelete }: { item: ListItem; onClose: () => void; onRename: (name: string) => void; onArchive: () => void; onDelete: () => void }) {
  const t = useT()
  const l = t.settings.lists
  const [value, setValue] = useState(item.name)
  return (
    <form
      data-tag-edit
      className={FORM}
      onKeyDown={onEscape(onClose)}
      onSubmit={(e) => {
        e.preventDefault()
        const name = value.trim()
        if (name && name !== item.name) onRename(name)
        else onClose()
      }}
    >
      <input autoFocus value={value} maxLength={50} onChange={(e) => setValue(e.target.value)} aria-label={l.rename} className={`${INPUT} h-9`} />
      <span className="flex items-center gap-0.5 py-0.5">
        <button type="submit" className={`${ACT} text-text`}>
          {l.done}
        </button>
        <button type="button" onClick={onArchive} className={ACT}>
          {item.archived ? l.unarchive : l.archive}
        </button>
        <button type="button" onClick={onDelete} className={`${ACT} hover:text-loss`}>
          {t.common.delete}
        </button>
      </span>
    </form>
  )
}

/** Новая плашка: Enter — добавить и сразу писать следующую, Esc или ушёл с пустого поля — закрыть */
function NewChip({ label, busy, onAdd, onClose }: { label: string; busy: boolean; onAdd: (name: string) => Promise<boolean>; onClose: () => void }) {
  const t = useT()
  const [value, setValue] = useState('')
  const input = useRef<HTMLInputElement>(null)
  return (
    <form
      data-tag-edit
      className={FORM}
      onKeyDown={onEscape(onClose)}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!value.trim() || busy) return
        if (await onAdd(value)) setValue('')
        input.current?.focus()
      }}
    >
      <input ref={input} autoFocus value={value} maxLength={50} onChange={(e) => setValue(e.target.value)} placeholder={t.settings.lists.addPlaceholder} aria-label={label} className={`${INPUT} h-9`} />
      <span className="flex items-center gap-0.5 py-0.5">
        <button type="submit" disabled={!value.trim() || busy} className={`${ACT} text-text`}>
          {t.common.add}
        </button>
        <button type="button" onClick={onClose} className={ACT}>
          {t.settings.lists.done}
        </button>
      </span>
    </form>
  )
}
