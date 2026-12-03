/**
 * Conector Infotravel (Infotera): Orinter, BWT e FRT Operadora usam o Infotravel.
 *
 * O que está CONFIRMADO na documentação pública (developers.infotravel.com.br, páginas Autenticação,
 * Ambientes & limites, Fluxos comuns, Erros & status e Webhooks, lidas em 03/12/2026):
 * - caminho fixo /infotravel/api/v1 no domínio de cada operadora (cada cliente Infotera tem o próprio domínio);
 * - POST /authenticate com { username, password, client, agency } → { accessToken, type: "Bearer", expire_seconds };
 *   recusa vem como 400 (nunca 401) com { message, exceptionCode }; token vale ~24 h e 401 pede novo login;
 * - GET /booking/{id}: id numérico ("Invalid booking ID: abc. The ID must be a number."); id inexistente = 204 sem corpo;
 * - reserva com status (21 valores, mapeados abaixo), contact (o e-mail volta como `mail`), bookingAmount,
 *   urlVoucher e uma lista por produto (bookingHotels, bookingFlights, bookingTours, bookingTickets,
 *   bookingExperiences, bookingPackages…), cada item com status próprio e `names` (passageiros);
 * - limite: 15 requisições por segundo por credencial (429); datas YYYY-MM-DD; moeda ISO em `currency`.
 *
 * O que NÃO está público: a referência do grupo "Backoffice" (busca de reservas por período, localizador ou
 * voucher) e o formato detalhado dos valores (tarifa, taxas, comissão) fica na referência da API, que exige chave
 * fornecida pela Infotera. Por isso:
 * - a busca por número da reserva usa GET /booking/{id} (documentado);
 * - a busca por data fica desligada até a Infotera liberar a referência do Backoffice (docs/plano-importacao-operadoras.md);
 * - a leitura dos valores é tolerante (aceita número ou objeto { value/amount/total, currency } e linhas por FareType)
 *   e PRECISA ser conferida com uma resposta real em homologação antes de ligar em produção.
 */
import { createHash } from "node:crypto";
import { AppError } from "../errors";
import type { ConnectorCredentials, NormalizedBooking, NormalizedPerson, NormalizedProduct, SupplierConnector, BookingStatus } from "./types";
import { summaryOf } from "./types";
import type { ProductType } from "@/lib/constants";
import { digits, isObj, isoDate, normalizeBaseUrl, sleep, statusFrom, str, toCents, type Obj } from "./util";

const API_PATH = "/infotravel/api/v1";

/** Os 21 status da reserva (página Erros & status). */
const STATUS: Record<string, BookingStatus> = {
  CONFIRMED: "CONFIRMADA",
  MODIFIED: "CONFIRMADA",
  RESERVED: "PENDENTE",
  PROCESSING: "PENDENTE",
  IN_PAYMENT_PROCESS: "PENDENTE",
  EMISSION: "PENDENTE",
  EDITION: "PENDENTE",
  ORDER: "PENDENTE",
  ON_REQUEST: "PENDENTE",
  WAITING_LIST: "PENDENTE",
  ANALYSIS: "PENDENTE",
  CANCELED: "CANCELADA",
  EXPIRED: "CANCELADA",
  DENIED: "CANCELADA",
  IN_CANCELLATION_PROCESS: "CANCELADA",
  // CREATION (pré-reserva), QUOTATION (orçamento), INCONSISTENT, BLOCKED, NOT_INTEGRATED e EMPTY: DESCONHECIDO
};

/** Lista de produtos da reserva → tipo de produto da gestão. As 6 primeiras aparecem na doc pública. */
const PRODUCT_LISTS: Record<string, ProductType> = {
  bookingHotels: "HOTEL",
  bookingFlights: "AEREO",
  bookingTours: "PASSEIO",
  bookingTickets: "PASSEIO",
  bookingExperiences: "PASSEIO",
  bookingPackages: "PACOTE",
  // nomes prováveis dos demais produtos citados na doc (traslados, veículos, seguros, rodoviário, circuito):
  // a doc pública não dá o nome da lista; qualquer outra lista "booking…" entra como OUTROS
  bookingTransfers: "TRANSFER",
  bookingVehicles: "LOCACAO",
  bookingInsurances: "SEGURO",
  bookingBuses: "TRANSFER",
  bookingCircuits: "PACOTE",
};

