/**
 * Over pago pelo cliente à agência (call de 17/12, venda real V-2026-0918 — Luci Borges).
 * Intermediação, "Os dois": vendido R$ 13.700,34, custo R$ 12.291,64; o cliente pagou R$ 314,00 por Pix à agência
 * (é o OVER, cobrado por fora) e R$ 13.386,34 no cartão direto ao fornecedor (10x). O fornecedor devolve a
 * comissão R$ 1.094,70. Receita real = R$ 1.408,70 (1.094,70 de comissão + 314,00 de over pago pelo cliente).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { prisma } from "@/server/db";
import { createSale, getSale, updateSale } from "@/server/services/sales";
import { calculateSale, supplierRemittance, validateSaleFinancials, type SaleItemInput } from "@/lib/finance";
import { computeDre } from "@/server/services/dre";
import { sum } from "@/lib/money";
import { exampleSale, makeCompany } from "./helpers";

type Env = Awaited<ReturnType<typeof makeCompany>>;

const PRICE = 1370034;
const COST = 1229164;
const DIRECT = 1338634; // cartão direto ao fornecedor
const OVER = 31400; // Pix à agência
const COMMISSION = 109470; // o fornecedor devolve

const item0918 = (overSource: "CLIENTE" | "FORNECEDOR" = "CLIENTE"): SaleItemInput => ({
  commercialModel: "INTERMEDIACAO",
  priceCents: PRICE,
  costCents: COST,
  supplierCommissionCents: 0,
  overCents: OVER,
  overSource,
  clientDirectCents: DIRECT,
});

function sale0918(env: Env, overSource: "CLIENTE" | "FORNECEDOR" = "CLIENTE", commission: unknown = { mode: "VALOR", amountCents: 0 }) {
  return exampleSale(env.client.id, env.supplier.id, {
    saleDate: "2026-08-15",
    tripStart: "2026-12-20",
    tripEnd: "2026-12-27",
    commission,
    items: [
      {
        productType: "PACOTE",
        description: "Intermediação Luci Borges",
        supplierId: env.supplier.id,
        commercialModel: "INTERMEDIACAO",
        priceCents: PRICE,
        costCents: COST,
        supplierCommissionCents: 0,
        overCents: OVER,
        overSource,
        supplierPayment: "FATURADO",
        clientDirectCents: DIRECT,
        clientPayments: [{ method: "CARTAO_CREDITO", amountCents: 0, installments: 10, note: "MASTER 7903" }],
      },
    ],
    payments: [{ key: "pix", dueDate: "2026-08-15", amountCents: OVER, method: "PIX" }],
  });
}

const active = { status: { not: "CANCELADO" } };

describe("over pago pelo cliente — regras puras", () => {
  it("V-2026-0918: receita 1.408,70, a receber do fornecedor só o saldo, a receber do cliente 314, over listado 314", () => {
    const t = calculateSale([item0918()], 0, 0, { mode: "VALOR", amountCents: 0 });
    expect(t.agencyRevenueCents).toBe(140870);
    expect(t.grossProfitCents).toBe(140870);
    expect(t.supplierReceivableCents).toBe(COMMISSION);
    expect(supplierRemittance(item0918())).toBe(0); // nada de "Over <fornecedor>"
    expect(t.clientPayableCents).toBe(OVER);
    expect(t.grossCents).toBe(PRICE);
    expect(t.overClientCents).toBe(OVER);
    expect(t.overSupplierCents).toBe(0);
  });

  it("comportamento antigo (repasse do fornecedor) não mudou", () => {
    const t = calculateSale([item0918("FORNECEDOR")], 0, 0, { mode: "VALOR", amountCents: 0 });
    expect(t.agencyRevenueCents).toBe(172270); // 1.408,70 + over do fornecedor
    expect(supplierRemittance(item0918("FORNECEDOR"))).toBe(OVER);
    expect(t.overSupplierCents).toBe(OVER);
    expect(t.overClientCents).toBe(0);
    // sem overSource (vendas antigas, API, Frédy): igual ao repasse do fornecedor
    const legacy = calculateSale([{ ...item0918(), overSource: undefined }], 0, 0, { mode: "VALOR", amountCents: 0 });
    expect(legacy.agencyRevenueCents).toBe(172270);
  });

  it("três modelos: Revenda e Intermediação não somam o over do cliente; Comissão cobra o over do cliente à parte", () => {
    const base = { priceCents: 100000, costCents: 80000, supplierCommissionCents: 0, overCents: 5000, overSource: "CLIENTE" as const, ravCents: 1000 };
    const rev = calculateSale([{ ...base, commercialModel: "REVENDA" }], 0, 0, { mode: "VALOR", amountCents: 0 });
    expect(rev.agencyRevenueCents).toBe(101000); // valor + RAV (o over já está no valor)
    expect(rev.grossProfitCents).toBe(21000);
    expect(rev.clientPayableCents).toBe(101000);
    const inter = calculateSale([{ ...base, commercialModel: "INTERMEDIACAO" }], 0, 0, { mode: "VALOR", amountCents: 0 });
    expect(inter.agencyRevenueCents).toBe(21000);
    // Comissão: o cliente paga o produto ao fornecedor e o over à agência
    const comm: SaleItemInput = { commercialModel: "COMISSAO", priceCents: 100000, costCents: 0, supplierCommissionCents: 10000, overCents: 5000, overSource: "CLIENTE", ravCents: 1000 };
    const c = calculateSale([comm], 0, 0, { mode: "VALOR", amountCents: 0 });
    expect(c.agencyRevenueCents).toBe(16000); // comissão + RAV + over do cliente
    expect(c.clientPayableCents).toBe(5000); // só o over é cobrado pela agência
    expect(c.grossCents).toBe(106000); // o cliente pagou produto + RAV ao fornecedor e o over à agência
    expect(supplierRemittance(comm)).toBe(11000); // comissão + RAV, sem o over
    const commSup = calculateSale([{ ...comm, overSource: "FORNECEDOR" }], 0, 0, { mode: "VALOR", amountCents: 0 });
    expect(commSup.agencyRevenueCents).toBe(16000);
    expect(commSup.clientPayableCents).toBe(0);
  });

  it("comissão percentual do vendedor incide sobre a receita sem o over duplicado", () => {
    const t = calculateSale([item0918()], 0, 0, { mode: "PERCENTUAL", bps: 1000 });
    expect(t.sellerCommissionCents).toBe(14087); // 10% de 1.408,70 (antes: 10% de 1.722,70)
    const old = calculateSale([item0918("FORNECEDOR")], 0, 0, { mode: "PERCENTUAL", bps: 1000 });
    expect(old.sellerCommissionCents).toBe(17227);
  });

  it("over do cliente maior que o valor vendido é recusado", () => {
    const i: SaleItemInput = { commercialModel: "INTERMEDIACAO", priceCents: 1000, costCents: 500, supplierCommissionCents: 0, overCents: 2000, overSource: "CLIENTE" };
    const t = calculateSale([i], 0, 0, { mode: "VALOR", amountCents: 0 });
    expect(validateSaleFinancials([i], 0, 0, t, t.clientPayableCents).map((x) => x.field)).toContain("items.0.overCents");
  });
});

describe("over pago pelo cliente — venda gravada", () => {
  let env: Env;
  beforeAll(async () => {
    env = await makeCompany("Over Cliente");
  });

  it("V-2026-0918 confirmada: lançamentos corretos e nada a pagar ao fornecedor", async () => {
    const { id } = await createSale(env.admin, sale0918(env));
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id } });
    expect(sale.agencyRevenueCents).toBe(140870);
    expect(sale.grossProfitCents).toBe(140870);
    const fromSupplier = await prisma.receivable.findMany({ where: { saleId: id, origin: "COMISSAO_FORNECEDOR", ...active } });
    expect(fromSupplier.map((r) => r.amountCents)).toEqual([COMMISSION]);
    expect(fromSupplier[0].description).toContain("Saldo a receber");
    expect(fromSupplier.some((r) => r.description.includes("Over"))).toBe(false);
    const fromClient = await prisma.receivable.findMany({ where: { saleId: id, origin: "VENDA", ...active } });
    expect(sum(fromClient.map((r) => r.amountCents))).toBe(OVER);
    const toSupplier = await prisma.payable.findMany({ where: { saleId: id, origin: "CUSTO_VENDA", ...active } });
    expect(toSupplier).toHaveLength(0);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: id } });
    expect(item.overCents).toBe(OVER);
    expect(item.overSource).toBe("CLIENTE");
    const s = await getSale(env.admin, id);
    expect(s.flow.overClientCents).toBe(OVER);
    expect(s.flow.overSupplierCents).toBe(0);
    expect(s.flow.agencyPaysSupplierCents).toBe(0);
    expect(s.flow.supplierBalanceCents).toBe(COMMISSION);
    expect(s.flow.paidToAgencyCents).toBe(OVER);
    expect(s.flow.paidDirectToSupplierCents).toBe(DIRECT);
  });

  it("corrigir uma venda lançada do jeito antigo: o 'Over' a receber do fornecedor é cancelado", async () => {
    const { id } = await createSale(env.admin, sale0918(env, "FORNECEDOR"));
    const before = await prisma.receivable.findMany({ where: { saleId: id, origin: "COMISSAO_FORNECEDOR", ...active } });
    expect(sum(before.map((r) => r.amountCents))).toBe(COMMISSION + OVER); // o que a cliente viu (duplicado)
    expect((await prisma.sale.findUniqueOrThrow({ where: { id } })).agencyRevenueCents).toBe(172270);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: id } });
    const fixed = sale0918(env, "CLIENTE");
    (fixed.items as Record<string, unknown>[])[0].id = item.id;
    await updateSale(env.admin, id, fixed);
    const after = await prisma.receivable.findMany({ where: { saleId: id, origin: "COMISSAO_FORNECEDOR", ...active } });
    expect(after.map((r) => r.amountCents)).toEqual([COMMISSION]);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id } })).agencyRevenueCents).toBe(140870);
  });

  it("DRE: o over do cliente aparece à parte, sem somar duas vezes", async () => {
    const env2 = await makeCompany("Over DRE");
    await createSale(env2.admin, sale0918(env2));
    const dre = await computeDre(env2.company.id, { from: "2026-08-01", to: "2026-08-31" });
    const line = (k: string) => dre.lines.find((l) => l.key === k)?.amountCents;
    expect(line("intermediacao")).toBe(PRICE - COST);
    expect(line("over")).toBe(0);
    expect(line("over_cliente")).toBe(OVER);
    expect(line("receita_bruta")).toBe(140870);
  });

  it("script somente leitura lista a venda lançada do jeito antigo e não altera nada", async () => {
    const env3 = await makeCompany("Over Script");
    const { code } = await createSale(env3.admin, sale0918(env3, "FORNECEDOR"));
    const ok = await createSale(env3.admin, sale0918(env3, "CLIENTE"));
    const before = await prisma.receivable.count();
    const out = execFileSync(process.execPath, ["scripts/relatorio-over-duplicado.mjs", "--csv"], { env: { ...process.env, DATABASE_URL: "file:./test.db" }, encoding: "utf8" });
    const mine = out.split("\n").filter((l) => l.includes("Over Script"));
    expect(mine.some((l) => l.includes(code) && l.includes("over = pago à agência"))).toBe(true);
    expect(mine.some((l) => l.includes(ok.code))).toBe(false); // a lançada certo não aparece
    expect(await prisma.receivable.count()).toBe(before);
  });
});
