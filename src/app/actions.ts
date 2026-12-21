"use server";
/**
 * Server actions: camada fina sobre os serviços. Toda ação:
 * 1) reautentica o usuário (sessão → banco), 2) delega ao serviço, que aplica
 * autorização por permissão e escopo da empresa, 3) converte erros em mensagens seguras.
 */
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import * as fredy from "@/server/services/fredy";
import * as aiConfig from "@/server/services/ai-config";
import * as zapsign from "@/server/services/zapsign";
import { prisma } from "@/server/db";
import { headers } from "next/headers";
import { createSession, destroySession, getContext, requireContext } from "@/server/auth";
import * as admin from "@/server/services/admin";
import { burnPasswordCheck, clientIp, loginBlocked } from "@/server/services/login-guard";
import { safeNext } from "@/lib/safe-next";
import { platformLogin, createPlatformSession } from "@/server/platform";
import * as team from "@/server/services/team";
import * as ops from "@/server/services/ops";
import { toResult, AppError, type ActionResult } from "@/server/errors";
import * as sales from "@/server/services/sales";
import * as finance from "@/server/services/finance";
import * as accountDetail from "@/server/services/account-detail";
import * as clientImport from "@/server/services/client-import";
import * as monde from "@/server/services/monde";
import * as operatorImport from "@/server/services/operator-import";
import * as flights from "@/server/services/flights";
import * as flightMonitor from "@/server/services/flight-monitor";
import * as registry from "@/server/services/registry";
import * as contracts from "@/server/services/contracts";
import * as automations from "@/server/services/automations";
import * as reconciliation from "@/server/services/reconciliation";
import * as settings from "@/server/services/settings";
import * as search from "@/server/services/search";
import * as trips from "@/server/services/trips";
import * as excursions from "@/server/services/excursions";
import * as invoices from "@/server/services/invoices";
import * as catalog from "@/server/services/catalog";
import * as balcao from "@/server/services/balcao";
import { assertCan } from "@/server/context";

/** `action`: nome da server action, para o log de erro inesperado (ver toResult). */
function act<T>(action: string, fn: (ctx: Awaited<ReturnType<typeof requireContext>>) => Promise<T>, message?: string): Promise<ActionResult<T>> {
  return toResult(
    async () => {
      const ctx = await requireContext();
      const r = await fn(ctx);
      revalidatePath("/", "layout");
      return r;
    },
    message,
    action,
  );
}

// ------------------------------ Autenticação ------------------------------
export async function loginAction(_: unknown, form: FormData): Promise<{ error?: string }> {
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200);
  const password = String(form.get("password") ?? "").slice(0, 200);
  const hdr = await headers();
  const meta = { ip: clientIp(hdr), userAgent: hdr.get("user-agent") };
  if (!email || !password) return { error: "E-mail ou senha inválidos." };
  // limite de tentativas guardado no banco (vale para todas as instâncias do servidor)
  if (await loginBlocked(email, meta.ip)) return { error: "Muitas tentativas erradas. Aguarde 15 minutos e tente de novo." };
  const user = await prisma.user.findUnique({ where: { email }, include: { company: { select: { active: true } } } });
  // sempre roda o bcrypt (com conta, sem conta ou conta inativa): o tempo de resposta não revela quem existe
  const passOk = user ? await bcrypt.compare(password, user.passwordHash) : (await burnPasswordCheck(password), false);
  const ok = user && user.active && passOk;
  if (ok && !user.company.active) {
    await admin.logAccess({ companyId: user.companyId, userId: user.id, email, type: "FALHA", ...meta });
    return { error: "A conta desta agência está suspensa. Fale com o suporte Frédy." };
  }
  if (!ok && !user) {
    // Login da equipe da plataforma digitado na tela das agências: leva direto ao painel da plataforma.
    const pu = await platformLogin(email, password);
    if (pu) {
      await createPlatformSession(pu.id);
      redirect("/plataforma");
    }
  }
  if (!ok) {
    await admin.logAccess({ companyId: user?.companyId ?? null, userId: user?.id ?? null, email, type: "FALHA", ...meta });
    return { error: "E-mail ou senha inválidos." };
  }
  let next = String(form.get("next") ?? "");
  // login feito dentro do Frédy/WTS ("Apps"): lá o navegador não manda o login normal e a gestão volta para o login
  // a cada clique; dentro do quadro só a venda rápida funciona (a gestão completa abre em nova aba)
  if (form.get("embedded") === "1" && !next.startsWith("/balcao")) next = "/balcao";
  // entrando pela venda rápida (popup, inclusive embutido no WTS): guarda também o login de longa duração do popup
  await createSession(user.id, { embedded: next.startsWith("/balcao") || user.role === "ATENDENTE" });
  await admin.logAccess({ companyId: user.companyId, userId: user.id, email, type: "LOGIN", ...meta });
  // só caminhos internos (evita redirecionar para outro site)
  const safe = safeNext(next);
  // atendente só usa a venda rápida
  redirect(user.role === "ATENDENTE" && !safe.startsWith("/balcao") ? "/balcao" : safe);
}

