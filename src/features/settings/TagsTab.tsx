/** «Настройки → Теги»: сетапы, ошибки, эмоции — сначала просто названия, «Изменить» открывает редактор списка */
import { useState } from 'react'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/Button'
import type { ListKind } from '@/types/db'
import { useList } from './api'
import { ListEditor } from './ListEditor'
import { Block } from './parts'

export function TagsTab() {
  return (
    // minmax(0,1fr): длинное название (до 50 символов) обрезается «…», а не растягивает страницу (аудит 04.12.2026)
    <div data-lists className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:gap-6 lg:grid-cols-[repeat(3,minmax(0,1fr))]">
      <TagList kind="setups" />
      <TagList kind="mistake_tags" />
      <TagList kind="emotions" />
    </div>
  )
}

function TagList({ kind }: { kind: ListKind }) {
  const t = useT()
  const l = t.settings.lists
  const { data, isLoading } = useList(kind)
  const [editing, setEditing] = useState(false)
  const items = (data ?? []).filter((x) => !x.archived)
  return (
    <Block
      name={kind}
      title={l[kind]}
      hint={l[`${kind}Hint`]}
      right={
        <Button variant={editing ? 'primary' : 'secondary'} aria-label={`${editing ? l.done : l.edit}: ${l[kind]}`} onClick={() => setEditing(!editing)}>
          {editing ? l.done : l.edit}
        </Button>
      }
    >
      {editing ? (
        <ListEditor kind={kind} />
      ) : isLoading ? (
        <p className="text-sm text-muted">{t.common.loading}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted">{l.empty}</p>
      ) : (
        <ul data-tag-chips={kind} className="flex flex-wrap gap-2">
          {items.map((x) => (
            <li key={x.id} title={x.name} className="max-w-full truncate rounded-md border border-border bg-surface-2 px-2.5 py-1 text-sm">
              {x.name}
            </li>
          ))}
        </ul>
      )}
    </Block>
  )
}
