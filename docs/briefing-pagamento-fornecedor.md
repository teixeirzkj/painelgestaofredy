# Briefing: valor pago ao fornecedor, diferenca automatica e "Pagar fornecedor" na venda

## Situacao atual (nao refazer)

- Producao: commit 86cdcf1, versao Cloudflare 4530a475-da79-4c56-be79-54e484b916ef, em https://gestao.teteatete.com.br.
- Ja no ar desde ontem: modo "Os dois" (misto) com a coluna SaleItem.clientDirectCents, e a correcao da edicao que reconcilia parcelas.
- Banco de producao: Supabase (PostgreSQL). Voce NAO tem acesso a ele. Banco local de teste: prisma/dev.db (SQLite).

## Quem pediu e o que pediu

Cliente: Maria Victoria, Azul Viagens Guarapuava. O dono do sistema autorizou implementar os 3 passos abaixo e aplicar a mudanca no banco.

Mensagens dela:
- "preciso de um campo para adicionar qual valor foi pago"
- "porque quando vou nos contas a pagar o valor nao bate com o que pagamos"

Print dela (edicao da venda V-2026-0901, produto no modo "Os dois"):
- Pago a agencia R$ 2.330,00; pago direto ao fornecedor R$ 7.000,00.
- Frase da tela: "O cliente paga R$ 2.330,00 a agencia e R$ 7.000,00 direto ao fornecedor. A agencia ainda repassa R$ 112,75 ao fornecedor."
- Abaixo: "Como a agencia pagou" = PIX e "Data do pagamento ao fornecedor" = 10/12/2026.
- Ela circulou o espaco vazio a direita desses dois campos: e ali que quer o campo do valor pago.
- Resumo lateral: total vendido R$ 9.330,00; a receber do cliente R$ 2.330,00; repasses a fornecedores R$ 7.112,75; taxas RAV/DU R$ 1.014,01; receita e lucro R$ 2.217,25.

Audio dela (transcricao automatica, pode ter erro):
"Existem algumas situacoes que a gente recebe por PIX e paga o fornecedor depois. So que, quando a gente vai fazer isso, as vezes o valor do sistema [do fornecedor] baixa. Entao a gente consegue fazer um valor menor. So que ele nao entra como RAV, ele entra como uma bonificacao extra para a agencia. [...] E quando eu vou colocar isso em sistema, ele nao aceita. Eu preciso alterar o valor que foi recebido e que vai [repassar]."

Video dela: uma call mostrando o sistema Monde. Ela quer as mesmas OPCOES, nao o visual.
- Na venda do Monde, aba Financeiro, existe "Gerar pagamento avulso ou sinal": escolhe o fornecedor, digita o valor que pagou de verdade, e o Monde refaz o saldo.
- Exemplo da call: a agencia tinha R$ 2.888,96 a pagar ao fornecedor (valor net). Pagou R$ 4.000,00 no cartao da agencia ("para pegar ja a comissao") e o Monde passou a mostrar R$ 1.111,04 a receber do fornecedor.
- Falas: "nem sempre a gente vai pagar net"; "se eu quiser receber a comissao daqui a sete dias e pagar daqui a um mes, eu posso".

## O que o sistema tem hoje (conferido no codigo)

- A conta a pagar do fornecedor nasce sempre com agencyPayableToSupplier(item) = custo menos o que o cliente pagou direto (src/lib/finance.ts; lancada em src/server/services/sales.ts, chave item:{id}:custo).
- Nao existe campo para o valor realmente pago.
- settleEntryTx (src/server/services/finance.ts) recusa pagar acima do saldo e recusa mudar o valor de conta gerada por venda ("Altere o valor pela propria venda").
- Pagamento parcial existe so em Financeiro > Contas a pagar. Na pagina da venda nao ha como pagar o fornecedor.

## O que construir

### Passo 1: campo "Valor pago ao fornecedor (R$)" no produto da venda

- Fica ao lado de "Como a agencia pagou" e "Data do pagamento ao fornecedor", onde ela circulou.
- Aparece sempre que a agencia paga o fornecedor: faturado, a vista, cartao da agencia e o saldo do modo "Os dois". Nao aparece quando a agencia nao paga nada ao fornecedor.
- Opcional. Vazio = comportamento de hoje, sem nenhuma mudanca nos lancamentos.
- Mostra ao lado o valor previsto (o calculado hoje) para ela comparar.
- Preenchido, a conta a pagar do fornecedor passa a ter exatamente esse valor. E isso que faz Contas a pagar bater com o que foi pago.
- No cartao da agencia, o valor que vai para a fatura do cartao e o valor informado.

### Passo 2: a diferenca e tratada sozinha

Previsto = o que o sistema calcula hoje. Pago = o campo novo.

- Pago MENOR que o previsto: a diferenca e "Bonificacao do fornecedor".
  - E receita e lucro a mais da agencia, em linha propria, separada de RAV, DU e over.
  - O custo original do produto nao e alterado; a bonificacao e derivada (previsto menos pago).
- Pago MAIOR que o previsto: a diferenca e "A receber do fornecedor" (devolucao ou comissao).
  - Vira conta a receber do fornecedor, com vencimento proprio e editavel no produto ("Receber do fornecedor em"). Padrao do vencimento: a mesma regra que o over usa hoje.
  - Receita, lucro e margem NAO mudam.
- No modo "Os dois" ja existe um saldo a receber do fornecedor quando o cliente paga a ele mais que o custo. As duas origens devem conviver sem lancar em dobro. Defina e documente a regra.
- Resumo lateral e frase-resumo do produto mostram as linhas novas so quando o valor for maior que zero.
- DRE, dashboard, relatorios e o Exportar de Vendas: o lucro passa a incluir a bonificacao. No DRE ela aparece em linha propria.
- Comissao do vendedor: siga exatamente o tratamento que o over tem hoje na base da comissao e diga no relatorio qual foi. Nao invente regra nova.
- Contrato, voucher e qualquer documento do cliente: nao mudam. Isso e dado interno.
- Importacoes (Monde, operadora, leitura por IA): o campo fica vazio.

