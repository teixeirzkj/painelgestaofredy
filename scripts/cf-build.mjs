// Build para a Cloudflare (OpenNext). O schema versionado é o de desenvolvimento (SQLite);
// aqui geramos uma cópia PostgreSQL com engineType "client" (sem binário do Prisma, roda no Worker
// com o adaptador @prisma/adapter-pg, ver src/server/db.ts), buildamos e depois restauramos o
// cliente de desenvolvimento.
// Uso: node scripts/cf-build.mjs
import fs from "node:fs";
import { execSync } from "node:child_process";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
const cfSchema = "prisma/schema.cf.prisma";

run(`node scripts/use-postgres.mjs ${cfSchema}`);
let s = fs.readFileSync(cfSchema, "utf8");
s = s.replace(/generator client \{([^}]*)\}/, (m, body) => (/engineType/.test(body) ? m : `generator client {${body.trimEnd()}\n  engineType = "client"\n}`));
fs.writeFileSync(cfSchema, s);

try {
  run(`npx prisma generate --schema ${cfSchema}`);
  run("npx opennextjs-cloudflare build");
} finally {
  // volta o cliente do Prisma para o schema de desenvolvimento (npm run dev continua funcionando)
  run("npx prisma generate");
  fs.rmSync(cfSchema, { force: true });
}
