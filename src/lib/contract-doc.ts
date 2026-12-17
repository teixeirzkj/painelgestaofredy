/**
 * Documento "Recibo + Contrato" (modelo padrão novo).
 *
 * O documento é montado no servidor (src/server/services/contract-document.ts) e gravado pronto no contrato
 * (Contract.documentJson) a cada prévia; ao emitir, fica congelado. Tela, impressão, PDF e o texto enviado
 * à ZapSign saem todos deste mesmo objeto.
 *
 * Regra de ouro do recibo: só entra o que o CLIENTE pagou e como pagou. Nunca entra como a AGÊNCIA paga o
 * fornecedor (cartão da agência, faturado, valor pago ao fornecedor, custo, comissão, over, margem).
 */
import { formatBRL } from "./money";
import { formatDate } from "./dates";
import { PAYMENT_METHODS, PRODUCT_TYPES } from "./constants";
import { CLIENT_PAY_METHODS, canSplit, parseClientPays } from "./client-pay";

export const RECIBO_CONTRATO = "RECIBO_CONTRATO";

export type ContractClause = { title: string; text: string };

export type DocAgency = {
  tradeName: string;
  legalName: string;
  document: string;
  address: string;
  phone: string;
  website: string;
  email: string;
  /** responsável que assina pela agência (pode ficar vazio) */
  signer: string;
};

export type DocPayer = {
  name: string;
  address: string;
  district: string;
  city: string;
  state: string;
  zipCode: string;
  /** CPF/CNPJ (ou passaporte/RNE do estrangeiro) */
  document: string;
  /** "CPF/CNPJ" ou "Documento" (estrangeiro sem CPF) */
  documentLabel: string;
  rg: string;
  email: string;
  phones: string;
};

export type DocFlight = { flight: string; origin: string; destination: string; departure: string; arrival: string };
export type DocPassenger = { name: string; document: string };

export type DocProduct = {
  /** AEREO | SEGURO | outros tipos de produto */
  type: string;
  typeLabel: string;
  description: string;
  supplier: string;
  locator: string;
  startDate: string;
  endDate: string;
  flights: DocFlight[];
  passengers: DocPassenger[];
  valueCents: number;
  discountCents: number;
  feesCents: number;
  totalCents: number;
  /** contrato da viagem (várias vendas): código da venda do produto */
  saleCode: string;
};

export type DocPayment = {
  /** quem recebeu: a agência ou o fornecedor (pago direto pelo cliente) */
  payee: "AGENCIA" | "FORNECEDOR";
  label: string;
  detail: string;
  amountCents: number;
};

export type DocTotals = { productsCents: number; discountCents: number; feesCents: number; totalCents: number };

export type ContractDoc = {
  format: typeof RECIBO_CONTRATO;
  v: 1;
  /** número que aparece em "VENDA Nº" (código da venda ou da viagem com as vendas) */
  number: string;
  saleDate: string;
  agency: DocAgency;
  payer: DocPayer;
  declaration: string;
  products: DocProduct[];
  payments: DocPayment[];
  totals: DocTotals;
  /** cidade do local e data (a cidade do foro do modelo) */
  place: string;
  /** "Guarapuava, 17 de dezembro de 2026" */
  placeDate: string;
  clauses: ContractClause[];
  observations: string;
  /** contrato ajustado só para esta venda (não segue o modelo da agência) */
  customized: boolean;
};

export function parseContractDoc(json: string | null | undefined): ContractDoc | null {
  if (!json) return null;
  try {
    const d = JSON.parse(json);
    return d && d.format === RECIBO_CONTRATO ? (d as ContractDoc) : null;
  } catch {
    return null;
  }
}

// ------------------------------- Cláusulas -------------------------------

export function parseClauses(json: string | null | undefined): ContractClause[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v.filter((c) => c && typeof c.text === "string").map((c) => ({ title: String(c.title ?? ""), text: String(c.text) })) : [];
  } catch {
    return [];
  }
}

/**
 * Numeração automática: a cláusula na posição N vira "N. Título" e as linhas que começam com "3.1", "3.2"...
 * passam a começar com "N.1", "N.2" (assim reordenar não bagunça os subitens).
 */
