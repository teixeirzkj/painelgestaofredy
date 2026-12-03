"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronDown, CircleAlert, KeyRound, PlugZap } from "lucide-react";
import { toast } from "sonner";
import { Badge, Button, Card, CardHeader, Field, Input, Notice, Select } from "@/components/ui";
import { PasswordInput } from "@/components/ui/client";
import { useAction } from "@/components/use-action";
import { removeOperatorConnectionAction, saveOperatorConnectionAction, testOperatorConnectionAction } from "@/app/actions";
import { CredentialRequest } from "../../vendas/importar/import-client";
import type { listOperatorConnections } from "@/server/services/operator-import";

type Operator = Awaited<ReturnType<typeof listOperatorConnections>>[number];
type Supplier = { id: string; name: string; category?: string };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");

/** Credenciais por operadora para importar reservas direto (somente administrador). */
export function OperatorsPanel({ operators, suppliers }: { operators: Operator[]; suppliers: Supplier[] }) {
  return (
    <Card className="mt-6" id="operadoras">
      <CardHeader
        title="Importação de reservas das operadoras"
        icon={PlugZap}
        description="Credencial de cada operadora para o “Importar da operadora” em Vendas. As senhas ficam criptografadas e não aparecem de novo na tela. Sem credencial, use o atalho pelo Monde."
      />
      <div className="divide-y divide-line">
        {operators.map((op) => (
          <OperatorRow key={op.key} op={op} suppliers={suppliers} />
        ))}
      </div>
    </Card>
  );
}

function OperatorRow({ op, suppliers }: { op: Operator; suppliers: Supplier[] }) {
  const { run, busy } = useAction();
  const c = op.connection;
  const [open, setOpen] = useState(false);
  const [connector, setConnector] = useState<string>(c?.connector ?? op.connectors[0].kind);
  const info = op.connectors.find((k) => k.kind === connector) ?? op.connectors[0];
  const sameConnector = c?.connector === connector;
  const [config, setConfig] = useState<Record<string, string>>(() => ({ ...op.defaults, ...(c?.config ?? {}) }) as Record<string, string>);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [supplierId, setSupplierId] = useState(c?.supplierId ?? "");
  const router = useRouter();
  const [showRequest, setShowRequest] = useState(false); // 5 e-mails abertos deixavam a página enorme

  const status = !c ? (
    <Badge tone="gray">Não configurada</Badge>
  ) : c.status === "OK" ? (
    <Badge tone="green" dot>Conexão conferida</Badge>
  ) : c.status === "ERRO" ? (
    <Badge tone="red" dot>Erro no teste</Badge>
  ) : (
    <Badge tone="amber">Salva, não testada</Badge>
  );

  async function save() {
    const r = await run(() => saveOperatorConnectionAction({ operatorKey: op.key, connector, config, secrets, supplierId: supplierId || null, createSupplier: !supplierId }));
    if (r.ok) {
      setSecrets({});
      setOpen(false);
    }
  }
  async function test() {
    const r = await run(() => testOperatorConnectionAction(op.key), { success: false });
    if (r.ok) toast.success(r.data.detail);
    else router.refresh(); // o erro do teste fica gravado: mostra o selo "Erro no teste" e a mensagem na linha
  }
  async function remove() {
    if (!confirm(`Remover a conexão com a ${op.label}? A senha salva será apagada.`)) return;
    await run(() => removeOperatorConnectionAction(op.key));
  }

  return (
    <div className="space-y-3 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-medium text-ink">{op.label}</p>
          <p className="text-xs text-muted">
            {c ? `${op.connectors.find((k) => k.kind === c.connector)?.label ?? c.connector}${c.supplierName ? ` · fatura: ${c.supplierName}` : ""}` : `Conecta por: ${op.connectors.map((k) => k.label).join(" ou ")}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status}
          {c && (
            <Button type="button" size="sm" variant="secondary" onClick={test} loading={busy}>
              Testar conexão
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen((v) => !v)}>
            {c ? "Editar" : "Configurar"} <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
          </Button>
        </div>
      </div>

      {c?.lastError && (
        <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {c.lastError} {c.lastTestAt ? `(${when(c.lastTestAt)})` : ""}
        </p>
      )}
      {c?.status === "OK" && c.lastTestAt && (
        <p className="flex items-center gap-2 text-sm text-emerald-700">
          <CheckCircle2 className="h-4 w-4" /> Conferida em {when(c.lastTestAt)}.
        </p>
      )}

      {open && (
        <div className="space-y-4 rounded-xl border border-line bg-slate-50/50 p-4">
          {op.connectors.length > 1 && (
            <Field label="Como a operadora se conecta" hint="Pergunte à operadora qual integração de backoffice ela libera.">
              <Select value={connector} onChange={(e) => setConnector(e.target.value)}>
                {op.connectors.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.label}
                    {k.ready ? "" : " (aguardando documentação)"}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {!info.ready && <Notice tone="amber">{info.pendingNote} Dá para salvar a credencial agora.</Notice>}
          {info.ready && info.pendingNote && <p className="text-xs text-muted">{info.pendingNote}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            {info.fields.map((f) =>
              f.secret ? (
                <Field key={f.key} label={f.label} hint={sameConnector && c?.hasSecrets ? `Senha ${c.secretHint ?? "salva"}. Deixe vazio para manter.` : f.hint}>
                  <PasswordInput autoComplete="new-password" spellCheck={false} value={secrets[f.key] ?? ""} onChange={(e) => setSecrets((s) => ({ ...s, [f.key]: e.target.value }))} placeholder={sameConnector && c?.hasSecrets ? "••••••••" : ""} />
                </Field>
              ) : (
                <Field key={f.key} label={`${f.label}${f.required ? "" : " (opcional)"}`} hint={f.hint}>
                  <Input value={config[f.key] ?? ""} onChange={(e) => setConfig((s) => ({ ...s, [f.key]: e.target.value }))} placeholder={f.placeholder} spellCheck={false} autoComplete="off" />
                </Field>
              ),
            )}
            <Field label="Fornecedor que fatura" hint="Conta a pagar, over e fatura vão para este cadastro. Vazio: cria o fornecedor com o nome da operadora.">
              <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                <option value="">Criar “{op.label}” no cadastro</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={save} loading={busy}>
              {!busy && <KeyRound className="h-4 w-4" />} Salvar
            </Button>
            {c && (
              <Button type="button" variant="ghost" onClick={remove} disabled={busy}>
                Remover conexão
              </Button>
            )}
          </div>
        </div>
      )}

      <div>
        <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => setShowRequest((v) => !v)}>
          {showRequest ? "Esconder" : "Ver"} como pedir a credencial à {op.label}
        </button>
        {showRequest && (
          <div className="mt-2">
            <CredentialRequest request={op.request} />
          </div>
        )}
      </div>
    </div>
  );
}
