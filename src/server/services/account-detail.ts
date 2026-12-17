/**
 * Contas e saldos → página de uma conta.
 *
 * CARTÃO da agência: faturas mês a mês (aberta / fechada / paga), com os lançamentos de cada fatura
 * (compra, venda, data, parcela X/Y, valor), limite usado e dívida total futura; novo lançamento no cartão;
 * editar/excluir compra lançada à mão; ajustar uma parcela ou a fatura (sempre com motivo).
 *
 * BANCO/CAIXA: extrato (baixas, transferências e ajustes, com saldo dia a dia) e "Ajustar saldo"
 * (pelo saldo que o banco mostra ou pela diferença), que vira um "Ajuste manual" no extrato e no saldo.
 *
 * Regras de segurança:
 * - todo ajuste é um registro (AccountAdjustment) com motivo, quem e quando; desfazer = marcar como desfeito (nada é apagado);
 * - compra que veio de uma VENDA não é editada aqui (o valor é o custo da venda): dá para ir à venda, ou ajustar
 *   a parcela na fatura com motivo (ex.: diferença de IOF/arredondamento da operadora);
 * - fatura já paga não recebe ajuste (estorne o pagamento da fatura antes), como já acontece com as compras.
 */
import { prisma, type Tx } from "../db";
import { assertCan, can, today, type Ctx } from "../context";
import { AppError } from "../errors";
import { audit } from "../audit";
import { adjustReasonSchema, balanceAdjustSchema, billAdjustSchema, cardPurchaseEditSchema, parcelAdjustSchema } from "./schemas";
import { accountBalances, adjustmentRows, reverseSettlementTx, settleEntryTx } from "./finance";
import { adjustmentLine, applyBillDelta, billOfMonth, isAdjustmentLine, isPaidBill, undoBillAdjustmentTx } from "./cards";
import { addDays, formatDate } from "@/lib/dates";
import { billMonthLabel, cardBillScheduleFrom } from "@/lib/card-bills";
import { formatBRL, sum } from "@/lib/money";
import { PAYMENT_METHODS } from "@/lib/constants";

type CardBillRef = { payableId: string; cents: number; line?: string };
export type BillStatus = "ABERTA" | "FECHADA" | "PAGA";

async function cardAccount(db: Tx, ctx: Ctx, id: string) {
  const a = await db.financialAccount.findFirst({ where: { id, companyId: ctx.companyId, type: "CARTAO_CREDITO" } });
  if (!a) throw new AppError("Cartão não encontrado.", "NOT_FOUND");
  return a;
}

/** Compra no cartão feita à mão (Nova despesa / Novo lançamento no cartão): pode ser editada e excluída aqui. */
const isManualPurchase = (s: { autoKey: string | null; payable: { origin: string; sourceKey: string | null } | null }) =>
  !s.autoKey && !!s.payable && s.payable.origin === "MANUAL" && !s.payable.sourceKey;

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export async function getAccountDetail(ctx: Ctx, id: string, opts: { from?: string; to?: string; allBills?: boolean } = {}) {
  assertCan(ctx, "finance.view");
  const account = await prisma.financialAccount.findFirst({ where: { id, companyId: ctx.companyId } });
  if (!account) throw new AppError("Conta não encontrada.", "NOT_FOUND");
  const history = await adjustmentHistory(ctx, id);
  const canManage = can(ctx, "finance.manage");
  if (account.type === "CARTAO_CREDITO") return { kind: "card" as const, canManage, history, ...(await cardView(ctx, account, opts.allBills ?? false)) };
  return { kind: "bank" as const, canManage, history, ...(await bankView(ctx, account, opts)) };
}

async function adjustmentHistory(ctx: Ctx, accountId: string) {
  const ids = await prisma.accountAdjustment.findMany({ where: { companyId: ctx.companyId, accountId }, select: { id: true }, orderBy: { createdAt: "desc" }, take: 100 });
  const rows = await adjustmentRows(ctx.companyId, ids.map((r) => r.id));
  return rows
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      date: r.date,
      amountCents: r.amountCents,
      targetBalanceCents: r.targetBalanceCents,
      label: r.label,
      reason: r.reason,
      userName: r.userName,
      createdAt: r.createdAt.toISOString(),
      reversedAt: r.reversedAt?.toISOString() ?? null,
      reversedByName: r.reversedByName,
      reversalReason: r.reversalReason,
    }));
}