export async function logoutAction() {
  const ctx = await getContext();
  if (ctx) {
    const hdr = await headers();
    await admin.logAccess({ companyId: ctx.companyId, userId: ctx.userId, email: ctx.userName, type: "LOGOUT", ip: hdr.get("x-forwarded-for")?.split(",")[0] ?? null, userAgent: hdr.get("user-agent") });
  }
  await destroySession();
  redirect("/login");
}

/** Entrega logo após a resposta os eventos gerados (ex.: venda confirmada → card ganho no Frédy). */
function dispatchSoon(companyId: string) {
  after(() => automations.dispatchPendingEvents(companyId).catch((e) => console.error("dispatch", e)));
}

// ------------------------------ Vendas ------------------------------
export const createSaleAction = async (input: unknown, opts?: { fredyCardId?: string | null; balcaoFlowId?: string | null; importRef?: string | null }) =>
  act("createSaleAction", async (ctx) => {
    dispatchSoon(ctx.companyId);
    // venda conferida a partir de uma reserva de operadora: mesmo createSale, com a origem gravada (não duplica)
    if (opts?.importRef) return operatorImport.createSaleFromImport(ctx, input, opts.importRef);
    // venda feita pela tela do vendedor a partir de um card: fica ligada ao card (a confirmação atualiza o card)
    const link = opts?.fredyCardId ? await fredy.assertCardAvailable(ctx, opts.fredyCardId) : null;
    const sale = await sales.createSale(ctx, input, link?.meta);
    if (link?.contactId) await prisma.client.updateMany({ where: { companyId: ctx.companyId, fredyContactId: null, sales: { some: { id: sale.id } } }, data: { fredyContactId: link.contactId } });
    if (opts?.balcaoFlowId) await balcao.attachSale(ctx, opts.balcaoFlowId, sale.id);
    return sale;
  }, "Venda registrada.");
export const updateSaleAction = async (id: string, input: unknown) => act("updateSaleAction", (ctx) => (dispatchSoon(ctx.companyId), sales.updateSale(ctx, id, input)), "Venda atualizada.");
export const cancelSaleAction = async (id: string, reason: string, opts?: { reverseCardCharges?: boolean }) =>
  act("cancelSaleAction", (ctx) => sales.cancelSale(ctx, id, reason, { reverseCardCharges: !!opts?.reverseCardCharges }), "Venda cancelada.");
export const duplicateSaleAction = async (id: string) => act("duplicateSaleAction", (ctx) => sales.duplicateSale(ctx, id), "Venda duplicada como rascunho.");
export const paySupplierAction = async (saleId: string, input: unknown) =>
  act("paySupplierAction", (ctx) => (dispatchSoon(ctx.companyId), sales.paySupplier(ctx, saleId, input)), "Pagamento ao fornecedor registrado.");
export const updateReservationAction = async (id: string, data: { status: string; locator: string | null; notes: string | null }) =>
  act("updateReservationAction", async (ctx) => {
    const r = await prisma.reservation.findFirst({ where: { id, companyId: ctx.companyId, sale: sales.saleScope(ctx) }, include: { sale: { select: { sellerId: true } } } });
    if (!r) throw new AppError("Reserva não encontrada.");
    if (r.sale.sellerId !== ctx.userId && !ctx.permissions.has("sales.edit_all")) throw new AppError("Só o vendedor da venda ou quem edita todas as vendas pode mudar a reserva.", "FORBIDDEN");
    if (!["PENDENTE", "CONFIRMADA", "CANCELADA"].includes(data.status)) throw new AppError("Status inválido.");
    await prisma.reservation.update({ where: { id }, data: { status: data.status, locator: data.locator?.slice(0, 60) || null, notes: data.notes?.slice(0, 1000) || null } });
  }, "Reserva atualizada.");

