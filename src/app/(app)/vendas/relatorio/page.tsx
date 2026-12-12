import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePageContext } from "@/server/auth";
import { SALES_REPORT_LIMIT, salesReport, salesReportFiltersFromParams, salesReportTotalLabel } from "@/server/services/sales-report";
import { Notice } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/dates";
import { FINANCIAL_STATUS, SALE_STATUS } from "@/lib/constants";
import { str, withParams, type SearchParams } from "@/lib/params";
import { cn } from "@/lib/utils";
import { ReportActions } from "../export-menu";

export const metadata = { title: "Relatório de vendas" };

/**
 * Na impressão: folha deitada, sem o menu do painel (o recuo lateral dele some junto) e com o
 * cabeçalho da tabela repetido em cada página.
 */
const printCss = `
@media print {
  @page { size: A4 landscape; margin: 10mm; }
  .lg\\:pl-60, .lg\\:pl-\\[72px\\] { padding-left: 0 !important; transition: none !important; }
  main { max-width: none !important; padding: 0 !important; }
  .sales-report { font-size: 8px !important; }
  .sales-report table { font-size: 8px !important; }
  .sales-report thead { display: table-header-group; }
  .sales-report tr { break-inside: avoid; }
  .sales-report-scroll { overflow: visible !important; }
}`;

