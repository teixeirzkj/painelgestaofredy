/**
 * Visualização do documento "Recibo + Contrato" (tela e "Imprimir / salvar PDF" do navegador).
 * Na impressão, o cabeçalho de cada parte (thead) e o rodapé (tfoot) se repetem em toda página
 * e as linhas das tabelas não são cortadas. O PDF oficial (botão "Baixar PDF") tem também "Página X de Y".
 */
import { formatBRL } from "@/lib/money";
import { agencyHeaderLines, contractFooter, productTitle, receiptFooter, type ContractDoc, type DocProduct } from "@/lib/contract-doc";
import { cn } from "@/lib/utils";

const th = "border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-left text-[10.5px] font-semibold text-slate-700";
const td = "border border-slate-300 px-1.5 py-0.5 align-top";

function AgencyHeader({ doc, logoUrl }: { doc: ContractDoc; logoUrl: string | null }) {
  const [name, ...rest] = agencyHeaderLines(doc.agency);
  return (
    <div className="flex items-start gap-4 pb-2">
      {logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoUrl} alt="" className="h-14 w-auto max-w-[88px] object-contain" />
      )}
      <div className="min-w-0">
        <p className="text-[17px] font-bold leading-tight text-slate-900">{name}</p>
        {rest.map((l) => (
          <p key={l} className="text-[10.5px] leading-snug text-slate-700">
            {l}
          </p>
        ))}
      </div>
    </div>
  );
}

function Signatures({ doc, payerRole }: { doc: ContractDoc; payerRole: string }) {
  return (
    <div className="doc-avoid mt-6">
      <p className="text-center text-[12px]">{doc.placeDate}</p>
      <div className="mt-10 grid grid-cols-2 gap-10 text-center text-[11px]">
        <div className="border-t border-slate-700 pt-1">
          <p className="font-semibold uppercase">{doc.agency.signer || doc.agency.legalName}</p>
          <p className="text-[10px] text-slate-500">CONTRATADA</p>
        </div>
        <div className="border-t border-slate-700 pt-1">
          <p className="font-semibold uppercase">{doc.payer.name}</p>
          <p className="text-[10px] text-slate-500">{payerRole}</p>
        </div>
      </div>
    </div>
  );
}

