"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, FileDown, FileSpreadsheet, Printer } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const btn =
  "inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-white px-3 text-sm font-medium shadow-sm transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-100 disabled:opacity-60";

/** Baixa a planilha do relatório e avisa o resultado na tela (sem sair da página). */
async function downloadCsv(url: string) {
  try {
    const res = await fetch(url, { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      return toast.error(res.status === 401 ? "Sua sessão expirou. Entre novamente para exportar." : (body?.error ?? "Não foi possível gerar o relatório. Tente novamente."));
    }
    if (!(res.headers.get("Content-Type") ?? "").includes("text/csv")) return toast.error("Não foi possível gerar o relatório. Atualize a página e tente novamente.");
    const rows = Number(res.headers.get("X-Report-Rows") ?? "0");
    if (!rows) return toast.info("Nenhuma venda no filtro atual para exportar.");
    const blob = await res.blob(); // blob (e não texto) para manter o BOM que o Excel usa para ler os acentos
    const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "vendas.csv";
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
    if (res.headers.get("X-Report-Truncated") === "1") toast.warning(`O relatório passou do limite e saiu só com as primeiras ${rows.toLocaleString("pt-BR")} vendas. Reduza o período para ver tudo.`);
    else toast.success(`Relatório baixado: ${rows.toLocaleString("pt-BR")} ${rows === 1 ? "venda" : "vendas"}.`);
  } catch {
    toast.error("Falha de comunicação. Verifique a conexão e tente novamente.");
  }
}

const withAll = (query: string, all: boolean) => (all ? `${query}${query ? "&" : "?"}incluir=todas` : query);

/**
 * Botão "Exportar" da tela Vendas: leva TODAS as vendas do filtro atual (não só a página visível) para
 * planilha (Excel) ou para a versão de impressão / PDF.
 * `query` são os filtros da tela ("?vendedor=...&de=..."), sem a página.
 */
export function ExportMenu({ query, statusChosen }: { query: string; statusChosen: boolean }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const q = withAll(query, all && !statusChosen);
  const item = "flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-slate-50 focus:outline-none focus-visible:bg-slate-50 disabled:opacity-60";
  return (
    <div ref={ref} className="relative">
      <button type="button" className={btn} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title="Baixa ou imprime todas as vendas do filtro atual">
        <FileDown className="h-4 w-4" /> Exportar <ChevronDown className={cn("h-3.5 w-3.5 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div role="menu" aria-label="Exportar vendas" className="absolute right-0 z-30 mt-1.5 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-white p-1.5 shadow-[var(--shadow-pop)]">
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-subtle">Todas as vendas do filtro atual</p>
          <button
            type="button"
            role="menuitem"
            className={item}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await downloadCsv(`/api/vendas/exportar${q}`);
              setBusy(false);
              setOpen(false);
            }}
          >
            <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              <span className="block text-sm font-medium text-ink">{busy ? "Gerando planilha…" : "Planilha para Excel"}</span>
              <span className="block text-xs text-muted">Arquivo .csv que abre direto no Excel, com totais.</span>
            </span>
          </button>
          <a role="menuitem" className={item} href={`/vendas/relatorio${q}`} target="_blank" rel="noopener" onClick={() => setOpen(false)}>
            <Printer className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            <span>
              <span className="block text-sm font-medium text-ink">Imprimir ou salvar em PDF</span>
              <span className="block text-xs text-muted">Abre o relatório em outra aba, pronto para imprimir.</span>
            </span>
          </a>
          {!statusChosen && (
            <label className="mt-1 flex cursor-pointer items-start gap-2.5 border-t border-line px-3 pb-2 pt-2.5 text-[13px] text-slate-700">
              <input type="checkbox" className="mt-0.5" checked={all} onChange={(e) => setAll(e.target.checked)} />
              <span>
                Incluir rascunhos e canceladas
                <span className="block text-xs text-muted">Desmarcado, saem só as vendas confirmadas e concluídas.</span>
              </span>
            </label>
          )}
        </div>
      )}
    </div>
  );
}

/** Ações da página do relatório (somem na impressão). */
export function ReportActions({ query, disabled }: { query: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className={cn(btn, "border-brand-600 bg-brand-600 text-white hover:bg-brand-700")} disabled={disabled} onClick={() => window.print()}>
        <Printer className="h-4 w-4" /> Imprimir ou salvar em PDF
      </button>
      <button
        type="button"
        className={btn}
        disabled={disabled || busy}
        onClick={async () => {
          setBusy(true);
          await downloadCsv(`/api/vendas/exportar${query}`);
          setBusy(false);
        }}
      >
        <FileSpreadsheet className="h-4 w-4" /> {busy ? "Gerando planilha…" : "Baixar planilha (Excel)"}
      </button>
    </>
  );
}
