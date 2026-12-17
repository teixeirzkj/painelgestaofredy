/** "Os dois" na tela da venda (call de 17/12): o campo digitado manda, o outro se preenche mas pode ser editado. */
import { describe, expect, it } from "vitest";
import { mixedAgencyPart, mixedGap, typeAgencyPart, typeClientDirect, type MixedSplit } from "@/lib/mixed-split";

const apply = (m: MixedSplit, p: Partial<MixedSplit>) => ({ ...m, ...p });

describe("pagamento misto: dois campos editáveis", () => {
  const start: MixedSplit = { chargeCents: 1342812, clientDirectCents: 0 };

  it("digitar o pago à agência preenche o pago direto (como antes)", () => {
    const m = apply(start, typeAgencyPart(start, 800000));
    expect(m.clientDirectCents).toBe(542812);
    expect(mixedAgencyPart(m)).toBe(800000);
    expect(mixedGap(m)).toBe(0);
  });

  it("depois dá para digitar o pago direto real sem o sistema desfazer: a diferença aparece", () => {
    let m = apply(start, typeAgencyPart(start, 800000));
    m = apply(m, typeClientDirect(m, 654000));
    expect(mixedAgencyPart(m)).toBe(800000); // o pago à agência digitado fica
    expect(m.clientDirectCents).toBe(654000);
    expect(mixedGap(m)).toBe(1342812 - 800000 - 654000); // sobram 111.188 → bloqueia ao salvar
  });

  it("digitar só o pago direto deixa o pago à agência automático", () => {
    const m = apply(start, typeClientDirect(start, 1338634 - 1000000));
    expect(mixedAgencyPart(m)).toBe(1342812 - 338634);
    expect(mixedGap(m)).toBe(0);
  });

  it("V-2026-0918: 314,00 à agência + 13.386,34 direto fecha com 13.700,34", () => {
    const s: MixedSplit = { chargeCents: 1370034, clientDirectCents: 0 };
    let m = apply(s, typeAgencyPart(s, 31400));
    expect(m.clientDirectCents).toBe(1338634);
    m = apply(m, typeClientDirect(m, 1338634));
    expect(mixedGap(m)).toBe(0);
  });
});
