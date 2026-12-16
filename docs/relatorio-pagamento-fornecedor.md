# Relatório: valor pago ao fornecedor, diferença automática e "Pagar fornecedor"

## Como usar (visão do usuário)

**Passo 1 — campo "Valor pago ao fornecedor".** No produto da venda, sempre que a agência paga o fornecedor (faturado, à vista, cartão da agência, ou o saldo do modo "Os dois"), aparece o bloco **Valor pago ao fornecedor** com o **previsto** ao lado. Deixe desligado = tudo como hoje. Ligue "Informar valor pago" e digite o valor realmente pago.

**Passo 2 — diferença automática.**
- Pagou **menos** que o previsto → a diferença vira **Bonificação do fornecedor** (entra no lucro da agência; o custo não muda).
- Pagou **mais** que o previsto → a diferença vira **A receber do fornecedor** (não muda o lucro); aparece o campo "Receber do fornecedor em" (vazio = regra do over: fim da viagem + 30 dias).

**Passo 3 — botão "Pagar fornecedor".** Na página da venda, bloco "Fornecedores, comissões e ajustes" (só financeiro). Escolha o produto, o valor, a data, a conta (inclusive cartão da agência) e a forma:
- valor = saldo → **quita**;
- valor < saldo → escolha **"É um sinal"** (resto fica aberto) ou **"Foi o valor final"** (diferença vira bonificação);
- valor > saldo → o excedente vira **a receber do fornecedor** (pede o vencimento).
No celular abre como painel de baixo (bottom sheet).

## Regras com os dois exemplos

- **Print:** previsto R$ 112,75; pago R$ 100,00 → conta a pagar **R$ 100,00**, **bonificação R$ 12,75**, lucro **R$ 2.230,00** (era R$ 2.217,25).
- **Ligação Monde:** previsto R$ 2.888,96; pago R$ 4.000,00 → conta a pagar **R$ 4.000,00**, **a receber do fornecedor R$ 1.111,04**, lucro **igual** ao de antes.

Os dois casos estão nos testes automatizados (`tests/sale-pago-fornecedor.test.ts`), com os números exatos.

Regra anti-dupla-contagem: o "a receber do fornecedor" do modo "Os dois" (cliente pagou direto a mais) e o de "pagou a mais" são **mutuamente exclusivos** por produto (um exige previsto = 0, o outro exige previsto > 0). Nunca se somam.

## Bonificação na comissão do vendedor

A bonificação entra na base da comissão **exatamente como o over entra hoje** (via margem do produto). Então: no vendedor com comissão em **valor fixo**, nada muda; no vendedor com **percentual**, a bonificação registrada **na criação da venda** aumenta a base e a comissão, igual ao over. Pagamentos feitos **depois** pela tela (botão "Pagar fornecedor" ou edição da venda) somam a bonificação ao **lucro**, mas mantêm a comissão já gravada como valor fixo — que é exatamente o que a edição da venda já faz hoje ao recarregar. Teste: "a bonificação entra na base da comissão do vendedor exatamente como o over".

## Banco de dados — migração (NÃO aplicada em produção)

Uma migração, **só aditiva**, duas colunas anuláveis em `SaleItem`. Com elas nulas, nada muda nas vendas existentes.

Arquivo: `prisma/migrations/20261216120000_valor_pago_fornecedor/migration.sql`

```sql
ALTER TABLE "SaleItem" ADD COLUMN "supplierPaidCents" INTEGER;
ALTER TABLE "SaleItem" ADD COLUMN "supplierRefundDueDate" TEXT;
```

**Desfazer (undo), se precisar:**

```sql
ALTER TABLE "SaleItem" DROP COLUMN "supplierPaidCents";
ALTER TABLE "SaleItem" DROP COLUMN "supplierRefundDueDate";
```

Rode o SQL de cima no Supabase de produção **antes** de publicar o deploy (o deploy não roda migração sozinho).

## Testado / não testado

**Testado (automatizado):** suíte completa **358 passando** (`tsc` limpo). 18 testes novos em `tests/sale-pago-fornecedor.test.ts`: regressão (campo vazio = hoje), exemplos do print e do Monde, bonificação na comissão igual ao over, exclusividade misto × pagar-a-mais, conta a pagar = pago, bonificação no lucro, a receber do fornecedor com vencimento, linha no DRE, os **quatro** desfechos do botão (quitar, sinal, valor final, a mais), bloqueio sem permissão, bloqueio em venda cancelada, isolamento por agência, e salvar/reabrir venda com 10 formas de pagamento.

