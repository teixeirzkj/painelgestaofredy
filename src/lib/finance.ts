/**
 * Regras financeiras de uma venda turística (funções puras, sem banco — cobertas por testes).
 *
 * Valores por produto (todos em centavos):
 *   price   valor da tarifa/produto vendido ao cliente
 *   rav/du  taxas RAV e DU cobradas do cliente — receita da agência
 *   cost    custo/repasse ao fornecedor (INTERMEDIACAO e REVENDA)
 *   supplierCommission  comissão paga pelo fornecedor (modelo COMISSAO)
 *   over    incentivo pago pelo fornecedor — receita da agência. Com overSource = "CLIENTE", é o over cobrado do
 *           cliente "por fora" e pago à agência (Pix etc.): nos modelos Intermediação/Revenda ele JÁ ESTÁ dentro do
 *           valor vendido (não soma de novo na receita, não vira a receber do fornecedor); no modelo Comissão (o cliente
 *           paga o produto ao fornecedor) é um valor a mais que o cliente paga à agência (entra no cobrado pela agência).
 *   cardFee taxa CC RAV/DU: quando o cliente paga direto ao fornecedor no cartão, o fornecedor
 *           retém essa taxa do repasse à agência (só no modelo COMISSAO e nunca maior que RAV+DU)
 *   clientDirect  MISTO ("os dois"): num item INTERMEDIACAO/REVENDA, a parte do valor que o cliente
 *           paga direto ao fornecedor (ex.: cartão no sistema da operadora). O resto o cliente paga à agência.
 *
 * Definições usadas em todo o sistema:
 * - Faturamento comercial (grossCents) = Σ(price + rav + du) + taxas de serviço − descontos
 *   (total vendido, independentemente de quem recebe o dinheiro).
 * - Valor cobrado pela agência (clientPayableCents): parte paga à agência (exclui itens COMISSAO,
 *   pagos diretamente ao fornecedor, e a parte clientDirect dos itens mistos).
 * - Custos / repasses (costCents): devidos a fornecedores (INTERMEDIACAO e REVENDA). É o custo cheio do
 *   produto, para a margem; o que a agência DE FATO repassa (depois do que o cliente pagou direto) é o saldo.
 * - Receita própria da agência (agencyRevenueCents), por produto:
 *     INTERMEDIACAO → price − cost + rav + du + over   (o repasse não é receita)
 *     REVENDA       → price + rav + du + over          (receita bruta; cost = custo do produto vendido)
 *     COMISSAO      → comissão + over + rav + du − cardFee
 *   + taxas de serviço − descontos.
 *   Over pago pelo cliente (overSource = CLIENTE): na Intermediação/Revenda já está no valor vendido, então sai do
 *   "+ over" acima (não duplica) e não vira conta a receber do fornecedor; no modelo Comissão continua somando na
 *   receita, mas é cobrado do cliente pela agência (entra no clientPayable e no faturamento) e não no repasse do fornecedor.
 * - MISTO: receita, lucro e margem NÃO mudam com clientDirect (as funções de receita não o usam). Dividir
 *   quem recebe o dinheiro só reparte o caixa: o cliente paga parte à agência e parte ao fornecedor, e o
 *   repasse da agência ao fornecedor cai na mesma medida. Se o cliente pagar ao fornecedor mais que o custo,
 *   a diferença vira saldo a receber do fornecedor (comissão/devolução).
 * - Lucro bruto = Σ margem dos produtos + taxas de serviço − descontos
 *                 − comissão do intermediário − comissão do vendedor
 *   (margem do produto = receita do produto, exceto em REVENDA, onde se desconta o custo).
 * - Margem (marginBps) = lucro bruto ÷ faturamento comercial.
 * - Comissão percentual do vendedor incide sobre o lucro antes da comissão do vendedor.
 */

