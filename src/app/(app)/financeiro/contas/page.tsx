import { requirePageContext } from "@/server/auth";
import { can, today } from "@/server/context";
import { listAccounts, listTransfers } from "@/server/services/finance";
import { listCards } from "@/server/services/cards";
import Link from "next/link";
import { CreditCard } from "lucide-react";
import { Card, CardHeader, Table, Td, Th, Badge, LinkButton } from "@/components/ui";
import { formatBRL } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { ACCOUNT_TYPES } from "@/lib/constants";
import { AccountButton, AccountToggle, ReverseTransferButton, TransferButton } from "./account-forms";

export const metadata = { title: "Contas financeiras" };

export default async function AccountsPage() {
  const ctx = await requirePageContext("finance.view");
  const [allAccounts, transfers, cards] = await Promise.all([listAccounts(ctx, { includeInactive: true }), listTransfers(ctx), listCards(ctx)]);
  const canManage = can(ctx, "finance.manage");
  // cartões da agência têm seção própria: não são saldo em caixa
  const accounts = allAccounts.filter((a) => a.type !== "CARTAO_CREDITO");
  const active = accounts.filter((a) => a.active);
  // faturas em aberto e as já pagas que ainda não venceram (para ver por que uma compra não pode cair nelas)
  const t = today(ctx);
  const shownBills = (c: (typeof cards)[number]) => c.bills.filter((b) => b.openCents > 0 || b.dueDate >= t);
  return (
    <div className="space-y-6">
    <div className="grid gap-6 xl:grid-cols-5">
      <Card className="xl:col-span-3">
        <CardHeader title="Contas financeiras" description="Bancos, caixa físico e contas de recebíveis. O saldo considera baixas efetivas, transferências e ajustes manuais. Clique na conta para ver o extrato e ajustar o saldo." action={canManage && <AccountButton />} />
        <Table>
          <thead>
            <tr>
              <Th>Conta</Th>
              <Th>Tipo</Th>
              <Th align="right">Saldo inicial</Th>
              <Th align="right">Saldo atual</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id} className={a.active ? "" : "opacity-50"}>
                <Td>
                  <Link href={`/financeiro/contas/${a.id}`} className="font-medium text-brand-700 hover:underline">
                    {a.name}
                  </Link>
                  {a.bankName && <p className="text-xs text-muted">{a.bankName}</p>}
                </Td>
                <Td>
                  <Badge>{ACCOUNT_TYPES.label(a.type)}</Badge> {!a.active && <Badge tone="gray">Inativa</Badge>}
                </Td>
                <Td align="right">{formatBRL(a.initialBalanceCents)}</Td>
                <Td align="right" className={a.balanceCents < 0 ? "font-semibold text-danger" : "font-semibold"}>
                  {formatBRL(a.balanceCents)}
                </Td>
                <Td align="right">
                  {canManage && (
                    <span className="flex justify-end gap-1">
                      <AccountButton account={{ id: a.id, name: a.name, type: a.type, bankName: a.bankName, initialBalanceCents: a.initialBalanceCents }} />
                      <AccountToggle id={a.id} active={a.active} />
                    </span>
                  )}
                </Td>
              </tr>
            ))}
            <tr className="bg-slate-50">
              <Td className="font-semibold">Total</Td>
              <Td />
              <Td />
              <Td align="right" className="font-semibold">
                {formatBRL(accounts.reduce((s, a) => s + a.balanceCents, 0))}
              </Td>
              <Td />
            </tr>
          </tbody>
        </Table>
      </Card>
      <Card className="xl:col-span-2">
        <CardHeader title="Transferências internas" description="Movem saldo entre contas sem gerar receita ou despesa." action={canManage && active.length > 1 && <TransferButton accounts={active.map((a) => ({ id: a.id, name: a.name }))} todayStr={today(ctx)} />} />
        {transfers.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted">Nenhuma transferência registrada.</p>
        ) : (
          <ul className="divide-y divide-line">
            {transfers.map((t) => (
              <li key={t.id} className={`flex items-center justify-between gap-3 px-5 py-3 text-sm ${t.reversedAt ? "opacity-50" : ""}`}>
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {t.fromAccount.name} → {t.toAccount.name}
                  </p>
                  <p className="text-xs text-muted">
                    {formatDate(t.date)}
                    {t.description && ` · ${t.description}`}
                    {t.reversedAt && " · estornada"}
                  </p>
                </div>
                <span className={`tabular font-medium ${t.reversedAt ? "line-through" : ""}`}>{formatBRL(t.amountCents)}</span>
                {canManage && !t.reversedAt && <ReverseTransferButton id={t.id} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
      <Card>
        <CardHeader
          title="Cartões de crédito da agência"
          description={'Clique no cartão para ver as faturas mês a mês, lançar uma compra no cartão e fazer ajustes. Também dá para lançar em Contas a pagar > Nova despesa, escolhendo o cartão em "Como foi pago". Na venda, o produto com "A agência paga com o cartão de crédito da agência" já lança a compra sozinho. O valor entra na fatura do mês certo, que vira uma conta a pagar no vencimento do cartão.'}
          action={canManage && <AccountButton defaultType="CARTAO_CREDITO" label="Novo cartão" />}
        />
        {cards.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted">Nenhum cartão cadastrado. Cadastre o cartão com os dias de fechamento e vencimento da fatura.</p>
        ) : (
          <div className="divide-y divide-line">
            {cards.map((c) => (
              <div key={c.id} className={`px-5 py-4 ${c.active ? "" : "opacity-50"}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                    <CreditCard className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/financeiro/contas/${c.id}`} className="font-medium text-brand-700 hover:underline">
                      {c.name}
                    </Link>
                    <p className="text-xs text-muted">
                      Fecha dia {c.closingDay ?? "?"} · vence dia {c.dueDay ?? "?"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-muted">Em aberto nas faturas</p>
                    <p className="tabular font-semibold">{formatBRL(c.openCents)}</p>
                  </div>
                  <LinkButton href={`/financeiro/contas/${c.id}`} variant="outline" size="sm">
                    Faturas e lançamentos
                  </LinkButton>
                  {canManage && (
                    <span className="flex gap-1">
                      <AccountButton account={{ id: c.id, name: c.name, type: "CARTAO_CREDITO", bankName: null, initialBalanceCents: 0, closingDay: c.closingDay, dueDay: c.dueDay, creditLimitCents: c.creditLimitCents }} />
                      <AccountToggle id={c.id} active={c.active} />
                    </span>
                  )}
                </div>
                {shownBills(c).length > 0 && (
                  <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {shownBills(c)
                      .map((b) => (
                        <li key={b.id}>
                          <Link href={`/financeiro/contas/${c.id}`} className="block rounded-lg border border-line px-3 py-2 text-sm hover:bg-slate-50">
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-medium">{b.description.split(" · ").pop()}</span>
                              {b.openCents > 0 ? <span className="tabular font-semibold">{formatBRL(b.openCents)}</span> : <Badge tone="green">Paga</Badge>}
                            </span>
                            <span className="block text-xs text-muted">
                              vence {formatDate(b.dueDate)} · {b.purchases.length} compra(s)
                            </span>
                          </Link>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
