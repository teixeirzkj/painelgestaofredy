/** Agência nova: modelos de contrato sugeridos destravam os contratos "não gerados". */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { createSale } from "@/server/services/sales";
import { createSuggestedTemplates, ensureCurrentPreview } from "@/server/services/contracts";
import { makeCompany, exampleSale } from "./helpers";

describe("modelos de contrato sugeridos", () => {
  let env: Awaited<ReturnType<typeof makeCompany>>;
  beforeAll(async () => {
    env = await makeCompany("Modelos");
  });

  it("cria o modelo Recibo + Contrato, atualiza o contrato parado e não duplica", async () => {
    const s = await createSale(env.admin, exampleSale(env.client.id, env.supplier.id));
    expect((await prisma.contract.findFirstOrThrow({ where: { saleId: s.id } })).status).toBe("NAO_GERADO");
    const r = await createSuggestedTemplates(env.admin);
    expect(r.created).toBe(1);
    // a prévia é refeita ao abrir a venda/contrato (não na ativação)
    await ensureCurrentPreview(env.admin, s.id, "sale");
    const c = await prisma.contract.findFirstOrThrow({ where: { saleId: s.id } });
    expect(c.status).toBe("EM_PREPARACAO");
    expect(c.content).toContain(env.client.name);
    expect(c.documentJson).toBeTruthy(); // formato novo: recibo + contrato
    await expect(createSuggestedTemplates(env.admin)).rejects.toThrow(/já tem modelos/);
    expect(await prisma.contractTemplate.count({ where: { companyId: env.company.id } })).toBe(1);
  });

  it("vendedor não pode criar modelos", async () => {
    await expect(createSuggestedTemplates(env.seller)).rejects.toThrow();
  });
});
