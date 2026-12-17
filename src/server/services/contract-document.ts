/**
 * Monta o documento "Recibo + Contrato" de uma venda (ou das vendas de uma viagem) a partir do modelo da agência
 * e do ajuste feito só para aquela venda. O resultado é gravado pronto no contrato (documentJson + content).
 */
import { z } from "zod";
import { formatDate } from "@/lib/dates";
import { formatDocument } from "@/lib/utils";
import { PRODUCT_TYPES } from "@/lib/constants";
import { clientIdentity } from "@/lib/client-identity";
import { percentualPorExtenso } from "@/lib/extenso";
import { DEFAULT_CLAUSES, DEFAULT_SETTINGS, type ReciboContratoSettings } from "@/lib/contract-defaults";
import {
  RECIBO_CONTRATO,
  buildClientPayments,
  contractDocToText,
  numberClauses,
  parseClauses,
  paymentItemOf,
  type ContractClause,
  type ContractDoc,
  type DocProduct,
} from "@/lib/contract-doc";
import { fillVariables } from "./contract-vars";

// ------------------------------- Configurações e ajustes -------------------------------

export function parseSettings(json: string | null | undefined): ReciboContratoSettings {
  let raw: Partial<ReciboContratoSettings> = {};
  try {
    raw = JSON.parse(json || "{}") ?? {};
  } catch {
    raw = {};
  }
  const multa = Number(raw.multaPercent);
  return {
    multaPercent: Number.isFinite(multa) && multa >= 0 && multa <= 100 ? multa : DEFAULT_SETTINGS.multaPercent,
    foroCidade: typeof raw.foroCidade === "string" ? raw.foroCidade : DEFAULT_SETTINGS.foroCidade,
    declaracao: typeof raw.declaracao === "string" && raw.declaracao.trim() ? raw.declaracao : DEFAULT_SETTINGS.declaracao,
    observacoes: typeof raw.observacoes === "string" ? raw.observacoes : DEFAULT_SETTINGS.observacoes,
  };
}

export const clauseSchema = z.object({
  title: z.string().trim().max(200, "Título da cláusula muito longo."),
  text: z.string().trim().min(1, "Cláusula sem texto.").max(20000, "Cláusula muito longa."),
});
export const clauseListSchema = z.array(clauseSchema).max(60, "No máximo 60 cláusulas.");

/** Ajuste só desta venda: cláusulas e/ou observações próprias (o que não vier segue o modelo da agência). */
export const overridesSchema = z.object({
  clauses: clauseListSchema.min(1, "Deixe ao menos uma cláusula.").optional().nullable(),
  observacoes: z.string().max(5000, "Observações muito longas.").optional().nullable(),
});
export type ContractOverrides = { clauses?: ContractClause[] | null; observacoes?: string | null };

export function parseOverrides(json: string | null | undefined): ContractOverrides | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json);
    if (!v || typeof v !== "object") return null;
    return { clauses: Array.isArray(v.clauses) ? parseClauses(JSON.stringify(v.clauses)) : null, observacoes: typeof v.observacoes === "string" ? v.observacoes : null };
  } catch {
    return null;
  }
}

// ------------------------------- Dados de entrada -------------------------------

type ItemForDoc = {
  productType: string;
  description: string | null;
  supplier: { name: string } | null;
  commercialModel: string;
  supplierPayment: string;
  priceCents: number;
  ravCents: number;
  duCents: number;
  clientDirectCents: number;
  clientPaymentsJson: string;
  locator: string | null;
};

export type SaleForDoc = {
  code: string;
  locator: string | null;
  tripStart: string | null;
  tripEnd: string | null;
  feesCents: number;
  discountCents: number;
  grossCents: number;
  paymentPlanJson: string;
  items: ItemForDoc[];
  passengers: { name: string; document: string | null }[];
  flights: { airline: string; flightNumber: string; origin: string; destination: string; departureAt: string; arrivalAt: string | null }[];
};

type CompanyForDoc = {
  name: string;
  tradeName: string | null;
  document: string | null;
  address: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  website: string | null;
  responsibleName: string | null;
};

type ClientForDoc = {
  name: string;
  document: string | null;
  foreigner: boolean;
  passportNumber: string | null;
  nationality: string | null;
  rne: string | null;
  rg: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
};

// ------------------------------- Formatação -------------------------------

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "Guarapuava/PR, 17 de dezembro de 2026" (sem cidade: só a data). */
export function placeDate(place: string, isoDate: string) {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  const date = `${d} de ${MESES[m - 1]} de ${y}`;
  return place.trim() ? `${place.trim()}, ${date}` : date;
}

