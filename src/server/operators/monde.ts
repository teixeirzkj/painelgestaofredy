/**
 * Atalho pelo Monde: a agência continua usando o "Importar" do Monde (que já fala com as operadoras) e a gestão
 * puxa a venda do Monde pela API oficial v3. A API v3 ENTREGA vendas (snapshot da doc oficial, 11/11/2026):
 * - GET /sales  filtros: number (nº da venda), date_field (sale_date|departure_date|return_date), date_from,
 *   date_to, status (opened,closed,canceled), people_id, updated_since, kind; lista enxuta e paginada por cursor;
 * - GET /sales/{id}  venda completa (produtos por tipo, passageiros, pagamentos, comissões, anexos).
 * Não há filtro por localizador: a busca é pelo número da venda no Monde ou pela data da venda.
 *
 * A credencial é a da tela "Importar do Monde" (MondeIntegration); este conector só lê. A gravação da venda usa
 * a importação já existente (importMondeSaleById), que também traz parcelas, baixas, voos e anexos.
 */
import { AppError } from "../errors";
import { KINDS, MondeReader, PRODUCT_TYPE, cents, mondeGet, productDescription, productLocator, productStart, type MondeProduct, type MondeSale, type Page } from "../services/monde";
import type { BookingStatus, BookingSummary, ConnectorCredentials, NormalizedBooking, NormalizedPerson, NormalizedProduct, SupplierConnector } from "./types";
import { checkRange, digits, isoDate, str } from "./util";

const STATUS: Record<string, BookingStatus> = { opened: "CONFIRMADA", closed: "CONFIRMADA", canceled: "CANCELADA" };
type SaleRow = { id: string; sale_number?: number; sale_date?: string; departure_date?: string | null; status?: string; totals?: { final_amount?: number; products?: number }; payer?: { id: string } | null };

const token = (c: ConnectorCredentials) => {
  const t = c.secrets.token;
  if (!t) throw new AppError("Conecte o Monde primeiro (Vendas › Importar do Monde).");
  return t;
};

async function personOf(reader: MondeReader, id: string | undefined): Promise<NormalizedPerson | null> {
  if (!id) return null;
  const p = await reader.person(id);
  const name = (p?.name ?? p?.legal_name ?? "").trim();
  if (!p || name.length < 2) return null;
  const doc = digits(p.cpf_cnpj);
  return { name: name.slice(0, 120), document: doc, email: str(p.email, 120), phone: str(p.mobile_number ?? p.phone_number, 30), birthDate: isoDate(p.birthdate), passportNumber: str(p.passport_number, 20) };
}

// até 40 vendas por busca: cada pagante é uma consulta e o Monde aceita 10 a cada 3 segundos
async function summaries(c: ConnectorCredentials, query: string, maxPages = 2): Promise<BookingSummary[]> {
  const t = token(c);
  const reader = new MondeReader(t);
  const rows: SaleRow[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const path: string = `/sales?size=20&${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const r: Page<SaleRow> | null = await mondeGet<Page<SaleRow>>(t, path);
    rows.push(...(r?.data ?? []));
    if (!r?.pagination?.has_next_page || !r.pagination.next_cursor) break;
    cursor = r.pagination.next_cursor;
  }
  const out: BookingSummary[] = [];
  for (const s of rows) {
    const payer = await personOf(reader, s.payer?.id);
    out.push({
      externalId: s.id,
      locator: s.sale_number ? `Venda nº ${s.sale_number}` : null,
      status: STATUS[s.status ?? ""] ?? "DESCONHECIDO",
      rawStatus: s.status ?? null,
      date: isoDate(s.sale_date),
      travelDate: isoDate(s.departure_date),
      holderName: payer?.name ?? null,
      description: null,
      totalCents: s.totals?.final_amount != null ? cents(s.totals.final_amount) : s.totals?.products != null ? cents(s.totals.products) : null,
      currency: "BRL",
    });
  }
  return out;
}

/** Venda do Monde no formato normalizado (só para a conferência; a gravação usa a importação do Monde). */
export async function mapMondeSale(reader: MondeReader, d: MondeSale): Promise<NormalizedBooking> {
  const warnings: string[] = [];
  const products: NormalizedProduct[] = [];
  const paxIds = new Set<string>();
  for (const kind of KINDS) {
    for (const p of (d[kind] ?? []) as MondeProduct[]) {
      if (p.status && p.status !== "active") {
        warnings.push(`Produto cancelado no Monde ficou de fora: ${productDescription(kind, p) ?? kind}.`);
        continue;
      }
      for (const x of p.passengers ?? []) if (!x.canceled_at && x.person?.id) paxIds.add(x.person.id);
      const supplier = p.supplier?.id ? await reader.person(p.supplier.id) : null;
      const t = p.totals ?? {};
      products.push({
        type: PRODUCT_TYPE[kind],
        description: productDescription(kind, p),
        startDate: productStart(p),
        endDate: isoDate(p.end_date) ?? isoDate(p.check_out) ?? isoDate(p.arrival_date) ?? isoDate(p.dropoff_date),
        locator: productLocator(p),
        supplierName: str(supplier?.name ?? supplier?.legal_name, 150),
        status: "CONFIRMADA",
        priceCents: cents(t.customer_amount),
        netCents: null,
        taxesCents: Math.max(0, cents(t.rav_fee) - cents(t.rav_fee_discount)) + Math.max(0, cents(t.du_fee) - cents(t.du_fee_discount)),
        commissionCents: cents(p.commission_amount),
        overCents: cents(p.over),
      });
    }
  }
  if (products.some((p) => p.priceCents <= 0)) warnings.push("Há produto sem valor no Monde: ele não entra na venda.");
  const passengers: NormalizedPerson[] = [];
  for (const id of [...paxIds].slice(0, 50)) {
    const p = await personOf(reader, id);
    if (p) passengers.push(p);
  }
  return {
    connector: "MONDE",
    externalId: d.id,
    locator: d.sale_number ? `Venda nº ${d.sale_number}` : null,
    status: STATUS[d.status ?? ""] ?? "DESCONHECIDO",
    rawStatus: d.status ?? null,
    saleDate: isoDate(d.sale_date),
    currency: "BRL",
    holder: await personOf(reader, d.payer?.id),
    passengers,
    products,
    voucherUrl: null,
    warnings,
  };
}

export const mondeConnector: SupplierConnector = {
  kind: "MONDE",
  label: "Monde (atalho)",
  ready: true,
  searchModes: ["LOCATOR", "DATE"],
  fields: [], // a credencial é a da tela "Importar do Monde"
  async testCredentials(c) {
    await mondeGet(token(c), "/companies?size=1");
    return { detail: "Credencial do Monde conferida." };
  },
  async searchByLocator(c, value) {
    const n = value.replace(/\D/g, "");
    if (!n || n.length > 9) throw new AppError("No Monde, busque pelo número da venda (só números). A API do Monde não busca por localizador: use a busca por data.");
    return summaries(c, `number=${n}&status=opened,closed,canceled`, 1);
  },
  async searchByDate(c, range) {
    const { from, to } = checkRange(range);
    return summaries(c, `date_field=sale_date&date_from=${from}&date_to=${to}&status=opened,closed`);
  },
  async fetchBooking(c, externalId) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(externalId)) throw new AppError("Venda do Monde inválida.");
    const reader = new MondeReader(token(c));
    const d = (await reader.get(`/sales/${externalId}`)) as MondeSale | null;
    if (!d) throw new AppError("Venda não encontrada no Monde.", "NOT_FOUND");
    return mapMondeSale(reader, d);
  },
};
