"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { Badge, Notice, Skeleton, Table, Td, Th } from "@/components/ui";
import { Modal } from "@/components/ui/client";
import { EntryStatusBadge } from "@/components/status";
import { cashflowDetailAction } from "@/app/actions";
import { formatBRL } from "@/lib/money";
import { addDays, formatDate, monthLabel } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { CashflowColumn, CashflowGranularity, CashflowRow } from "@/server/services/finance";

type Filters = { from: string; to: string; granularity: CashflowGranularity; accountId?: string; category?: string };
type Detail = Extract<Awaited<ReturnType<typeof cashflowDetailAction>>, { ok: true }>["data"];
type Item = Detail["items"][number];
/** Célula clicada: período (null = período inteiro, linha de totais), coluna e o valor mostrado na tabela. */
type Cell = { bucket: string | null; column: CashflowColumn; value: number };

const COLUMN_LABEL: Record<CashflowColumn, string> = {
  plannedIn: "Entradas previstas",
  plannedOut: "Saídas previstas",
  realizedIn: "Entradas realizadas",
  realizedOut: "Saídas realizadas",
  realizedBalance: "Saldo realizado",
  projectedBalance: "Saldo projetado",
};

function periodLabel(start: string, g: CashflowGranularity) {
  return g === "mes" ? monthLabel(start.slice(0, 7)) : g === "semana" ? `Semana de ${formatDate(start)}` : formatDate(start);
}

/** Valor da tabela: clicável quando diferente de zero (abre o detalhe); zero aparece como "—". */
function ValueButton({ value, onOpen, className, label }: { value: number; onOpen: () => void; className?: string; label: string }) {
  if (!value) return <span className="text-slate-400">—</span>;
  return (
    <button
      type="button"
      onClick={onOpen}
      title="Ver os lançamentos que formam este valor"
      aria-label={`${label}: ${formatBRL(value)}. Ver detalhes`}
      className={cn(
        "-mx-1.5 -my-1 rounded-md px-1.5 py-1 tabular underline decoration-current/30 decoration-dotted underline-offset-4 transition-colors hover:bg-brand-50 hover:decoration-current focus-visible:outline-2 focus-visible:outline-brand-500",
        className,
      )}
    >
      {formatBRL(value)}
    </button>
  );
}

export function CashflowTable({
  rows,
  totals,
  realizedBalance,
  projectedBalance,
  filters,
  today,
  context,
}: {
  rows: CashflowRow[];
  totals: { plannedIn: number; plannedOut: number; realizedIn: number; realizedOut: number };
  realizedBalance: number;
  projectedBalance: number;
  filters: Filters;
  today: string;
  /** Filtros ativos em texto (conta, categoria), mostrados no painel. */
  context: string[];
}) {
  const g = filters.granularity;
  const [cell, setCell] = useState<Cell | null>(null);
  const close = useCallback(() => setCell(null), []);
  const open = (bucket: string | null, column: CashflowColumn, value: number) => setCell({ bucket, column, value });
  const rowLabel = (r: CashflowRow) => periodLabel(r.start, g);

  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>Período</Th>
            <Th align="right">Entradas previstas</Th>
            <Th align="right">Saídas previstas</Th>
            <Th align="right">Entradas realizadas</Th>
            <Th align="right">Saídas realizadas</Th>
            <Th align="right">Saldo realizado</Th>
            <Th align="right">Saldo projetado</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const current = r.start <= today && (g === "dia" ? r.start === today : g === "semana" ? addDays(r.start, 6) >= today : r.start.slice(0, 7) === today.slice(0, 7));
            const l = rowLabel(r);
            return (
              <tr key={r.key} className={cn(current && "bg-brand-50/50")}>
                <Td className="whitespace-nowrap font-medium">
                  {l} {current && <span className="ml-1 text-xs font-normal text-brand-600">(atual)</span>}
                </Td>
                <Td align="right" className="text-slate-500">
                  <ValueButton value={r.plannedIn} label={`Entradas previstas em ${l}`} onOpen={() => open(r.key, "plannedIn", r.plannedIn)} />
                </Td>
                <Td align="right" className="text-slate-500">
                  <ValueButton value={r.plannedOut} label={`Saídas previstas em ${l}`} onOpen={() => open(r.key, "plannedOut", r.plannedOut)} />
                </Td>
                <Td align="right" className="text-success">
                  <ValueButton value={r.realizedIn} label={`Entradas realizadas em ${l}`} onOpen={() => open(r.key, "realizedIn", r.realizedIn)} />
                </Td>
                <Td align="right" className="text-danger">
                  <ValueButton value={r.realizedOut} label={`Saídas realizadas em ${l}`} onOpen={() => open(r.key, "realizedOut", r.realizedOut)} />
                </Td>
                <Td align="right" className={cn("font-medium", r.realizedBalance < 0 && "text-danger")}>
                  {r.start <= today ? <ValueButton value={r.realizedBalance} label={`Saldo realizado em ${l}`} onOpen={() => open(r.key, "realizedBalance", r.realizedBalance)} /> : "—"}
                </Td>
                <Td align="right" className={cn("font-semibold", r.projectedBalance < 0 && "text-danger")}>
                  <ValueButton value={r.projectedBalance} label={`Saldo projetado em ${l}`} onOpen={() => open(r.key, "projectedBalance", r.projectedBalance)} />
                </Td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="bg-brand-25 font-semibold">
            <Td className="whitespace-nowrap">Total do período</Td>
            <Td align="right" className="text-slate-600">
              <ValueButton value={totals.plannedIn} label="Entradas previstas no período" onOpen={() => open(null, "plannedIn", totals.plannedIn)} />
            </Td>
            <Td align="right" className="text-slate-600">
              <ValueButton value={totals.plannedOut} label="Saídas previstas no período" onOpen={() => open(null, "plannedOut", totals.plannedOut)} />
            </Td>
            <Td align="right" className="text-success">
              <ValueButton value={totals.realizedIn} label="Entradas realizadas no período" onOpen={() => open(null, "realizedIn", totals.realizedIn)} />
            </Td>
            <Td align="right" className="text-danger">
              <ValueButton value={totals.realizedOut} label="Saídas realizadas no período" onOpen={() => open(null, "realizedOut", totals.realizedOut)} />
            </Td>
            <Td align="right" className={cn(realizedBalance < 0 && "text-danger")}>
              <ValueButton value={realizedBalance} label="Saldo realizado ao fim do período" onOpen={() => open(null, "realizedBalance", realizedBalance)} />
            </Td>
            <Td align="right" className={cn(projectedBalance < 0 && "text-danger")}>
              <ValueButton value={projectedBalance} label="Saldo projetado ao fim do período" onOpen={() => open(null, "projectedBalance", projectedBalance)} />
            </Td>
          </tr>
        </tfoot>
      </Table>
      <p className="px-4 py-3 text-xs text-muted">Clique em um valor para ver os lançamentos que o formam.</p>
      <CashflowDetailModal cell={cell} filters={filters} context={context} onClose={close} onDrill={setCell} />
    </>
  );
}

