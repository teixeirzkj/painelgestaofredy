import { requirePageContext } from "@/server/auth";
import { CONTRACT_VARIABLES, listTemplates } from "@/server/services/contracts";
import { parseSettings } from "@/server/services/contract-document";
import { parseClauses } from "@/lib/contract-doc";
import { PageHeader } from "@/components/ui";
import { TemplatesEditor } from "./templates-editor";

export const metadata = { title: "Modelos de contrato" };

export default async function TemplatesPage() {
  const ctx = await requirePageContext("settings.manage");
  const templates = await listTemplates(ctx);
  return (
    <>
      <PageHeader title="Modelos de contrato" description="Recibo + Contrato: o recibo sai sozinho com os dados da venda e as cláusulas do contrato são editáveis. O texto padrão é um ponto de partida: vale passar pela revisão jurídica da agência." back={{ href: "/contratos", label: "Contratos" }} />
      <TemplatesEditor
        key={templates.length}
        templates={templates.map((t) => ({
          id: t.id,
          name: t.name,
          productType: t.productType,
          format: t.format,
          body: t.body,
          clauses: t.clauses,
          clauseList: parseClauses(t.clausesJson),
          settings: parseSettings(t.settingsJson),
          active: t.active,
          version: t.version,
        }))}
        variables={CONTRACT_VARIABLES}
      />
    </>
  );
}
