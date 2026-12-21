/**
 * "Erro inesperado" ao salvar a venda V-2026-0904 (Azul Viagens, 19/12/2026) e ao criar viagem/excursão.
 * No Worker cada requisição tem UMA conexão com o banco e cada consulta paga a ida e volta até o Supabase.
 * - Editar uma venda confirmada é uma transação só, com ~57 comandos em série: com ~90 ms ou mais por comando,
 *   passava do limite padrão do Prisma (5 s) e a transação era desfeita (P2028).
 * - Criar viagem/excursão buscava o próximo número FORA da transação: com uma conexão só, essa consulta esperava
 *   a conexão presa na própria transação até estourar (P2028), sempre.
 */
import { workerDb } from "./worker-db";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { cancelSale, createSale, paySupplier, updateSale } from "@/server/services/sales";
import { settleEntry } from "@/server/services/finance";
import { createTrip } from "@/server/services/trips";
import { saveExcursion } from "@/server/services/excursions";
import { createSuggestedTemplates, generateTripContract } from "@/server/services/contracts";
import { exampleSale, makeCompany } from "./helpers";

type Env = Awaited<ReturnType<typeof makeCompany>>;

describe("transações nas condições do Worker (uma conexão, banco remoto)", () => {
  let env: Env;
  let hotel: string;
  let seguro: string;

  beforeAll(async () => {
    env = await makeCompany("Azul Worker");
    hotel = (await prisma.supplier.create({ data: { companyId: env.company.id, name: "Hotel", category: "HOTEL" } })).id;
    seguro = (await prisma.supplier.create({ data: { companyId: env.company.id, name: "Seguradora", category: "SEGURADORA" } })).id;
    await createSuggestedTemplates(env.admin); // a Azul usa o Recibo + Contrato: a prévia é refeita ao salvar
  });
  afterEach(() => {
    workerDb.latencyMs = 0;
  });

  /** Como a V-2026-0904: hotel + seguro, venda 04/12, viagem 05 a 13/12, Pix à agência, fornecedor pago por Pix em 03/12. */
  const venda0904 = (ids: string[] = [], troca: { cliente?: Record<string, unknown>[]; fornecedor?: Record<string, unknown> } = {}) =>
    exampleSale(env.client.id, hotel, {
      saleDate: "2026-12-04",
      tripStart: "2026-12-05",
      tripEnd: "2026-12-13",
      locator: null,
      passengers: [{ name: "Passageira Um" }, { name: "Passageiro Dois" }],
      commission: { mode: "VALOR", amountCents: 0 },
      items: [
        { id: ids[0] ?? null, productType: "HOTEL", description: "Hotel", supplierId: hotel, operatorId: null, commercialModel: "INTERMEDIACAO", priceCents: 120000, costCents: 95537, overCents: 0, overSource: "FORNECEDOR", locator: "48CC3S", supplierDueDate: "2026-12-03", supplierPayment: "A_VISTA", supplierPayMethod: "PIX", ...troca.fornecedor },
        { id: ids[1] ?? null, productType: "SEGURO", description: "Seguro viagem", supplierId: seguro, operatorId: null, commercialModel: "INTERMEDIACAO", priceCents: 27815, costCents: 25815, supplierDueDate: "2026-12-03", supplierPayment: "A_VISTA", supplierPayMethod: "PIX" },
      ],
      payments: troca.cliente ?? [{ key: "p1", dueDate: "2026-12-04", amountCents: 147815, method: "PIX" }],
    });

  it("editar uma venda como a V-2026-0904 não estoura o tempo da transação com o banco a 150 ms", async () => {
    const s = await createSale(env.admin, venda0904());
    const ids = (await prisma.saleItem.findMany({ where: { saleId: s.id }, orderBy: { sortOrder: "asc" } })).map((i) => i.id);
    workerDb.latencyMs = 150;
    await expect(updateSale(env.admin, s.id, venda0904(ids))).resolves.toMatchObject({ code: s.code });
    workerDb.latencyMs = 0;
    const custo = await prisma.payable.findMany({ where: { saleId: s.id, origin: "CUSTO_VENDA", status: { not: "CANCELADO" } } });
    expect(custo.map((p) => [p.amountCents, p.dueDate]).sort()).toEqual([[25815, "2026-12-03"], [95537, "2026-12-03"]]);
  }, 60_000);

  it("trocar o pagamento de uma venda já baixada (cliente pagou o Pix, hotel pago por Pix) salva com o banco a 150 ms", async () => {
    const s = await createSale(env.admin, venda0904());
    const ids = (await prisma.saleItem.findMany({ where: { saleId: s.id }, orderBy: { sortOrder: "asc" } })).map((i) => i.id);
    const [rec] = await prisma.receivable.findMany({ where: { saleId: s.id, origin: "VENDA" } });
    await settleEntry(env.fin, "receivable", rec.id, { date: "2026-12-04", amountCents: rec.amountCents, accountId: env.account.id });
    const hotelPay = await prisma.payable.findFirstOrThrow({ where: { saleId: s.id, saleItemId: ids[0], origin: "CUSTO_VENDA" } });
    await settleEntry(env.fin, "payable", hotelPay.id, { date: "2026-12-03", amountCents: hotelPay.amountCents, accountId: env.account.id });
    workerDb.latencyMs = 150;
    // a parcela já baixada muda de forma (Pix -> transferência) e o hotel passa a ser pago por transferência
    const r = await updateSale(env.admin, s.id, venda0904(ids, { cliente: [{ key: "p1", dueDate: "2026-12-04", amountCents: 147815, method: "TRANSFERENCIA" }], fornecedor: { supplierPayMethod: "TRANSFERENCIA" } }));
    workerDb.latencyMs = 0;
    expect(r.code).toBe(s.code);
    const rec2 = await prisma.receivable.findUniqueOrThrow({ where: { id: rec.id } });
    expect([rec2.method, rec2.settledCents, rec2.status]).toEqual(["TRANSFERENCIA", 147815, "PAGO"]);
    const pay2 = await prisma.payable.findUniqueOrThrow({ where: { id: hotelPay.id } });
    expect([pay2.method, pay2.settledCents, pay2.status]).toEqual(["TRANSFERENCIA", 95537, "PAGO"]);
  }, 60_000);

  // Com a trava do src/server/db.ts, qualquer uso do prisma global dentro destas transações falha na hora (SecondConnectionError).
  it("venda numa viagem com contrato da viagem: trocar pagamento, tirar da viagem, pagar fornecedor e cancelar não pedem segunda conexão", async () => {
    const trip = await createTrip(env.admin, { clientId: env.client.id, title: "Viagem com contrato" });
    const a = await createSale(env.admin, { ...venda0904(), tripId: trip.id });
    const b = await createSale(env.admin, { ...venda0904(), tripId: trip.id });
    await generateTripContract(env.admin, trip.id);
    const [rec] = await prisma.receivable.findMany({ where: { saleId: a.id, origin: "VENDA" } });
    await settleEntry(env.fin, "receivable", rec.id, { date: "2026-12-04", amountCents: rec.amountCents, accountId: env.account.id });
    const ids = (await prisma.saleItem.findMany({ where: { saleId: a.id }, orderBy: { sortOrder: "asc" } })).map((i) => i.id);
    const troca = { cliente: [{ key: "p1", dueDate: "2026-12-04", amountCents: 147815, method: "TRANSFERENCIA" }], fornecedor: { supplierPayment: "FATURADO", supplierPayMethod: null } };
    await updateSale(env.admin, a.id, { ...venda0904(ids, troca), tripId: trip.id });
    await updateSale(env.admin, a.id, { ...venda0904(ids, troca), tripId: null }); // sai da viagem: o contrato da viagem é refeito
    const custo = await prisma.payable.findFirstOrThrow({ where: { saleId: a.id, saleItemId: ids[0], origin: "CUSTO_VENDA", status: { not: "CANCELADO" } } });
    await paySupplier(env.fin, a.id, { payableId: custo.id, date: "2026-12-03", amountCents: 90000, accountId: env.account.id, method: "PIX", outcome: "FINAL" });
    await cancelSale(env.admin, b.id, "cliente desistiu");
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("CANCELADA");
    expect(await prisma.contract.findFirst({ where: { tripId: trip.id } })).toBeNull(); // viagem sem vendas: contrato da viagem removido
  }, 60_000);

  it("V-2026-0880 (vídeo de 21/12): RAV vira over \"repasse do fornecedor\", total 9.211,33 e boleto ao fornecedor; com baixa da comissão", async () => {
    const azul = (await prisma.supplier.create({ data: { companyId: env.company.id, name: "Azul Viagens", category: "OPERADORA" } })).id;
    const venda = (ids: string[], v: { price: number; rav: number; over: number; boleto: boolean }) =>
      exampleSale(env.client.id, azul, {
        saleDate: "2026-12-04",
        tripStart: "2026-12-20",
        tripEnd: "2026-12-27",
        locator: null,
        passengers: [{ name: "Passageira Um" }, { name: "Passageiro Dois" }],
        commission: { mode: "VALOR", amountCents: 0 },
        // "O fornecedor" recebe do cliente; operadora "o próprio fornecedor"; repasse previsto 03/12 (antes da venda)
        items: [{ id: ids[0] ?? null, productType: "PACOTE", description: "AÉREO + HOTEL", supplierId: azul, operatorId: null, commercialModel: "COMISSAO", priceCents: v.price, costCents: 0, supplierCommissionCents: 84900, ravCents: v.rav, overCents: v.over, overSource: "FORNECEDOR", locator: "QLDLGY", supplierDueDate: "2026-12-03", clientPayments: v.boleto ? [{ method: "BOLETO", amountCents: v.price, installments: 1, note: null }] : [] }],
        payments: [],
      });
    const s = await createSale(env.admin, venda([], { price: 883733, rav: 37400, over: 0, boleto: false }));
    const [comissao] = await prisma.receivable.findMany({ where: { saleId: s.id } });
    await settleEntry(env.fin, "receivable", comissao.id, { date: "2026-12-04", amountCents: comissao.amountCents, accountId: env.account.id });
    const ids = (await prisma.saleItem.findMany({ where: { saleId: s.id } })).map((i) => i.id);
    workerDb.latencyMs = 150;
    workerDb.maior = { op: "", bytes: 0 };
    await expect(updateSale(env.admin, s.id, venda(ids, { price: 921133, rav: 0, over: 37400, boleto: true }))).resolves.toMatchObject({ code: s.code });
    workerDb.latencyMs = 0;
    // a prévia do Recibo + Contrato tem ~40 KB: nenhum comando da transação pode levá-la duas vezes (o upsert levava ~80 KB
    // e, em produção, o Worker fechava a conexão no meio da transação; Supavisor: "Client socket closed while state was busy")
    const previa = await prisma.contract.findFirstOrThrow({ where: { saleId: s.id } });
    const tamanho = previa.content!.length + previa.documentJson!.length;
    expect(tamanho).toBeGreaterThan(30_000);
    expect(workerDb.maior.bytes, `maior comando: ${workerDb.maior.op}`).toBeLessThan(tamanho * 1.3);
    const receber = await prisma.receivable.findMany({ where: { saleId: s.id, status: { not: "CANCELADO" } } });
    expect(receber.map((r) => [r.amountCents, r.status])).toEqual([[122300, "PAGO"]]); // 849,00 de comissão + 374,00 de over
  }, 60_000);

  it("criar viagem com uma conexão só não trava", async () => {
    await expect(createTrip(env.admin, { clientId: env.client.id, title: "Viagem Guarapuava" })).resolves.toMatchObject({ code: expect.stringMatching(/^VG-\d{4}-\d{4}$/) });
  }, 30_000);

  it("criar excursão com uma conexão só não trava", async () => {
    await expect(
      saveExcursion(env.admin, null, { name: "Excursão teste", destination: "Foz do Iguaçu", startDate: "2027-02-01", endDate: "2027-02-03", seats: 40, pricePerSeatCents: 50000 }),
    ).resolves.toBeTruthy();
  }, 30_000);
});
