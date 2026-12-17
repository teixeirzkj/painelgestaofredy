"use client";
/**
 * Página da conta (Contas e saldos → conta): botões e formulários dos ajustes manuais e das compras no cartão.
 * Todo ajuste pede o motivo (fica no histórico com quem e quando) e pode ser desfeito.
 */
import { useState } from "react";
import { Pencil, Plus, Scale, Trash2, Undo2 } from "lucide-react";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { ConfirmDialog, Modal, MoneyInput } from "@/components/ui/client";
import { issuesToMap, useAction } from "@/components/use-action";
import {
  adjustBalanceAction,
  adjustCardBillAction,
  adjustCardParcelAction,
  createPayableAction,
  deleteCardPurchaseAction,
  editCardPurchaseAction,
  reverseAdjustmentAction,
} from "@/app/actions";
import { formatBRL } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { addBillMonths, billMonthLabel, billMonthOf, cardPlan } from "@/lib/card-bills";

const ReasonField = ({ value, onChange, error, placeholder }: { value: string; onChange: (v: string) => void; error?: string; placeholder?: string }) => (
  <Field label="Motivo" required error={error} hint="Fica no histórico, com quem fez e quando.">
    <Textarea rows={2} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? "Ex.: tarifa do banco que não estava lançada"} maxLength={300} />
  </Field>
);

