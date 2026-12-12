import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { cancelSale, createSale, getSale, listSales, updateSale } from "@/server/services/sales";
import { settleEntry } from "@/server/services/finance";
import { salesReport, salesReportCsv, salesReportFileName, salesReportFiltersFromParams } from "@/server/services/sales-report";
import { toResult } from "@/server/errors";
import { SALE_ITEM_DESCRIPTION_MAX } from "@/lib/constants";
import { makeCompany, exampleSale } from "./helpers";

type Co = Awaited<ReturnType<typeof makeCompany>>;

/** Mesmo item do cenário padrão, com outra descrição. */
const withDescription = (c: Co, description: string, overrides: Record<string, unknown> = {}) => {
  const base = exampleSale(c.client.id, c.supplier.id, overrides);
  return { ...base, items: [{ ...base.items[0], description }] };
};

describe("descrição do produto da venda: limite de 5.000 caracteres", () => {
  let c: Co;
  // texto de pacote completo, com quebras de linha, repetido até o limite
  const pacote = "PASSAGEM AÉREA COM DIREITO A UMA BAGAGEM DESPACHADA POR PESSOA, HOSPEDAGEM COM CAFÉ DA MANHÃ,\nSEGURO VIAGEM E ALUGUEL DE CARRO (CAUÇÃO DE EM MÉDIA 500 DÓLARES). ";
  const long = pacote.repeat(Math.ceil(SALE_ITEM_DESCRIPTION_MAX / pacote.length)).slice(0, SALE_ITEM_DESCRIPTION_MAX).trimEnd();

  beforeAll(async () => {
    c = await makeCompany("Agência Limite");
  });

  it("o limite é folgado (5.000) e o texto do teste passa do limite antigo de 300", () => {
    expect(SALE_ITEM_DESCRIPTION_MAX).toBe(5000);
    expect(long.length).toBeGreaterThan(4900);
  });

  it("venda nova aceita a descrição do pacote inteiro e grava o texto completo", async () => {
    const { id } = await createSale(c.seller, withDescription(c, long));
    const sale = await getSale(c.admin, id);
    expect(sale.items[0].description).toBe(long);
    // a conta a pagar do fornecedor leva só o começo (cabe nas listas e na edição do financeiro)
    const payable = await prisma.payable.findFirstOrThrow({ where: { saleId: id, origin: "CUSTO_VENDA" } });
    expect(payable.description.length).toBeLessThanOrEqual(200);
    expect(payable.description).toContain("PASSAGEM AÉREA");
    expect(payable.description).not.toContain("\n");
  });

  it("edição da venda também aceita o texto longo", async () => {
    const { id } = await createSale(c.seller, withDescription(c, "Pacote 7 noites"));
    await updateSale(c.seller, id, withDescription(c, long));
    expect((await getSale(c.admin, id)).items[0].description).toBe(long);
  });

  it("acima do limite, o erro diz qual campo estourou e aponta o produto", async () => {
    const r = await toResult(() => createSale(c.seller, withDescription(c, "x".repeat(SALE_ITEM_DESCRIPTION_MAX + 1))));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toBe("Descrição do produto: máximo de 5.000 caracteres (o texto tem 5.001).");
    expect(r.issues?.[0].field).toBe("items.0.description");
  });

  it("os outros campos de texto da venda também dizem o nome do campo", async () => {
    const r = await toResult(() => createSale(c.seller, exampleSale(c.client.id, c.supplier.id, { destination: "d".repeat(121) })));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/^Destino: máximo de 120 caracteres/);
  });
});

