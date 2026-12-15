-- MISTO ("os dois"): parte do valor do produto que o cliente paga direto ao fornecedor.
-- Aditivo e seguro: coluna nova com DEFAULT 0. Nenhuma venda existente muda — todas ficam no modo normal
-- (0 = o cliente paga tudo à agência OU, no modelo Comissão, tudo ao fornecedor, como antes).

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN "clientDirectCents" INTEGER NOT NULL DEFAULT 0;
