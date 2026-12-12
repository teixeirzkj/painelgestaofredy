/**
 * Relatório da lista de vendas: as vendas do filtro da tela Vendas, todas de uma vez (não só a página visível),
 * para baixar em planilha (Excel) ou imprimir / salvar em PDF.
 *
 * Regras:
 * - mesmo escopo da tela: só a agência do usuário, e o vendedor sem "ver todas" só leva as próprias vendas;
 * - custo e lucro só saem para quem tem "ver custo, lucro e margem";
 * - sem status escolhido saem só as confirmadas e concluídas; com `includeAll` entram também rascunhos e canceladas;
 * - os totais nunca somam vendas canceladas (como os indicadores da tela).
 */
import { prisma } from "../db";
import { can, today, type Ctx } from "../context";
import { saleFinancialStatus, saleListOrder, saleListWhere, type SaleFinancialStatus, type SaleListFilters } from "./sales";
import { FINANCIAL_STATUS, PRODUCT_TYPES, SALE_STATUS } from "@/lib/constants";
import { formatDate } from "@/lib/dates";
import { toCSV } from "@/lib/utils";

/** Teto de vendas por relatório (protege o servidor; acima disso o relatório avisa para reduzir o período). */
export const SALES_REPORT_LIMIT = 5000;

export type SalesReportFilters = Omit<SaleListFilters, "page" | "pageSize" | "statusIn" | "tripId" | "excursionId"> & {
  /** sem status escolhido: inclui também rascunhos e canceladas */
  includeAll?: boolean;
};

export type SalesReportRow = {
  id: string;
  code: string;
  saleDate: string;
  status: string;
  client: string;
  destination: string | null;
  /** viagem (agrupamento) a que a venda pertence */
  trip: string | null;
  tripStart: string | null;
  seller: string;
  products: string;
  suppliers: string;
  grossCents: number;
  /** null = usuário sem permissão de ver custo e lucro */
  costCents: number | null;
  profitCents: number | null;
  commissionCents: number;
  financialStatus: SaleFinancialStatus;
  receivedCents: number;
  openCents: number;
};

export type SalesReport = {
  company: string;
  generatedAt: Date;
  generatedBy: string;
  timezone: string;
  /** filtros aplicados, já em texto para o cabeçalho */
  filters: { label: string; value: string }[];
  showMargin: boolean;
  rows: SalesReportRow[];
  totals: { count: number; cancelled: number; grossCents: number; costCents: number | null; profitCents: number | null; commissionCents: number; receivedCents: number; openCents: number };
  /** havia mais vendas do que o teto: o relatório está incompleto */
  truncated: boolean;
};

const SORT_LABEL: Record<string, string> = {
  recentes: "Mais recentes",
  antigas: "Mais antigas",
  maior_valor: "Maior valor",
  menor_valor: "Menor valor",
  maior_lucro: "Maior lucro",
  codigo: "Código",
};

const uniq = (list: (string | null | undefined)[]) => [...new Set(list.filter(Boolean) as string[])];

/** Lê os filtros dos mesmos parâmetros de URL da tela Vendas. */
export async function salesReportFiltersFromParams(ctx: Ctx, get: (key: string) => string | undefined): Promise<SalesReportFilters> {
  let upcomingTripDays: number | undefined;
  if (get("viagem") === "proximas")
    upcomingTripDays = (await prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { upcomingTripDays: true } })).upcomingTripDays;
  return {
    q: get("q"),
    status: get("status"),
    sellerId: get("vendedor"),
    productType: get("categoria"),
    from: get("de"),
    to: get("ate"),
    financial: get("financeiro"),
    sort: get("ordem"),
    pending: get("pendencias") === "1",
    upcomingTripDays,
    includeAll: get("incluir") === "todas",
  };
}

