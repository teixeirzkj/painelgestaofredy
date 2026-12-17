# Relatório — ajustes financeiros da call de 17/12 (Azul Viagens Guarapuava)

Branch `feat/ajustes-call-17-12` (a partir de `main` = `abf0bbc`). **Sem push, sem deploy, nada rodado contra produção.**

| Commit | Item |
|---|---|
| `ca5fe8c` | 1 — Over pago pelo cliente à agência não duplica mais (V-2026-0918) |
| `33f7294` | 2 — "Os dois": o campo digitado manda e o outro pode ser editado |
| `437423f` | 3 — Agência paga o fornecedor em mais de uma forma (V-2026-0922) + contrato separado do pagamento interno |
| `c79120f` | 4 — Página do cartão (faturas e lançamentos) e ajustes manuais de saldo |
| `a9810d1` | 4 — ajustes depois do teste no navegador (histórico de edição/exclusão de compra, textos) |

Capturas: `docs/capturas-call-17-12/` (nomes começam pelo número do item).

---

## 1. Over duplicado (V-2026-0918 — Luci Borges)

**O que mudou (para explicar à cliente)**

- No produto existe agora **"Como o over foi recebido"**: *Repasse do fornecedor* (padrão, como sempre foi) ou *Pago pelo cliente à agência*.
- No modo **"Os dois"**, logo abaixo de "Pago à agência", tem a caixa **"Este valor é over (cobrado do cliente)"**. Marcando, o over fica igual ao valor pago à agência (dá para mudar, se só uma parte for over).
- Quando o over foi **pago pelo cliente**: ele já está dentro do valor vendido, então **não soma de novo na receita**, **não vira "a receber do fornecedor"** e não é custo nem repasse. Ele continua aparecendo como **over** nos relatórios, no DRE (linha informativa "Over recebido do cliente (já incluso na margem acima)") e na conferência de vendas ("do cliente").
- A tela da venda e o resumo do formulário agora mostram, separado: *Pago pelo cliente à agência*, *Pago pelo cliente direto ao fornecedor*, *Custo dos fornecedores*, *Pago pela agência ao fornecedor*, *Saldo/comissão a receber do fornecedor*, *Over do fornecedor* e *Over pago pelo cliente à agência*.

**Caso real, conferido no navegador e em teste automático** (vendido 13.700,34; custo 12.291,64; 314,00 Pix à agência marcado como over; 13.386,34 direto ao fornecedor):

| | Antes | Agora |
|---|---|---|
| Receita da agência | 1.722,70 | **1.408,70** |
| A receber do fornecedor | 1.094,70 + "Over" 314,00 | **1.094,70** (só o saldo) |
| A receber do cliente | 314,00 | **314,00** |
| A pagar ao fornecedor | — | **nada** |
| Over listado | 314,00 | **314,00** ("do cliente") |

- **Os três modelos**: Intermediação e Revenda — over do cliente já está no vendido, não soma de novo. Comissão — o cliente paga o fornecedor direto, então o over cobrado pela agência é um valor **a mais** que o cliente paga à agência (entra na receita e nas parcelas do cliente, uma vez só).
- **Comissão do vendedor**: o cálculo "% sobre o lucro" usa o lucro já corrigido (1.408,70 no caso acima), então a comissão deixa de ser calculada em cima do over duplicado.
- **Vendas antigas não mudam sozinhas.** Todas ficam como "Repasse do fornecedor" (o comportamento de hoje).
- **Script de conferência (somente leitura):** `scripts/relatorio-over-duplicado.mjs` lista as vendas suspeitas (over igual ao pago à agência no "Os dois"; over igual ao saldo do fornecedor; "Over" e "Saldo" a receber com o mesmo valor). No Postgres roda dentro de `BEGIN TRANSACTION READ ONLY` + `ROLLBACK`.
  `DATABASE_URL="postgresql://..." node scripts/relatorio-over-duplicado.mjs [--csv] [--empresa=<id>]`
  Para corrigir uma venda listada: **Editar → no produto, "Como o over foi recebido" = "Pago pelo cliente à agência"** (ou marcar a caixa no "Os dois"). O "Over" a receber some sozinho e a receita é refeita. **Não rodei o script em produção.**
- **RAV/DU**: não ganhou a mesma opção. Ficou documentado: fora do modelo Comissão, RAV e DU já são cobrados do cliente pela agência e entram uma vez só; no modelo Comissão vêm no repasse do fornecedor. Não achei um jeito simples de errar igual ao over, então não mexi.

Capturas: `1-over-cliente-formulario.png`, `1-over-cliente-apos-confirmar.png`.