/** valores sem o "R$" repetido em cada linha (vai no título da coluna): sobra largura para cliente e destino */
const money = (cents: number | null) => ((cents ?? 0) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const th = "border-b border-slate-300 px-1.5 py-1.5 text-left align-bottom font-semibold text-slate-700";
const td = "border-b border-slate-200 px-1.5 py-1 align-top";
/** colunas de valor, código e datas ficam na largura do conteúdo: o espaço que sobra vai para os textos */
const fit = "w-[1%] whitespace-nowrap";
const num = `${fit} text-right tabular-nums`;

/** Versão para imprimir / salvar em PDF do relatório da tela Vendas (mesmos filtros, todas as vendas do filtro). */
export default async function SalesReportPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePageContext();
  const sp = await searchParams;
  const r = await salesReport(ctx, await salesReportFiltersFromParams(ctx, (k) => str(sp, k)));
  const m = r.showMargin;
  const query = withParams("", sp, { pagina: undefined });
  const t = r.totals;

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: printCss }} />
      <div className="no-print mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href={withParams("/vendas", sp, { pagina: undefined, incluir: undefined })} className="mb-2 inline-flex items-center gap-1 rounded-md text-xs font-medium text-muted transition-colors hover:text-brand-600">
            <ChevronLeft className="h-3.5 w-3.5" /> Voltar às vendas
          </Link>
          <h1 className="font-display text-[22px] font-bold leading-tight text-ink">Relatório de vendas</h1>
          <p className="mt-1 text-sm text-muted">Na janela de impressão, escolha “Salvar como PDF” e a folha deitada (paisagem).</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ReportActions query={query} disabled={r.rows.length === 0} />
        </div>
      </div>

      {r.truncated && (
        <Notice tone="amber" className="mb-4" title="Relatório incompleto">
          O filtro tem mais de {SALES_REPORT_LIMIT.toLocaleString("pt-BR")} vendas e só as primeiras entraram. Reduza o período para ver tudo.
        </Notice>
      )}

      <section className="sales-report print-area rounded-[14px] border border-line bg-white p-5 text-[11px] text-slate-800 shadow-[var(--shadow-card)]">
        <header className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-1 border-b border-slate-300 pb-3">
          <div>
            <p className="text-[15px] font-bold leading-tight text-ink">{r.company}</p>
            <p className="text-[13px] font-semibold text-slate-700">Relatório de vendas</p>
          </div>
          <p className="text-right text-slate-600">
            Gerado em {formatDateTime(r.generatedAt, r.timezone)}
            <br />
            por {r.generatedBy}
          </p>
          <p className="w-full leading-relaxed text-slate-700">
            <span className="font-semibold">Filtros: </span>
            {r.filters.map((f, i) => (
              <span key={f.label}>
                {i > 0 && " · "}
                {f.label}: <span className="font-medium text-ink">{f.value}</span>
              </span>
            ))}
          </p>
        </header>

        {r.rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">Nenhuma venda no filtro atual.</p>
        ) : (
          <div className="sales-report-scroll overflow-x-auto">
            <table className="w-full border-collapse text-[11px]">
              <thead>
                <tr>
                  <th className={th}>Código</th>
                  <th className={th}>Data da venda</th>
                  <th className={th}>Status</th>
                  <th className={th}>Cliente</th>
                  <th className={th}>Destino / viagem</th>
                  <th className={th}>Embarque</th>
                  <th className={th}>Vendedor</th>
                  <th className={th}>Produto(s)</th>
                  <th className={th}>Fornecedor / operadora</th>
                  <th className={cn(th, "w-[1%] text-right")}>Valor total (R$)</th>
                  {m && <th className={cn(th, "w-[1%] text-right")}>Custo (R$)</th>}
                  {m && <th className={cn(th, "w-[1%] text-right")}>Lucro (R$)</th>}
                  <th className={cn(th, "w-[1%] text-right")}>Comissão do vendedor (R$)</th>
                  <th className={th}>Situação financeira</th>
                  <th className={cn(th, "w-[1%] text-right")}>Recebido (R$)</th>
                  <th className={cn(th, "w-[1%] text-right")}>A receber (R$)</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((s) => (
                  <tr key={s.id} className={s.status === "CANCELADA" ? "text-slate-400" : undefined}>
                    <td className={cn(td, fit, "font-semibold")}>{s.code}</td>
                    <td className={cn(td, fit)}>{formatDate(s.saleDate)}</td>
                    <td className={td}>{SALE_STATUS.label(s.status)}</td>
                    <td className={cn(td, "break-words")}>{s.client}</td>
                    <td className={cn(td, "break-words")}>
                      {s.destination ?? "—"}
                      {s.trip && <span className="block text-slate-500">{s.trip}</span>}
                    </td>
                    <td className={cn(td, fit)}>{s.tripStart ? formatDate(s.tripStart) : "—"}</td>
                    <td className={td}>{s.seller}</td>
                    <td className={td}>{s.products || "—"}</td>
                    <td className={cn(td, "break-words")}>{s.suppliers || "—"}</td>
                    <td className={cn(td, num, "font-semibold")}>{money(s.grossCents)}</td>
                    {m && <td className={cn(td, num)}>{money(s.costCents)}</td>}
                    {m && <td className={cn(td, num)}>{money(s.profitCents)}</td>}
                    <td className={cn(td, num)}>{money(s.commissionCents)}</td>
                    <td className={td}>{FINANCIAL_STATUS.label(s.financialStatus)}</td>
                    <td className={cn(td, num)}>{money(s.receivedCents)}</td>
                    <td className={cn(td, num)}>{money(s.openCents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 font-bold text-ink">
                  <td className={cn(td, "border-t-2 border-t-slate-400")} colSpan={9}>
                    TOTAL · {salesReportTotalLabel(r)}
                  </td>
                  <td className={cn(td, num, "border-t-2 border-t-slate-400")}>{money(t.grossCents)}</td>
                  {m && <td className={cn(td, num, "border-t-2 border-t-slate-400")}>{money(t.costCents)}</td>}
                  {m && <td className={cn(td, num, "border-t-2 border-t-slate-400")}>{money(t.profitCents)}</td>}
                  <td className={cn(td, num, "border-t-2 border-t-slate-400")}>{money(t.commissionCents)}</td>
                  <td className={cn(td, "border-t-2 border-t-slate-400")} />
                  <td className={cn(td, num, "border-t-2 border-t-slate-400")}>{money(t.receivedCents)}</td>
                  <td className={cn(td, num, "border-t-2 border-t-slate-400")}>{money(t.openCents)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
