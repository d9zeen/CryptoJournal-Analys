import { useIsAdmin } from '@/features/admin/api'
import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from './AuthProvider'
import { FullPageSpinner } from '@/components/ui/Spinner'
import { useT } from '@/i18n'
import { afterLogin } from '@/lib/confirmed'
import { useAal } from './mfa'
import { MfaChallengePage } from './MfaChallengePage'

/**
 * Пускает только залогиненных. Остальных отправляет на /login.
 * Если включена 2FA и код ещё не введён — показывает экран ввода кода.
 */
export function RequireAuth() {
  const { user, loading } = useAuth()
  const location = useLocation()
  const t = useT()
  const aal = useAal()
  if (loading || (user && aal.isLoading)) return <FullPageSpinner label={t.common.loading} />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (aal.data?.needsCode) return <MfaChallengePage />
  return <Outlet />
}

// Внутри RequireAuth. До ответа базы не загружаем страницу, пользователей и платежи.
export function RequireAdmin() {
  const { data: allowed, checking } = useIsAdmin({ recheck: true })
  const t = useT()
  if (checking) return <FullPageSpinner label={t.common.loading} />
  return allowed ? <Outlet /> : <Navigate to="/dashboard" replace />
}

/**
 * Страницы входа/регистрации: залогиненного сразу уводим в приложение (гость демо — может войти или зарегистрироваться).
 * Пришёл по ссылке «Подтвердить почту» — сначала на чек «Принято» (lib/confirmed).
 */
export function GuestOnly() {
  const { user, isGuest, loading } = useAuth()
  const t = useT()
  if (loading) return <FullPageSpinner label={t.common.loading} />
  if (user && !isGuest) return <Navigate to={afterLogin()} replace />
  return <Outlet />
}
