-- Pagamento da agência ao fornecedor em mais de uma forma (call de 17/12, venda V-2026-0922).
-- Aditivo e seguro: uma coluna nova com default '[]'. Nenhuma venda existente muda: sem formas, o produto
-- continua com a forma única de sempre (supplierPayment + campos do cartão). Só usa a coluna quem escolher
-- "A agência paga em mais de uma forma" (supplierPayment = 'DIVIDIDO', que é texto livre: não precisa de enum).

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN "supplierPartsJson" TEXT NOT NULL DEFAULT '[]';
