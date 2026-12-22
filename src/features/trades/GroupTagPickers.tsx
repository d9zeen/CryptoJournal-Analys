/**
 * Теги своих групп в форме сделки (0041): строка на группу — название и плашки, нажал — отметил (можно несколько).
 * Группы и теги заводятся в «Настройки → Оформление → Теги»; группа без тегов в форме не показывается.
 */
import { Chip } from '@/components/ui/Chip'
import { useTagGroups } from '@/features/settings/tagGroupsApi'

export function GroupTagPickers({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { ready, groups, tagsOf } = useTagGroups()
  if (!ready) return null
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])
  const rows = groups
    .filter((g) => !g.archived)
    .map((g) => ({ group: g, tags: tagsOf(g.id).filter((x) => !x.archived || value.includes(x.id)) }))
    .filter((r) => r.tags.length > 0)
  if (!rows.length) return null
  return (
    <div data-group-pickers className="flex flex-col gap-4">
      {rows.map(({ group, tags }) => (
        <div key={group.id} role="group" aria-label={group.name} className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">{group.name}</span>
          <div className="flex flex-wrap gap-2">
            {tags.map((tag) => (
              <Chip key={tag.id} tone="primary" active={value.includes(tag.id)} onClick={() => toggle(tag.id)} data-group-tag={tag.name}>
                {tag.name}
              </Chip>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
