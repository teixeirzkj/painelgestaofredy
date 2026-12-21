/**
 * Checagem no código (sem banco): dentro de uma transação só se usa o `tx`. Procura, em src/, o `prisma` usado
 * dentro de um callback de $transaction ou de uma função que recebe `tx` — direto, ou numa função do MESMO arquivo
 * chamada dali (como o antigo nextNumber de viagem/excursão). No Worker isso pendura a requisição (ver src/server/db.ts).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const SRC = path.resolve(__dirname, "../src");

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : /\.tsx?$/.test(d.name) ? [path.join(dir, d.name)] : []));
}

const isFn = (n: ts.Node): n is ts.FunctionLikeDeclaration => ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n);

/** Primeiro uso de `prisma.<algo>` dentro do nó (inclusive $transaction aninhada). */
function prismaUse(node: ts.Node): ts.Node | null {
  let hit: ts.Node | null = null;
  (function visit(n: ts.Node) {
    if (hit) return;
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "prisma") hit = n;
    else ts.forEachChild(n, visit);
  })(node);
  return hit;
}

function findViolations(): string[] {
  const out: string[] = [];
  for (const file of files(SRC)) {
    const text = fs.readFileSync(file, "utf8");
    if (!text.includes("prisma")) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    const where = (n: ts.Node) => `${path.relative(SRC, file).replace(/\\/g, "/")}:${line(n)}`;
    // funções nomeadas do arquivo que usam o prisma direto
    const local = new Map<string, ts.Node>();
    (function collect(n: ts.Node) {
      if (ts.isFunctionDeclaration(n) && n.name) {
        const h = prismaUse(n);
        if (h) local.set(n.name.text, h);
      }
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isFn(n.initializer)) {
        const h = prismaUse(n.initializer);
        if (h) local.set(n.name.text, h);
      }
      ts.forEachChild(n, collect);
    })(sf);
    (function visit(n: ts.Node) {
      let body: ts.Node | null = null;
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "$transaction" && n.arguments[0] && isFn(n.arguments[0])) body = n.arguments[0];
      else if (isFn(n) && n.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === "tx")) body = n;
      if (body) {
        const h = prismaUse(body);
        if (h) out.push(`${where(h)}: prisma usado dentro da transação`);
        (function calls(c: ts.Node) {
          if (ts.isCallExpression(c) && ts.isIdentifier(c.expression) && local.has(c.expression.text))
            out.push(`${where(c)}: chama ${c.expression.text}(), que usa prisma (${where(local.get(c.expression.text)!)})`);
          ts.forEachChild(c, calls);
        })(body);
      }
      ts.forEachChild(n, visit);
    })(sf);
  }
  return [...new Set(out)];
}

describe("dentro de transação só o tx", () => {
  it("nenhum uso do prisma global dentro de $transaction ou de função que recebe tx", () => {
    expect(findViolations()).toEqual([]);
  });
});
