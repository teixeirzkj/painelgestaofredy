import { NextResponse } from "next/server";
import { getContext } from "@/server/auth";
import { can } from "@/server/context";
import { AppError } from "@/server/errors";
import { listSales } from "@/server/services/sales";
import { formatDate } from "@/lib/dates";
import { FINANCIAL_STATUS, SALE_STATUS } from "@/lib/constants";
import { toCSV } from "@/lib/utils";

/**
 * Relatório de vendas com os mesmos filtros da tela Vendas (planilha CSV para Excel pt-BR).
 * Sem status escolhido, exporta só as vendas confirmadas e concluídas (sem rascunhos e canceladas).
 * Vendedor sem "ver todas" só exporta as próprias vendas (mesmo escopo da tela).
 */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const g = (k: string) => sp.get(k) || undefined;
  try {
    const status = g("status");
    const data = await listSales(ctx, {
      q: g("q"),
      status,
      statusIn: status ? undefined : ["CONFIRMADA", "CONCLUIDA"],
      sellerId: g("vendedor"),
      productType: g("categoria"),
      from: g("de"),
      to: g("ate"),
      financial: g("financeiro"),
      sort: g("ordem") ?? "antigas",
      page: 1,
      pageSize: 10000,
    });
    const margin = can(ctx, "sales.view_margin");
    const money = (c: number | null) => (c === null || c === undefined ? "" : (c / 100).toFixed(2).replace(".", ","));
    const headers = ["Venda", "Data da venda", "Status", "Cliente", "Vendedor", "Destino", "Embarque", "Valor total (R$)", ...(margin ? ["Lucro (R$)", "Margem (%)"] : []), "Situação financeira"];
    const rows = data.items.map((s) => [
      s.code,
      formatDate(s.saleDate),
      SALE_STATUS.label(s.status),
      s.client?.name ?? "",
      s.seller?.name ?? "",
      s.destination ?? "",
      s.tripStart ? formatDate(s.tripStart) : "",
      money(s.grossCents),
      ...(margin ? [money(s.grossProfitCents), s.marginBps === null ? "" : (s.marginBps / 100).toFixed(2).replace(".", ",")] : []),
      FINANCIAL_STATUS.label(s.financialStatus),
    ]);
    const total = data.items.reduce((a, s) => a + s.grossCents, 0);
    const totalProfit = data.items.reduce((a, s) => a + (s.grossProfitCents ?? 0), 0);
    rows.push(["TOTAL", `${data.items.length} vendas`, "", "", "", "", "", money(total), ...(margin ? [money(totalProfit), ""] : []), ""]);
    const seller = data.items[0]?.seller?.name && g("vendedor") ? `_${data.items[0].seller.name.split(" ")[0].normalize("NFD").replace(/[^A-Za-z0-9]/g, "")}` : "";
    const period = g("de") || g("ate") ? `_${g("de") ?? "inicio"}_a_${g("ate") ?? "hoje"}` : "";
    return new NextResponse(toCSV(headers, rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="vendas${seller}${period}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.message }, { status: e.code === "FORBIDDEN" ? 403 : 400 });
    throw e;
  }
}
