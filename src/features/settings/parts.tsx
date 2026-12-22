/** Кирпичики настроек (владелец 21.12.2026, «пара аккуратных вкладок»): блок с заголовком и строка «название — действие» */
import type { ReactNode } from 'react'

/** поля блока — по два в ряд, на телефоне друг под другом */
export const TWO = 'grid gap-x-6 gap-y-5 sm:grid-cols-2'
/** строки блока через тонкую черту */
export const ROWS = 'flex flex-col divide-y divide-border [&>*]:py-5 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0'
/** блоки вкладки: на широком экране — в две колонки */
export const GRID = 'grid grid-cols-[minmax(0,1fr)] gap-4 sm:gap-6 xl:grid-cols-2'

export function Block({ title, hint, right, name, className = '', children }: { title: string; hint?: ReactNode; right?: ReactNode; name: string; className?: string; children: ReactNode }) {
  return (
    <section data-settings-block={name} className={`flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-5 sm:gap-6 sm:p-8 ${className}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-32">
          <h2 className="text-xl font-semibold">{title}</h2>
          {hint && <p className="mt-1 text-sm text-pretty text-muted">{hint}</p>}
        </div>
        {right && <div className="shrink-0">{right}</div>}
      </header>
      {children}
    </section>
  )
}

/** название и пояснение слева, действие справа; more — то, что раскрывается под строкой (форма, подтверждение, ответ) */
export function Line({ title, sub, action, more, ...rest }: { title: string; sub?: ReactNode; action?: ReactNode; more?: ReactNode; [data: `data-${string}`]: string | boolean | undefined }) {
  return (
    <div {...rest}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="font-semibold">{title}</h3>
          {sub && <p className="mt-0.5 max-w-[60ch] text-sm text-pretty text-muted">{sub}</p>}
        </div>
        {action && <div className="flex shrink-0 flex-wrap justify-end gap-2">{action}</div>}
      </div>
      {more && <div className="mt-4 flex flex-col gap-3">{more}</div>}
    </div>
  )
}
