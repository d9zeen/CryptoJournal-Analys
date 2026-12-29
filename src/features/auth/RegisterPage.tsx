import { getLang } from '@/lib/locale'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { supabase } from '@/lib/supabase'
import { fmt, useT } from '@/i18n'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { FormError } from '@/components/FormError'
import { PasswordInput } from '@/components/PasswordInput'
import { pause, useShake } from '@/lib/motion'
import { useAuthScene } from './AuthSplit'
import { OAuthButtons } from './OAuthButtons'
import { CheckEmail } from './CheckEmail'
import { authErrorField, authErrorMessage, passwordProblem } from './errors'
import { appUrl } from '@/lib/url'
import { captureRef, pendingRef } from '@/lib/referral'
import { useFocusInvalid } from '@/lib/focus'

/**
 * Регистрация — внутри AuthSplit (29.12.2026): над формой большой глаз, справа живой дневник; почта и ошибки идут к ним через useAuthScene.
 * Полоска надёжности пароля (только подсказка). Пароль — один раз: опечатку видно глазиком (29.12.2026).
 * Ошибка — у своего поля (и фокус туда); не про поле (нет связи, много попыток) — над формой.
 * Подтверждение почты включено → экран «Проверь почту» (№6); выключено (signUp сразу вернул сессию) → галочка и в дневник.
 */
export function RegisterPage() {
  const t = useT()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<{ text: string; field: 'email' | 'password' | null } | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  // пришёл по ссылке «Пригласите друга» (?ref=КОД) — или раньше открыл её и вернулся (код помним 30 дней)
  const [invited] = useState(() => {
    captureRef(window.location.search)
    return pendingRef()
  })
  const [done, setDone] = useState(false)
  const [formRef, shake] = useShake<HTMLDivElement>()
  useFocusInvalid(formRef, error)
  useAuthScene({ email: sentTo ?? email, side: 'signup', eye: sentTo ? 'sent' : done ? 'approved' : loading ? 'sending' : 'form', failed: error !== null, box: formRef })
  const fieldError = (field: 'email' | 'password') => (error?.field === field ? error.text : undefined)

  const fail = (text: string, field: 'email' | 'password' | null) => {
    setError({ text, field })
    shake()
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (passwordProblem(password)) return fail(t.auth.errors.passwordShort, 'password')

    setLoading(true)
    const cleanEmail = email.trim()
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        emailRedirectTo: appUrl('login'),
        // часовой пояс браузера → профиль (для статистики по часам)
        // язык писем (подтверждение, сброс пароля): шаблоны Supabase смотрят .Data.lang — docs/email-templates
        // ref — код из ссылки «Пригласите друга» (0050): дни начисляет триггер базы
        data: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: getLang(), ...(invited ? { ref: invited } : {}) },
      },
    })
    setLoading(false)
    if (error) return fail(authErrorMessage(error, t), authErrorField(error))
    // Supabase не раскрывает, что email занят: возвращает пользователя без identities
    if (data.user && data.user.identities?.length === 0) return fail(t.auth.errors.userExists, 'email')
    // Подтверждение email выключено → сессия есть сразу: галочка и в дневник, без «Проверь почту»
    if (data.session) {
      setDone(true)
      await pause(400)
      return navigate('/dashboard', { replace: true })
    }
    setSentTo(cleanEmail)
  }

  async function resend(): Promise<string | null> {
    const { error } = await supabase.auth.resend({ type: 'signup', email: sentTo!, options: { emailRedirectTo: appUrl('login') } })
    return error ? authErrorMessage(error, t) : null
  }

  if (sentTo) {
    return (
      <>
        <h1 className="sr-only">{t.auth.register.title}</h1>
        <div className="mt-4">
          <CheckEmail email={sentTo} text={fmt(t.auth.checkEmail.signup, { email: sentTo })} onResend={resend} />
        </div>
        <Link to="/login" className="mt-4 block text-center text-sm text-primary hover:underline">
          {t.auth.register.toLogin}
        </Link>
      </>
    )
  }

  return (
    <div ref={formRef} className="mt-2">
      <h1 className="text-center text-2xl font-bold tracking-tight">{t.auth.register.title}</h1>
      {!invited && (
        <p data-trial className="mt-1.5 text-center text-sm text-balance text-muted">
          <span className="font-semibold text-primary-ink">{t.auth.register.trial}.</span> {t.auth.register.trialAfter}
        </p>
      )}
      <form onSubmit={onSubmit} className="mt-5 flex flex-col gap-4">
        {invited && (
          <p data-invited className="rounded-lg border border-primary/50 px-3 py-2.5 text-sm text-pretty">
            {t.auth.register.invited}
          </p>
        )}
        <OAuthButtons />
        <FormError message={error && !error.field ? error.text : null} />
        <Input
          label={t.auth.email}
          type="email"
          autoComplete="email"
          required
          error={fieldError('email')}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            if (error?.field === 'email') setError(null)
          }}
        />
        <PasswordInput
          label={t.auth.password}
          autoComplete="new-password"
          required
          meter
          hint={t.auth.pw.min}
          error={fieldError('password')}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value)
            if (error?.field === 'password') setError(null)
          }}
        />
        <Button type="submit" loading={loading} done={done}>
          {t.auth.register.submit}
        </Button>
        <p className="text-center text-sm text-muted">
          {t.auth.register.hasAccount}{' '}
          <Link to="/login" className="text-primary hover:underline">
            {t.auth.register.toLogin}
          </Link>
        </p>
      </form>
    </div>
  )
}
