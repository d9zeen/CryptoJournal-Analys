/**
 * Оплата криптой на кошелёк владельца (0029) внутри окна «Купить» (features/plans/CheckoutDialog):
 *  * PayMethods — чем платить (USDT TRON, USDT TON, USDT / USDC Solana, USDT / USDC BNB Chain, USDC Base — порядок PAY_METHODS; только сети, у которых владелец указал адрес);
 *  * InvoiceView — точная сумма с хвостом (15.0047 USDT) + адрес + QR + сеть крупно, «Скопировать», таймер счёта (1 час);
 *    статус счёта — каждые 8 с (useInvoice): тариф включает сервер pay-watcher, окно можно закрыть; оплачено — «Оплачено! Pro Plus до …».
 * Сумма и адрес — как есть, с точкой (так их понимают кошельки и биржи), моноширинным.
 */
import { useEffect, useState } from "react";
import { fmt, useT } from "@/i18n";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Alert";
import { CheckMark } from "@/components/CheckMark";
import { Shimmer } from "@/components/fx/Shimmer";
import { radioKeys } from "@/lib/radioKeys";
import { formatDateShort } from "@/lib/format";
import { payAmount, useInvoice, type Invoice, type PAY_METHODS } from "./api";
import { QrCode } from "./QrCode";

/** 15.004700 → «15.0047» */
export { payAmount };

type Method = (typeof PAY_METHODS)[number];

export function PayMethods({
  methods,
  value,
  onChange,
}: {
  methods: Method[];
  value: number;
  onChange: (i: number) => void;
}) {
  const p = useT().pay;
  return (
    <div className="flex flex-col gap-1.5">
      <span id="pay-method" className="text-sm text-muted">
        {p.method}
      </span>
      <div
        role="radiogroup"
        aria-labelledby="pay-method"
        onKeyDown={radioKeys}
        className="flex flex-col gap-1.5"
      >
        {methods.map((m, i) => {
          const on = i === value;
          return (
            <button
              key={`${m.network}:${m.token}`}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              data-pay-method={`${m.network}:${m.token}`}
              onClick={() => onChange(i)}
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition-colors ${on ? "border-primary bg-primary/10 font-medium" : "border-border hover:border-muted/60"}`}
            >
              {p.methods[`${m.network}:${m.token}` as keyof typeof p.methods]}
              <span
                aria-hidden
                className={`size-3.5 rounded-full border ${on ? "border-4 border-primary" : "border-muted/60"}`}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** счёт: ждём перевод / оплачено */
export function InvoiceView({
  id,
  onAgain,
  onDone,
}: {
  id: string;
  onAgain: () => void;
  onDone: () => void;
}) {
  const { data: invoice } = useInvoice(id);
  if (!invoice) return null;
  return invoice.status === "paid" ? (
    <Paid invoice={invoice} onDone={onDone} />
  ) : (
    <Waiting invoice={invoice} onAgain={onAgain} />
  );
}

function Copy({ value, label }: { value: string; label: string }) {
  const p = useT().pay;
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={`${label}: ${p.copy}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className="shrink-0 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium hover:border-muted/60"
    >
      {done ? p.copied : p.copy}
    </button>
  );
}

function useCountdown(until: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const ms = Math.max(0, Date.parse(until) - now);
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return { left: ms, text: `${m}:${String(s).padStart(2, "0")}` };
}

function Waiting({
  invoice,
  onAgain,
}: {
  invoice: Invoice;
  onAgain: () => void;
}) {
  const p = useT().pay;
  const amount = payAmount(invoice.amount);
  const net = p.networks[invoice.network];
  const { left, text } = useCountdown(invoice.expires_at);
  const expired = left <= 0;
  return (
    <div
      data-invoice={invoice.id}
      data-expired={expired || undefined}
      className="flex flex-col gap-4"
    >
      {/* счёт истёк — сразу сверху (на 390 px низ окна за экраном), сумма, адрес и QR гаснут и не копируются (аудит 04.12.2026) */}
      {expired && (
        <div data-pay-expired className="flex flex-col gap-2">
          <Alert tone="info">{p.expired}</Alert>
          <Button variant="secondary" className="self-start" onClick={onAgain}>
            {p.again}
          </Button>
        </div>
      )}
      <div
        inert={expired}
        aria-hidden={expired || undefined}
        className={`flex flex-col gap-4 ${expired ? "opacity-35 select-none" : ""}`}
      >
        <div className="rounded-xl border border-primary/50 bg-primary/5 p-4">
          <div className="text-sm text-muted">{p.send}</div>
          <div className="mt-1 flex items-center justify-between gap-3">
            <span
              data-pay-amount
              className="num text-2xl font-semibold tracking-tight"
            >
              {amount}{" "}
              <span className="text-base text-muted">{invoice.token}</span>
            </span>
            <Copy value={amount} label={p.send} />
          </div>
          <div className="mt-2 inline-flex rounded-md bg-surface-2 px-2 py-0.5 text-xs font-semibold">
            {net}
          </div>
          <p data-pay-exact className="mt-3 text-sm font-medium text-warning">
            {fmt(p.exactStrong, {
              rounded: `${Math.floor(Number(invoice.amount))}\u00a0${invoice.token}`,
            })}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="text-sm text-muted">{p.to}</div>
          <div className="flex items-start justify-between gap-3">
            <code
              data-pay-address
              className="num min-w-0 text-sm break-all text-text select-all"
            >
              {invoice.address}
            </code>
            <Copy value={invoice.address} label={p.to} />
          </div>
        </div>

        <div className="flex justify-center">
          <QrCode value={invoice.address} label={p.qr} />
        </div>

        <p className="text-sm font-medium text-warning">
          {fmt(p.networkWarn, { network: net })}
        </p>
        <p className="text-xs text-muted">
          {fmt(p.exact, { amount: `${amount} ${invoice.token}` })}
        </p>
      </div>
      {!expired && (
        <div className="rounded-lg border border-border px-3 py-2.5 text-sm">
          <Shimmer>{p.waiting}</Shimmer>
          <div data-pay-left className="num mt-1 text-xs text-muted">
            {fmt(p.left, { time: text })}
          </div>
        </div>
      )}
    </div>
  );
}

function Paid({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  const t = useT();
  const p = t.pay;
  return (
    <div
      data-pay-paid
      className="flex flex-col items-center gap-4 py-4 text-center"
    >
      <span className="text-profit">
        <CheckMark className="size-12" circle />
      </span>
      <p className="text-lg font-semibold">
        {fmt(p.paid, {
          plan: t.plans.names[invoice.plan],
          date: invoice.paid_until ? formatDateShort(invoice.paid_until) : "",
        })}
      </p>
      <Button onClick={onDone}>{p.done}</Button>
    </div>
  );
}
