-- Como o over do produto foi recebido (call de 17/12, venda V-2026-0918).
-- Aditivo e seguro: uma coluna nova com default. Todas as vendas existentes ficam "FORNECEDOR"
-- (repasse do fornecedor), que é exatamente o comportamento de hoje.

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN "overSource" TEXT NOT NULL DEFAULT 'FORNECEDOR';