/** "2025-04-23T14:20" → "qua 23/04/2025 14:20" (horário local do aeroporto). */
export function flightTime(s: string | null) {
  if (!s) return "";
  const [date, time] = s.split("T");
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return s;
  const wd = DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd} ${formatDate(date)}${time ? ` ${time.slice(0, 5)}` : ""}`;
}

const zip = (z: string | null) => {
  const d = (z ?? "").replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : (z ?? "");
};

function payerOf(c: ClientForDoc) {
  const doc = c.document ? formatDocument(c.document) : (clientIdentity(c, { mask: false }) ?? "");
  const phones = [...new Set([c.whatsapp, c.phone].filter(Boolean) as string[])].join(" / ");
  return {
    name: c.name,
    address: [c.street && `${c.street}${c.number ? `, ${c.number}` : ""}`, c.complement].filter(Boolean).join(" - "),
    district: c.district ?? "",
    city: c.city ?? "",
    state: c.state ?? "",
    zipCode: zip(c.zipCode),
    document: doc,
    documentLabel: c.document ? "CPF/CNPJ" : c.foreigner ? "Documento" : "CPF/CNPJ",
    rg: c.rg ?? "",
    email: c.email ?? "",
    phones,
  };
}

function productsOf(sales: SaleForDoc[], clientName: string): DocProduct[] {
  const multi = sales.length > 1;
  const out: DocProduct[] = [];
  for (const s of sales) {
    const firstAir = s.items.findIndex((i) => i.productType === "AEREO");
    const pax = s.passengers.length ? s.passengers.map((p) => ({ name: p.name, document: p.document ? formatDocument(p.document) : "" })) : [{ name: clientName, document: "" }];
    s.items.forEach((i, idx) => {
      const fees = Math.max(0, i.ravCents) + Math.max(0, i.duCents);
      out.push({
        type: i.productType,
        typeLabel: PRODUCT_TYPES.label(i.productType),
        description: (i.description ?? "").trim(),
        supplier: i.supplier?.name ?? "",
        locator: i.locator || (i.productType === "AEREO" ? (s.locator ?? "") : ""),
        startDate: s.tripStart ? formatDate(s.tripStart) : "",
        endDate: s.tripEnd ? formatDate(s.tripEnd) : "",
        // os trechos de voo são da venda: vão no primeiro produto aéreo dela
        flights:
          idx === firstAir
            ? s.flights.map((f) => ({ flight: `${f.airline} ${f.flightNumber}`.trim(), origin: f.origin, destination: f.destination, departure: flightTime(f.departureAt), arrival: flightTime(f.arrivalAt) }))
            : [],
        passengers: pax,
        valueCents: i.priceCents,
        discountCents: 0,
        feesCents: fees,
        totalCents: i.priceCents + fees,
        saleCode: multi ? s.code : "",
      });
    });
  }
  return out;
}

// ------------------------------- Montagem -------------------------------

export type BuildDocInput = {
  sales: SaleForDoc[];
  company: CompanyForDoc;
  client: ClientForDoc;
  /** variáveis já montadas (as mesmas do contrato em texto) */
  vars: Record<string, string>;
  template: { clausesJson: string; settingsJson: string };
  overrides: ContractOverrides | null;
  /** data (AAAA-MM-DD, fuso da agência) do local e data */
  today: string;
};

export function buildContractDoc(input: BuildDocInput): { doc: ContractDoc; content: string; missing: string[] } {
  const { sales, company, client, template, overrides } = input;
  const settings = parseSettings(template.settingsJson);
  const vars: Record<string, string> = {
    ...input.vars,
    multa_cancelamento: percentualPorExtenso(settings.multaPercent),
    foro_cidade: settings.foroCidade.trim(),
  };
  const missing = new Set<string>();
  const fill = (t: string) => fillVariables(t, vars, missing);

  const payer = payerOf(client);
  if (!payer.document) missing.add("Documento do cliente (CPF, CNPJ, passaporte ou RNE)");
  if (!client.street || !client.city) missing.add("Endereço do cliente");

  const payments = buildClientPayments(
    sales.map((s) => ({ code: s.code, paymentPlanJson: s.paymentPlanJson, items: s.items.map(paymentItemOf) })),
    company.tradeName || company.name,
  );
  if (!payments.length) missing.add("Condições de pagamento");

  const products = productsOf(sales, client.name);
  const templateClauses = parseClauses(template.clausesJson);
  const baseClauses = overrides?.clauses?.length ? overrides.clauses : templateClauses.length ? templateClauses : DEFAULT_CLAUSES;
  const clauses = numberClauses(baseClauses).map((c) => ({ title: fill(c.title), text: fill(c.text) }));
  const observations = fill((overrides?.observacoes ?? settings.observacoes ?? "").trim());
  const sum = (f: (s: SaleForDoc) => number) => sales.reduce((a, s) => a + f(s), 0);

  const doc: ContractDoc = {
    format: RECIBO_CONTRATO,
    v: 1,
    number: vars["venda.codigo"] ?? "",
    saleDate: vars["venda.data"] ?? "",
    agency: {
      tradeName: company.tradeName || company.name,
      legalName: company.name,
      document: company.document ? formatDocument(company.document) : "",
      address: company.address ?? "",
      phone: company.contactPhone ?? "",
      website: company.website ?? "",
      email: company.contactEmail ?? "",
      signer: company.responsibleName ? `${company.responsibleName} / ${company.name}` : company.name,
    },
    payer,
    declaration: fill(settings.declaracao),
    products,
    payments,
    totals: {
      productsCents: products.reduce((a, p) => a + p.valueCents, 0),
      discountCents: sum((s) => s.discountCents),
      feesCents: products.reduce((a, p) => a + p.feesCents, 0) + sum((s) => s.feesCents),
      totalCents: sum((s) => s.grossCents),
    },
    place: settings.foroCidade.trim(),
    placeDate: placeDate(settings.foroCidade, input.today),
    clauses,
    observations,
    customized: !!overrides && (!!overrides.clauses?.length || overrides.observacoes != null),
  };
  return { doc, content: contractDocToText(doc), missing: [...missing] };
}

/** Emissão: o local e data passam a ser o dia da emissão (o resto do documento não muda). */
export function stampIssueDate(json: string, isoDate: string): { documentJson: string; content: string } | null {
  try {
    const d = JSON.parse(json) as ContractDoc;
    if (d.format !== RECIBO_CONTRATO) return null;
    d.placeDate = placeDate(d.place ?? "", isoDate);
    return { documentJson: JSON.stringify(d), content: contractDocToText(d) };
  } catch {
    return null;
  }
}
