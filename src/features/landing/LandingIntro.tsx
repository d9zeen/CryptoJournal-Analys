/**
 * Заставка главной (владелец 24.12.2026: «когда заходишь на сайт — высвечивается глаз»; 25.12.2026: «длиннее — CryptoHex, потом глаз
 * щурится, быстро смотрит в разные стороны, и надпись „найдите свои ошибки“»). Около 6,5 с, при каждой загрузке главной (и после обновления),
 * но не при переходе внутри сайта (вернулся из демо — сразу страница):
 *   1. по буквам — «CryptoHex»;
 *   2. над названием вспыхивает полоска света, из неё открывается глаз логотипа, за ним свечение и кольца;
 *   3. глаз щурится и быстро «ищет» по сторонам — подпись «Ищем ошибки…»;
 *   4. нашёл: широко открыт, смотрит прямо на человека, зрачок змеиный, ещё кольцо — «Найдите свои ошибки раньше рынка»;
 *   5. глаз смотрит на логотип шапки и улетает в него, страница проявляется и начинает свои анимации (до этого они на паузе).
 * Нажатие, клавиша, колесо, свайп — сразу улетает. Нет: по ссылке на раздел (#pricing), при «уменьшить движение».
 * Глазом управляет EyeDriver (EyeMark). Только transform и opacity. CSS — .intro-* в theme.css;
 * e2e — landing-intro.spec.ts (в остальных тестах выключена: sessionStorage cj-intro-off, db.landingIntro = true — показать).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EyeMark, type EyeDriver } from '@/components/EyeMark'
import { useT } from '@/i18n'

/** шаги, мс от начала */
const AT = { eye: 1100, squint: 2050, search: 2350, found: 4050, glance: 5350, fly: 5750 }
const FLY_MS = 900
const SKIP_MS = 450
/** куда «бегает» взгляд, пока ищет: доли от размаха (вбок, вниз) */
const DARTS: [number, number][] = [
  [-1, 0.1],
  [0.95, -0.35],
  [-0.45, -0.9],
  [0.7, 0.75],
  [-0.9, -0.4],
  [0.35, 0.9],
  [1, -0.2],
  [-0.6, 0.55],
]

/** уже показали в этой загрузке страницы — после перехода внутри сайта не повторять */
let played = false

