/**
 * «Открыть почту» на экране «Проверьте почту»: сайт почты по адресу человека.
 * Только известные почты — у своей почты на домене (name@company.com) сайт не угадать, там кнопки нет.
 */
const SITES: [url: string, domains: RegExp][] = [
  ['https://mail.google.com/', /^(gmail|googlemail)\.com$/],
  ['https://mail.yandex.ru/', /^(ya\.ru|yandex\.(ru|by|kz|com|ua))$/],
  ['https://e.mail.ru/', /^(mail|bk|inbox|list|internet|xmail)\.ru$/],
  ['https://mail.rambler.ru/', /^(rambler|lenta|autorambler|myrambler|ro)\.ru$/],
  ['https://outlook.live.com/mail/', /^(outlook|hotmail|live|msn)\.[a-z.]+$/],
  ['https://www.icloud.com/mail/', /^(icloud|me|mac)\.com$/],
  ['https://mail.proton.me/', /^(proton\.me|protonmail\.com|pm\.me)$/],
  ['https://mail.yahoo.com/', /^(yahoo\.[a-z.]+|ymail\.com)$/],
]

export function webmailUrl(email: string): string | null {
  const domain = email.trim().toLowerCase().split('@').pop() ?? ''
  return SITES.find(([, re]) => re.test(domain))?.[0] ?? null
}
