/**
 * «Пригласите друга» (0050) — одна строка внизу карточки подписки: своя ссылка, «Копировать», сколько пришло и засчитано.
 * Дни начисляет только база; здесь только ссылка и цифры (my_referral). Гостю демо строки нет; миграция не применена — тоже.
 */
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fmt, useT } from '@/i18n'
import { supabase } from '@/lib/supabase'
import { inviteUrl } from '@/lib/referral'
import { useAuth } from '@/features/auth/AuthProvider'
import type { Plan } from '@/types/db'

type MyReferral = { code: string; invited: number; rewarded: number }

function useMyReferral() {
  const { user, isGuest } = useAuth()
  return useQuery({
    queryKey: ['referral', user?.id],
    enabled: Boolean(user) && !isGuest,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_referral')
      if (error) throw error
      return data as MyReferral
    },
  })
}

export function InviteLine({ plan, paid }: { plan: Plan | undefined; paid: boolean }) {
  const t = useT()
  const v = t.settings.invite
  const { data } = useMyReferral()
  const input = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const url = data?.code ? inviteUrl(data.code) : ''
  // ссылка длиннее поля — показываем конец, где код (…/register?ref=AB12CD34), а не начало адреса
  useEffect(() => {
    const el = input.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [url])
  if (!data?.code) return null

  const copy = async () => {
    // «Скопировано» — только если буфер правда принял ссылку; нет — выделяем, человек копирует сам
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      setState('failed')
      input.current?.select()
      return
    }
    setState('copied')
    window.setTimeout(() => setState('idle'), 2000)
  }

  return (
    <div data-invite className="flex flex-col gap-3 border-t border-border pt-5 sm:pt-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
        <div className="min-w-0">
          <h3 className="font-semibold">{v.title}</h3>
          <p className="mt-0.5 max-w-[60ch] text-sm text-pretty text-muted">{plan === 'pro' && paid ? v.subPro : v.sub}</p>
        </div>
        <div className="flex min-w-0 items-center gap-2 lg:w-[26rem] lg:shrink-0">
          <input
            ref={input}
            readOnly
            value={url}
            aria-label={v.link}
            data-invite-url
            onFocus={(e) => e.currentTarget.select()}
            className="field-focus num min-h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 text-sm text-text max-sm:min-h-11"
          />
          <button
            type="button"
            onClick={() => void copy()}
            data-invite-copy
            className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg border border-border px-3 text-sm font-semibold text-text transition-colors hover:border-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-sm:min-h-11"
          >
            <span aria-live="polite">{state === 'copied' ? v.copied : v.copy}</span>
          </button>
        </div>
      </div>
      {state === 'failed' && <p className="text-sm text-loss">{v.copyFailed}</p>}
      {data.invited > 0 && (
        <p data-invite-stats className="text-xs text-muted">
          {fmt(v.stats, { invited: data.invited, rewarded: data.rewarded })}
        </p>
      )}
    </div>
  )
}
