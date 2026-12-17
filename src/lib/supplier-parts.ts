/**
 * Pagamento da agência ao fornecedor em MAIS DE UMA FORMA (lado INTERNO da venda — não vai para o contrato).
 * Ex.: V-2026-0922: R$ 10.000,00 no "Cartão Izabel final 7918" em 10x + o restante faturado/à vista.
 *
 * Cada forma ("parte") gera os próprios lançamentos, com chave por parte (idempotente):
 * - CARTAO_AGENCIA → conta a pagar `item:{itemId}:custo:{key}` que nasce paga; as parcelas vão para as faturas do cartão
 *   (baixa automática com autoKey `venda-cartao:{itemId}:{key}`, mesma lógica de venda antiga/fatura da forma única);
 * - A_VISTA        → conta a pagar `item:{itemId}:custo:{key}` com a forma (Pix, transferência…) e a data do pagamento;
 * - FATURADO       → conta a pagar `item:{itemId}:custo:{key}` (ou `...:{key}:{n}` por parcela, mês a mês) no vencimento.
 * A soma das partes tem de ser igual ao valor que a agência paga ao fornecedor (supplierPayableAmount).
 * Com uma forma só, o produto continua no modo de sempre (campos supplierPayment/supplierCard* do SaleItem).
 */
import { formatBRL, splitInstallments, sum } from "./money";
import { addMonths, formatDate } from "./dates";
import { PAYMENT_METHODS } from "./constants";

export const SUPPLIER_PART_METHODS = {
  CARTAO_AGENCIA: "Cartão de crédito da agência",
  A_VISTA: "À vista (Pix, transferência, dinheiro ou débito)",
  FATURADO: "Faturado / boleto",
} as const;
export type SupplierPartMethod = keyof typeof SUPPLIER_PART_METHODS;
export const SUPPLIER_PART_METHOD_VALUES = Object.keys(SUPPLIER_PART_METHODS) as [SupplierPartMethod, ...SupplierPartMethod[]];

/** Máximo de formas num produto. */
export const SUPPLIER_PARTS_MAX = 10;

export type SupplierPart = {
  /** identificador estável da forma (vai na chave dos lançamentos) */
  key: string;
  method: SupplierPartMethod;
  amountCents: number;
  /** cartão: data da compra · à vista: data do pagamento · faturado: 1º vencimento (vazio = regra da forma única) */
  date?: string | null;
  cardAccountId?: string | null;
  cardInstallments?: number;
  /** cartão, venda antiga: parcela em que a compra está e fatura dessa parcela */
  cardStartInstallment?: number;
  cardFirstBillMonth?: string | null;
  /** à vista: forma (PIX, TRANSFERENCIA…) */
  payMethod?: string | null;
  /** à vista: conta de onde o dinheiro sai (informativa: já vem escolhida no "Pagar fornecedor") */
  accountId?: string | null;
  /** faturado: em quantas vezes (boletos mensais) */
  installments?: number;
};

export function parseSupplierParts(json: string | null | undefined): SupplierPart[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export const supplierPartsTotal = (parts: SupplierPart[]) => sum(parts.map((p) => Math.max(0, p.amountCents || 0)));

/** Deixa cada forma só com os campos dela (e parcelas dentro dos limites). */
export function normalizeSupplierPart(p: SupplierPart): SupplierPart {
  const base = { key: p.key, method: p.method, amountCents: Math.max(0, p.amountCents || 0), date: p.date || null };
  if (p.method === "CARTAO_AGENCIA") {
    const n = Math.min(Math.max(p.cardInstallments || 1, 1), 24);
    const old = n > 1 && (p.cardStartInstallment ?? 1) > 1;
    return {
      ...base,
      cardAccountId: p.cardAccountId || null,
      cardInstallments: n,
      cardStartInstallment: old ? Math.min(p.cardStartInstallment!, n) : 1,
      cardFirstBillMonth: old ? p.cardFirstBillMonth || null : null,
    };
  }
  if (p.method === "A_VISTA") return { ...base, payMethod: p.payMethod || "PIX", accountId: p.accountId || null };
  return { ...base, installments: Math.min(Math.max(p.installments || 1, 1), 24) };
}

/** "cartão Izabel 7918" / "Cartão Izabel final 7918" (sem repetir "cartão" quando o nome já começa assim). */
export const cardLabel = (cardName?: string | null) => (!cardName ? "cartão da agência" : /^cart[ãa]o/i.test(cardName) ? cardName : `cartão ${cardName}`);

/** "Cartão Izabel 7918 em 10x — R$ 10.000,00" / "Pix — R$ 5.983,50" / "Boleto em 2x — R$ 4.456,25". */
export function supplierPartText(p: SupplierPart, cardName?: string | null) {
  const amount = formatBRL(p.amountCents);
  if (p.method === "CARTAO_AGENCIA") {
    const n = p.cardInstallments ?? 1;
    const from = (p.cardStartInstallment ?? 1) > 1 ? ` (a partir da ${p.cardStartInstallment}ª)` : "";
    return `${cardLabel(cardName)}${n > 1 ? ` em ${n}x${from}` : " à vista"} — ${amount}`;
  }
  if (p.method === "A_VISTA") return `${PAYMENT_METHODS.label(p.payMethod ?? "PIX")} à vista${p.date ? ` em ${formatDate(p.date)}` : ""} — ${amount}`;
  const n = p.installments ?? 1;
  return `faturado/boleto${n > 1 ? ` em ${n}x` : ""}${p.date ? ` (venc. ${formatDate(p.date)})` : ""} — ${amount}`;
}

/** Problemas das formas (para a validação da venda). `expected` = valor que a agência paga ao fornecedor. */
export function supplierPartsIssues(parts: SupplierPart[], expected: number, label: string) {
  const issues: string[] = [];
  if (!parts.length) issues.push(`${label}: informe as formas de pagamento ao fornecedor.`);
  if (parts.some((p) => !(p.amountCents > 0))) issues.push(`${label}: cada forma de pagamento ao fornecedor precisa de um valor.`);
  const total = supplierPartsTotal(parts);
  if (parts.length && total !== expected) {
    const d = expected - total;
    issues.push(
      `${label}: as formas de pagamento ao fornecedor somam ${formatBRL(total)}, mas o valor pago ao fornecedor é ${formatBRL(expected)} — ${d > 0 ? "faltam" : "sobram"} ${formatBRL(Math.abs(d))}.`,
    );
  }
  return issues;
}

/** Contas a pagar de uma forma (sem banco): faturado em várias vezes vira uma conta por mês. */
export function supplierPartPayables(p: SupplierPart, defaults: { saleDate: string; faturadoDue: string }) {
  const method = p.method === "FATURADO" ? "BOLETO" : p.method === "CARTAO_AGENCIA" ? "CARTAO_CREDITO" : (p.payMethod ?? null);
  if (p.method !== "FATURADO" || (p.installments ?? 1) <= 1)
    return [{ suffix: p.key, amountCents: p.amountCents, dueDate: p.date || (p.method === "FATURADO" ? defaults.faturadoDue : defaults.saleDate), method, installmentNumber: null, installmentCount: null }];
  const n = p.installments!;
  const first = p.date || defaults.faturadoDue;
  return splitInstallments(p.amountCents, n).map((amountCents, k) => ({
    suffix: `${p.key}:${k + 1}`,
    amountCents,
    dueDate: addMonths(first, k),
    method,
    installmentNumber: k + 1,
    installmentCount: n,
  }));
}
