/**
 * Возврат фокуса после закрытия окна (аудит 04.12.2026): окно, которое убирается из страницы (а не закрывается через close()),
 * оставляло фокус на body — клавиатура и диктор теряли место. Запоминаем, что было в фокусе при открытии,
 * и после закрытия возвращаем туда; элемента уже нет (перерисовался) — ищем запасной по селектору.
 */
import { useEffect, type RefObject } from 'react'

/** фокус потерян: на body или на элементе, которого уже нет на странице */
const lost = () => {
  const a = document.activeElement
  return !a || a === document.body || !a.isConnected
}

export function returnFocus(opener: Element | null, fallback?: string) {
  const put = () => {
    if (!lost()) return
    const el = opener instanceof HTMLElement && opener !== document.body && opener.isConnected ? opener : fallback ? document.querySelector<HTMLElement>(fallback) : null
    el?.focus({ preventScroll: true })
  }
  // после того как React уберёт окно со страницы; и ещё раз чуть позже — страница могла перерисоваться (адрес, данные)
  requestAnimationFrame(put)
  setTimeout(put, 150)
}

/** хук для окна: при открытии запомнил элемент в фокусе, при закрытии (размонтировании) — вернул */
export function useReturnFocus(fallback?: string) {
  useEffect(() => {
    const opener = document.activeElement
    return () => returnFocus(opener, fallback)
    // fallback берём на момент открытия
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

/**
 * Ошибка у поля формы: фокус — в это поле: сразу исправлять, а диктор прочтёт текст ошибки вместе с полем.
 * error — любое значение, новое на каждую ошибку; null — ошибки нет.
 */
export function useFocusInvalid(form: RefObject<HTMLElement | null>, error: unknown) {
  useEffect(() => {
    if (error) form.current?.querySelector<HTMLElement>('input[aria-invalid="true"]')?.focus({ preventScroll: true })
  }, [form, error])
}
