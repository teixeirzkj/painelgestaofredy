/**
 * Importação de reservas das operadoras: conectores (respostas simuladas), mapeamento para a venda, credenciais
 * criptografadas, deduplicação e isolamento entre agências. Nenhuma chamada real.
 *
 * As respostas do Infotravel abaixo são FIXTURES montadas a partir da documentação pública (login, status,
 * FareType, listas booking*). O formato exato dos valores ainda precisa ser conferido com uma reserva real em
 * homologação (docs/plano-importacao-operadoras.md).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/server/net-guard", () => ({ assertPublicHttpsUrl: async () => undefined, isPrivateAddress: () => false }));

import { prisma } from "@/server/db";
import { infotravelConnector, mapInfotravelBooking, readAmount, _resetInfotravelTokens } from "@/server/operators/infotravel";
import { woobaConnector, azulViagensConnector, geniusConnector } from "@/server/operators/stubs";
import { mondeConnector } from "@/server/operators/monde";
import { bookingToSale } from "@/server/operators/mapping";
import { OPERATORS, searchModesOf } from "@/server/operators/catalog";
import {
  createClientFromBooking,
  createSaleFromImport,
  importSources,
  listOperatorConnections,
  parseImportRef,
  prepareOperatorImport,
  recentImports,
  saveOperatorConnection,
  searchOperator,
  testOperatorConnection,
} from "@/server/services/operator-import";
import { makeCompany } from "./helpers";

const BASE = "https://reservas.operadora-teste.com.br";
const PASSWORD = "senha-secreta-da-operadora-123";
const CRED = { config: { baseUrl: BASE, client: "ORT", agency: "321", username: "agencia.api" }, secrets: { password: PASSWORD } };

/** Reserva simulada (formato a validar com a operadora). */
const BOOKING = {
  id: 98765,
  status: "CONFIRMED",
  type: "HOTEL_FLIGHT_PACKAGE",
  confirmationDate: "2026-11-20T10:00:00",
  contact: { name: "Carla Reserva", mail: "carla@exemplo.com", phone: "41999990000" },
  bookingAmount: { value: 5200.0, currency: "BRL" },
  urlVoucher: "https://voucher.exemplo/98765",
  bookingHotels: [
    {
      status: "CONFIRMED",
      hotel: { id: 1, name: "Hotel Mar Azul" },
      checkIn: "2027-01-10",
      checkOut: "2027-01-17",
      locator: "HTL55",
      amount: { value: 3000, currency: "BRL" },
      fares: [
        { fareType: "FARE", value: 2800 },
        { fareType: "TAXES_AND_DUTIES", value: 200 },
        { fareType: "COMMISSION_INCENTIVE", value: 300 },
      ],
      names: [{ name: "Carla", lastName: "Reserva", birthDate: "1985-02-03", document: "390.533.447-05" }, { name: "Pedro Reserva" }],
    },
  ],
  bookingFlights: [
    {
      status: "CONFIRMED",
      flights: [
        { origin: "CWB", destination: "SSA" },
        { origin: "SSA", destination: "CWB" },
      ],
      date: "2027-01-10",
      locator: "XYZ123",
      amount: 2200,
      netAmount: 2000,
      names: [{ name: "Carla Reserva" }],
    },
  ],
  bookingTours: [{ status: "CANCELED", tour: { name: "Passeio de barco" }, amount: 150 }],
};

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
type Call = { method: string; url: string; auth: string | null; body: unknown };

/** Infotravel simulado: login, consulta de reserva, 204 para inexistente, 401 com token velho. */
function fakeInfotravel(opts: { failLogin?: boolean; expireFirstToken?: boolean } = {}) {
  const calls: Call[] = [];
  let logins = 0;
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? null;
    calls.push({ method, url, auth, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (!url.startsWith(`${BASE}/infotravel/api/v1/`)) return new Response("RESTEASY003210: Could not find resource for full path", { status: 404 });
    const path = url.slice(`${BASE}/infotravel/api/v1`.length);
    if (path === "/authenticate" && method === "POST") {
      if (opts.failLogin || (init?.body && JSON.parse(String(init.body)).password !== PASSWORD)) return json({ code: 400, status: "Bad Request", message: "Requisition must be revised! Usuário/senha inválidos!", exceptionCode: "1" }, 400);
      logins++;
      return json({ accessToken: `tok-${logins}`, type: "Bearer", expire_seconds: 86400 });
    }
    if (opts.expireFirstToken && auth === "Bearer tok-1") return json({ code: 401, message: "Token tok-1 not found or expired" }, 401);
    if (path === "/booking/98765") return json(BOOKING);
    if (path === "/booking/11111") return new Response(null, { status: 204 });
    return json({ code: 400, message: "Requisition must be revised! Invalid booking ID" }, 400);
  });
  return { fn, calls, logins: () => logins };
}

