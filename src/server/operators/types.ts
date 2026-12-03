/**
 * Conectores de operadoras: cada sistema (Infotravel, Wooba, Genius, Azul Viagens, Monde) implementa a mesma
 * interface e devolve a reserva num formato único (NormalizedBooking). O resto do sistema (conferência, venda,
 * deduplicação) não conhece o formato de nenhum fornecedor.
 */
import type { ProductType } from "@/lib/constants";

export type ConnectorKind = "INFOTRAVEL" | "WOOBA" | "GENIUS" | "AZUL_VIAGENS" | "MONDE";
export type SearchMode = "LOCATOR" | "DATE";

/** Campo de configuração mostrado na tela (o que é `secret` é gravado criptografado e nunca volta para a tela). */
export type ConnectorField = {
  key: string;
  label: string;
  hint?: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
  /** valida o formato antes de salvar */
  pattern?: RegExp;
  patternMessage?: string;
};

/** Credenciais de uma conexão, já decifradas (uso só no servidor). */
export type ConnectorCredentials = { config: Record<string, string>; secrets: Record<string, string> };

/** Linha da lista de resultados da busca. */
export type BookingSummary = {
  externalId: string;
  locator: string | null;
  status: BookingStatus;
  rawStatus: string | null;
  date: string | null; // data da venda/confirmação (YYYY-MM-DD)
  travelDate: string | null;
  holderName: string | null;
  description: string | null;
  totalCents: number | null;
  currency: string | null;
};

export type BookingStatus = "CONFIRMADA" | "PENDENTE" | "CANCELADA" | "DESCONHECIDO";

export type NormalizedPerson = {
  name: string;
  document: string | null; // CPF/CNPJ só dígitos
  email: string | null;
  phone: string | null;
  birthDate: string | null;
  passportNumber: string | null;
};

export type NormalizedProduct = {
  type: ProductType;
  description: string | null;
  startDate: string | null;
  endDate: string | null;
  locator: string | null;
  supplierName: string | null; // hotel, cia aérea, seguradora... (quem presta o serviço)
  status: BookingStatus;
  /** valor de venda ao cliente (bruto, com taxas) */
  priceCents: number;
  /** valor líquido a pagar à operadora, quando vier */
  netCents: number | null;
  taxesCents: number;
  commissionCents: number | null;
  overCents: number;
};

export type NormalizedBooking = {
  connector: ConnectorKind;
  externalId: string;
  locator: string | null;
  status: BookingStatus;
  rawStatus: string | null;
  saleDate: string | null;
  currency: string; // ISO (BRL, USD...)
  holder: NormalizedPerson | null;
  passengers: NormalizedPerson[];
  products: NormalizedProduct[];
  voucherUrl: string | null;
  /** avisos do conector sobre esta reserva (ex.: produto cancelado que ficou de fora) */
  warnings: string[];
};

export interface SupplierConnector {
  kind: ConnectorKind;
  label: string;
  /** false = conector preparado, aguardando documentação/credencial do fornecedor */
  ready: boolean;
  /** por que ainda não funciona (quando ready = false) ou o que falta confirmar */
  pendingNote?: string;
  fields: ConnectorField[];
  searchModes: SearchMode[];
  testCredentials(c: ConnectorCredentials): Promise<{ detail: string }>;
  searchByLocator(c: ConnectorCredentials, locator: string): Promise<BookingSummary[]>;
  searchByDate(c: ConnectorCredentials, range: { from: string; to: string }): Promise<BookingSummary[]>;
  fetchBooking(c: ConnectorCredentials, externalId: string): Promise<NormalizedBooking>;
}

export function summaryOf(b: NormalizedBooking): BookingSummary {
  const active = b.products.filter((p) => p.status !== "CANCELADA");
  const dates = active.map((p) => p.startDate).filter(Boolean).sort() as string[];
  return {
    externalId: b.externalId,
    locator: b.locator,
    status: b.status,
    rawStatus: b.rawStatus,
    date: b.saleDate,
    travelDate: dates[0] ?? null,
    holderName: b.holder?.name ?? b.passengers[0]?.name ?? null,
    description: active.map((p) => p.description).filter(Boolean).join(" · ").slice(0, 200) || null,
    totalCents: active.reduce((a, p) => a + p.priceCents, 0),
    currency: b.currency,
  };
}