type Account = NonNullable<Awaited<ReturnType<typeof prisma.financialAccount.findFirst>>>;

async function cardView(ctx: Ctx, card: Account, allBills: boolean) {
  const t = today(ctx);
  const [bills, settlements, adjustments] = await Promise.all([
    prisma.payable.findMany({
      where: { companyId: ctx.companyId, origin: "CARTAO", sourceKey: { startsWith: `cartao:${card.id}:` } },
      orderBy: { dueDate: "asc" },
    }),
    prisma.settlement.findMany({
      where: { companyId: ctx.companyId, accountId: card.id, reversedAt: null, cardBillsJson: { not: null } },
      include: { payable: { select: { id: true, description: true, origin: true, sourceKey: true, category: true, supplier: { select: { name: true } }, sale: { select: { id: true, code: true } } } } },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    }),
    prisma.accountAdjustment.findMany({ where: { companyId: ctx.companyId, accountId: card.id, kind: { in: ["FATURA", "PARCELA"] }, reversedAt: null } }),
  ]);
  const parcelAdj = new Map<string, number>(); // settlementId:billId -> diferença
  for (const a of adjustments) if (a.kind === "PARCELA" && a.settlementId && a.billPayableId) parcelAdj.set(`${a.settlementId}:${a.billPayableId}`, (parcelAdj.get(`${a.settlementId}:${a.billPayableId}`) ?? 0) + a.amountCents);

  type Entry = {
    key: string;
    type: "compra" | "ajuste";
    settlementId: string | null;
    adjustmentId: string | null;
    payableId: string | null;
    description: string;
    supplier: string | null;
    sale: { id: string; code: string } | null;
    purchaseDate: string;
    installment: string | null;
    originalCents: number;
    cents: number;
    totalCents: number | null;
    manual: boolean;
    reason: string | null;
  };
  const byBill = new Map<string, Entry[]>();
  const push = (billId: string, e: Entry) => byBill.set(billId, [...(byBill.get(billId) ?? []), e]);
  for (const s of settlements) {
    const refs = JSON.parse(s.cardBillsJson!) as CardBillRef[];
    refs.forEach((r, i) => {
      const adj = parcelAdj.get(`${s.id}:${r.payableId}`) ?? 0;
      push(r.payableId, {
        key: `${s.id}:${r.payableId}`,
        type: "compra",
        settlementId: s.id,
        adjustmentId: null,
        payableId: s.payable?.id ?? null,
        description: s.payable?.description ?? "Compra no cartão",
        supplier: s.payable?.supplier?.name ?? null,
        sale: s.payable?.sale ?? null,
        purchaseDate: s.date,
        installment: s.cardInstallments > 1 ? `${s.cardStartInstallment + i}/${s.cardInstallments}` : null,
        originalCents: r.cents,
        cents: r.cents + adj,
        totalCents: s.amountCents,
        manual: isManualPurchase(s),
        reason: null,
      });
    });
  }
  for (const a of adjustments)
    if (a.kind === "FATURA" && a.billPayableId)
      push(a.billPayableId, {
        key: `a:${a.id}`,
        type: "ajuste",
        settlementId: null,
        adjustmentId: a.id,
        payableId: null,
        description: "Ajuste manual na fatura",
        supplier: null,
        sale: null,
        purchaseDate: a.date,
        installment: null,
        originalCents: a.amountCents,
        cents: a.amountCents,
        totalCents: null,
        manual: false,
        reason: a.reason,
      });

  const shownBills = bills
    .filter((b) => b.status !== "CANCELADO" || (byBill.get(b.id)?.length ?? 0) > 0)
    .map((b) => {
      const month = b.sourceKey!.split(":")[2];
      const [sched] = card.closingDay && card.dueDay ? cardBillScheduleFrom(month, card.closingDay, card.dueDay, 1) : [null];
      const status: BillStatus = isPaidBill(b) && b.amountCents > 0 ? "PAGA" : sched && t <= sched.closingDate ? "ABERTA" : "FECHADA";
      const entries = (byBill.get(b.id) ?? []).sort((x, y) => x.purchaseDate.localeCompare(y.purchaseDate));
      // compras antigas (de antes do sistema guardar a ligação): ficam só como linhas da fatura
      const legacy = (b.notes ?? "").split("\n").filter((l) => l && !isAdjustmentLine(l));
      const knownCents = sum(entries.map((e) => e.cents));
      return {
        id: b.id,
        month,
        label: billMonthLabel(month),
        closingDate: sched?.closingDate ?? null,
        dueDate: b.dueDate,
        status,
        overdue: status !== "PAGA" && b.dueDate < t,
        amountCents: b.amountCents,
        settledCents: b.settledCents,
        openCents: Math.max(0, b.amountCents - b.settledCents),
        entries,
        // diferença entre o total da fatura e os lançamentos ligados (lançamentos muito antigos, sem a ligação)
        unlinkedCents: b.amountCents - knownCents,
        legacyLines: b.amountCents !== knownCents ? legacy : [],
      };
    });
  // por padrão: faturas em aberto + as pagas dos últimos 3 meses
  const cut = addDays(t, -95);
  const visible = allBills ? shownBills : shownBills.filter((b) => b.status !== "PAGA" || b.dueDate >= cut);
  const debtCents = sum(shownBills.map((b) => b.openCents));
  return {
    account: { id: card.id, name: card.name, type: card.type, active: card.active, closingDay: card.closingDay, dueDay: card.dueDay, creditLimitCents: card.creditLimitCents, bankName: card.bankName },
    bills: visible,
    hiddenBills: shownBills.length - visible.length,
    // limite usado = tudo o que ainda vai ser pago nas faturas (compras parceladas inclusive) = dívida total futura
    usedCents: debtCents,
    debtCents,
    availableCents: card.creditLimitCents != null ? card.creditLimitCents - debtCents : null,
    today: t,
  };
}

