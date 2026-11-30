/**
 * IA de cada agência (leitura de prints e PDFs de reserva). Cada agência usa a PRÓPRIA chave, da Anthropic ou da
 * OpenAI: o custo das leituras fica na conta da agência. A chave fica criptografada (AES-256-GCM) e nunca volta
 * para o navegador; a tela só mostra o final dela.
 */
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { prisma } from "../db";
import { assertCan, type Ctx } from "../context";
import { AppError } from "../errors";
import { audit } from "../audit";
import { decryptSecret, encryptSecret } from "../secrets";

export const AI_PROVIDERS = { ANTHROPIC: "Anthropic (Claude)", OPENAI: "OpenAI (ChatGPT)" } as const;
export type AiProvider = keyof typeof AI_PROVIDERS;

/** Modelos padrão: os menores com leitura de imagem e PDF (mais baratos para a agência). */
export const AI_DEFAULT_MODEL: Record<AiProvider, string> = { ANTHROPIC: "claude-haiku-5-5", OPENAI: "gpt-5.4-mini" };

type Stored = { provider: AiProvider; keyEnc: string; keyHint: string; model: string | null; updatedAt: string; lastError: string | null; lastOkAt: string | null };

const settingKey = (companyId: string) => `ia.empresa.${companyId}`;

async function read(companyId: string): Promise<Stored | null> {
  const row = await prisma.platformSetting.findUnique({ where: { key: settingKey(companyId) } });
  if (!row) return null;
  try {
    const v = JSON.parse(row.value) as Stored;
    return v.keyEnc && v.provider in AI_PROVIDERS ? v : null;
  } catch {
    return null;
  }
}

async function write(companyId: string, v: Stored | null) {
  const key = settingKey(companyId);
  if (!v) return prisma.platformSetting.deleteMany({ where: { key } });
  const value = JSON.stringify(v);
  return prisma.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

/** Situação para a tela de configurações (sem a chave). */
export async function getAiConfig(ctx: Ctx) {
  assertCan(ctx, "settings.manage");
  const s = await read(ctx.companyId);
  return s
    ? { configured: true as const, provider: s.provider, keyHint: s.keyHint, model: s.model, defaultModel: AI_DEFAULT_MODEL[s.provider], updatedAt: s.updatedAt, lastError: s.lastError, lastOkAt: s.lastOkAt }
    : { configured: false as const };
}

/** Só diz se a leitura está ligada (para o vendedor ver o botão certo). */
export async function aiReady(companyId: string) {
  return !!(await read(companyId));
}

function looksLikeKey(provider: AiProvider, key: string) {
  return provider === "ANTHROPIC" ? /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key) : /^sk-[A-Za-z0-9_-]{20,}$/.test(key) && !key.startsWith("sk-ant-");
}

/** Confere a chave no provedor sem gastar leitura (lista os modelos da conta). */
async function checkKey(provider: AiProvider, key: string) {
  try {
    if (provider === "ANTHROPIC") await new Anthropic({ apiKey: key, authToken: null, maxRetries: 0, timeout: 15_000 }).models.list({ limit: 1 });
    else await new OpenAI({ apiKey: key, organization: null, project: null, maxRetries: 0, timeout: 15_000 }).models.list();
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof OpenAI.AuthenticationError) throw new AppError("A chave foi recusada pelo provedor. Confira se copiou a chave inteira e se ela está ativa.");
    if (e instanceof Anthropic.PermissionDeniedError || e instanceof OpenAI.PermissionDeniedError) throw new AppError("A chave não tem permissão de uso. Confira as permissões da chave na conta do provedor.");
    if (e instanceof Anthropic.APIError || e instanceof OpenAI.APIError) throw new AppError("Não foi possível conferir a chave agora (o provedor não respondeu). Tente de novo em alguns minutos.");
    throw e;
  }
}

export async function saveAiConfig(ctx: Ctx, input: { provider: string; key?: string | null; model?: string | null }) {
  assertCan(ctx, "settings.manage");
  if (!(input.provider in AI_PROVIDERS)) throw new AppError("Escolha a Anthropic ou a OpenAI.");
  const provider = input.provider as AiProvider;
  const current = await read(ctx.companyId);
  const model = input.model?.trim() || null;
  if (model && !/^[A-Za-z0-9._:-]{2,80}$/.test(model)) throw new AppError("Nome de modelo inválido.");
  const newKey = input.key?.trim() || "";
  if (!newKey && (!current || current.provider !== provider)) throw new AppError("Cole a chave da API da sua conta.");
  if (newKey) {
    if (!looksLikeKey(provider, newKey))
      throw new AppError(provider === "ANTHROPIC" ? "A chave da Anthropic começa com “sk-ant-”. Confira se escolheu o provedor certo." : "A chave da OpenAI começa com “sk-”. Confira se escolheu o provedor certo.");
    await checkKey(provider, newKey);
  }
  const keyEnc = newKey ? encryptSecret(newKey) : current!.keyEnc;
  const keyHint = newKey ? `…${newKey.slice(-4)}` : current!.keyHint;
  await write(ctx.companyId, { provider, keyEnc, keyHint, model, updatedAt: new Date().toISOString(), lastError: null, lastOkAt: current?.lastOkAt ?? null });
  await audit(prisma, ctx, "ia.configurada", "Company", ctx.companyId, { provider, model, keyChanged: !!newKey });
}

export async function removeAiConfig(ctx: Ctx) {
  assertCan(ctx, "settings.manage");
  await write(ctx.companyId, null);
  await audit(prisma, ctx, "ia.removida", "Company", ctx.companyId);
}

/** Chave e modelo da agência para fazer a leitura (uso interno do servidor). */
export async function aiCredentials(companyId: string) {
  const s = await read(companyId);
  if (!s) throw new AppError("A leitura por IA não está ativada nesta agência. O administrador pode colocar a chave da Anthropic ou da OpenAI em Configurações › Integrações.");
  let apiKey: string;
  try {
    apiKey = decryptSecret(s.keyEnc);
  } catch {
    throw new AppError("A chave da IA salva não pôde ser lida. O administrador precisa colar a chave de novo em Configurações › Integrações.");
  }
  return { provider: s.provider, apiKey, model: s.model || AI_DEFAULT_MODEL[s.provider] };
}

/** Guarda o resultado da última leitura (aparece na tela de configurações). */
export async function noteAiResult(companyId: string, error: string | null) {
  const s = await read(companyId);
  if (!s) return;
  await write(companyId, error ? { ...s, lastError: error.slice(0, 300) } : { ...s, lastError: null, lastOkAt: new Date().toISOString() });
}