/** FareTypes (página Erros & status) agrupados para a venda. */
const TAX_FARES = new Set(["TAXES_AND_DUTIES", "BOARDING_RATE", "SERVICE_CHARGE", "BOOKING_TAX", "IOF", "TAX", "TAX_DU", "TAX_ISS", "TAX_IRRF", "TAX_ADM", "TAX_PORT", "TAX_OTHERS", "TAX_PAYMENT", "SEA_HARBOR_RATE", "ADDITIONAL_SERVICE_CHARGE"]);
const COMMISSION_FARES = new Set(["COMMISSION_INCENTIVE", "RAV_COMMISSION", "COMMISSION_ADJUSTMENT"]);
const OVER_FARES = new Set(["OVER_RATE"]);

// ------------------------------ HTTP ------------------------------

type Conn = { base: string; username: string; password: string; client: string; agency: string };
const tokens = new Map<string, { token: string; exp: number }>();

function conn(c: ConnectorCredentials): Conn {
  const base = normalizeBaseUrl(c.config.baseUrl, "o endereço do Infotravel da operadora");
  const out = { base: base.endsWith(API_PATH) ? base : `${base}${API_PATH}`, username: c.config.username ?? "", password: c.secrets.password ?? "", client: c.config.client ?? "", agency: c.config.agency ?? "" };
  if (!out.username || !out.password || !out.client || !out.agency) throw new AppError("Preencha usuário, senha, client e código da agência do Infotravel.");
  return out;
}
// a senha entra na chave (como hash): outra agência com o mesmo usuário e senha errada nunca reaproveita o token
const cacheKey = (k: Conn) => createHash("sha256").update(`${k.base}|${k.client}|${k.agency}|${k.username}|${k.password}`).digest("hex");

/** Mensagem do Infotravel sem o prefixo fixo "Requisition must be revised!". */
async function errorMessage(res: Response) {
  const text = await res.text().catch(() => "");
  let msg = text;
  try {
    const j = JSON.parse(text) as { message?: string };
    if (j?.message) msg = j.message;
  } catch {
    // texto puro (ex.: RESTEASY003210 ou erro do parser)
  }
  return msg.replace(/^Requisition must be revised!\s*/i, "").trim().slice(0, 200);
}

async function authenticate(k: Conn, force = false) {
  const key = cacheKey(k);
  const hit = tokens.get(key);
  if (!force && hit && hit.exp > Date.now() + 60_000) return hit.token;
  const res = await fetch(`${k.base}/authenticate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ username: k.username, password: k.password, client: k.client, agency: k.agency }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const why = await errorMessage(res);
    if (res.status === 400) throw new AppError(`O Infotravel recusou o login${why ? `: ${why}` : ""}. Confira usuário, senha, client (sigla) e agência (número).`);
    if (res.status === 404) throw new AppError("Endereço do Infotravel não encontrado. Confira o domínio informado pela operadora.");
    throw new AppError(`O Infotravel respondeu com erro ${res.status}${why ? `: ${why}` : ""}.`);
  }
  const j = (await res.json().catch(() => null)) as { accessToken?: string; expire_seconds?: number } | null;
  if (!j?.accessToken) throw new AppError("O Infotravel não devolveu o token de acesso.");
  const ttl = typeof j.expire_seconds === "number" && j.expire_seconds > 0 ? j.expire_seconds : 3600;
  tokens.set(key, { token: j.accessToken, exp: Date.now() + ttl * 1000 });
  return j.accessToken;
}

async function get(k: Conn, path: string): Promise<Obj | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const token = await authenticate(k);
    const res = await fetch(`${k.base}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    if (res.status === 401 && attempt === 0) {
      tokens.delete(cacheKey(k)); // token vencido: novo login e repete uma vez
      continue;
    }
    if (res.status === 429 && attempt < 2) {
      await sleep(1_100 * (attempt + 1)); // o balde do limite enche a cada segundo
      continue;
    }
    if (res.status === 204) return null;
    if (!res.ok) {
      const why = await errorMessage(res);
      if (res.status === 403) throw new AppError("A operadora não liberou este acesso no Infotravel (sem permissão). Peça a liberação do Backoffice.");
      if (res.status === 429) throw new AppError("O Infotravel pediu para aguardar (limite de requisições). Tente de novo em alguns segundos.");
      throw new AppError(`O Infotravel respondeu com erro ${res.status}${why ? `: ${why}` : ""}.`);
    }
    const text = await res.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as Obj;
    } catch {
      throw new AppError("O Infotravel devolveu uma resposta que não é JSON.");
    }
  }
  return null;
}

