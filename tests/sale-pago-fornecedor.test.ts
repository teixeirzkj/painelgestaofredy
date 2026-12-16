/**
 * "Valor pago ao fornecedor" + diferença automática (bonificação / a receber) + botão "Pagar fornecedor".
 * Regras: campo vazio = comportamento de hoje; pago < previsto vira bonificação (lucro); pago > previsto vira
 * a receber do fornecedor (lucro não muda). O campo do produto é a única fonte da verdade.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { cancelSale, createSale, paySupplier } from "@/server/services/sales";
import { settleEntry } from "@/server/services/finance";
import { computeDre } from "@/server/services/dre";
import { calculateSale } from "@/lib/finance";
import { exampleSale, makeCompany } from "./helpers";

type Env = Awaited<ReturnType<typeof makeCompany>>;

const VALOR0 = { mode: "VALOR" as const, amountCents: 0 };
const payOf = (saleId: string, origin: string) => prisma.payable.findMany({ where: { saleId, origin, status: { not: "CANCELADO" } }, orderBy: { createdAt: "asc" } });
const recOf = (saleId: string, origin: string) => prisma.receivable.findMany({ where: { saleId, origin, status: { not: "CANCELADO" } }, orderBy: { createdAt: "asc" } });
const saleOf = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id } });
const itemOf = (saleId: string) => prisma.saleItem.findFirstOrThrow({ where: { saleId } });

/** Venda de 1 produto INTERMEDIACAO, cobrado todo pela agência (1 parcela = preço). */
function plainSale(env: Env, item: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  const price = (item.priceCents as number) ?? 100000;
  return exampleSale(env.client.id, env.supplier.id, {
    saleDate: "2026-11-05",
    commission: VALOR0,
    items: [{ productType: "PACOTE", description: "Produto", supplierId: env.supplier.id, commercialModel: "INTERMEDIACAO", supplierCommissionCents: 0, supplierPayment: "FATURADO", supplierDueDate: "2026-12-10", costCents: 60000, priceCents: price, ...item }],
    payments: [{ key: "p1", dueDate: "2026-11-15", amountCents: price, method: "PIX" }],
    ...overrides,
  });
}

describe("regras puras: previsto, bonificação e a receber", () => {
  const base = { commercialModel: "INTERMEDIACAO" as const, supplierCommissionCents: 0 };

  it("campo vazio é idêntico a hoje (regressão)", () => {
    const item = { ...base, priceCents: 233000, costCents: 11275 };
    expect(calculateSale([{ ...item, supplierPaidCents: null }], 0, 0, VALOR0)).toEqual(calculateSale([item], 0, 0, VALOR0));
  });

  it("exemplo do print: previsto 112,75, pago 100,00 ⇒ bonificação 12,75 e lucro 2.230,00 (era 2.217,25)", () => {
    const item = { ...base, priceCents: 233000, costCents: 11275 };
    const antes = calculateSale([item], 0, 0, VALOR0);
    const depois = calculateSale([{ ...item, supplierPaidCents: 10000 }], 0, 0, VALOR0);
    expect(antes.grossProfitCents).toBe(221725);
    expect(depois.grossProfitCents).toBe(223000);
    expect(depois.supplierBonusCents).toBe(1275);
    expect(depois.supplierReceivableCents).toBe(0);
    expect(depois.agencyRevenueCents).toBe(antes.agencyRevenueCents + 1275);
  });

  it("exemplo da ligação Monde: previsto 2.888,96, pago 4.000,00 ⇒ a receber 1.111,04 e lucro igual", () => {
    const item = { ...base, priceCents: 500000, costCents: 288896 };
    const antes = calculateSale([item], 0, 0, VALOR0);
    const depois = calculateSale([{ ...item, supplierPaidCents: 400000 }], 0, 0, VALOR0);
    expect(depois.supplierReceivableCents).toBe(111104);
    expect(depois.supplierBonusCents).toBe(0);
    expect(depois.grossProfitCents).toBe(antes.grossProfitCents); // lucro não muda
    expect(depois.agencyRevenueCents).toBe(antes.agencyRevenueCents);
  });

  it("a bonificação entra na base da comissão do vendedor exatamente como o over", () => {
    const over = calculateSale([{ ...base, priceCents: 100000, costCents: 50000, overCents: 1000 }], 0, 0, { mode: "PERCENTUAL", bps: 1000 });
    const bonus = calculateSale([{ ...base, priceCents: 100000, costCents: 50000, overCents: 0, supplierPaidCents: 49000 }], 0, 0, { mode: "PERCENTUAL", bps: 1000 });
    expect(bonus.sellerCommissionCents).toBe(over.sellerCommissionCents);
    expect(bonus.grossProfitCents).toBe(over.grossProfitCents);
    expect(bonus.agencyRevenueCents).toBe(over.agencyRevenueCents);
  });

  it("'os dois' (saldo) e pagar a mais nunca se somam: são mutuamente exclusivos", () => {
    // cliente paga direto mais que o custo ⇒ previsto 0 ⇒ o campo 'valor pago' é ignorado
    const misto = calculateSale([{ ...base, priceCents: 100000, costCents: 50000, clientDirectCents: 60000, supplierPaidCents: 40000 }], 0, 0, VALOR0);
    expect(misto.supplierReceivableCents).toBe(10000); // só o saldo do misto
    expect(misto.supplierBonusCents).toBe(0);
    // previsto > 0 e pago a mais ⇒ só o overpay
    const over = calculateSale([{ ...base, priceCents: 100000, costCents: 50000, clientDirectCents: 0, supplierPaidCents: 60000 }], 0, 0, VALOR0);
    expect(over.supplierReceivableCents).toBe(10000);
  });
});

