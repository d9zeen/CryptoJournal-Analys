/**
 * Большой глаз логотипа над формой входа и регистрации (владелец 29.12.2026: вариант А «Глаз подглядывает»): смотрит за мышью, на почте — вдоль
 * того, что печатаешь, на пароле закрывается («Не подглядываю»), пароль показали глазиком — приоткрывается («Одним глазком»).
 * Ошибка в пароле — на миг приоткрылся посмотреть. Отправляем — быстро бегает; письмо ушло — смотрит на человека, потом на кнопку.
 * Чек (ConfirmedPage): 'printing' — смотрит вниз на бумагу, 'approved' — на человека, зрачок змеиный.
 * Глазом управляет EyeDriver (components/EyeMark). Подпись — только для глаз: дикторам она ничего не добавляет.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useT } from '@/i18n'
import { EyeMark, type EyeDriver } from '@/components/EyeMark'
import { useMediaQuery } from '@/lib/useMediaQuery'

export type EyeState = 'form' | 'sending' | 'sent' | 'printing' | 'approved'
type Caption = 'tagline' | 'closed' | 'peek' | 'welcome'

const CAPTIONS: Caption[] = ['tagline', 'closed', 'peek', 'welcome']
/** поле узкое, глаз высоко над ним: без усиления взгляд вдоль строки почти не двигался бы */
const CARET_GAIN = 2.1

let ruler: CanvasRenderingContext2D | null = null
/** Где в поле кончается напечатанное (точка экрана) */
function textEnd(input: HTMLInputElement): number {
  const css = getComputedStyle(input)
  const box = input.getBoundingClientRect()
  ruler ??= document.createElement('canvas').getContext('2d')
  if (!ruler) return box.left
  ruler.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`
  return box.left + Math.min(box.width - 12, parseFloat(css.paddingLeft) + ruler.measureText(input.value).width)
}

const PASSWORD = 'input[autocomplete$="password"]'

/** На что смотреть: по полю в фокусе и по тому, виден ли пароль (кнопка-глазик забирает фокус у поля) */
function target(box: HTMLElement): { watch: 'around' | 'email' | 'closed' | 'peek'; input: HTMLInputElement | null } {
  const el = document.activeElement
  if (!el || !box.contains(el)) return { watch: 'around', input: null }
  const input = el instanceof HTMLInputElement ? el : el.hasAttribute('aria-pressed') ? box.querySelector<HTMLInputElement>(PASSWORD) : null
  if (!input) return { watch: 'around', input: null }
  if (!input.matches(PASSWORD)) return { watch: 'email', input }
  return { watch: input.type === 'password' ? 'closed' : 'peek', input }
}

export function WatchingEye({ box, state, failed, className }: { box: RefObject<HTMLElement | null> | null; state: EyeState; failed: boolean; className: string }) {
  const t = useT()
  const driver = useRef<EyeDriver | null>(null)
  const eye = useRef<HTMLDivElement>(null)
  const [caption, setCaption] = useState<Caption>('tagline')
  const wide = useMediaQuery('(min-width: 1024px)')

  useEffect(() => {
    const d = driver.current
    const root = box?.current ?? null
    if (!d) return
    const timers: number[] = []
    const later = (fn: () => void, ms: number) => timers.push(window.setTimeout(fn, ms))
    const at = () => {
      const r = eye.current!.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, below: r.bottom + 100 }
    }
    let off = () => {}

    if (state === 'sending') {
      setCaption('tagline')
      d.lid(1)
      d.quick(true)
      let k = 0
      const dart = () => d.look(at().x + (k++ % 2 ? 260 : -260), at().below)
      dart()
      const id = window.setInterval(dart, 230)
      off = () => {
        window.clearInterval(id)
        d.quick(false)
      }
    } else if (state === 'printing') {
      d.lid(1)
      d.look(at().x, at().below + 200)
    } else if (state === 'sent' || state === 'approved') {
      setCaption(state === 'sent' ? 'tagline' : 'welcome')
      d.lid(1)
      d.look(at().x, at().y)
      d.poke()
      later(() => d.look(at().x, at().below + 200), 1600)
    } else if (root) {
      let idle = 0
      let watch = ''
      const apply = () => {
        const next = target(root)
        const changed = next.watch !== watch
        watch = next.watch
        if (watch === 'around') {
          if (!changed) return
          setCaption('tagline')
          d.lid(1)
          d.look(null)
        } else if (watch === 'closed') {
          if (!changed) return
          setCaption('closed')
          d.lid(0)
        } else if (next.input) {
          setCaption(watch === 'peek' ? 'peek' : 'tagline')
          d.lid(watch === 'peek' ? 0.45 : 1)
          d.look(at().x + (textEnd(next.input) - at().x) * CARET_GAIN, at().below)
        }
      }
      // фокус переезжает между событиями — смотрим, когда он уже на месте
      const soon = () => later(apply, 0)
      const onMove = (e: PointerEvent) => {
        if (watch !== 'around' || e.pointerType !== 'mouse') return
        d.look(e.clientX, e.clientY)
        window.clearTimeout(idle)
        idle = window.setTimeout(() => d.look(null), 3500)
      }
      const events = ['focusin', 'focusout', 'click', 'input'] as const
      events.forEach((name) => root.addEventListener(name, soon))
      window.addEventListener('pointermove', onMove, { passive: true })
      later(() => {
        apply()
        if (failed && watch === 'closed') {
          setCaption('peek')
          d.look(at().x, at().below)
          d.lid(0.55)
          later(() => {
            if (watch !== 'closed') return
            d.lid(0)
            setCaption('closed')
          }, 1500)
        }
      }, 0)
      off = () => {
        events.forEach((name) => root.removeEventListener(name, soon))
        window.removeEventListener('pointermove', onMove)
        window.clearTimeout(idle)
      }
    }
    return () => {
      off()
      timers.forEach((id) => window.clearTimeout(id))
    }
  }, [box, state, failed])

  const text: Record<Caption, string> = { tagline: t.app.tagline, ...t.auth.eye }
  return (
    <div className="flex flex-col items-center" data-watching-eye={caption}>
      <div ref={eye} className="rise">
        <EyeMark driver={driver} density={wide ? 1.5 : 1} className={`aspect-[3/2] ${className}`} />
      </div>
      <p aria-hidden className="mt-1 grid h-6 place-items-center text-sm text-muted">
        {CAPTIONS.map((c) => (
          <span key={c} className={`col-start-1 row-start-1 transition-[opacity,transform] duration-300 ${c === caption ? '' : 'translate-y-1 opacity-0'}`}>
            {text[c]}
          </span>
        ))}
      </p>
    </div>
  )
}
