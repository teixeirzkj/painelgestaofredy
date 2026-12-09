import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createSale } from "@/server/services/sales";
import {
  cashflow,
  cashflowDetail,
  createManualPayable,
  createManualReceivable,
  createTransfer,
  settleEntry,
  CASHFLOW_MOVE_COLUMNS,
  type CashflowFilters,
  type CashflowGranularity,
} from "@/server/services/finance";
import { addDays, todayIn } from "@/lib/dates";
import { makeCompany, exampleSale } from "./helpers";

/**
 * Clicar num valor do fluxo de caixa abre os lançamentos que o formam: o detalhe precisa somar
 * exatamente o valor da célula, com os mesmos filtros (conta, categoria, período, visão).
 */
describe("fluxo de caixa: detalhe de cada valor", () => {
  let env: Awaited<ReturnType<typeof makeCompany>>;
  let other: Awaited<ReturnType<typeof makeCompany>>;
  let saleId: string;
  const t = todayIn("America/Sao_Paulo");
  const from = addDays(t, -40);
  const to = addDays(t, 40);

  beforeAll(async () => {
    env = await makeCompany("Fluxo Detalhe");
    other = await makeCompany("Outra Agência");
    // venda com 4 parcelas a partir de 20 dias atrás (uma vencida em aberto, outras a vencer)
    const due = [addDays(t, -20), addDays(t, -5), addDays(t, 10), addDays(t, 35)];
    const sale = await createSale(
      env.seller,
      exampleSale(env.client.id, env.supplier.id, {
        saleDate: addDays(t, -30),
        payments: due.map((dueDate, i) => ({ key: `p${i + 1}`, dueDate, amountCents: 200000, method: "PIX" })),
        items: [{ ...exampleSale("", "").items[0], supplierId: env.supplier.id, supplierDueDate: addDays(t, 3) }],
      }),
    );
    saleId = sale.id;
    const recs = await prisma.receivable.findMany({ where: { saleId }, orderBy: { dueDate: "asc" } });
    // 1ª parcela: paga com juros; 2ª: baixa parcial (o resto fica previsto)
    await settleEntry(env.fin, "receivable", recs[0].id, { date: addDays(t, -20), amountCents: 201500, interestCents: 1500, accountId: env.account.id });
    await settleEntry(env.fin, "receivable", recs[1].id, { date: addDays(t, -5), amountCents: 50000, accountId: env.account2.id });
    // despesas: aluguel recorrente (uma paga), uma vencida antes do período e ainda aberta
    const rent = await createManualPayable(env.fin, { description: "Aluguel", category: "ALUGUEL", amountCents: 250000, firstDueDate: addDays(t, -30), recurringMonths: 3 });
    await settleEntry(env.fin, "payable", rent[0], { date: addDays(t, -30), amountCents: 250000, accountId: env.account.id });
    await createManualPayable(env.fin, { description: "Contador atrasado", category: "ADMINISTRATIVAS", amountCents: 52981, firstDueDate: addDays(t, -60) });
    // duas despesas pagas no mesmo dia (a célula soma as duas)
    const [a] = await createManualPayable(env.fin, { description: "Internet", category: "SISTEMAS", amountCents: 12990, firstDueDate: addDays(t, -2) });
    const [b] = await createManualPayable(env.fin, { description: "Energia", category: "ADMINISTRATIVAS", amountCents: 507991, firstDueDate: addDays(t, -2) });
    await settleEntry(env.fin, "payable", a, { date: addDays(t, -2), amountCents: 12990, accountId: env.account.id });
    await settleEntry(env.fin, "payable", b, { date: addDays(t, -2), amountCents: 507991, accountId: env.account.id });
    await createManualReceivable(env.fin, { description: "Over operadora", category: "OVER", amountCents: 30000, firstDueDate: addDays(t, 15) });
    await createTransfer(env.fin, { fromAccountId: env.account.id, toAccountId: env.account2.id, amountCents: 30000, date: addDays(t, -10) });
    // movimento da outra agência no mesmo período (não pode aparecer)
    const [x] = await createManualPayable(other.fin, { description: "Despesa da outra agência", category: "ALUGUEL", amountCents: 99900, firstDueDate: addDays(t, -2) });
    await settleEntry(other.fin, "payable", x, { date: addDays(t, -2), amountCents: 99900, accountId: other.account.id });
  });

  const sumItems = (items: { amountCents: number }[]) => items.reduce((s, i) => s + i.amountCents, 0);

  async function checkAll(filters: Omit<CashflowFilters, "granularity">, g: CashflowGranularity) {
    const cf = await cashflow(env.fin, { ...filters, granularity: g });
    let checked = 0;
    for (const row of cf.rows) {
      for (const column of CASHFLOW_MOVE_COLUMNS) {
        if (!row[column]) continue;
        const d = await cashflowDetail(env.fin, { ...filters, granularity: g, bucket: row.key, column });
        expect(d.totalCents, `${g} ${row.key} ${column}`).toBe(row[column]);
        expect(sumItems(d.items), `${g} ${row.key} ${column} (itens)`).toBe(row[column]);
        expect(d.truncated).toBe(false);
        checked++;
      }
    }
    // linha de totais e saldos finais
    for (const column of CASHFLOW_MOVE_COLUMNS) {
      const d = await cashflowDetail(env.fin, { ...filters, granularity: g, bucket: null, column });
      expect(d.totalCents).toBe(cf.totals[column]);
      expect(sumItems(d.items)).toBe(cf.totals[column]);
    }
    const last = cf.rows[cf.rows.length - 1];
    for (const column of ["realizedBalance", "projectedBalance"] as const) {
      const total = await cashflowDetail(env.fin, { ...filters, granularity: g, bucket: null, column });
      expect(total.totalCents).toBe(column === "realizedBalance" ? cf.realizedBalance : cf.projectedBalance);
      const b = total.balance!;
      expect(b.openingBalance + b.realizedIn - b.realizedOut + b.plannedIn - b.plannedOut).toBe(total.totalCents);
      // saldo de um período no meio da tabela
      const mid = cf.rows[Math.floor(cf.rows.length / 2)];
      const dm = await cashflowDetail(env.fin, { ...filters, granularity: g, bucket: mid.key, column });
      expect(dm.totalCents).toBe(mid[column]);
      expect(last[column]).toBe(total.totalCents);
    }
    return checked;
  }

  it("cada célula (dia, semana, mês) soma exatamente os lançamentos do detalhe", async () => {
    let checked = 0;
    for (const g of ["dia", "semana", "mes"] as const) checked += await checkAll({ from, to }, g);
    expect(checked).toBeGreaterThan(10);
  });

  it("respeita os filtros de conta e categoria", async () => {
    await checkAll({ from, to, accountId: env.account.id }, "dia");
    await checkAll({ from, to, accountId: env.account2.id }, "semana");
    await checkAll({ from, to, category: "VENDAS" }, "mes");
    await checkAll({ from, to, category: "ALUGUEL" }, "dia");
    // filtrado por conta, a transferência aparece como entrada na conta de destino
    const d = await cashflowDetail(env.fin, { from, to, granularity: "mes", accountId: env.account2.id, bucket: null, column: "realizedIn" });
    expect(d.items.some((i) => i.source === "transferencia" && i.amountCents === 30000)).toBe(true);
    // consolidado: transferência não entra
    const all = await cashflowDetail(env.fin, { from, to, granularity: "mes", bucket: null, column: "realizedOut" });
    expect(all.items.some((i) => i.source === "transferencia")).toBe(false);
  });

  it("detalha descrição, cliente/fornecedor, venda, categoria, conta, datas e status", async () => {
    const day = addDays(t, -2);
    const out = await cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: day, column: "realizedOut" });
    expect(out.totalCents).toBe(12990 + 507991);
    expect(out.items.map((i) => i.description).sort()).toEqual(["Energia", "Internet"]);
    expect(out.items.every((i) => i.account === "Banco" && i.paidDate === day && i.status === "PAGO" && i.entryKind === "payable")).toBe(true);

    const inn = await cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: addDays(t, -20), column: "realizedIn" });
    const s = inn.items[0];
    expect(s).toMatchObject({ source: "baixa", counterparty: "Maria Cliente", category: "Vendas", account: "Banco", amountCents: 201500, interestCents: 1500, installment: "1/4" });
    expect(s.sale?.id).toBe(saleId);
    expect(s.sale?.code).toMatch(/^V-/);

    // previstos: a parcela parcialmente baixada entra só com o saldo em aberto; atrasados reprojetados para hoje
    const planned = await cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: t, column: "plannedIn" });
    const partial = planned.items.find((i) => i.installment === "2/4")!;
    expect(partial).toMatchObject({ amountCents: 150000, originalCents: 200000, status: "VENCIDO", paidDate: null });
    const late = await cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: from, column: "plannedOut" });
    expect(late.items.some((i) => i.description === "Contador atrasado" && i.note?.includes("antes do período"))).toBe(true);
  });

  it("isolamento por agência e permissão", async () => {
    // a outra agência não usa a conta desta nem vê os lançamentos daqui
    await expect(cashflowDetail(other.fin, { from, to, granularity: "mes", accountId: env.account.id, bucket: null, column: "realizedOut" })).rejects.toThrow(/Conta inválida/);
    const mine = await cashflowDetail(env.fin, { from, to, granularity: "mes", bucket: null, column: "realizedOut" });
    expect(mine.items.some((i) => i.description === "Despesa da outra agência")).toBe(false);
    const theirs = await cashflowDetail(other.fin, { from, to, granularity: "mes", bucket: null, column: "realizedOut" });
    expect(theirs.items.map((i) => i.description)).toEqual(["Despesa da outra agência"]);
    // vendedor não tem acesso ao financeiro
    await expect(cashflowDetail(env.seller, { from, to, granularity: "mes", bucket: null, column: "realizedOut" })).rejects.toThrow();
    // período fora da tabela e coluna inválida são recusados
    await expect(cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: addDays(to, 1), column: "realizedOut" })).rejects.toThrow(/Período inválido/);
    await expect(cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: null, column: "qualquer" })).rejects.toThrow();
  });
});
