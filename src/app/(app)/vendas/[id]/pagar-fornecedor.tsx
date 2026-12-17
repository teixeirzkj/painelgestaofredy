"use client";
import { useMemo, useState } from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import { Modal, MoneyInput } from "@/components/ui/client";
import { useAction } from "@/components/use-action";
import { paySupplierAction } from "@/app/actions";
import { formatBRL } from "@/lib/money";
import { PAYMENT_METHODS } from "@/lib/constants";
import { Wallet } from "lucide-react";

type Account = { id: string; name: string; type: string };
type PayItem = {
  payableId: string;
  product: string;
  supplierName: string;
  amountCents: number;
  settledCents: number;
  saldoCents: number;
  /** conta de uma forma do pagamento dividido (só quitar ou sinal; o valor da forma muda em Editar venda) */
  split?: boolean;
  /** conta e forma já informadas na venda (à vista: de qual conta sai) */
  defaultAccountId?: string | null;
  defaultMethod?: string | null;
};

/** "Pagar fornecedor": baixa por produto, com sinal / valor final (bonificação) / pagamento a mais (a receber). */
export function PaySupplierButton({ saleId, today, accounts, items }: { saleId: string; today: string; accounts: Account[]; items: PayItem[] }) {
  const [open, setOpen] = useState(false);
  const { run, busy } = useAction();

  const suppliers = useMemo(() => [...new Set(items.map((i) => i.supplierName))], [items]);
  const [supplier, setSupplier] = useState(suppliers[0] ?? "");
  const mine = items.filter((i) => i.supplierName === supplier);
  const [payableId, setPayableId] = useState(mine[0]?.payableId ?? "");
  const current = items.find((i) => i.payableId === payableId) ?? mine[0];

  const [amountCents, setAmountCents] = useState(current?.saldoCents ?? 0);
  const [date, setDate] = useState(today);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [method, setMethod] = useState("PIX");
  const [cardInstallments, setCardInstallments] = useState(1);
  const [partial, setPartial] = useState<"SINAL" | "FINAL">("SINAL");
  const [refundDueDate, setRefundDueDate] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const account = accounts.find((a) => a.id === accountId);
  const isCard = account?.type === "CARTAO_CREDITO";
  const saldo = current?.saldoCents ?? 0;
  const outcome = amountCents === saldo ? "QUITAR" : amountCents < saldo ? partial : "A_MAIS";
  const bonus = amountCents < saldo ? saldo - amountCents : 0;
  const extra = amountCents > saldo ? amountCents - saldo : 0;

  function openFor(id: string) {
    const it = items.find((i) => i.payableId === id);
    setPayableId(id);
    setAmountCents(it?.saldoCents ?? 0);
    if (it?.defaultAccountId && accounts.some((a) => a.id === it.defaultAccountId)) setAccountId(it.defaultAccountId);
    if (it?.defaultMethod) setMethod(it.defaultMethod);
    setPartial("SINAL");
    setRefundDueDate("");
    setErr(null);
  }

  async function submit() {
    setErr(null);
    if (!current) return setErr("Escolha um produto.");
    if (amountCents <= 0) return setErr("Informe o valor pago.");
    if (!accountId) return setErr("Escolha a conta de onde o dinheiro sai.");
    if (outcome === "FINAL" && amountCents >= saldo) return setErr("Para encerrar com valor final, pague menos que o saldo.");
    if (current.split && (outcome === "FINAL" || outcome === "A_MAIS"))
      return setErr("Esta conta é uma das formas de um pagamento dividido: aqui dá para quitar ou pagar um sinal. Para mudar o valor da forma, use Editar venda.");
    const r = await run(
      () =>
        paySupplierAction(saleId, {
          payableId: current.payableId,
          amountCents,
          date,
          accountId,
          method: method || null,
          cardInstallments: isCard ? cardInstallments : 1,
          outcome,
          refundDueDate: outcome === "A_MAIS" ? refundDueDate || null : null,
        }),
      { onSuccess: () => setOpen(false) },
    );
    if (!r.ok) setErr(r.issues[0]?.message ?? "Não foi possível registrar o pagamento.");
  }

  if (items.length === 0) return null;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => (setSupplier(suppliers[0] ?? ""), openFor(items.filter((i) => i.supplierName === (suppliers[0] ?? ""))[0]?.payableId ?? ""), setOpen(true))}>
        <Wallet className="h-4 w-4" /> Pagar fornecedor
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Pagar fornecedor" description="Registra a saída do dinheiro e, se o valor for diferente do previsto, resolve a diferença." size="md">
        <div className="space-y-4">
          {suppliers.length > 1 && (
            <Field label="Fornecedor">
              <Select
                value={supplier}
                onChange={(e) => {
                  setSupplier(e.target.value);
                  const first = items.filter((i) => i.supplierName === e.target.value)[0];
                  openFor(first?.payableId ?? "");
                }}
              >
                {suppliers.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <Field label="Produto / conta a pagar">
            <Select value={payableId} onChange={(e) => openFor(e.target.value)}>
              {mine.map((i) => (
                <option key={i.payableId} value={i.payableId}>
                  {i.product} — saldo {formatBRL(i.saldoCents)}
                </option>
              ))}
            </Select>
          </Field>

          {current && (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Saldo em aberto deste produto: <b className="tabular">{formatBRL(saldo)}</b>
              {current.settledCents > 0 && <> · já pago {formatBRL(current.settledCents)}</>}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Valor pago agora (R$)">
              <MoneyInput value={amountCents} onChange={setAmountCents} />
            </Field>
            <Field label="Data do pagamento">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Conta de onde sai">
              <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.type === "CARTAO_CREDITO" ? " (cartão)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Forma">
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                {PAYMENT_METHODS.values.map((v) => (
                  <option key={v} value={v}>
                    {PAYMENT_METHODS.label(v)}
                  </option>
                ))}
              </Select>
            </Field>
            {isCard && (
              <Field label="Parcelas na fatura">
                <Select value={String(cardInstallments)} onChange={(e) => setCardInstallments(Number(e.target.value))}>
                  {Array.from({ length: 24 }, (_, k) => k + 1).map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? "1x" : `${n}x`}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>

          <p className="text-xs text-muted">
            Pagou esta conta de duas formas (ex.: parte no cartão, parte no Pix)? Registre a primeira como <b>sinal</b> e depois quite o resto escolhendo a outra conta.
          </p>

          {amountCents < saldo && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
              <p className="font-medium text-amber-900">Você está pagando menos que o saldo. O que fazer com o resto ({formatBRL(bonus)})?</p>
              <label className="flex items-start gap-2">
                <input type="radio" name="partial" className="mt-1" checked={partial === "SINAL"} onChange={() => setPartial("SINAL")} />
                <span>
                  <b>É um sinal.</b> O restante continua em aberto como conta a pagar.
                </span>
              </label>
              <label className={`flex items-start gap-2 ${current?.split ? "opacity-50" : ""}`}>
                <input type="radio" name="partial" className="mt-1" disabled={current?.split} checked={partial === "FINAL"} onChange={() => setPartial("FINAL")} />
                <span>
                  <b>Foi o valor final.</b> A diferença de {formatBRL(bonus)} vira <b>bonificação do fornecedor</b> (entra no lucro).
                </span>
              </label>
            </div>
          )}

          {extra > 0 && (
            <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm">
              <p className="text-emerald-900">
                Você pagou {formatBRL(extra)} a mais que o previsto. Vira <b>a receber do fornecedor</b> (não muda o lucro).
              </p>
              <Field label="Receber do fornecedor em" hint="vazio usa a mesma regra do over (fim da viagem + 30 dias)">
                <Input type="date" value={refundDueDate} onChange={(e) => setRefundDueDate(e.target.value)} />
              </Field>
            </div>
          )}

          {err && <p className="text-sm text-red-600">{err}</p>}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? "Registrando…" : outcome === "QUITAR" ? "Quitar" : outcome === "SINAL" ? "Registrar sinal" : outcome === "A_MAIS" ? "Pagar a mais" : "Encerrar com este valor"}
          </Button>
        </div>
      </Modal>
    </>
  );
}
