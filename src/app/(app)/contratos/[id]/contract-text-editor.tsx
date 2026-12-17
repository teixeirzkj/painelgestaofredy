"use client";
/** Ajuste do texto só desta venda (cláusulas e observações), sem mudar o modelo da agência. */
import { useState } from "react";
import { PencilLine, Undo2 } from "lucide-react";
import { Button, Field, Notice, Textarea } from "@/components/ui";
import { ConfirmDialog, Modal } from "@/components/ui/client";
import { useAction } from "@/components/use-action";
import { ClausesEditor } from "@/components/contract-clauses-editor";
import { resetContractOverridesAction, saveContractOverridesAction } from "@/app/actions";
import type { ContractClause } from "@/lib/contract-doc";

export function ContractTextEditor({
  id,
  customized,
  initial,
  issued,
}: {
  id: string;
  customized: boolean;
  initial: { clauses: ContractClause[]; observacoes: string };
  /** já emitido (aguardando envio): ajustar volta para "em preparação" */
  issued: boolean;
}) {
  const { run, busy } = useAction();
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [clauses, setClauses] = useState(initial.clauses);
  const [obs, setObs] = useState(initial.observacoes);
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setClauses(initial.clauses.map((c) => ({ ...c })));
          setObs(initial.observacoes);
          setOpen(true);
        }}
      >
        <PencilLine className="h-4 w-4" /> Ajustar texto desta venda
      </Button>
      {customized && (
        <Button variant="ghost" onClick={() => setConfirmReset(true)}>
          <Undo2 className="h-4 w-4" /> Voltar ao modelo
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="xl"
        title="Ajustar o texto só desta venda"
        description="As mudanças valem só para este contrato. O modelo da agência (Contratos → Modelos) continua igual."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button loading={busy} onClick={() => run(() => saveContractOverridesAction(id, { clauses, observacoes: obs }), { onSuccess: () => setOpen(false) })}>
              Salvar ajuste
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {issued && (
            <Notice tone="amber" title="Contrato já emitido">
              Ao salvar, o contrato volta para “em preparação” e precisa ser emitido de novo.
            </Notice>
          )}
          <p className="text-xs text-muted">
            Pode usar as variáveis do modelo, como {"{{cliente.nome}}"}, {"{{multa_cancelamento}}"} e {"{{foro_cidade}}"}. O recibo (produtos, valores e formas de pagamento) sai dos dados da venda: para mudar, edite a venda.
          </p>
          <ClausesEditor value={clauses} onChange={setClauses} />
          <Field label="Observações deste contrato" hint="Saem no fim do contrato. Ex.: cortesias combinadas, assentos já marcados.">
            <Textarea className="min-h-20 text-[13px]" value={obs} onChange={(e) => setObs(e.target.value)} />
          </Field>
        </div>
      </Modal>
      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        danger={false}
        title="Voltar ao modelo da agência?"
        description="O ajuste feito só para esta venda é descartado e a prévia é refeita com o modelo da agência."
        confirmLabel="Voltar ao modelo"
        onConfirm={async () => {
          await run(() => resetContractOverridesAction(id), { onSuccess: () => setConfirmReset(false) });
        }}
      />
    </>
  );
}