describe("venda confirmada: conta a pagar, bonificação e a receber", () => {
  let env: Env;
  beforeAll(async () => {
    env = await makeCompany("Pago Fornecedor");
  });

  it("campo vazio: conta a pagar = previsto, sem bonificação nem a receber (regressão)", async () => {
    const r = await createSale(env.seller, plainSale(env, { priceCents: 100000, costCents: 60000 }));
    const pays = await payOf(r.id, "CUSTO_VENDA");
    expect(pays).toHaveLength(1);
    expect(pays[0].amountCents).toBe(60000);
    expect(await recOf(r.id, "COMISSAO_FORNECEDOR")).toHaveLength(0);
    expect((await saleOf(r.id)).grossProfitCents).toBe(40000);
  });

  it("pago menor: conta a pagar = pago, diferença vira bonificação no lucro", async () => {
    const r = await createSale(env.seller, plainSale(env, { priceCents: 233000, costCents: 11275, supplierPaidCents: 10000 }));
    const pays = await payOf(r.id, "CUSTO_VENDA");
    expect(pays[0].amountCents).toBe(10000);
    expect(await recOf(r.id, "COMISSAO_FORNECEDOR")).toHaveLength(0);
    expect((await saleOf(r.id)).grossProfitCents).toBe(223000);
    expect((await itemOf(r.id)).supplierPaidCents).toBe(10000);
  });

  it("pago maior: conta a pagar = pago, excedente vira a receber do fornecedor; lucro não muda", async () => {
    const r = await createSale(env.seller, plainSale(env, { priceCents: 500000, costCents: 288896, supplierPaidCents: 400000, supplierRefundDueDate: "2027-03-01" }));
    const pays = await payOf(r.id, "CUSTO_VENDA");
    expect(pays[0].amountCents).toBe(400000);
    const recs = await recOf(r.id, "COMISSAO_FORNECEDOR");
    expect(recs).toHaveLength(1);
    expect(recs[0].amountCents).toBe(111104);
    expect(recs[0].dueDate).toBe("2027-03-01");
    expect((await saleOf(r.id)).grossProfitCents).toBe(211104);
  });

  it("DRE traz a bonificação em linha própria e no resultado", async () => {
    const r = await createSale(env.seller, plainSale(env, { priceCents: 233000, costCents: 11275, supplierPaidCents: 10000 }, { saleDate: "2026-11-20" }));
    const dre = await computeDre(env.company.id, { from: "2026-11-01", to: "2026-11-30" });
    const bonif = dre.lines.find((l) => l.key === "bonificacao");
    expect(bonif).toBeTruthy();
    expect(bonif!.amountCents).toBeGreaterThanOrEqual(1275);
    void r;
  });
});