export function numberClauses(clauses: ContractClause[]): ContractClause[] {
  return clauses.map((c, i) => {
    const n = i + 1;
    const title = c.title.trim().replace(/^\d+\s*[.)-]\s*/, "");
    const text = c.text.replace(/^(\s*)\d+\.(\d+)(?=[\s.)-])/gm, `$1${n}.$2`);
    return { title: title ? `${n}. ${title}` : `${n}.`, text };
  });
}

// ------------------------------- Formas de pagamento do cliente -------------------------------

/** Parcela do plano de recebimento da agência (Sale.paymentPlanJson). */
type PlanRow = { dueDate: string; amountCents: number; method: string };

/**
 * Produto da venda visto pelo quadro de pagamentos. É uma lista FECHADA de campos: nada de custo,
 * cartão da agência, valor pago ao fornecedor, comissão ou over chega aqui.
 */
export type PaymentItemInput = {
  productType: string;
  description: string | null;
  supplierName: string | null;
  commercialModel: string;
  supplierPayment: string;
  priceCents: number;
  ravCents: number;
  duCents: number;
  clientDirectCents: number;
  clientPaymentsJson: string | null;
};

export type PaymentSaleInput = { code: string; paymentPlanJson: string; items: PaymentItemInput[] };

/** Copia só os campos permitidos de um produto da venda (aceita o registro completo do banco). */
export function paymentItemOf(i: {
  productType: string;
  description: string | null;
  supplier?: { name: string } | null;
  commercialModel: string;
  supplierPayment: string;
  priceCents: number;
  ravCents?: number | null;
  duCents?: number | null;
  clientDirectCents?: number | null;
  clientPaymentsJson?: string | null;
}): PaymentItemInput {
  return {
    productType: i.productType,
    description: i.description,
    supplierName: i.supplier?.name ?? null,
    commercialModel: i.commercialModel,
    supplierPayment: i.supplierPayment,
    priceCents: i.priceCents,
    ravCents: i.ravCents ?? 0,
    duCents: i.duCents ?? 0,
    clientDirectCents: i.clientDirectCents ?? 0,
    clientPaymentsJson: i.clientPaymentsJson ?? null,
  };
}

const pos = (n: number | null | undefined) => Math.max(0, n ?? 0);
/** Valor cobrado do cliente no produto (preço + taxas RAV/DU). */
const itemCharge = (i: PaymentItemInput) => i.priceCents + pos(i.ravCents) + pos(i.duCents);

/** Quanto do produto o cliente pagou direto ao fornecedor (0 = tudo passou pela agência). */
export function clientDirectAmount(i: PaymentItemInput): number {
  if (i.commercialModel === "COMISSAO" || i.supplierPayment === "CLIENTE_DIRETO") return itemCharge(i);
  return Math.min(pos(i.clientDirectCents), itemCharge(i));
}

function parsePlan(json: string): PlanRow[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v.filter((p) => p && p.amountCents > 0) : [];
  } catch {
    return [];
  }
}