function shouldPlay() {
  if (played || window.location.hash) return false
  try {
    if (sessionStorage.getItem('cj-intro-off')) return false
  } catch {
    /* без хранилища — показываем */
  }
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Глаз в логотипе шапки (на узких экранах виден другой из двух) */
function logoEye() {
  return [...document.querySelectorAll<HTMLElement>('[data-landing-logo] canvas')].map((c) => c.getBoundingClientRect()).find((r) => r.width > 0)
}

export function LandingIntro() {
  const t = useT()
  const name = t.app.name
  const [play] = useState(shouldPlay)
  const [done, setDone] = useState(!play)
  const root = useRef<HTMLDivElement>(null)
  const eye = useRef<HTMLDivElement>(null)
  const driver = useRef<EyeDriver | null>(null)
  const fxBox = useRef<HTMLDivElement>(null)
  const [fx] = useState(() => {
    try {
      return sessionStorage.getItem('cj-intro-fx') || 'a'
    } catch {
      return 'a'
    }
  })

  // до первого кадра: глаз шапки спрятан, анимации первого экрана — на паузе
  useLayoutEffect(() => {
    if (!play) return
    played = true
    const html = document.documentElement
    html.classList.add('landing-intro')
    return () => html.classList.remove('landing-intro', 'landing-intro-out')
  }, [play])

  useEffect(() => {
    if (done) document.documentElement.classList.remove('landing-intro', 'landing-intro-out')
  }, [done])

  useEffect(() => {
    if (!play) return
    const timers: number[] = []
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms))
    const step = (s: string) => {
      if (root.current) root.current.dataset.step = s
    }
    const center = () => {
      const r = eye.current?.getBoundingClientRect()
      return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width } : null
    }
    const look = (dx: number, dy: number) => {
      const c = center()
      if (!c) return
      driver.current?.look(c.x + dx * c.w, c.y + dy * c.w * 0.5)
      // прицел едет туда же, куда смотрит глаз
      fxBox.current?.style.setProperty('--fx-x', `${dx * c!.w * 0.62}px`)
      fxBox.current?.style.setProperty('--fx-y', `${dy * c!.w * 0.3}px`)
    }
    let flown = false
    const fly = (fast: boolean) => {
      if (flown) return
      flown = true
      const box = root.current
      const e = eye.current
      if (!box || !e) return setDone(true)
      const ms = fast ? SKIP_MS : FLY_MS
      box.dataset.phase = fast ? 'skip' : 'out'
      driver.current?.lid(1)
      document.documentElement.classList.add('landing-intro-out')
      const to = logoEye()
      const from = e.getBoundingClientRect()
      if (to && from.width) {
        const dx = to.left + to.width / 2 - (from.left + from.width / 2)
        const dy = to.top + to.height / 2 - (from.top + from.height / 2)
        e.animate([{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${to.width / from.width})` }], {
          duration: ms,
          easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
          fill: 'forwards',
        })
      } else e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' })
      timers.push(window.setTimeout(() => setDone(true), ms + 40))
    }

    // глаз закрыт, пока пишется название
    driver.current?.lid(0)
    look(0, 0)
    at(AT.eye, () => {
      step('eye')
      driver.current?.lid(1)
    })
    // щурится — и ищет
    at(AT.squint, () => {
      driver.current?.lid(0.42)
      look(0, 0)
    })
    at(AT.search, () => step('search'))
    const gap = (AT.found - AT.search - 120) / DARTS.length
    DARTS.forEach(([dx, dy], i) =>
      at(AT.search + i * gap, () => {
        look(dx, dy)
        // радар: там, куда глянул, вспыхивает отметка
        fxBox.current?.querySelector<HTMLElement>(`[data-blip="${i}"]`)?.setAttribute('data-on', '')
      }),
    )
    // нашёл: смотрит прямо на человека, зрачок змеиный
    at(AT.found, () => {
      step('found')
      driver.current?.lid(1)
      look(0, 0)
      driver.current?.poke()
    })
    at(AT.glance, () => {
      const to = logoEye()
      if (to) driver.current?.look(to.left + to.width / 2, to.top + to.height / 2)
    })
    at(AT.fly, () => fly(false))

    const skip = () => fly(true)
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault()
      skip()
    }
    window.addEventListener('pointerdown', skip)
    window.addEventListener('keydown', skip)
    window.addEventListener('touchmove', skip, { passive: true })
    window.addEventListener('wheel', wheel, { passive: false })
    return () => {
      timers.forEach(clearTimeout)
      window.removeEventListener('pointerdown', skip)
      window.removeEventListener('keydown', skip)
      window.removeEventListener('touchmove', skip)
      window.removeEventListener('wheel', wheel)
    }
  }, [play])

  if (done) return null
  return (
    <div ref={root} aria-hidden data-landing-intro data-phase="in" data-step="name" className="fixed inset-0 z-50 grid place-items-center">
      <div className="intro-bg absolute inset-0 bg-bg" />
      <div className="relative -mt-[4vh] flex flex-col items-center px-4 text-center">
        <div className="relative grid place-items-center">
          <span className="intro-glow" />
          <span className="intro-ring" />
          <span className="intro-ring intro-ring-2" />
          <span className="intro-ring intro-ring-found" />
          <div ref={fxBox} data-fx={fx} className="intro-fx">
            {fx === 'a' && (
              <>
                <span className="fx-radar" />
                {DARTS.map(([dx, dy], i) => (
                  <span key={i} data-blip={i} className="fx-blip" style={{ left: `${50 + dx * 62}%`, top: `${50 + dy * 45}%` }} />
                ))}
              </>
            )}
            {fx === 'b' && (
              <span className="fx-reticle">
                <i />
                <i />
                <i />
                <i />
              </span>
            )}
            {fx === 'c' && (
              <>
                <span className="fx-grid" />
                <span className="fx-beam" />
              </>
            )}
          </div>
          <span className="intro-slit" />
          <div ref={eye} className="intro-eye relative">
            <div className="intro-float">
              <EyeMark driver={driver} className="h-[min(24vw,210px)] w-[min(36vw,315px)]" />
            </div>
          </div>
        </div>
        <div className="intro-name relative mt-7 font-display text-3xl font-semibold tracking-tight sm:text-5xl">
          {[...name].map((c, i) => (
            <span key={i} className="intro-letter inline-block" style={{ animationDelay: `${150 + i * 60}ms` }}>
              {c}
            </span>
          ))}
        </div>
        <div className="intro-caps relative mt-4 h-16 w-[min(92vw,44rem)] text-lg text-muted sm:h-9 sm:text-xl">
          <span className="intro-cap intro-cap-search">{t.landing.intro.searching}</span>
          <span className="intro-cap intro-cap-found text-text">{t.landing.intro.found}</span>
        </div>
      </div>
    </div>
  )
}