// ------------------------------ Voos (Central da Viagem) ------------------------------
export const saveFlightAction = async (saleId: string, id: string | null, input: unknown) => act("saveFlightAction", (ctx) => flights.saveFlight(ctx, saleId, id, input), "Voo salvo.");
export const deleteFlightAction = async (saleId: string, id: string) => act("deleteFlightAction", (ctx) => flights.deleteFlight(ctx, saleId, id), "Voo excluído.");
export const checkFlightsNowAction = async () => act("checkFlightsNowAction", (ctx) => flightMonitor.checkNow(ctx));
export const resolveFlightAlertAction = async (id: string) => act("resolveFlightAlertAction", (ctx) => flightMonitor.resolveFlightAlert(ctx, id), "Alerta resolvido.");

// ------------------------------ Clientes e fornecedores ------------------------------
export const searchClientsAction = async (q: string) => act("searchClientsAction", (ctx) => registry.searchClients(ctx, q));
export const saveClientAction = async (id: string | null, input: unknown) => act("saveClientAction", (ctx) => registry.saveClient(ctx, id, input), "Cliente salvo.");
export const archiveClientAction = async (id: string, archived: boolean) => act("archiveClientAction", (ctx) => registry.archiveClient(ctx, id, archived), archived ? "Cliente arquivado." : "Cliente reativado.");
export const saveSupplierAction = async (id: string | null, input: unknown) => act("saveSupplierAction", (ctx) => registry.saveSupplier(ctx, id, input), "Fornecedor salvo.");
export const archiveSupplierAction = async (id: string) => act("archiveSupplierAction", (ctx) => registry.archiveSupplier(ctx, id), "Fornecedor arquivado.");