async function bankView(ctx: Ctx, account: Account, opts: { from?: string; to?: string }) {
  const t = today(ctx);
  const to = opts.to ?? t;
  const from = opts.from ?? addDays(to, -60);
  const before = await accountBalances(ctx.companyId, addDays(from, -1));
  const opening = account.initialBalanceCents + (before.get(account.id) ?? 0);
  const [settlements, transfers, adjustments, all] = await Promise.all([
    prisma.settlement.findMany({
      where: { companyId: ctx.companyId, accountId: account.id, reversedAt: null, date: { gte: from, lte: to } },
      include: {
        receivable: { select: { id: true, description: true, client: { select: { name: true } }, sale: { select: { id: true, code: true } } } },
        payable: { select: { id: true, description: true, supplier: { select: { name: true } }, sale: { select: { id: true, code: true } } } },
      },
    }),
    prisma.transfer.findMany({
      where: { companyId: ctx.companyId, reversedAt: null, date: { gte: from, lte: to }, OR: [{ fromAccountId: account.id }, { toAccountId: account.id }] },
      include: { fromAccount: { select: { name: true } }, toAccount: { select: { name: true } } },
    }),
    prisma.accountAdjustment.findMany({ where: { companyId: ctx.companyId, accountId: account.id, kind: "SALDO", reversedAt: null, date: { gte: from, lte: to } } }),
    accountBalances(ctx.companyId, null),
  ]);
  const adjNames = await adjustmentRows(ctx.companyId, adjustments.map((a) => a.id));
  const userOf = new Map(adjNames.map((a) => [a.id, a.userName]));
  type Line = {
    key: string;
    date: string;
    type: "recebimento" | "pagamento" | "transferencia" | "ajuste";
    description: string;
    detail: string | null;
    sale: { id: string; code: string } | null;
    entry: { kind: "receivable" | "payable"; id: string } | null;
    adjustmentId: string | null;
    cents: number; // com sinal (+ entra, − sai)
    created: number;
  };
  const lines: Line[] = [];
  for (const s of settlements) {
    const e = s.receivable ?? s.payable;
    const inflow = s.kind === "RECEBIMENTO";
    lines.push({
      key: `s:${s.id}`,
      date: s.date,
      type: inflow ? "recebimento" : "pagamento",
      description: e?.description ?? s.notes ?? "Baixa",
      detail: [s.receivable?.client?.name ?? s.payable?.supplier?.name, s.method ? PAYMENT_METHODS.label(s.method) : null].filter(Boolean).join(" · ") || null,
      sale: e?.sale ?? null,
      entry: s.receivableId ? { kind: "receivable", id: s.receivableId } : s.payableId ? { kind: "payable", id: s.payableId } : null,
      adjustmentId: null,
      cents: inflow ? s.amountCents : -s.amountCents,
      created: s.createdAt.getTime(),
    });
  }
  for (const tr of transfers) {
    const inflow = tr.toAccountId === account.id;
    lines.push({
      key: `t:${tr.id}`,
      date: tr.date,
      type: "transferencia",
      description: tr.description || (inflow ? `Transferência de ${tr.fromAccount.name}` : `Transferência para ${tr.toAccount.name}`),
      detail: `${tr.fromAccount.name} → ${tr.toAccount.name}`,
      sale: null,
      entry: null,
      adjustmentId: null,
      cents: inflow ? tr.amountCents : -tr.amountCents,
      created: tr.createdAt.getTime(),
    });
  }
  for (const a of adjustments)
    lines.push({
      key: `a:${a.id}`,
      date: a.date,
      type: "ajuste",
      description: `Ajuste manual: ${a.reason}`,
      detail: `por ${userOf.get(a.id) ?? "—"} em ${formatDate(a.createdAt.toISOString().slice(0, 10))}${a.targetBalanceCents != null ? ` · saldo informado ${formatBRL(a.targetBalanceCents)}` : ""}`,
      sale: null,
      entry: null,
      adjustmentId: a.id,
      cents: a.amountCents,
      created: a.createdAt.getTime(),
    });
  lines.sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
  let running = opening;
  const withBalance = lines.map(({ created: _c, ...l }) => ((running += l.cents), { ...l, balanceCents: running }));
  return {
    account: { id: account.id, name: account.name, type: account.type, active: account.active, bankName: account.bankName, initialBalanceCents: account.initialBalanceCents },
    from,
    to,
    openingCents: opening,
    closingCents: running,
    balanceCents: account.initialBalanceCents + (all.get(account.id) ?? 0),
    lines: withBalance.reverse(), // mais recentes primeiro
    today: t,
  };
}

