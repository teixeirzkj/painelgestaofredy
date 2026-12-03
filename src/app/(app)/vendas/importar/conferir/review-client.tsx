"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Download, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button, Notice } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { createClientFromBookingAction, importFromMondeAction } from "@/app/actions";
import { formatDocument } from "@/lib/utils";

type Holder = { name: string; document: string | null; email: string | null; phone: string | null } | null;

/** Cliente da reserva sem cadastro: cadastra com os dados da operadora (ou escolhe no campo Cliente abaixo). */
export function ClientFromBooking({ source, externalId, holder }: { source: string; externalId: string; holder: Holder }) {
  const { run, busy } = useAction();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  async function create() {
    const r = await run(() => createClientFromBookingAction(source, externalId), { refresh: false });
    if (r.ok) {
      const next = new URLSearchParams(params.toString());
      next.set("cliente", r.data.id);
      router.replace(`${pathname}?${next.toString()}`);
    }
  }
  if (!holder)
    return (
      <Notice tone="amber" title="Cliente">
        A reserva não trouxe os dados do cliente: escolha ou cadastre no campo Cliente.
      </Notice>
    );
  return (
    <Notice tone="amber" title="Cliente da reserva sem cadastro">
      <p>
        <strong>{holder.name}</strong>
        {holder.document ? ` · ${formatDocument(holder.document)}` : ""}
        {holder.email ? ` · ${holder.email}` : ""}
        {holder.phone ? ` · ${holder.phone}` : ""}
      </p>
      <p className="mt-1">Nenhum cliente com esse CPF/CNPJ ou e-mail. Cadastre com os dados da reserva ou escolha outro cliente no campo Cliente.</p>
      <Button type="button" size="sm" className="mt-2" onClick={create} loading={busy}>
        {!busy && <UserPlus className="h-4 w-4" />} Cadastrar cliente com os dados da reserva
      </Button>
    </Notice>
  );
}

/** Atalho do Monde: grava a venda pela importação do Monde e abre a venda criada. */
export function MondeImportButton({ mondeId }: { mondeId: string }) {
  const { run, busy } = useAction();
  const router = useRouter();
  return (
    <Button
      type="button"
      loading={busy}
      onClick={() =>
        run(() => importFromMondeAction(mondeId), {
          refresh: false,
          success: false,
          onSuccess: (d) => {
            toast.success(d.created ? `Venda ${d.code} importada do Monde.` : `Esta venda já estava importada: ${d.code}.`);
            router.push(`/vendas/${d.saleId}`);
          },
        })
      }
    >
      {!busy && <Download className="h-4 w-4" />} Importar esta venda
    </Button>
  );
}
