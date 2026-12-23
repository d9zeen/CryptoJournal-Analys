/**
 * Главная для тех, кто ещё не вошёл: что это, живой дашборд демо-счёта, биржи (по API / файлом), чеки за ошибки, тарифы, вопросы.
 * Превью — настоящие виджеты дашборда на выдуманных сделках (demo.ts), а не картинка.
 */
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { lazyPart } from '@/components/lazyPart'
import { useTilt } from '@/lib/motion'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { Logo } from '@/components/Logo'
import { EyeMark } from '@/components/EyeMark'
import { ThemeToggle } from '@/components/ThemeToggle'
import { SupportLink } from '@/components/SupportLink'
import { SupportMenu } from '@/components/SupportMenu'
import { SUPPORT_EMAIL } from '@/lib/links'
import { LangSwitch } from '@/components/LangSwitch'
import { useAuth } from '@/features/auth/AuthProvider'
import { KpiRow } from '@/features/dashboard/Widgets'
import { Reveal } from './Reveal'
import { PlanCards } from './PlanCards'
import { HeroCandles } from './HeroCandles'
import { demoAccount } from './demo'
import { MistakeReceipts } from './MistakeReceipts'
import { ExchangeVortex } from '@/components/fx/ExchangeVortex'

import { LandingEquity } from './LandingEquity'
import { DocLinks } from '@/features/legal/DocPage'

/**
 * «Как выглядит дневник изнутри» — живой пример с формой, списком, «Разбором» и графиком: грузится отдельным файлом,
 * когда до блока остаётся ~800px прокрутки (аудит 04.12.2026: раньше шёл в первой загрузке главной). Пока — заготовка той же высоты.
 */
const DiaryTabs = lazyPart(() => import('./DiaryTabs').then((m) => ({ default: m.DiaryTabs })))
function LazyDiary() {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof IntersectionObserver === 'undefined') return setNear(true)
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return
        setNear(true)
        io.disconnect()
      },
      { rootMargin: '800px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  const placeholder = <div aria-hidden data-diary-placeholder className="skeleton h-[690px] rounded-xl sm:h-[calc(clamp(420px,calc(100svh-24rem),640px)+8rem)]" />
  return <div ref={ref}>{near ? <Suspense fallback={placeholder}><DiaryTabs /></Suspense> : placeholder}</div>
}

/** Полоса бирж: две честные строки — что подключается само по API и что загружается файлом (названия не переводятся) */
const VIA_API = ['Bybit', 'Binance', 'OKX', 'BingX', 'Bitget', 'Hyperliquid', 'Polymarket']
const VIA_FILE = ['MEXC', 'Trading 212']
const pill = 'inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-sm font-medium'

const btn = 'inline-flex items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors'
const btnPrimary = `${btn} bg-primary text-on-primary hover:bg-primary-hover`
const btnSecondary = `${btn} border border-border bg-surface-2 text-text hover:border-muted/60`
const wrap = 'mx-auto w-full max-w-[1320px] px-4 sm:px-6'
/** отступы между блоками главной (были py-16 sm:py-24 — на телефоне главная выходила в 5+ экранов) */
const section = 'py-11 sm:py-16'
const FAQ = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const

