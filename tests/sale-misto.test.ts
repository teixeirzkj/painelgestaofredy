/** Venda MISTA ("os dois"): parte paga à agência, parte paga direto ao fornecedor, no mesmo produto. */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { cancelSale, createSale, updateSale } from "@/server/services/sales";
import { agencyPayableToSupplier, calculateSale, supplierDirectSurplus } from "@/lib/finance";
import { sum } from "@/lib/money";
import { exampleSale, makeCompany } from "./helpers";

type Env = Awaited<ReturnType<typeof makeCompany>>;

// Números do print: produto R$ 8.218,76 · comissão R$ 1.203,24 ⇒ net do fornecedor R$ 7.015,52.
const PRICE = 821876;
const COMMISSION = 120324;
const NET = PRICE - COMMISSION; // 701552

/** Venda mista de 1 produto. clientDirect = quanto o cliente paga direto ao fornecedor; o resto é cobrado pela agência. */
function mistoSale(env: Env, item: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) {
  const clientDirect = (item.clientDirectCents as number) ?? 500000;
  const agencyPart = PRICE - clientDirect;
  return exampleSale(env.client.id, env.supplier.id, {
    saleDate: "2026-11-03",
    commission: { mode: "VALOR", amountCents: 0 },
    items: [
      {
        productType: "PACOTE",
        description: "Pacote Azul Viagens",
        supplierId: env.supplier.id,
        commercialModel: "INTERMEDIACAO",
        priceCents: PRICE,
        costCents: NET,
        supplierCommissionCents: 0,
        supplierPayment: "FATURADO",
        clientDirectCents: clientDirect,
        ...item,
      },
    ],
    payments: agencyPart > 0 ? [{ key: "p1", dueDate: "2026-11-10", amountCents: agencyPart, method: "PIX" }] : [],
    ...overrides,
  });
}

const recOf = (saleId: string, origin: string) =>
  prisma.receivable.findMany({ where: { saleId, origin, status: { not: "CANCELADO" } }, orderBy: { createdAt: "asc" } });
const payOf = (saleId: string, origin: string) =>
  prisma.payable.findMany({ where: { saleId, origin, status: { not: "CANCELADO" } }, orderBy: { createdAt: "asc" } });
const itemsOf = (saleId: string) => prisma.saleItem.findMany({ where: { saleId }, orderBy: { sortOrder: "asc" } });
const saleOf = (id: string) => prisma.sale.findUniqueOrThrow({ where: { id } });

describe("regras do misto (funções puras)", () => {
  it("quem recebe o dinheiro não muda receita, lucro nem faturamento", () => {
    const base = { commercialModel: "INTERMEDIACAO" as const, priceCents: PRICE, costCents: NET, supplierCommissionCents: 0 };
    const puro = calculateSale([base], 0, 0, { mode: "VALOR", amountCents: 0 });
    const misto = calculateSale([{ ...base, clientDirectCents: 500000 }], 0, 0, { mode: "VALOR", amountCents: 0 });
    const tudoDireto = calculateSale([{ ...base, clientDirectCents: PRICE }], 0, 0, { mode: "VALOR", amountCents: 0 });
    // receita, lucro, faturamento e custo são iguais nos três
    for (const t of [misto, tudoDireto]) {
      expect(t.grossCents).toBe(puro.grossCents);
      expect(t.agencyRevenueCents).toBe(puro.agencyRevenueCents); // = COMMISSION
      expect(t.grossProfitCents).toBe(puro.grossProfitCents);
      expect(t.costCents).toBe(puro.costCents);
    }
    expect(puro.agencyRevenueCents).toBe(COMMISSION);
    // só o valor a receber pela agência cai com o que o cliente paga direto
    expect(puro.clientPayableCents).toBe(PRICE);
    expect(misto.clientPayableCents).toBe(PRICE - 500000);
    expect(tudoDireto.clientPayableCents).toBe(0);
  });

  it("saldo com o fornecedor: os dois sinais", () => {
    const base = { commercialModel: "INTERMEDIACAO" as const, priceCents: PRICE, costCents: NET, supplierCommissionCents: 0 };
    // cliente paga R$ 5.000 direto: a agência ainda repassa NET − 5.000
    expect(agencyPayableToSupplier({ ...base, clientDirectCents: 500000 })).toBe(NET - 500000);
    expect(supplierDirectSurplus({ ...base, clientDirectCents: 500000 })).toBe(0);
    // cliente paga R$ 7.500 direto (mais que o net): o fornecedor devolve a diferença
    expect(agencyPayableToSupplier({ ...base, clientDirectCents: 750000 })).toBe(0);
    expect(supplierDirectSurplus({ ...base, clientDirectCents: 750000 })).toBe(750000 - NET);
    // modelo Comissão nunca é misto
    expect(agencyPayableToSupplier({ commercialModel: "COMISSAO", priceCents: PRICE, costCents: 0, supplierCommissionCents: COMMISSION, clientDirectCents: 500000 })).toBe(0);
  });

  it("misto com clientDirect 0 é idêntico à intermediação pura (regressão)", () => {
    const base = { commercialModel: "INTERMEDIACAO" as const, priceCents: PRICE, costCents: NET, supplierCommissionCents: 0 };
    expect(calculateSale([{ ...base, clientDirectCents: 0 }], 0, 0, { mode: "VALOR", amountCents: 0 })).toEqual(
      calculateSale([base], 0, 0, { mode: "VALOR", amountCents: 0 }),
    );
  });
});

