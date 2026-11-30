"use client";
import { useActionState, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { loginAction } from "@/app/actions";
import { Button, Field, Input } from "@/components/ui";
import { PasswordInput } from "@/components/ui/client";

/** Aberta dentro de outro site (ex.: "Apps" do Frédy/WTS)? Lá só a venda rápida funciona. */
function useInFrame() {
  const [inFrame, setInFrame] = useState(false);
  useEffect(() => {
    try {
      setInFrame(window.self !== window.top);
    } catch {
      setInFrame(true); // o navegador bloqueia ler o site de fora: está embutida
    }
  }, []);
  return inFrame;
}

export function LoginForm({ next }: { next?: string }) {
  const [state, formAction, pending] = useActionState(loginAction, {});
  const inFrame = useInFrame();
  const wantsManagement = inFrame && !(next ?? "").startsWith("/balcao");
  return (
    <form action={formAction} className="mt-6 space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      {inFrame && <input type="hidden" name="embedded" value="1" />}
      {wantsManagement && (
        <div className="rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-xs text-brand-900">
          <p>
            Dentro do Frédy abre a <strong>venda rápida</strong>. A gestão completa (painel, relatórios, vendas) abre em uma aba própria do navegador.
          </p>
          <a href={next && next !== "/login" ? next : "/"} target="_blank" rel="noopener" className="mt-1 inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
            Abrir a gestão completa em nova aba <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}
      <Field label="E-mail">
        <Input name="email" type="email" autoComplete="email" required autoFocus />
      </Field>
      <Field label="Senha">
        <PasswordInput name="password" autoComplete="current-password" required />
      </Field>
      {state?.error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-danger">{state.error}</p>}
      <Button type="submit" className="w-full" size="lg" loading={pending}>
        Entrar
      </Button>
    </form>
  );
}
