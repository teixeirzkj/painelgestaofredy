"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarRange, Copy, Hash, Mail, PlugZap, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge, Button, Card, CardHeader, Field, Input, LinkButton, Notice, Table, Td, Th } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { searchOperatorAction } from "@/app/actions";
import { formatBRL } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { importSources, recentImports, searchOperator } from "@/server/services/operator-import";

type Sources = Awaited<ReturnType<typeof importSources>>;
type Recent = Awaited<ReturnType<typeof recentImports>>;
type Result = Awaited<ReturnType<typeof searchOperator>>[number];
type Mode = "LOCATOR" | "DATE";

const STATUS_TONE = { CONFIRMADA: "green", PENDENTE: "amber", CANCELADA: "red", DESCONHECIDO: "gray" } as const;
const STATUS_LABEL = { CONFIRMADA: "Confirmada", PENDENTE: "Pendente", CANCELADA: "Cancelada", DESCONHECIDO: "Conferir" } as const;
const IMPORT_LABEL: Record<string, string> = { IMPORTADA: "Importada", DUPLICADA: "Já existia", ERRO: "Erro" };

const isoToday = () => new Date().toISOString().slice(0, 10);
const isoDaysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** Texto pronto do e-mail para a agência pedir a credencial à operadora. */
export function CredentialRequest({ request }: { request: { to: string; subject: string; body: string } }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`Para: ${request.to}\nAssunto: ${request.subject}\n\n${request.body}`);
      toast.success("E-mail copiado. Cole no seu e-mail e complete os dados entre colchetes.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o texto e copie.");
    }
  };
  return (
    <div className="space-y-2 rounded-xl border border-line bg-slate-50/60 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-medium text-ink">
          <Mail className="h-4 w-4 text-brand-600" /> E-mail para pedir a credencial
        </p>
        <Button type="button" size="sm" variant="secondary" onClick={copy}>
          <Copy className="h-3.5 w-3.5" /> Copiar e-mail
        </Button>
      </div>
      <p className="text-xs text-muted">
        <strong>Para:</strong> {request.to}
        <br />
        <strong>Assunto:</strong> {request.subject}
      </p>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 font-sans text-[13px] leading-relaxed text-slate-700 ring-1 ring-line">{request.body}</pre>
    </div>
  );
}

