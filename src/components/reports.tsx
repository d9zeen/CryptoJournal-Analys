/**
 * Статус сообщения о проблеме (владелец 23.12.2026: «на рассмотрении — увидел, решаем — solved»): new → working → solved.
 * Меняет админ (admin/AdminReports), человек видит статус своих сообщений в окошке «Поддержка» (MyReports).
 */
import { useQuery } from '@tanstack/react-query'
import { LoadError } from '@/components/LoadError'
import { useT } from '@/i18n'
import { formatDateShort } from '@/lib/format'
import { supabase } from '@/lib/supabase'

export const REPORT_STATUSES = ['new', 'working', 'solved'] as const
export type ReportStatus = (typeof REPORT_STATUSES)[number]

const TONE: Record<ReportStatus, string> = {
  new: 'border-border text-muted',
  working: 'border-transparent bg-primary/12 text-primary-ink',
  solved: 'border-transparent bg-accent-fill/15 text-accent',
}

export function ReportStatusPill({ status }: { status: ReportStatus }) {
  const t = useT()
  return (
    <span data-report-status={status} className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONE[status]}`}>
      {t.support.report.status[status]}
    </span>
  )
}

/** Три последних своих сообщения со статусом. Нет сообщений — ничего (человек и не ждёт этот список) */
export function MyReports({ userId }: { userId: string }) {
  const t = useT()
  const r = t.support.report
  const list = useQuery({
    queryKey: ['myReports', userId],
    // статус меняет админ — каждый раз спрашиваем заново
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('problem_reports').select('id, text, status, created_at').order('created_at', { ascending: false }).limit(3)
      if (error) throw error
      return data as { id: string; text: string; status: ReportStatus; created_at: string }[]
    },
  })
  if (list.isError && !list.data) return <LoadError queries={[list]} inline />
  if (!list.data?.length) return null
  return (
    <div data-my-reports className="mt-1 border-t border-border px-0.5 pt-3">
      <div className="text-sm font-medium text-text">{r.mine}</div>
      <ul className="mt-2 flex flex-col gap-3">
        {list.data.map((m) => (
          <li key={m.id}>
            <p className="line-clamp-2 text-sm break-words text-text">{m.text}</p>
            <p className="mt-1 flex items-center gap-2 text-xs text-muted">
              <ReportStatusPill status={m.status} />
              <span className="num">{formatDateShort(m.created_at)}</span>
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}
