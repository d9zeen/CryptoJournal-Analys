/**
 * Подтверждение своим окном вместо window.confirm (аудит 04.12.2026: системное окно — не в стиле сайта, на английском в русском браузере,
 * в iOS-приложениях и встроенных браузерах иногда не показывается вовсе).
 * const [confirmDialog, ask] = useConfirm(); … if (await ask({ title, confirm })) …; {confirmDialog} — в разметку компонента.
 */
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useT } from '@/i18n'
import { ConfirmDialog } from './ConfirmDialog'

type Ask = { title: string; text?: ReactNode; confirm: string; tone?: 'danger' | 'primary' }

export function useConfirm(): [ReactNode, (a: Ask) => Promise<boolean>] {
  const t = useT()
  const [ask, setAsk] = useState<Ask | null>(null)
  const done = useRef<((ok: boolean) => void) | null>(null)
  const finish = (ok: boolean) => {
    done.current?.(ok)
    done.current = null
    setAsk(null)
  }
  const open = useCallback(
    (a: Ask) =>
      new Promise<boolean>((resolve) => {
        done.current?.(false)
        done.current = resolve
        setAsk(a)
      }),
    [],
  )
  const el = (
    <ConfirmDialog
      open={ask !== null}
      title={ask?.title ?? ''}
      confirm={ask?.confirm ?? ''}
      cancel={t.common.cancel}
      tone={ask?.tone}
      onConfirm={() => finish(true)}
      onClose={() => finish(false)}
    >
      {ask?.text}
    </ConfirmDialog>
  )
  return [el, open]
}