// ------------------------------ Financeiro ------------------------------
type Kind = "receivable" | "payable";
export const getEntryAction = async (kind: Kind, id: string) => act("getEntryAction", (ctx) => finance.getEntry(ctx, kind, id));
/** Só leitura: não revalida a página (o painel de detalhe abre sem recarregar o fluxo). */
export const cashflowDetailAction = async (input: unknown) => toResult(async () => finance.cashflowDetail(await requireContext(), input), undefined, "cashflowDetailAction");
export const createReceivableAction = async (input: unknown) => act("createReceivableAction", (ctx) => finance.createManualReceivable(ctx, input), "Conta a receber criada.");
export const createPayableAction = async (input: unknown) => act("createPayableAction", (ctx) => finance.createManualPayable(ctx, input), "Conta a pagar criada.");
export const updateEntryAction = async (kind: Kind, id: string, input: unknown) => act("updateEntryAction", (ctx) => finance.updateEntry(ctx, kind, id, input), "Lançamento atualizado.");
export const cancelEntryAction = async (kind: Kind, id: string) => act("cancelEntryAction", (ctx) => finance.cancelEntry(ctx, kind, id), "Lançamento cancelado.");
export const settleEntryAction = async (kind: Kind, id: string, input: unknown) => act("settleEntryAction", (ctx) => (dispatchSoon(ctx.companyId), finance.settleEntry(ctx, kind, id, input)), "Baixa registrada.");
export const linkPayableToCardAction = async (id: string, input: unknown) => act("linkPayableToCardAction", (ctx) => finance.linkPayableToCard(ctx, id, input), "Conta ligada ao cartão.");
export const reverseSettlementAction = async (id: string, reason: string) => act("reverseSettlementAction", (ctx) => finance.reverseSettlement(ctx, id, reason), "Baixa estornada.");
export const changeSettlementDateAction = async (id: string, input: unknown) => act("changeSettlementDateAction", (ctx) => finance.changeSettlementDate(ctx, id, input), "Data da baixa alterada.");
export const saveAccountAction = async (id: string | null, input: unknown) => act("saveAccountAction", (ctx) => finance.saveAccount(ctx, id, input), "Conta salva.");
export const setAccountActiveAction = async (id: string, active: boolean) => act("setAccountActiveAction", (ctx) => finance.setAccountActive(ctx, id, active), "Conta atualizada.");
export const createTransferAction = async (input: unknown) => act("createTransferAction", (ctx) => finance.createTransfer(ctx, input), "Transferência registrada.");
export const reverseTransferAction = async (id: string) => act("reverseTransferAction", (ctx) => finance.reverseTransfer(ctx, id), "Transferência estornada.");
// Contas e saldos → página da conta: ajustes manuais (sempre com motivo) e compras no cartão
export const adjustBalanceAction = async (accountId: string, input: unknown) => act("adjustBalanceAction", (ctx) => accountDetail.adjustBalance(ctx, accountId, input), "Saldo ajustado.");
export const adjustCardBillAction = async (accountId: string, input: unknown) => act("adjustCardBillAction", (ctx) => accountDetail.adjustCardBill(ctx, accountId, input), "Fatura ajustada.");
export const adjustCardParcelAction = async (accountId: string, input: unknown) => act("adjustCardParcelAction", (ctx) => accountDetail.adjustCardParcel(ctx, accountId, input), "Parcela ajustada.");
export const reverseAdjustmentAction = async (id: string, input: unknown) => act("reverseAdjustmentAction", (ctx) => accountDetail.reverseAdjustment(ctx, id, input), "Ajuste desfeito.");
export const editCardPurchaseAction = async (settlementId: string, input: unknown) => act("editCardPurchaseAction", (ctx) => accountDetail.editCardPurchase(ctx, settlementId, input), "Compra atualizada.");
export const deleteCardPurchaseAction = async (settlementId: string, input: unknown) => act("deleteCardPurchaseAction", (ctx) => accountDetail.deleteCardPurchase(ctx, settlementId, input), "Compra excluída.");
export const importStatementAction = async (accountId: string, csv: string) => act("importStatementAction", (ctx) => reconciliation.importStatement(ctx, accountId, csv));
export const matchStatementAction = async (lineId: string, settlementId: string) => act("matchStatementAction", (ctx) => reconciliation.matchStatementLine(ctx, lineId, settlementId), "Lançamento conciliado.");
export const setStatementStatusAction = async (lineId: string, status: "IGNORADO" | "PENDENTE") => act("setStatementStatusAction", (ctx) => reconciliation.setStatementLineStatus(ctx, lineId, status));

// ------------------------------ Contratos ------------------------------
export const refreshContractAction = async (id: string) => act("refreshContractAction", (ctx) => contracts.refreshContract(ctx, id), "Prévia atualizada com os dados atuais.");
export const issueContractAction = async (id: string) => act("issueContractAction", (ctx) => contracts.issueContract(ctx, id), "Contrato emitido.");
export const cancelContractAction = async (id: string) => act("cancelContractAction", (ctx) => contracts.cancelContract(ctx, id), "Contrato cancelado.");
export const reopenContractAction = async (id: string) => act("reopenContractAction", (ctx) => contracts.reopenContract(ctx, id), "Contrato reaberto para nova versão.");
export const generateTripContractAction = async (tripId: string) => act("generateTripContractAction", (ctx) => contracts.generateTripContract(ctx, tripId), "Contrato da viagem gerado. Confira a prévia e emita.");
export const splitTripContractAction = async (id: string) => act("splitTripContractAction", (ctx) => contracts.splitTripContract(ctx, id), "Contrato separado por venda.");
export const saveTemplateAction = async (id: string | null, input: unknown) => act("saveTemplateAction", (ctx) => contracts.saveTemplate(ctx, id, input), "Modelo salvo.");
export const createSuggestedTemplatesAction = async () => act("createSuggestedTemplatesAction", (ctx) => contracts.createSuggestedTemplates(ctx), "Modelo Recibo + Contrato criado. Revise o texto com o jurídico da agência.");
export const enableReciboContratoAction = async (input: unknown) => act("enableReciboContratoAction", (ctx) => contracts.enableReciboContrato(ctx, input), "Pronto! O Recibo + Contrato está ativo. Os contratos ainda não emitidos passam para o formato novo quando você abrir cada um.");
export const saveContractOverridesAction = async (id: string, input: unknown) => act("saveContractOverridesAction", (ctx) => contracts.saveContractOverrides(ctx, id, input), "Texto desta venda ajustado. Confira a prévia e emita de novo.");
export const resetContractOverridesAction = async (id: string) => act("resetContractOverridesAction", (ctx) => contracts.resetContractOverrides(ctx, id), "Contrato voltou ao modelo da agência.");
export const deleteClientDocumentAction = async (id: string) => act("deleteClientDocumentAction", (ctx) => finance.deleteClientDocument(ctx, id), "Documento removido.");
export const prepareContractAction = async (saleId: string) =>
  act("prepareContractAction", async (ctx) => {
    assertCan(ctx, "contracts.manage");
    const sale = await prisma.sale.findFirst({ where: { id: saleId, ...sales.saleScope(ctx), status: { in: ["CONFIRMADA", "CONCLUIDA"] } } });
    if (!sale) throw new AppError("Venda não encontrada ou não confirmada.");
    // pedido na mão: funciona mesmo com a automação "contrato ao confirmar" desligada
    await prisma.$transaction((tx) => contracts.prepareContractForSale(tx, ctx.companyId, saleId, { force: true, ctx }));
  }, "Contrato preparado.");

