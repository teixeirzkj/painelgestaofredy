import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createSale } from "@/server/services/sales";
import {
  cashflow,
  cashflowDetail,
  changeSettlementDate,
  createManualPayable,
  getEntry,
  listAccounts,
  reverseSettlement,
  saveAccount,
  settleEntry,
} from "@/server/services/finance";
import { importStatement, listStatementLines, matchStatementLine } from "@/server/services/reconciliation";
import { addDays, todayIn } from "@/lib/dates";
import { makeCompany, exampleSale } from "./helpers";

/**
 * Alterar a data de uma baixa já registrada (a baixa ficou com a data de hoje, mas foi paga em outro dia),
 * sem estornar e lançar de novo: saldo, fluxo de caixa realizado e auditoria passam a refletir a nova data.
 */
describe("alterar a data de uma baixa", () => {
  let env: Awaited<ReturnType<typeof makeCompany>>;
  let other: Awaited<ReturnType<typeof makeCompany>>;
  const t = todayIn("America/Sao_Paulo");
  const from = addDays(t, -60);
  const to = addDays(t, 10);

  beforeAll(async () => {
    env = await makeCompany("Data da Baixa");
    other = await makeCompany("Outra Agência Data");
  });

  async function paidPayable(description: string, cents: number, date = t, accountId = env.account.id) {
    const [id] = await createManualPayable(env.fin, { description, category: "ADMINISTRATIVAS", amountCents: cents, firstDueDate: addDays(t, -10) });
    const { settlementId } = await settleEntry(env.fin, "payable", id, { date, amountCents: cents, accountId });
    return { id, settlementId };
  }

  const realizedOutOn = async (day: string) => (await cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: day, column: "realizedOut" })).totalCents;
  const realizedBalanceOn = async (day: string) => (await cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: day, column: "realizedBalance" })).totalCents;

  it("conta a pagar: o pagamento muda de dia no fluxo de caixa e no saldo, e a auditoria é gravada", async () => {
    const { id, settlementId } = await paidPayable("PRESENTE FILHAS BRUNO", 78000);
    const newDate = addDays(t, -3);
    const outTodayBefore = await realizedOutOn(t);
    const outNewBefore = await realizedOutOn(newDate);
    const balanceTotalBefore = (await listAccounts(env.fin)).find((a) => a.id === env.account.id)!.balanceCents;
    const balanceOnNewDayBefore = await realizedBalanceOn(newDate);

    const r = await changeSettlementDate(env.fin, settlementId, { date: newDate, reason: "Pago na sexta" });
    expect(r).toEqual({ from: t, to: newDate });

    // fluxo de caixa realizado: sai de hoje e entra no novo dia
    expect(await realizedOutOn(t)).toBe(outTodayBefore - 78000);
    expect(await realizedOutOn(newDate)).toBe(outNewBefore + 78000);
    const d = await cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: newDate, column: "realizedOut" });
    expect(d.items.find((i) => i.description === "PRESENTE FILHAS BRUNO")?.paidDate).toBe(newDate);
    // saldo da conta: o total não muda, mas o saldo no fim do novo dia já desconta o pagamento
    expect((await listAccounts(env.fin)).find((a) => a.id === env.account.id)!.balanceCents).toBe(balanceTotalBefore);
    expect(await realizedBalanceOn(newDate)).toBe(balanceOnNewDayBefore - 78000);
    // a conta continua paga, com o histórico mostrando a nova data
    const e = await getEntry(env.fin, "payable", id);
    expect(e.status).toBe("PAGO");
    expect(e.settlements[0]).toMatchObject({ id: settlementId, date: newDate, amountCents: 78000, reversedAt: null, dateLockReason: null });
    // auditoria: data antiga -> nova, quem e quando
    const log = await prisma.auditLog.findFirstOrThrow({ where: { companyId: env.company.id, action: "baixa.data_alterada", entityId: settlementId } });
    expect(log.userId).toBe(env.fin.userId);
    expect(log.createdAt).toBeInstanceOf(Date);
    expect(JSON.parse(log.dataJson!)).toMatchObject({ de: t, para: newDate, motivo: "Pago na sexta", payableId: id, amountCents: 78000 });
  });

  it("parcela de venda (conta a receber): a data do recebimento muda e a mudança aparece no mês certo", async () => {
    const sale = await createSale(
      env.seller,
      exampleSale(env.client.id, env.supplier.id, {
        saleDate: addDays(t, -50),
        payments: [{ key: "p1", dueDate: addDays(t, -45), amountCents: 300000, method: "PIX" }],
        items: [{ ...exampleSale("", "").items[0], supplierId: env.supplier.id, priceCents: 300000, costCents: 250000, supplierDueDate: addDays(t, 5) }],
      }),
    );
    const [rec] = await prisma.receivable.findMany({ where: { saleId: sale.id } });
    const { settlementId } = await settleEntry(env.fin, "receivable", rec.id, { date: t, amountCents: 300000, accountId: env.account.id });
    const newDate = addDays(t, -45);
    const month = (await cashflow(env.fin, { from, to, granularity: "mes" })).rows;
    const inMonth = (day: string, rows: typeof month) => rows.find((row) => row.key === day.slice(0, 8) + "01")!.realizedIn;
    const beforeNew = inMonth(newDate, month);
    const beforeToday = inMonth(t, month);

    await changeSettlementDate(env.fin, settlementId, { date: newDate });

    const after = (await cashflow(env.fin, { from, to, granularity: "mes" })).rows;
    if (newDate.slice(0, 7) !== t.slice(0, 7)) {
      expect(inMonth(newDate, after)).toBe(beforeNew + 300000);
      expect(inMonth(t, after)).toBe(beforeToday - 300000);
    }
    const inDay = await cashflowDetail(env.fin, { from, to, granularity: "dia", bucket: newDate, column: "realizedIn" });
    expect(inDay.items.some((i) => i.sale?.id === sale.id && i.amountCents === 300000)).toBe(true);
    expect((await getEntry(env.fin, "receivable", rec.id)).settlements[0].date).toBe(newDate);
  });

  it("valida a data: não pode ser no futuro, nem igual à atual, nem inválida", async () => {
    const { settlementId } = await paidPayable("Internet", 12990);
    await expect(changeSettlementDate(env.fin, settlementId, { date: addDays(t, 1) })).rejects.toThrow(/futuro/);
    await expect(changeSettlementDate(env.fin, settlementId, { date: t })).rejects.toThrow(/igual/);
    await expect(changeSettlementDate(env.fin, settlementId, { date: "2026-02-30" })).rejects.toThrow();
    await expect(changeSettlementDate(env.fin, settlementId, { date: "1999-12-31" })).rejects.toThrow(/inválida/);
    expect((await prisma.settlement.findUniqueOrThrow({ where: { id: settlementId } })).date).toBe(t);
  });

  it("bloqueia baixa estornada, conciliada com o extrato ou paga no cartão da agência", async () => {
    // estornada
    const a = await paidPayable("Energia", 20000);
    await reverseSettlement(env.fin, a.settlementId, "lançado errado");
    await expect(changeSettlementDate(env.fin, a.settlementId, { date: addDays(t, -1) })).rejects.toThrow(/estornada/);

    // conciliada: precisa desfazer a conciliação antes
    const day = addDays(t, -2);
    const b = await paidPayable("Contador", 45678, day);
    const [y, m, dd] = day.split("-");
    await importStatement(env.fin, env.account.id, `data;descricao;valor\n${dd}/${m}/${y};DEBITO CONTADOR;-456,78\n`);
    const line = (await listStatementLines(env.fin, env.account.id)).lines.find((l) => l.amountCents === -45678)!;
    await matchStatementLine(env.fin, line.id, b.settlementId);
    await expect(changeSettlementDate(env.fin, b.settlementId, { date: addDays(t, -5) })).rejects.toThrow(/conciliada/);
    const entry = await getEntry(env.fin, "payable", b.id);
    expect(entry.settlements[0].dateLockReason).toMatch(/conciliada/);
    expect((await prisma.settlement.findUniqueOrThrow({ where: { id: b.settlementId } })).date).toBe(day);

    // cartão da agência: a data define a fatura
    const cardId = (await saveAccount(env.fin, null, { name: "Cartão 9999", type: "CARTAO_CREDITO", closingDay: 5, dueDay: 12 })) as string;
    const c = await paidPayable("Compra no cartão", 30000, t, cardId);
    await expect(changeSettlementDate(env.fin, c.settlementId, { date: addDays(t, -1) })).rejects.toThrow(/cartão da agência/);
    expect((await getEntry(env.fin, "payable", c.id)).settlements[0].dateLockReason).toMatch(/cartão/);
  });

  it("só com permissão de financeiro e só dentro da própria agência", async () => {
    const { settlementId } = await paidPayable("Aluguel", 250000);
    await expect(changeSettlementDate(env.seller, settlementId, { date: addDays(t, -1) })).rejects.toThrow(/permissão/);
    await expect(changeSettlementDate(other.fin, settlementId, { date: addDays(t, -1) })).rejects.toThrow(/não encontrada/);
    await expect(changeSettlementDate(other.admin, settlementId, { date: addDays(t, -1) })).rejects.toThrow(/não encontrada/);
    expect((await prisma.settlement.findUniqueOrThrow({ where: { id: settlementId } })).date).toBe(t);
    expect(await prisma.auditLog.count({ where: { action: "baixa.data_alterada", entityId: settlementId } })).toBe(0);
    // o admin da própria agência pode
    await changeSettlementDate(env.admin, settlementId, { date: addDays(t, -1) });
    expect((await prisma.settlement.findUniqueOrThrow({ where: { id: settlementId } })).date).toBe(addDays(t, -1));
  });
});