**Testado (navegador, banco de demonstração, dev.db — backup feito e restaurado):** login, formulário de nova venda mostrando o bloco "Valor pago ao fornecedor" com o previsto, a **bonificação** (pago menor) e o **a receber + campo de vencimento** (pago maior); botão "Pagar fornecedor" abrindo o painel; **sinal registrado de verdade** (conta ficou PARCIAL, baixa na conta escolhida) e depois revertido pela restauração do dev.db; capturas do painel como **bottom sheet** em **360, 390 e 414 px**. Sem erros no console.

**Não testado:** não publiquei nem apliquei migração em produção (conforme pedido). No navegador exercitei o desfecho "sinal" de verdade; quitar, valor final e pagou-a-mais foram cobertos pelos testes automatizados ponta a ponta (banco real), não clicados um a um no navegador.

**Falha pré-existente (não é desta mudança):** 1 teste em `tests/sale-flow.test.ts` ("atualiza o fluxo de caixa… PARCIAL") falha porque depende da data de hoje (16/12/2026): a parcela de dezembro já está vencida, então o status vira ATRASADO em vez de PARCIAL. Confirmei que falha **igual** no código já publicado (commit 86cdcf1), sem as minhas alterações.

## Caixas nativas do navegador (alert/confirm/prompt)

O **novo** "Pagar fornecedor" e o campo "valor pago" **não usam** nenhuma caixa nativa (só componentes da página). As caixas nativas que já existiam e **continuam** (fora da superfície desta mudança):
- `src/app/(app)/vendas/sale-actions.tsx:20` — `alert` (avisos ao cancelar venda)
- `src/app/(app)/vendas/sale-form.tsx:613` — `alert` (avisos ao salvar venda)
- `src/app/(app)/vendas/[id]/flights-panel.tsx:60` — `confirm` (excluir voo)
- `src/app/(app)/configuracoes/integracoes/ai-config-client.tsx:38` — `confirm`
- `src/app/(app)/configuracoes/integracoes/operators-client.tsx:72` — `confirm`
- `src/app/balcao/flow-buttons.tsx:46` — `window.confirm`

Não troquei essas porque não são troca simples e estão fora do que esta mudança mexe; ficam para uma próxima.

## Formas de pagamento do cliente ao fornecedor: 6 → 20

O limite subiu de 6 para 20 em **uma constante compartilhada** `CLIENT_PAYMENTS_MAX` (`src/lib/client-pay.ts`), usada nos dois lugares: validação (`src/server/services/schemas.ts`) e o botão "Outra forma de pagamento" (`src/app/(app)/vendas/sale-form.tsx`). A API de orçamentos, a importação e a leitura por IA passam todas pela **mesma** validação do item, então já herdam o novo limite — não havia outro "6" repetido. Mensagem de erro nova: "No máximo 20 formas de pagamento." Teste novo: salvar e reabrir venda com 10 formas; e recusa acima de 20.

**Outro limite parecido (cliente → agência):** o plano de parcelas que o cliente paga **à agência** aceita até **60 parcelas** (`paymentPlanSchema … .max(60)`). Como 60 > 10, **não** é um impedimento para 10 formas — por isso **não** alterei esse limite. Se quiser mudar, me avise.

Contrato/PDF: as formas saem como uma linha única unida por " + " (ex.: "Cartão de crédito de R$ … em 10x + PIX de R$ … + …"), que **quebra naturalmente** nas quebras de espaço do PDF — não estoura a caixa.

## Deploy (PARADO, aguardando você)

Não fiz deploy. Commit e push feitos na `main`.

**Smoke "antes" (produção atual, só leitura, sem login):** `C:\Users\Riquelme\AppData\Local\Temp\claude\s\024030683730\scratchpad\smoke-antes.txt` — `/` → 307 `/login`, `/login` → 200.

**Script para rodar o "depois" (após o deploy):** `C:\Users\Riquelme\AppData\Local\Temp\claude\s\024030683730\scratchpad\smoke-pago-fornecedor.mjs` — rode `node smoke-pago-fornecedor.mjs` e compare: `/login` tem de continuar 200 e `/` tem de continuar 307 → `/login`.

**Ordem do deploy:** 1) rodar o SQL da migração no Supabase de produção; 2) `CLOUDFLARE_ACCOUNT_ID=f3e7245919cc3a39981902f7c9d31007 npm run cf:deploy`; 3) rodar o smoke "depois".

**Rollback:** produção está hoje no commit `86cdcf1` / versão Cloudflare `4530a475-da79-4c56-be79-54e484b916ef`. Para voltar: republique essa versão no Cloudflare (ou `git revert` + novo deploy). As colunas novas são anuláveis e inofensivas; se quiser, remova-as com o SQL de "undo" acima.

**Commit desta entrega:** (preenchido no push — ver `git log` da `main`).