export function OperatorImportClient({ sources, recent, initialSource }: { sources: Sources; recent: Recent; initialSource: string | null }) {
  const { run, busy } = useAction();
  const all = [sources.monde, ...sources.operators];
  const [sourceKey, setSourceKey] = useState<string>(all.some((s) => s.key === initialSource) ? initialSource! : (sources.operators.find((o) => o.ready)?.key ?? (sources.monde.configured ? "MONDE" : "ORINTER")));
  const [mode, setMode] = useState<Mode>("LOCATOR");
  const [value, setValue] = useState("");
  const [from, setFrom] = useState(isoDaysAgo(7));
  const [to, setTo] = useState(isoToday());
  const [results, setResults] = useState<Result[] | null>(null);

  const isMonde = sourceKey === "MONDE";
  const op = sources.operators.find((o) => o.key === sourceKey);
  const modes = (isMonde ? sources.monde.searchModes : (op?.searchModes ?? [])) as Mode[];
  const activeMode: Mode = modes.includes(mode) ? mode : (modes[0] ?? "LOCATOR");
  const canSearch = isMonde ? sources.monde.configured && sources.monde.allowed : !!op?.ready;
  const locatorLabel = isMonde ? sources.monde.locatorLabel : (op?.locatorLabel ?? "Número");

  function pick(key: string) {
    setSourceKey(key);
    setResults(null);
    setValue("");
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    const r = await run(() => searchOperatorAction({ source: sourceKey, mode: activeMode, value, from, to }), { refresh: false, success: false });
    if (r.ok) {
      setResults(r.data);
      if (!r.data.length) toast.info("Nenhuma reserva encontrada.");
    }
  }

  const badge = (s: (typeof all)[number]) => {
    if (s.key === "MONDE") return s.configured ? <Badge tone="green" dot>Conectado</Badge> : <Badge tone="gray">Não conectado</Badge>;
    const o = s as Sources["operators"][number];
    if (!o.configured) return <Badge tone="gray">Não configurada</Badge>;
    if (!o.ready) return <Badge tone="amber">Aguardando operadora</Badge>;
    if (o.status === "ERRO") return <Badge tone="red" dot>Erro no teste</Badge>;
    return <Badge tone="green" dot>Pronta</Badge>;
  };

  return (
    <div className="space-y-6">
      <section aria-label="Origem" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {all.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => pick(s.key)}
            className={cn(
              "flex flex-col items-start gap-2 rounded-[14px] border bg-white p-4 text-left shadow-[var(--shadow-card)] transition-colors hover:border-brand-300",
              sourceKey === s.key ? "border-brand-500 ring-4 ring-brand-100" : "border-line",
            )}
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="font-display text-[15px] font-semibold text-ink">{s.label}</span>
              {badge(s)}
            </div>
            <span className="text-xs text-muted">
              {s.key === "MONDE" ? "Vendas que entraram no Monde pelo “Importar” da operadora." : ((s as Sources["operators"][number]).connector ?? "Direto na operadora")}
            </span>
          </button>
        ))}
      </section>

      <Card>
        <CardHeader title={isMonde ? "Buscar no Monde" : `Buscar na ${op?.label ?? ""}`} icon={Search} />
        <div className="space-y-4 p-5">
          {isMonde && !sources.monde.configured && <Notice tone="amber">O Monde não está conectado. Quem administra a agência conecta em Vendas › Importar do Monde, com a credencial da API do Monde.</Notice>}
          {isMonde && sources.monde.configured && !sources.monde.allowed && <Notice tone="amber">A importação pelo Monde grava a venda já com o financeiro e as baixas: só quem gerencia o financeiro e edita todas as vendas pode usar.</Notice>}
          {op && !op.configured && (
            <>
              <Notice tone="amber" title={`${op.label} ainda não configurada`}>
                Para importar direto da operadora, a agência pede a credencial à {op.label} com o e-mail abaixo.
                {sources.canConfigure ? (
                  <>
                    {" "}
                    Quando chegar, cadastre em{" "}
                    <Link href="/configuracoes/integracoes#operadoras" className="font-medium underline">
                      Configurações › Integrações
                    </Link>
                    .
                  </>
                ) : (
                  " Quando chegar, o administrador da agência cadastra em Configurações › Integrações."
                )}{" "}
                Enquanto isso, dá para usar o atalho pelo Monde.
              </Notice>
              <CredentialRequest request={op.request} />
            </>
          )}
          {op && op.configured && !op.ready && (
            <>
              <Notice tone="amber" title="Conector aguardando a operadora">
                {op.pendingNote} A credencial já está salva.
              </Notice>
              <CredentialRequest request={op.request} />
            </>
          )}

          {canSearch && (
            <form onSubmit={search} className="space-y-4">
              {modes.length > 1 && (
                <div className="inline-flex rounded-xl border border-line bg-slate-50 p-1 text-sm">
                  {modes.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={cn("flex items-center gap-1.5 rounded-lg px-3 py-1.5", activeMode === m ? "bg-white font-medium text-ink shadow-sm" : "text-muted")}
                    >
                      {m === "LOCATOR" ? <Hash className="h-3.5 w-3.5" /> : <CalendarRange className="h-3.5 w-3.5" />}
                      {m === "LOCATOR" ? "Por número" : "Por data da venda"}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-end gap-3">
                {activeMode === "LOCATOR" ? (
                  <Field label={locatorLabel} className="w-full max-w-sm">
                    <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Ex.: 123456" autoFocus spellCheck={false} />
                  </Field>
                ) : (
                  <>
                    <Field label="De">
                      <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                    </Field>
                    <Field label="Até" hint="Até 31 dias por busca.">
                      <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                    </Field>
                  </>
                )}
                <Button type="submit" loading={busy} disabled={activeMode === "LOCATOR" && !value.trim()}>
                  {!busy && <Search className="h-4 w-4" />} Buscar
                </Button>
              </div>
              {op?.notes.length ? <p className="text-xs text-muted">{op.notes.join(" ")}</p> : null}
            </form>
          )}

          {results && results.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <Th>Reserva</Th>
                  <Th>Cliente</Th>
                  <Th>Venda</Th>
                  <Th>Viagem</Th>
                  <Th align="right">Valor</Th>
                  <Th>Situação</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.externalId}>
                    <Td>
                      <span className="font-medium text-ink">{r.locator ?? r.externalId}</span>
                      {r.description && <span className="block max-w-xs truncate text-xs text-muted">{r.description}</span>}
                    </Td>
                    <Td>{r.holderName ?? "—"}</Td>
                    <Td>{r.date ? formatDate(r.date) : "—"}</Td>
                    <Td>{r.travelDate ? formatDate(r.travelDate) : "—"}</Td>
                    <Td align="right">{r.totalCents != null ? (r.currency && r.currency !== "BRL" ? `${r.currency} ${(r.totalCents / 100).toFixed(2)}` : formatBRL(r.totalCents)) : "—"}</Td>
                    <Td>
                      <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                    </Td>
                    <Td align="right">
                      {r.existing ? (
                        <LinkButton href={`/vendas/${r.existing.id}`} size="sm" variant="ghost">
                          Já importada · {r.existing.code}
                        </LinkButton>
                      ) : (
                        <LinkButton href={`/vendas/importar/conferir?origem=${encodeURIComponent(sourceKey)}&id=${encodeURIComponent(r.externalId)}`} size="sm">
                          Conferir <ArrowRight className="h-3.5 w-3.5" />
                        </LinkButton>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      </Card>

      {recent.length > 0 && (
        <Card>
          <CardHeader title="Últimas importações" icon={PlugZap} />
          <Table>
            <thead>
              <tr>
                <Th>Quando</Th>
                <Th>Origem</Th>
                <Th>Reserva</Th>
                <Th>Resultado</Th>
                <Th>Venda</Th>
              </tr>
            </thead>
            <tbody>
              {recent.map((r) => (
                <tr key={r.id}>
                  <Td>{new Date(r.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</Td>
                  <Td>{r.label}</Td>
                  <Td>{r.externalId}</Td>
                  <Td>
                    <Badge tone={r.status === "IMPORTADA" ? "green" : r.status === "ERRO" ? "red" : "gray"}>{IMPORT_LABEL[r.status] ?? r.status}</Badge>
                    {r.message && <span className="block text-xs text-muted">{r.message}</span>}
                  </Td>
                  <Td>{r.sale ? <Link href={`/vendas/${r.sale.id}`} className="text-brand-700 hover:underline">{r.sale.code}</Link> : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