describe("venda mista confirmada", () => {
  let env: Env;
  beforeAll(async () => {
    env = await makeCompany("Misto Azul");
  });

  it("parte à agência (a receber) e saldo ao fornecedor (a pagar); receita preservada", async () => {
    const r = await createSale(env.seller, mistoSale(env));
    const recs = await recOf(r.id, "VENDA");
    expect(sum(recs.map((x) => x.amountCents))).toBe(PRICE - 500000); // 321.876
    const pays = await payOf(r.id, "CUSTO_VENDA");
    expect(pays).toHaveLength(1);
    expect(pays[0].amountCents).toBe(NET - 500000); // 201.552
    expect(await recOf(r.id, "COMISSAO_FORNECEDOR")).toHaveLength(0);
    const sale = await saleOf(r.id);
    expect(sale).toMatchObject({ grossCents: PRICE, costCents: NET, agencyRevenueCents: COMMISSION, grossProfitCents: COMMISSION, clientPayableCents: PRICE - 500000 });
    // isolamento: tudo gerado fica na empresa da venda
    for (const e of [...recs, ...pays]) expect(e.companyId).toBe(env.company.id);
  });

  it("cliente paga ao fornecedor mais que o custo: vira saldo a receber do fornecedor e não há conta a pagar", async () => {
    const r = await createSale(env.seller, mistoSale(env, { clientDirectCents: 750000 }));
    expect(await payOf(r.id, "CUSTO_VENDA")).toHaveLength(0);
    const saldo = await recOf(r.id, "COMISSAO_FORNECEDOR");
    expect(saldo).toHaveLength(1);
    expect(saldo[0].amountCents).toBe(750000 - NET); // 48.448
    expect(saldo[0].sourceKey?.endsWith(":saldo_fornecedor")).toBe(true);
    const sale = await saleOf(r.id);
    expect(sale).toMatchObject({ agencyRevenueCents: COMMISSION, grossProfitCents: COMMISSION, clientPayableCents: PRICE - 750000 });
  });

  it("editar o split ajusta conta a pagar e saldo; voltar para 'a agência' restaura tudo", async () => {
    const r = await createSale(env.admin, mistoSale(env));
    const [item] = await itemsOf(r.id);
    expect((await payOf(r.id, "CUSTO_VENDA"))[0].amountCents).toBe(NET - 500000);

    // cliente passa a pagar 7.500 direto: conta a pagar some, nasce saldo a receber
    await updateSale(env.admin, r.id, mistoSale(env, { id: item.id, clientDirectCents: 750000 }));
    expect(await payOf(r.id, "CUSTO_VENDA")).toHaveLength(0);
    expect((await recOf(r.id, "COMISSAO_FORNECEDOR"))[0].amountCents).toBe(750000 - NET);

    // volta para "a agência recebe tudo": conta a pagar volta cheia, saldo some
    await updateSale(env.admin, r.id, mistoSale(env, { id: item.id, clientDirectCents: 0 }));
    const pays = await payOf(r.id, "CUSTO_VENDA");
    expect(pays).toHaveLength(1);
    expect(pays[0].amountCents).toBe(NET);
    expect(await recOf(r.id, "COMISSAO_FORNECEDOR")).toHaveLength(0);
    expect((await itemsOf(r.id))[0].clientDirectCents).toBe(0);
    expect((await saleOf(r.id)).clientPayableCents).toBe(PRICE);
  });

  it("cancelar venda mista sem baixas cancela os lançamentos", async () => {
    const r = await createSale(env.admin, mistoSale(env, { clientDirectCents: 750000 }));
    await cancelSale(env.admin, r.id, "cliente desistiu");
    expect(await prisma.receivable.findMany({ where: { saleId: r.id, status: { not: "CANCELADO" } } })).toHaveLength(0);
    expect(await prisma.payable.findMany({ where: { saleId: r.id, status: { not: "CANCELADO" } } })).toHaveLength(0);
    expect((await saleOf(r.id)).status).toBe("CANCELADA");
  });

  it("o cliente não pode pagar direto mais que o valor cobrado", async () => {
    await expect(createSale(env.seller, mistoSale(env, { clientDirectCents: PRICE + 1 }, { payments: [] }))).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ field: "items.0.clientDirectCents" })]),
    });
  });

  it("regressão: misto com clientDirect 0 gera os mesmos lançamentos que a intermediação normal", async () => {
    const plain = await createSale(env.seller, mistoSale(env, { clientDirectCents: 0 }));
    const normal = await createSale(
      env.seller,
      exampleSale(env.client.id, env.supplier.id, {
        saleDate: "2026-11-03",
        commission: { mode: "VALOR", amountCents: 0 },
        items: [{ productType: "PACOTE", description: "Pacote Azul Viagens", supplierId: env.supplier.id, commercialModel: "INTERMEDIACAO", priceCents: PRICE, costCents: NET, supplierCommissionCents: 0, supplierPayment: "FATURADO" }],
        payments: [{ key: "p1", dueDate: "2026-11-10", amountCents: PRICE, method: "PIX" }],
      }),
    );
    const shape = async (id: string) => ({
      rec: (await recOf(id, "VENDA")).map((x) => x.amountCents),
      pay: (await payOf(id, "CUSTO_VENDA")).map((x) => x.amountCents),
      comm: (await recOf(id, "COMISSAO_FORNECEDOR")).map((x) => x.amountCents),
    });
    expect(await shape(plain.id)).toEqual(await shape(normal.id));
  });
});