function ProductBox({ p }: { p: DocProduct }) {
  const air = p.type === "AEREO";
  const ins = p.type === "SEGURO";
  const period = [p.startDate, p.endDate].filter(Boolean).join(" a ");
  const heads: [string, string][] = air
    ? [
        ["Cia aérea", p.supplier],
        ["Localizador", p.locator],
        ["Período", period],
      ]
    : [
        ["Fornecedor", p.supplier],
        ["Data início", p.startDate],
        ["Data fim", p.endDate],
        [ins ? "Documento" : "Localizador", p.locator],
      ];
  return (
    <div className="mt-3">
      <table className="doc-table w-full border-collapse text-[11px]">
        <thead>
          <tr>
            <th className={cn(th, "w-[34%] text-[13px] font-bold text-slate-900")}>
              {productTitle(p)}
              {p.saleCode && <span className="ml-1 text-[10px] font-normal text-slate-500">venda {p.saleCode}</span>}
            </th>
            {heads.map(([k]) => (
              <th key={k} className={cn(th, "text-center")}>
                {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className={td} />
            {heads.map(([k, v]) => (
              <td key={k} className={cn(td, "text-center")}>
                {v || "-"}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      {air && p.flights.length > 0 && (
        <table className="doc-table w-full border-collapse text-[11px]">
          <thead>
            <tr>
              <th className={th}>Voo</th>
              <th className={cn(th, "text-center")}>Origem</th>
              <th className={cn(th, "text-center")}>Destino</th>
              <th className={cn(th, "text-center")}>Saída</th>
              <th className={cn(th, "text-center")}>Chegada</th>
            </tr>
          </thead>
          <tbody>
            {p.flights.map((f, i) => (
              <tr key={i}>
                <td className={td}>{f.flight}</td>
                <td className={cn(td, "text-center")}>{f.origin}</td>
                <td className={cn(td, "text-center")}>{f.destination}</td>
                <td className={cn(td, "text-center")}>{f.departure || "-"}</td>
                <td className={cn(td, "text-center")}>{f.arrival || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {p.description && (
        <div className="border-x border-slate-300 px-1.5 py-1 text-[11px]">
          <span className="font-semibold">{air ? "Descrição" : ins ? "Plano / serviços inclusos" : "Serviços inclusos"}:</span>
          <p className="whitespace-pre-wrap">{p.description}</p>
        </div>
      )}
      <table className="doc-table w-full border-collapse text-[11px]">
        <thead>
          <tr>
            <th className={cn(th, "w-[60%]")}>Passageiro</th>
            <th className={th}>Documento</th>
          </tr>
        </thead>
        <tbody>
          {p.passengers.map((x, i) => (
            <tr key={i}>
              <td className={td}>{x.name}</td>
              <td className={td}>{x.document || "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="doc-table w-full border-collapse text-[11px]">
        <thead>
          <tr>
            {["Valor", "Abatimentos", "Taxas", "Total"].map((k) => (
              <th key={k} className={cn(th, "w-1/4 text-right")}>
                {k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className={cn(td, "text-right tabular-nums")}>{formatBRL(p.valueCents)}</td>
            <td className={cn(td, "text-right tabular-nums")}>{formatBRL(p.discountCents)}</td>
            <td className={cn(td, "text-right tabular-nums")}>{formatBRL(p.feesCents)}</td>
            <td className={cn(td, "text-right font-semibold tabular-nums")}>{formatBRL(p.totalCents)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function ContractDocumentView({ doc, logoUrl }: { doc: ContractDoc; logoUrl: string | null }) {
  const p = doc.payer;
  const L = "border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-semibold w-[13%] whitespace-nowrap";
  return (
    <div className="doc-sheet font-sans text-[11.5px] leading-snug text-slate-900">
      {/* ------------------------------- RECIBO ------------------------------- */}
      <table className="doc-section w-full border-collapse">
        <thead>
          <tr>
            <td>
              <AgencyHeader doc={doc} logoUrl={logoUrl} />
              <p className="border border-slate-300 bg-slate-100 py-1 text-center text-[13px] font-bold">
                RECIBO - VENDA Nº {doc.number} - {doc.saleDate}
              </p>
            </td>
          </tr>
        </thead>
        <tfoot>
          <tr>
            <td className="pt-3 text-[10px] text-slate-500">
              {receiptFooter(doc.number)} <span className="float-right font-semibold text-slate-700">Recibo</span>
            </td>
          </tr>
        </tfoot>
        <tbody>
          <tr>
            <td className="pt-2">
              <table className="doc-table w-full border-collapse text-[11px]">
                <tbody>
                  <tr>
                    <td className={L}>Pagante:</td>
                    <td className={cn(td, "font-semibold")} colSpan={3}>
                      {p.name}
                    </td>
                  </tr>
                  <tr>
                    <td className={L}>Endereço:</td>
                    <td className={td}>{p.address || "-"}</td>
                    <td className={L}>CEP:</td>
                    <td className={td}>{p.zipCode || "-"}</td>
                  </tr>
                  <tr>
                    <td className={L}>Bairro:</td>
                    <td className={td}>{p.district || "-"}</td>
                    <td className={L}>Cidade/UF:</td>
                    <td className={td}>
                      {p.city || "-"}
                      {p.state ? ` / ${p.state}` : ""}
                    </td>
                  </tr>
                  <tr>
                    <td className={L}>{p.documentLabel || "CPF/CNPJ"}:</td>
                    <td className={td}>{p.document || "-"}</td>
                    <td className={L}>RG:</td>
                    <td className={td}>{p.rg || "-"}</td>
                  </tr>
                  <tr>
                    <td className={L}>E-mail:</td>
                    <td className={td}>{p.email || "-"}</td>
                    <td className={L}>Telefones:</td>
                    <td className={td}>{p.phones || "-"}</td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-3 text-justify text-[11px]">{doc.declaration}</p>
              {doc.products.map((pr, i) => (
                <ProductBox key={i} p={pr} />
              ))}
              <table className="doc-table mt-4 w-full border-collapse text-[11px]">
                <thead>
                  <tr>
                    <th className={th}>Formas de pagamento</th>
                    <th className={cn(th, "w-[22%] text-right")}>Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {doc.payments.map((x, i) => (
                    <tr key={i}>
                      <td className={td}>
                        <span className="font-semibold">{x.label}</span>
                        {x.detail && <span className="block text-[10px] text-slate-500">{x.detail}</span>}
                      </td>
                      <td className={cn(td, "text-right tabular-nums")}>{formatBRL(x.amountCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <dl className="doc-avoid ml-auto mt-3 grid w-64 grid-cols-2 gap-y-0.5 text-[12px]">
                <dt className="text-right font-semibold">Produtos:</dt>
                <dd className="text-right tabular-nums">{formatBRL(doc.totals.productsCents)}</dd>
                <dt className="text-right font-semibold">Abatimentos:</dt>
                <dd className="text-right tabular-nums">{formatBRL(doc.totals.discountCents)}</dd>
                <dt className="text-right font-semibold">Taxas:</dt>
                <dd className="text-right tabular-nums">{formatBRL(doc.totals.feesCents)}</dd>
                <dt className="text-right text-[13px] font-bold">Total:</dt>
                <dd className="text-right text-[13px] font-bold tabular-nums">{formatBRL(doc.totals.totalCents)}</dd>
              </dl>
              <Signatures doc={doc} payerRole="PAGANTE" />
            </td>
          </tr>
        </tbody>
      </table>

      {/* ------------------------------- CONTRATO ------------------------------- */}
      <div className="my-8 border-t-2 border-dashed border-slate-200 print:hidden" />
      <table className="doc-section doc-break w-full border-collapse">
        <thead>
          <tr>
            <td className="pb-3">
              <div className="border border-slate-400 px-3 py-2 text-[12px] font-bold leading-relaxed">
                <p>VENDA Nº: {doc.number}</p>
                <p>CONTRATADA: {doc.agency.legalName}</p>
                <p>CNPJ: {doc.agency.document || "-"}</p>
                <p className="mt-1">CONTRATANTE: {p.name}</p>
                <p>
                  {p.documentLabel || "CPF/CNPJ"}: {p.document || "-"}
                </p>
              </div>
            </td>
          </tr>
        </thead>
        <tfoot>
          <tr>
            <td className="pt-3 text-[10px] text-slate-500">
              {contractFooter(doc.number)} <span className="float-right font-semibold text-slate-700">Contrato</span>
            </td>
          </tr>
        </tfoot>
        <tbody>
          <tr>
            <td className="text-[12px]">
              {doc.clauses.map((c, i) => (
                <section key={i} className="mb-3">
                  <h3 className="doc-keep font-bold">{c.title}</h3>
                  {c.text.split(/\n{2,}/).map((para, j) => (
                    <p key={j} className="mt-1 whitespace-pre-wrap text-justify">
                      {para.trim()}
                    </p>
                  ))}
                </section>
              ))}
              {doc.observations.trim() && (
                <section className="mb-3">
                  <h3 className="doc-keep font-bold">Observações</h3>
                  <p className="mt-1 whitespace-pre-wrap">{doc.observations.trim()}</p>
                </section>
              )}
              <Signatures doc={doc} payerRole="CONTRATANTE" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
