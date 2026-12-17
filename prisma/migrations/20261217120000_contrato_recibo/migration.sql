-- Contrato no formato Recibo + Contrato (modelo da Bella Sul / piloto Azul Viagens).
-- Aditivo e seguro: so colunas novas, com default ou anulaveis. Nenhum dado existente muda:
-- - modelos existentes ficam com format = 'TEXTO' (texto livre, como hoje);
-- - contratos existentes ficam com documentJson nulo (continuam exibidos/baixados pelo texto emitido).
--
-- Reversao (somente se precisar desfazer; apaga os ajustes por venda e os modelos novos viram texto vazio):
--   ALTER TABLE "Contract" DROP COLUMN "overridesJson";
--   ALTER TABLE "Contract" DROP COLUMN "documentJson";
--   ALTER TABLE "ContractTemplate" DROP COLUMN "settingsJson";
--   ALTER TABLE "ContractTemplate" DROP COLUMN "clausesJson";
--   ALTER TABLE "ContractTemplate" DROP COLUMN "format";
--   ALTER TABLE "Company" DROP COLUMN "website";

-- AlterTable
ALTER TABLE "Company" ADD COLUMN "website" TEXT;

-- AlterTable
ALTER TABLE "ContractTemplate" ADD COLUMN "format" TEXT NOT NULL DEFAULT 'TEXTO';
ALTER TABLE "ContractTemplate" ADD COLUMN "clausesJson" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "ContractTemplate" ADD COLUMN "settingsJson" TEXT NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN "documentJson" TEXT;
ALTER TABLE "Contract" ADD COLUMN "overridesJson" TEXT;
