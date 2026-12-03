import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { prisma } from "./db";

/**
 * Armazenamento de arquivos (comprovantes, vouchers, faturas, logos, documentos).
 * - "disk" (padrão no desenvolvimento): ./storage/<companyId>/<uuid>
 * - "database": tabela StoredFile no PostgreSQL (era o padrão na Vercel)
 * - "r2" (Cloudflare Workers): bucket R2 privado ligado como FILES_BUCKET. Gravar arquivos grandes no
 *   Postgres a partir do Worker derrubava a conexão ("Connection terminated unexpectedly").
 * Defina STORAGE_DRIVER para forçar um deles. A leitura procura no R2, depois no banco (arquivos antigos
 * da Vercel) e por fim no disco, então nada antigo deixa de abrir.
 */
const ROOT = path.resolve(process.cwd(), "storage");
const driver = () => process.env.STORAGE_DRIVER ?? (process.env.VERCEL ? "database" : "disk");

type R2Like = {
  put(key: string, value: ArrayBuffer | Uint8Array): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
};

function bucket(): R2Like | null {
  try {
    const env = getCloudflareContext().env as unknown as { FILES_BUCKET?: R2Like };
    return env.FILES_BUCKET ?? null;
  } catch {
    return null;
  }
}

export async function saveFile(companyId: string, data: Buffer, ext: string): Promise<string> {
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 5);
  const key = `${companyId}/${randomUUID()}${safeExt ? "." + safeExt : ""}`;
  const d = driver();
  if (d === "r2") {
    const b = bucket();
    if (!b) throw new Error("Bucket R2 (FILES_BUCKET) não configurado.");
    await b.put(key, new Uint8Array(data));
    return key;
  }
  if (d === "database") {
    await prisma.storedFile.create({ data: { key, companyId, data: new Uint8Array(data), sizeBytes: data.length } });
    return key;
  }
  const full = resolveKey(key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, data);
  return key;
}

export async function readStoredFile(key: string): Promise<Buffer> {
  const b = bucket();
  if (b) {
    const obj = await b.get(key);
    if (obj) return Buffer.from(await obj.arrayBuffer());
  }
  const row = await prisma.storedFile.findUnique({ where: { key } });
  if (row) return Buffer.from(row.data);
  return readFile(resolveKey(key));
}

function resolveKey(key: string) {
  const full = path.resolve(ROOT, key);
  if (!full.startsWith(ROOT + path.sep)) throw new Error("Caminho inválido.");
  return full;
}