// ---------------------------------------------------------------------------
// Banco/caixa: ajustar saldo
// ---------------------------------------------------------------------------

/** Saldo de uma conta no fim de um dia (saldo inicial + baixas + transferências + ajustes). */
export async function balanceAt(db: Tx, companyId: string, accountId: string, date: string) {
  const a = await db.financialAccount.findFirstOrThrow({ where: { id: accountId, companyId }, select: { initialBalanceCents: true } });
  return a.initialBalanceCents + ((await accountBalances(companyId, date, db)).get(accountId) ?? 0);
}

export async function adjustBalance(ctx: Ctx, accountId: string, raw: unknown) {
  assertCan(ctx, "finance.manage");
  const d = balanceAdjustSchema.parse(raw);
  if (d.date > today(ctx)) throw new AppError("A data do ajuste não pode ser no futuro.", "VALIDATION", [{ field: "date", message: "A data não pode ser no futuro." }]);
  return prisma.$transaction(async (tx) => {
    const account = await tx.financialAccount.findFirst({ where: { id: accountId, companyId: ctx.companyId } });
    if (!account) throw new AppError("Conta não encontrada.", "NOT_FOUND");
    if (account.type === "CARTAO_CREDITO") throw new AppError("No cartão, o ajuste é feito na fatura.");
    const current = await balanceAt(tx, ctx.companyId, accountId, d.date);
    const delta = d.mode === "SALDO" ? d.targetBalanceCents! - current : d.amountCents!;
    if (delta === 0) throw new AppError(`O saldo em ${formatDate(d.date)} já é ${formatBRL(current)}: não há diferença para ajustar.`);
    const a = await tx.accountAdjustment.create({
      data: {
        companyId: ctx.companyId,
        accountId,
        kind: "SALDO",
        date: d.date,
        amountCents: delta,
        targetBalanceCents: d.mode === "SALDO" ? d.targetBalanceCents! : null,
        reason: d.reason,
        createdById: ctx.userId,
      },
    });
    await audit(tx, ctx, "conta.ajuste_saldo", "AccountAdjustment", a.id, { accountId, data: d.date, saldoAntes: current, diferenca: delta, saldoInformado: a.targetBalanceCents, motivo: d.reason });
    return { id: a.id, previousCents: current, deltaCents: delta, newCents: current + delta };
  });
}

// ---------------------------------------------------------------------------
// Cartão: ajustes na fatura e na parcela
// ---------------------------------------------------------------------------

