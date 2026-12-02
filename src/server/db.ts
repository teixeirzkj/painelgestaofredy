import { PrismaClient, Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Cliente do banco.
 * - Node (desenvolvimento, Vercel): um cliente único, reaproveitado entre requisições.
 * - Cloudflare Workers: o Worker não deixa uma conexão aberta numa requisição ser usada por outra
 *   ("Cannot perform I/O on behalf of a different request"). Por isso cria um cliente por requisição,
 *   com o driver `pg` (adaptador @prisma/adapter-pg), guardado enquanto aquela requisição existir.
 *   O build da Cloudflare gera o Prisma com engineType "client" (scripts/cf-build.mjs).
 */
const isWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function nodeClient(): PrismaClient {
  return (globalForPrisma.prisma ??= new PrismaClient());
}

const perRequest = new WeakMap<object, PrismaClient>();

function workersClient(): PrismaClient {
  const scope = getCloudflareContext().ctx as object;
  let client = perRequest.get(scope);
  if (!client) {
    const connectionString = (process.env.DATABASE_URL ?? "").replace(/([?&])(pgbouncer|connection_limit)=[^&]*&?/g, "$1").replace(/[?&]$/, "");
    client = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 1 }) });
    perRequest.set(scope, client);
  }
  return client;
}

function current(): PrismaClient {
  return isWorkers ? workersClient() : nodeClient();
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = current();
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export type Tx = Prisma.TransactionClient;
export { Prisma };