/** Banco/caixa: "Ajustar saldo" pelo saldo que o banco mostra ou pela diferença. */
export function AdjustBalanceButton({ accountId, accountName, today, balanceCents }: { accountId: string; accountName: string; today: string; balanceCents: number }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"SALDO" | "DIFERENCA">("SALDO");
  const [date, setDate] = useState(today);
  const [value, setValue] = useState(0);
  const [negative, setNegative] = useState(false);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy } = useAction();
  const signed = negative ? -value : value;
  const reset = () => {
    setMode("SALDO");
    setDate(today);
    setValue(0);
    setNegative(false);
    setReason("");
    setErrors({});
  };
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => (reset(), setOpen(true))}>
        <Scale className="h-4 w-4" /> Ajustar saldo
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Ajustar saldo · ${accountName}`}
        description="Use quando o saldo do sistema não bate com o do banco (tarifa, rendimento, lançamento antigo). Vira um “Ajuste manual” no extrato e no saldo — não é receita nem despesa."
        size="sm"
        footer={
          <Button
            loading={busy}
            onClick={async () => {
              const r = await run(
                () => adjustBalanceAction(accountId, { date, mode, reason, ...(mode === "SALDO" ? { targetBalanceCents: signed } : { amountCents: signed }) }),
                { onSuccess: () => setOpen(false) },
              );
              if (!r.ok) setErrors(issuesToMap(r.issues));
            }}
          >
            Salvar ajuste
          </Button>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Como ajustar">
            {(
              [
                ["SALDO", "Informar o saldo do banco", "o sistema calcula a diferença"],
                ["DIFERENCA", "Informar a diferença", "quanto somar ou tirar"],
              ] as const
            ).map(([v, label, sub]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={mode === v}
                onClick={() => setMode(v)}
                className={`rounded-lg border px-3 py-2 text-left ${mode === v ? "border-brand-500 bg-brand-50" : "border-line bg-white hover:bg-slate-50"}`}
              >
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs text-muted">{sub}</span>
              </button>
            ))}
          </div>
          <Field label="Data" required error={errors.date} hint="o saldo é o do fim deste dia">
            <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={mode === "SALDO" ? "Saldo que o banco mostra nessa data" : "Diferença"} required error={errors.amountCents ?? errors.targetBalanceCents}>
            <MoneyInput value={value} onChange={setValue} />
            <label className="mt-1 flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={negative} onChange={(e) => setNegative(e.target.checked)} />
              {mode === "SALDO" ? "Saldo negativo" : "Tirar do saldo (diferença negativa)"}
            </label>
          </Field>
          {mode === "SALDO" && <p className="text-xs text-muted">Saldo de hoje no sistema: {formatBRL(balanceCents)}.</p>}
          <ReasonField value={reason} onChange={setReason} error={errors.reason} />
        </div>
      </Modal>
    </>
  );
}

/** Desfazer um ajuste manual (fica no histórico como desfeito). */
export function UndoAdjustmentButton({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  const { run } = useAction();
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`Desfazer ${label}`}>
        <Undo2 className="h-4 w-4" /> Desfazer
      </Button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Desfazer ajuste manual"
        description={`${label}. O valor volta ao que era antes; o ajuste continua no histórico como desfeito.`}
        confirmLabel="Desfazer ajuste"
        reason={{ label: "Por que desfazer?", required: true }}
        onConfirm={async (reason) => {
          await run(() => reverseAdjustmentAction(id, { reason }), { onSuccess: () => setOpen(false) });
        }}
      />
    </>
  );
}

type CardInfo = { id: string; name: string; closingDay: number | null; dueDay: number | null };

/** Cartão: novo lançamento (compra) com parcelas nas faturas certas. */
export function NewCardEntryButton({
  card,
  today,
  categories,
  suppliers,
}: {
  card: CardInfo;
  today: string;
  categories: { value: string; label: string }[];
  suppliers: { id: string; name: string }[];
}) {
  const blank = () => ({ description: "", date: today, amountCents: 0, installments: 1, category: categories.find((c) => c.value === "FORNECEDORES")?.value ?? categories[0]?.value ?? "", supplierId: "", old: false, startInstallment: 2, firstBillMonth: "" });
  const [open, setOpen] = useState(false);
  const [d, setD] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy } = useAction();
  const ready = !!card.closingDay && !!card.dueDay;
  const old = d.old && d.installments > 1;
  const plan =
    ready && d.amountCents > 0
      ? cardPlan({
          amountCents: d.amountCents,
          installments: d.installments,
          startInstallment: old ? d.startInstallment : 1,
          firstMonth: (old && d.firstBillMonth) || billMonthOf(d.date, card.closingDay!),
          closingDay: card.closingDay!,
          dueDay: card.dueDay!,
        })
      : [];
  return (
    <>
      <Button size="sm" onClick={() => (setD(blank()), setErrors({}), setOpen(true))} disabled={!ready} title={ready ? undefined : "Informe os dias de fechamento e vencimento do cartão"}>
        <Plus className="h-4 w-4" /> Novo lançamento no cartão
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Novo lançamento · ${card.name}`}
        description="Compra feita no cartão da agência. Vira uma despesa já paga e as parcelas entram nas faturas certas."
        size="md"
        footer={
          <Button
            loading={busy}
            onClick={async () => {
              const r = await run(
                () =>
                  createPayableAction({
                    description: d.description,
                    category: d.category,
                    supplierId: d.supplierId || null,
                    amountCents: d.amountCents,
                    firstDueDate: d.date,
                    card: { accountId: card.id, installments: d.installments, startInstallment: old ? d.startInstallment : 1, firstBillMonth: old ? d.firstBillMonth || null : null },
                  }),
                { success: "Lançamento registrado no cartão.", onSuccess: () => setOpen(false) },
              );
              if (!r.ok) setErrors(issuesToMap(r.issues));
            }}
          >
            Lançar no cartão
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Descrição" required error={errors.description}>
            <Input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder="Ex.: Passagem GOL — reserva ABC123" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Data da compra" required error={errors.firstDueDate}>
              <Input type="date" value={d.date} onChange={(e) => setD({ ...d, date: e.target.value })} />
            </Field>
            <Field label="Valor total (R$)" required error={errors.amountCents}>
              <MoneyInput value={d.amountCents} onChange={(v) => setD({ ...d, amountCents: v })} />
            </Field>
            <Field label="Parcelas">
              <Select value={String(d.installments)} onChange={(e) => setD({ ...d, installments: Number(e.target.value) })}>
                {Array.from({ length: 24 }, (_, n) => n + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "1x (à vista)" : `${n}x`}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Categoria" required error={errors.category}>
              <Select value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })}>
                {categories.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Fornecedor" hint="opcional" className="sm:col-span-2">
              <Select value={d.supplierId} onChange={(e) => setD({ ...d, supplierId: e.target.value })}>
                <option value="">—</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {d.installments > 1 && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={d.old} onChange={(e) => setD({ ...d, old: e.target.checked, firstBillMonth: e.target.checked ? billMonthOf(today, card.closingDay!) : "" })} />
              Compra antiga (algumas parcelas já foram pagas antes)
            </label>
          )}
          {old && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Em que parcela a compra está">
                <Select value={String(d.startInstallment)} onChange={(e) => setD({ ...d, startInstallment: Number(e.target.value) })}>
                  {Array.from({ length: d.installments - 1 }, (_, n) => n + 2).map((n) => (
                    <option key={n} value={n}>
                      {n}ª de {d.installments}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Fatura em que essa parcela cai">
                <Input type="month" value={d.firstBillMonth} onChange={(e) => setD({ ...d, firstBillMonth: e.target.value })} />
              </Field>
            </div>
          )}
          {plan.length > 0 && (
            <p className="rounded-lg bg-brand-25 px-3 py-2 text-xs text-brand-800">
              {plan.length === 1 ? `Entra na fatura de ${plan[0].label}` : `Entra em ${plan.length} faturas, de ${plan[0].label} a ${plan[plan.length - 1].label}`} · parcelas de{" "}
              {formatBRL(plan[plan.length - 1].cents)}.
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}

/** Cartão: ajuste na fatura (anuidade, IOF, estorno da operadora...). */
export function BillAdjustButton({ cardId, months, defaultMonth }: { cardId: string; months: string[]; defaultMonth: string }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(defaultMonth);
  const [value, setValue] = useState(0);
  const [remove, setRemove] = useState(false);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy } = useAction();
  const options = [...new Set([...months, defaultMonth, addBillMonths(defaultMonth, 1)])].sort();
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => (setMonth(defaultMonth), setValue(0), setRemove(false), setReason(""), setErrors({}), setOpen(true))}>
        <Scale className="h-4 w-4" /> Ajuste na fatura
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Ajuste manual na fatura"
        description="Soma ou tira um valor da fatura (ex.: anuidade, IOF, estorno feito pela operadora). Fatura já paga não recebe ajuste."
        size="sm"
        footer={
          <Button
            loading={busy}
            onClick={async () => {
              const r = await run(() => adjustCardBillAction(cardId, { billMonth: month, amountCents: remove ? -value : value, reason }), { onSuccess: () => setOpen(false) });
              if (!r.ok) setErrors(issuesToMap(r.issues));
            }}
          >
            Salvar ajuste
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Fatura" error={errors.billMonth}>
            <Select value={month} onChange={(e) => setMonth(e.target.value)}>
              {options.map((m) => (
                <option key={m} value={m}>
                  {billMonthLabel(m)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Valor" required error={errors.amountCents}>
            <MoneyInput value={value} onChange={setValue} />
            <label className="mt-1 flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} /> Tirar da fatura (crédito/estorno)
            </label>
          </Field>
          <ReasonField value={reason} onChange={setReason} error={errors.reason} placeholder="Ex.: anuidade de dezembro" />
        </div>
      </Modal>
    </>
  );
}

type EntryRef = { settlementId: string; billId: string; billLabel: string; description: string; installment: string | null; cents: number; totalCents: number | null };

/** Cartão: mudar o valor de uma parcela numa fatura (com motivo). */
export function ParcelAdjustButton({ cardId, entry }: { cardId: string; entry: EntryRef }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(entry.cents);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy } = useAction();
  return (
    <>
      <Button variant="ghost" size="icon" onClick={() => (setValue(entry.cents), setReason(""), setErrors({}), setOpen(true))} aria-label="Ajustar valor da parcela" title="Ajustar valor da parcela">
        <Scale className="h-4 w-4" />
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Ajustar parcela"
        description={`${entry.description}${entry.installment ? ` · parcela ${entry.installment}` : ""} · fatura de ${entry.billLabel}. Muda só esta parcela nesta fatura.`}
        size="sm"
        footer={
          <Button
            loading={busy}
            onClick={async () => {
              const r = await run(() => adjustCardParcelAction(cardId, { settlementId: entry.settlementId, billPayableId: entry.billId, newCents: value, reason }), {
                onSuccess: () => setOpen(false),
              });
              if (!r.ok) setErrors(issuesToMap(r.issues));
            }}
          >
            Salvar
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Novo valor da parcela" required error={errors.newCents} hint={`hoje: ${formatBRL(entry.cents)}`}>
            <MoneyInput value={value} onChange={setValue} />
          </Field>
          <ReasonField value={reason} onChange={setReason} error={errors.reason} placeholder="Ex.: IOF cobrado pela operadora" />
        </div>
      </Modal>
    </>
  );
}

/** Cartão: editar (descrição e valor total) ou excluir uma compra lançada à mão. */
export function EditPurchaseButtons({ entry, purchaseDate }: { entry: EntryRef; purchaseDate: string }) {
  const [open, setOpen] = useState(false);
  const [del, setDel] = useState(false);
  const [d, setD] = useState({ description: entry.description, amountCents: entry.totalCents ?? 0, reason: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy } = useAction();
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => (setD({ description: entry.description, amountCents: entry.totalCents ?? 0, reason: "" }), setErrors({}), setOpen(true))}
        aria-label="Editar compra"
        title="Editar compra"
      >
        <Pencil className="h-4 w-4" />
      </Button>
      <Button variant="ghost" size="icon" onClick={() => setDel(true)} aria-label="Excluir compra" title="Excluir compra">
        <Trash2 className="h-4 w-4" />
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Editar compra no cartão"
        description={`Compra de ${formatDate(purchaseDate)}. As parcelas são refeitas nas mesmas faturas (nenhuma delas pode estar paga).`}
        size="sm"
        footer={
          <Button
            loading={busy}
            onClick={async () => {
              const r = await run(() => editCardPurchaseAction(entry.settlementId, d), { onSuccess: () => setOpen(false) });
              if (!r.ok) setErrors(issuesToMap(r.issues));
            }}
          >
            Salvar
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Descrição" required error={errors.description}>
            <Input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} />
          </Field>
          <Field label="Valor total da compra" required error={errors.amountCents}>
            <MoneyInput value={d.amountCents} onChange={(v) => setD({ ...d, amountCents: v })} />
          </Field>
          <ReasonField value={d.reason} onChange={(reason) => setD({ ...d, reason })} error={errors.reason} placeholder="Ex.: valor digitado errado" />
        </div>
      </Modal>
      <ConfirmDialog
        open={del}
        onClose={() => setDel(false)}
        title="Excluir compra do cartão"
        description={`“${entry.description}” sai de todas as faturas e a despesa fica cancelada. Fica no histórico com o motivo.`}
        confirmLabel="Excluir compra"
        reason={{ label: "Motivo", required: true }}
        onConfirm={async (reason) => {
          await run(() => deleteCardPurchaseAction(entry.settlementId, { reason }), { onSuccess: () => setDel(false) });
        }}
      />
    </>
  );
}