/** Primeira linha da descrição, curta (o detalhe completo do produto já está no quadro dele). */
const shortText = (s: string | null, max = 70) => {
  const t = (s ?? "").trim().split("\n")[0].replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** Parcelas da agência agrupadas por forma: "Azul Viagens: PIX em 4 parcelas" com os vencimentos no detalhe. */
function agencyLines(plan: PlanRow[], agencyName: string, saleTag: string): DocPayment[] {
  const groups = new Map<string, PlanRow[]>();
  for (const p of plan) groups.set(p.method, [...(groups.get(p.method) ?? []), p]);
  return [...groups.entries()].map(([method, rows]) => {
    rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const n = rows.length;
    const total = rows.reduce((a, r) => a + r.amountCents, 0);
    const label = `${agencyName}: ${PAYMENT_METHODS.label(method)}${n > 1 ? ` em ${n} parcelas` : ""}`;
    const same = rows.every((r) => r.amountCents === rows[0].amountCents);
    const detail =
      n === 1
        ? `Vencimento ${formatDate(rows[0].dueDate)}`
        : same
          ? `${n} x ${formatBRL(rows[0].amountCents)} - vencimentos ${rows.map((r) => formatDate(r.dueDate)).join(", ")}`
          : `Vencimentos: ${rows.map((r) => `${formatDate(r.dueDate)} (${formatBRL(r.amountCents)})`).join("; ")}`;
    return { payee: "AGENCIA" as const, label, detail: saleTag + detail, amountCents: total };
  });
}

const clientPayLabel = (m: string) => (CLIENT_PAY_METHODS as Record<string, string>)[m] ?? m;

/** Formas com que o cliente pagou o fornecedor direto, uma linha por forma (Bella: "Fornecedor X: Cartão de Crédito em 10 parcelas"). */
function directLines(i: PaymentItemInput, saleTag: string): DocPayment[] {
  const amount = clientDirectAmount(i);
  if (amount <= 0) return [];
  const supplier = i.supplierName || "Fornecedor";
  const product = `${PRODUCT_TYPES.label(i.productType)}${i.description ? ` - ${shortText(i.description, 60)}` : ""}`;
  const partial = amount < itemCharge(i) ? " (parte do valor; o restante foi pago à agência)" : "";
  const tail = "Parcelas e vencimentos conforme contrato com o fornecedor.";
  const pays = parseClientPays(i.clientPaymentsJson).filter((p) => p.method);
  if (!pays.length) return [{ payee: "FORNECEDOR", label: `${supplier}: pago diretamente ao fornecedor`, detail: `${saleTag}${product}${partial}. ${tail}`, amountCents: amount }];
  const line = (p: (typeof pays)[number], value: number): DocPayment => {
    const n = canSplit(p.method) ? Math.max(1, p.installments || 1) : 1;
    const times = canSplit(p.method) ? (n > 1 ? ` em ${n} parcelas` : " à vista") : "";
    const note = p.note?.trim() ? ` (${p.note.trim()})` : "";
    return { payee: "FORNECEDOR", label: `${supplier}: ${clientPayLabel(p.method)}${times}${note}`, detail: `${saleTag}${product}${partial}. ${tail}`, amountCents: value };
  };
  // uma forma só: ela cobre toda a parte paga direto
  if (pays.length === 1) return [line(pays[0], amount)];
  const out = pays.map((p) => line(p, pos(p.amountCents)));
  const rest = amount - out.reduce((a, l) => a + l.amountCents, 0);
  if (rest > 0) out.push({ payee: "FORNECEDOR", label: `${supplier}: pago diretamente ao fornecedor (demais formas)`, detail: `${saleTag}${product}. ${tail}`, amountCents: rest });
  return out;
}

/**
 * Quadro "Formas de pagamento" do recibo: uma linha por forma com que o CLIENTE pagou.
 * - à agência: as parcelas do plano de recebimento, agrupadas por forma (PIX, cartão, boleto...);
 * - direto ao fornecedor: produtos em que o cliente pagou o fornecedor (modelo comissão ou a parte direta do "os dois").
 * Isolado aqui de propósito: é o ponto a ajustar quando o financeiro ganhar novas formas de recebimento.
 */
export function buildClientPayments(sales: PaymentSaleInput[], agencyName: string): DocPayment[] {
  const multi = sales.length > 1;
  const out: DocPayment[] = [];
  for (const s of sales) {
    const tag = multi ? `Venda ${s.code} - ` : "";
    out.push(...agencyLines(parsePlan(s.paymentPlanJson), agencyName, tag));
    for (const i of s.items) out.push(...directLines(i, tag));
  }
  return out;
}

// ------------------------------- Texto corrido (ZapSign, balcão, auditoria) -------------------------------

const money = (c: number) => formatBRL(c).replace(/\u00a0/g, " ");

function joinParts(parts: (string | null | undefined | false)[], sep = " - ") {
  return parts.filter(Boolean).join(sep);
}

export function agencyHeaderLines(a: DocAgency): string[] {
  return [
    a.tradeName,
    joinParts([a.legalName, a.document && `CNPJ: ${a.document}`]),
    a.address,
    a.phone && `Telefone: ${a.phone}`,
    joinParts([a.website && `Site: ${a.website}`, a.email && `E-mail: ${a.email}`]),
  ].filter((l): l is string => !!l);
}

/** Rodapés: cada parte aponta para a outra. */
export const receiptFooter = (number: string) => `Este documento faz parte da Venda nº ${number} e do Contrato de mesma numeração.`;
export const contractFooter = (number: string) => `Este documento faz parte da Venda nº ${number} e do Recibo de mesma numeração.`;

export function productTitle(p: DocProduct) {
  return p.type === "AEREO" ? "Passagem Aérea" : p.type === "SEGURO" ? "Seguro Viagem" : p.typeLabel;
}

/** Versão em texto do documento inteiro (vai para Contract.content: ZapSign, balcão e histórico). */
export function contractDocToText(d: ContractDoc): string {
  const L: string[] = [];
  L.push(`RECIBO - VENDA Nº ${d.number} - ${d.saleDate}`, "");
  L.push(...agencyHeaderLines(d.agency), "");
  const p = d.payer;
  L.push(`Pagante: ${p.name}`);
  L.push(`Endereço: ${joinParts([p.address, p.district, p.city && `${p.city}${p.state ? `/${p.state}` : ""}`, p.zipCode && `CEP ${p.zipCode}`])}`);
  L.push(`${p.documentLabel || "CPF/CNPJ"}: ${p.document}${p.rg ? ` · RG: ${p.rg}` : ""}`);
  L.push(joinParts([p.email && `E-mail: ${p.email}`, p.phones && `Telefones: ${p.phones}`], " · "));
  L.push("", d.declaration, "");
  for (const pr of d.products) {
    L.push(joinParts([productTitle(pr), pr.saleCode && `venda ${pr.saleCode}`]).toUpperCase());
    L.push(joinParts([pr.supplier && `${pr.type === "AEREO" ? "Cia aérea" : "Fornecedor"}: ${pr.supplier}`, pr.locator && `${pr.type === "SEGURO" ? "Documento" : "Localizador"}: ${pr.locator}`, (pr.startDate || pr.endDate) && `Período: ${pr.startDate || "-"} a ${pr.endDate || "-"}`], " · "));
    for (const f of pr.flights) L.push(`  Voo ${f.flight}: ${f.origin} ${f.departure} -> ${f.destination} ${f.arrival}`);
    if (pr.description) L.push(`${pr.type === "AEREO" ? "Descrição" : pr.type === "SEGURO" ? "Plano" : "Serviços inclusos"}: ${pr.description}`);
    if (pr.passengers.length) L.push(`Passageiros: ${pr.passengers.map((x) => (x.document ? `${x.name} (${x.document})` : x.name)).join("; ")}`);
    L.push(`Valor ${money(pr.valueCents)} · Abatimentos ${money(pr.discountCents)} · Taxas ${money(pr.feesCents)} · Total ${money(pr.totalCents)}`, "");
  }
  L.push("FORMAS DE PAGAMENTO");
  for (const x of d.payments) L.push(`- ${x.label}: ${money(x.amountCents)}${x.detail ? ` (${x.detail})` : ""}`);
  L.push("");
  const t = d.totals;
  L.push(`Produtos: ${money(t.productsCents)} · Abatimentos: ${money(t.discountCents)} · Taxas: ${money(t.feesCents)} · Total: ${money(t.totalCents)}`, "");
  L.push(d.placeDate, "", "_______________________________          _______________________________", `${d.agency.signer || d.agency.legalName}          ${p.name}`, "");
  L.push(receiptFooter(d.number), "", "");
  L.push("CONTRATO", `VENDA Nº: ${d.number}`, `CONTRATADA: ${d.agency.legalName}${d.agency.document ? ` · CNPJ: ${d.agency.document}` : ""}`, `CONTRATANTE: ${p.name} · ${p.documentLabel || "CPF/CNPJ"}: ${p.document}`, "");
  for (const c of d.clauses) L.push(c.title, c.text, "");
  if (d.observations.trim()) L.push("Observações", d.observations.trim(), "");
  L.push(d.placeDate, "", "_______________________________          _______________________________", `${d.agency.signer || d.agency.legalName}          ${p.name} (CONTRATANTE)`, "");
  L.push(contractFooter(d.number));
  return L.join("\n");
}