import { applyBps, formatBRL, ratioBps, sum } from "./money";
import type { CommercialModel, OverSource, SupplierPayment } from "./constants";
import { canSplit, type ClientPay } from "./client-pay";
import { normalizeSupplierPart, supplierPartsIssues, type SupplierPart } from "./supplier-parts";

export type SaleItemInput = {
  commercialModel: CommercialModel;
  priceCents: number;
  costCents: number;
  supplierCommissionCents: number;
  ravCents?: number;
  duCents?: number;
  overCents?: number;
  /** Como o over foi recebido: FORNECEDOR (padrão, repasse) ou CLIENTE (pago pelo cliente à agência). */
  overSource?: OverSource | string | null;
  cardFeeCents?: number;
  /** MISTO: parte do valor que o cliente paga direto ao fornecedor (0 = modo normal). */
  clientDirectCents?: number;
  /** Valor realmente pago ao fornecedor (null/undefined = não informado = usa o previsto). */
  supplierPaidCents?: number | null;
  /** Como a agência paga o fornecedor; DIVIDIDO = em mais de uma forma (supplierParts). */
  supplierPayment?: string | null;
  supplierParts?: SupplierPart[];
};

export type SaleTotals = {
  grossCents: number;
  clientPayableCents: number;
  costCents: number;
  agencyRevenueCents: number;
  intermediaryCommissionCents: number;
  sellerCommissionCents: number;
  grossProfitCents: number;
  supplierBonusCents: number;
  supplierReceivableCents: number;
  /** Over repassado pelo fornecedor (vira conta a receber dele). */
  overSupplierCents: number;
  /** Over pago pelo cliente à agência (já está no valor cobrado do cliente; não vira a receber do fornecedor). */
  overClientCents: number;
  marginBps: number;
};
export type SellerCommissionRule =
  | { mode: "VALOR"; amountCents: number }
  | { mode: "PERCENTUAL"; bps: number }; // % sobre o lucro antes da comissão do vendedor

const v = (n: number | undefined) => n ?? 0;

/** O over deste produto foi pago pelo cliente à agência (e não repassado pelo fornecedor)? */
export function overFromClient(i: SaleItemInput): boolean {
  return i.overSource === "CLIENTE" && v(i.overCents) > 0;
}

/** Over repassado pelo fornecedor (gera conta a receber "Over <fornecedor>"). */
export function itemOverFromSupplier(i: SaleItemInput): number {
  return overFromClient(i) ? 0 : v(i.overCents);
}

/** Over pago pelo cliente à agência (para relatório; não gera conta a receber do fornecedor). */
export function itemOverFromClient(i: SaleItemInput): number {
  return overFromClient(i) ? v(i.overCents) : 0;
}

/**
 * Over pago pelo cliente que é um valor A MAIS do que o produto: só no modelo Comissão, em que o produto é pago ao
 * fornecedor e o over vai para a agência. Nos demais modelos o over do cliente já está dentro do valor vendido.
 */
export function itemClientOverExtra(i: SaleItemInput): number {
  return i.commercialModel === "COMISSAO" ? itemOverFromClient(i) : 0;
}

/** Valor cobrado do cliente pelo produto (tarifa + taxas RAV/DU). */
export function itemCharge(i: SaleItemInput): number {
  return i.priceCents + v(i.ravCents) + v(i.duCents);
}

/** MISTO: parte do valor cobrado que o cliente paga direto ao fornecedor (0 em item que não é misto; nunca passa do cobrado). */
export function itemClientDirect(i: SaleItemInput): number {
  if (i.commercialModel === "COMISSAO") return 0;
  return Math.min(Math.max(v(i.clientDirectCents), 0), itemCharge(i));
}

/** Quanto a agência ainda repassa ao fornecedor neste produto (custo − o que o cliente já pagou direto; nunca < 0). */
export function agencyPayableToSupplier(i: SaleItemInput): number {
  if (i.commercialModel === "COMISSAO") return 0;
  return Math.max(0, i.costCents - itemClientDirect(i));
}

