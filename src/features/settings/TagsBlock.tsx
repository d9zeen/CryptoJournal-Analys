/**
 * «Теги» внутри «Оформления» (владелец 22.12.2026: «в одну, компактненько и красиво» — вместо отдельной вкладки с тремя карточками):
 * одна карточка, три строки — сетапы, ошибки, эмоции. Правка прямо в плашке: нажал — название, «Скрыть», «Удалить»; «+ Добавить» — в конце строки.
 * Ниже — свои группы (0041, «Таймфрейм», «Сессия»…): та же строка, название группы слева нажимается (переименовать / удалить);
 * «+ Своя группа» — последней строкой. Пока миграция не применена — своих групп не видно.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { LoadError } from '@/components/LoadError'
import { useLocation } from 'react-router'
import { fmt, useT } from '@/i18n'
import { Alert } from '@/components/ui/Alert'
import { useConfirm } from '@/components/ui/useConfirm'
import { dbErrorMessage } from '@/lib/errors'
import type { ListKind } from '@/types/db'
import { useList, useListMutations } from './api'
import { GROUP_LIMIT, useTagGroupMutations, useTagGroups } from './tagGroupsApi'
import { Block } from './parts'

const CHIP = 'inline-flex h-9 max-w-full sm:h-8 items-center rounded-full border px-3 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const INPUT = 'h-full w-40 min-w-0 flex-1 rounded-full bg-transparent pl-3 text-xs text-text outline-none placeholder:text-muted'
const ACT = 'h-6 shrink-0 rounded-full px-2.5 text-xs font-medium text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50'
/** плашка в правке: поле и действия в одной рамке; на узком телефоне действия переносятся под поле */
const FORM = 'flex min-h-8 max-w-full flex-wrap items-center gap-0.5 rounded-2xl border border-primary bg-surface-2 pr-1 sm:rounded-full'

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
      <div ref={ref} data-lists className="flex flex-col gap-4">
        <ListRow kind="setups" />
        <ListRow kind="mistake_tags" />
        <ListRow kind="emotions" />
        <CustomGroups />
      </div>
    </Block>
  )
}

/** Сетапы / ошибки / эмоции */
function ListRow({ kind }: { kind: ListKind }) {
  const t = useT()
  const l = t.settings.lists
  const list = useList(kind)
  const { data: items = [], isLoading } = list
  const { add, update, remove } = useListMutations(kind)
  return (
    <TagRow
      chips={kind}
      label={l[kind]}
      heading={<h3 className="text-sm font-medium md:leading-8">{l[kind]}</h3>}
      items={items}
      isLoading={isLoading}
      failed={!list.data && list.isError ? <LoadError queries={[list]} inline /> : undefined}
      onAdd={(name) => add.mutateAsync(name)}
      onUpdate={(patch) => update.mutateAsync(patch)}
      onRemove={(id) => remove.mutateAsync(id)}
      deleteText={(name) => fmt(l.deleteConfirm, { name })}
    />
  )
}

type Tag = { id: string; name: string; archived: boolean }
type RowProps = {
  /** data-tag-chips: setups / mistake_tags / emotions / group:<id> */
  chips: string
  label: string
  heading: ReactNode
  items: Tag[]
  isLoading: boolean
  /** список не загрузился — вместо плашек (пустая строка выглядела бы как «тегов нет») */
  failed?: ReactNode
  onAdd: (name: string) => Promise<unknown>
  onUpdate: (patch: { id: string; name?: string; archived?: boolean }) => Promise<unknown>
  onRemove: (id: string) => Promise<unknown>
  deleteText: (name: string) => string
}