// ------------------------------ Mapeamento ------------------------------

/** Valor em centavos e moeda de um campo de valor (número, ou objeto com value/amount/total/price). */
export function readAmount(v: unknown): { cents: number; currency: string | null } | null {
  const direct = toCents(v);
  if (direct !== null) return { cents: direct, currency: null };
  if (!isObj(v)) return null;
  for (const k of ["value", "amount", "total", "totalAmount", "price", "priceWithTax", "sellingPrice"]) {
    const c = toCents(v[k]);
    if (c !== null) return { cents: c, currency: str(v.currency, 3) };
  }
  return null;
}

/** Linhas de valor com FareType (em qualquer lista de objetos com `fareType`). */
function fareLines(o: Obj): { type: string; cents: number }[] {
  const out: { type: string; cents: number }[] = [];
  for (const v of Object.values(o)) {
    if (!Array.isArray(v)) continue;
    for (const x of v) {
      if (!isObj(x) || typeof x.fareType !== "string") continue;
      const a = readAmount(x.value ?? x.amount ?? x.price ?? x);
      if (a) out.push({ type: x.fareType.toUpperCase(), cents: a.cents });
    }
  }
  return out;
}

function firstDate(o: Obj, keys: string[]) {
  for (const k of keys) {
    const d = isoDate(o[k]);
    if (d) return d;
  }
  return null;
}

function personFrom(x: unknown): NormalizedPerson | null {
  if (!isObj(x)) return null;
  const first = str(x.name) ?? str(x.firstName);
  const last = str(x.lastName) ?? str(x.surname);
  const full = first && last && !first.toUpperCase().includes(last.toUpperCase()) ? `${first} ${last}` : (first ?? last ?? "");
  const name = full.replace(/\s+/g, " ").trim();
  if (name.length < 2) return null;
  const doc = digits(x.cpf ?? x.document ?? x.documentNumber);
  return {
    name: name.slice(0, 120),
    document: doc && (doc.length === 11 || doc.length === 14) ? doc : null,
    email: str(x.mail ?? x.email, 120),
    phone: str(x.phone ?? x.cellphone ?? x.mobile, 30),
    birthDate: firstDate(x, ["birthDate", "birthday", "dateOfBirth"]),
    passportNumber: str(x.passport ?? x.passportNumber, 20),
  };
}

function productName(type: ProductType, item: Obj) {
  const inner = [item.hotel, item.package, item.tour, item.ticket, item.experience, item.vehicle, item.insurance, item.transfer].find(isObj) as Obj | undefined;
  const name = str(inner?.name) ?? str(item.name) ?? str(item.description);
  const route = Array.isArray(item.flights)
    ? (item.flights as unknown[])
        .filter(isObj)
        .map((f) => [str(f.origin ?? (isObj(f.departure) ? f.departure.code : null), 5), str(f.destination ?? (isObj(f.arrival) ? f.arrival.code : null), 5)].filter(Boolean).join(" → "))
        .filter(Boolean)
        .join(" / ")
    : null;
  return (type === "AEREO" ? route || name : name || route)?.slice(0, 300) ?? null;
}