async function describeFilters(ctx: Ctx, f: SalesReportFilters) {
  const out: { label: string; value: string }[] = [];
  if (!can(ctx, "sales.view_all")) out.push({ label: "Vendedor", value: `${ctx.userName} (somente as próprias vendas)` });
  else if (f.sellerId) {
    const seller = await prisma.user.findFirst({ where: { id: f.sellerId, companyId: ctx.companyId }, select: { name: true } });
    out.push({ label: "Vendedor", value: seller?.name ?? "não encontrado" });
  } else out.push({ label: "Vendedor", value: "Todos" });
  if (f.productType) out.push({ label: "Produto", value: PRODUCT_TYPES.label(f.productType) });
  out.push({
    label: "Vendidas",
    value: f.from && f.to ? `de ${formatDate(f.from)} até ${formatDate(f.to)}` : f.from ? `a partir de ${formatDate(f.from)}` : f.to ? `até ${formatDate(f.to)}` : "em qualquer data",
  });
  out.push({
    label: "Status",
    value: f.status ? SALE_STATUS.label(f.status) : f.includeAll ? "Todos (inclui rascunhos e canceladas)" : "Confirmadas e concluídas",
  });
  if (f.financial) out.push({ label: "Situação financeira", value: FINANCIAL_STATUS.label(f.financial) });
  if (f.q) out.push({ label: "Busca", value: f.q });
  if (f.pending) out.push({ label: "Pendências", value: "Vendas com informações obrigatórias pendentes" });
  if (f.upcomingTripDays) out.push({ label: "Viagem", value: `Embarque nos próximos ${f.upcomingTripDays} dias` });
  out.push({ label: "Ordem", value: SORT_LABEL[f.sort ?? "recentes"] ?? SORT_LABEL.recentes });
  return out;
}

export async function salesReport(ctx: Ctx, f: SalesReportFilters): Promise<SalesReport> {
  const showMargin = can(ctx, "sales.view_margin");
  const where = saleListWhere(ctx, { ...f, statusIn: f.status || f.includeAll ? undefined : ["CONFIRMADA", "CONCLUIDA"] });
  // ordenar por lucro revelaria o lucro a quem não pode ver
  const sort = f.sort === "maior_lucro" && !showMargin ? undefined : f.sort;
  const found = await prisma.sale.findMany({
    where,
    orderBy: saleListOrder(sort),
    take: SALES_REPORT_LIMIT + 1,
    select: {
      id: true,
      code: true,
      saleDate: true,
      status: true,
      destination: true,
      tripStart: true,
      grossCents: true,
      costCents: true,
      grossProfitCents: true,
      sellerCommissionCents: true,
      client: { select: { name: true } },
      seller: { select: { name: true } },
      trip: { select: { code: true, title: true } },
      items: { select: { productType: true, supplier: { select: { name: true } }, operator: { select: { name: true } } }, orderBy: { sortOrder: "asc" } },
      receivables: { where: { origin: "VENDA" }, select: { amountCents: true, settledCents: true, status: true, dueDate: true } },
    },
  });
  const truncated = found.length > SALES_REPORT_LIMIT;
  const t = today(ctx);
  let rows: SalesReportRow[] = found.slice(0, SALES_REPORT_LIMIT).map((s) => {
    const active = s.receivables.filter((r) => r.status !== "CANCELADO");
    return {
      id: s.id,
      code: s.code,
      saleDate: s.saleDate,
      status: s.status,
      client: s.client.name,
      destination: s.destination,
      trip: s.trip ? `${s.trip.code} · ${s.trip.title}` : null,
      tripStart: s.tripStart,
      seller: s.seller.name,
      products: uniq(s.items.map((i) => PRODUCT_TYPES.label(i.productType))).join(", "),
      suppliers: uniq(s.items.flatMap((i) => [i.supplier?.name, i.operator?.name])).join(", "),
      grossCents: s.grossCents,
      costCents: showMargin ? s.costCents : null,
      profitCents: showMargin ? s.grossProfitCents : null,
      commissionCents: s.sellerCommissionCents,
      financialStatus: saleFinancialStatus(s.status, s.receivables, t),
      receivedCents: active.reduce((a, r) => a + r.settledCents, 0),
      openCents: active.filter((r) => r.status !== "PAGO").reduce((a, r) => a + Math.max(0, r.amountCents - r.settledCents), 0),
    };
  });
  // situação financeira é calculada (não é coluna do banco): filtra depois de carregar, como a tela
  if (f.financial) rows = rows.filter((r) => r.financialStatus === f.financial);

  const counted = rows.filter((r) => r.status !== "CANCELADA");
  const total = (pick: (r: SalesReportRow) => number) => counted.reduce((a, r) => a + pick(r), 0);
  return {
    company: ctx.companyName,
    generatedAt: new Date(),
    generatedBy: ctx.userName,
    timezone: ctx.timezone,
    filters: await describeFilters(ctx, f),
    showMargin,
    rows,
    totals: {
      count: counted.length,
      cancelled: rows.length - counted.length,
      grossCents: total((r) => r.grossCents),
      costCents: showMargin ? total((r) => r.costCents ?? 0) : null,
      profitCents: showMargin ? total((r) => r.profitCents ?? 0) : null,
      commissionCents: total((r) => r.commissionCents),
      receivedCents: total((r) => r.receivedCents),
      openCents: total((r) => r.openCents),
    },
    truncated,
  };
}

