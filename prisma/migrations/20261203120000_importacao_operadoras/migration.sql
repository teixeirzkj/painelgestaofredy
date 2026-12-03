-- Importação de reservas das operadoras (Orinter, BWT, FRT Operadora, FRT Consolidadora, Azul Viagens).
-- Só tabelas novas: a versão anterior do sistema continua funcionando durante a troca de deploy.

-- CreateTable
CREATE TABLE "OperatorConnection" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "operatorKey" TEXT NOT NULL,
    "connector" TEXT NOT NULL,
    "configJson" TEXT NOT NULL DEFAULT '{}',
    "secretsEnc" TEXT,
    "secretHint" TEXT,
    "supplierId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NAO_TESTADA',
    "lastError" TEXT,
    "lastTestAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OperatorConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OperatorImport" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "operatorKey" TEXT NOT NULL,
    "connector" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "externalRef" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "saleId" TEXT,
    "userId" TEXT,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OperatorImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OperatorConnection_companyId_operatorKey_key" ON "OperatorConnection"("companyId", "operatorKey");

-- CreateIndex
CREATE INDEX "OperatorImport_companyId_createdAt_idx" ON "OperatorImport"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "OperatorImport_companyId_externalRef_idx" ON "OperatorImport"("companyId", "externalRef");

-- AddForeignKey
ALTER TABLE "OperatorConnection" ADD CONSTRAINT "OperatorConnection_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperatorConnection" ADD CONSTRAINT "OperatorConnection_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OperatorImport" ADD CONSTRAINT "OperatorImport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Supabase: tabelas novas também ficam fechadas para a chave pública (o sistema conecta como dono)
ALTER TABLE "OperatorConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OperatorImport" ENABLE ROW LEVEL SECURITY;