export async function adjustCardBill(ctx: Ctx, accountId: string, raw: unknown) {
  assertCan(ctx, "finance.manage");
  const d = billAdjustSchema.parse(raw);
  return prisma.$transaction(async (tx) => {
    const card = await cardAccount(tx, ctx, accountId);
    const bill = (await billOfMonth(tx, ctx.companyId, card, d.billMonth, d.amountCents > 0))!;
    if (!bill) throw new AppError(`Não há fatura de ${billMonthLabel(d.billMonth)} para tirar valor.`);
    const t = today(ctx);
    const a = { date: t, reason: d.reason, amountCents: d.amountCents, label: `fatura ${billMonthLabel(d.billMonth)}` };
    await applyBillDelta(tx, bill.id, d.amountCents, { addLine: adjustmentLine(a) });
    const row = await tx.accountAdjustment.create({
      data: { companyId: ctx.companyId, accountId, kind: "FATURA", ...a, billPayableId: bill.id, createdById: ctx.userId },
    });
    await audit(tx, ctx, "cartao.ajuste_fatura", "AccountAdjustment", row.id, { accountId, fatura: d.billMonth, valor: d.amountCents, motivo: d.reason });
    return row.id;
  });
}

export async function adjustCardParcel(ctx: Ctx, accountId: string, raw: unknown) {
  assertCan(ctx, "finance.manage");
  const d = parcelAdjustSchema.parse(raw);
  return prisma.$transaction(async (tx) => {
    await cardAccount(tx, ctx, accountId);
    const s = await tx.settlement.findFirst({ where: { id: d.settlementId, companyId: ctx.companyId, accountId, reversedAt: null }, include: { payable: { select: { description: true } } } });
    if (!s?.cardBillsJson) throw new AppError("Compra no cartão não encontrada.", "NOT_FOUND");
    const refs = JSON.parse(s.cardBillsJson) as CardBillRef[];
    const idx = refs.findIndex((r) => r.payableId === d.billPayableId);
    if (idx < 0) throw new AppError("Esta parcela não está nesta fatura.");
    const prev = await tx.accountAdjustment.findMany({ where: { settlementId: s.id, billPayableId: d.billPayableId, kind: "PARCELA", reversedAt: null } });
    const current = refs[idx].cents + sum(prev.map((p) => p.amountCents));
    const delta = d.newCents - current;
    if (delta === 0) throw new AppError("O valor da parcela já é esse.");
    const label = `${s.cardInstallments > 1 ? `parcela ${s.cardStartInstallment + idx}/${s.cardInstallments}` : "compra"} · ${(s.payable?.description ?? "").slice(0, 60)}`;
    const a = { date: today(ctx), reason: d.reason, amountCents: delta, label };
    await applyBillDelta(tx, d.billPayableId, delta, { addLine: adjustmentLine(a) });
    const row = await tx.accountAdjustment.create({
      data: { companyId: ctx.companyId, accountId, kind: "PARCELA", ...a, billPayableId: d.billPayableId, settlementId: s.id, createdById: ctx.userId },
    });
    await audit(tx, ctx, "cartao.ajuste_parcela", "AccountAdjustment", row.id, { accountId, settlementId: s.id, de: current, para: d.newCents, motivo: d.reason });
    return row.id;
  });
}

/** Desfaz qualquer ajuste manual (saldo, fatura ou parcela). Fica no histórico como desfeito, com quem e por quê. */
export async function reverseAdjustment(ctx: Ctx, id: string, raw: unknown) {
  assertCan(ctx, "finance.manage");
  const { reason } = adjustReasonSchema.parse(raw);
  return prisma.$transaction(async (tx) => {
    const a = await tx.accountAdjustment.findFirst({ where: { id, companyId: ctx.companyId } });
    if (!a) throw new AppError("Ajuste não encontrado.", "NOT_FOUND");
    if (a.reversedAt) throw new AppError("Este ajuste já foi desfeito.");
    if (a.kind === "COMPRA_EDITADA" || a.kind === "COMPRA_EXCLUIDA")
      throw new AppError("Edição e exclusão de compra ficam só no histórico. Para voltar atrás, edite a compra de novo ou lance-a outra vez.");
    await undoBillAdjustmentTx(tx, ctx, a, reason);
  });
}

// ---------------------------------------------------------------------------
// Cartão: editar / excluir compra lançada à mão
// ---------------------------------------------------------------------------