/** "1 venda" / "12 vendas", avisando quando há canceladas listadas que não entram na soma. */
export function salesReportTotalLabel(r: SalesReport) {
  const n = `${r.totals.count} ${r.totals.count === 1 ? "venda" : "vendas"}`;
  return r.totals.cancelled ? `${n} (sem contar ${r.totals.cancelled} cancelada${r.totals.cancelled === 1 ? "" : "s"})` : n;
}

const brNumber = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2).replace(".", ","));

/** Planilha CSV para Excel pt-BR: separador ";", BOM UTF-8, datas dd/mm/aaaa e valores com vírgula. */
export function salesReportCsv(r: SalesReport, generatedAtText: string) {
  const m = r.showMargin;
  const headers = [
    "Código",
    "Data da venda",
    "Status",
    "Cliente",
    "Destino",
    "Viagem",
    "Embarque",
    "Vendedor",
    "Produto(s)",
    "Fornecedor / operadora",
    "Valor total (R$)",
    ...(m ? ["Custo (R$)", "Lucro (R$)"] : []),
    "Comissão do vendedor (R$)",
    "Situação financeira",
    "Recebido (R$)",
    "A receber (R$)",
  ];
  const lines: unknown[][] = [
    ["Agência", r.company],
    ["Gerado em", `${generatedAtText} por ${r.generatedBy}`],
    ...r.filters.map((f) => [`Filtro: ${f.label}`, f.value]),
    ...(r.truncated ? [["Atenção", `O relatório passou do limite de ${SALES_REPORT_LIMIT} vendas e está incompleto: reduza o período.`]] : []),
    [],
    headers,
    ...r.rows.map((s) => [
      s.code,
      formatDate(s.saleDate),
      SALE_STATUS.label(s.status),
      s.client,
      s.destination ?? "",
      s.trip ?? "",
      s.tripStart ? formatDate(s.tripStart) : "",
      s.seller,
      s.products,
      s.suppliers,
      brNumber(s.grossCents),
      ...(m ? [brNumber(s.costCents), brNumber(s.profitCents)] : []),
      brNumber(s.commissionCents),
      FINANCIAL_STATUS.label(s.financialStatus),
      brNumber(s.receivedCents),
      brNumber(s.openCents),
    ]),
    [
      "TOTAL",
      salesReportTotalLabel(r),
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      brNumber(r.totals.grossCents),
      ...(m ? [brNumber(r.totals.costCents), brNumber(r.totals.profitCents)] : []),
      brNumber(r.totals.commissionCents),
      "",
      brNumber(r.totals.receivedCents),
      brNumber(r.totals.openCents),
    ],
  ];
  return toCSV(["Relatório de vendas"], lines);
}

/** Nome do arquivo: vendas[_Vendedor][_de_a_ate]. Só letras, números, "-" e "_". */
export function salesReportFileName(r: SalesReport, f: SalesReportFilters) {
  const clean = (s: string) => s.normalize("NFD").replace(/[^A-Za-z0-9_-]/g, "");
  const sellerName = f.sellerId ? r.filters.find((x) => x.label === "Vendedor")?.value.split(" ")[0] : undefined;
  const seller = sellerName ? `_${clean(sellerName)}` : "";
  const period = f.from || f.to ? `_${clean(f.from ?? "inicio")}_a_${clean(f.to ?? "hoje")}` : "";
  return `vendas${seller}${period}`;
}
