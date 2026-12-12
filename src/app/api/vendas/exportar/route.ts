import { NextResponse } from "next/server";
import { getContext } from "@/server/auth";
import { AppError } from "@/server/errors";
import { salesReport, salesReportCsv, salesReportFileName, salesReportFiltersFromParams } from "@/server/services/sales-report";
import { formatDateTime } from "@/lib/dates";

/**
 * Relatório de vendas com os mesmos filtros da tela Vendas, em planilha CSV para Excel pt-BR
 * (todas as vendas do filtro, não só a página visível).
 * Sem status escolhido, exporta só as vendas confirmadas e concluídas; com "incluir=todas" entram também
 * rascunhos e canceladas. Vendedor sem "ver todas" só exporta as próprias vendas, e custo e lucro só saem
 * para quem pode ver margem (mesmo escopo da tela). A versão para imprimir / PDF fica em /vendas/relatorio.
 */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const get = (k: string) => sp.get(k)?.trim().slice(0, 200) || undefined;
  try {
    const filters = await salesReportFiltersFromParams(ctx, get);
    const report = await salesReport(ctx, filters);
    return new NextResponse(salesReportCsv(report, formatDateTime(report.generatedAt, report.timezone)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${salesReportFileName(report, filters)}.csv"`,
        "Cache-Control": "no-store",
        // lidos pelo botão Exportar para avisar na tela (sem abrir o arquivo)
        "X-Report-Rows": String(report.rows.length),
        "X-Report-Truncated": report.truncated ? "1" : "0",
      },
    });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.message }, { status: e.code === "FORBIDDEN" ? 403 : 400 });
    throw e;
  }
}