/** MISTO: se o cliente pagou ao fornecedor mais que o custo, a diferença volta à agência (saldo/comissão a receber). */
export function supplierDirectSurplus(i: SaleItemInput): number {
  if (i.commercialModel === "COMISSAO") return 0;
  return Math.max(0, itemClientDirect(i) - i.costCents);
}

/** Valor informado como pago ao fornecedor. Só vale quando a agência paga algo (não-Comissão e previsto > 0); senão, null. */
export function itemSupplierPaid(i: SaleItemInput): number | null {
  if (i.commercialModel === "COMISSAO") return null;
  if (agencyPayableToSupplier(i) <= 0) return null;
  if (i.supplierPaidCents == null) return null;
  return Math.max(0, i.supplierPaidCents);
}

/** Conta a pagar do fornecedor neste produto: o valor informado como pago, ou o previsto quando não há. */
export function supplierPayableAmount(i: SaleItemInput): number {
  return itemSupplierPaid(i) ?? agencyPayableToSupplier(i);
}

/** Bonificação do fornecedor: a agência pagou menos que o previsto; a diferença é receita/lucro extra (o custo não muda). */
export function supplierBonusCents(i: SaleItemInput): number {
  const paid = itemSupplierPaid(i);
  return paid == null ? 0 : Math.max(0, agencyPayableToSupplier(i) - paid);
}

/** A agência pagou mais que o previsto: a diferença vira a receber do fornecedor (não muda o lucro). */
export function supplierOverpayCents(i: SaleItemInput): number {
  const paid = itemSupplierPaid(i);
  return paid == null ? 0 : Math.max(0, paid - agencyPayableToSupplier(i));
}

/** Total a receber do fornecedor neste produto: saldo do misto (cliente pagou a mais) + pagamento a mais da agência (mutuamente exclusivos). */
export function supplierReceivableCents(i: SaleItemInput): number {
  return supplierDirectSurplus(i) + supplierOverpayCents(i);
}

/**
 * Taxas e incentivos que são receita da agência em qualquer modelo. O over pago pelo cliente só entra quando é um
 * valor a mais (modelo Comissão); na Intermediação/Revenda ele já está no valor vendido e somá-lo de novo duplicaria.
 */
function itemFees(i: SaleItemInput): number {
  return v(i.ravCents) + v(i.duCents) + itemOverFromSupplier(i) + itemClientOverExtra(i);
}

export function itemRevenue(i: SaleItemInput): number {
  return itemRevenueBase(i) + supplierBonusCents(i);
}

/** Receita do produto sem a bonificação do fornecedor (base dos modelos comerciais). */
function itemRevenueBase(i: SaleItemInput): number {
  switch (i.commercialModel) {
    case "INTERMEDIACAO":
      return i.priceCents - i.costCents + itemFees(i);
    case "REVENDA":
      return i.priceCents + itemFees(i);
    case "COMISSAO":
      return i.supplierCommissionCents + itemFees(i) - v(i.cardFeeCents);
  }
}

export function itemMargin(i: SaleItemInput): number {
  return i.commercialModel === "REVENDA" ? itemRevenue(i) - i.costCents : itemRevenue(i);
}

/**
 * Valor que o fornecedor deve repassar à agência: no modelo COMISSAO, comissão + over + RAV/DU − taxa CC; nos demais,
 * só o over. O over pago pelo cliente à agência nunca entra aqui (não vem do fornecedor).
 */
export function supplierRemittance(i: SaleItemInput): number {
  if (i.commercialModel !== "COMISSAO") return itemOverFromSupplier(i);
  return i.supplierCommissionCents + v(i.ravCents) + v(i.duCents) + itemOverFromSupplier(i) - v(i.cardFeeCents);
}