## 2. "Os dois": campo digitado manda, o outro é editável

- Ao digitar **"Pago à agência"**, o "Pago direto ao fornecedor" se preenche sozinho (cobrado − pago à agência), e vice-versa. O campo preenchido sozinho **também pode ser editado**.
- Se a soma não fechar com o valor cobrado do cliente, aparece a diferença ("faltam/sobram R$ X") com três botões para resolver: ajustar o pago direto, ajustar o pago à agência ou mudar o valor vendido.
- **Só bloqueia ao salvar**, com a explicação: *"pago à agência + pago direto ao fornecedor" tem de ser igual ao valor cobrado do cliente*. A regra existe porque o pago à agência vira as parcelas a receber do cliente e o pago direto define o saldo com o fornecedor; se não fecharem, o sistema estaria cobrando a mais ou a menos do cliente.

## 3. Agência paga o fornecedor em mais de uma forma (V-2026-0922 — Lilian Schultz)

**O que mudou**

- Em "Como a agência paga o fornecedor" tem a opção **"A agência paga em mais de uma forma (ex.: cartão + boleto)"**. Abre a lista de formas: **cartão da agência** (qual cartão, parcelas, data da compra, venda antiga), **à vista** (Pix/transferência…, data, de qual conta sai) e **faturado/boleto** (vencimento, em quantas vezes). Mostra "Somando: R$ X de R$ Y" e quanto falta ou sobra; com duas formas, mudar o valor da primeira ajusta a segunda.
- Cada forma vira **o seu lançamento**: o cartão vai para as faturas certas, à vista e faturado viram contas a pagar (faturado em várias vezes = uma conta por mês). Editar a venda **refaz sem duplicar** e respeita o que já foi pago (não deixa baixar uma forma abaixo do valor já pago).
- **Com uma forma só, nada muda** (mesma tela, mesmos lançamentos, mesmas chaves). Não há migração de dados.
- **"Pagar fornecedor"** funciona em cada forma: dá para **quitar** ou pagar **sinal**. "Encerrar com outro valor" / "pagou a mais" ficam bloqueados nas formas (para mudar o valor, edite a venda). A conta escolhida na forma à vista já vem selecionada.
- Estornar à mão a compra no cartão de uma forma transforma **só aquela forma** em "faturado" (a conta não some).

**Caso real conferido no navegador e em teste**: cliente pagou 15.983,50 Pix à agência; custo 14.456,25; agência pagou **10.000,00 no "Cartão Izabel final 7918" em 10x** (10 faturas de 1.000,00, jan a out/2027) + **4.456,25 faturado**. Receita 1.527,25.

**Contrato x interno (separados)**

- Tela da venda → card **"Como foi pago"** com dois lados: **Contratual** (como o cliente pagou: à agência e direto ao fornecedor) e **Interno** (como a agência pagou o fornecedor — só para quem vê margem, com o aviso "Não aparece no contrato nem no recibo do cliente").
- Variáveis do contrato (para quem estiver refazendo o layout em outra branch):
  - `{{venda.pagamento}}` — texto completo do pagamento **do cliente** (como já era);
  - `{{pagamento.cliente_agencia}}` — só as parcelas pagas à agência;
  - `{{pagamento.cliente_fornecedor}}` — só o que o cliente pagou direto ao fornecedor;
  - `interno.pagamento_fornecedor` — **não** é variável de contrato; qualquer `{{interno.*}}` escrito num modelo sai **sempre em branco**. O texto interno vem de `internalSupplierPaymentText()` em `src/server/services/contracts.ts`.
- Conferido no navegador: a prévia do contrato da V-2026-0922 mostra só "R$ 15.983,50 em 17/12/2026 via PIX" — nada de cartão Izabel nem faturado.

Capturas: `3-fornecedor-varias-formas-formulario.png`, `-detalhe.png`, `-390px.png`, `3-fornecedor-varias-formas-venda.png`, `3-pagar-fornecedor-painel.png`, `3-contrato-sem-pagamento-interno.png`, `3-venda-390px.png`.

## 4. Contas e saldos: página do cartão e ajustes manuais

**Cartão** (Financeiro → Contas e saldos → clicar no cartão ou em "Faturas e lançamentos")

