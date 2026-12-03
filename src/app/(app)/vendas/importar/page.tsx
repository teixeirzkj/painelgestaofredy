import { requirePageContext } from "@/server/auth";
import { importSources, recentImports } from "@/server/services/operator-import";
import { PageHeader } from "@/components/ui";
import { OperatorImportClient } from "./import-client";
import { str, type SearchParams } from "@/lib/params";

export const metadata = { title: "Importar da operadora" };

export default async function OperatorImportPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePageContext("sales.create");
  const sp = await searchParams;
  const [sources, recent] = await Promise.all([importSources(ctx), recentImports(ctx)]);
  return (
    <>
      <PageHeader
        title="Importar da operadora"
        description="Busque a reserva na operadora (ou a venda que já está no Monde), confira os dados pré-preenchidos e salve. Parcelas, contas a pagar, comissão e reservas são geradas como numa venda nova."
        back={{ href: "/vendas", label: "Vendas" }}
      />
      <OperatorImportClient sources={sources} recent={recent} initialSource={str(sp, "origem") ?? null} />
    </>
  );
}