afterEach(() => {
  vi.unstubAllGlobals();
  _resetInfotravelTokens();
});

describe("conector Infotravel (respostas simuladas)", () => {
  it("faz login com username/password/client/agency e reaproveita o token", async () => {
    const f = fakeInfotravel();
    vi.stubGlobal("fetch", f.fn);
    await infotravelConnector.testCredentials(CRED);
    expect(f.calls[0]).toMatchObject({ method: "POST", url: `${BASE}/infotravel/api/v1/authenticate`, body: { username: "agencia.api", password: PASSWORD, client: "ORT", agency: "321" } });
    await infotravelConnector.searchByLocator(CRED, "98765");
    await infotravelConnector.searchByLocator(CRED, "98765");
    expect(f.logins()).toBe(1); // token de 24 h guardado: não reautentica a cada chamada
    expect(f.calls.filter((c) => c.url.endsWith("/booking/98765")).every((c) => c.auth === "Bearer tok-1")).toBe(true);
  });

  it("token guardado não serve para quem tem o mesmo usuário com outra senha (isolamento entre agências)", async () => {
    const f = fakeInfotravel();
    vi.stubGlobal("fetch", f.fn);
    await infotravelConnector.searchByLocator(CRED, "98765"); // agência A: token em cache
    const intruder = { ...CRED, secrets: { password: "senha-errada" } };
    await expect(infotravelConnector.searchByLocator(intruder, "98765")).rejects.toThrow("recusou o login");
    expect(f.calls.filter((c) => c.url.endsWith("/booking/98765"))).toHaveLength(1);
  });

  it("login recusado vira mensagem clara (sem o prefixo fixo da API)", async () => {
    vi.stubGlobal("fetch", fakeInfotravel({ failLogin: true }).fn);
    await expect(infotravelConnector.testCredentials(CRED)).rejects.toThrow("O Infotravel recusou o login: Usuário/senha inválidos!");
  });

  it("token vencido (401): faz login de novo e repete uma vez", async () => {
    const f = fakeInfotravel({ expireFirstToken: true });
    vi.stubGlobal("fetch", f.fn);
    const r = await infotravelConnector.searchByLocator(CRED, "98765");
    expect(r).toHaveLength(1);
    expect(f.logins()).toBe(2);
  });

  it("busca pelo número da reserva; reserva inexistente (204) = lista vazia; localizador alfanumérico e data são recusados", async () => {
    vi.stubGlobal("fetch", fakeInfotravel().fn);
    const [s] = await infotravelConnector.searchByLocator(CRED, "98765");
    expect(s).toMatchObject({ externalId: "98765", status: "CONFIRMADA", holderName: "Carla Reserva", date: "2026-11-20", travelDate: "2027-01-10", totalCents: 520000 });
    expect(await infotravelConnector.searchByLocator(CRED, "11111")).toEqual([]);
    await expect(infotravelConnector.searchByLocator(CRED, "ABC123")).rejects.toThrow("número da reserva");
    await expect(infotravelConnector.searchByDate(CRED, { from: "2026-11-01", to: "2026-11-30" })).rejects.toThrow("Backoffice");
  });

  it("recusa endereço sem https e credencial incompleta", async () => {
    await expect(infotravelConnector.testCredentials({ ...CRED, config: { ...CRED.config, baseUrl: "http://x.com" } })).rejects.toThrow("https");
    await expect(infotravelConnector.testCredentials({ ...CRED, secrets: {} })).rejects.toThrow("Preencha");
  });

  it("mapeia a reserva: produtos ativos, valores por FareType, passageiros sem repetição e avisos", () => {
    const b = mapInfotravelBooking(BOOKING);
    expect(b).toMatchObject({ externalId: "98765", status: "CONFIRMADA", saleDate: "2026-11-20", currency: "BRL", voucherUrl: "https://voucher.exemplo/98765" });
    expect(b.holder).toMatchObject({ name: "Carla Reserva", email: "carla@exemplo.com" });
    expect(b.products).toHaveLength(2);
    expect(b.products[0]).toMatchObject({ type: "HOTEL", description: "Hotel Mar Azul", startDate: "2027-01-10", endDate: "2027-01-17", locator: "HTL55", priceCents: 300000, taxesCents: 20000, commissionCents: 30000 });
    expect(b.products[1]).toMatchObject({ type: "AEREO", description: "CWB → SSA / SSA → CWB", priceCents: 220000, netCents: 200000, commissionCents: null });
    expect(b.passengers.map((p) => p.name)).toEqual(["Carla Reserva", "Pedro Reserva"]);
    expect(b.passengers[0]).toMatchObject({ document: "39053344705", birthDate: "1985-02-03" });
    expect(b.warnings.join(" ")).toContain("Passeio de barco");
  });

  it("pacote com valor único vira um produto Pacote; status desconhecido não derruba", () => {
    const b = mapInfotravelBooking({ booking: { id: 5, status: "SOMETHING_NEW", bookingPackages: [{ package: { name: "Maceió 7 noites", start: "2026-09-21", end: "2026-09-28" }, amount: 4000, bookingHotels: [{ names: [{ name: "Ana Pacote" }] }] }] } });
    expect(b.status).toBe("DESCONHECIDO");
    expect(b.products).toEqual([expect.objectContaining({ type: "PACOTE", description: "Maceió 7 noites", priceCents: 400000, startDate: "2026-09-21", endDate: "2026-09-28" })]);
    expect(b.passengers.map((p) => p.name)).toEqual(["Ana Pacote"]);
    expect(b.warnings.join(" ")).toContain("SOMETHING_NEW");
  });

  it("lê valor como número, texto decimal ou objeto", () => {
    expect(readAmount(12.5)).toEqual({ cents: 1250, currency: null });
    expect(readAmount("99.90")).toEqual({ cents: 9990, currency: null });
    expect(readAmount({ total: 10, currency: "USD" })).toEqual({ cents: 1000, currency: "USD" });
    expect(readAmount({ foo: 1 })).toBeNull();
  });
});