function CashflowDetailModal({ cell, filters, context, onClose, onDrill }: { cell: Cell | null; filters: Filters; context: string[]; onClose: () => void; onDrill: (c: Cell) => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);

  useEffect(() => {
    if (!cell) return;
    const id = ++reqId.current;
    setDetail(null);
    setError(null);
    cashflowDetailAction({ ...filters, bucket: cell.bucket, column: cell.column })
      .then((r) => {
        if (id !== reqId.current) return;
        if (r.ok) setDetail(r.data);
        else setError(r.error);
      })
      .catch(() => id === reqId.current && setError("Falha de comunicação. Verifique a conexão e tente novamente."));
  }, [cell, filters]);

  if (!cell) return null;
  const g = filters.granularity;
  const period = cell.bucket ? periodLabel(cell.bucket, g) : `${formatDate(filters.from)} a ${formatDate(filters.to)}`;
  const range = detail && detail.periodFrom !== detail.periodTo && cell.bucket ? ` (${formatDate(detail.periodFrom)} a ${formatDate(detail.periodTo)})` : "";
  const description = [period + range, ...context].join(" · ");

  return (
    <Modal open onClose={onClose} size="2xl" title={COLUMN_LABEL[cell.column]} description={description}>
      {error ? (
        <Notice tone="red" title="Não foi possível carregar o detalhe">
          {error}
        </Notice>
      ) : !detail ? (
        <div className="space-y-2" aria-busy="true" aria-label="Carregando">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : (
        <>
          {detail.totalCents !== cell.value && (
            <Notice tone="amber" className="mb-3" title="Os valores mudaram">
              Houve lançamentos ou baixas depois que a página foi aberta. Atualize a página para ver a tabela com os números de agora.
            </Notice>
          )}
          {detail.kind === "saldo" && detail.balance ? (
            <BalanceDetail detail={detail} cell={cell} g={g} onDrill={onDrill} />
          ) : (
            <EntriesDetail detail={detail} column={cell.column} />
          )}
        </>
      )}
    </Modal>
  );
}

function EntriesDetail({ detail, column }: { detail: Detail; column: CashflowColumn }) {
  const out = column === "plannedOut" || column === "realizedOut";
  const valueTone = column === "realizedIn" ? "text-success" : column === "realizedOut" ? "text-danger" : "text-ink";
  const items = detail.items;
  if (!items.length) return <p className="py-6 text-center text-sm text-muted">Nenhum lançamento neste valor.</p>;
  const shownTotal = items.reduce((a, i) => a + i.amountCents, 0);
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        {detail.count} lançamento{detail.count === 1 ? "" : "s"} {column.startsWith("planned") ? "em aberto (só o saldo que falta pagar/receber)" : out ? "pagos" : "recebidos"}
      </p>
      {detail.truncated && (
        <Notice tone="amber" className="mb-3">
          Mostrando os {items.length} maiores de {detail.count} lançamentos ({formatBRL(shownTotal)}). O total abaixo considera todos. Filtre por um período menor para ver a lista completa.
        </Notice>
      )}

      {/* Celular: cartões */}
      <ul className="divide-y divide-line md:hidden">
        {items.map((i) => (
          <li key={i.key} className="py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <EntryTitle i={i} />
                {i.counterparty && <p className="truncate text-xs text-muted">{i.counterparty}</p>}
              </div>
              <Amount i={i} className={valueTone} />
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <ItemStatus i={i} />
              {i.sale && <SaleLink sale={i.sale} />}
              {i.category && <span>{i.category}</span>}
              {(i.account || i.method) && <span>{[i.account, i.method].filter(Boolean).join(" · ")}</span>}
              {i.dueDate && <span>Venc. {formatDate(i.dueDate)}</span>}
              {i.paidDate && <span>{i.source === "transferencia" || i.source === "ajuste" ? "Em" : out ? "Pago em" : "Recebido em"} {formatDate(i.paidDate)}</span>}
            </div>
            {i.note && <p className="mt-1 text-xs text-amber-700">{i.note}</p>}
          </li>
        ))}
      </ul>

      {/* Computador: tabela */}
      <div className="hidden md:block">
        <Table>
          <thead>
            <tr>
              <Th>Lançamento</Th>
              <Th>Venda</Th>
              <Th>Categoria</Th>
              <Th>Conta / forma</Th>
              <Th>Vencimento</Th>
              <Th>{out ? "Pagamento" : "Recebimento"}</Th>
              <Th>Status</Th>
              <Th align="right">Valor</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.key}>
                <Td className="max-w-[18rem]">
                  <EntryTitle i={i} />
                  {i.counterparty && <p className="truncate text-xs text-muted">{i.counterparty}</p>}
                  {i.note && <p className="mt-0.5 text-xs text-amber-700">{i.note}</p>}
                </Td>
                <Td className="whitespace-nowrap">{i.sale ? <SaleLink sale={i.sale} /> : <span className="text-slate-400">—</span>}</Td>
                <Td className="text-xs">{i.category ?? "—"}</Td>
                <Td className="text-xs">
                  {i.account ?? "—"}
                  {i.method && <span className="block text-muted">{i.method}</span>}
                </Td>
                <Td className="whitespace-nowrap text-xs">{i.dueDate ? formatDate(i.dueDate) : "—"}</Td>
                <Td className="whitespace-nowrap text-xs">{i.paidDate ? formatDate(i.paidDate) : "—"}</Td>
                <Td>
                  <ItemStatus i={i} />
                </Td>
                <Td align="right" className="whitespace-nowrap">
                  <Amount i={i} className={valueTone} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      <div className="mt-2 flex items-center justify-between gap-3 border-t-2 border-line pt-3">
        <span className="text-sm font-semibold text-ink">Total</span>
        <span className={cn("font-display text-lg font-semibold tabular", valueTone)}>{formatBRL(detail.totalCents)}</span>
      </div>
    </>
  );
}

