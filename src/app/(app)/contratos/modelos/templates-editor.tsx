"use client";
import { useState } from "react";
import { FileText, Plus, RotateCcw, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, Field, Input, Notice, Select, Textarea } from "@/components/ui";
import { ConfirmDialog } from "@/components/ui/client";
import { useAction } from "@/components/use-action";
import { saveTemplateAction, createSuggestedTemplatesAction, enableReciboContratoAction } from "@/app/actions";
import { PRODUCT_TYPES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { ClausesEditor } from "@/components/contract-clauses-editor";
import { DEFAULT_CLAUSES, DEFAULT_SETTINGS, type ReciboContratoSettings } from "@/lib/contract-defaults";
import type { ContractClause } from "@/lib/contract-doc";

/** Trecho dos modelos antigos que só serve para CPF/CNPJ (não identifica o cliente estrangeiro). */
const OLD_DOC = /CPF\/CNPJ:?\s*\{\{\s*cliente\.documento\s*\}\}/;
const OLD_DOC_ALL = new RegExp(OLD_DOC.source, "g");
const RECIBO = "RECIBO_CONTRATO";

type T = {
  id: string | null;
  name: string;
  productType: string;
  format: string;
  body: string;
  clauses: string;
  clauseList: ContractClause[];
  settings: ReciboContratoSettings;
  active: boolean;
  version: number;
};

/** Variáveis que fazem sentido em cada formato (o painel da direita). */
const RECIBO_VARS = new Set(["agencia.razao_social", "agencia.nome_fantasia", "agencia.documento", "agencia.endereco", "agencia.telefone", "agencia.email", "agencia.site", "cliente.nome", "cliente.identificacao", "venda.codigo", "venda.data", "venda.destino", "venda.inicio", "venda.retorno", "venda.valor_total", "venda.valor_extenso", "vendedor.nome", "multa_cancelamento", "foro_cidade"]);

function ReciboEditor({ sel, setSel }: { sel: T; setSel: (t: T) => void }) {
  const [confirmReset, setConfirmReset] = useState(false);
  const s = sel.settings;
  const setS = (patch: Partial<ReciboContratoSettings>) => setSel({ ...sel, settings: { ...s, ...patch } });
  return (
    <>
      <Notice title="Recibo + Contrato">
        A 1ª parte é o <strong>recibo</strong> (produtos, passageiros, voos e como o cliente pagou, à agência e direto ao fornecedor), montado sozinho com os dados da venda. A 2ª parte é o <strong>contrato</strong>, com as cláusulas abaixo. Vale para todos os produtos. Como a agência paga o fornecedor nunca aparece para o cliente.
      </Notice>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Multa administrativa da agência (%)" hint="Cancelamentos e alterações: {{multa_cancelamento}}">
          <Input type="number" min={0} max={100} step={0.5} value={Number.isFinite(s.multaPercent) ? s.multaPercent : ""} onChange={(e) => setS({ multaPercent: e.target.value === "" ? NaN : Number(e.target.value) })} />
        </Field>
        <Field label="Cidade do foro" required hint="Também sai no local e data: {{foro_cidade}}" className="sm:col-span-2">
          <Input value={s.foroCidade} placeholder="Ex.: Guarapuava/PR" onChange={(e) => setS({ foroCidade: e.target.value })} />
        </Field>
      </div>
      {!s.foroCidade.trim() && (
        <Notice tone="amber" title="Falta a cidade do foro">
          Sem ela, o contrato não pode ser emitido (a cláusula de foro fica incompleta).
        </Notice>
      )}
      <Field label="Declaração de quitação (recibo)" hint="{{venda.valor_total}} e {{venda.valor_extenso}} saem preenchidos com o total da venda.">
        <Textarea className="min-h-24 text-[13px]" value={s.declaracao} onChange={(e) => setS({ declaracao: e.target.value })} />
      </Field>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-ink">Cláusulas do contrato</h3>
          <span className="text-xs text-muted">Numeração automática: “3.1”, “3.2”… acompanham a posição da cláusula.</span>
        </div>
        <ClausesEditor value={sel.clauseList} onChange={(clauseList) => setSel({ ...sel, clauseList })} />
      </div>
      <Field label="Observações padrão (opcional)" hint="Saem no fim do contrato. Em branco, não aparecem.">
        <Textarea className="min-h-16 text-[13px]" value={s.observacoes} onChange={(e) => setS({ observacoes: e.target.value })} />
      </Field>
      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmReset(true)}>
        <RotateCcw className="h-4 w-4" /> Restaurar padrão
      </Button>
      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        danger={false}
        title="Restaurar o texto padrão?"
        description="As cláusulas, a declaração do recibo e a multa voltam ao padrão (a cidade do foro e as observações são mantidas). Só vale depois de clicar em Salvar modelo."
        confirmLabel="Restaurar"
        onConfirm={async () => {
          setSel({ ...sel, clauseList: DEFAULT_CLAUSES.map((c) => ({ ...c })), settings: { ...s, multaPercent: DEFAULT_SETTINGS.multaPercent, declaracao: DEFAULT_SETTINGS.declaracao } });
          setConfirmReset(false);
        }}
      />
    </>
  );
}

