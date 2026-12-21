import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaClient, Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { registerErrorDiagnostics } from "./errors";

/**
 * Cliente do banco.
 * - Node (desenvolvimento, Vercel): um cliente único, reaproveitado entre requisições.
 * - Cloudflare Workers: o Worker não deixa uma conexão aberta numa requisição ser usada por outra
 *   ("Cannot perform I/O on behalf of a different request"). Por isso cria um cliente por requisição,
 *   com o driver `pg` (adaptador @prisma/adapter-pg), guardado enquanto aquela requisição existir.
 *   O build da Cloudflare gera o Prisma com engineType "client" (scripts/cf-build.mjs).
 */
const isWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

/**
 * Trava contra a "segunda conexão". No Worker cada requisição tem UMA conexão (max: 1): usar o `prisma` daqui de
 * dentro de uma transação (em vez do `tx`), ou abrir outra $transaction dentro dela, espera para sempre pela conexão
 * presa na própria transação; o runtime cancela a requisição ("code had hung") e o usuário vê "Erro inesperado".
 * Aqui isso vira erro NA HORA, com a pilha de quem pediu (em todo ambiente, inclusive nos testes).
 */
export class SecondConnectionError extends Error {
  constructor(what: string) {
    super(`Segunda conexão pedida com uma transação aberta: prisma.${what} dentro de $transaction (use o tx).`);
    this.name = "SecondConnectionError";
  }
}
const txScope = new AsyncLocalStorage<true>();

/**
 * A conexão com o banco caiu (o driver `pg` joga um Error comum, sem código). Quando isso acontece dentro de uma
 * transação, o Prisma tenta o ROLLBACK, que falha, e por isso nunca devolve a conexão ao pool: com max: 1, a
 * consulta seguinte da mesma requisição (ex.: o after() que entrega as automações) esperava para sempre e o Worker
 * cancelava tudo ("code had hung"). Ver tests/db-guard.test.ts.
 */
export function isConnectionLost(e: unknown): boolean {
  if (!e || typeof e !== "object" || (e as { code?: unknown }).code) return false;
  return /Connection terminated|not queryable|Network connection lost|socket hang up|ECONNRESET|timeout exceeded when trying to connect/i.test(String((e as Error).message));
}

/** Rastro das consultas de um cliente, para o log do erro inesperado (sem dados: modelo.operação, quantas, tamanho). */
type Trail = { last: string; lastArgs: unknown; count: number; lost: () => void };
const trails = new WeakMap<object, Trail>();

export function withTrail(client: PrismaClient, lost: () => void = () => {}): PrismaClient {
  const trail: Trail = { last: "", lastArgs: undefined, count: 0, lost };
  const extended = client.$extends({
    query: {
      async $allOperations({ model, operation, args, query }) {
        trail.last = `${model ?? "$"}.${operation}`;
        trail.lastArgs = args;
        trail.count++;
        try {
          return await query(args);
        } catch (e) {
          if (isConnectionLost(e)) trail.lost();
          throw e;
        }
      },
    },
  }) as unknown as PrismaClient;
  trails.set(extended, trail);
  return extended;
}

/** Primeira linha da mensagem de um erro do driver (sem dados: são mensagens de conexão). */
const firstLine = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200);

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function nodeClient(): PrismaClient {
  return (globalForPrisma.prisma ??= withTrail(new PrismaClient()));
}

const perRequest = new WeakMap<object, { client: PrismaClient; lost: boolean }>();

/**
 * Cliente da requisição `scope`. `create` recebe o aviso de "conexão caiu" (ligado pelo withTrail): depois dele a
 * requisição ganha um cliente novo (conexão nova) em vez de ficar presa na conexão morta. Exportado para os testes.
 */
export function requestClient(scope: object, create: (lost: () => void) => PrismaClient): PrismaClient {
  let entry = perRequest.get(scope);
  if (!entry || entry.lost) {
    const fresh = { client: null as unknown as PrismaClient, lost: false };
    fresh.client = create(() => {
      fresh.lost = true;
    });
    perRequest.set(scope, fresh);
    entry = fresh;
  }
  return entry.client;
}

function workersClient(): PrismaClient {
  return requestClient(getCloudflareContext().ctx as object, (lost) => {
    const connectionString = (process.env.DATABASE_URL ?? "").replace(/([?&])(pgbouncer|connection_limit)=[^&]*&?/g, "$1").replace(/[?&]$/, "");
    const adapter = new PrismaPg(
      // connectionTimeoutMillis: esperar (ou abrir) uma conexão tem limite; sem ele uma espera sem fim deixa a
      // requisição "pendurada" sem erro nenhum no log.
      { connectionString, max: 1, connectionTimeoutMillis: 10_000 },
      {
        onConnectionError: (e) => console.error(`[pg] a conexão em uso caiu: ${firstLine(e)}`),
        onPoolError: (e) => console.error(`[pg] a conexão parada no pool caiu: ${firstLine(e)}`),
      },
    );
    return withTrail(new PrismaClient({ adapter }), lost);
  });
}

function current(): PrismaClient {
  return isWorkers ? workersClient() : nodeClient();
}

function argsSize(args: unknown): number | undefined {
  try {
    return args === undefined ? undefined : JSON.stringify(args).length;
  } catch {
    return undefined;
  }
}

registerErrorDiagnostics(() => {
  try {
    const t = trails.get(current());
    return t && { ultimaConsulta: t.last || undefined, tamanhoUltima: argsSize(t.lastArgs), consultas: t.count };
  } catch {
    return undefined;
  }
});

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    if (txScope.getStore()) throw new SecondConnectionError(String(prop));
    const client = current();
    if (prop === "$transaction")
      return (arg: unknown, opts?: unknown) => {
        const run = (a: unknown) => (client.$transaction as (a: unknown, o?: unknown) => Promise<unknown>).call(client, a, opts);
        const p = typeof arg === "function" ? run((tx: unknown) => txScope.run(true, () => (arg as (tx: unknown) => unknown)(tx))) : run(arg);
        // conexão caída no BEGIN/COMMIT (fora de uma consulta): a requisição também troca de cliente
        return p.catch((e: unknown) => {
          if (isConnectionLost(e)) trails.get(client)?.lost();
          throw e;
        });
      };
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});

export type Tx = Prisma.TransactionClient;
export { Prisma };