describe("conectores aguardando o fornecedor (stubs)", () => {
  it("Wooba, Genius e Azul Viagens não chamam nada e explicam o que falta", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const k of [woobaConnector, geniusConnector, azulViagensConnector]) {
      expect(k.ready).toBe(false);
      await expect(k.testCredentials(CRED)).rejects.toThrow("conector é ativado assim que");
      await expect(k.fetchBooking(CRED, "1")).rejects.toThrow();
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("catálogo: Azul busca só por data; FRT Consolidadora sugere a URL da FRT", () => {
    expect(searchModesOf("AZUL_VIAGENS", "AZUL_VIAGENS")).toEqual(["DATE"]);
    expect(OPERATORS.FRT_CONSOLIDADORA.defaults?.baseUrl).toBe("https://frtconsolidadora.tur.br/");
    expect(OPERATORS.FRT_OPERADORA.locatorLabel).toContain("orçamento");
  });
});

describe("mapeamento reserva → venda", () => {
  const b = mapInfotravelBooking(BOOKING);
  it("custo = líquido da operadora ou valor − comissão; fornecedor = operadora vinculada; sem pagamentos", () => {
    const { prefill, warnings } = bookingToSale(b, { operatorLabel: "Orinter", connectorLabel: "Infotravel", supplierId: "sup1", today: "2026-12-03" });
    expect(prefill.items).toEqual([
      expect.objectContaining({ productType: "HOTEL", supplierId: "sup1", commercialModel: "INTERMEDIACAO", priceCents: 300000, costCents: 270000, locator: "HTL55" }),
      expect.objectContaining({ productType: "AEREO", supplierId: "sup1", priceCents: 220000, costCents: 200000, locator: "XYZ123" }),
    ]);
    expect(prefill).toMatchObject({ saleDate: "2026-11-20", tripStart: "2027-01-10", tripEnd: "2027-01-17", passengerCount: 2, locator: "98765", destination: "Hotel Mar Azul" });
    expect(prefill.passengers[0]).toMatchObject({ name: "Carla Reserva", document: "39053344705" });
    expect(prefill.notes).toContain("Importada de Orinter (Infotravel) · reserva 98765");
    expect(warnings.join(" ")).toContain("Pagamentos do cliente não vêm");
  });

  it("avisa custo ausente, moeda estrangeira e operadora sem fornecedor vinculado", () => {
    const usd = { ...b, currency: "USD", products: [{ ...b.products[0], netCents: null, commissionCents: null }] };
    const { prefill, warnings } = bookingToSale(usd, { operatorLabel: "BWT", connectorLabel: "Infotravel", supplierId: null, today: "2026-12-03" });
    expect(prefill.items[0].costCents).toBe(0);
    const all = warnings.join(" ");
    expect(all).toContain("custo (valor líquido)");
    expect(all).toContain("USD");
    expect(all).toContain("não está vinculada a um fornecedor");
  });

  it("data da venda no futuro vira hoje", () => {
    const { prefill } = bookingToSale({ ...b, saleDate: "2030-01-01" }, { operatorLabel: "x", connectorLabel: "y", supplierId: null, today: "2026-12-03" });
    expect(prefill.saleDate).toBe("2026-12-03");
  });
});

describe("conector Monde (atalho)", () => {
  beforeAll(() => {
    process.env.MONDE_SPACING_MS = "0";
  });
  afterAll(() => {
    delete process.env.MONDE_SPACING_MS;
  });
  it("busca pelo número da venda e pela data com os filtros da API v3", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        urls.push(url);
        if (url.includes("/sales?")) return json({ data: [{ id: "v9", sale_number: 77, sale_date: "2026-11-10", status: "closed", totals: { final_amount: 1500 }, payer: { id: "p1" } }], pagination: { has_next_page: false, next_cursor: null } });
        if (url.endsWith("/people/p1")) return json({ id: "p1", name: "Cliente Monde", cpf_cnpj: "39053344705" });
        return json({ errors: ["?"] }, 404);
      }),
    );
    const c = { config: {}, secrets: { token: "tok-monde-1234567890abc" } };
    const [r] = await mondeConnector.searchByLocator(c, "77");
    expect(r).toMatchObject({ externalId: "v9", locator: "Venda nº 77", holderName: "Cliente Monde", totalCents: 150000, status: "CONFIRMADA" });
    expect(urls[0]).toContain("/sales?size=20&number=77&status=opened,closed,canceled");
    await mondeConnector.searchByDate(c, { from: "2026-11-01", to: "2026-11-30" });
    expect(urls.some((u) => u.includes("date_field=sale_date&date_from=2026-11-01&date_to=2026-11-30"))).toBe(true);
    await expect(mondeConnector.searchByLocator(c, "ABC")).rejects.toThrow("número da venda");
    await expect(mondeConnector.searchByDate(c, { from: "2026-01-01", to: "2026-12-31" })).rejects.toThrow("31 dias");
  });
});

