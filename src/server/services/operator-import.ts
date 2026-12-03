/**
 * Importação de vendas das operadoras (Orinter, BWT, FRT Operadora, FRT Consolidadora, Azul Viagens).
 *
 * Dois caminhos:
 * 1. Atalho pelo Monde: a venda vai da operadora para o Monde pelo "Importar" de sempre e a gestão puxa do Monde
 *    (busca por nº da venda ou data; gravação pela importação do Monde já existente, com parcelas e baixas).
 * 2. Direto na operadora: conector por agência (Infotravel, Wooba, Genius, Azul Viagens), credenciais
 *    criptografadas; a reserva vira uma venda pré-preenchida para conferência e é gravada pelo MESMO createSale
 *    da tela de nova venda (parcelas, contas a pagar, comissão, reservas, contrato e eventos).
 *
 * Sem duplicar: a venda guarda a origem em Sale.externalRef ("op:<OPERADORA>:<id>" ou "monde:<id>"), único por
 * agência. Cada importação fica registrada em OperatorImport e na auditoria.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { assertCan, can, today, type Ctx } from "../context";
import { AppError } from "../errors";
import { audit } from "../audit";
import { decryptSecret, encryptSecret } from "../secrets";
import { assertPublicHttpsUrl } from "../net-guard";
import { clientScope } from "./registry";
import { upsertImportedClient } from "./client-import";
import { createSale } from "./sales";
import { importMondeSaleById, mondeCredential } from "./monde";
import { CONNECTORS, OPERATORS, OPERATOR_KEYS, isOperatorKey, searchModesOf, type OperatorKey } from "../operators/catalog";
import { bookingToSale } from "../operators/mapping";
import { normalizeBaseUrl } from "../operators/util";
import type { BookingSummary, ConnectorCredentials, ConnectorKind, NormalizedBooking, SearchMode } from "../operators/types";

export type ImportSource = OperatorKey | "MONDE";
const isSource = (v: unknown): v is ImportSource => v === "MONDE" || isOperatorKey(v);
const EXTERNAL_ID = /^[A-Za-z0-9._-]{1,64}$/;

export const importRefOf = (source: ImportSource, externalId: string) => (source === "MONDE" ? `monde:${externalId}` : `op:${source}:${externalId}`);

/** "op:ORINTER:123" → { source, externalId } (recusa qualquer outra coisa). */
export function parseImportRef(ref: unknown): { source: OperatorKey; externalId: string } | null {
  if (typeof ref !== "string") return null;
  const m = /^op:([A-Z_]+):([A-Za-z0-9._-]{1,64})$/.exec(ref);
  return m && isOperatorKey(m[1]) ? { source: m[1], externalId: m[2] } : null;
}

// ------------------------------ Conexões (Configurações › Integrações) ------------------------------

type Stored = Prisma.OperatorConnectionGetPayload<{ include: { supplier: { select: { id: true; name: true } } } }>;

