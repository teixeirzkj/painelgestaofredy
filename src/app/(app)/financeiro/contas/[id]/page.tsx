import Link from "next/link";
import { CreditCard, ExternalLink, Landmark } from "lucide-react";
import { requirePageContext } from "@/server/auth";
import { orNotFound } from "@/server/page-helpers";
import { getAccountDetail } from "@/server/services/account-detail";
import { financeOptions } from "@/server/services/finance";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Stat } from "@/components/ui";
import { formatBRL } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { billMonthOf } from "@/lib/card-bills";
import { ACCOUNT_TYPES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { str, type Params, type SearchParams } from "@/lib/params";
import { AccountButton } from "../account-forms";
import { AdjustBalanceButton, BillAdjustButton, EditPurchaseButtons, NewCardEntryButton, ParcelAdjustButton, UndoAdjustmentButton } from "./account-detail-forms";

export const metadata = { title: "Conta" };

const BILL_STATUS = { ABERTA: { label: "Aberta", tone: "blue" }, FECHADA: { label: "Fechada", tone: "amber" }, PAGA: { label: "Paga", tone: "green" } } as const;
const KIND_LABEL: Record<string, string> = { SALDO: "Saldo", FATURA: "Fatura", PARCELA: "Parcela", COMPRA_EDITADA: "Compra editada", COMPRA_EXCLUIDA: "Compra excluída" };
const isDate = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const signed = (c: number) => `${c > 0 ? "+" : c < 0 ? "−" : ""} ${formatBRL(Math.abs(c))}`;

export default async function AccountPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const ctx = await requirePageContext("finance.view");
  const { id } = await params;
  const sp = await searchParams;
  const d = await orNotFound(getAccountDetail(ctx, id, { from: isDate(str(sp, "de")), to: isDate(str(sp, "ate")), allBills: str(sp, "todas") === "1" }));
  const back = { href: "/financeiro/contas", label: "Contas e saldos" };

  const history = (
    <Card>
      <CardHeader title="Histórico de ajustes manuais" description="Todo ajuste fica registrado com quem fez, quando e o motivo. Desfazer não apaga: o ajuste fica marcado como desfeito." />
      {d.history.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-muted">Nenhum ajuste manual nesta conta.</p>
      ) : (
        <ul className="divide-y divide-line">
          {d.history.map((h) => (
            <li key={h.id} className={cn("flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm", h.reversedAt && "opacity-60")}>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  <Badge tone="amber">Ajuste manual</Badge> <span className="text-xs text-muted">{KIND_LABEL[h.kind] ?? h.kind}</span>
                  {h.label && <span className="text-xs text-muted"> · {h.label}</span>}
                </p>
                <p className="mt-1 break-words">{h.reason}</p>
                <p className="text-xs text-muted">
                  {h.userName ?? "—"} em {formatDate(h.createdAt.slice(0, 10))} · data do ajuste {formatDate(h.date)}
                  {h.targetBalanceCents != null && ` · saldo informado ${formatBRL(h.targetBalanceCents)}`}
                </p>
                {h.reversedAt && (
                  <p className="text-xs text-amber-800">
                    Desfeito por {h.reversedByName ?? "—"} em {formatDate(h.reversedAt.slice(0, 10))}
                    {h.reversalReason && `: ${h.reversalReason}`}
                  </p>
                )}
              </div>
              <span className={cn("tabular font-semibold", h.reversedAt && "line-through")}>{signed(h.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );

  if (d.kind === "bank") {
    const a = d.account;
    return (
      <div className="space-y-6">
        <PageHeader
          title={a.name}
          back={back}
          description={[ACCOUNT_TYPES.label(a.type), a.bankName].filter(Boolean).join(" · ")}
          actions={d.canManage && a.active && <AdjustBalanceButton accountId={a.id} accountName={a.name} today={d.today} balanceCents={d.balanceCents} />}
        />
        <Card className="p-5">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Saldo atual" value={formatBRL(d.balanceCents)} tone={d.balanceCents < 0 ? "danger" : undefined} />
            <Stat label={`Saldo antes de ${formatDate(d.from)}`} value={formatBRL(d.openingCents)} hint="início do período do extrato" />
            <Stat label={`Saldo no fim de ${formatDate(d.to)}`} value={formatBRL(d.closingCents)} />
            <Stat label="Saldo inicial da conta" value={formatBRL(a.initialBalanceCents)} />
          </div>
        </Card>
        <Card>
          <CardHeader
            title="Extrato"
            description="Recebimentos, pagamentos, transferências e ajustes manuais, com o saldo depois de cada um."
            action={
              <form className="flex flex-wrap items-end gap-2" method="get">
                <label className="text-xs text-muted">
                  De <input type="date" name="de" defaultValue={d.from} className="ml-1 h-8 rounded-lg border border-line px-2 text-sm text-ink" />
                </label>
                <label className="text-xs text-muted">
                  Até <input type="date" name="ate" defaultValue={d.to} className="ml-1 h-8 rounded-lg border border-line px-2 text-sm text-ink" />
                </label>
                <button className="h-8 rounded-lg border border-line bg-white px-3 text-xs font-medium hover:bg-slate-50">Ver</button>
              </form>
            }
          />
          {d.lines.length === 0 ? (
            <EmptyState icon={Landmark} title="Nada neste período" description="Mude as datas para ver outros lançamentos." />
          ) : (
            <ul className="divide-y divide-line">
              {d.lines.map((l) => (
                <li key={l.key} className={cn("flex flex-wrap items-start gap-x-3 gap-y-1 px-5 py-3 text-sm", l.type === "ajuste" && "bg-amber-50/40")}>
                  <span className="w-20 shrink-0 tabular text-xs text-muted">{formatDate(l.date)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium">
                      {l.type === "ajuste" && <Badge tone="amber">Ajuste manual</Badge>} {l.type === "transferencia" && <Badge tone="violet">Transferência</Badge>} {l.description}
                    </p>
                    <p className="text-xs text-muted">
                      {l.detail}
                      {l.sale && (
                        <>
                          {l.detail && " · "}
                          <Link href={`/vendas/${l.sale.id}`} className="text-brand-600 hover:underline">
                            {l.sale.code}
                          </Link>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="ml-auto text-right">
                    <p className={cn("tabular font-semibold", l.cents < 0 ? "text-danger" : "text-success")}>{signed(l.cents)}</p>
                    <p className="tabular text-xs text-muted">saldo {formatBRL(l.balanceCents)}</p>
                  </div>
                  {l.adjustmentId && d.canManage && (
                    <div className="w-full text-right sm:w-auto">
                      <UndoAdjustmentButton id={l.adjustmentId} label={`Ajuste de ${signed(l.cents)} em ${formatDate(l.date)}`} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {history}
      </div>
    );
  }

  // ------------------------------ Cartão ------------------------------
  const c = d.account;
  const opts = d.canManage ? await financeOptions(ctx) : null;
  const nextBill = d.bills.find((b) => b.status !== "PAGA" && b.openCents > 0);
  const currentMonth = c.closingDay ? billMonthOf(d.today, c.closingDay) : d.today.slice(0, 7);
  return (
    <div className="space-y-6">
      <PageHeader
        title={c.name}
        back={back}
        description={`Cartão de crédito da agência · fecha dia ${c.closingDay ?? "?"} · vence dia ${c.dueDay ?? "?"}`}
        actions={
          d.canManage &&
          c.active && (
            <>
              <NewCardEntryButton card={c} today={d.today} categories={opts!.expenseCategories.filter((x) => x.value !== "FATURA_CARTAO")} suppliers={opts!.suppliers} />
              <BillAdjustButton cardId={c.id} months={d.bills.filter((b) => b.status !== "PAGA").map((b) => b.month)} defaultMonth={currentMonth} />
              <AccountButton
                account={{ id: c.id, name: c.name, type: "CARTAO_CREDITO", bankName: c.bankName, initialBalanceCents: 0, closingDay: c.closingDay, dueDay: c.dueDay, creditLimitCents: c.creditLimitCents }}
              />
            </>
          )
        }
      />
      <Card className="p-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Limite do cartão" value={c.creditLimitCents != null ? formatBRL(c.creditLimitCents) : "—"} hint={c.creditLimitCents == null ? "informe no lápis (editar cartão)" : undefined} />
          <Stat label="Limite usado" value={formatBRL(d.usedCents)} hint="tudo o que ainda vai ser pago nas faturas" />
          <Stat label="Disponível" value={d.availableCents != null ? formatBRL(d.availableCents) : "—"} tone={d.availableCents != null && d.availableCents < 0 ? "danger" : undefined} />
          <Stat label="Dívida total futura" value={formatBRL(d.debtCents)} hint={nextBill ? `próxima: ${formatBRL(nextBill.openCents)} em ${formatDate(nextBill.dueDate)}` : "nenhuma fatura em aberto"} />
        </div>
      </Card>

      {d.bills.length === 0 ? (
        <Card>
          <EmptyState icon={CreditCard} title="Nenhuma fatura ainda" description="Lance uma compra no cartão ou escolha este cartão numa venda/despesa." />
        </Card>
      ) : (
        d.bills.map((b) => {
          const st = BILL_STATUS[b.status];
          const locked = b.status === "PAGA";
          return (
            <Card key={b.id}>
              <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-display text-base font-semibold">
                    Fatura de {b.label} <Badge tone={st.tone}>{st.label}</Badge>
                    {b.overdue && <Badge tone="red">Vencida</Badge>}
                  </p>
                  <p className="text-xs text-muted">
                    {b.closingDate && `fecha ${formatDate(b.closingDate)} · `}vence {formatDate(b.dueDate)}
                    {b.settledCents > 0 && !locked && ` · já pago ${formatBRL(b.settledCents)}`}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted">Total</p>
                  <p className="tabular font-semibold">{formatBRL(b.amountCents)}</p>
                </div>
                <LinkButton href={`/financeiro/pagar?abrir=${b.id}`} variant="ghost" size="sm" aria-label={`Abrir a fatura de ${b.label} em Contas a pagar`}>
                  <ExternalLink className="h-4 w-4" /> {locked ? "Ver" : "Pagar"}
                </LinkButton>
              </div>
              {b.entries.length === 0 && b.legacyLines.length === 0 ? (
                <p className="px-5 py-4 text-sm text-muted">Sem lançamentos.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {b.entries.map((e) => (
                    <li key={e.key} className={cn("flex flex-wrap items-start gap-x-3 gap-y-1 px-5 py-2.5 text-sm", e.type === "ajuste" && "bg-amber-50/40")}>
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-medium">
                          {e.type === "ajuste" && <Badge tone="amber">Ajuste manual</Badge>} {e.type === "ajuste" ? e.reason : e.description}
                        </p>
                        <p className="text-xs text-muted">
                          {e.type === "compra" ? `compra em ${formatDate(e.purchaseDate)}` : `em ${formatDate(e.purchaseDate)}`}
                          {e.installment && ` · parcela ${e.installment}`}
                          {e.supplier && ` · ${e.supplier}`}
                          {e.sale && (
                            <>
                              {" · "}
                              <Link href={`/vendas/${e.sale.id}`} className="text-brand-600 hover:underline">
                                venda {e.sale.code}
                              </Link>
                            </>
                          )}
                          {e.cents !== e.originalCents && e.type === "compra" && <span className="text-amber-800"> · parcela ajustada à mão (era {formatBRL(e.originalCents)})</span>}
                        </p>
                      </div>
                      <span className="ml-auto tabular font-semibold">{e.type === "ajuste" ? signed(e.cents) : formatBRL(e.cents)}</span>
                      {d.canManage && !locked && (
                        <span className="flex w-full justify-end sm:w-auto">
                          {e.type === "ajuste" && e.adjustmentId && <UndoAdjustmentButton id={e.adjustmentId} label={`Ajuste de ${signed(e.cents)} na fatura de ${b.label}`} />}
                          {e.type === "compra" && e.settlementId && (
                            <>
                              <ParcelAdjustButton
                                cardId={c.id}
                                entry={{ settlementId: e.settlementId, billId: b.id, billLabel: b.label, description: e.description, installment: e.installment, cents: e.cents, totalCents: e.totalCents }}
                              />
                              {e.manual && (
                                <EditPurchaseButtons
                                  purchaseDate={e.purchaseDate}
                                  entry={{ settlementId: e.settlementId, billId: b.id, billLabel: b.label, description: e.description, installment: e.installment, cents: e.cents, totalCents: e.totalCents }}
                                />
                              )}
                            </>
                          )}
                        </span>
                      )}
                    </li>
                  ))}
                  {b.legacyLines.length > 0 && (
                    <li className="px-5 py-2.5 text-xs text-muted">
                      Lançamentos antigos (de antes desta tela), só leitura:
                      <ul className="mt-1 list-disc pl-5">
                        {b.legacyLines.map((l, i) => (
                          <li key={i}>{l}</li>
                        ))}
                      </ul>
                    </li>
                  )}
                </ul>
              )}
            </Card>
          );
        })
      )}
      {d.hiddenBills > 0 && (
        <p className="text-center text-sm">
          <Link href={`/financeiro/contas/${c.id}?todas=1`} className="text-brand-600 hover:underline">
            Mostrar faturas pagas mais antigas ({d.hiddenBills})
          </Link>
        </p>
      )}
      <p className="text-xs text-muted">
        Compras que vieram de uma venda são editadas pela venda (o valor é o custo do fornecedor). Aqui dá para ajustar o valor de uma parcela, sempre com o motivo, quando a
        operadora cobra diferente (IOF, arredondamento).
      </p>
      {history}
    </div>
  );
}