describe("serviço: credenciais, conferência, deduplicação e isolamento", () => {
  let A: Awaited<ReturnType<typeof makeCompany>>;
  let B: Awaited<ReturnType<typeof makeCompany>>;
  beforeAll(async () => {
    A = await makeCompany("Agência Operadoras A");
    B = await makeCompany("Agência Operadoras B");
  });

  it("só o administrador configura; a senha fica criptografada e nunca volta para a tela nem para a auditoria", async () => {
    const input = { operatorKey: "ORINTER", connector: "INFOTRAVEL", config: CRED.config, secrets: CRED.secrets, createSupplier: true };
    await expect(saveOperatorConnection(A.seller, input)).rejects.toThrow("permissão");
    await saveOperatorConnection(A.admin, input);
    const row = await prisma.operatorConnection.findFirstOrThrow({ where: { companyId: A.company.id, operatorKey: "ORINTER" } });
    expect(row.secretsEnc).toBeTruthy();
    expect(row.secretsEnc).not.toContain(PASSWORD);
    expect(row.configJson).not.toContain(PASSWORD);
    const list = await listOperatorConnections(A.admin);
    const orinter = list.find((o) => o.key === "ORINTER")!;
    expect(JSON.stringify(list)).not.toContain(PASSWORD);
    expect(JSON.stringify(list)).not.toContain(row.secretsEnc!);
    expect(orinter.connection).toMatchObject({ connector: "INFOTRAVEL", hasSecrets: true, supplierName: "Orinter", status: "NAO_TESTADA" });
    expect(orinter.connection!.secretHint).not.toContain(PASSWORD.slice(-2));
    const logs = await prisma.auditLog.findMany({ where: { companyId: A.company.id, action: "operadora.configurada" } });
    expect(logs.length).toBe(1);
    expect(logs[0].dataJson).not.toContain(PASSWORD);
    // salvar de novo sem senha mantém a senha
    await saveOperatorConnection(A.admin, { ...input, secrets: {} });
    vi.stubGlobal("fetch", fakeInfotravel().fn);
    await testOperatorConnection(A.admin, "ORINTER");
    expect((await prisma.operatorConnection.findFirstOrThrow({ where: { companyId: A.company.id, operatorKey: "ORINTER" } })).status).toBe("OK");
  });

  it("valida o formato: agência é número e o conector precisa ser um dos permitidos", async () => {
    await expect(saveOperatorConnection(A.admin, { operatorKey: "ORINTER", connector: "INFOTRAVEL", config: { ...CRED.config, agency: "ORT" }, secrets: CRED.secrets })).rejects.toThrow("número");
    await expect(saveOperatorConnection(A.admin, { operatorKey: "ORINTER", connector: "WOOBA", config: {}, secrets: {} })).rejects.toThrow("Escolha como");
  });

  it("teste com falha fica registrado como erro", async () => {
    vi.stubGlobal("fetch", fakeInfotravel({ failLogin: true }).fn);
    await expect(testOperatorConnection(A.admin, "ORINTER")).rejects.toThrow("recusou o login");
    const row = await prisma.operatorConnection.findFirstOrThrow({ where: { companyId: A.company.id, operatorKey: "ORINTER" } });
    expect(row).toMatchObject({ status: "ERRO" });
    expect(row.lastError).toContain("Usuário/senha inválidos");
  });

  it("operadora sem credencial aparece como não configurada, com o e-mail para pedir", async () => {
    const s = await importSources(A.seller);
    const azul = s.operators.find((o) => o.key === "AZUL_VIAGENS")!;
    expect(azul).toMatchObject({ configured: false, ready: false });
    expect(azul.request.to).toContain("elaine.souza@voeazul.com.br");
    expect(s.operators.find((o) => o.key === "ORINTER")).toMatchObject({ configured: true, ready: true });
    expect(s.monde).toMatchObject({ configured: false, allowed: false });
  });

  it("conferência: venda pré-preenchida com o fornecedor da operadora e o cliente encontrado pelo CPF", async () => {
    vi.stubGlobal("fetch", fakeInfotravel().fn);
    await prisma.client.create({ data: { companyId: A.company.id, name: "Carla Reserva", document: "39053344705", email: "carla@exemplo.com" } });
    const prep = await prepareOperatorImport(A.seller, "ORINTER", "98765");
    const supplier = await prisma.supplier.findFirstOrThrow({ where: { companyId: A.company.id, name: "Orinter" } });
    expect(prep.importRef).toBe("op:ORINTER:98765");
    expect(prep.existing).toBeNull();
    expect(prep.client?.name).toBe("Carla Reserva");
    expect(prep.prefill.items.every((i) => i.supplierId === supplier.id)).toBe(true);
    expect(prep.warnings.join(" ")).toContain("Trem e serviços cancelados não vêm");
  });

  it("salva pelo mesmo createSale (parcelas e contas a pagar à operadora) e não importa duas vezes", async () => {
    vi.stubGlobal("fetch", fakeInfotravel().fn);
    const prep = await prepareOperatorImport(A.seller, "ORINTER", "98765");
    const input = {
      ...prep.prefill,
      clientId: prep.client!.id,
      feesCents: 0,
      discountCents: 0,
      commission: { mode: "VALOR", amountCents: 0 },
      // como o formulário envia: campos vazios viram null
      items: prep.prefill.items.map((i) => ({ ...i, operatorId: null, supplierDueDate: null })),
      payments: [{ key: "p1", dueDate: "2026-12-10", amountCents: 520000, method: "PIX" }],
      confirm: true,
    };
    const sale = await createSaleFromImport(A.seller, input, prep.importRef);
    const saved = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: { receivables: true, payables: true, passengers: true } });
    expect(saved).toMatchObject({ origin: "OPERADORA", externalRef: "op:ORINTER:98765", status: "CONFIRMADA", grossCents: 520000 });
    expect(saved.receivables.filter((r) => r.origin === "VENDA").map((r) => r.amountCents)).toEqual([520000]);
    const supplier = await prisma.supplier.findFirstOrThrow({ where: { companyId: A.company.id, name: "Orinter" } });
    const costs = saved.payables.filter((p) => p.origin === "CUSTO_VENDA");
    expect(costs.reduce((a, p) => a + p.amountCents, 0)).toBe(470000);
    expect(costs.every((p) => p.supplierId === supplier.id)).toBe(true);
    expect(saved.passengers).toHaveLength(2);

    await expect(createSaleFromImport(A.seller, input, prep.importRef)).rejects.toThrow(`já foi importada na venda ${sale.code}`);
    const again = await prepareOperatorImport(A.seller, "ORINTER", "98765");
    expect(again.existing).toEqual({ id: sale.id, code: sale.code });
    const found = await searchOperator(A.seller, { source: "ORINTER", mode: "LOCATOR", value: "98765" });
    expect(found[0].existing?.code).toBe(sale.code);

    const logs = await prisma.operatorImport.findMany({ where: { companyId: A.company.id }, orderBy: { createdAt: "asc" } });
    expect(logs.map((l) => l.status)).toEqual(["IMPORTADA", "DUPLICADA"]);
    expect(await prisma.auditLog.count({ where: { companyId: A.company.id, action: "venda.importada_operadora", entityId: sale.id } })).toBe(1);
    expect((await recentImports(A.admin)).length).toBe(2);
  });

  it("referência de importação forjada ou de operadora não configurada é recusada", async () => {
    expect(parseImportRef("op:ORINTER:98765")).toEqual({ source: "ORINTER", externalId: "98765" });
    expect(parseImportRef("op:QUALQUER:1")).toBeNull();
    expect(parseImportRef("monde:1")).toBeNull();
    await expect(createSaleFromImport(A.seller, {}, "op:ORINTER:../x")).rejects.toThrow("Importação inválida");
    await expect(createSaleFromImport(A.seller, {}, "op:BWT:1")).rejects.toThrow("não está configurada");
  });

  it("isolamento: outra agência não vê a conexão nem a venda importada, e importa a mesma reserva na própria conta", async () => {
    expect((await listOperatorConnections(B.admin)).every((o) => o.connection === null)).toBe(true);
    await expect(searchOperator(B.seller, { source: "ORINTER", mode: "LOCATOR", value: "98765" })).rejects.toThrow("não está configurada");
    await expect(prepareOperatorImport(B.seller, "ORINTER", "98765")).rejects.toThrow("não está configurada");
    expect(await recentImports(B.admin)).toEqual([]);

    await saveOperatorConnection(B.admin, { operatorKey: "ORINTER", connector: "INFOTRAVEL", config: CRED.config, secrets: CRED.secrets, createSupplier: true });
    vi.stubGlobal("fetch", fakeInfotravel().fn);
    const prep = await prepareOperatorImport(B.seller, "ORINTER", "98765");
    expect(prep.existing).toBeNull(); // a venda da agência A não conta para a B
    expect(prep.client).toBeNull(); // nem o cliente da agência A
    const c = await createClientFromBooking(B.seller, "ORINTER", "98765");
    expect(c.outcome).toBe("criado");
    const client = await prisma.client.findUniqueOrThrow({ where: { id: c.id } });
    expect(client).toMatchObject({ companyId: B.company.id, name: "Carla Reserva", email: "carla@exemplo.com" });
    // fornecedor de B é outro cadastro
    const supA = await prisma.supplier.findFirstOrThrow({ where: { companyId: A.company.id, name: "Orinter" } });
    expect(prep.prefill.items[0].supplierId).not.toBe(supA.id);
  });

  it("Monde: sem conexão a busca avisa; vendedor sem financeiro não usa o atalho", async () => {
    await expect(searchOperator(A.admin, { source: "MONDE", mode: "LOCATOR", value: "1" })).rejects.toThrow("Conecte o Monde");
    await expect(searchOperator(A.seller, { source: "MONDE", mode: "LOCATOR", value: "1" })).rejects.toThrow("financeiro");
  });
});
