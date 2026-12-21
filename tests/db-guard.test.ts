/**
 * Trava contra a "segunda conexão" (src/server/db.ts). No Worker há UMA conexão por requisição: usar o `prisma`
 * dentro de uma transação, em vez do `tx`, pendurava a requisição ("code had hung" + "Connection terminated
 * unexpectedly", V-2026-0904 em 21/12/2026). Agora isso é erro na hora, com a pilha de quem pediu.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { isConnectionLost, prisma, requestClient, SecondConnectionError, withTrail } from "@/server/db";
import { toResult } from "@/server/errors";

describe("trava contra segunda conexão dentro de transação", () => {
  afterEach(() => vi.restoreAllMocks());

  it("prisma global dentro de $transaction falha na hora (não espera a conexão)", async () => {
    const t0 = Date.now();
    await expect(prisma.$transaction(async () => prisma.company.count())).rejects.toBeInstanceOf(SecondConnectionError);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("$transaction dentro de $transaction também", async () => {
    await expect(prisma.$transaction(async () => prisma.$transaction(async (tx) => tx.company.count()))).rejects.toThrow(/Segunda conexão.*\$transaction/);
  });

  it("dentro de uma função chamada pela transação (como o nextNumber da viagem): a pilha mostra quem pediu", async () => {
    async function proximoNumero() {
      return prisma.trip.count();
    }
    const err = await prisma.$transaction(async () => proximoNumero()).catch((e: Error) => e);
    expect(err).toBeInstanceOf(SecondConnectionError);
    expect((err as Error).stack).toContain("proximoNumero");
  });

  it("pelo tx funciona; e depois da transação o prisma volta a funcionar", async () => {
    await expect(prisma.$transaction(async (tx) => tx.company.count())).resolves.toBeTypeOf("number");
    await expect(prisma.company.count()).resolves.toBeTypeOf("number");
    await expect(Promise.all([prisma.$transaction(async (tx) => tx.company.count()), prisma.company.count()])).resolves.toHaveLength(2);
  });

  it("conexão caída (V-2026-0880): a requisição troca de cliente em vez de esperar para sempre pela conexão morta", async () => {
    // cliente cuja conexão cai no meio da transação, como em produção ("Connection terminated unexpectedly");
    // a falha fica abaixo do withTrail (mais perto do banco), como o erro do driver
    let derruba = true;
    const caindo = (lost: () => void) =>
      withTrail(new PrismaClient(), lost).$extends({
        query: {
          async $allOperations({ operation, args, query }) {
            if (derruba && operation === "updateMany") throw new Error("Connection terminated unexpectedly");
            return query(args);
          },
        },
      }) as unknown as PrismaClient;
    const requisicao = {};
    const c1 = requestClient(requisicao, caindo);
    expect(requestClient(requisicao, caindo) === c1).toBe(true); // mesma requisição, mesmo cliente
    await expect(c1.company.count()).resolves.toBeTypeOf("number");
    await expect(c1.$transaction(async (tx) => tx.company.updateMany({ where: { id: "nenhuma" }, data: { name: "x" } }))).rejects.toThrow("Connection terminated unexpectedly");
    derruba = false;
    const c2 = requestClient(requisicao, caindo);
    expect(c2 === c1).toBe(false); // conexão nova para o resto da requisição (ex.: after() das automações)
    await expect(c2.company.count()).resolves.toBeTypeOf("number");
    expect(isConnectionLost(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isConnectionLost(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }))).toBe(false);
  });

  it("o log do erro inesperado traz a ação, o tempo, a mensagem da conexão e a última consulta", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await toResult(
      async () => {
        await prisma.company.count();
        throw new Error("Connection terminated unexpectedly");
      },
      undefined,
      "updateSaleAction",
    );
    expect(r).toEqual({ ok: false, error: "Erro inesperado. Tente novamente ou contate o suporte." });
    const line = String(log.mock.calls[0][0]);
    expect(line).toMatch(/^\[erro-inesperado\] acao=updateSaleAction ms=\d+ /);
    expect(line).toContain('"mensagem":"Connection terminated unexpectedly"');
    expect(line).toContain('"ultimaConsulta":"Company.count"');
  });
});