function parseJson(s: string | null | undefined): Record<string, string> {
  try {
    const v = JSON.parse(s || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Conexão para a tela: sem segredos (só o final da senha). */
function view(c: Stored) {
  return {
    connector: c.connector as ConnectorKind,
    config: parseJson(c.configJson),
    secretHint: c.secretHint,
    hasSecrets: !!c.secretsEnc,
    supplierId: c.supplierId,
    supplierName: c.supplier?.name ?? null,
    status: c.status,
    lastError: c.lastError,
    lastTestAt: c.lastTestAt?.toISOString() ?? null,
    updatedAt: c.updatedAt.toISOString(),
  };
}

function connectorInfo(kind: ConnectorKind) {
  const k = CONNECTORS[kind];
  return { kind, label: k.label, ready: k.ready, pendingNote: k.pendingNote ?? null, searchModes: k.searchModes, fields: k.fields.map(({ pattern: _p, ...f }) => (void _p, f)) };
}

/** Operadoras com a conexão de cada uma (tela de configurações; só administrador). */
export async function listOperatorConnections(ctx: Ctx) {
  assertCan(ctx, "settings.manage");
  const rows = await prisma.operatorConnection.findMany({ where: { companyId: ctx.companyId }, include: { supplier: { select: { id: true, name: true } } } });
  return OPERATOR_KEYS.map((key) => {
    const op = OPERATORS[key];
    const row = rows.find((r) => r.operatorKey === key);
    return { key, label: op.label, locatorLabel: op.locatorLabel, notes: op.notes, request: op.request, defaults: op.defaults ?? {}, connectors: op.connectors.map(connectorInfo), connection: row ? view(row) : null };
  });
}

export type SaveConnectionInput = { operatorKey: string; connector: string; config?: Record<string, unknown>; secrets?: Record<string, unknown>; supplierId?: string | null; createSupplier?: boolean };

export async function saveOperatorConnection(ctx: Ctx, input: SaveConnectionInput) {
  assertCan(ctx, "settings.manage");
  if (!isOperatorKey(input.operatorKey)) throw new AppError("Operadora inválida.");
  const op = OPERATORS[input.operatorKey];
  const kind = input.connector as Exclude<ConnectorKind, "MONDE">;
  if (!op.connectors.includes(kind)) throw new AppError(`Escolha como a ${op.label} se conecta.`);
  const connector = CONNECTORS[kind];
  const current = await prisma.operatorConnection.findUnique({ where: { companyId_operatorKey: { companyId: ctx.companyId, operatorKey: op.key } } });
  const keepSecrets = current?.connector === kind && current.secretsEnc ? parseJson(decryptSafe(current.secretsEnc)) : {};

  const config: Record<string, string> = {};
  const secrets: Record<string, string> = { ...keepSecrets };
  let secretChanged = false;
  for (const f of connector.fields) {
    const raw = String((f.secret ? input.secrets?.[f.key] : input.config?.[f.key]) ?? "").trim();
    if (raw.length > 500) throw new AppError(`${f.label}: valor longo demais.`);
    if (f.secret) {
      if (raw) {
        secrets[f.key] = raw;
        secretChanged = true;
      }
      if (f.required && !secrets[f.key]) throw new AppError(`Preencha: ${f.label}.`);
      continue;
    }
    if (f.required && !raw) throw new AppError(`Preencha: ${f.label}.`);
    if (raw && f.pattern && !f.pattern.test(raw)) throw new AppError(f.patternMessage ?? `${f.label}: formato inválido.`);
    if (raw) config[f.key] = f.key === "baseUrl" ? normalizeBaseUrl(raw) : raw;
  }
  if (config.baseUrl) await assertPublicHttpsUrl(config.baseUrl); // endereço digitado pelo admin: nunca a rede interna

  let supplierId = input.supplierId || null;
  if (supplierId && !(await prisma.supplier.findFirst({ where: { id: supplierId, companyId: ctx.companyId }, select: { id: true } }))) throw new AppError("Fornecedor não encontrado.");
  if (!supplierId && input.createSupplier) {
    const found = await prisma.supplier.findFirst({ where: { companyId: ctx.companyId, name: op.label, archivedAt: null }, select: { id: true } });
    supplierId =
      found?.id ??
      (await prisma.supplier.create({ data: { companyId: ctx.companyId, name: op.label, category: op.key === "FRT_CONSOLIDADORA" ? "CONSOLIDADORA" : "OPERADORA", notes: "Cadastrado pela configuração da importação de reservas." } })).id;
  }

  const hasSecrets = Object.keys(secrets).length > 0;
  const data = {
    connector: kind,
    configJson: JSON.stringify(config),
    secretsEnc: hasSecrets ? encryptSecret(JSON.stringify(secrets)) : null,
    // nenhum caractere da senha volta para a tela: só a data em que foi salva
    secretHint: !hasSecrets ? null : secretChanged || !current?.secretHint ? `salva em ${new Date().toLocaleDateString("pt-BR", { timeZone: ctx.timezone })}` : current.secretHint,
    supplierId,
    status: "NAO_TESTADA",
    lastError: null,
    lastTestAt: null,
  };
  await prisma.operatorConnection.upsert({
    where: { companyId_operatorKey: { companyId: ctx.companyId, operatorKey: op.key } },
    create: { companyId: ctx.companyId, operatorKey: op.key, ...data },
    update: data,
  });
  // nunca grava segredo na auditoria
  await audit(prisma, ctx, "operadora.configurada", "OperatorConnection", null, { operadora: op.key, conector: kind, senhaAlterada: secretChanged, fornecedor: supplierId });
}

function decryptSafe(enc: string) {
  try {
    return decryptSecret(enc);
  } catch {
    return "{}";
  }
}

export async function removeOperatorConnection(ctx: Ctx, operatorKey: string) {
  assertCan(ctx, "settings.manage");
  if (!isOperatorKey(operatorKey)) throw new AppError("Operadora inválida.");
  await prisma.operatorConnection.deleteMany({ where: { companyId: ctx.companyId, operatorKey } });
  await audit(prisma, ctx, "operadora.removida", "OperatorConnection", null, { operadora: operatorKey });
}

async function loadCredentials(ctx: Ctx, source: ImportSource): Promise<{ kind: ConnectorKind; cred: ConnectorCredentials; supplierId: string | null }> {
  if (source === "MONDE") return { kind: "MONDE", cred: { config: {}, secrets: { token: await mondeCredential(ctx) } }, supplierId: null };
  const c = await prisma.operatorConnection.findUnique({ where: { companyId_operatorKey: { companyId: ctx.companyId, operatorKey: source } } });
  if (!c) throw new AppError(`A ${OPERATORS[source].label} ainda não está configurada. O administrador cadastra a credencial em Configurações › Integrações.`);
  let secrets: Record<string, string> = {};
  if (c.secretsEnc) {
    try {
      secrets = JSON.parse(decryptSecret(c.secretsEnc));
    } catch {
      throw new AppError(`A senha salva da ${OPERATORS[source].label} não pôde ser lida. O administrador precisa cadastrá-la de novo.`);
    }
  }
  return { kind: c.connector as ConnectorKind, cred: { config: parseJson(c.configJson), secrets }, supplierId: c.supplierId };
}

/** Erro do fornecedor em mensagem segura (nunca repassa detalhe interno nem segredo). */
function friendly(e: unknown, label: string): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return new AppError(`${label} demorou demais para responder. Tente de novo.`);
  return new AppError(`Falha de comunicação com ${label}. Tente de novo em instantes.`);
}

/** "Testar conexão": confere a credencial no fornecedor e guarda o resultado. */
export async function testOperatorConnection(ctx: Ctx, operatorKey: string) {
  assertCan(ctx, "settings.manage");
  if (!isOperatorKey(operatorKey)) throw new AppError("Operadora inválida.");
  const { kind, cred } = await loadCredentials(ctx, operatorKey);
  const label = CONNECTORS[kind].label;
  try {
    const r = await CONNECTORS[kind].testCredentials(cred);
    await prisma.operatorConnection.update({ where: { companyId_operatorKey: { companyId: ctx.companyId, operatorKey } }, data: { status: "OK", lastError: null, lastTestAt: new Date() } });
    return r;
  } catch (e) {
    const err = friendly(e, label);
    await prisma.operatorConnection.update({ where: { companyId_operatorKey: { companyId: ctx.companyId, operatorKey } }, data: { status: "ERRO", lastError: err.message.slice(0, 300), lastTestAt: new Date() } });
    throw err;
  }
}

// ------------------------------ Vendas › Importar da operadora ------------------------------

/** Pode usar o atalho do Monde (grava venda confirmada com financeiro e baixas). */
const canMonde = (ctx: Ctx) => ["sales.edit_all", "finance.manage"].every((p) => can(ctx, p as never));

/** Origens disponíveis na tela de importação, com a situação de cada uma. */
export async function importSources(ctx: Ctx) {
  assertCan(ctx, "sales.create");
  const [rows, monde] = await Promise.all([
    prisma.operatorConnection.findMany({ where: { companyId: ctx.companyId }, select: { operatorKey: true, connector: true, status: true, lastError: true } }),
    prisma.mondeIntegration.findUnique({ where: { companyId: ctx.companyId }, select: { login: true } }),
  ]);
  const operators = OPERATOR_KEYS.map((key) => {
    const op = OPERATORS[key];
    const row = rows.find((r) => r.operatorKey === key);
    const kind = (row?.connector ?? op.connectors[0]) as ConnectorKind;
    const k = CONNECTORS[kind];
    return {
      key: key as ImportSource,
      label: op.label,
      configured: !!row,
      connector: row ? k.label : null,
      ready: !!row && k.ready,
      pendingNote: row && !k.ready ? (k.pendingNote ?? null) : null,
      status: row?.status ?? null,
      searchModes: searchModesOf(key, kind),
      locatorLabel: op.locatorLabel,
      notes: op.notes,
      request: op.request,
    };
  });
  const mondeReady = !!monde && !monde.login.includes("@");
  return {
    monde: { key: "MONDE" as ImportSource, label: "Monde (atalho)", configured: mondeReady, allowed: canMonde(ctx), searchModes: ["LOCATOR", "DATE"] as SearchMode[], locatorLabel: "Nº da venda no Monde" },
    operators,
    canConfigure: can(ctx, "settings.manage"),
  };
}

async function existingSales(ctx: Ctx, refs: string[]) {
  if (!refs.length) return new Map<string, { id: string; code: string }>();
  const rows = await prisma.sale.findMany({ where: { companyId: ctx.companyId, externalRef: { in: refs } }, select: { id: true, code: true, externalRef: true } });
  return new Map(rows.map((r) => [r.externalRef!, { id: r.id, code: r.code }]));
}

export type SearchInput = { source: string; mode: string; value?: string; from?: string; to?: string };

/** Busca reservas na origem e marca as que já viraram venda nesta agência. */
export async function searchOperator(ctx: Ctx, input: SearchInput): Promise<(BookingSummary & { existing: { id: string; code: string } | null })[]> {
  assertCan(ctx, "sales.create");
  if (!isSource(input.source)) throw new AppError("Escolha a operadora.");
  if (input.source === "MONDE" && !canMonde(ctx)) throw new AppError("A importação pelo Monde é feita por quem gerencia o financeiro.", "FORBIDDEN");
  const { kind, cred } = await loadCredentials(ctx, input.source);
  const connector = CONNECTORS[kind];
  const modes = input.source === "MONDE" ? connector.searchModes : searchModesOf(input.source, kind);
  const mode = input.mode as SearchMode;
  if (!modes.includes(mode)) throw new AppError(mode === "DATE" ? "Esta operadora não busca por data." : "Esta operadora busca só por data.");
  let found: BookingSummary[];
  try {
    if (mode === "LOCATOR") {
      const v = String(input.value ?? "").trim();
      if (!v || v.length > 60) throw new AppError("Informe o número para buscar.");
      found = await connector.searchByLocator(cred, v);
    } else found = await connector.searchByDate(cred, { from: String(input.from ?? ""), to: String(input.to ?? "") });
  } catch (e) {
    throw friendly(e, connector.label);
  }
  const list = found.filter((b) => EXTERNAL_ID.test(b.externalId)).slice(0, 60);
  const known = await existingSales(ctx, list.map((b) => importRefOf(input.source as ImportSource, b.externalId)));
  return list.map((b) => ({ ...b, existing: known.get(importRefOf(input.source as ImportSource, b.externalId)) ?? null }));
}

async function fetchBooking(ctx: Ctx, source: ImportSource, externalId: string) {
  if (!EXTERNAL_ID.test(externalId)) throw new AppError("Reserva inválida.");
  const { kind, cred, supplierId } = await loadCredentials(ctx, source);
  const connector = CONNECTORS[kind];
  try {
    return { booking: await connector.fetchBooking(cred, externalId), kind, supplierId };
  } catch (e) {
    throw friendly(e, connector.label);
  }
}

/** Cliente da reserva já cadastrado (CPF/CNPJ, e-mail ou passaporte), no escopo de quem importa. */
async function matchClient(ctx: Ctx, b: NormalizedBooking) {
  const h = b.holder ?? b.passengers[0] ?? null;
  if (!h) return null;
  const or: Prisma.ClientWhereInput[] = [
    ...(h.document ? [{ document: h.document }] : []),
    ...(h.email ? [{ email: { equals: h.email } }] : []),
    ...(h.passportNumber ? [{ passportNumber: h.passportNumber }] : []),
  ];
  if (!or.length) return null;
  return prisma.client.findFirst({ where: { AND: [clientScope(ctx), { archivedAt: null }, { OR: or }] }, select: { id: true, name: true, document: true, whatsapp: true }, orderBy: { createdAt: "asc" } });
}

/**
 * Tela de conferência: busca a reserva e devolve a venda pré-preenchida, o cliente encontrado, os avisos do que não
 * veio e a venda já existente (se a reserva já foi importada). Não grava nada.
 */
export async function prepareOperatorImport(ctx: Ctx, source: string, externalId: string) {
  assertCan(ctx, "sales.create");
  if (!isSource(source)) throw new AppError("Operadora inválida.");
  if (source === "MONDE" && !canMonde(ctx)) throw new AppError("A importação pelo Monde é feita por quem gerencia o financeiro.", "FORBIDDEN");
  const importRef = importRefOf(source, externalId);
  const { booking, kind, supplierId } = await fetchBooking(ctx, source, externalId);
  const existing = (await existingSales(ctx, [importRef])).get(importRef) ?? null;
  const op = source === "MONDE" ? null : OPERATORS[source];
  const mapped = bookingToSale(booking, { operatorLabel: op?.label ?? "Monde", connectorLabel: CONNECTORS[kind].label, supplierId, today: today(ctx) });
  const { prefill } = mapped;
  // Monde grava pela importação do Monde (parcelas, fornecedores e baixas vêm de lá): só os avisos da própria venda
  // (a nota "pagamentos não vêm" da operadora repete o aviso geral do mapeamento: fica só um)
  const warnings = op ? [...mapped.warnings, ...op.notes.filter((n) => !mapped.warnings.includes(n) && !/^Pagamentos\b/.test(n))] : [...booking.warnings];
  // mesma reserva lançada à mão ou vinda pelo Monde (sem o vínculo): avisa pelo localizador
  const loc = booking.locator && booking.locator.length >= 5 && !booking.locator.startsWith("Venda nº") ? booking.locator : null;
  const sameLocator = loc && !existing ? await prisma.sale.findFirst({ where: { companyId: ctx.companyId, status: { not: "CANCELADA" }, OR: [{ locator: loc }, { items: { some: { locator: loc } } }] }, select: { id: true, code: true } }) : null;
  return { source, sourceLabel: op?.label ?? "Monde", connectorLabel: CONNECTORS[kind].label, booking, prefill, warnings, client: await matchClient(ctx, booking), existing, sameLocator, importRef };
}

/** Cadastra o cliente com os dados da reserva (ou completa o cadastro existente), para a conferência. */
export async function createClientFromBooking(ctx: Ctx, source: string, externalId: string) {
  assertCan(ctx, "clients.manage");
  if (!isSource(source)) throw new AppError("Operadora inválida.");
  const { booking } = await fetchBooking(ctx, source, externalId);
  const h = booking.holder ?? booking.passengers[0];
  if (!h) throw new AppError("A reserva não trouxe os dados do cliente: cadastre no campo Cliente.");
  const out = await prisma.$transaction((tx) =>
    upsertImportedClient(tx, ctx, { name: h.name, document: h.document, email: h.email, whatsapp: h.phone, birthDate: h.birthDate, passportNumber: h.passportNumber, notes: `Cadastrado pela importação da reserva ${externalId}.` }),
  );
  return { id: out.id, outcome: out.outcome };
}

async function logImport(ctx: Ctx, row: { operatorKey: string; connector: string; externalId: string; externalRef: string; status: "IMPORTADA" | "DUPLICADA" | "ERRO"; saleId?: string | null; message?: string | null }) {
  await prisma.operatorImport.create({ data: { companyId: ctx.companyId, userId: ctx.userId, saleId: row.saleId ?? null, message: row.message?.slice(0, 300) ?? null, operatorKey: row.operatorKey, connector: row.connector, externalId: row.externalId, externalRef: row.externalRef, status: row.status } });
}

/**
 * Salva a venda conferida. Usa o mesmo createSale da nova venda (parcelas, contas a pagar, comissão, reservas,
 * contrato, eventos), com a origem gravada para não importar a mesma reserva duas vezes.
 */
export async function createSaleFromImport(ctx: Ctx, input: unknown, importRef: string) {
  assertCan(ctx, "sales.create");
  const ref = parseImportRef(importRef);
  if (!ref) throw new AppError("Importação inválida.");
  const conn = await prisma.operatorConnection.findUnique({ where: { companyId_operatorKey: { companyId: ctx.companyId, operatorKey: ref.source } }, select: { connector: true } });
  if (!conn) throw new AppError(`A ${OPERATORS[ref.source].label} não está configurada nesta agência.`);
  const externalRef = importRefOf(ref.source, ref.externalId);
  const base = { operatorKey: ref.source, connector: conn.connector, externalId: ref.externalId, externalRef };
  const duplicate = async () => {
    const s = await prisma.sale.findFirst({ where: { companyId: ctx.companyId, externalRef }, select: { id: true, code: true } });
    await logImport(ctx, { ...base, status: "DUPLICADA", saleId: s?.id });
    return new AppError(`Esta reserva já foi importada na venda ${s?.code ?? ""}.`.replace(" .", "."), "CONFLICT");
  };
  if (await prisma.sale.findFirst({ where: { companyId: ctx.companyId, externalRef }, select: { id: true } })) throw await duplicate();
  let sale: Awaited<ReturnType<typeof createSale>>;
  try {
    sale = await createSale(ctx, input, { origin: "OPERADORA", externalRef });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw await duplicate(); // duas abas salvando ao mesmo tempo
    throw e;
  }
  await logImport(ctx, { ...base, status: "IMPORTADA", saleId: sale.id });
  await audit(prisma, ctx, "venda.importada_operadora", "Sale", sale.id, { operadora: ref.source, conector: conn.connector, reserva: ref.externalId });
  return sale;
}

/** Atalho do Monde: grava a venda escolhida pela importação do Monde (com parcelas e baixas) e registra. */
export async function importFromMonde(ctx: Ctx, mondeId: string) {
  assertCan(ctx, "sales.create");
  if (!canMonde(ctx)) throw new AppError("A importação pelo Monde é feita por quem gerencia o financeiro.", "FORBIDDEN");
  const externalRef = importRefOf("MONDE", mondeId);
  const base = { operatorKey: "MONDE", connector: "MONDE", externalId: mondeId, externalRef };
  try {
    const r = await importMondeSaleById(ctx, mondeId);
    await logImport(ctx, { ...base, status: r.created ? "IMPORTADA" : "DUPLICADA", saleId: r.saleId });
    if (r.created) await audit(prisma, ctx, "venda.importada_operadora", "Sale", r.saleId, { operadora: "MONDE", conector: "MONDE", reserva: mondeId });
    return r;
  } catch (e) {
    const err = friendly(e, "o Monde");
    await logImport(ctx, { ...base, status: "ERRO", message: err.message });
    throw err;
  }
}

/** Últimas importações da agência (tela de importação). */
export async function recentImports(ctx: Ctx) {
  assertCan(ctx, "sales.create");
  const rows = await prisma.operatorImport.findMany({ where: { companyId: ctx.companyId, ...(can(ctx, "sales.view_all") ? {} : { userId: ctx.userId }) }, orderBy: { createdAt: "desc" }, take: 10 });
  const sales = await prisma.sale.findMany({ where: { companyId: ctx.companyId, id: { in: rows.map((r) => r.saleId).filter(Boolean) as string[] } }, select: { id: true, code: true } });
  return rows.map((r) => ({ id: r.id, source: r.operatorKey, label: isOperatorKey(r.operatorKey) ? OPERATORS[r.operatorKey].label : "Monde", externalId: r.externalId, status: r.status, message: r.message, sale: sales.find((s) => s.id === r.saleId) ?? null, createdAt: r.createdAt.toISOString() }));
}
