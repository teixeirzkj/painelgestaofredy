# Plano: valor pago ao fornecedor, diferença automática e "Pagar fornecedor"

## Modelo de dados (1 migração ADITIVA)

- `SaleItem.supplierPaidCents INTEGER NULL` — valor realmente pago ao fornecedor neste produto. **NULL = não informado = comportamento de hoje**.
- `SaleItem.supplierRefundDueDate TEXT NULL` — vencimento do "a receber do fornecedor" quando o pago passa do previsto. NULL = regra do over hoje: `addDays(tripEnd ?? saleDate, 30)`.

Nada é alterado/removido. Vendas existentes ficam com as colunas nulas e geram exatamente os mesmos lançamentos.

## Definições (funções puras em src/lib/finance.ts)

- **previsto(i)** = `agencyPayableToSupplier(i)` = `max(0, custo − clientDirect)`. O que a agência deveria repassar (= hoje).
- **pago(i)** = `supplierPaidCents`, considerado só quando o produto NÃO é Comissão e previsto > 0. Senão é ignorado (tratado como NULL). Nunca negativo.
- **conta a pagar do fornecedor** = `pago ?? previsto`.
- **bonificação(i)** = `pago < previsto ? previsto − pago : 0`. É receita e lucro a mais da agência, em linha própria. O custo do produto NÃO muda (a bonificação é derivada).
- **a receber por pagar a mais(i)** = `pago > previsto ? pago − previsto : 0`.
- **a receber do fornecedor(i)** (chave `item:{id}:saldo_fornecedor`, origem COMISSAO_FORNECEDOR) = `supplierDirectSurplus(i) + overpay(i)`.
  - Regra anti-dupla-contagem: os dois são **mutuamente exclusivos**. `supplierDirectSurplus` só existe quando o cliente paga ao fornecedor mais que o custo ⇒ previsto = 0 ⇒ o campo "valor pago" nem aparece (pago ignorado) ⇒ overpay = 0. `overpay` só existe com previsto > 0 ⇒ `supplierDirectSurplus` = 0. Somar os dois é seguro.
  - Vencimento = `supplierRefundDueDate ?? supplierDueDate ?? addDays(tripEnd ?? saleDate, 30)`.

## Efeito nos resultados

- **Receita da agência** e **margem** passam a incluir a bonificação (entra em `itemRevenue`/`itemMargin`, igual ao over). Faturamento, valor a receber do cliente e custo NÃO mudam.
- **Comissão do vendedor**: a bonificação entra na base **exatamente como o over** (via `itemMargin`). No modo VALOR não muda nada; no PERCENTUAL, incide sobre o lucro antes da comissão (que agora inclui a bonificação). O relatório/Exportar passa a refletir isso.
- **Overpay (pago > previsto)**: NÃO muda receita, lucro nem margem. É só caixa (a agência pagou a mais e recebe de volta). Vira conta a receber.
- **DRE**: nova linha "Bonificações de fornecedores" (nível 1, soma na receita bruta). Overpay/surplus continuam como a receber origem COMISSAO_FORNECEDOR, já excluídos do resultado (neutros), sem dupla contagem.
- **Documentos do cliente** (contrato, voucher): inalterados (dado interno).
- **Importações** (Monde, operadora, IA): campo vazio.

## Exemplos (dos testes)

- Print: previsto R$ 112,75; pago R$ 100,00 ⇒ conta a pagar R$ 100,00, bonificação R$ 12,75, lucro R$ 2.230,00 (era R$ 2.217,25).
- Monde: previsto R$ 2.888,96; pago R$ 4.000,00 ⇒ conta a pagar R$ 4.000,00, a receber do fornecedor R$ 1.111,04, lucro igual ao de antes.

## Passo 1 — campo "Valor pago ao fornecedor (R$)"

No produto da venda, aparece sempre que `agencyPayableToSupplier(item) > 0` (faturado, à vista, cartão da agência e saldo do misto). Opcional. Mostra o previsto ao lado. Preenchido, a conta a pagar vira esse valor; no cartão, é esse valor que vai para a fatura. Quando pago > previsto, aparece o campo "Receber do fornecedor em".

## Passo 2 — diferença automática

Tratada pelas funções puras acima; refletida na conta a pagar, no a receber do fornecedor, na bonificação, no resumo lateral, na frase do produto, no DRE, dashboard, relatórios e Exportar.

## Passo 3 — "Pagar fornecedor" na página da venda (permissão finance.manage)

Reaproveita o formulário de baixa. Por produto, sobre a conta a pagar do fornecedor (origem CUSTO_VENDA):
- pago == saldo → quita (baixa normal).
- pago < saldo + "é um sinal" → baixa parcial, resto em aberto. `supplierPaidCents` não muda.
- pago < saldo + "foi o valor final" → `supplierPaidCents = jáBaixado + pago`; re-sincroniza a venda (conta a pagar = pago, bonificação = previsto − pago); a baixa quita.
- pago > saldo + "a mais" → `supplierPaidCents = jáBaixado + pago` e `supplierRefundDueDate`; re-sincroniza (conta a pagar = pago, a receber = pago − previsto); a baixa quita.
- `supplierPaidCents` é a **única fonte da verdade**: o formulário da venda e o botão chegam aos mesmos lançamentos.
- Mantém bloqueios atuais: fatura de fornecedor, conta cancelada, baixa conciliada (protegida pelo estorno).
- Auditoria (AuditLog): `venda.fornecedor_pago` com `{ itemId, previstoCents, pagoCents, destino, settlementId }`.

## Regressão / bordas

- `supplierPaidCents` NULL ⇒ conta a pagar = previsto, sem bonificação nem a receber ⇒ idêntico a hoje (teste comparando os lançamentos).
- Editar venda reduzindo a conta a pagar abaixo do já baixado ⇒ mensagem clara em R$ pedindo estorno (já é feito por `syncEntries`).
- Cancelamento e estorno continuam coerentes: a bonificação é derivada (não é lançamento), o a receber do fornecedor é cancelado junto com a venda.
- Isolamento por agência e permissões: vendedor que não vê margem não vê custo, lucro nem bonificação.

## Interface

- Sem caixas nativas (alert/confirm/prompt). "Pagar fornecedor" abre como bottom sheet no celular.