// ------------------------------ Venda rápida (atendimento) ------------------------------
export const startBalcaoFlowAction = async (clientId: string, card: string | null) => act("startBalcaoFlowAction", (ctx) => balcao.startFlow(ctx, { clientId, card }));
export const markBalcaoFlowAction = async (id: string, mark: string) =>
  act("markBalcaoFlowAction", (ctx) => {
    if (!["data", "docs", "sent", "finish"].includes(mark)) throw new AppError("Etapa inválida.");
    return balcao.markFlow(ctx, id, mark as balcao.FlowMark);
  });
export const attachBalcaoSaleAction = async (id: string, saleId: string) => act("attachBalcaoSaleAction", (ctx) => balcao.attachSale(ctx, id, saleId), "Venda ligada ao atendimento.");
export const sendBalcaoContractAction = async (id: string) => act("sendBalcaoContractAction", (ctx) => balcao.sendContractViaFredy(ctx, id), "Contrato enviado na conversa do cliente no Frédy.");
export const discardBalcaoFlowAction = async (id: string) => act("discardBalcaoFlowAction", (ctx) => balcao.discardFlow(ctx, id), "Atendimento removido da lista.");

// ------------------------------ Automações ------------------------------
export const setAutomationAction = async (key: string, enabled: boolean) => act("setAutomationAction", (ctx) => automations.setAutomationEnabled(ctx, key, enabled), enabled ? "Automação ativada." : "Automação desativada.");
export const runAutomationsAction = async () =>
  act("runAutomationsAction", async (ctx) => {
    assertCan(ctx, "automations.manage");
    return automations.runScheduledAutomations(ctx.companyId);
  });

// ------------------------------ Configurações ------------------------------
export const updateCompanyAction = async (input: unknown) => act("updateCompanyAction", (ctx) => settings.updateCompany(ctx, input), "Configurações salvas.");
export const setRolePermissionAction = async (role: string, permission: string, allowed: boolean) => act("setRolePermissionAction", (ctx) => settings.setRolePermission(ctx, role, permission, allowed), "Permissão atualizada.");
export const saveUserAction = async (id: string | null, input: unknown) => act("saveUserAction", (ctx) => settings.saveUser(ctx, id, input), "Usuário salvo.");
export const rotateApiKeyAction = async () => act("rotateApiKeyAction", (ctx) => settings.rotateApiKey(ctx));

// ------------------------------ Busca global ------------------------------
export const globalSearchAction = async (q: string) => toResult(async () => search.globalSearch(await requireContext(), q), undefined, "globalSearchAction");

