"use client";
import { useState } from "react";
import { CheckCircle2, CircleAlert, ExternalLink, KeyRound, Sparkles } from "lucide-react";
import { Badge, Button, Card, CardHeader, Field, Input, Select } from "@/components/ui";
import { PasswordInput } from "@/components/ui/client";
import { useAction } from "@/components/use-action";
import { removeAiConfigAction, saveAiConfigAction } from "@/app/actions";

type Provider = "ANTHROPIC" | "OPENAI";
export type AiConfigView =
  | { configured: false }
  | { configured: true; provider: Provider; keyHint: string; model: string | null; defaultModel: string; updatedAt: string; lastError: string | null; lastOkAt: string | null };

const INFO: Record<Provider, { label: string; prefix: string; keysUrl: string; billingUrl: string; defaultModel: string }> = {
  ANTHROPIC: { label: "Anthropic (Claude)", prefix: "sk-ant-…", keysUrl: "https://console.anthropic.com/settings/keys", billingUrl: "https://console.anthropic.com/settings/billing", defaultModel: "claude-haiku-5-5" },
  OPENAI: { label: "OpenAI (ChatGPT)", prefix: "sk-…", keysUrl: "https://platform.openai.com/api-keys", billingUrl: "https://platform.openai.com/settings/organization/billing", defaultModel: "gpt-5.4-mini" },
};

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");

/** IA da agência: cada agência cola a própria chave (Anthropic ou OpenAI) e paga as leituras na própria conta. */
export function AiConfigPanel({ config }: { config: AiConfigView }) {
  const { run, busy: pending } = useAction();
  const [editing, setEditing] = useState(!config.configured);
  const [provider, setProvider] = useState<Provider>(config.configured ? config.provider : "ANTHROPIC");
  const [key, setKey] = useState("");
  const [model, setModel] = useState(config.configured ? config.model ?? "" : "");
  const info = INFO[provider];
  const switching = config.configured && provider !== config.provider;

  async function save() {
    const r = await run(() => saveAiConfigAction({ provider, key: key || null, model: model || null }));
    if (r?.ok) {
      setKey("");
      setEditing(false);
    }
  }
  async function remove() {
    if (!confirm("Desligar a leitura por IA? A chave salva será apagada.")) return;
    const r = await run(() => removeAiConfigAction());
    if (r?.ok) {
      setEditing(true);
    }
  }

  return (
    <Card className="mt-6">
      <CardHeader
        title="IA para ler prints e PDFs de reserva"
        icon={Sparkles}
        description="Usada no “Preencher pelo print da reserva” da nova venda. A agência usa a própria chave da Anthropic ou da OpenAI, e o custo de cada leitura sai da conta da agência no provedor."
        action={config.configured ? <Badge tone="green" dot>Ativada</Badge> : <Badge tone="gray">Desligada</Badge>}
      />
      <div className="space-y-4 px-5 pb-5">
        {config.configured && !editing && (
          <>
            <div className="grid gap-3 rounded-xl border border-line bg-slate-50/60 p-4 text-sm sm:grid-cols-3">
              <div>
                <p className="text-xs text-muted">Provedor</p>
                <p className="font-medium text-ink">{INFO[config.provider].label}</p>
              </div>
              <div>
                <p className="text-xs text-muted">Chave</p>
                <p className="flex items-center gap-1.5 font-medium text-ink">
                  <KeyRound className="h-3.5 w-3.5 text-muted" /> {config.keyHint}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted">Modelo</p>
                <p className="font-medium text-ink">{config.model || `${config.defaultModel} (padrão)`}</p>
              </div>
            </div>
            {config.lastError ? (
              <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> Última leitura com problema: {config.lastError}
              </p>
            ) : config.lastOkAt ? (
              <p className="flex items-center gap-2 text-sm text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> Última leitura funcionou em {when(config.lastOkAt)}.
              </p>
            ) : (
              <p className="text-sm text-muted">Chave conferida. Ainda não houve leitura.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
                Trocar chave ou provedor
              </Button>
              <Button type="button" variant="ghost" onClick={remove} disabled={pending}>
                Desligar
              </Button>
            </div>
          </>
        )}

        {editing && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Provedor de IA">
                <Select value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
                  <option value="ANTHROPIC">{INFO.ANTHROPIC.label}</option>
                  <option value="OPENAI">{INFO.OPENAI.label}</option>
                </Select>
              </Field>
              <Field
                label="Chave da API (da conta da agência)"
                hint={
                  <>
                    Começa com <code>{info.prefix}</code>.{" "}
                    <a href={info.keysUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-brand-700 hover:underline">
                      Criar chave <ExternalLink className="h-3 w-3" />
                    </a>
                    {config.configured && !switching ? " Deixe vazio para manter a chave atual." : ""}
                  </>
                }
              >
                <PasswordInput autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder={config.configured && !switching ? config.keyHint : info.prefix} />
              </Field>
              <Field label="Modelo (opcional)" hint={`Vazio usa o padrão: ${info.defaultModel}, o mais barato com leitura de imagem e PDF.`}>
                <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder={info.defaultModel} spellCheck={false} />
              </Field>
            </div>
            <ul className="space-y-1 rounded-lg bg-slate-50 px-4 py-3 text-xs text-slate-600">
              <li>• A chave é conferida no provedor ao salvar, fica guardada criptografada e não aparece de novo na tela.</li>
              <li>
                • A conta precisa ter crédito.{" "}
                <a href={info.billingUrl} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">
                  Ver saldo da conta
                </a>
                . Cada leitura de print custa poucos centavos.
              </li>
              <li>• Para trocar de provedor, escolha o outro e cole a chave dele.</li>
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={save} disabled={pending || (!key.trim() && (!config.configured || switching))}>
                {pending ? "Conferindo a chave…" : "Salvar e conferir"}
              </Button>
              {config.configured && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setEditing(false);
                    setKey("");
                    setProvider(config.provider);
                    setModel(config.model ?? "");
                  }}
                >
                  Cancelar
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