function TextEditor({ sel, setSel }: { sel: T; setSel: (t: T) => void }) {
  return (
    <>
      <Field label="Texto do contrato" hint="Use {{clausulas}} onde as cláusulas específicas devem aparecer.">
        <Textarea className="min-h-80 font-mono text-xs" value={sel.body} onChange={(e) => setSel({ ...sel, body: e.target.value })} />
      </Field>
      {OLD_DOC.test(sel.body) && (
        <Notice tone="amber" title="Contrato de cliente estrangeiro">
          <p>
            Para clientes estrangeiros, troque &quot;CPF/CNPJ {"{{cliente.documento}}"}&quot; por &quot;{"{{cliente.identificacao}}"}&quot;: o contrato mostra CPF, CNPJ, passaporte ou RNE
            conforme o cadastro.
          </p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setSel({ ...sel, body: sel.body.replace(OLD_DOC_ALL, "{{cliente.identificacao}}") })}>
            Trocar no texto
          </Button>
          <p className="mt-1 text-xs">Depois de trocar, clique em Salvar modelo.</p>
        </Notice>
      )}
      <Field label="Cláusulas específicas do produto (cancelamento, alteração, reembolso)">
        <Textarea className="min-h-40 font-mono text-xs" value={sel.clauses} onChange={(e) => setSel({ ...sel, clauses: e.target.value })} />
      </Field>
    </>
  );
}

function EnableRecibo() {
  const { run, busy } = useAction();
  const router = useRouter();
  const [foro, setForo] = useState("");
  return (
    <Card className="mb-6 border-brand-200 p-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-64 flex-1">
          <p className="flex items-center gap-2 font-medium text-ink">
            <FileText className="h-4 w-4 text-brand-600" /> Novo modelo: Recibo + Contrato
          </p>
          <p className="mt-1 text-sm text-muted">
            Recibo detalhado (produtos, voos, passageiros e as formas de pagamento do cliente, sem mostrar como a agência paga o fornecedor) e contrato com cláusulas editáveis. Passa a valer para
            todos os produtos; contratos já emitidos não mudam e os modelos atuais ficam guardados.
          </p>
        </div>
        <Field label="Cidade do foro" className="w-56">
          <Input value={foro} placeholder="Ex.: Guarapuava/PR" onChange={(e) => setForo(e.target.value)} />
        </Field>
        <Button loading={busy} onClick={() => run(() => enableReciboContratoAction({ foroCidade: foro }), { onSuccess: () => router.refresh() })}>
          <Sparkles className="h-4 w-4" /> Usar Recibo + Contrato
        </Button>
      </div>
    </Card>
  );
}

