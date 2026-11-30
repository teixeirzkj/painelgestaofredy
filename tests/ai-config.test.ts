import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { aiCredentials, getAiConfig, removeAiConfig, saveAiConfig } from "@/server/services/ai-config";
import { encryptSecret } from "@/server/secrets";
import { makeCompany } from "./helpers";

let env: Awaited<ReturnType<typeof makeCompany>>;
let other: Awaited<ReturnType<typeof makeCompany>>;

/** Grava a configuração direto (sem conferir a chave no provedor, que exigiria internet). */
const store = (companyId: string, provider: "ANTHROPIC" | "OPENAI", key: string, model: string | null = null) =>
  prisma.platformSetting.create({
    data: { key: `ia.empresa.${companyId}`, value: JSON.stringify({ provider, keyEnc: encryptSecret(key), keyHint: `…${key.slice(-4)}`, model, updatedAt: new Date().toISOString(), lastError: null, lastOkAt: null }) },
  });

beforeAll(async () => {
  env = await makeCompany("Agência IA");
  other = await makeCompany("Outra Agência IA");
});

describe("IA com a chave de cada agência", () => {
  it("sem chave: a leitura avisa onde configurar", async () => {
    await expect(aiCredentials(env.company.id)).rejects.toThrow(/Configurações › Integrações/);
    expect(await getAiConfig(env.admin)).toEqual({ configured: false });
  });

  it("recusa chave com o prefixo do outro provedor antes de chamar a internet", async () => {
    await expect(saveAiConfig(env.admin, { provider: "ANTHROPIC", key: "sk-proj-abcdefghijklmnopqrstuvwxyz123456" })).rejects.toThrow(/sk-ant-/);
    await expect(saveAiConfig(env.admin, { provider: "OPENAI", key: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz" })).rejects.toThrow(/OpenAI/);
    await expect(saveAiConfig(env.admin, { provider: "OUTRO", key: "x" })).rejects.toThrow(/Anthropic ou a OpenAI/);
    await expect(saveAiConfig(env.admin, { provider: "OPENAI", key: "" })).rejects.toThrow(/Cole a chave/);
  });

  it("só o administrador configura", async () => {
    await expect(saveAiConfig(env.seller, { provider: "OPENAI", key: "sk-proj-abcdefghijklmnopqrstuvwxyz123456" })).rejects.toThrow();
    await expect(getAiConfig(env.seller)).rejects.toThrow();
  });

  it("cada agência usa a própria chave; a tela não recebe a chave", async () => {
    await store(env.company.id, "OPENAI", "sk-proj-chave-da-agencia-1-AAAA");
    await store(other.company.id, "ANTHROPIC", "sk-ant-api03-chave-da-agencia-2-BBBB", "claude-sonnet-5-5");
    expect(await aiCredentials(env.company.id)).toEqual({ provider: "OPENAI", apiKey: "sk-proj-chave-da-agencia-1-AAAA", model: "gpt-5.4-mini" });
    expect(await aiCredentials(other.company.id)).toEqual({ provider: "ANTHROPIC", apiKey: "sk-ant-api03-chave-da-agencia-2-BBBB", model: "claude-sonnet-5-5" });
    const view = await getAiConfig(env.admin);
    expect(view).toMatchObject({ configured: true, provider: "OPENAI", keyHint: "…AAAA", model: null, defaultModel: "gpt-5.4-mini" });
    expect(JSON.stringify(view)).not.toContain("chave-da-agencia");
    // no banco a chave fica criptografada
    const row = await prisma.platformSetting.findUnique({ where: { key: `ia.empresa.${env.company.id}` } });
    expect(row!.value).not.toContain("chave-da-agencia");
  });

  it("trocar de provedor exige a chave nova", async () => {
    await expect(saveAiConfig(env.admin, { provider: "ANTHROPIC", key: "" })).rejects.toThrow(/Cole a chave/);
  });

  it("desligar apaga a chave", async () => {
    await removeAiConfig(env.admin);
    await expect(aiCredentials(env.company.id)).rejects.toThrow(/não está ativada/);
    expect((await aiCredentials(other.company.id)).provider).toBe("ANTHROPIC");
  });
});