// ------------------------------ Vendas: ajustes, viagens e excursões ------------------------------
export const registerRefundAction = async (saleId: string, input: unknown) => act("registerRefundAction", (ctx) => sales.registerRefund(ctx, saleId, input), "Lançamento registrado no financeiro.");
export const tripOptionsAction = async (clientId: string) => toResult(async () => trips.tripOptionsForClient(await requireContext(), clientId), undefined, "tripOptionsAction");
export const createTripAction = async (input: unknown) => act("createTripAction", (ctx) => trips.createTrip(ctx, input), "Viagem criada.");
export const updateTripAction = async (id: string, input: unknown) => act("updateTripAction", (ctx) => trips.updateTrip(ctx, id, input), "Viagem atualizada.");
export const setTripCancelledAction = async (id: string, cancelled: boolean) => act("setTripCancelledAction", (ctx) => trips.setTripCancelled(ctx, id, cancelled), cancelled ? "Viagem cancelada." : "Viagem reativada.");
export const linkSaleToTripAction = async (tripId: string | null, saleId: string) => act("linkSaleToTripAction", (ctx) => trips.linkSaleToTrip(ctx, tripId, saleId), tripId ? "Venda vinculada à viagem." : "Venda desvinculada da viagem.");
export const saveExcursionAction = async (id: string | null, input: unknown) => act("saveExcursionAction", (ctx) => excursions.saveExcursion(ctx, id, input), "Excursão salva.");
export const addExcursionCostAction = async (id: string, input: unknown) => act("addExcursionCostAction", (ctx) => excursions.addExcursionCost(ctx, id, input), "Custo lançado em contas a pagar.");
export const updatePassengerRoomAction = async (passengerId: string, input: unknown) => act("updatePassengerRoomAction", (ctx) => excursions.updatePassengerRoom(ctx, passengerId, input), "Passageiro atualizado.");

// ------------------------------ Faturas de fornecedor ------------------------------
export const createInvoiceAction = async (input: unknown) => act("createInvoiceAction", (ctx) => invoices.createInvoice(ctx, input), "Fatura registrada.");
export const addInvoiceItemsAction = async (id: string, payableIds: string[]) => act("addInvoiceItemsAction", (ctx) => invoices.addPayablesToInvoice(ctx, id, payableIds), "Lançamentos vinculados à fatura.");
export const removeInvoiceItemAction = async (id: string, payableId: string) => act("removeInvoiceItemAction", (ctx) => invoices.removePayableFromInvoice(ctx, id, payableId), "Lançamento removido da fatura.");
export const registerInvoiceDifferenceAction = async (id: string, reason: string) => act("registerInvoiceDifferenceAction", (ctx) => invoices.registerInvoiceDifference(ctx, id, reason), "Diferença registrada na fatura.");
export const checkInvoiceAction = async (id: string) => act("checkInvoiceAction", (ctx) => invoices.checkInvoice(ctx, id), "Fatura conferida.");
export const reopenInvoiceAction = async (id: string) => act("reopenInvoiceAction", (ctx) => invoices.reopenInvoice(ctx, id), "Fatura reaberta para conferência.");
export const payInvoiceAction = async (id: string, input: unknown) => act("payInvoiceAction", (ctx) => invoices.payInvoice(ctx, id, input), "Pagamento da fatura registrado.");
export const cancelInvoiceAction = async (id: string) => act("cancelInvoiceAction", (ctx) => invoices.cancelInvoice(ctx, id), "Fatura cancelada.");

// ------------------------------ Cadastros auxiliares ------------------------------
export const saveCostCenterAction = async (id: string | null, input: unknown) => act("saveCostCenterAction", (ctx) => catalog.saveCostCenter(ctx, id, input), "Centro de custo salvo.");
export const saveCommissionRuleAction = async (id: string | null, input: unknown) => act("saveCommissionRuleAction", (ctx) => catalog.saveCommissionRule(ctx, id, input), "Regra salva.");
export const deleteCommissionRuleAction = async (id: string) => act("deleteCommissionRuleAction", (ctx) => catalog.deleteCommissionRule(ctx, id), "Regra excluída.");

// ------------------------------ Equipe ------------------------------
export const saveGoalAction = async (input: unknown) => act("saveGoalAction", (ctx) => team.saveGoal(ctx, input), "Meta salva.");
export const saveTaskAction = async (id: string | null, input: unknown) => act("saveTaskAction", (ctx) => team.saveTask(ctx, id, input), "Tarefa salva.");
export const setTaskStatusAction = async (id: string, status: string) => act("setTaskStatusAction", (ctx) => team.setTaskStatus(ctx, id, status));