export function TemplatesEditor({ templates, variables }: { templates: T[]; variables: { key: string; label: string; required?: boolean }[] }) {
  const [list, setList] = useState(templates);
  const [sel, setSel] = useState<T | null>(templates.find((t) => t.format === RECIBO && t.active) ?? templates[0] ?? null);
  const { run, busy } = useAction();
  const router = useRouter();
  const hasRecibo = list.some((t) => t.format === RECIBO);

  const blank: T = {
    id: null,
    name: "Novo modelo",
    productType: "OUTROS",
    format: "TEXTO",
    body: "CONTRATO DE PRESTAÇÃO DE SERVIÇOS\n\nCONTRATANTE: {{cliente.nome}}, {{cliente.identificacao}}\n\n{{clausulas}}",
    clauses: "",
    clauseList: [],
    settings: DEFAULT_SETTINGS,
    active: true,
    version: 0,
  };
  const recibo = sel?.format === RECIBO;
  const shownVars = recibo ? variables.filter((v) => RECIBO_VARS.has(v.key)) : variables;

  return (
    <>
      {list.length > 0 && !hasRecibo && <EnableRecibo />}
      <div className="grid gap-6 lg:grid-cols-[240px_1fr_240px]">
        <Card className="h-fit p-2">
          {list.map((t) => (
            <button key={t.id ?? "novo"} onClick={() => setSel(t)} className={cn("w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50", sel?.id === t.id && "bg-brand-50")}>
              <span className="block font-medium">{t.name}</span>
              <span className="flex flex-wrap items-center gap-1 text-xs text-muted">
                {t.format === RECIBO ? "Todos os produtos" : PRODUCT_TYPES.label(t.productType)} · v{t.version} {t.format === RECIBO && <Badge tone="blue">Recibo + Contrato</Badge>} {!t.active && <Badge>Inativo</Badge>}
              </span>
            </button>
          ))}
          <Button variant="ghost" size="sm" className="mt-1 w-full" onClick={() => setSel(blank)}>
            <Plus className="h-4 w-4" /> Novo modelo em texto
          </Button>
        </Card>
        {sel ? (
          <Card className="space-y-4 p-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Nome" className={recibo ? "sm:col-span-3" : "sm:col-span-2"}>
                <Input value={sel.name} onChange={(e) => setSel({ ...sel, name: e.target.value })} />
              </Field>
              {!recibo && (
                <Field label="Tipo de produto">
                  <Select value={sel.productType} onChange={(e) => setSel({ ...sel, productType: e.target.value })}>
                    {PRODUCT_TYPES.values.map((v) => (
                      <option key={v} value={v}>
                        {PRODUCT_TYPES.label(v)}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </div>
            {recibo ? <ReciboEditor sel={sel} setSel={setSel} /> : <TextEditor sel={sel} setSel={setSel} />}
            {!recibo && hasRecibo && (
              <p className="text-xs text-muted">Enquanto o modelo Recibo + Contrato estiver ativo, ele é o usado nas vendas; este modelo em texto fica guardado.</p>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={sel.active} onChange={(e) => setSel({ ...sel, active: e.target.checked })} /> Modelo ativo
            </label>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted">Salvar cria uma nova versão; contratos já emitidos não são alterados. Prévias abertas mudam ao clicar em “Atualizar prévia”.</p>
              <Button
                loading={busy}
                onClick={() =>
                  run(
                    () =>
                      saveTemplateAction(
                        sel.id,
                        recibo
                          ? { name: sel.name, productType: sel.productType, format: RECIBO, clauseList: sel.clauseList, settings: sel.settings, active: sel.active }
                          : { name: sel.name, productType: sel.productType, format: "TEXTO", body: sel.body, clauses: sel.clauses, active: sel.active },
                      ),
                    {
                      onSuccess: (t) => {
                        const saved = { ...sel, id: t.id, version: t.version };
                        setList((l) => (sel.id ? l.map((x) => (x.id === sel.id ? saved : x)) : [...l, saved]));
                        setSel(saved);
                      },
                    },
                  )
                }
              >
                Salvar modelo
              </Button>
            </div>
          </Card>
        ) : list.length === 0 ? (
          <Card className="space-y-3 p-8 text-center">
            <p className="font-medium text-ink">Nenhum modelo de contrato ainda</p>
            <p className="text-sm text-muted">Sem modelo, o contrato das vendas fica como “não gerado”. Carregue o modelo Recibo + Contrato (recibo detalhado + cláusulas editáveis) e revise o texto com o jurídico da agência.</p>
            <Button loading={busy} onClick={() => run(() => createSuggestedTemplatesAction(), { onSuccess: () => router.refresh() })}>
              <Sparkles className="h-4 w-4" /> Carregar modelo padrão
            </Button>
          </Card>
        ) : (
          <Card className="p-8 text-center text-sm text-muted">Selecione ou crie um modelo.</Card>
        )}
        <Card className="h-fit p-4">
          <h3 className="mb-2 text-sm font-semibold">Variáveis disponíveis</h3>
          <p className="mb-3 text-xs text-muted">Clique para copiar. As marcadas com * são obrigatórias para emitir.</p>
          <ul className="space-y-1">
            {shownVars.map((v) => (
              <li key={v.key}>
                <button className="w-full rounded px-1.5 py-1 text-left text-xs hover:bg-slate-50" onClick={() => navigator.clipboard?.writeText(`{{${v.key}}}`)}>
                  <code className="text-brand-700">{`{{${v.key}}}`}</code>
                  {v.required && <span className="text-danger">*</span>}
                  <span className="block text-muted">{v.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
