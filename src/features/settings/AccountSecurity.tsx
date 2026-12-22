import { PasswordInput } from '@/components/PasswordInput'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { SaveButton, type SaveState } from '@/components/SaveButton'
import { pause } from '@/lib/motion'
import { useT } from '@/i18n'
import { supabase } from '@/lib/supabase'
import { queryClient } from '@/lib/queryClient'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { TextField } from '@/components/ui/Field'
import { authErrorMessage, passwordProblem } from '@/features/auth/errors'
import { cancelEnroll, disableFactor, startEnroll, useFactors, useRefreshSecurity, verifyCode, type Enrollment } from '@/features/auth/mfa'
import type { AuthError } from '@supabase/supabase-js'
import { useConfirm } from '@/components/ui/useConfirm'
import { Block, Line, ROWS } from './parts'

/** «Вход и защита» в «Настройки → Аккаунт»: 2FA, смена пароля, выход на всех устройствах — строками, форма открывается под своей строкой */
export function SecurityBlock() {
  const t = useT()
  return (
    <Block name="security" className="xl:col-span-3" title={t.security.title}>
      <div className={ROWS}>
        <MfaBlock />
        <PasswordBlock />
        <SessionsBlock />
      </div>
    </Block>
  )
}

function MfaBlock() {
  const [confirmDialog, ask] = useConfirm()
  const t = useT()
  const s = t.security
  const { data: factors, isLoading } = useFactors()
  const refresh = useRefreshSecurity()
  const [enroll, setEnroll] = useState<Enrollment | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const active = factors?.verified[0]

  async function begin() {
    setMsg(null)
    setBusy(true)
    try {
      setEnroll(await startEnroll())
    } catch (e) {
      setMsg({ tone: 'error', text: authErrorMessage(e as AuthError, t) })
    } finally {
      setBusy(false)
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault()
    if (!enroll) return
    setBusy(true)
    setMsg(null)
    try {
      await verifyCode(enroll.factorId, code)
      setEnroll(null)
      setCode('')
      setMsg({ tone: 'success', text: s.mfaEnabled })
      refresh()
    } catch {
      setMsg({ tone: 'error', text: s.codeWrong })
    } finally {
      setBusy(false)
    }
  }

  async function cancel() {
    if (enroll) await cancelEnroll(enroll.factorId)
    setEnroll(null)
    setCode('')
  }

  async function disable() {
    if (!active || !(await ask({ title: s.mfaDisableConfirm, confirm: s.mfaDisable }))) return
    setBusy(true)
    setMsg(null)
    try {
      await disableFactor(active.id)
      refresh()
    } catch (e) {
      setMsg({ tone: 'error', text: authErrorMessage(e as AuthError, t) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Line
      data-mfa={active ? 'on' : 'off'}
      title={s.mfaTitle}
      sub={isLoading ? undefined : <span className={active ? undefined : 'text-warning'}>{active ? s.mfaOn : s.mfaOff}</span>}
      action={
        <>
          {confirmDialog}
          {enroll ? null : active ? (
            <Button variant="secondary" aria-label={s.mfaDisable} onClick={() => void disable()} loading={busy}>
              {s.mfaDisableShort}
            </Button>
          ) : (
            <Button aria-label={s.mfaEnable} onClick={() => void begin()} loading={busy} disabled={isLoading}>
              {s.mfaEnableShort}
            </Button>
          )}
        </>
      }
      more={
        (enroll || msg) && (
          <>
            {enroll ? (
              <form onSubmit={confirm} className="flex flex-col gap-3">
                <p className="text-sm text-muted">{s.mfaStep1}</p>
                {/* белое поле (--color-qr-bg, как у QR оплаты): у QR от Supabase своего поля нет — на тёмной рамке угловые квадраты сливались (аудит 04.12.2026) */}
                <img src={enroll.qr} alt={s.mfaQrAlt} data-mfa-qr className="size-44 self-start rounded-lg bg-qr-bg p-3" />
                <p className="text-xs text-muted">
                  {s.mfaSecret} <code className="select-all break-all text-text">{enroll.secret}</code>
                </p>
                <TextField
                  label={s.mfaStep2}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button type="submit" loading={busy}>
                    {s.confirm}
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => void cancel()} disabled={busy}>
                    {t.common.cancel}
                  </Button>
                </div>
              </form>
            ) : null}
            {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
          </>
        )
      }
    />
  )
}

function PasswordBlock() {
  const t = useT()
  const s = t.security
  const [open, setOpen] = useState(false)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [state, setState] = useState<SaveState>('idle')
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setMsg(null)
    const problem = passwordProblem(pw)
    if (problem) return setMsg({ tone: 'error', text: t.auth.errors.passwordShort })
    if (pw !== pw2) return setMsg({ tone: 'error', text: t.auth.errors.passwordMismatch })
    setState('busy')
    const { error } = await supabase.auth.updateUser({ password: pw })
    if (error) {
      setState('idle')
      return setMsg({ tone: 'error', text: authErrorMessage(error, t) })
    }
    setState('done')
    setMsg({ tone: 'success', text: s.passwordChanged })
    await pause(600)
    setPw('')
    setPw2('')
    setState('idle')
    setOpen(false)
  }

  return (
    <Line
      title={s.passwordTitle}
      action={
        open ? undefined : (
          <Button
            variant="secondary"
            aria-label={s.passwordChange}
            onClick={() => {
              setMsg(null)
              setOpen(true)
            }}
          >
            {s.passwordChangeShort}
          </Button>
        )
      }
      more={
        open ? (
          <form onSubmit={onSubmit} className="flex flex-col gap-3">
            <PasswordInput label={s.passwordNew} autoComplete="new-password" meter hint={s.passwordHint} invalid={msg?.tone === 'error'} value={pw} onChange={(e) => setPw(e.target.value)} />
            <PasswordInput label={s.passwordRepeat} autoComplete="new-password" invalid={msg?.tone === 'error'} value={pw2} onChange={(e) => setPw2(e.target.value)} />
            {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={state !== 'idle'}
                onClick={() => {
                  setPw('')
                  setPw2('')
                  setMsg(null)
                  setOpen(false)
                }}
              >
                {t.common.cancel}
              </Button>
              <SaveButton state={state} disabled={!pw && !pw2}>
                {t.common.save}
              </SaveButton>
            </div>
          </form>
        ) : (
          msg && <Alert tone={msg.tone}>{msg.text}</Alert>
        )
      }
    />
  )
}

function SessionsBlock() {
  const t = useT()
  const s = t.security
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)

  async function signOutAll() {
    setBusy(true)
    // global — отзывает все сессии этого аккаунта на всех устройствах
    await supabase.auth.signOut({ scope: 'global' })
    queryClient.clear()
    navigate('/login', { replace: true })
  }

  return (
    <Line
      title={s.sessionsTitle}
      sub={s.sessionsHint}
      action={
        <Button variant="secondary" onClick={() => void signOutAll()} loading={busy}>
          {s.signOutAll}
        </Button>
      }
    />
  )
}
