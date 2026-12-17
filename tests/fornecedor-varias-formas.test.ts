/**
 * Agência paga o fornecedor em mais de uma forma (caso real V-2026-0922, Lilian Schultz):
 * cliente pagou R$ 15.983,50 no Pix à agência; custo R$ 14.456,25; a agência pagou a Azul Viagens com
 * R$ 10.000,00 no "Cartão Izabel final 7918" em 10x + o restante (R$ 4.456,25) faturado.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createSale, getSale, paySupplier, updateSale } from "@/server/services/sales";
import { reverseSettlement, saveAccount } from "@/server/services/finance";
import { buildVariables, CONTRACT_VARIABLES, internalSupplierPaymentText, renderTemplate } from "@/server/services/contracts";
import { supplierPartPayables, supplierPartsIssues, type SupplierPart } from "@/lib/supplier-parts";
import { exampleSale, makeCompany } from "./helpers";

type Env = Awaited<ReturnType<typeof makeCompany>>;

const PRICE = 1598350;
const COST = 1445625;
const CARD = 1000000;
const REST = COST - CARD; // 445625

function sale(env: Env, item: Record<string, unknown> = {}) {
  return exampleSale(env.client.id, env.supplier.id, {
    saleDate: "2026-11-03",
    commission: { mode: "VALOR", amountCents: 0 },
    items: [{ productType: "PACOTE", description: "Pacote Lilian", supplierId: env.supplier.id, commercialModel: "INTERMEDIACAO", priceCents: PRICE, costCents: COST, supplierCommissionCents: 0, ...item }],
    payments: [{ key: "p1", dueDate: "2026-11-03", amountCents: PRICE, method: "PIX" }],
  });
}
const parts = (card: string, rest: Partial<SupplierPart> = {}): SupplierPart[] => [
  { key: "cartao", method: "CARTAO_AGENCIA", amountCents: CARD, cardAccountId: card, cardInstallments: 10 },
  { key: "resto", method: "FATURADO", amountCents: REST, date: "2026-11-20", installments: 1, ...rest },
];
const costPayables = (saleId: string) =>
  prisma.payable.findMany({ where: { saleId, origin: "CUSTO_VENDA", status: { not: "CANCELADO" } }, include: { settlements: { where: { reversedAt: null } } }, orderBy: { sourceKey: "asc" } });
const bills = (companyId: string) => prisma.payable.findMany({ where: { companyId, origin: "CARTAO", status: { not: "CANCELADO" } }, orderBy: { dueDate: "asc" } });

describe("formas de pagar o fornecedor (funções puras)", () => {
  it("a soma tem de fechar com o valor pago ao fornecedor", () => {
    expect(supplierPartsIssues(parts("c"), COST, "Produto 1")).toEqual([]);
    expect(supplierPartsIssues(parts("c", { amountCents: 400000 }), COST, "Produto 1")[0]).toMatch(/faltam R\$\s?456,25/);
    expect(supplierPartsIssues([], COST, "Produto 1")[0]).toMatch(/informe as formas/);
  });
  it("faturado em 3x vira 3 contas mensais com chave por parcela", () => {
    const rows = supplierPartPayables({ key: "b", method: "FATURADO", amountCents: 100000, date: "2026-12-10", installments: 3 }, { saleDate: "2026-11-03", faturadoDue: "2026-12-01" });
    expect(rows.map((r) => [r.suffix, r.dueDate])).toEqual([
      ["b:1", "2026-12-10"],
      ["b:2", "2027-01-10"],
      ["b:3", "2027-02-10"],
    ]);
    expect(rows.reduce((s, r) => s + r.amountCents, 0)).toBe(100000);
  });
});

describe("V-2026-0922: cartão Izabel 10x + restante faturado", () => {
  let env: Env;
  let card: string;
  let saleId: string;
  let itemId: string;
  beforeAll(async () => {
    env = await makeCompany("Lilian Schultz");
    card = await saveAccount(env.fin, null, { name: "Cartão Izabel final 7918", type: "CARTAO_CREDITO", closingDay: 5, dueDay: 12 });
    const r = await createSale(env.seller, sale(env, { supplierPayment: "DIVIDIDO", supplierParts: parts(card) }));
    saleId = r.id;
    itemId = (await prisma.saleItem.findFirstOrThrow({ where: { saleId } })).id;
  });

  it("cada forma vira o seu lançamento: cartão em 10 faturas de R$ 1.000 e faturado pendente", async () => {
    const ps = await costPayables(saleId);
    expect(ps.map((p) => p.sourceKey)).toEqual([`item:${itemId}:custo:cartao`, `item:${itemId}:custo:resto`]);
    const [c, f] = ps;
    expect(c).toMatchObject({ amountCents: CARD, status: "PAGO", method: "CARTAO_CREDITO" });
    expect(c.settlements[0]).toMatchObject({ accountId: card, cardInstallments: 10, autoKey: `venda-cartao:${itemId}:cartao` });
    expect(f).toMatchObject({ amountCents: REST, status: "PENDENTE", method: "BOLETO", dueDate: "2026-11-20" });
    const b = await bills(env.company.id);
    expect(b).toHaveLength(10);
    expect(b.every((x) => x.amountCents === 100000)).toBe(true);
    // a forma única não deixou conta "item:{id}:custo" sobrando
    expect(await prisma.payable.count({ where: { saleId, sourceKey: `item:${itemId}:custo`, status: { not: "CANCELADO" } } })).toBe(0);
  });

  it("salvar de novo sem mudar nada não duplica nada", async () => {
    const before = await costPayables(saleId);
    await updateSale(env.admin, saleId, sale(env, { id: itemId, supplierPayment: "DIVIDIDO", supplierParts: parts(card) }));
    const after = await costPayables(saleId);
    expect(after.map((p) => [p.id, p.amountCents, p.status])).toEqual(before.map((p) => [p.id, p.amountCents, p.status]));
    expect(await prisma.settlement.count({ where: { accountId: card, reversedAt: null } })).toBe(1);
    expect(await bills(env.company.id)).toHaveLength(10);
  });

  it("a soma errada não salva e explica quanto falta", async () => {
    await expect(updateSale(env.admin, saleId, sale(env, { id: itemId, supplierPayment: "DIVIDIDO", supplierParts: parts(card, { amountCents: 400000 }) }))).rejects.toThrow(/faltam R\$\s?456,25/);
  });

  it("pagar fornecedor: a parte faturada quita pelo botão; encerrar com outro valor fica bloqueado", async () => {
    const f = (await costPayables(saleId)).find((p) => p.sourceKey?.endsWith(":resto"))!;
    await expect(paySupplier(env.fin, saleId, { payableId: f.id, date: "2026-11-20", amountCents: 400000, accountId: env.account.id, outcome: "FINAL" })).rejects.toThrow(/mais de uma forma/);
    await paySupplier(env.fin, saleId, { payableId: f.id, date: "2026-11-20", amountCents: 100000, accountId: env.account.id, method: "PIX", outcome: "SINAL" });
    await paySupplier(env.fin, saleId, { payableId: f.id, date: "2026-11-21", amountCents: REST - 100000, accountId: env.account.id, method: "PIX", outcome: "QUITAR" });
    const paid = (await costPayables(saleId)).find((p) => p.id === f.id)!;
    expect(paid).toMatchObject({ status: "PAGO", settledCents: REST });
  });

  it("editar: mudar a divisão reconcilia sem duplicar e não mexe na parte já paga abaixo do pago", async () => {
    // 2ª parte já quitada (R$ 4.456,25): tentar baixar para R$ 3.000 não pode passar do que já foi pago
    const lower = [
      { key: "cartao", method: "CARTAO_AGENCIA", amountCents: COST - 300000, cardAccountId: card, cardInstallments: 10 },
      { key: "resto", method: "FATURADO", amountCents: 300000, date: "2026-11-20", installments: 1 },
    ];
    await expect(updateSale(env.admin, saleId, sale(env, { id: itemId, supplierPayment: "DIVIDIDO", supplierParts: lower }))).rejects.toThrow();
    // acrescentar uma 3ª forma (à vista) tirando do cartão: o cartão é refeito, sem duplicar
    const three: SupplierPart[] = [
      { key: "cartao", method: "CARTAO_AGENCIA", amountCents: 900000, cardAccountId: card, cardInstallments: 10 },
      { key: "resto", method: "FATURADO", amountCents: REST, date: "2026-11-20", installments: 1 },
      { key: "pix", method: "A_VISTA", amountCents: 100000, payMethod: "PIX", accountId: env.account.id },
    ];
    await updateSale(env.admin, saleId, sale(env, { id: itemId, supplierPayment: "DIVIDIDO", supplierParts: three }));
    const ps = await costPayables(saleId);
    expect(ps.map((p) => [p.sourceKey!.split(":").pop(), p.amountCents])).toEqual([
      ["cartao", 900000],
      ["pix", 100000],
      ["resto", REST],
    ]);
    expect(await prisma.settlement.count({ where: { accountId: card, reversedAt: null } })).toBe(1);
    const b = await bills(env.company.id);
    expect(b.reduce((s, x) => s + x.amountCents, 0)).toBe(900000);
  });

  it("detalhe da venda: lado interno descreve as formas; contrato não mostra nada interno", async () => {
    const s = await getSale(env.admin, saleId);
    const it0 = s.items[0] as unknown as { supplierPartsText: string[] };
    expect(it0.supplierPartsText.join(" | ")).toContain("Cartão Izabel final 7918 em 10x");
    const text = internalSupplierPaymentText([{ productType: "PACOTE", description: null, supplierPayment: "DIVIDIDO", supplierPartsJson: JSON.stringify(parts(card)), supplier: { name: "Azul Viagens" } }], new Map([[card, "Cartão Izabel final 7918"]]));
    expect(text).toContain("Cartão Izabel final 7918");
    // nenhuma variável de contrato fala do pagamento interno
    expect(CONTRACT_VARIABLES.some((v) => v.key.startsWith("interno."))).toBe(false);
    // mesmo que alguém escreva a variável interna no modelo, ela sai em branco
    expect(renderTemplate("Fornecedor: [{{interno.pagamento_fornecedor}}]", "", { "interno.pagamento_fornecedor": text }).content).toContain("Fornecedor: []");
    expect(typeof buildVariables).toBe("function");
  });

  it("estornar a compra no cartão de uma forma vira faturado (não some conta)", async () => {
    const c = (await costPayables(saleId)).find((p) => p.sourceKey?.endsWith(":cartao"))!;
    await reverseSettlement(env.fin, c.settlements[0].id, "lançado no cartão errado");
    const item = await prisma.saleItem.findFirstOrThrow({ where: { id: itemId } });
    const ps = JSON.parse(item.supplierPartsJson) as SupplierPart[];
    expect(ps.find((p) => p.key === "cartao")?.method).toBe("FATURADO");
    const again = (await costPayables(saleId)).find((p) => p.id === c.id)!;
    expect(again).toMatchObject({ status: "PENDENTE", method: "BOLETO", amountCents: 900000 });
  });
});

describe("compatibilidade: uma forma só continua igual", () => {
  it("cartão em uma forma mantém a chave antiga e a autoKey antiga", async () => {
    const env = await makeCompany("Forma única");
    const card = await saveAccount(env.fin, null, { name: "Izabel", type: "CARTAO_CREDITO", closingDay: 5, dueDay: 12 });
    const r = await createSale(env.seller, sale(env, { supplierPayment: "CARTAO_AGENCIA", supplierCardAccountId: card, supplierCardInstallments: 10 }));
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: r.id } });
    expect(item.supplierPartsJson).toBe("[]");
    expect(item.supplierPayment).toBe("CARTAO_AGENCIA");
    const ps = await costPayables(r.id);
    expect(ps.map((p) => p.sourceKey)).toEqual([`item:${item.id}:custo`]);
    expect(ps[0].settlements[0].autoKey).toBe(`venda-cartao:${item.id}`);
  });

  it("passar de uma forma (cartão) para várias estorna a compra antiga e refaz por forma", async () => {
    const env = await makeCompany("Única para dividida");
    const card = await saveAccount(env.fin, null, { name: "Izabel", type: "CARTAO_CREDITO", closingDay: 5, dueDay: 12 });
    const r = await createSale(env.seller, sale(env, { supplierPayment: "CARTAO_AGENCIA", supplierCardAccountId: card, supplierCardInstallments: 10 }));
    const id = (await prisma.saleItem.findFirstOrThrow({ where: { saleId: r.id } })).id;
    await updateSale(env.admin, r.id, sale(env, { id, supplierPayment: "DIVIDIDO", supplierParts: parts(card) }));
    const ps = await costPayables(r.id);
    expect(ps.map((p) => p.sourceKey!.split(":").slice(2).join(":"))).toEqual(["custo:cartao", "custo:resto"]);
    expect(await prisma.settlement.count({ where: { accountId: card, reversedAt: null } })).toBe(1);
    const b = await bills(env.company.id);
    expect(b.reduce((s, x) => s + x.amountCents, 0)).toBe(CARD);
  });
});
