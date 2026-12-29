import { useEffect } from 'react'
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router'
import { AuthProvider, useAuth } from '@/features/auth/AuthProvider'
import { GuestOnly, RequireAdmin, RequireAuth } from '@/features/auth/guards'
import { AuthSplit } from '@/features/auth/AuthSplit'
import { ConfirmedPage } from '@/features/auth/ConfirmedPage'
import { LoginPage } from '@/features/auth/LoginPage'
import { RegisterPage } from '@/features/auth/RegisterPage'
import { ResetPasswordPage } from '@/features/auth/ResetPasswordPage'
import { UpdatePasswordPage } from '@/features/auth/UpdatePasswordPage'
import { AppLayout } from '@/layout/AppLayout'
import { NotFoundPage } from '@/components/NotFoundPage'
import { SetupNeeded } from '@/components/SetupNeeded'
import { isSupabaseConfigured } from '@/lib/supabase'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '@/lib/queryClient'
import { BASENAME } from '@/lib/url'
import { FullPageSpinner } from '@/components/ui/Spinner'
import { lazyPage } from '@/components/lazyPart'
import { PageError } from '@/components/PageError'
import { getT, useLang, useT } from '@/i18n'
import { pageTitle } from '@/lib/pageTitle'
import { afterLogin } from '@/lib/confirmed'
import { useAmountsHidden } from '@/lib/privacy'

/**
 * Страницы приложения грузятся отдельными файлами, когда на них заходят:
 * первый экран (вход) открывается быстрее, особенно на медленном интернете. Пока грузится — заготовка страницы (№14),
 * не загрузилась — components/lazyPart.tsx.
 */
const DashboardPage = lazyPage(() => import('@/features/dashboard/DashboardPage'), 'DashboardPage')
const TradesPage = lazyPage(() => import('@/features/trades/TradesPage'), 'TradesPage')
const TradeFormPage = lazyPage(() => import('@/features/trades/TradeFormPage'), 'TradeFormPage')
const AnalysisPage = lazyPage(() => import('@/features/analysis/AnalysisPage'), 'AnalysisPage')
const AdminPage = lazyPage(() => import('@/features/admin/AdminPage'), 'AdminPage')
const ImportPage = lazyPage(() => import('@/features/import/ImportPage'), 'ImportPage')
const SettingsPage = lazyPage(() => import('@/features/settings/SettingsPage'), 'SettingsPage')
const CalendarPage = lazyPage(() => import('@/features/calendar/CalendarPage'), 'CalendarPage')
const PortfolioPage = lazyPage(() => import('@/features/portfolio/PortfolioPage'), 'PortfolioPage')
const SharedPortfolioPage = lazyPage(() => import('@/features/portfolio/SharedPortfolioPage'), 'SharedPortfolioPage')
const LandingPage = lazyPage(() => import('@/features/landing/LandingPage'), 'LandingPage')
const DemoPage = lazyPage(() => import('@/features/demo/DemoPage'), 'DemoPage')
const PrivacyPage = lazyPage(() => import('@/features/privacy/PrivacyPage'), 'PrivacyPage')
const TermsPage = lazyPage(() => import('@/features/legal/DocPage'), 'TermsPage')
const RefundPage = lazyPage(() => import('@/features/legal/DocPage'), 'RefundPage')
const WhatsNewPage = lazyPage(() => import('@/features/legal/WhatsNewPage'), 'WhatsNewPage')

/** Главная: вошедшего — сразу в дашборд, остальным — страница о сервисе */
function Home() {
  const { user, isGuest, loading } = useAuth()
  const t = useT()
  if (loading) return <FullPageSpinner label={t.common.loading} />
  // гость демо видит главную как все (вернуться в демо — «Открыть демо»)
  if (user && !isGuest) return <Navigate to={afterLogin()} replace />
  return <LandingPage />
}

