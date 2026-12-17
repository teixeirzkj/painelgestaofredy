// Relatório SOMENTE LEITURA: vendas em que o over pode ter sido lançado em dobro (caso V-2026-0918, call de 17/12).
//
// Suspeita = produto com over > 0 marcado como "repasse do fornecedor" (o padrão antigo) E, ao mesmo tempo:
//   a) over igual ao valor "pago à agência" no modo "Os dois" (o cliente pagou o over por Pix e ele foi digitado também no over); ou
//   b) over igual ao saldo a receber do fornecedor (cliente pagou direto a mais que o custo, ou a agência pagou a mais); ou
//   c) a venda tem, no mesmo produto, conta a receber "Over" e "Saldo a receber" com o mesmo valor.
// Nada é alterado: no Postgres a consulta roda numa transação READ ONLY; no SQLite só há SELECT.
//
// Uso:
//   DATABASE_URL="postgresql://..." node scripts/relatorio-over-duplicado.mjs [--csv] [--empresa=<id>]
//   (sem DATABASE_URL usa o banco de desenvolvimento prisma/dev.db)
//
// Para corrigir uma venda listada: abrir a venda > Editar > no produto, "Como o over foi recebido" = "Pago pelo cliente à agência"
// (ou, no modo "Os dois", marcar "Este valor é over"). O "Over <fornecedor>" a receber é cancelado sozinho e a receita é refeita.

const args = process.argv.slice(2);
const csv = args.includes("--csv");
const companyArg = args.find((a) => a.startsWith("--empresa="))?.slice("--empresa=".length) ?? null;
const url = process.env.DATABASE_URL || "file:./dev.db";

const SQL_ITEMS = `
  SELECT c."name" AS empresa, s."id" AS sale_id, s."code" AS venda, s."saleDate" AS data, s."status" AS status,
         i."id" AS item_id, i."description" AS produto, i."commercialModel" AS modelo,
         i."priceCents" AS price, i."costCents" AS cost, i."ravCents" AS rav, i."duCents" AS du,
         i."overCents" AS over, i."clientDirectCents" AS direct, i."supplierPaidCents" AS paid
  FROM "SaleItem" i
  JOIN "Sale" s ON s."id" = i."saleId"
  JOIN "Company" c ON c."id" = s."companyId"
  WHERE i."overCents" > 0 AND s."status" <> 'CANCELADA'`;
const SQL_RECEIVABLES = `
  SELECT r."saleId" AS sale_id, r."sourceKey" AS key, r."amountCents" AS amount
  FROM "Receivable" r
  WHERE r."origin" = 'COMISSAO_FORNECEDOR' AND r."status" <> 'CANCELADO' AND r."saleId" IS NOT NULL
    AND (r."sourceKey" LIKE 'item:%:over' OR r."sourceKey" LIKE 'item:%:saldo_fornecedor')`;

async function readPostgres() {
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    // a coluna overSource só existe depois da migração 20261217120000: sem ela, tudo é "repasse do fornecedor"
    const has = await client.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'SaleItem' AND column_name = 'overSource'`);
    const items = (await client.query(has.rowCount ? SQL_ITEMS.replace(`i."supplierPaidCents" AS paid`, `i."supplierPaidCents" AS paid, i."overSource" AS source`) : SQL_ITEMS)).rows;
    const recs = (await client.query(SQL_RECEIVABLES)).rows;
    await client.query("ROLLBACK");
    return { items, recs };
  } finally {
    await client.end();
  }
}

async function readSqlite() {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    let items;
    try {
      items = await prisma.$queryRawUnsafe(SQL_ITEMS.replace(`i."supplierPaidCents" AS paid`, `i."supplierPaidCents" AS paid, i."overSource" AS source`));
    } catch {
      items = await prisma.$queryRawUnsafe(SQL_ITEMS); // banco ainda sem a coluna overSource
    }
    const recs = await prisma.$queryRawUnsafe(SQL_RECEIVABLES);
    return { items, recs };
  } finally {
    await prisma.$disconnect();
  }
}

const n = (x) => Number(x ?? 0);
const brl = (c) => (n(c) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const { items, recs } = url.startsWith("postgres") ? await readPostgres() : await readSqlite();
const recByItem = new Map();
for (const r of recs) {
  const [, itemId, kind] = String(r.key).split(":");
  const cur = recByItem.get(itemId) ?? {};
  cur[kind] = n(r.amount);
  recByItem.set(itemId, cur);
}

const rows = [];
for (const it of items) {
  if (companyArg && it.empresa !== companyArg) continue;
  if ((it.source ?? "FORNECEDOR") === "CLIENTE") continue; // já corrigida
  if (it.modelo === "COMISSAO") continue; // no modelo Comissão o over só vem do fornecedor ou do cliente, sem misto
  const charge = n(it.price) + n(it.rav) + n(it.du);
  const direct = Math.min(Math.max(n(it.direct), 0), charge);
  const paidToAgency = direct > 0 ? charge - direct : null;
  const previsto = Math.max(0, n(it.cost) - direct);
  const surplus = Math.max(0, direct - n(it.cost)) + (it.paid != null && previsto > 0 ? Math.max(0, n(it.paid) - previsto) : 0);
  const over = n(it.over);
  const motivos = [];
  if (paidToAgency != null && over === paidToAgency) motivos.push("over = pago à agência");
  if (surplus > 0 && over === surplus) motivos.push("over = saldo a receber do fornecedor");
  const rec = recByItem.get(it.item_id);
  if (rec?.over && rec?.saldo_fornecedor && rec.over === rec.saldo_fornecedor) motivos.push("a receber 'Over' = 'Saldo' do fornecedor");
  if (!motivos.length) continue;
  rows.push({
    empresa: it.empresa,
    venda: it.venda,
    data: it.data,
    status: it.status,
    produto: String(it.produto ?? "").replace(/\s+/g, " ").slice(0, 60),
    vendido: brl(it.price),
    custo: brl(it.cost),
    pagoAgencia: paidToAgency == null ? "—" : brl(paidToAgency),
    pagoDireto: direct ? brl(direct) : "—",
    over: brl(over),
    saldoFornecedor: surplus ? brl(surplus) : "—",
    motivos: motivos.join("; "),
  });
}

if (csv) {
  const head = Object.keys(rows[0] ?? { empresa: "", venda: "", data: "", status: "", produto: "", vendido: "", custo: "", pagoAgencia: "", pagoDireto: "", over: "", saldoFornecedor: "", motivos: "" });
  console.log(head.join(";"));
  for (const r of rows) console.log(head.map((k) => `"${String(r[k]).replace(/"/g, '""')}"`).join(";"));
} else {
  console.log(`Vendas suspeitas de over duplicado: ${rows.length} (somente leitura; nada foi alterado)\n`);
  if (rows.length) console.table(rows);
}