describe("relatório da lista de vendas (Exportar)", () => {
  let a: Co;
  let b: Co;
  let confirmed: string;
  let draft: string;
  let cancelled: string;
  let otherSeller: string;

  beforeAll(async () => {
    a = await makeCompany("Agência A Relatório");
    b = await makeCompany("Agência B Relatório");
    confirmed = (await createSale(a.seller, exampleSale(a.client.id, a.supplier.id))).id;
    draft = (await createSale(a.seller, exampleSale(a.client.id, a.supplier.id, { confirm: false, saleDate: "2026-11-05" }))).id;
    cancelled = (await createSale(a.seller, exampleSale(a.client.id, a.supplier.id, { saleDate: "2026-11-06" }))).id;
    await cancelSale(a.admin, cancelled, "cliente desistiu");
    otherSeller = (await createSale(a.seller2, exampleSale(a.client.id, a.supplier.id, { saleDate: "2026-12-01", destination: "Maceió - AL" }))).id;
    await createSale(b.seller, exampleSale(b.client.id, b.supplier.id));
    // 1ª parcela (R$ 2.000) recebida na venda confirmada
    const rec = await prisma.receivable.findFirstOrThrow({ where: { saleId: confirmed, origin: "VENDA" }, orderBy: { dueDate: "asc" } });
    await settleEntry(a.fin, "receivable", rec.id, { date: "2026-11-15", amountCents: 200000, accountId: a.account.id });
  });

  it("isolamento por agência: a agência B nunca recebe vendas da agência A", async () => {
    const rb = await salesReport(b.admin, { includeAll: true });
    const idsA = new Set((await prisma.sale.findMany({ where: { companyId: a.company.id }, select: { id: true } })).map((s) => s.id));
    expect(rb.rows.length).toBe(1);
    expect(rb.rows.some((r) => idsA.has(r.id))).toBe(false);
    expect(rb.company).toBe("Agência B Relatório");
    // nem pedindo o vendedor da outra agência no filtro
    const forced = await salesReport(b.admin, { includeAll: true, sellerId: a.seller.userId });
    expect(forced.rows.length).toBe(0);
    expect(forced.filters.find((f) => f.label === "Vendedor")?.value).toBe("não encontrado");
    expect(salesReportCsv(rb, "01/01/2027 10:00")).not.toContain("Agência A Relatório");
  });

  it("vendedor só leva as próprias vendas, mesmo pedindo outro vendedor", async () => {
    const mine = await salesReport(a.seller2, { includeAll: true });
    expect(mine.rows.map((r) => r.id)).toEqual([otherSeller]);
    const forced = await salesReport(a.seller2, { includeAll: true, sellerId: a.seller.userId });
    expect(forced.rows.map((r) => r.id)).toEqual([otherSeller]);
    expect(forced.filters.find((f) => f.label === "Vendedor")?.value).toContain("somente as próprias");
  });

  it("custo e lucro só saem para quem pode ver margem", async () => {
    const seller = await salesReport(a.seller, {});
    expect(seller.showMargin).toBe(false);
    expect(seller.rows.every((r) => r.costCents === null && r.profitCents === null)).toBe(true);
    expect(seller.totals.costCents).toBeNull();
    expect(seller.totals.profitCents).toBeNull();
    const csvSeller = salesReportCsv(seller, "01/01/2027 10:00");
    expect(csvSeller).not.toContain("Custo (R$)");
    expect(csvSeller).not.toContain("Lucro (R$)");
    expect(csvSeller).not.toContain("6500,00"); // custo do pacote
    // pedir a ordem por lucro não muda nada para quem não vê lucro (não vira um jeito de descobrir)
    expect((await salesReport(a.seller, { sort: "maior_lucro" })).rows.map((r) => r.id)).toEqual(seller.rows.map((r) => r.id));

    const admin = await salesReport(a.admin, {});
    expect(admin.showMargin).toBe(true);
    const row = admin.rows.find((r) => r.id === confirmed)!;
    expect(row.costCents).toBe(650000);
    expect(row.profitCents).toBe((await getSale(a.admin, confirmed)).grossProfitCents);
    expect(salesReportCsv(admin, "01/01/2027 10:00")).toContain("Custo (R$);Lucro (R$)");
  });

  it("sem status escolhido saem só confirmadas e concluídas; com 'incluir todas' entram rascunhos e canceladas", async () => {
    const def = await salesReport(a.admin, {});
    expect(def.rows.map((r) => r.id).sort()).toEqual([confirmed, otherSeller].sort());
    expect(def.filters.find((f) => f.label === "Status")?.value).toBe("Confirmadas e concluídas");

    const all = await salesReport(a.admin, { includeAll: true });
    expect(all.rows.map((r) => r.id).sort()).toEqual([confirmed, draft, cancelled, otherSeller].sort());
    // os totais não somam a cancelada, como os indicadores da tela
    expect(all.totals.count).toBe(3);
    expect(all.totals.cancelled).toBe(1);
    expect(all.totals.grossCents).toBe(800000 * 3);
    const screen = await listSales(a.admin, {});
    expect(all.totals.count).toBe(screen.summary.count);
    expect(all.totals.grossCents).toBe(screen.summary.grossCents);
    expect(all.totals.openCents).toBe(screen.summary.openCents);

    const onlyDraft = await salesReport(a.admin, { status: "ORCAMENTO" });
    expect(onlyDraft.rows.map((r) => r.id)).toEqual([draft]);
  });

  it("respeita os filtros da tela: vendedor, produto, período e situação financeira", async () => {
    expect((await salesReport(a.admin, { sellerId: a.seller2.userId })).rows.map((r) => r.id)).toEqual([otherSeller]);
    expect((await salesReport(a.admin, { from: "2026-12-01", to: "2026-12-31" })).rows.map((r) => r.id)).toEqual([otherSeller]);
    expect((await salesReport(a.admin, { productType: "AEREO" })).rows.length).toBe(0);
    expect((await salesReport(a.admin, { productType: "PACOTE" })).rows.length).toBe(2);
    expect((await salesReport(a.admin, { q: "Maceió" })).rows.map((r) => r.id)).toEqual([otherSeller]);
    // a situação financeira é calculada na data de hoje: confere com a que a tela mostra para cada venda
    const screen = await listSales(a.admin, { pageSize: 100 });
    for (const status of ["PARCIAL", "ATRASADO", "PENDENTE", "QUITADO"]) {
      const expected = screen.items.filter((s) => ["CONFIRMADA", "CONCLUIDA"].includes(s.status) && s.financialStatus === status).map((s) => s.id);
      expect((await salesReport(a.admin, { financial: status })).rows.map((r) => r.id).sort()).toEqual(expected.sort());
    }
  });

  it("traz as colunas pedidas: fornecedor, produtos, comissão, recebido e a receber", async () => {
    const r = await salesReport(a.admin, { sort: "antigas" });
    const row = r.rows.find((x) => x.id === confirmed)!;
    expect(row).toMatchObject({
      client: "Maria Cliente",
      destination: "Porto Seguro - BA",
      tripStart: "2027-01-10",
      seller: "Vendedora",
      products: "Pacote turístico",
      suppliers: "Operadora X",
      grossCents: 800000,
      commissionCents: 20000,
      receivedCents: 200000,
      openCents: 600000,
    });
    expect(r.totals.receivedCents).toBe(200000);
    expect(r.totals.openCents).toBe(600000 + 800000);
    expect(r.totals.commissionCents).toBe(40000);
  });

  it("planilha no padrão do Excel pt-BR: BOM, ponto e vírgula, datas dd/mm/aaaa, vírgula decimal, cabeçalho e totais", async () => {
    const f = { sellerId: a.seller.userId, from: "2026-11-01", to: "2026-11-30", sort: "antigas" };
    const r = await salesReport(a.admin, f);
    const csv = salesReportCsv(r, "12/12/2026 09:30");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Relatório de vendas");
    expect(lines[1]).toBe("Agência;Agência A Relatório");
    expect(lines[2]).toBe("Gerado em;12/12/2026 09:30 por Admin");
    expect(lines).toContain("Filtro: Vendedor;Vendedora");
    expect(lines).toContain("Filtro: Vendidas;de 01/11/2026 até 30/11/2026");
    expect(lines).toContain("Filtro: Status;Confirmadas e concluídas");
    const header = lines.findIndex((l) => l.startsWith("Código;"));
    expect(lines[header]).toBe(
      "Código;Data da venda;Status;Cliente;Destino;Viagem;Embarque;Vendedor;Produto(s);Fornecedor / operadora;Valor total (R$);Custo (R$);Lucro (R$);Comissão do vendedor (R$);Situação financeira;Recebido (R$);A receber (R$)",
    );
    const cells = lines[header + 1].split(";");
    expect(cells[1]).toBe("04/11/2026");
    expect(cells[2]).toBe("Confirmada");
    expect(cells[6]).toBe("10/01/2027");
    expect(cells[10]).toBe("8000,00");
    expect(cells[11]).toBe("6500,00");
    expect(cells[15]).toBe("2000,00");
    expect(cells[16]).toBe("6000,00");
    const total = lines[lines.length - 1].split(";");
    expect(total[0]).toBe("TOTAL");
    expect(total[1]).toBe("1 venda");
    expect(total[10]).toBe("8000,00");
    expect(salesReportFileName(r, f)).toBe("vendas_Vendedora_2026-11-01_a_2026-11-30");
  });

  it("leva todas as vendas do filtro, não só a página visível da tela", async () => {
    const c = await makeCompany("Agência Muitas Vendas");
    for (let i = 0; i < 23; i++) await createSale(c.seller, exampleSale(c.client.id, c.supplier.id, { confirm: false, payments: [] }));
    const screen = await listSales(c.admin, {});
    expect(screen.items.length).toBe(20); // a tela pagina de 20 em 20
    const r = await salesReport(c.admin, { includeAll: true });
    expect(r.rows.length).toBe(23);
    expect(r.truncated).toBe(false);
  });

  it("lê os filtros dos mesmos parâmetros de URL da tela", async () => {
    const params: Record<string, string> = { vendedor: "u1", categoria: "PACOTE", de: "2026-05-01", ate: "2026-12-31", status: "CONFIRMADA", financeiro: "QUITADO", ordem: "antigas", incluir: "todas", pendencias: "1" };
    expect(await salesReportFiltersFromParams(a.admin, (k) => params[k])).toEqual({
      q: undefined,
      status: "CONFIRMADA",
      sellerId: "u1",
      productType: "PACOTE",
      from: "2026-05-01",
      to: "2026-12-31",
      financial: "QUITADO",
      sort: "antigas",
      pending: true,
      upcomingTripDays: undefined,
      includeAll: true,
    });
  });
});
