/**
 * Banco de teste nas condições do Cloudflare Worker: UMA conexão só (PrismaPg com max: 1, ver src/server/db.ts)
 * e uma latência por consulta que o teste liga quando quer (Worker -> Supabase).
 * Importe ANTES de qualquer módulo que use "@/server/db": o cliente daqui passa a ser o `prisma` do sistema.
 */
import { PrismaClient } from "@prisma/client";

/** latencyMs: espera por consulta. maior: a consulta com mais dados enviados (tamanho do JSON dos argumentos). */
export const workerDb = { latencyMs: 0, maior: { op: "", bytes: 0 } };

const base = new PrismaClient({ datasourceUrl: `${process.env.DATABASE_URL}?connection_limit=1` });
const client = base.$extends({
  query: {
    async $allOperations({ model, operation, args, query }) {
      const bytes = JSON.stringify(args ?? {}).length;
      if (bytes > workerDb.maior.bytes) workerDb.maior = { op: `${model}.${operation}`, bytes };
      if (workerDb.latencyMs) await new Promise((r) => setTimeout(r, workerDb.latencyMs));
      return query(args);
    },
  },
});
(globalThis as unknown as { prisma?: unknown }).prisma = client;
