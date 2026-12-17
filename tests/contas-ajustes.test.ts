/**
 * Contas e saldos (call 17/12): página do cartão (faturas, lançamentos, limite), novo lançamento no cartão,
 * editar/excluir compra lançada à mão, ajuste de parcela e de fatura, e "Ajustar saldo" do banco/caixa.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { cashflow, createManualPayable, listAccounts, reverseSettlement, saveAccount, settleEntry } from "@/server/services/finance";
import { adjustBalance, adjustCardBill, adjustCardParcel, deleteCardPurchase, editCardPurchase, getAccountDetail, reverseAdjustment } from "@/server/services/account-detail";
import { createSale } from "@/server/services/sales";
import { exampleSale, makeCompany } from "./helpers";

type Env = Awaited<ReturnType<typeof makeCompany>>;

async function card(env: Env, limit: number | null = null) {
  return saveAccount(env.fin, null, { name: "Cartão Izabel final 7918", type: "CARTAO_CREDITO", closingDay: 5, dueDay: 12, creditLimitCents: limit });
}
async function cardDetail(env: Env, id: string) {
  const d = await getAccountDetail(env.fin, id, { allBills: true });
  if (d.kind !== "card") throw new Error("esperava cartão");
  return d;
}
async function buy(env: Env, cardId: string, amountCents: number, installments: number, description = "Hotel Curitiba") {
  const [payableId] = await createManualPayable(env.fin, { description, category: "FORNECEDORES", amountCents, firstDueDate: "2026-11-03", card: { accountId: cardId, installments } });
  const s = await prisma.settlement.findFirstOrThrow({ where: { payableId, reversedAt: null } });
  return { payableId, settlementId: s.id };
}

describe("cartão: faturas, lançamentos e limite", () => {
  let env: Env;
  let cardId: string;
  let purchase: { payableId: string; settlementId: string };
  beforeAll(async () => {
    env = await makeCompany("Cartão página");
    cardId = await card(env, 5_000_000);
    purchase = await buy(env, cardId, 100000, 10);
  });

  it("novo lançamento em 10x: 10 faturas, cada uma com a parcela X/10, limite usado e disponível", async () => {
    const d = await cardDetail(env, cardId);
    expect(d.bills).toHaveLength(10);
    expect(d.bills[0]).toMatchObject({ month: "2026-11", label: "nov/2026", amountCents: 10000 });
    expect(d.bills[0].entries[0]).toMatchObject({ description: "Hotel Curitiba", installment: "1/10", cents: 10000, purchaseDate: "2026-11-03", manual: true, type: "compra" });
    expect(d.bills[9].entries[0].installment).toBe("10/10");
    expect(d.usedCents).toBe(100000);
    expect(d.debtCents).toBe(100000);
    expect(d.availableCents).toBe(5_000_000 - 100000);
  });

  it("ajustar uma parcela (com motivo) muda a fatura, fica no histórico e pode ser desfeito", async () => {
    let d = await cardDetail(env, cardId);
    const bill = d.bills[1];
    await expect(adjustCardParcel(env.fin, cardId, { settlementId: purchase.settlementId, billPayableId: bill.id, newCents: 10500, reason: "" })).rejects.toThrow();
    const adjId = await adjustCardParcel(env.fin, cardId, { settlementId: purchase.settlementId, billPayableId: bill.id, newCents: 10500, reason: "IOF cobrado pela operadora" });
    d = await cardDetail(env, cardId);
    expect(d.bills[1].amountCents).toBe(10500);
    expect(d.bills[1].entries[0]).toMatchObject({ cents: 10500, originalCents: 10000 });
    expect(d.history[0]).toMatchObject({ kind: "PARCELA", amountCents: 500, reason: "IOF cobrado pela operadora", userName: "Financeiro", reversedAt: null });
    await reverseAdjustment(env.fin, adjId, { reason: "lançado errado" });
    d = await cardDetail(env, cardId);
    expect(d.bills[1].amountCents).toBe(10000);
    expect(d.history[0]).toMatchObject({ reversalReason: "lançado errado", reversedByName: "Financeiro" });
  });

  it("ajuste na fatura (anuidade) entra como lançamento; fatura paga não aceita ajuste", async () => {
    await adjustCardBill(env.fin, cardId, { billMonth: "2026-12", amountCents: 3990, reason: "Anuidade" });
    let d = await cardDetail(env, cardId);
    const dec = d.bills.find((b) => b.month === "2026-12")!;
    expect(dec.amountCents).toBe(13990);
    expect(dec.entries.find((e) => e.type === "ajuste")).toMatchObject({ cents: 3990, reason: "Anuidade" });
    // paga a fatura de novembro: não dá mais para ajustar nem editar a compra
    const nov = d.bills.find((b) => b.month === "2026-11")!;
    await settleEntry(env.fin, "payable", nov.id, { date: "2026-12-12", amountCents: nov.amountCents, interestCents: 0, discountCents: 0, accountId: env.account.id });
    d = await cardDetail(env, cardId);
    expect(d.bills.find((b) => b.month === "2026-11")!.status).toBe("PAGA");
    await expect(adjustCardBill(env.fin, cardId, { billMonth: "2026-11", amountCents: 100, reason: "Teste" })).rejects.toThrow(/já está paga/);
    await expect(editCardPurchase(env.fin, purchase.settlementId, { description: "Hotel", amountCents: 120000, reason: "valor errado" })).rejects.toThrow(/já foi paga/);
  });

  it("editar compra lançada à mão refaz as parcelas sem duplicar; excluir tira das faturas", async () => {
    const own = await makeCompany("Cartão editar");
    const c = await card(own);
    const p = await buy(own, c, 100000, 10);
    const sid = await editCardPurchase(own.fin, p.settlementId, { description: "Hotel Curitiba (2 quartos)", amountCents: 120000, reason: "valor errado na nota" });
    let d = await cardDetail(own, c);
    expect(d.bills).toHaveLength(10);
    expect(d.bills.every((b) => b.amountCents === 12000 && b.entries.length === 1)).toBe(true);
    expect(d.bills[0].entries[0].description).toBe("Hotel Curitiba (2 quartos)");
    expect(await prisma.settlement.count({ where: { accountId: c, reversedAt: null } })).toBe(1);
    await deleteCardPurchase(own.fin, sid, { reason: "compra cancelada no hotel" });
    d = await cardDetail(own, c);
    expect(d.debtCents).toBe(0);
    expect((await prisma.payable.findUniqueOrThrow({ where: { id: p.payableId } })).status).toBe("CANCELADO");
    expect(d.history.map((h) => [h.kind, h.amountCents, h.reason])).toEqual([
      ["COMPRA_EXCLUIDA", -120000, "compra cancelada no hotel"],
      ["COMPRA_EDITADA", 20000, "valor errado na nota"],
    ]);
    await expect(reverseAdjustment(own.fin, d.history[0].id, { reason: "teste" })).rejects.toThrow(/só no histórico/);
    const log = await prisma.auditLog.findFirst({ where: { companyId: own.company.id, action: "cartao.compra_excluida" } });
    expect(JSON.parse(log!.dataJson!).motivo).toBe("compra cancelada no hotel");
  });

  it("estornar a compra leva junto o ajuste da parcela (fica como desfeito)", async () => {
    const own = await makeCompany("Cartão estorno");
    const c = await card(own);
    const p = await buy(own, c, 30000, 3);
    const d = await cardDetail(own, c);
    await adjustCardParcel(own.fin, c, { settlementId: p.settlementId, billPayableId: d.bills[0].id, newCents: 10100, reason: "IOF" });
    await reverseSettlement(own.fin, p.settlementId, "compra lançada errada");
    const after = await cardDetail(own, c);
    expect(after.debtCents).toBe(0);
    expect(after.history[0].reversedAt).not.toBeNull();
  });

  it("compra da venda: não edita aqui (vai pela venda), mas aceita ajuste de parcela com motivo", async () => {
    const own = await makeCompany("Cartão venda");
    const c = await card(own);
    await createSale(
      own.seller,
      exampleSale(own.client.id, own.supplier.id, {
        saleDate: "2026-11-03",
        commission: { mode: "VALOR", amountCents: 0 },
        items: [{ productType: "HOTEL", description: "Hotel", supplierId: own.supplier.id, commercialModel: "INTERMEDIACAO", priceCents: 120000, costCents: 90000, supplierCommissionCents: 0, supplierPayment: "CARTAO_AGENCIA", supplierCardAccountId: c, supplierCardInstallments: 3 }],
        payments: [{ key: "p1", dueDate: "2026-11-10", amountCents: 120000, method: "PIX" }],
      }),
    );
    const d = await cardDetail(own, c);
    const e = d.bills[0].entries[0];
    expect(e.manual).toBe(false);
    expect(e.sale?.code).toMatch(/^V-/);
    await expect(editCardPurchase(own.fin, e.settlementId!, { description: "Hotel", amountCents: 1000, reason: "teste" })).rejects.toThrow(/veio de uma venda/);
    await expect(deleteCardPurchase(own.fin, e.settlementId!, { reason: "teste" })).rejects.toThrow(/veio de uma venda/);
    await adjustCardParcel(own.fin, c, { settlementId: e.settlementId!, billPayableId: d.bills[0].id, newCents: 30050, reason: "arredondamento da operadora" });
    expect((await cardDetail(own, c)).bills[0].amountCents).toBe(30050);
  });
});

describe("banco/caixa: ajustar saldo", () => {
  let env: Env;
  beforeAll(async () => {
    env = await makeCompany("Ajuste saldo");
  });

  it("pelo saldo do banco: calcula a diferença, entra no saldo, no extrato e no fluxo; desfazer volta", async () => {
    // saldo inicial R$ 1.000,00; o banco mostra R$ 1.234,56 em 10/12
    const r = await adjustBalance(env.fin, env.account.id, { date: "2026-12-10", mode: "SALDO", targetBalanceCents: 123456, reason: "Tarifas e rendimentos não lançados" });
    expect(r).toMatchObject({ previousCents: 100000, deltaCents: 23456, newCents: 123456 });
    expect((await listAccounts(env.fin)).find((a) => a.id === env.account.id)!.balanceCents).toBe(123456);
    const d = await getAccountDetail(env.fin, env.account.id, { from: "2026-12-01", to: "2026-12-31" });
    if (d.kind !== "bank") throw new Error("esperava banco");
    expect(d.lines[0]).toMatchObject({ type: "ajuste", cents: 23456, balanceCents: 123456, description: "Ajuste manual: Tarifas e rendimentos não lançados" });
    expect(d.history[0]).toMatchObject({ kind: "SALDO", targetBalanceCents: 123456, userName: "Financeiro" });
    const cf = await cashflow(env.fin, { from: "2026-12-01", to: "2026-12-31", granularity: "mes" });
    expect(cf.totals.realizedIn).toBe(23456);
    await reverseAdjustment(env.fin, r.id, { reason: "conferi de novo, estava certo" });
    expect((await listAccounts(env.fin)).find((a) => a.id === env.account.id)!.balanceCents).toBe(100000);
  });

  it("pela diferença (negativa) e validações: sem motivo, futuro, saldo igual, cartão", async () => {
    const r = await adjustBalance(env.fin, env.account2.id, { date: "2026-12-01", mode: "DIFERENCA", amountCents: -5000, reason: "Tarifa bancária" });
    expect(r.newCents).toBe(-5000);
    await expect(adjustBalance(env.fin, env.account2.id, { date: "2026-12-01", mode: "DIFERENCA", amountCents: 100, reason: "" })).rejects.toThrow();
    await expect(adjustBalance(env.fin, env.account2.id, { date: "2099-01-01", mode: "DIFERENCA", amountCents: 100, reason: "Teste" })).rejects.toThrow(/futuro/);
    await expect(adjustBalance(env.fin, env.account2.id, { date: "2026-12-01", mode: "SALDO", targetBalanceCents: -5000, reason: "Teste" })).rejects.toThrow(/não há diferença/);
    const c = await card(env);
    await expect(adjustBalance(env.fin, c, { date: "2026-12-01", mode: "DIFERENCA", amountCents: 100, reason: "Teste" })).rejects.toThrow(/fatura/);
  });

  it("multiempresa e permissão: outra agência não vê nem ajusta; vendedor não ajusta", async () => {
    const other = await makeCompany("Outra agência ajuste");
    await expect(adjustBalance(other.fin, env.account.id, { date: "2026-12-01", mode: "DIFERENCA", amountCents: 100, reason: "Teste" })).rejects.toThrow(/não encontrada/);
    await expect(getAccountDetail(other.fin, env.account.id)).rejects.toThrow(/não encontrada/);
    const adj = await prisma.accountAdjustment.findFirstOrThrow({ where: { companyId: env.company.id } });
    await expect(reverseAdjustment(other.fin, adj.id, { reason: "Teste" })).rejects.toThrow(/não encontrado/);
    await expect(adjustBalance(env.seller, env.account.id, { date: "2026-12-01", mode: "DIFERENCA", amountCents: 100, reason: "Teste" })).rejects.toThrow();
  });
});
