/**
 * «Что нового» (/whats-new, 23.12.2026, владелец): дата, название, одно предложение — свежие сверху. Открывается и без входа, как «Условия».
 * Открыл страницу — точка у «Поддержки» гаснет (lib/whatsNew markWhatsNewSeen). Пункты и даты — lib/whatsNew.ts, тексты — t.whatsNew.items.
 */
import { useEffect } from 'react'
import { useT } from '@/i18n'
import { formatDay } from '@/lib/format'
import { markWhatsNewSeen, WHATS_NEW } from '@/lib/whatsNew'
import { DocShell } from './DocPage'

export function WhatsNewPage() {
  const w = useT().whatsNew
  useEffect(() => markWhatsNewSeen(), [])
  return (
    <DocShell doc="whats-new" title={w.title} intro={w.intro}>
      <ol className="mt-10 grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {WHATS_NEW.map((x) => (
          <li key={x.id} data-whats-new={x.id} className="rounded-xl border border-border bg-surface p-5">
            <time dateTime={x.date} className="num text-xs text-muted">
              {formatDay(x.date)}
            </time>
            <h2 className="mt-1.5 text-lg font-semibold">{w.items[x.id].title}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-pretty text-text/85">{w.items[x.id].text}</p>
          </li>
        ))}
      </ol>
    </DocShell>
  )
}