const router = createBrowserRouter(
  [
    {
      // любая ошибка страницы — понятный экран вместо белого «Unexpected Application Error!»
      errorElement: <PageError />,
      children: [
        { path: '/', element: <Home /> },
        // главная «как её видит гость» — открывается всегда, даже если уже вошёл (посмотреть / показать другим)
        { path: '/welcome', element: <LandingPage /> },
        // «Данные и безопасность» — без входа
        { path: '/privacy', element: <PrivacyPage /> },
        // «Условия использования» и «Возврат средств» (владелец 22.12.2026: оплата не возвращается) — без входа
        { path: '/terms', element: <TermsPage /> },
        { path: '/refund', element: <RefundPage /> },
        // «Что нового» — без входа (ссылка внизу главной и в окошке «Поддержка»)
        { path: '/whats-new', element: <WhatsNewPage /> },
        // «Открыть демо» без регистрации: вход гостем + демо-счёт → дашборд
        { path: '/demo', element: <DemoPage /> },
        // портфель по ссылке (0022) — для всех, без входа
        { path: '/p/:token', element: <SharedPortfolioPage /> },
        // Только для незалогиненных
        {
          element: <GuestOnly />,
          children: [
            {
              element: <AuthSplit />,
              children: [
                { path: '/login', element: <LoginPage /> },
                { path: '/register', element: <RegisterPage /> },
              ],
            },
            { path: '/reset-password', element: <ResetPasswordPage /> },
          ],
        },
        // Ссылка из письма «сменить пароль» — доступна всегда
        { path: '/update-password', element: <UpdatePasswordPage /> },
        // Приложение — только для залогиненных
        {
          element: <RequireAuth />,
          children: [
            // подтвердил почту по ссылке из письма — чек «Принято», без меню дневника
            { element: <AuthSplit />, children: [{ path: '/confirmed', element: <ConfirmedPage /> }] },
            {
              element: <AppLayout />,
              children: [
                {
                  // ошибка одной страницы — меню остаётся на месте
                  errorElement: <PageError inApp />,
                  children: [
                    { path: '/dashboard', element: <DashboardPage /> },
                    { path: '/trades', element: <TradesPage /> },
                    { path: '/trades/new', element: <TradeFormPage /> },
                    { path: '/trades/:id', element: <TradeFormPage /> },
                    { path: '/calendar', element: <CalendarPage /> },
                    { path: '/portfolio', element: <PortfolioPage /> },
                    { path: '/analysis', element: <AnalysisPage /> },
                    { path: '/import', element: <ImportPage /> },
                    { path: '/settings', element: <SettingsPage /> },
                    {
                      element: <RequireAdmin />,
                      children: [{ path: '/admin', element: <AdminPage /> }],
                    },
                    // старый адрес вкладки «Подписка» (до 12.12.2026) — теперь «Настройки → Подписка»; ?pay=… сохраняется
                    { path: '/plans', element: <PlansRedirect /> },
                  ],
                },
              ],
            },
          ],
        },
        { path: '*', element: <NotFoundPage /> },
      ],
    },
  ],
  { basename: BASENAME },
)

export function App() {
  // смена языка и «скрыть суммы» перерисовывают все страницы целиком (key): тексты, числа и даты — в новом формате; кэш данных остаётся
  const lang = useLang()
  const hidden = useAmountsHidden()
  // заголовок вкладки — название страницы на языке сайта; меняется при переходе и смене языка
  useEffect(() => {
    // в router.state.location — адрес с подпапкой GitHub Pages (/CryptoJournal-Analys/trades): её убираем
    const set = (path: string) => (document.title = pageTitle(BASENAME !== '/' && path.startsWith(BASENAME) ? path.slice(BASENAME.length) || '/' : path, getT()))
    set(router.state.location.pathname)
    return router.subscribe((s) => set(s.location.pathname))
  }, [lang])
  if (!isSupabaseConfigured) return <SetupNeeded />
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider key={`${lang}${hidden ? '-h' : ''}`} router={router} />
      </AuthProvider>
    </QueryClientProvider>
  )
}

/** /plans → /settings#plan (с ?pay=… из плашки «тариф заканчивается» и старых ссылок) */
function PlansRedirect() {
  const { search } = useLocation()
  return <Navigate to={{ pathname: '/settings', search, hash: '#plan' }} replace />
}
