"use client";
/** Lista editável de cláusulas (título + texto): reordenar, incluir e excluir. A numeração é automática. */
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button, Input, Textarea } from "@/components/ui";
import type { ContractClause } from "@/lib/contract-doc";

export function ClausesEditor({ value, onChange }: { value: ContractClause[]; onChange: (v: ContractClause[]) => void }) {
  const set = (i: number, patch: Partial<ContractClause>) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {value.map((c, i) => (
        <div key={i} className="rounded-xl border border-line bg-white p-3">
          <div className="flex items-center gap-2">
            <span className="w-7 shrink-0 text-right text-sm font-semibold text-muted">{i + 1}.</span>
            <Input value={c.title} placeholder="Título da cláusula" aria-label={`Título da cláusula ${i + 1}`} onChange={(e) => set(i, { title: e.target.value })} />
            <Button type="button" variant="ghost" size="sm" disabled={i === 0} onClick={() => move(i, -1)} title="Subir">
              <ArrowUp className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={i === value.length - 1} onClick={() => move(i, 1)} title="Descer">
              <ArrowDown className="h-4 w-4" />
            </Button>
            <Button type="button" variant="ghost" size="sm" className="text-danger" disabled={value.length <= 1} onClick={() => onChange(value.filter((_, j) => j !== i))} title="Excluir cláusula">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
          <Textarea className="mt-2 min-h-28 text-[13px] leading-relaxed" value={c.text} aria-label={`Texto da cláusula ${i + 1}`} onChange={(e) => set(i, { text: e.target.value })} />
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...value, { title: "Nova cláusula", text: "" }])}>
        <Plus className="h-4 w-4" /> Incluir cláusula
      </Button>
    </div>
  );
}