export function LandingPage() {
  const t = useT()
  const l = t.landing
  const accentWords = l.titleAccent.split(' ').length
  const demo = useMemo(() => demoAccount(), [])
  const previewRef = useRef<HTMLDivElement>(null)
  useTilt(previewRef, 4)
  const { user: authUser, isGuest } = useAuth()
  // гость демо для главной — «не вошёл» (видит «Войти» / «Начать», а в демо возвращается через «Открыть демо»)
  const user = isGuest ? null : authUser

  return (
    <div className="min-h-dvh">
      {/* шапка */}
      <header className="animate-drop sticky top-0 z-20 border-b border-border bg-bg/85 backdrop-blur">
        <div className={`${wrap} flex h-14 items-center justify-between gap-4`}>
          {/* уже 440px название не помещается рядом с «Войти» и «Начать» — только значок */}
          <Link to="/" aria-label={t.app.name} className="shrink-0">
            <span className="min-[440px]:hidden">
              <EyeMark className="h-9 w-13.5" />
            </span>
            <span className="hidden min-[440px]:block">
              <Logo />
            </span>
          </Link>
          {/* пункты — в одну строку (аудит 04.12.2026: на 768–832px «Как это работает» переносился); с 1024px — в шапке, уже — второй строкой: на 768px «Поддержка» и «Вопросы» заезжали под «Войти» и EN | RU (аудит 23.12.2026) */}
          <nav className="hidden min-w-0 items-center gap-4 text-sm whitespace-nowrap text-muted lg:flex lg:gap-6">
            <a href="#features" className="hover:text-text">
              {l.nav.features}
            </a>
            <a href="#pricing" className="hover:text-text">
              {l.nav.pricing}
            </a>
            <a href="#faq" className="hover:text-text">
              {l.nav.faq}
            </a>
            {/* «Поддержка» — после черты, как в капсуле приложения (владелец 12.12.2026: «на велкаме нету плашки поддержки») */}
            <span className="h-4 w-px bg-border" aria-hidden />
            <SupportMenu variant="nav" align="right" />
          </nav>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <LangSwitch />
            {/* на узких телефонах (до 440px) кнопке темы не хватает места рядом с «Начать» */}
            <span className="hidden min-[440px]:contents">
              <ThemeToggle />
            </span>
            {user ? (
              // уже вошёл (смотрит /welcome) — одна кнопка в дневник
              <Link to="/dashboard" className={`${btnPrimary} !px-3 !py-2`}>
                {l.open}
              </Link>
            ) : (
              <>
                {/* «Войти» — и на телефоне (19.11.2026): там текстовой ссылкой без рамки, чтобы поместиться рядом с «Начать» */}
                <Link to="/login" className={`${btn} !px-2 !py-2 whitespace-nowrap text-text hover:text-primary sm:hidden`}>
                  {l.login}
                </Link>
                <span className="hidden sm:contents">
                  <Link to="/login" className={`${btnSecondary} !px-3 !py-2 whitespace-nowrap`}>
                    {l.login}
                  </Link>
                </span>
                <Link to="/register" className={`${btnPrimary} !px-3 !py-2 whitespace-nowrap`}>
                  <span className="sm:hidden">{l.startShort}</span>
                  <span className="hidden sm:inline">{l.start}</span>
                </Link>
              </>
            )}
          </div>
        </div>
        {/* телефон, планшет и узкое окно (до 1024px): пункты меню — второй строкой, иначе «Поддержки» не видно (владелец 12.12.2026); без прокрутки вбок — окошко поддержки не обрезается */}
        <nav data-mobile-nav className={`${wrap} flex h-10 items-center justify-between gap-2 border-t border-border text-[0.75rem] whitespace-nowrap text-muted min-[400px]:gap-3 min-[400px]:text-sm sm:justify-start sm:gap-6 lg:hidden`}>
          <a href="#features" className="hover:text-text">
            {l.nav.features}
          </a>
          <a href="#pricing" className="hover:text-text">
            {l.nav.pricing}
          </a>
          <a href="#faq" className="hover:text-text">
            {l.nav.faq}
          </a>
          <SupportMenu variant="nav" align="right" />
        </nav>
      </header>

      <main>
        {/* первый экран */}
        <section className={`${wrap} pt-12 pb-10 sm:pt-20`}>
          <div className="relative">
            {/* живой свечной график справа от заголовка, на фоне */}
            <HeroCandles
              className="hero-fade animate-word pointer-events-none absolute -top-10 -bottom-8 right-0 hidden w-[60%] md:block"
              style={{ animationDelay: '500ms' }}
            />
            <div className="relative max-w-3xl">
              {/* заход на сайт: слова заголовка по очереди, затем подзаголовок, кнопки и превью */}
              <h1 className="text-4xl leading-[1.08] font-bold tracking-tight text-balance sm:text-5xl lg:text-6xl" aria-label={l.title}>
                {l.title.split(' ').map((w, i, all) => (
                  <Fragment key={i}>
                    {i > 0 && ' '}
                    {/* конец заголовка (фьючерсы, спот, Polymarket) — цветом кнопок */}
                    <span
                      aria-hidden
                      className={`animate-word inline-block ${i >= all.length - accentWords ? 'text-primary' : ''}`}
                      style={{ animationDelay: `${60 + i * 45}ms` }}
                    >
                      {w}
                    </span>
                  </Fragment>
                ))}
              </h1>
              {/* первый экран — только CSS-анимация (без IntersectionObserver): текст и кнопки видны сразу после загрузки в любом браузере */}
              <p className="animate-rise mt-4 max-w-xl text-lg leading-snug text-balance text-text/75 sm:text-xl" style={{ animationDelay: '300ms' }}>
                {l.subtitle}
              </p>
              <div className="animate-rise mt-8 flex flex-wrap items-center gap-3" style={{ animationDelay: '380ms' }}>
                {/* №2 «Луч по рамке» — свет бежит по краю главной кнопки */}
                <Link
                  to="/register"
                  className={`${btnPrimary} beam-run relative !px-5 !py-3 [--beam-fill:var(--color-primary)] hover:[--beam-fill:var(--color-primary-hover)]`}
                >
                  {l.start}
                </Link>
                {/* «Открыть демо» — сразу в дневник с демо-сделками, без регистрации (0024); «Войти» — в шапке и подвале */}
                <Link to="/demo" data-open-demo className={`${btnSecondary} !px-5 !py-3 gap-2`}>
                  {l.openDemo}
                  <span className="text-xs font-normal text-muted">{l.openDemoHint}</span>
                </Link>
              </div>
            </div>
          </div>

          {/* живое превью дашборда */}
          <div className="animate-rise mt-12" style={{ animationDelay: '460ms' }}>
            {/* №2: превью чуть наклоняется к курсору (только мышь; большой блок — наклон меньше, ±4°) */}
            <div ref={previewRef} className="tilt relative rounded-xl border border-border bg-surface/40 p-2 sm:p-3">
              <span aria-hidden className="tilt-sheen" />
              <div className="flex items-start gap-1.5 px-2 pt-1 pb-2.5">
                <i className="mt-[3px] size-2.5 shrink-0 rounded-full bg-border" />
                <i className="mt-[3px] size-2.5 shrink-0 rounded-full bg-border" />
                <i className="mt-[3px] size-2.5 shrink-0 rounded-full bg-border" />
                {/* на телефоне подпись переносится на вторую строку, а не обрезается многоточием */}
                <span className="ml-2 min-w-0 flex-1 text-xs leading-snug text-muted">{l.previewLabel}</span>
                <Link to="/demo" className="shrink-0 text-xs font-medium text-primary hover:underline">
                  {l.openDemo} →
                </Link>
              </div>
              <div className="flex flex-col gap-3 rounded-lg bg-bg p-3 sm:p-4">
                <KpiRow summary={demo.summary} score={demo.score} equity={demo.equity} days={demo.days} />
                <div className="rounded-lg border border-border bg-surface p-4">
                  <LandingEquity points={demo.equity} height={380} />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* биржи: два способа — «приходят сами» (ключ только для чтения / адрес) и «файлом»; у каждого заголовок, как это работает, и биржи пилюлями */}
        <section className="border-y border-border" aria-label={l.exchanges.title}>
          <Reveal className={`${wrap} grid items-center gap-8 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12`}>
            {/* «Воронка» (вариант B владельца 20.11.2026): биржи кружат вокруг дневника, сделки по спирали затягиваются в него */}
            <ExchangeVortex className="max-w-2xl justify-self-center lg:order-2" />
            <dl data-ways className="grid max-w-xl gap-8 justify-self-center lg:justify-self-start">
              <div className="grid gap-3">
                <dt className="flex items-center gap-2 font-display text-xl font-semibold sm:text-2xl">
                  <i aria-hidden className="size-2 rounded-full bg-up" />
                  {l.exchanges.api}
                </dt>
                <dd className="grid gap-3">
                  <p className="text-base text-muted">{l.exchanges.apiText}</p>
                  <div className="flex flex-wrap gap-2">
                    {VIA_API.map((name) => (
                      <span key={name} className={pill}>
                        {name}
                      </span>
                    ))}
                  </div>
                </dd>
              </div>
              <div className="grid gap-3">
                <dt className="font-display text-xl font-semibold sm:text-2xl">{l.exchanges.file}</dt>
                <dd className="grid gap-3">
                  <p className="text-base text-muted">{l.exchanges.fileText}</p>
                  <div className="flex flex-wrap gap-2">
                    {VIA_FILE.map((name) => (
                      <span key={name} className={pill}>
                        {name}
                      </span>
                    ))}
                    <span className={`${pill} text-muted`}>{l.exchanges.other}</span>
                  </div>
                </dd>
              </div>
            </dl>
          </Reveal>
        </section>

        {/* чеки за ошибки (22.12.2026, вместо «Пути одной сделки»); сюда ведёт «Как это работает» */}
        <section id="features" className="scroll-mt-24 border-b border-border lg:scroll-mt-14">
          <div className={`${wrap} ${section}`}>
            <MistakeReceipts trades={demo.trades} featuredId={demo.featuredId} />
          </div>
        </section>

        {/* как выглядит дневник изнутри: вкладки над одним окном с живым примером (вариант А, 19.11.2026; живой — 01.12.2026) */}
        {/* блок целиком — на один экран: отступы чуть меньше обычных, высота окна — по экрану (DiaryTabs) */}
        <section id="inside" className={`${wrap} scroll-mt-28 lg:scroll-mt-20 py-11 sm:py-12`}>
          <Reveal as="h2" className="mb-5 text-center text-3xl font-bold tracking-tight sm:text-4xl">
            {l.inside.title}
          </Reveal>
          <Reveal>
            <LazyDiary />
          </Reveal>
        </section>

        {/* тарифы */}
        <section id="pricing" className={`${wrap} scroll-mt-28 lg:scroll-mt-20 ${section}`}>
          {/* как в образце (Prism UI «Pricing»): заголовок и описание по центру */}
          <Reveal className="mb-8 text-center sm:mb-10">
            <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">{l.pricingTitle}</h2>
            <p className="mt-4 text-lg text-muted">{l.pricingHint}</p>
          </Reveal>
          <PlanCards to="/register" label={l.pick} />
        </section>

        {/* вопросы */}
        <section id="faq" className={`scroll-mt-28 lg:scroll-mt-20 border-t border-border ${section}`}>
          <div className={`${wrap} grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]`}>
            <Reveal as="h2" className="text-3xl font-bold tracking-tight sm:text-4xl">
              {l.faq.title}
            </Reveal>
            <div className="divide-y divide-border border-y border-border">
              {FAQ.map((k, i) => (
                <Reveal as="details" key={k} delay={i * 50} className="group py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                    {l.faq.items[k].q}
                    <span className="text-xl leading-none text-muted transition-transform group-open:rotate-45" aria-hidden>
                      +
                    </span>
                  </summary>
                  <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text/90">{l.faq.items[k].a}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border py-8">
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-4 text-sm text-muted`}>
          <Logo />
          <span>{l.footer}</span>
          <div className="flex flex-wrap items-center gap-4">
            <SupportLink />
            {SUPPORT_EMAIL && (
              <a href={`mailto:${SUPPORT_EMAIL}`} data-support-email className="hover:text-text">
                {SUPPORT_EMAIL}
              </a>
            )}
            <DocLinks className="hover:text-text" />
            <Link to="/whats-new" data-whats-new-link className="hover:text-text">
              {t.whatsNew.link}
            </Link>
            <Link to="/login" className="hover:text-text">
              {l.login}
            </Link>
            <Link to="/register" className="hover:text-text">
              {l.register}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