// ------------------------------ Créditos, conferência e solicitações ------------------------------
export const createCreditAction = async (input: unknown) => act("createCreditAction", (ctx) => ops.createCredit(ctx, input), "Crédito lançado.");
export const consumeCreditAction = async (id: string, saleId: string) => act("consumeCreditAction", (ctx) => ops.consumeCredit(ctx, id, saleId), "Crédito utilizado na venda.");
export const cancelCreditAction = async (id: string) => act("cancelCreditAction", (ctx) => ops.cancelCredit(ctx, id), "Crédito cancelado.");
export const creditSalesOptionsAction = async (clientId: string) => toResult(async () => ops.creditSalesOptions(await requireContext(), clientId), undefined, "creditSalesOptionsAction");
export const setSaleReviewedAction = async (saleId: string, reviewed: boolean) => act("setSaleReviewedAction", (ctx) => ops.setSaleReviewed(ctx, saleId, reviewed), reviewed ? "Venda conferida." : "Conferência desfeita.");
export const requestSaleEditAction = async (saleId: string, reason: string) => act("requestSaleEditAction", (ctx) => ops.requestSaleEdit(ctx, saleId, reason), "Solicitação enviada ao financeiro.");
export const reviewEditRequestAction = async (id: string, approve: boolean, note?: string) => act("reviewEditRequestAction", (ctx) => ops.reviewEditRequest(ctx, id, approve, note), approve ? "Edição liberada." : "Solicitação rejeitada.");
export const createAgencyTransferAction = async (input: unknown) => act("createAgencyTransferAction", (ctx) => ops.createAgencyTransfer(ctx, input), "Repasse registrado no financeiro.");

// ------------------------------ Administração ------------------------------
export const saveExpenseCategoryAction = async (id: string | null, input: unknown) => act("saveExpenseCategoryAction", (ctx) => admin.saveExpenseCategory(ctx, id, input), "Categoria salva.");
export const saveCardFeeAction = async (id: string | null, input: unknown) => act("saveCardFeeAction", (ctx) => admin.saveCardFee(ctx, id, input), "Taxa salva.");
export const updateCompanyProfileAction = async (input: unknown) => act("updateCompanyProfileAction", (ctx) => admin.updateCompanyProfile(ctx, input), "Dados da agência salvos.");
export const updateMeAction = async (input: unknown) => act("updateMeAction", (ctx) => admin.updateMe(ctx, input), "Dados atualizados.");
export const changePasswordAction = async (input: unknown) =>
  act("changePasswordAction", async (ctx) => {
    await admin.changePassword(ctx, input);
    // a troca de senha derruba as outras sessões; esta continua com um login novo
    await createSession(ctx.userId, { embedded: !!ctx.viaEmbed });
  }, "Senha alterada. As outras sessões abertas foram encerradas.");

// ------------------------------ Integração Frédy CRM ------------------------------
export const connectFredyAction = async (token: string) => act("connectFredyAction", (ctx) => fredy.connectFredy(ctx, token), "Frédy conectado.");
export const listFredyPanelsAction = async () => act("listFredyPanelsAction", (ctx) => fredy.listFredyPanels(ctx));
export const getFredyPanelSetupAction = async (panelId: string) => act("getFredyPanelSetupAction", (ctx) => fredy.getFredyPanelSetup(ctx, panelId));
export const saveFredyMappingAction = async (input: unknown) => act("saveFredyMappingAction", (ctx) => fredy.saveFredyMapping(ctx, input));
export const testFredyAction = async () => act("testFredyAction", (ctx) => fredy.testFredyConnection(ctx));
export const registerFredyWebhookAction = async () => act("registerFredyWebhookAction", async (ctx) => (assertCan(ctx, "settings.manage"), fredy.registerFredyWebhook(ctx.companyId)));
export const disconnectFredyAction = async () => act("disconnectFredyAction", (ctx) => fredy.disconnectFredy(ctx), "Frédy desconectado.");

