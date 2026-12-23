/** Страница-документ без входа: «Данные и безопасность», «Условия использования», «Возврат средств», «Что нового» — шапка с логотипом, заголовок, карточки разделов */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { Logo } from '@/components/Logo'
import { ThemeToggle } from '@/components/ThemeToggle'
import { LangSwitch } from '@/components/LangSwitch'

const wrap = 'mx-auto w-full max-w-[1320px] px-4 sm:px-6'

export type DocSection = { title: string; items: readonly string[] }

export function DocPage({ title, intro, sections, doc }: { title: string; intro: string; sections: readonly DocSection[]; doc: string }) {
  return (
    <DocShell doc={doc} title={title} intro={intro}>
      <div className="mt-10 grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {sections.map((s) => (
          <section key={s.title} className="rounded-xl border border-border bg-surface p-5">
            <h2 className="text-lg font-semibold">{s.title}</h2>
            <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-sm leading-relaxed text-text/85 marker:text-muted">
              {s.items.map((it) => (
                <li key={it}>{it}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </DocShell>
  )
}

/** Оболочка страницы без входа: шапка с логотипом, языком и темой, заголовок, вводная строка, внизу «На главную» и соседние документы */
export function DocShell({ doc, title, intro, children }: { doc: string; title: string; intro: string; children: ReactNode }) {
  const t = useT()
  const back = t.privacy.back
  return (
    <div className="min-h-dvh" data-doc={doc}>
      <header className="border-b border-border">
        <div className={`${wrap} flex h-14 items-center justify-between gap-4`}>
          <Link to="/" aria-label={back}>
            <Logo />
          </Link>
          <div className="flex items-center gap-1">
            <LangSwitch />
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main className={`${wrap} py-10 sm:py-14`}>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-3 max-w-2xl text-text/80">{intro}</p>
        {children}
        <nav className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link to="/" className="text-primary hover:underline">
            ← {back}
          </Link>
          <DocLinks except={doc} />
        </nav>
      </main>
    </div>
  )
}

/** Ссылки на соседние документы (подвал главной, низ документа) */
export function DocLinks({ except, className = 'text-muted hover:text-text' }: { except?: string; className?: string }) {
  const t = useT()
  const links = [
    { doc: 'privacy', to: '/privacy', text: t.privacy.link },
    { doc: 'terms', to: '/terms', text: t.legal.terms.link },
    { doc: 'refund', to: '/refund', text: t.legal.refund.link },
  ].filter((l) => l.doc !== except)
  return (
    <>
      {links.map((l) => (
        <Link key={l.doc} to={l.to} className={className}>
          {l.text}
        </Link>
      ))}
    </>
  )
}

export function TermsPage() {
  const d = useT().legal.terms
  return <DocPage doc="terms" title={d.title} intro={d.intro} sections={d.sections} />
}

export function RefundPage() {
  const d = useT().legal.refund
  return <DocPage doc="refund" title={d.title} intro={d.intro} sections={d.sections} />
}