export function calculateSale(
  items: SaleItemInput[],
  feesCents: number,
  discountCents: number,
  commission: SellerCommissionRule,
  intermediaryCommissionCents = 0,
): SaleTotals {
  // over pago pelo cliente no modelo Comissão: valor a mais que o cliente paga à agência
  const clientOverExtra = sum(items.map(itemClientOverExtra));
  const grossCents = sum(items.map(itemCharge)) + clientOverExtra + feesCents - discountCents;
  const clientPayableCents =
    sum(items.filter((i) => i.commercialModel !== "COMISSAO").map((i) => itemCharge(i) - itemClientDirect(i))) + clientOverExtra + feesCents - discountCents;
  const costCents = sum(items.filter((i) => i.commercialModel !== "COMISSAO").map((i) => i.costCents));
  const agencyRevenueCents = sum(items.map(itemRevenue)) + feesCents - discountCents;
  const marginBeforeCommission = sum(items.map(itemMargin)) + feesCents - discountCents - intermediaryCommissionCents;
  const sellerCommissionCents =
    commission.mode === "VALOR" ? commission.amountCents : Math.max(0, applyBps(marginBeforeCommission, commission.bps));
  const grossProfitCents = marginBeforeCommission - sellerCommissionCents;
  return {
    grossCents,
    clientPayableCents,
    costCents,
    agencyRevenueCents,
    intermediaryCommissionCents,
    sellerCommissionCents,
    grossProfitCents,
    supplierBonusCents: sum(items.map(supplierBonusCents)),
    supplierReceivableCents: sum(items.map(supplierReceivableCents)),
    overSupplierCents: sum(items.map(itemOverFromSupplier)),
    overClientCents: sum(items.map(itemOverFromClient)),
    marginBps: ratioBps(grossProfitCents, grossCents),
  };
}

export type SaleValidationIssue = { field: string; message: string };

export function validateSaleFinancials(
  items: SaleItemInput[],
  feesCents: number,
  discountCents: number,
  totals: SaleTotals,
  planTotalCents: number,
): SaleValidationIssue[] {
  const issues: SaleValidationIssue[] = [];
  if (items.length === 0) issues.push({ field: "items", message: "Inclua ao menos um produto." });
  items.forEach((i, idx) => {
    if (i.priceCents <= 0) issues.push({ field: `items.${idx}.priceCents`, message: `Produto ${idx + 1}: informe o valor vendido.` });
    if (i.costCents < 0 || i.supplierCommissionCents < 0)
      issues.push({ field: `items.${idx}`, message: `Produto ${idx + 1}: valores não podem ser negativos.` });
    if (i.commercialModel !== "COMISSAO" && i.costCents > i.priceCents && i.commercialModel === "INTERMEDIACAO")
      issues.push({ field: `items.${idx}.costCents`, message: `Produto ${idx + 1}: custo maior que o valor vendido.` });
    if (i.commercialModel === "COMISSAO" && i.supplierCommissionCents > i.priceCents)
      issues.push({ field: `items.${idx}.supplierCommissionCents`, message: `Produto ${idx + 1}: comissão maior que o valor vendido.` });
    if ([i.ravCents, i.duCents, i.overCents, i.cardFeeCents].some((x) => v(x) < 0))
      issues.push({ field: `items.${idx}`, message: `Produto ${idx + 1}: taxas não podem ser negativas.` });
    if (v(i.cardFeeCents) > 0 && i.commercialModel !== "COMISSAO")
      issues.push({ field: `items.${idx}.cardFeeCents`, message: `Produto ${idx + 1}: a taxa CC só se aplica quando o cliente paga direto ao fornecedor (modelo Comissão).` });
    if (v(i.cardFeeCents) > v(i.ravCents) + v(i.duCents))
      issues.push({ field: `items.${idx}.cardFeeCents`, message: `Produto ${idx + 1}: a taxa CC não pode ser maior que as taxas RAV + DU.` });
    if (i.commercialModel !== "COMISSAO" && i.supplierPayment === "DIVIDIDO")
      for (const message of supplierPartsIssues(i.supplierParts ?? [], supplierPayableAmount(i), `Produto ${idx + 1}`))
        issues.push({ field: `items.${idx}.supplierParts`, message });
    if (overFromClient(i) && i.commercialModel !== "COMISSAO" && v(i.overCents) > i.priceCents)
      issues.push({
        field: `items.${idx}.overCents`,
        message: `Produto ${idx + 1}: o over pago pelo cliente já faz parte do valor vendido, então não pode ser maior que ele (${formatBRL(i.priceCents)}).`,
      });
    if (i.commercialModel !== "COMISSAO" && v(i.clientDirectCents) > itemCharge(i))
      issues.push({ field: `items.${idx}.clientDirectCents`, message: `Produto ${idx + 1}: o valor pago direto ao fornecedor não pode ser maior que o cobrado do cliente.` });
  });
  if (feesCents < 0 || discountCents < 0) issues.push({ field: "fees", message: "Taxas e descontos não podem ser negativos." });
  if (totals.clientPayableCents < 0) issues.push({ field: "discountCents", message: "O desconto é maior que o valor cobrado." });
  if (totals.intermediaryCommissionCents < 0) issues.push({ field: "intermediary", message: "Comissão do intermediário inválida." });
  if (totals.sellerCommissionCents < 0) issues.push({ field: "commission", message: "Comissão do vendedor inválida." });
  if (planTotalCents !== totals.clientPayableCents)
    issues.push({
      field: "payments",
      message: `A soma das parcelas (${formatBRL(planTotalCents)}) difere do valor a receber do cliente (${formatBRL(totals.clientPayableCents)}).`,
    });
  return issues;
}