async function manualPurchase(tx: Tx, ctx: Ctx, settlementId: string) {
  const s = await tx.settlement.findFirst({
    where: { id: settlementId, companyId: ctx.companyId, reversedAt: null, account: { type: "CARTAO_CREDITO" } },
    include: { payable: true },
  });
  if (!s || !s.payable) throw new AppError("Compra no cartão não encontrada.", "NOT_FOUND");
  if (s.autoKey || s.payable.sourceKey || s.payable.origin !== "MANUAL")
    throw new AppError(
      s.payable.saleId
        ? "Esta compra veio de uma venda: o valor é o custo do fornecedor. Altere pela venda, ou ajuste a parcela na fatura informando o motivo."
        : "Esta compra foi lançada pelo sistema e não pode ser editada aqui. Ajuste a parcela na fatura informando o motivo.",
    );
  return { ...s, payable: s.payable };
}

/** Editar descrição e valor total de uma compra lançada à mão: refaz as parcelas nas mesmas faturas. */
export async function editCardPurchase(ctx: Ctx, settlementId: string, raw: unknown) {
  assertCan(ctx, "finance.manage");
  const d = cardPurchaseEditSchema.parse(raw);
  return prisma.$transaction(async (tx) => {
    const s = await manualPurchase(tx, ctx, settlementId);
    if (d.amountCents === s.amountCents && d.description === s.payable.description) throw new AppError("Nada mudou.");
    await reverseSettlementTx(tx, ctx, s, `Compra editada: ${d.reason}`);
    await tx.payable.update({ where: { id: s.payable.id }, data: { description: d.description, amountCents: d.amountCents } });
    const r = await settleEntryTx(
      tx,
      ctx,
      "payable",
      s.payable.id,
      {
        date: s.date,
        amountCents: d.amountCents,
        interestCents: 0,
        discountCents: 0,
        accountId: s.accountId,
        cardInstallments: s.cardInstallments,
        cardStartInstallment: s.cardStartInstallment,
        cardFirstBillMonth: s.cardFirstBillMonth,
      },
      { viaInvoice: false },
    );
    // só registro no histórico (a compra já foi refeita): desfazer = editar de novo
    await tx.accountAdjustment.create({
      data: {
        companyId: ctx.companyId,
        accountId: s.accountId,
        kind: "COMPRA_EDITADA",
        date: today(ctx),
        amountCents: d.amountCents - s.amountCents,
        label: `${s.payable.description.slice(0, 60)}${d.description !== s.payable.description ? ` → ${d.description.slice(0, 60)}` : ""} · ${formatBRL(s.amountCents)} → ${formatBRL(d.amountCents)}`,
        settlementId: r.settlementId,
        reason: d.reason,
        createdById: ctx.userId,
      },
    });
    await audit(tx, ctx, "cartao.compra_editada", "Payable", s.payable.id, {
      antes: { description: s.payable.description, amountCents: s.amountCents },
      depois: { description: d.description, amountCents: d.amountCents },
      motivo: d.reason,
      settlementId: r.settlementId,
    });
    return r.settlementId;
  });
}

/** Excluir uma compra lançada à mão: sai das faturas e a conta fica cancelada (com motivo no histórico). */
export async function deleteCardPurchase(ctx: Ctx, settlementId: string, raw: unknown) {
  assertCan(ctx, "finance.manage");
  const { reason } = adjustReasonSchema.parse(raw);
  return prisma.$transaction(async (tx) => {
    const s = await manualPurchase(tx, ctx, settlementId);
    await reverseSettlementTx(tx, ctx, s, `Compra excluída: ${reason}`);
    await tx.payable.update({ where: { id: s.payable.id }, data: { status: "CANCELADO", cancelledAt: new Date() } });
    await tx.accountAdjustment.create({
      data: {
        companyId: ctx.companyId,
        accountId: s.accountId,
        kind: "COMPRA_EXCLUIDA",
        date: today(ctx),
        amountCents: -s.amountCents,
        label: s.payable.description.slice(0, 120),
        settlementId: s.id,
        reason,
        createdById: ctx.userId,
      },
    });
    await audit(tx, ctx, "cartao.compra_excluida", "Payable", s.payable.id, { amountCents: s.amountCents, description: s.payable.description, motivo: reason });
  });
}
