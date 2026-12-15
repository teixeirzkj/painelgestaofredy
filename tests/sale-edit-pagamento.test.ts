/**
 * Edição de venda mexendo em "quem recebe o dinheiro do cliente" / forma de pagamento.
 * Bug relatado: ao trocar para "O fornecedor" (modelo comissão, a receber = 0), o salvamento travava
 * com "A soma das parcelas difere do valor a receber". Agora as parcelas em aberto são reconciliadas;
 * as parcelas já com baixa são preservadas e, se o novo valor for menor que o pago, a mensagem é clara.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createSale, updateSale } from "@/server/services/sales";
import { settleEntry } from "@/server/services/finance";
import { exampleSale, makeCompany } from "./helpers";

type Env = Awaited<ReturnType<typeof makeCompany>>;

const agencia = (over: Record<string, unknown> = {}) => ({
  productType: "AEREO",
  description: "Marcação",
  commercialModel: "INTERMEDIACAO",
  priceCents: 54000,
  costCents: 43400,
  supplierCommissionCents: 0,
  supplierPayment: "FATURADO",
  ...over,
});
const fornecedor = (over: Record<string, unknown> = {}) => ({
  productType: "AEREO",
  description: "Marcação",
  commercialModel: "COMISSAO",
  priceCents: 54000,
  costCents: 0,
  supplierCommissionCents: 10600,
  supplierPayment: "CLIENTE_DIRETO",
  ...over,
});
const recVenda = (saleId: string) =>
  prisma.receivable.findMany({ where: { saleId, origin: "VENDA", status: { not: "CANCELADO" } }, orderBy: { createdAt: "asc" } });
const itemsOf = (saleId: string) => prisma.saleItem.findMany({ where: { saleId } });

describe("editar venda trocando quem recebe o dinheiro", () => {
  let env: Env;
  beforeEach(async () => {
    env = await makeCompany("Edit Pgto");
  });

  function novaAgencia() {
    return createSale(
      env.admin,
      exampleSale(env.client.id, env.supplier.id, {
        commission: { mode: "VALOR", amountCents: 0 },
        items: [agencia({ supplierId: env.supplier.id })],
        payments: [{ key: "p1", dueDate: "2026-12-10", amountCents: 54000, method: "PIX" }],
      }),
    );
  }

  it("A agência → O fornecedor: salva e zera as parcelas a receber (sem travar)", async () => {
    const r = await novaAgencia();
    const [item] = await itemsOf(r.id);
    // o formulário podia reenviar as parcelas antigas (540); o servidor reconcilia
    await updateSale(
      env.admin,
      r.id,
      exampleSale(env.client.id, env.supplier.id, {
        commission: { mode: "VALOR", amountCents: 0 },
        items: [fornecedor({ id: item.id, supplierId: env.supplier.id })],
        payments: [{ key: "p1", dueDate: "2026-12-10", amountCents: 54000, method: "PIX" }],
      }),
    );
    expect(await recVenda(r.id)).toHaveLength(0);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: r.id } });
    expect(sale.clientPayableCents).toBe(0);
    expect(sale.agencyRevenueCents).toBe(10600);
  });

  it("O fornecedor → A agência: recria as parcelas a receber", async () => {
    const r = await createSale(
      env.admin,
      exampleSale(env.client.id, env.supplier.id, {
        commission: { mode: "VALOR", amountCents: 0 },
        items: [fornecedor({ supplierId: env.supplier.id })],
        payments: [],
      }),
    );
    const [item] = await itemsOf(r.id);
    await updateSale(
      env.admin,
      r.id,
      exampleSale(env.client.id, env.supplier.id, {
        commission: { mode: "VALOR", amountCents: 0 },
        items: [agencia({ id: item.id, supplierId: env.supplier.id })],
        payments: [{ key: "n1", dueDate: "2026-12-10", amountCents: 54000, method: "PIX" }],
      }),
    );
    const recs = await recVenda(r.id);
    expect(recs).toHaveLength(1);
    expect(recs[0].amountCents).toBe(54000);
  });

  it("venda de fornecedor: trocar só a forma de pagamento (sem parcelas) continua salvando", async () => {
    const r = await createSale(
      env.admin,
      exampleSale(env.client.id, env.supplier.id, {
        commission: { mode: "VALOR", amountCents: 0 },
        items: [fornecedor({ supplierId: env.supplier.id })],
        payments: [],
      }),
    );
    const [item] = await itemsOf(r.id);
    // reenvia uma parcela "fantasma" de 540 como o form fazia; não deve travar
    await updateSale(
      env.admin,
      r.id,
      exampleSale(env.client.id, env.supplier.id, {
        commission: { mode: "VALOR", amountCents: 0 },
        items: [fornecedor({ id: item.id, supplierId: env.supplier.id, supplierCommissionCents: 12000 })],
        payments: [{ key: "x", dueDate: "2026-12-10", amountCents: 54000, method: "PIX" }],
      }),
    );
    expect(await recVenda(r.id)).toHaveLength(0);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: r.id } })).agencyRevenueCents).toBe(12000);
  });

  it("parcela já paga: não apaga em silêncio e pede estorno em R$", async () => {
    const r = await novaAgencia();
    const [rec] = await recVenda(r.id);
    await settleEntry(env.fin, "receivable", rec.id, { date: "2026-12-11", amountCents: 54000, accountId: env.account.id });
    const [item] = await itemsOf(r.id);
    const res = await updateSale(
      env.admin,
      r.id,
      exampleSale(env.client.id, env.supplier.id, {
        commission: { mode: "VALOR", amountCents: 0 },
        items: [fornecedor({ id: item.id, supplierId: env.supplier.id })],
        payments: [{ key: "p1", dueDate: "2026-12-10", amountCents: 54000, method: "PIX" }],
      }),
    ).then(() => "ok").catch((e) => e.message as string);
    expect(res).toMatch(/já pagou/);
    expect(res).toMatch(/R\$\s?540,00/);
    expect(res).toMatch(/[Ee]storne/);
  });

  it("reduz o valor com desconto: reconcilia as parcelas em aberto ao novo total", async () => {
    const r = await novaAgencia();
    const [item] = await itemsOf(r.id);
    // desconto de 140 → a receber 400; o form reenvia as parcelas antigas (540)
    await updateSale(
      env.admin,
      r.id,
      exampleSale(env.client.id, env.supplier.id, {
        commission: { mode: "VALOR", amountCents: 0 },
        discountCents: 14000,
        items: [agencia({ id: item.id, supplierId: env.supplier.id })],
        payments: [{ key: "p1", dueDate: "2026-12-10", amountCents: 54000, method: "PIX" }],
      }),
    );
    const recs = await recVenda(r.id);
    expect(recs.reduce((a, b) => a + b.amountCents, 0)).toBe(40000);
  });
});