function productFrom(type: ProductType, item: Obj, warnings: string[]): NormalizedProduct | null {
  const rawStatus = str(item.status);
  const status = statusFrom(rawStatus, STATUS);
  const lines = fareLines(item);
  const total = readAmount(item.amount ?? item.bookingAmount ?? item.price ?? item.total ?? item.totalAmount);
  const price = total?.cents ?? lines.filter((l) => !COMMISSION_FARES.has(l.type) && !OVER_FARES.has(l.type)).reduce((a, l) => a + l.cents, 0);
  const taxes = lines.filter((l) => TAX_FARES.has(l.type)).reduce((a, l) => a + l.cents, 0);
  const commissionLines = lines.filter((l) => COMMISSION_FARES.has(l.type));
  const commission = commissionLines.length ? commissionLines.reduce((a, l) => a + Math.abs(l.cents), 0) : (readAmount(item.commission ?? item.commissionAmount)?.cents ?? null);
  const net = readAmount(item.netAmount ?? item.net ?? item.netPrice)?.cents ?? null;
  const inner = [item.hotel, item.package, item.tour, item.ticket].find(isObj) as Obj | undefined;
  const p: NormalizedProduct = {
    type,
    description: productName(type, item),
    startDate: firstDate(item, ["start", "checkIn", "dateSelected", "date", "departureDate", "begin", "startDate"]) ?? (inner ? firstDate(inner, ["start", "checkIn", "startDate"]) : null),
    endDate: firstDate(item, ["end", "checkOut", "returnDate", "endDate"]) ?? (inner ? firstDate(inner, ["end", "checkOut", "endDate"]) : null),
    locator: str(item.locator ?? item.voucher ?? item.providerLocator ?? item.confirmationNumber, 60),
    supplierName: str(isObj(item.provider) ? item.provider.name : item.provider, 150),
    status,
    priceCents: Math.max(0, price),
    netCents: net,
    taxesCents: Math.max(0, taxes),
    commissionCents: commission,
    overCents: lines.filter((l) => OVER_FARES.has(l.type)).reduce((a, l) => a + Math.abs(l.cents), 0),
  };
  if (status === "CANCELADA") {
    warnings.push(`Produto cancelado na operadora ficou de fora: ${p.description ?? type}.`);
    return null;
  }
  if (!p.priceCents) warnings.push(`Sem valor na resposta da operadora para ${p.description ?? type}: preencha o valor.`);
  return p;
}

/** Converte a reserva do Infotravel (GET /booking/{id}) para o formato normalizado. */
export function mapInfotravelBooking(raw: Obj): NormalizedBooking {
  const b = isObj(raw.booking) ? raw.booking : raw;
  const id = str(b.id);
  if (!id) throw new AppError("A resposta do Infotravel não trouxe o número da reserva.");
  const warnings: string[] = [];
  const passengers = new Map<string, NormalizedPerson>();
  const addNames = (o: Obj) => {
    const lists = [o.names, ...(Array.isArray(o.rooms) ? (o.rooms as unknown[]).filter(isObj).map((r) => r.names) : [])];
    for (const l of lists) if (Array.isArray(l)) for (const n of l) {
      const p = personFrom(n);
      if (p && !passengers.has(p.name.toUpperCase())) passengers.set(p.name.toUpperCase(), p);
    }
  };
  const products: NormalizedProduct[] = [];
  const packages = Array.isArray(b.bookingPackages) ? (b.bookingPackages as unknown[]).filter(isObj) : [];
  for (const pk of packages) {
    // pacote com valor único vira um produto Pacote (os itens dele não viram produtos separados)
    for (const v of Object.values(pk)) if (Array.isArray(v)) for (const it of v) if (isObj(it)) addNames(it);
    addNames(pk);
    const p = productFrom("PACOTE", pk, warnings);
    if (p) products.push(p);
  }
  for (const [key, value] of Object.entries(b)) {
    if (key === "bookingPackages" || !key.startsWith("booking") || !Array.isArray(value)) continue;
    const type = PRODUCT_LISTS[key] ?? "OUTROS";
    for (const it of value) {
      if (!isObj(it)) continue;
      addNames(it);
      const p = productFrom(type, it, warnings);
      if (p) products.push(p);
    }
  }
  const total = readAmount(b.bookingAmount);
  if (!products.length && total && total.cents > 0) {
    products.push({ type: "PACOTE", description: str(b.type) ? `Reserva ${str(b.type)}` : "Reserva", startDate: null, endDate: null, locator: null, supplierName: null, status: "CONFIRMADA", priceCents: total.cents, netCents: null, taxesCents: 0, commissionCents: null, overCents: 0 });
    warnings.push("A reserva veio sem produtos detalhados: entrou como um produto com o valor total.");
  }
  const contact = isObj(b.contact) ? personFrom(b.contact) : null;
  const rawStatus = str(b.status);
  const status = statusFrom(rawStatus, STATUS);
  if (status === "DESCONHECIDO") warnings.push(`Situação da reserva na operadora: ${rawStatus ?? "não informada"}. Confira antes de importar.`);
  if (status === "PENDENTE") warnings.push(`A reserva ainda não está confirmada na operadora (${rawStatus}).`);
  return {
    connector: "INFOTRAVEL",
    externalId: id,
    locator: str(b.locator ?? b.voucher ?? b.externalId, 60) ?? id,
    status,
    rawStatus,
    // data da venda = confirmação (como o Monde faz); sem ela, a criação
    saleDate: firstDate(b, ["confirmationDate", "dateConfirmation", "confirmedAt", "creationDate", "dateCreation", "createdAt", "date"]),
    currency: (total?.currency ?? str(b.currency, 3) ?? "BRL").toUpperCase(),
    holder: contact,
    passengers: [...passengers.values()],
    products,
    voucherUrl: str(b.urlVoucher, 500),
    warnings,
  };
}