/** Status armazenado de um lançamento a partir do saldo. */
export function entryStatus(amountCents: number, settledCents: number, cancelled: boolean): "PENDENTE" | "PARCIAL" | "PAGO" | "CANCELADO" {
  if (cancelled) return "CANCELADO";
  if (settledCents <= 0) return "PENDENTE";
  if (settledCents >= amountCents) return "PAGO";
  return "PARCIAL";
}

/** Status exibido (VENCIDO é derivado da data). */
export function displayStatus(status: string, dueDate: string, today: string): string {
  if ((status === "PENDENTE" || status === "PARCIAL") && dueDate < today) return "VENCIDO";
  return status;
}

/**
 * Efeito de uma baixa sobre o saldo:
 *   valor movimentado (amount) = principal + juros − desconto  ⇒  principal abatido = amount − juros + desconto
 */
export function settlementPrincipal(amountCents: number, interestCents: number, discountCents: number): number {
  return amountCents - interestCents + discountCents;
}

/** Campos de "como o fornecedor é pago" de um produto da venda. */
export type SupplierPaymentFields = {
  commercialModel: CommercialModel;
  supplierPayment?: SupplierPayment | null;
  supplierPayMethod?: string | null;
  supplierCardAccountId?: string | null;
  supplierCardInstallments?: number | null;
  supplierCardStartInstallment?: number | null;
  supplierCardFirstBillMonth?: string | null;
  clientPayments?: ClientPay[];
  /** MISTO: parte paga direto ao fornecedor (só nos modelos em que a agência recebe parte). */
  clientDirectCents?: number | null;
  /** Valor realmente pago ao fornecedor (null = não informado). */
  supplierPaidCents?: number | null;
  /** Vencimento do "a receber do fornecedor" quando a agência paga a mais. */
  supplierRefundDueDate?: string | null;
  /** Como o over foi recebido (FORNECEDOR | CLIENTE). */
  overSource?: string | null;
  /** Custo do fornecedor (para saber se, no "os dois", a agência ainda paga alguma coisa). */
  costCents?: number | null;
  /** DIVIDIDO: as formas com que a agência paga o fornecedor. */
  supplierParts?: SupplierPart[] | null;
  overCents?: number | null;
};