- Faturas mês a mês com situação (**Aberta / Fechada / Paga**, e "Vencida"), fechamento, vencimento e total. Dentro de cada fatura, os lançamentos: descrição, fornecedor, **link da venda**, data da compra, **parcela X/Y** e valor.
- Topo: **limite do cartão** (campo novo, opcional, no lápis do cartão), **limite usado**, **disponível** e **dívida total futura** (com a próxima fatura).
- **Novo lançamento no cartão**: descrição, data, valor total, parcelas, categoria, fornecedor (opcional) e "compra antiga". Mostra antes em quais faturas vai cair.
- **Compra lançada à mão**: editar descrição e valor total (refaz as parcelas nas mesmas faturas) ou excluir (sai das faturas, despesa cancelada). Sempre com motivo.
- **Compra que veio de uma venda** — decisão: **não é editada nessa tela** (o valor é o custo do fornecedor; mudar aqui deixaria a venda errada). O link leva à venda. Aqui só dá para **ajustar o valor de uma parcela** com motivo (ex.: IOF, arredondamento da operadora) — muda só a fatura e fica registrado.
- **Ajuste na fatura**: soma ou tira um valor de uma fatura (anuidade, IOF, estorno da operadora).
- Fatura **paga** não aceita ajuste nem edição (estorne o pagamento da fatura antes) — igual à regra que já existia para compras.

**Banco e caixa** (clicar na conta)

- **Extrato** do período: recebimentos, pagamentos, transferências e ajustes, com o saldo depois de cada linha.
- **Ajustar saldo**: escolhe a data e informa **o saldo que o banco mostra** (o sistema calcula a diferença) **ou a diferença**, mais o motivo. Vira uma linha **"Ajuste manual"** no extrato, no saldo da conta e no fluxo de caixa realizado (no detalhe aparece com o selo "Ajuste manual"). **Não é receita nem despesa** (não vai para o DRE).

**Histórico**: cada conta tem "Histórico de ajustes manuais" com o tipo, o motivo, **quem fez e quando**; edição e exclusão de compra também aparecem ali. **Desfazer** não apaga: o ajuste fica marcado como desfeito, com quem desfez e por quê. Estornar uma compra leva junto os ajustes das parcelas dela.

**Números conferidos no navegador**: cartão Izabel 7918 com limite 30.000,00 → venda V-2026-0922 (10.000) + compra GOL 1.200 em 3x editada para 1.250 + IOF 3,80 na parcela 1/10 + anuidade 39,90 = **limite usado 11.293,70, disponível 18.706,30**; depois de excluir a compra GOL, **10.043,70**. Banco (exemplo): saldo −35.539,81 ajustado para o saldo do banco 50.000,00 → linha de **+85.539,81** no extrato.

Permissões: ver = `finance.view`; mudar = `finance.manage` (as mesmas das telas financeiras). Tudo filtrado por `companyId` (teste de outra agência incluído).

Capturas: `4-*.png` (inclui `4-cartao-390px.png` e `4-banco-390px.png`).

---

## Migrações (só aditivas — não apliquei em produção)

```sql
-- 20261217120000_over_pago_pelo_cliente
ALTER TABLE "SaleItem" ADD COLUMN "overSource" TEXT NOT NULL DEFAULT 'FORNECEDOR';

-- 20261217130000_fornecedor_varias_formas
ALTER TABLE "SaleItem" ADD COLUMN "supplierPartsJson" TEXT NOT NULL DEFAULT '[]';

-- 20261217140000_ajustes_manuais_conta
ALTER TABLE "FinancialAccount" ADD COLUMN "creditLimitCents" INTEGER;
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
CREATE INDEX "AccountAdjustment_companyId_accountId_date_idx" ON "AccountAdjustment"("companyId", "accountId", "date");
ALTER TABLE "AccountAdjustment" ADD CONSTRAINT "AccountAdjustment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccountAdjustment" ADD CONSTRAINT "AccountAdjustment_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FinancialAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AccountAdjustment" ENABLE ROW LEVEL SECURITY;
```

### Reversão (só depois de voltar o código para a versão anterior)

```sql
-- 4 — ajustes manuais e limite do cartão
--     ATENÇÃO: ajustes de fatura/parcela já mudaram o valor das faturas; desfaça-os pela tela antes,
--     senão as faturas ficam com o valor ajustado sem o registro do porquê.
DROP TABLE IF EXISTS "AccountAdjustment";
ALTER TABLE "FinancialAccount" DROP COLUMN IF EXISTS "creditLimitCents";

-- 3 — várias formas de pagar o fornecedor
--     Vendas com supplierPayment = 'DIVIDIDO' perdem as formas (os lançamentos já criados continuam).
--     Antes de reverter, troque essas vendas para uma forma só pela tela.
ALTER TABLE "SaleItem" DROP COLUMN IF EXISTS "supplierPartsJson";

-- 1 — origem do over
--     Vendas marcadas "Pago pelo cliente à agência" voltariam a duplicar o over na próxima edição.
ALTER TABLE "SaleItem" DROP COLUMN IF EXISTS "overSource";

-- se as migrações foram aplicadas com prisma migrate:
DELETE FROM "_prisma_migrations" WHERE "migration_name" IN
  ('20261217120000_over_pago_pelo_cliente', '20261217130000_fornecedor_varias_formas', '20261217140000_ajustes_manuais_conta');
```

