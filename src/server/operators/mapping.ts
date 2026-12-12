/**
 * Reserva normalizada → venda pré-preenchida para a tela de conferência (nada é gravado aqui).
 *
 * Regras:
 * - cada produto ativo vira um produto da venda no modelo Intermediação (a agência recebe do cliente e paga a
 *   operadora); o fornecedor do produto é o cadastro vinculado à operadora (quem fatura: conta a pagar, over e fatura);
 * - valor = venda bruta ao cliente (com taxas); custo = líquido informado pela operadora, ou valor − comissão;
 *   sem nenhum dos dois o custo fica zerado e a conferência avisa;
 * - pagamentos do cliente nunca vêm das operadoras: as parcelas ficam para o vendedor lançar.
 */
import { SALE_ITEM_DESCRIPTION_MAX } from "@/lib/constants";
import type { NormalizedBooking } from "./types";

export type PrefillItem = {
  productType: string;
  description: string;
  supplierId: string;
  operatorId: string;
  commercialModel: "INTERMEDIACAO";
  priceCents: number;
  costCents: number;
  supplierCommissionCents: number;
  ravCents: number;
  duCents: number;
  overCents: number;
  cardFeeCents: number;
  supplierDueDate: string;
  locator: string;
};

export type SalePrefill = {
  saleDate: string;
  destination: string;
  tripStart: string;
  tripEnd: string;
  passengerCount: number;
  locator: string;
  notes: string;
  items: PrefillItem[];
  passengers: { name: string; document: string; birthDate: string; passportNumber: string; passportExpiry: string; clientId: string | null }[];
};

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function bookingToSale(
  b: NormalizedBooking,
  opts: { operatorLabel: string; connectorLabel: string; supplierId: string | null; today: string; operatorNotes?: string[] },
): { prefill: SalePrefill; warnings: string[] } {
  const warnings = [...b.warnings];
  const items: PrefillItem[] = [];
  for (const p of b.products) {
    if (p.status === "CANCELADA" || p.priceCents <= 0) continue;
    let cost = 0;
    if (p.netCents !== null && p.netCents >= 0) cost = Math.min(p.priceCents, p.netCents);
    else if (p.commissionCents !== null && p.commissionCents >= 0) cost = Math.max(0, p.priceCents - p.commissionCents);
    else warnings.push(`O custo (valor líquido) de "${p.description ?? p.type}" não veio da operadora: preencha antes de salvar.`);
    const desc = [p.description, p.supplierName && !(p.description ?? "").includes(p.supplierName) ? p.supplierName : null].filter(Boolean).join(" · ");
    items.push({
      productType: p.type,
      description: desc.slice(0, SALE_ITEM_DESCRIPTION_MAX),
      supplierId: opts.supplierId ?? "",
      operatorId: "",
      commercialModel: "INTERMEDIACAO",
      priceCents: p.priceCents,
      costCents: cost,
      supplierCommissionCents: 0,
      ravCents: 0,
      duCents: 0,
      overCents: Math.max(0, p.overCents),
      cardFeeCents: 0,
      supplierDueDate: "",
      locator: (p.locator ?? b.locator ?? "").slice(0, 60),
    });
  }
  if (!items.length) warnings.push("Nenhum produto com valor veio da operadora: inclua os produtos à mão.");
  if (!opts.supplierId) warnings.push(`A operadora ${opts.operatorLabel} não está vinculada a um fornecedor do cadastro (Configurações › Integrações): escolha o fornecedor em cada produto.`);
  if (b.currency !== "BRL") warnings.push(`Os valores vieram em ${b.currency}: converta para reais antes de salvar.`);
  if (b.status === "CANCELADA") warnings.push("A reserva está cancelada na operadora.");
  warnings.push("Pagamentos do cliente não vêm da operadora: lance as parcelas e a forma de pagamento.");

  const active = b.products.filter((p) => p.status !== "CANCELADA");
  const starts = active.map((p) => p.startDate).filter(Boolean).sort() as string[];
  const ends = active.map((p) => p.endDate ?? p.startDate).filter(Boolean).sort() as string[];
  const tripStart = starts[0] ?? "";
  const tripEndRaw = ends.at(-1) ?? "";
  const main = active.find((p) => p.type === "PACOTE" || p.type === "HOTEL") ?? active[0];
  const passengers = b.passengers.slice(0, 50).map((p) => ({
    name: p.name,
    document: p.document && p.document.length === 11 ? p.document : "",
    birthDate: p.birthDate ?? "",
    passportNumber: (p.passportNumber ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 20),
    passportExpiry: "",
    clientId: null,
  }));
  const total = items.reduce((a, i) => a + i.priceCents, 0);
  const notes = [
    `Importada de ${opts.operatorLabel} (${opts.connectorLabel}) · reserva ${b.externalId}${b.locator && b.locator !== b.externalId ? ` · ${b.locator}` : ""}.`,
    b.rawStatus ? `Situação na operadora: ${b.rawStatus}.` : null,
    total ? `Total dos produtos na operadora: ${brl(total)}.` : null,
    b.voucherUrl ? `Voucher: ${b.voucherUrl}` : null,
    ...(opts.operatorNotes ?? []),
  ].filter(Boolean);

  return {
    prefill: {
      saleDate: b.saleDate && b.saleDate <= opts.today ? b.saleDate : opts.today,
      destination: (main?.description ?? "").slice(0, 120),
      tripStart,
      tripEnd: tripStart && tripEndRaw >= tripStart ? tripEndRaw : "",
      passengerCount: Math.max(1, passengers.length),
      locator: (b.locator ?? "").slice(0, 60),
      notes: notes.join("\n").slice(0, 2000),
      items,
      passengers,
    },
    warnings: [...new Set(warnings)],
  };
}
