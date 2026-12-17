-- Contas e saldos: ajustes manuais (banco/caixa e cartão) com motivo, quem e quando, e limite do cartão.
-- Só aditiva: tabela nova + coluna opcional. A versão anterior do sistema continua funcionando.

-- AlterTable
ALTER TABLE "FinancialAccount" ADD COLUMN "creditLimitCents" INTEGER;

-- CreateTable
CREATE TABLE "AccountAdjustment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "targetBalanceCents" INTEGER,
    "billPayableId" TEXT,
    "settlementId" TEXT,
    "label" TEXT,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,

    CONSTRAINT "AccountAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountAdjustment_companyId_accountId_date_idx" ON "AccountAdjustment"("companyId", "accountId", "date");

-- AddForeignKey
ALTER TABLE "AccountAdjustment" ADD CONSTRAINT "AccountAdjustment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountAdjustment" ADD CONSTRAINT "AccountAdjustment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Supabase: tabela nova também fica fechada para a chave pública (o sistema conecta como dono)
ALTER TABLE "AccountAdjustment" ENABLE ROW LEVEL SECURITY;
