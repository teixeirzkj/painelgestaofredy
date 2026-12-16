-- Valor pago ao fornecedor + vencimento do "a receber do fornecedor" (por produto da venda).
-- Aditivo e seguro: duas colunas novas, ambas anulaveis (sem default). Nenhuma venda existente muda:
-- com a coluna nula, a conta a pagar continua sendo o valor previsto (comportamento de hoje).

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN "supplierPaidCents" INTEGER;
ALTER TABLE "SaleItem" ADD COLUMN "supplierRefundDueDate" TEXT;
