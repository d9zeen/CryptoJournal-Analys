/**
 * Окно «Купить» (CheckoutDialog с оплатой и QR-кодом) — отдельным файлом и только когда его открыли:
 * на «Настройки → Тариф» и «Подписке» оно больше не грузится сразу (аудит 04.12.2026).
 */
import { lazy, Suspense, type ComponentProps } from 'react'

const CheckoutDialog = lazy(() => import('./CheckoutDialog').then((m) => ({ default: m.CheckoutDialog })))

export function LazyCheckout(props: ComponentProps<typeof CheckoutDialog>) {
  if (!props.order) return null
  return (
    <Suspense fallback={null}>
      <CheckoutDialog {...props} />
    </Suspense>
  )
}
