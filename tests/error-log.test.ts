/** Erro inesperado numa server action: o usuário vê a mensagem genérica; o log diz a ação e o código do erro, sem dados pessoais. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { AppError, errorTag, toResult } from "@/server/errors";

const GENERICA = "Erro inesperado. Tente novamente ou contate o suporte.";

describe("toResult: diagnóstico do erro inesperado", () => {
  afterEach(() => vi.restoreAllMocks());

  it("tempo da transação estourado (P2028): mensagem genérica e log com a ação e o código", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const e = new Prisma.PrismaClientKnownRequestError("Transaction API error: Transaction already closed", {
      code: "P2028",
      clientVersion: "6.19.3",
      meta: { modelName: "ContractTemplate", error: "Transaction already closed: ... The timeout for this transaction was 5000 ms, however 5043 ms passed" },
    });
    const r = await toResult(async () => Promise.reject(e), "ok", "updateSaleAction");
    expect(r).toEqual({ ok: false, error: GENERICA });
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("[erro-inesperado] acao=updateSaleAction");
    expect(line).toContain('"codigo":"P2028"');
    expect(line).toContain('"modelo":"ContractTemplate"');
    expect(line).toContain("5000 ms");
  });

  it("chave repetida (P2002): só nomes de campos, nunca os valores", () => {
    const e = new Prisma.PrismaClientKnownRequestError("Unique constraint failed on Maria Cliente 529.982.247-25", {
      code: "P2002",
      clientVersion: "6.19.3",
      meta: { modelName: "Receivable", target: ["companyId", "sourceKey"], driverAdapterError: { cause: { originalCode: "23505", kind: "UniqueConstraintViolation", originalMessage: "Maria Cliente 529.982.247-25" } } },
    });
    const tag = errorTag(e);
    expect(tag).toEqual({ tipo: "PrismaClientKnownRequestError", codigo: "P2002", modelo: "Receivable", campos: ["companyId", "sourceKey"], postgres: "23505", tipoPostgres: "UniqueConstraintViolation" });
    expect(JSON.stringify(tag)).not.toMatch(/Maria|529/);
  });

  it("erro comum (TypeError) também aparece com o tipo; AppError não vai para o log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await toResult(async () => { throw new TypeError("x is undefined"); }, undefined, "cancelSaleAction")).toEqual({ ok: false, error: GENERICA });
    expect(String(log.mock.calls[0][0])).toMatch(/^\[erro-inesperado\] acao=cancelSaleAction ms=\d+ \{"tipo":"TypeError"/);
    log.mockClear();
    expect(await toResult(async () => { throw new AppError("Venda cancelada não pode ser alterada."); })).toMatchObject({ ok: false, error: "Venda cancelada não pode ser alterada." });
    expect(log).not.toHaveBeenCalled();
  });
});