describe("botão 'Pagar fornecedor'", () => {
  let env: Env;
  beforeAll(async () => {
    env = await makeCompany("Pagar Fornecedor");
  });

  async function newPayable(priceCents = 100000, costCents = 60000) {
    const r = await createSale(env.seller, plainSale(env, { priceCents, costCents }));
    const pay = (await payOf(r.id, "CUSTO_VENDA"))[0];
    return { saleId: r.id, pay };
  }
  const DT = "2026-11-20";

  it("quitar: baixa o saldo inteiro", async () => {
    const { saleId, pay } = await newPayable();
    await paySupplier(env.fin, saleId, { payableId: pay.id, amountCents: 60000, date: DT, accountId: env.account.id, method: "PIX", outcome: "QUITAR" });
    const after = await prisma.payable.findUniqueOrThrow({ where: { id: pay.id } });
    expect(after.settledCents).toBe(60000);
    expect(after.status).toBe("PAGO");
  });

  it("sinal: baixa parcial, resto em aberto, produto não muda", async () => {
    const { saleId, pay } = await newPayable();
    await paySupplier(env.fin, saleId, { payableId: pay.id, amountCents: 20000, date: DT, accountId: env.account.id, method: "PIX", outcome: "SINAL" });
    const after = await prisma.payable.findUniqueOrThrow({ where: { id: pay.id } });
    expect(after.settledCents).toBe(20000);
    expect(after.amountCents).toBe(60000);
    expect(after.status).toBe("PARCIAL");
    expect((await prisma.saleItem.findFirstOrThrow({ where: { saleId } })).supplierPaidCents).toBeNull();
  });

  it("valor final: paga menos e encerra; diferença vira bonificação", async () => {
    const { saleId, pay } = await newPayable();
    const before = (await saleOf(saleId)).grossProfitCents;
    await paySupplier(env.fin, saleId, { payableId: pay.id, amountCents: 50000, date: DT, accountId: env.account.id, method: "PIX", outcome: "FINAL" });
    const after = await prisma.payable.findFirstOrThrow({ where: { saleId, origin: "CUSTO_VENDA" } });
    expect(after.amountCents).toBe(50000);
    expect(after.status).toBe("PAGO");
    expect((await prisma.saleItem.findFirstOrThrow({ where: { saleId } })).supplierPaidCents).toBe(50000);
    expect((await saleOf(saleId)).grossProfitCents).toBe(before + 10000); // +bonificação
  });

  it("pagou a mais: paga mais que o saldo; excedente vira a receber do fornecedor", async () => {
    const { saleId, pay } = await newPayable();
    const before = (await saleOf(saleId)).grossProfitCents;
    await paySupplier(env.fin, saleId, { payableId: pay.id, amountCents: 80000, date: DT, accountId: env.account.id, method: "PIX", outcome: "A_MAIS", refundDueDate: "2027-04-01" });
    const after = await prisma.payable.findFirstOrThrow({ where: { saleId, origin: "CUSTO_VENDA" } });
    expect(after.amountCents).toBe(80000);
    expect(after.status).toBe("PAGO");
    const recs = await recOf(saleId, "COMISSAO_FORNECEDOR");
    expect(recs).toHaveLength(1);
    expect(recs[0].amountCents).toBe(20000);
    expect(recs[0].dueDate).toBe("2027-04-01");
    expect((await saleOf(saleId)).grossProfitCents).toBe(before); // lucro não muda
  });

  it("recusa sem permissão de financeiro", async () => {
    const { saleId, pay } = await newPayable();
    await expect(paySupplier(env.seller, saleId, { payableId: pay.id, amountCents: 60000, date: DT, accountId: env.account.id, method: "PIX", outcome: "QUITAR" })).rejects.toThrow();
  });

  it("recusa em venda cancelada", async () => {
    const { saleId, pay } = await newPayable();
    await cancelSale(env.admin, saleId, "teste");
    await expect(paySupplier(env.fin, saleId, { payableId: pay.id, amountCents: 60000, date: DT, accountId: env.account.id, method: "PIX", outcome: "QUITAR" })).rejects.toThrow();
  });

  it("isolamento: a baixa sai da conta da própria agência", async () => {
    const { saleId, pay } = await newPayable();
    await paySupplier(env.fin, saleId, { payableId: pay.id, amountCents: 60000, date: DT, accountId: env.account.id, method: "PIX", outcome: "QUITAR" });
    const st = await prisma.settlement.findFirstOrThrow({ where: { payableId: pay.id, reversedAt: null } });
    expect(st.companyId).toBe(env.company.id);
    expect(st.accountId).toBe(env.account.id);
  });
});

describe("cliente paga o fornecedor: até 20 formas", () => {
  let env: Env;
  beforeAll(async () => {
    env = await makeCompany("Formas Pagamento");
  });

  function manyForms(n: number) {
    return exampleSale(env.client.id, env.supplier.id, {
      saleDate: "2026-11-06",
      commission: VALOR0,
      items: [
        {
          productType: "PACOTE",
          description: "Pacote com várias formas",
          supplierId: env.supplier.id,
          commercialModel: "COMISSAO",
          supplierCommissionCents: 50000,
          priceCents: 1000000,
          costCents: 0,
          supplierPayment: "CLIENTE_DIRETO",
          clientPayments: Array.from({ length: n }, (_, k) => ({ method: "PIX", amountCents: 100000, installments: 1, note: `forma ${k + 1}` })),
        },
      ],
      payments: [],
    });
  }

  it("salva e reabre uma venda com 10 formas de pagamento", async () => {
    const r = await createSale(env.seller, manyForms(10));
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: r.id } });
    expect(JSON.parse(item.clientPaymentsJson)).toHaveLength(10);
  });

  it("recusa acima de 20 formas", async () => {
    await expect(createSale(env.seller, manyForms(21))).rejects.toThrow(/20 formas/);
  });
});