/**
 * Deixa coerentes o modelo comercial e a forma de pagar o fornecedor (determinístico):
 * - sem forma informada, ela sai do modelo comercial (Comissão → cliente paga direto; senão, faturado),
 *   o que mantém a API, o Frédy e a leitura por IA funcionando como antes;
 * - "cliente paga direto" é sempre o modelo Comissão, e o modelo Comissão é sempre "cliente paga direto"
 *   (o modelo comercial manda, para não mudar as contas de quem só manda o modelo);
 * - MISTO ("os dois"): só existe quando a agência recebe parte (INTERMEDIACAO/REVENDA); o valor pago direto
 *   ao fornecedor (clientDirect) fica zerado no modelo Comissão puro;
 * - os campos de outra forma de pagamento são zerados.
 */
export function normalizeSupplierPayment<T extends SupplierPaymentFields>(i: T) {
  let pay: SupplierPayment = i.supplierPayment ?? (i.commercialModel === "COMISSAO" ? "CLIENTE_DIRETO" : "FATURADO");
  if (i.commercialModel === "COMISSAO") pay = "CLIENTE_DIRETO";
  const commercialModel: CommercialModel = pay === "CLIENTE_DIRETO" ? "COMISSAO" : i.commercialModel;
  // em mais de uma forma, sem nenhuma informada: volta ao faturado (a forma única de sempre)
  if (pay === "DIVIDIDO" && !(i.supplierParts ?? []).length) pay = "FATURADO";
  const clientDirectCents = commercialModel === "COMISSAO" ? 0 : Math.max(0, v(i.clientDirectCents ?? undefined));
  // "os dois" com o custo inteiro pago direto pelo cliente: a agência não paga nada, então não há o que dividir
  if (pay === "DIVIDIDO" && clientDirectCents > 0 && clientDirectCents >= v(i.costCents ?? undefined)) pay = "FATURADO";
  const card = pay === "CARTAO_AGENCIA";
  const mixed = commercialModel !== "COMISSAO" && clientDirectCents > 0;
  const keepClientPays = pay === "CLIENTE_DIRETO" || mixed;
  const supplierPaidCents = commercialModel === "COMISSAO" || i.supplierPaidCents == null ? null : Math.max(0, i.supplierPaidCents);
  const supplierRefundDueDate = commercialModel === "COMISSAO" ? null : i.supplierRefundDueDate || null;
  return {
    ...i,
    commercialModel,
    supplierPayment: pay,
    clientDirectCents,
    supplierPaidCents,
    supplierRefundDueDate,
    // sem over não há de onde ele veio: volta ao padrão (repasse do fornecedor)
    supplierParts: pay === "DIVIDIDO" ? (i.supplierParts ?? []).map(normalizeSupplierPart) : [],
    overSource: (i.overSource === "CLIENTE" && v(i.overCents ?? undefined) > 0 ? "CLIENTE" : "FORNECEDOR") as OverSource,
    supplierPayMethod: pay === "A_VISTA" ? i.supplierPayMethod || null : null,
    supplierCardAccountId: card ? i.supplierCardAccountId || null : null,
    supplierCardInstallments: card ? Math.min(Math.max(i.supplierCardInstallments || 1, 1), 24) : 1,
    supplierCardStartInstallment: card ? Math.max(i.supplierCardStartInstallment || 1, 1) : 1,
    supplierCardFirstBillMonth: card ? i.supplierCardFirstBillMonth || null : null,
    clientPayments: keepClientPays
      ? (i.clientPayments ?? []).map((p) => ({ ...p, installments: canSplit(p.method) ? Math.min(Math.max(p.installments || 1, 1), 36) : 1 }))
      : [],
  };
}

/** Forma prevista da conta a pagar ao fornecedor, conforme o jeito de pagar. */
export function supplierPayableMethod(i: { supplierPayment: string; supplierPayMethod?: string | null }): string | null {
  if (i.supplierPayment === "FATURADO") return "BOLETO";
  if (i.supplierPayment === "A_VISTA") return i.supplierPayMethod ?? null;
  if (i.supplierPayment === "CARTAO_AGENCIA") return "CARTAO_CREDITO";
  return null;
}