Exemplos que os testes devem reproduzir:
- Print: previsto R$ 112,75. Pago R$ 100,00 gera conta a pagar de R$ 100,00, bonificacao de R$ 12,75 e lucro de R$ 2.230,00.
- Call do Monde: previsto R$ 2.888,96. Pago R$ 4.000,00 gera conta a pagar de R$ 4.000,00, a receber do fornecedor de R$ 1.111,04 e lucro igual ao de antes.

### Passo 3: "Pagar fornecedor" na pagina da venda

Equivalente ao "Gerar pagamento avulso ou sinal" do Monde. So para quem tem permissao de financeiro.

- Na pagina da venda, no bloco "Fornecedores, comissoes e ajustes", botao "Pagar fornecedor".
- Escolhe o fornecedor (quando a venda tem mais de um) e ve as contas em aberto dele nessa venda, por produto, com o saldo de cada uma.
- Informa o valor pago por produto (com um total), data, conta financeira e forma de pagamento. Reaproveite o formulario de baixa que ja existe, inclusive o cartao da agencia.
- Pago igual ao saldo: quita.
- Pago menor que o saldo: pergunta dentro da pagina
  - "E um sinal": o restante continua em aberto;
  - "Foi o valor final": a diferenca vira bonificacao do fornecedor (mesma regra do passo 2).
- Pago maior que o saldo: mostra que a diferenca fica a receber do fornecedor e pede o vencimento (mesma regra do passo 2).
- Registra a baixa de verdade (o dinheiro sai da conta escolhida) e, nos casos "valor final" e "a mais", grava o valor pago no produto na mesma transacao. O campo do passo 1 e a unica fonte da verdade: os dois caminhos tem de chegar aos mesmos lancamentos.
- Mantem os bloqueios atuais: conta consolidada em fatura de fornecedor se paga pela fatura; baixa conciliada; conta cancelada.
- Auditoria: quem, quando, valor previsto, valor pago, destino da diferenca.

## Regras que nao podem quebrar

- Vendas existentes e vendas com o campo vazio geram exatamente os mesmos lancamentos de hoje. Teste de regressao comparando os lancamentos.
- Editar venda com conta do fornecedor ja paga: se o novo valor for menor que o ja baixado, nao apague nada em silencio; mensagem clara pedindo o estorno antes. Valores em formato brasileiro.
- Cancelar venda, estornar baixa e trocar a forma de pagamento do fornecedor continuam coerentes com os lancamentos novos.
- Isolamento por agencia e permissoes: vendedor nao ve custo, lucro nem bonificacao se hoje nao ve margem.

## Padrao de interface

- Nenhuma caixa nativa do navegador (alert, confirm, prompt, validacao nativa): tudo dentro da pagina.
- Rode grep por window.alert, window.confirm e window.prompt em src. Nas telas em que voce ja vai mexer, troque por componente da pagina se for troca simples. O resto, apenas liste no relatorio.
- No celular, o "Pagar fornecedor" abre como painel de baixo (bottom sheet). Confira em 360, 390 e 414 px com captura; nada pode estourar a largura.
- Textos em portugues simples, no tom das frases que ja existem no formulario.

## Banco de dados

- Mudanca somente ADITIVA: colunas ou tabelas novas, anulaveis ou com padrao que preserve as vendas existentes. Nada de alterar ou remover coluna existente.
- Junte tudo em UMA migracao.
- Voce NAO aplica em producao e NAO publica. Quem aplica o SQL no Supabase e publica sou eu.
- Se concluir que precisa de algo que nao seja aditivo, PARE e me avise antes de continuar.

## Como trabalhar

1. Escreva docs/plano-pagamento-fornecedor.md curto, com as regras financeiras e as suposicoes adotadas. Nao espere aprovacao: siga.
2. Implemente os 3 passos.
3. Testes novos: campo vazio (regressao), pago menor, pago maior, modo "Os dois" combinado, cartao da agencia, edicao com conta ja paga, cancelamento, estorno, isolamento por agencia, permissao, e os fluxos do botao (quitar, sinal, valor final, a mais). Suite inteira, lint e build verdes.
4. Teste no navegador local com o banco de demonstracao (prisma/dev.db), nunca producao. Desta vez SALVE de verdade uma venda com valor pago menor e outra com valor pago maior, e use o botao "Pagar fornecedor" nos quatro casos. Faca copia do dev.db antes e restaure depois. Encerre o servidor dev ao terminar.
5. Antes de qualquer deploy, salve o smoke "antes" contra a producao atual (login, rotas protegidas, crons, webhooks; so leitura, sem login e sem criar nada) num arquivo do seu scratchpad, junto com o script para eu rodar o "depois".
6. Commit e git push origin main. Se o auto mode bloquear o push, pare e me diga.
7. PARE antes do deploy.

## O que entregar

Relatorio completo em docs/relatorio-pagamento-fornecedor.md e um resumo na tela, em portugues simples:
- como usar o campo e o botao;
- as regras financeiras adotadas, com os dois exemplos acima em numeros;
- como a bonificacao entra na comissao do vendedor;
- o SQL exato para PostgreSQL, o caminho do arquivo da migracao, o que ele faz e o SQL para desfazer;
- o que foi testado e o que NAO foi testado;
- os alerts nativos que ainda existem;
- o caminho do smoke "antes" e do script do "depois";
- o commit e a versao a usar no rollback.