## Como testar

1. `npm run lint` (tsc) — passa.
2. `npm test` — **391 de 392 passam**. A que falha (`tests/sale-flow.test.ts`, "atualiza o fluxo de caixa… baixa parcial e total": espera `PARCIAL`, recebe `ATRASADO`) **já falhava antes desta branch**: depende da data de hoje (a parcela fica vencida). Testes novos: `over-cliente` (9), `mixed-split` (4), `fornecedor-varias-formas` (11), `contas-ajustes` (9).
3. `npm run build` — passa.
4. Navegador (`npm run dev -- -p 3301`, SQLite de demonstração, `admin@azulviagens.demo` / `demo1234`): fiz backup do `prisma/dev.db`, rodei `prisma db push` nele, testei os fluxos 1, 3 e 4 com os números acima (inclusive 390 px) e **restaurei o backup no fim** (arquivo idêntico ao original). Sem erros no console do app (o único aviso foi de hidratação causado pelo próprio robô de captura).
   - Fluxo 1: Nova venda → Pacote → "Os dois" → vendido 13.700,34, custo 12.291,64, pago à agência 314,00 → marcar "Este valor é over" → resumo mostra Receita 1.408,70 → Confirmar.
   - Fluxo 3: Contas e saldos → Novo cartão "Cartão Izabel final 7918" (limite 30.000) → Nova venda vendido 15.983,50, custo 14.456,25 → "A agência paga em mais de uma forma" → Forma 1 cartão Izabel 10x 10.000,00; Forma 2 faturado 4.456,25 → Confirmar → ver "Como foi pago" e "Abrir contrato".
   - Fluxo 4: clicar no cartão → Novo lançamento, ajustar parcela, ajuste na fatura, editar/excluir compra; clicar no banco → Ajustar saldo → Desfazer.

## Riscos

- **Vendas antigas com over duplicado continuam erradas até alguém corrigir** (o script só lista). Se o "Over" a receber de uma venda listada já tiver baixa, a edição vai pedir para estornar a baixa antes (proteção que já existia).
- Ajuste de **parcela/fatura muda o valor da fatura**, que é uma conta a pagar. Se a fatura for paga e depois alguém quiser desfazer o ajuste, precisa estornar o pagamento da fatura antes (o sistema avisa).
- "Ajustar saldo" mexe no saldo mostrado em todo o financeiro (contas, fluxo realizado, painel). É proposital, mas deve ser usado com o extrato do banco em mãos; por isso o motivo é obrigatório e fica tudo no histórico.
- A página do cartão mostra os lançamentos a partir da ligação compra↔fatura. Compras muito antigas (de antes dessa ligação existir) aparecem como "Lançamentos antigos, só leitura".

## O que ficou de fora

- **RAV/DU "pago pelo cliente"** (explicado no item 1).
- Forma **à vista** no pagamento ao fornecedor **não dá baixa sozinha**: vira conta a pagar com a conta de saída já escolhida; o financeiro confirma em "Pagar fornecedor".
- Nas formas divididas, "Pagar fornecedor" só **quita ou paga sinal**; "valor final" e "pagou a mais" continuam só na forma única.
- Ajuste manual **não entra na conciliação bancária** (não aparece como candidato para casar com linha do extrato importado).
- Ajuste manual no **cartão** é só na fatura/parcela (não há "saldo" de cartão para ajustar).
- Layout do contrato: só garanti dados e variáveis separados (a outra branch refaz o layout).
- Não rodei nada em produção, não apliquei migração, não fiz push nem deploy.

---

**Resumo:** o over pago pelo cliente não duplica mais (V-2026-0918 dá receita 1.408,70 e só 1.094,70 a receber do fornecedor); no "Os dois" o campo digitado manda e o outro é editável; a agência pode pagar o fornecedor em várias formas (V-2026-0922: 10.000 no cartão Izabel 10x + 4.456,25 faturado), sem isso ir para o contrato; e Contas e saldos ganhou a página do cartão com faturas, lançamentos, limite e ajustes, mais "Ajustar saldo" no banco, tudo com motivo, autor, data e desfazer. Três migrações só aditivas (com reversão acima), lint, build e testes ok (a única falha é antiga e depende da data).

FIM-FINANCEIRO