function EntryTitle({ i }: { i: Item }) {
  const text = (
    <>
      {i.description}
      {i.installment && !i.description.includes(i.installment) && <span className="ml-1 text-xs font-normal text-muted">({i.installment})</span>}
    </>
  );
  if (!i.entryId || !i.entryKind) return <p className="font-medium text-ink">{text}</p>;
  return (
    <Link href={`/financeiro/${i.entryKind === "receivable" ? "receber" : "pagar"}?abrir=${i.entryId}`} className="font-medium text-ink hover:text-brand-700 hover:underline" title="Abrir o lançamento">
      {text}
    </Link>
  );
}

function SaleLink({ sale }: { sale: { id: string; code: string } }) {
  return (
    <Link href={`/vendas/${sale.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline" title="Abrir a venda">
      {sale.code}
      <ExternalLink className="h-3 w-3" aria-hidden />
    </Link>
  );
}

function ItemStatus({ i }: { i: Item }) {
  if (i.status === "TRANSFERENCIA") return <Badge tone="violet">Transferência</Badge>;
  if (i.status === "AJUSTE") return <Badge tone="amber">Ajuste manual</Badge>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <EntryStatusBadge s={i.status} kind={i.entryKind ?? "receivable"} />
      {i.source === "baixa" && i.status !== "PAGO" && <span className="text-[11px] text-muted">(baixa parcial)</span>}
    </span>
  );
}

function Amount({ i, className }: { i: Item; className?: string }) {
  return (
    <div className="text-right">
      <p className={cn("whitespace-nowrap font-semibold tabular", className)}>{formatBRL(i.amountCents)}</p>
      {i.originalCents !== null && <p className="whitespace-nowrap text-[11px] text-muted">de {formatBRL(i.originalCents)}</p>}
      {i.interestCents > 0 && <p className="whitespace-nowrap text-[11px] text-muted">juros {formatBRL(i.interestCents)}</p>}
      {i.discountCents > 0 && <p className="whitespace-nowrap text-[11px] text-muted">desconto {formatBRL(i.discountCents)}</p>}
    </div>
  );
}

function BalanceDetail({ detail, cell, g, onDrill }: { detail: Detail; cell: Cell; g: CashflowGranularity; onDrill: (c: Cell) => void }) {
  const b = detail.balance!;
  const projected = cell.column === "projectedBalance";
  const lines: { label: string; value: number; sign: "+" | "−" | ""; column?: CashflowColumn }[] = [
    { label: "Saldo inicial", value: b.openingBalance, sign: "" },
    { label: "Entradas realizadas", value: b.realizedIn, sign: "+", column: "realizedIn" },
    { label: "Saídas realizadas", value: b.realizedOut, sign: "−", column: "realizedOut" },
    ...(projected
      ? [
          { label: "Entradas previstas (em aberto)", value: b.plannedIn, sign: "+" as const, column: "plannedIn" as const },
          { label: "Saídas previstas (em aberto)", value: b.plannedOut, sign: "−" as const, column: "plannedOut" as const },
        ]
      : []),
  ];
  const single = b.periods.length === 1;
  // a composição só abre a lista quando ela coincide com uma célula: um único período ou o período inteiro (linha de totais)
  const drillBucket: string | null | undefined = single ? b.periods[0].key : cell.bucket === null ? null : undefined;
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        {projected ? "Saldo projetado" : "Saldo realizado"} = saldo inicial {projected ? "+ movimentos realizados e previstos" : "+ entradas − saídas realizadas"} até o fim de{" "}
        {cell.bucket ? periodLabel(cell.bucket, g) : "o período"}.
      </p>
      <dl className="divide-y divide-line rounded-xl border border-line">
        {lines.map((l) => (
          <div key={l.label} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
            <dt className="text-slate-600">
              {l.sign && <span className="mr-1.5 inline-block w-3 font-semibold">{l.sign}</span>}
              {l.label}
            </dt>
            <dd className="tabular font-medium">
              {l.column && l.value && drillBucket !== undefined ? (
                <button type="button" className="underline decoration-dotted underline-offset-4 hover:text-brand-700" onClick={() => onDrill({ bucket: drillBucket, column: l.column!, value: l.value })}>
                  {formatBRL(l.value)}
                </button>
              ) : (
                formatBRL(l.value)
              )}
            </dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 bg-brand-25 px-4 py-3">
          <dt className="font-semibold text-ink">= {projected ? "Saldo projetado" : "Saldo realizado"}</dt>
          <dd className={cn("font-display text-lg font-semibold tabular", detail.totalCents < 0 && "text-danger")}>{formatBRL(detail.totalCents)}</dd>
        </div>
      </dl>
      {b.periods.length > 1 && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.1em] text-muted">Período a período</p>
          <Table>
            <thead>
              <tr>
                <Th>Período</Th>
                <Th align="right">Entradas</Th>
                <Th align="right">Saídas</Th>
                <Th align="right">Saldo ao fim</Th>
              </tr>
            </thead>
            <tbody>
              {b.periods.map((p) => {
                const inn = p.realizedIn + p.plannedIn;
                const outt = p.realizedOut + p.plannedOut;
                return (
                  <tr key={p.key}>
                    <Td className="whitespace-nowrap">{periodLabel(p.key, g)}</Td>
                    <Td align="right" className="text-success">
                      {projected ? (inn ? formatBRL(inn) : "—") : <ValueButton value={p.realizedIn} label={`Entradas realizadas em ${periodLabel(p.key, g)}`} onOpen={() => onDrill({ bucket: p.key, column: "realizedIn", value: p.realizedIn })} />}
                    </Td>
                    <Td align="right" className="text-danger">
                      {projected ? (outt ? formatBRL(outt) : "—") : <ValueButton value={p.realizedOut} label={`Saídas realizadas em ${periodLabel(p.key, g)}`} onOpen={() => onDrill({ bucket: p.key, column: "realizedOut", value: p.realizedOut })} />}
                    </Td>
                    <Td align="right" className={cn("font-medium", p.balance < 0 && "text-danger")}>{formatBRL(p.balance)}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}