// ------------------------------ Conector ------------------------------

export const infotravelConnector: SupplierConnector = {
  kind: "INFOTRAVEL",
  label: "Infotravel (Infotera)",
  ready: true,
  pendingNote:
    "Busca por número da reserva funcionando pela API documentada. A busca por data depende da referência do Backoffice, que a Infotera libera só para parceiros: fica desligada até lá. Os valores precisam ser conferidos com uma reserva real em homologação.",
  searchModes: ["LOCATOR"],
  fields: [
    { key: "baseUrl", label: "Endereço do Infotravel da operadora", placeholder: "https://dominio-da-operadora", required: true, hint: "Domínio que a operadora/Infotera informa junto com a credencial. O sistema completa com /infotravel/api/v1." },
    { key: "client", label: "Client (sigla)", required: true, pattern: /^[A-Za-z0-9_-]{1,40}$/, patternMessage: "O client é a sigla da empresa no Infotera (letras e números)." },
    { key: "agency", label: "Agência (código numérico)", required: true, pattern: /^\d{1,12}$/, patternMessage: "A agência é um número. Não troque com o client." },
    { key: "username", label: "Usuário da integração", required: true },
    { key: "password", label: "Senha da integração", secret: true, required: true },
  ],
  async testCredentials(c) {
    const k = conn(c);
    await authenticate(k, true);
    return { detail: "Login no Infotravel conferido." };
  },
  async searchByLocator(c, locator) {
    const id = locator.trim();
    if (!/^\d{1,15}$/.test(id))
      throw new AppError("No Infotravel, busque pelo número da reserva (só números). A busca por localizador ou voucher depende do módulo Backoffice, ainda não liberado.");
    const raw = await get(conn(c), `/booking/${id}`);
    return raw ? [summaryOf(mapInfotravelBooking(raw))] : [];
  },
  async searchByDate() {
    throw new AppError("A busca por data no Infotravel depende da referência do Backoffice, que a Infotera ainda não liberou para o sistema. Busque pelo número da reserva.");
  },
  async fetchBooking(c, externalId) {
    if (!/^\d{1,15}$/.test(externalId)) throw new AppError("Número de reserva inválido.");
    const raw = await get(conn(c), `/booking/${externalId}`);
    if (!raw) throw new AppError("Reserva não encontrada no Infotravel.", "NOT_FOUND");
    return mapInfotravelBooking(raw);
  },
};

/** Só para testes: esquece os tokens guardados. */
export function _resetInfotravelTokens() {
  tokens.clear();
}
