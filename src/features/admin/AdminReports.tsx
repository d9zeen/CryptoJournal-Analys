/**
 * Админка → «Сообщения о проблемах» (0048): что люди написали через «Поддержка → Сообщить о проблеме».
 * У каждого — переключатель статуса «На рассмотрении / Увидели, решаем / Решено» (человек видит его у себя в «Поддержке»).
 * Сверху новые, решённые — по кнопке ниже (можно вернуть). То же сообщение приходит в Телеграм,
 * но почта человека — только здесь.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormError } from '@/components/FormError'
import { LoadError } from '@/components/LoadError'
import { mailHref } from '@/components/SupportMenu'
import { REPORT_STATUSES, type ReportStatus } from '@/components/reports'
import { Card } from '@/components/ui/Card'
import { Segmented } from '@/components/ui/Segmented'
import { useAuth } from '@/features/auth/AuthProvider'
import { useT } from '@/i18n'
import { dbErrorMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { supabase } from '@/lib/supabase'

type Report = { id: string; email: string | null; text: string; page: string | null; agent: string | null; created_at: string; status: ReportStatus }

/** В письмо — начало сообщения: длинный адрес Gmail не откроет */
const QUOTE = 300

export function AdminReports() {
  const { user } = useAuth()
  const t = useT()
  const a = t.admin.reports
  const qc = useQueryClient()
  const key = ['adminReports', user?.id]
  const [showDone, setShowDone] = useState(false)

  const list = useQuery({
    queryKey: key,
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_list_reports')
      if (error) throw error
      return data as Report[]
    },
  })
  const move = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: ReportStatus }) => {
      const { error } = await supabase.rpc('admin_set_report_status', { p_id: id, p_status: status })
      if (error) throw error
    },
    // до конца запроса ждём и новый список: иначе переключатель на миг прыгнет назад
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['adminReports'] }), qc.invalidateQueries({ queryKey: ['myReports'] })]),
  })

  const reports = list.data ?? []
  const open = reports.filter((r) => r.status !== 'solved')
  const done = reports.filter((r) => r.status === 'solved')
  const gmail = /@(gmail|googlemail)\.com$/i.test(user?.email ?? '')

  const row = (r: Report) => (
    <li key={r.id} data-report={r.status} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 lg:flex-row lg:items-start lg:gap-6">
      <div className="min-w-0 flex-1">
        <p className={`text-sm break-words whitespace-pre-wrap ${r.status === 'solved' ? 'text-muted' : 'text-text'}`}>{r.text}</p>
        <p className="mt-1 text-xs break-words text-muted">
          <span className="num">{formatDateTime(r.created_at)}</span>
          {[r.email, r.page, r.agent].filter(Boolean).map((v) => ` · ${v}`)}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:shrink-0 sm:[&_button]:whitespace-nowrap">
        {r.email && (
          <a
            href={mailHref(r.email, a.mailSubject, `\n\n> ${r.text.length > QUOTE ? `${r.text.slice(0, QUOTE)}…` : r.text}`, gmail)}
            target={gmail ? '_blank' : undefined}
            rel={gmail ? 'noopener noreferrer' : undefined}
            className="px-2 py-2.5 text-sm text-primary hover:underline"
          >
            {a.reply}
          </a>
        )}
        <Segmented
          ariaLabel={a.status}
          // нажали — сразу новый статус, ответ базы придёт следом
          value={move.isPending && move.variables.id === r.id ? move.variables.status : r.status}
          options={REPORT_STATUSES.map((value) => ({ value, label: t.support.report.status[value] }))}
          disabled={move.isPending}
          onChange={(status) => status !== r.status && move.mutate({ id: r.id, status })}
        />
      </div>
    </li>
  )

  return (
    <Card data-admin-reports>
      <h2 className="font-medium">
        {a.title}
        {open.length > 0 && <span className="num ml-2 font-normal text-muted">{open.length}</span>}
      </h2>
      <p className="mt-1 mb-4 text-sm text-muted">{a.hint}</p>
      {list.isError && !list.data ? (
        <LoadError queries={[list]} inline />
      ) : !list.data ? (
        <p className="text-sm text-muted">{t.common.loading}</p>
      ) : open.length === 0 ? (
        <p className="text-sm text-muted">{done.length ? a.allDone : a.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">{open.map(row)}</ul>
      )}
      <FormError message={move.isError ? dbErrorMessage(move.error, t) : null} />
      {done.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <button type="button" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)} className="text-sm text-muted hover:text-text">
            {showDone ? a.hideDone : a.showDone} · <span className="num">{done.length}</span>
          </button>
          {showDone && <ul className="mt-3 flex flex-col divide-y divide-border">{done.map(row)}</ul>}
        </div>
      )}
    </Card>
  )
}