function TagRow({ chips, label, heading, items, isLoading, failed, onAdd, onUpdate, onRemove, deleteText }: RowProps) {
  const t = useT()
  const l = t.settings.lists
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
    <div className="grid gap-x-6 gap-y-2 md:grid-cols-[6rem_minmax(0,1fr)]">
      {confirmDialog}
      {heading}
      {isLoading ? (
        <p className="text-sm text-muted">{t.common.loading}</p>
      ) : failed ? (
        failed
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          <ul ref={list} data-tag-chips={chips} aria-label={label} className="flex flex-wrap gap-1.5">
            {sorted.map((x) => (
              <li key={x.id} className="max-w-full min-w-0">
                {open === x.id ? (
                  <EditChip
                    item={x}
                    onClose={() => close(x.id)}
                    onRename={async (name) => (await run(() => onUpdate({ id: x.id, name }))) && close(x.id)}
                    onArchive={async () => (await run(() => onUpdate({ id: x.id, archived: !x.archived }))) && close(x.id)}
                    onDelete={async () => {
                      if (!(await ask({ title: deleteText(x.name), confirm: t.common.delete }))) return
                      if (await run(() => onRemove(x.id))) close('new')
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    data-tag={x.id}
                    title={x.name}
                    aria-label={fmt(x.archived ? l.editHidden : l.editTag, { name: x.name })}
                    onClick={() => setOpen(x.id)}
                    className={`${CHIP} border-border hover:border-muted hover:bg-surface-2 ${x.archived ? 'text-muted line-through' : 'text-text'}`}
                  >
                    <span className="truncate">{x.name}</span>
                  </button>
                )}
              </li>
            ))}
            <li className="max-w-full min-w-0">
              {open === 'new' ? (
                <NewChip label={`${l.addPlaceholder}: ${label}`} onClose={() => close('new')} onAdd={(name) => run(() => onAdd(name))} />
              ) : (
                <button
                  type="button"
                  data-tag="new"
                  aria-label={`${t.common.add}: ${label}`}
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

/** Свои группы (0041): строка на группу + «+ Своя группа» */
function CustomGroups() {
  const t = useT()
  const g = t.settings.lists.groups
  const { ready, groups, tagsOf, isLoading } = useTagGroups()
  const m = useTagGroupMutations()
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!ready) return null
  return (
    <>
      {groups.map((grp) => (
        <TagRow
          key={grp.id}
          chips={`group:${grp.id}`}
          label={grp.name}
          heading={<GroupName id={grp.id} name={grp.name} />}
          items={tagsOf(grp.id)}
          isLoading={isLoading}
          onAdd={(name) => m.addTag.mutateAsync({ groupId: grp.id, name })}
          onUpdate={(patch) => m.updateTag.mutateAsync(patch)}
          onRemove={(id) => m.removeTag.mutateAsync(id)}
          deleteText={(name) => fmt(t.settings.lists.deleteConfirm, { name })}
        />
      ))}
      <div data-group-add className="grid gap-x-6 gap-y-2 md:grid-cols-[6rem_minmax(0,1fr)]">
        <span aria-hidden className="hidden md:block" />
        <div className="flex min-w-0 flex-col gap-2">
          {adding ? (
            <NewChip
              label={g.newLabel}
              placeholder={g.placeholder}
              onClose={() => setAdding(false)}
              onAdd={async (name) => {
                setError(null)
                try {
                  await m.addGroup.mutateAsync(name)
                  setAdding(false)
                  return true
                } catch (e) {
                  setError(dbErrorMessage(e, t))
                  return false
                }
              }}
            />
          ) : groups.length < GROUP_LIMIT ? (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className={`${CHIP} gap-1.5 self-start border-dashed border-muted text-muted hover:border-primary hover:text-text`}
            >
              <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
                <path d="M8 3v10M3 8h10" />
              </svg>
              {g.add}
            </button>
          ) : (
            <p className="text-sm text-muted">{fmt(g.limit, { n: GROUP_LIMIT })}</p>
          )}
          {!groups.length && !adding && <p className="text-sm text-muted">{g.hint}</p>}
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      </div>
    </>
  )
}

/** Название своей группы слева: нажал — переименовать или удалить группу целиком */
function GroupName({ id, name }: { id: string; name: string }) {
  const t = useT()
  const g = t.settings.lists.groups
  const m = useTagGroupMutations()
  const [confirmDialog, ask] = useConfirm()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(name)
  const [error, setError] = useState<string | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    setError(null)
    requestAnimationFrame(() => btn.current?.focus())
  }
  if (!open)
    return (
      <h3 className="min-w-0 text-sm font-medium md:leading-8">
        <button
          ref={btn}
          type="button"
          data-group-name={id}
          title={name}
          aria-label={fmt(g.edit, { name })}
          onClick={() => {
            setValue(name)
            setOpen(true)
          }}
          className="max-w-full truncate rounded text-left underline decoration-border decoration-dotted underline-offset-4 hover:decoration-muted focus-visible:outline-2 focus-visible:outline-primary"
        >
          {name}
        </button>
      </h3>
    )
  return (
    <div className="flex min-w-0 flex-col gap-2 md:col-span-2">
      {confirmDialog}
      <form
        data-group-edit
        className={`${FORM} self-start`}
        onKeyDown={onEscape(close)}
        onSubmit={async (e) => {
          e.preventDefault()
          const next = value.trim()
          if (!next || next === name) return close()
          try {
            await m.updateGroup.mutateAsync({ id, name: next })
            close()
          } catch (err) {
            setError(dbErrorMessage(err, t))
          }
        }}
      >
        <input autoFocus value={value} maxLength={40} onChange={(e) => setValue(e.target.value)} aria-label={g.rename} className={`${INPUT} h-7.5`} />
        <span className="flex items-center gap-0.5 py-px">
          <button type="submit" className={`${ACT} text-text`}>
            {t.settings.lists.done}
          </button>
          <button
            type="button"
            className={`${ACT} hover:text-loss`}
            onClick={async () => {
              if (!(await ask({ title: fmt(g.deleteConfirm, { name }), confirm: g.delete, tone: 'danger' }))) return
              try {
                await m.removeGroup.mutateAsync(id)
              } catch (err) {
                setError(dbErrorMessage(err, t))
              }
            }}
          >
            {g.delete}
          </button>
        </span>
      </form>
      {error && <Alert tone="error">{error}</Alert>}
    </div>
  )
}

const onEscape = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key !== 'Escape') return
  e.stopPropagation()
  fn()
}

function EditChip({ item, onClose, onRename, onArchive, onDelete }: { item: Tag; onClose: () => void; onRename: (name: string) => void; onArchive: () => void; onDelete: () => void }) {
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
      <input autoFocus value={value} maxLength={50} onChange={(e) => setValue(e.target.value)} aria-label={l.rename} className={`${INPUT} h-7.5`} />
      <span className="flex items-center gap-0.5 py-px">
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

/** Новая плашка: Enter — добавить и сразу писать следующую, Esc или ушёл с пустого поля — закрыть.
 * Поле очищается сразу, не дожидаясь базы: иначе ответ на первую плашку стирал уже набранную вторую. Записи идут по очереди; не сохранилось — название возвращается в пустое поле */
function NewChip({ label, placeholder, onAdd, onClose }: { label: string; placeholder?: string; onAdd: (name: string) => Promise<boolean>; onClose: () => void }) {
  const t = useT()
  const [value, setValue] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  return (
    <form
      data-tag-edit
      className={FORM}
      onKeyDown={onEscape(onClose)}
      onSubmit={(e) => {
        e.preventDefault()
        const name = value
        if (!name.trim()) return
        setValue('')
        input.current?.focus()
        queue.current = queue.current.then(async () => {
          if (!(await onAdd(name))) setValue((now) => now || name)
        })
      }}
    >
      <input ref={input} autoFocus value={value} maxLength={50} onChange={(e) => setValue(e.target.value)} placeholder={placeholder ?? t.settings.lists.addPlaceholder} aria-label={label} className={`${INPUT} h-7.5`} />
      <span className="flex items-center gap-0.5 py-px">
        <button type="submit" disabled={!value.trim()} className={`${ACT} text-text`}>
          {t.common.add}
        </button>
        <button type="button" onClick={onClose} className={ACT}>
          {t.settings.lists.done}
        </button>
      </span>
    </form>
  )
}