// ------------------------------ IA da agência (leitura de prints) ------------------------------
export const saveAiConfigAction = async (input: { provider: string; key?: string | null; model?: string | null }) =>
  act("saveAiConfigAction", (ctx) => aiConfig.saveAiConfig(ctx, { provider: String(input?.provider ?? ""), key: typeof input?.key === "string" ? input.key.slice(0, 300) : null, model: typeof input?.model === "string" ? input.model.slice(0, 80) : null }), "Chave da IA salva e conferida.");
export const removeAiConfigAction = async () => act("removeAiConfigAction", (ctx) => aiConfig.removeAiConfig(ctx), "Leitura por IA desligada.");

// ------------------------------ Assinatura online (ZapSign) ------------------------------
export const sendContractToSignatureAction = async (id: string, input: unknown) =>
  act("sendContractToSignatureAction", (ctx) => (dispatchSoon(ctx.companyId), zapsign.sendContractToZapSign(ctx, id, input)), "Contrato enviado para assinatura.");
export const checkContractSignatureAction = async (id: string) => act("checkContractSignatureAction", (ctx) => (dispatchSoon(ctx.companyId), zapsign.checkContractSignature(ctx, id)));

// ------------------------------ Importação de clientes (planilha e Monde) ------------------------------
export const importClientsCsvAction = async (csv: string) => act("importClientsCsvAction", (ctx) => clientImport.importClientsCsv(ctx, csv));
export const importClientRowsAction = async (input: { header: string[]; rows: string[][]; firstLine: number; last: boolean }) => act("importClientRowsAction", (ctx) => clientImport.importClientRows(ctx, input));
export const connectMondeAction = async (input: { token: string }) => act("connectMondeAction", (ctx) => monde.connectMonde(ctx, input), "Monde conectado.");
export const disconnectMondeAction = async () => act("disconnectMondeAction", (ctx) => monde.disconnectMonde(ctx), "Monde desconectado.");
export const restartMondeImportAction = async () => act("restartMondeImportAction", (ctx) => monde.restartMondeImport(ctx));
export const importMondeBatchAction = async () => act("importMondeBatchAction", (ctx) => monde.importMondeBatch(ctx));
export const restartMondeSalesImportAction = async () => act("restartMondeSalesImportAction", (ctx) => monde.restartMondeSalesImport(ctx));
export const importMondeSalesBatchAction = async () => act("importMondeSalesBatchAction", (ctx) => monde.importMondeSalesBatch(ctx));
export const syncMondeExtrasBatchAction = async (afterId: string | null) => act("syncMondeExtrasBatchAction", (ctx) => monde.syncMondeExtrasBatch(ctx, { afterId }));
export const enableMondeWebhookAction = async () => act("enableMondeWebhookAction", (ctx) => monde.enableMondeWebhook(ctx), "Atualização automática ligada.");
export const disableMondeWebhookAction = async () => act("disableMondeWebhookAction", (ctx) => monde.disableMondeWebhook(ctx), "Atualização automática desligada.");

// ------------------------------ Importação de reservas das operadoras ------------------------------
export const saveOperatorConnectionAction = async (input: operatorImport.SaveConnectionInput) => act("saveOperatorConnectionAction", (ctx) => operatorImport.saveOperatorConnection(ctx, input), "Operadora salva. Use “Testar conexão” para conferir.");
export const removeOperatorConnectionAction = async (operatorKey: string) => act("removeOperatorConnectionAction", (ctx) => operatorImport.removeOperatorConnection(ctx, operatorKey), "Conexão removida.");
export const testOperatorConnectionAction = async (operatorKey: string) => act("testOperatorConnectionAction", (ctx) => operatorImport.testOperatorConnection(ctx, operatorKey));
export const searchOperatorAction = async (input: operatorImport.SearchInput) => act("searchOperatorAction", (ctx) => operatorImport.searchOperator(ctx, input));
export const createClientFromBookingAction = async (source: string, externalId: string) => act("createClientFromBookingAction", (ctx) => operatorImport.createClientFromBooking(ctx, source, externalId), "Cliente pronto para a venda.");
export const importFromMondeAction = async (mondeId: string) => act("importFromMondeAction", (ctx) => operatorImport.importFromMonde(ctx, mondeId));
export const sendTestWebhookAction = async () => act("sendTestWebhookAction", (ctx) => automations.sendTestWebhook(ctx), "Evento de teste enviado ao webhook.");
