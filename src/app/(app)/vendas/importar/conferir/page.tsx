import { requirePageContext } from "@/server/auth";
import { AppError } from "@/server/errors";
import { prepareOperatorImport } from "@/server/services/operator-import";
import { newSaleFormData } from "../../sale-form-data";
import { SaleForm } from "../../sale-form";
import { Card, CardHeader, LinkButton, Notice, PageHeader, Table, Td, Th } from "@/components/ui";
import { PRODUCT_TYPES } from "@/lib/constants";
import { formatBRL } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { formatDocument } from "@/lib/utils";
import { str, type SearchParams } from "@/lib/params";
import { ClientFromBooking, MondeImportButton } from "./review-client";
import { FileSearch } from "lucide-react";

export const metadata = { title: "Conferir importação" };

const STATUS_LABEL: Record<string, string> = { CONFIRMADA: "confirmada", PENDENTE: "pendente", CANCELADA: "cancelada" };

export default async function ReviewImportPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePageContext("sales.create");
  const sp = await searchParams;
  const source = str(sp, "origem") ?? "";
  const id = str(sp, "id") ?? "";
  const back = { href: `/vendas/importar?origem=${encodeURIComponent(source)}`, label: "Importar da operadora" };

  let prep: Awaited<ReturnType<typeof prepareOperatorImport>>;
  try {
    prep = await prepareOperatorImport(ctx, source, id);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    return (
      <>
        <PageHeader title="Conferir importação" back={back} />
        <Notice tone="red" title="Não foi possível trazer a reserva">
          {e.message}
        </Notice>
      </>
    );
  }
  const { booking: b } = prep;
  const money = (c: number) => (b.currency === "BRL" ? formatBRL(c) : `${b.currency} ${(c / 100).toFixed(2)}`);

  const summary = (
    <Card>
      <CardHeader
        icon={FileSearch}
        title={prep.source === "MONDE" ? `Monde · ${b.locator ?? b.externalId}` : `${prep.sourceLabel} · reserva ${b.locator ?? b.externalId}`}
        description={`${prep.connectorLabel}${b.rawStatus ? ` · situação ${STATUS_LABEL[b.status] ?? b.rawStatus}` : ""}${b.saleDate ? ` · ${formatDate(b.saleDate)}` : ""}`}
      />
      <div className="space-y-3 p-5 text-sm">
        {b.holder && (
          <p>
            <span className="text-muted">Cliente na reserva:</span> <strong>{b.holder.name}</strong>
            {b.holder.document ? ` · ${formatDocument(b.holder.document)}` : ""}
            {b.holder.email ? ` · ${b.holder.email}` : ""}
          </p>
        )}
        {b.passengers.length > 0 && (
          <p>
            <span className="text-muted">Passageiros:</span> {b.passengers.map((p) => p.name).join(", ")}
          </p>
        )}
        <Table>
          <thead>
            <tr>
              <Th>Produto</Th>
              <Th>Datas</Th>
              <Th>Localizador</Th>
              <Th align="right">Venda</Th>
              <Th align="right">Comissão</Th>
            </tr>
          </thead>
          <tbody>
            {b.products.map((p, i) => (
              <tr key={i}>
                <Td>
                  <span className="font-medium text-ink">{PRODUCT_TYPES.label(p.type)}</span>
                  {p.description && <span className="block text-xs text-muted">{p.description}</span>}
                </Td>
                <Td>{[p.startDate, p.endDate].filter(Boolean).map((d) => formatDate(d!)).join(" a ") || "—"}</Td>
                <Td>{p.locator ?? "—"}</Td>
                <Td align="right">{money(p.priceCents)}</Td>
                <Td align="right">{p.commissionCents != null ? money(p.commissionCents) : "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );

  if (prep.existing) {
    return (
      <>
        <PageHeader title="Reserva já importada" back={back} />
        <Notice tone="blue" title={`Esta reserva já virou a venda ${prep.existing.code}`}>
          Para não duplicar, ela não é importada de novo.
        </Notice>
        <div className="my-4">
          <LinkButton href={`/vendas/${prep.existing.id}`}>Abrir a venda {prep.existing.code}</LinkButton>
        </div>
        {summary}
      </>
    );
  }

  const warnings = (
    <>
      {prep.sameLocator && (
        <Notice tone="amber" title="Pode ser a mesma reserva">
          A venda {prep.sameLocator.code} tem o mesmo localizador ({b.locator}). Confira antes de importar para não lançar duas vezes.{" "}
          <a href={`/vendas/${prep.sameLocator.id}`} className="font-medium underline">
            Abrir {prep.sameLocator.code}
          </a>
        </Notice>
      )}
      {prep.warnings.length > 0 && (
        <Notice tone="amber" title="Confira antes de salvar">
          <ul className="list-disc space-y-0.5 pl-4">
            {prep.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Notice>
      )}
    </>
  );

  // Monde: a gravação usa a importação do Monde (traz parcelas, baixas, voos e anexos de lá)
  if (prep.source === "MONDE") {
    return (
      <>
        <PageHeader title="Conferir venda do Monde" description="A venda é gravada como no “Importar do Monde”: cliente, produtos, parcelas e o que já foi pago lá." back={back} />
        <div className="space-y-4">
          {warnings}
          {summary}
          <MondeImportButton mondeId={b.externalId} />
        </div>
      </>
    );
  }

  const clientId = str(sp, "cliente") ?? prep.client?.id ?? null;
  const base = await newSaleFormData(ctx, { clientId });
  const f = prep.prefill;
  const initial = {
    ...base.initial,
    saleDate: f.saleDate,
    destination: f.destination,
    tripStart: f.tripStart,
    tripEnd: f.tripEnd,
    passengerCount: f.passengerCount,
    locator: f.locator,
    notes: f.notes,
    items: f.items,
    passengers: f.passengers,
  };
  return (
    <>
      <PageHeader title="Conferir importação" description="Confira cada campo, escolha o vendedor e lance as parcelas do cliente. Nada é gravado antes de salvar." back={back} />
      <div className="mb-6 space-y-4">
        {warnings}
        {!base.initial.client && <ClientFromBooking source={prep.source} externalId={b.externalId} holder={b.holder ?? b.passengers[0] ?? null} />}
        {summary}
      </div>
      <SaleForm key={clientId ?? "sem-cliente"} {...base} initial={initial} importRef={prep.importRef} />
    </>
  );
}
