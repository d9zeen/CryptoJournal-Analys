/**
 * «Сообщить о проблеме» внутри окошка «Поддержка» (владелец 23.12.2026: «временно в саппорте репорт… чтобы приходила в админку и в телегу»).
 * Текст + сами: на какой странице человек и какой браузер. Запись — rpc report_problem (0048): база кладёт строку для админки
 * и зовёт бота, он пишет в чат поддержки. Черновик держит SupportMenu: закрыл окошко — текст не пропал.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router'
import { CheckMark } from '@/components/CheckMark'
import { FormError } from '@/components/FormError'
import { Button } from '@/components/ui/Button'
import { TextArea } from '@/components/ui/Field'
import { fmt, useT } from '@/i18n'
import { browserInfo } from '@/lib/browserInfo'
import { dbErrorMessage } from '@/lib/errors'
import { supabase } from '@/lib/supabase'

/** Как в базе (0048): от 3 до 2000 символов */
const MIN = 3
const MAX = 2000

type Props = { email: string; text: string; onText: (v: string) => void; onBack: () => void; onClose: () => void }

export function ReportForm({ email, text, onText, onBack, onClose }: Props) {
  const t = useT()
  const r = t.support.report
  const { pathname, search, hash } = useLocation()
  const [state, setState] = useState<'edit' | 'sending' | 'sent'>('edit')
  const [error, setError] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const done = useRef<HTMLDivElement>(null)

  useEffect(() => form.current?.querySelector('textarea')?.focus(), [])
  // форма сменилась на «Отправлено» — фокус не теряем: диктор прочитает, Enter закроет
  useEffect(() => {
    if (state === 'sent') done.current?.querySelector('button')?.focus()
  }, [state])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (state !== 'edit' || text.trim().length < MIN) return
    setError(null)
    setState('sending')
    try {
      const { error: failed } = await supabase.rpc('report_problem', {
        p_text: text.trim(),
        p_page: pathname + search + hash,
        p_agent: browserInfo(navigator.userAgent, window.innerWidth, window.innerHeight),
      })
      if (failed) throw failed
      onText('')
      setState('sent')
    } catch (err) {
      const message = dbErrorMessage(err, t)
      setError(message === t.errors.generic ? r.failed : message)
      setState('edit')
    }
  }

  if (state === 'sent')
    return (
      <div ref={done} data-report-sent className="flex flex-col items-start gap-3 p-1">
        <div role="status" className="flex items-start gap-3">
          <CheckMark circle className="size-9 shrink-0 text-primary" />
          <div className="min-w-0">
            <div className="font-semibold text-text">{r.sent}</div>
            <p className="mt-0.5 text-sm text-pretty break-words text-muted">{fmt(r.sentHint, { email })}</p>
          </div>
        </div>
        <Button variant="secondary" className="w-full" onClick={onClose}>
          {r.close}
        </Button>
      </div>
    )

  return (
    <form ref={form} onSubmit={(e) => void onSubmit(e)} data-report-form className="flex flex-col gap-3">
      <TextArea
        label={r.label}
        placeholder={r.placeholder}
        hint={r.hint}
        value={text}
        onChange={(e) => onText(e.target.value)}
        maxLength={MAX}
        rows={5}
        disabled={state === 'sending'}
      />
      <FormError message={error} />
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onBack} type="button">
          {t.common.back}
        </Button>
        <Button type="submit" className="flex-1" loading={state === 'sending'} disabled={text.trim().length < MIN}>
          {r.send}
        </Button>
      </div>
    </form>
  )
}
