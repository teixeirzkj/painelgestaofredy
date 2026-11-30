import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "@/server/db";
import { extractSaleFromFile } from "@/server/services/ai-extract";
import { encryptSecret } from "@/server/secrets";
import { makeCompany } from "./helpers";

/** Servidor falso que imita a Anthropic e a OpenAI: guarda o que recebeu e devolve uma reserva lida. */
const seen: { path: string; auth: string; body: Record<string, unknown> }[] = [];
const reading = {
  isTravelBooking: true,
  client: { name: "Elaine Teste", document: null, email: null, phone: null },
  destination: "Maceió - AL",
  tripStart: "2026-12-21",
  tripEnd: "2026-12-27",
  locator: "62D9F2",
  passengers: [{ name: "Elaine Teste", document: null, birthDate: null }],
  items: [{ productType: "PACOTE", description: "Hotel com café", supplierName: "Operadora X", priceReais: 12552.47, costReais: null, locator: null }],
  totalReais: 12552.47,
  paymentNotes: "10x no cartão",
  notes: null,
};
let server: http.Server;
let failWith: number | null = null;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", auth: String(req.headers["x-api-key"] ?? req.headers.authorization ?? ""), body: raw ? JSON.parse(raw) : {} });
      res.setHeader("content-type", "application/json");
      if (failWith) {
        res.statusCode = failWith;
        return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
      }
      const text = JSON.stringify(reading);
      if (req.url?.includes("/responses"))
        return res.end(
          JSON.stringify({
            id: "resp_1",
            object: "response",
            created_at: 1,
            status: "completed",
            model: "gpt-5.4-mini",
            output: [{ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }],
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
          }),
        );
      res.end(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_BASE_URL = url;
  process.env.OPENAI_BASE_URL = `${url}/v1`;
});
afterAll(() => {
  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.OPENAI_BASE_URL;
  server.close();
});

const store = (companyId: string, provider: "ANTHROPIC" | "OPENAI", key: string) =>
  prisma.platformSetting.upsert({
    where: { key: `ia.empresa.${companyId}` },
    create: { key: `ia.empresa.${companyId}`, value: JSON.stringify({ provider, keyEnc: encryptSecret(key), keyHint: "…", model: null, updatedAt: "", lastError: null, lastOkAt: null }) },
    update: { value: JSON.stringify({ provider, keyEnc: encryptSecret(key), keyHint: "…", model: null, updatedAt: "", lastError: null, lastOkAt: null }) },
  });

// PNG mínimo (só a assinatura importa para o serviço)
const png = { bytes: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), mimeType: "image/png", name: "print.png" };

describe("leitura do print com a chave da agência", () => {
  it("OpenAI: manda o print como imagem, com a chave da agência, e lê a resposta", async () => {
    const env = await makeCompany("Agência OpenAI");
    await store(env.company.id, "OPENAI", "sk-proj-chave-openai-da-agencia");
    seen.length = 0;
    const r = await extractSaleFromFile(env.seller, png);
    const call = seen.find((s) => s.path.includes("/responses"))!;
    expect(call.auth).toBe("Bearer sk-proj-chave-openai-da-agencia");
    expect(call.body.model).toBe("gpt-5.4-mini");
    const content = (call.body.input as { content: { type: string; image_url?: string }[] }[])[0].content;
    expect(content[0].type).toBe("input_image");
    expect(content[0].image_url).toMatch(/^data:image\/png;base64,/);
    expect((call.body.text as { format: { type: string; strict: boolean } }).format).toMatchObject({ type: "json_schema", strict: true });
    expect(r.items[0]).toMatchObject({ priceCents: 1255247, supplierId: env.supplier.id });
    expect(r.tripStart).toBe("2026-12-21");
  });

  it("Anthropic: manda o print como imagem, com a chave da agência, e lê a resposta", async () => {
    const env = await makeCompany("Agência Anthropic");
    await store(env.company.id, "ANTHROPIC", "sk-ant-api03-chave-anthropic-da-agencia");
    seen.length = 0;
    const r = await extractSaleFromFile(env.seller, png);
    const call = seen.find((s) => s.path.includes("/messages"))!;
    expect(call.auth).toBe("Bearer sk-ant-api03-chave-anthropic-da-agencia");
    expect(call.body.model).toBe("claude-haiku-5-5");
    const content = (call.body.messages as { content: { type: string; source?: { type: string; media_type: string } }[] }[])[0].content;
    expect(content[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png" } });
    expect(r.passengers[0].name).toBe("Elaine Teste");
    expect(r.totalCents).toBe(1255247);
  });

  it("chave recusada: aviso claro e registro para o administrador", async () => {
    const env = await makeCompany("Agência Chave Ruim");
    await store(env.company.id, "OPENAI", "sk-proj-chave-vencida");
    failWith = 401;
    try {
      await expect(extractSaleFromFile(env.seller, png)).rejects.toThrow(/chave da OpenAI foi recusada/);
    } finally {
      failWith = null;
    }
    const row = await prisma.platformSetting.findUnique({ where: { key: `ia.empresa.${env.company.id}` } });
    expect(JSON.parse(row!.value).lastError).toMatch(/recusada/);
  });
});
