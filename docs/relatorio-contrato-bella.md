# Contrato novo: Recibo + Contrato (modelo da Bella Sul) — piloto Azul Viagens

Branch `feat/contrato-bella` (a partir de `main` = `abf0bbc`). Sem push e sem deploy. Nada foi aplicado em produção.

## O que mudou (em linguagem simples)

O contrato que a agência manda ao cliente agora tem **duas partes**, como no modelo da Bella Sul:

**1. Recibo** ("como se fosse uma nota fiscal"), montado sozinho com os dados da venda:
- cabeçalho da agência: nome fantasia, razão social, CNPJ, endereço, telefone, **site** (campo novo em Configurações → Agência) e e-mail, com a logo se houver;
- "RECIBO - VENDA Nº {código} - {data da venda}";
- dados do pagante: nome, endereço, bairro, cidade/UF, CEP, CPF/CNPJ (passaporte/RNE para estrangeiro), RG, e-mail e telefones;
- a declaração de quitação com o valor total **por extenso** (ex.: "R$ 22.140,00 (VINTE E DOIS MIL CENTO E QUARENTA REAIS)");
- um quadro por produto: aéreo (cia, localizador, período e os trechos de voo cadastrados na venda, com dia da semana e horário), seguro (fornecedor, datas, documento, plano), hotel/pacote/outros (fornecedor, datas, serviços inclusos). Em cada um: passageiros, valor, abatimentos, taxas e total;
- **Formas de pagamento**: uma linha por forma com que o **cliente** pagou — à agência (PIX, cartão, boleto..., agrupadas por forma, com os vencimentos) e direto ao fornecedor ("FRT Operadora de Turismo: Cartão de crédito em 10 parcelas — R$ 5.260,00", "Parcelas e vencimentos conforme contrato com o fornecedor");
- totais (produtos, abatimentos, taxas, total), local e data, assinaturas da agência e do pagante.

**2. Contrato**, sem valores: as 12 cláusulas do modelo (pagante × passageiro; serviços contratados; documentação 3.1–3.9; seguro viagem; cancelamentos com multa administrativa; confirmação de pagamento; bagagens; diversos 8.1–8.15; duty free; roubos/perdas; meia-entrada; foro), com **a agência no lugar da Bella Sul** (nenhum nome/CNPJ da Bella no texto). Em toda página: VENDA Nº, CONTRATADA + CNPJ, CONTRATANTE + CPF/CNPJ.

**Como a agência pagou o fornecedor nunca aparece** para o cliente: cartão da agência, faturado, valor pago ao fornecedor, custo, comissão, over e margem não entram no documento. O quadro de pagamentos só recebe uma lista fechada de campos (o que o cliente pagou), e há teste garantindo isso.

**PDF** ("Baixar PDF" e o envio pelo Frédy): páginas A4 com o cabeçalho de cada parte repetido em toda página, rodapé "Este documento faz parte da Venda nº X e do Contrato/Recibo de mesma numeração", "Recibo - Página X de Y" e "Contrato - Página X de Y" separados, e linha de tabela nunca cortada no meio (se não cabe, vai inteira para a próxima página, repetindo o cabeçalho da tabela). "Imprimir / salvar PDF" do navegador também repete cabeçalho/rodapé e começa o contrato em página nova (só não numera as páginas — o PDF oficial numera).

Contratos antigos continuam como estavam: os já emitidos/enviados/assinados mantêm o texto emitido, e o PDF deles continua o de texto.

## Como a agência edita

### 1. Modelo da agência — Contratos → Modelos
- **Agência nova** ("Carregar modelo padrão"): já nasce com o Recibo + Contrato.
- **Agência que já tinha modelos em texto** (caso da Azul): aparece o quadro "Novo modelo: Recibo + Contrato", com o campo **Cidade do foro** e o botão **Usar Recibo + Contrato**. Ao clicar, o modelo novo passa a valer para todos os produtos, as prévias ainda não emitidas são refeitas no formato novo, e os modelos antigos ficam guardados (podem ser reativados desativando o novo).
- No modelo dá para: editar cada cláusula (título + texto), **subir/descer**, **incluir** e **excluir**; mudar a **multa administrativa** (%), a **cidade do foro**, a **declaração de quitação** do recibo e as **observações padrão**; **Restaurar padrão** (volta cláusulas, declaração e multa ao texto original, mantendo cidade do foro e observações). Salvar continua criando uma nova versão do modelo (a versão aparece na lista e no contrato).
- Numeração automática: a cláusula na posição N vira "N. Título", e as linhas que começam com "3.1", "3.2"… passam a "N.1", "N.2" conforme a posição.
- Variáveis que podem ser usadas no texto: `{{agencia.razao_social}}`, `{{agencia.nome_fantasia}}`, `{{agencia.documento}}`, `{{agencia.endereco}}`, `{{agencia.telefone}}`, `{{agencia.email}}`, `{{agencia.site}}`, `{{cliente.nome}}`, `{{cliente.identificacao}}`, `{{venda.codigo}}`, `{{venda.data}}`, `{{venda.valor_total}}`, `{{venda.valor_extenso}}`, `{{multa_cancelamento}}` (sai "5% (cinco por cento)"), `{{foro_cidade}}` etc. (lista na lateral da tela, clique para copiar).
- Sem cidade do foro o contrato não pode ser emitido; o aviso no contrato leva direto para Contratos → Modelos.

### 2. Contrato de cada venda — tela do contrato (Vendas → Preparar contrato / Contratos)
- **Ajustar texto desta venda**: abre as cláusulas e as observações daquele contrato para editar (mesmo editor do modelo). Salvar vale **só para essa venda**; o modelo da agência não muda. O ajuste fica guardado no contrato e continua valendo quando se clica em "Atualizar prévia".
- **Voltar ao modelo**: descarta o ajuste e refaz a prévia com o modelo da agência.
- Pode ajustar enquanto o contrato está "em preparação" ou "aguardando envio" (se já estava emitido, volta para "em preparação" e precisa emitir de novo). Depois de enviado ao cliente, não muda (cancelar e reabrir, como antes).
- O recibo (produtos, valores, formas de pagamento) sempre sai dos dados da venda — para mudar, edita-se a venda.
- Se a venda muda depois de emitido, continua o aviso "A venda foi alterada depois da emissão" e o documento emitido não muda (testado e conferido no navegador, captura 07).
- Emitir grava o "local e data" com o dia da emissão. Fluxo de envio (ZapSign, Frédy, balcão) igual: o PDF enviado pelo Frédy já sai no formato novo; a ZapSign continua recebendo o texto (`content`), que agora é a versão em texto do recibo + contrato.
- Contrato da viagem (várias vendas) também sai no formato novo: um recibo com os produtos e pagamentos de todas as vendas (cada linha indica a venda).

## Onde está no código
- `src/lib/contract-doc.ts` — tipos do documento, **`buildClientPayments`** (quadro de formas de pagamento, isolado para ajustar depois que a branch `feat/ajustes-call-17-12` mudar o financeiro), numeração das cláusulas e versão em texto.
- `src/lib/contract-defaults.ts` — cláusulas, declaração e configurações padrão.
- `src/lib/extenso.ts` — valor e percentual por extenso.
- `src/server/services/contract-document.ts` — monta o documento a partir da venda/viagem, do modelo e do ajuste por venda.
- `src/server/services/contracts.ts` — escolha do modelo (Recibo + Contrato tem prioridade quando ativo), prévia, emissão, ajuste/voltar ao modelo, ativação.
- `src/server/services/contract-pdf-doc.ts` — PDF; `src/components/contract-document.tsx` — tela/impressão.
- Telas: `contratos/modelos/templates-editor.tsx`, `contratos/[id]/page.tsx` + `contract-text-editor.tsx`, `components/contract-clauses-editor.tsx`.
- Não mexi no pagamento da agência ao fornecedor nem no "over recebido do cliente" (branch paralela).

## Migração (somente aditiva) — `prisma/migrations/20261217120000_contrato_recibo/migration.sql`

```sql
ALTER TABLE "Company" ADD COLUMN "website" TEXT;

ALTER TABLE "ContractTemplate" ADD COLUMN "format" TEXT NOT NULL DEFAULT 'TEXTO';
ALTER TABLE "ContractTemplate" ADD COLUMN "clausesJson" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "ContractTemplate" ADD COLUMN "settingsJson" TEXT NOT NULL DEFAULT '{}';

ALTER TABLE "Contract" ADD COLUMN "documentJson" TEXT;
ALTER TABLE "Contract" ADD COLUMN "overridesJson" TEXT;
```

Modelos existentes ficam `format = 'TEXTO'` (como hoje) e contratos existentes ficam com `documentJson` nulo (continuam pelo texto emitido). **Não foi aplicada em produção.**

### Reversão (só se precisar desfazer)
Antes, voltar o código para `main`. Apaga os ajustes por venda e o documento estruturado; o modelo Recibo + Contrato fica com texto vazio (convém desativá-lo antes).

```sql
ALTER TABLE "Contract" DROP COLUMN "overridesJson";
ALTER TABLE "Contract" DROP COLUMN "documentJson";
ALTER TABLE "ContractTemplate" DROP COLUMN "settingsJson";
ALTER TABLE "ContractTemplate" DROP COLUMN "clausesJson";
ALTER TABLE "ContractTemplate" DROP COLUMN "format";
ALTER TABLE "Company" DROP COLUMN "website";
```

## Verificação
- `npm run lint` (tsc): ok.
- `npm test`: 394 de 395 passam. Testes novos em `tests/contract-recibo.test.ts` (36): valor por extenso (23 casos, incluindo centavos, "mil e quarenta", "um milhão de reais"), percentual por extenso, quadro de pagamentos (uma linha por forma; total fecha; **nenhum dado interno** — custo, cartão da agência, valor pago, comissão, over, vencimento do repasse), numeração das cláusulas, recibo completo de uma venda com aéreo + seguro + pacote e voos, **edição por venda** (não muda o modelo, sobrevive a "Atualizar prévia", "voltar ao modelo" desfaz, bloqueio depois de enviado, outro vendedor não edita), emissão + PDF, desatualizado sem mudar o emitido, contrato da viagem e agência com modelos antigos (emitido não muda). Testes antigos do contrato da viagem passaram a criar os modelos em texto explicitamente (o fluxo antigo continua coberto).
  - A falha restante é **anterior a esta branch e não tem relação com contratos**: `tests/sale-flow.test.ts > atualiza o fluxo de caixa…` espera a venda "PARCIAL", mas como hoje é 17/12/2026 a parcela de 15/12/2026 já venceu e ela fica "ATRASADO". Rodei o mesmo teste em `main` (`abf0bbc`) e falha igual.
- `npm run build`: ok.
- Navegador (dev em SQLite, porta 3302; `prisma/dev.db` copiado antes e restaurado no fim, idêntico ao original): venda de demonstração com aéreo ITA (4 trechos), seguro Vital Card e pacote FRT; o cliente pagou à agência por PIX e cartão e pagou a FRT direto com cartão em 10x e boleto em 10x (o aéreo foi pago pela agência com o cartão da agência — **não aparece** no documento). Capturas e PDFs em `docs/capturas-contrato-bella/`:
  - `01-modelos-recibo-contrato.png` — tela de modelos (cláusulas, multa, foro, declaração, restaurar padrão);
  - `02-previa-recibo-contrato.png` — prévia completa; `03-ajustar-texto-desta-venda.png`; `04-previa-com-ajuste.png`;
  - `05-contrato-emitido.png`; `06-venda-demonstracao.png`; `07-desatualizado-apos-editar-venda.png`;
  - `recibo-contrato-venda-demonstracao.pdf` — PDF oficial (2 páginas de recibo + 4 de contrato);
  - `impressao-navegador.pdf` — "Imprimir / salvar PDF" do navegador;
  - `08-lado-a-lado-*.png` — Bella Sul (esquerda) × novo (direita): recibo página 1 e 2 e contrato página 1.
- Comparação com a Bella Sul: mesma ordem e mesmos blocos (cabeçalho, pagante, declaração, quadros por produto com voos/passageiros/valores, quadro de pagamentos, totais, local/data, assinaturas, rodapés cruzados e paginação por parte; cabeçalho VENDA/CONTRATADA/CONTRATANTE em toda página do contrato). Diferenças propositais: o quadro se chama "Formas de pagamento" e inclui também o que foi pago à agência; não há coluna "Centro de custo" (dado interno); o extenso segue a norma ("vinte e dois mil cento e quarenta", a Bella escreve "vinte e dois mil e cento e quarenta"); a cláusula 4 tinha dois "4.2" e virou 4.1–4.3; as referências à Receita apontam para gov.br/receitafederal.

## Riscos e pontos de atenção
- **Ativar na Azul**: depois do deploy e da migração, alguém da agência precisa clicar em "Usar Recibo + Contrato" (Contratos → Modelos) e informar a cidade do foro. Até lá elas seguem no modelo antigo. Para o `dev.db` local, rodar `npx prisma db push` (o arquivo foi restaurado sem as colunas novas, como estava).
- **Texto jurídico**: é o texto da Bella adaptado (genérico, sem o nome dela). Vale a revisão jurídica da Azul, como já avisava a tela de modelos.
- **Ao ativar**, todas as prévias não emitidas da agência são refeitas no formato novo (na demonstração foram 149). Emitidos/enviados/assinados não mudam.
- **ZapSign** continua recebendo o texto (markdown) — o cliente assina a versão em texto do recibo + contrato (tem tudo, mas sem o layout de tabelas). Próximo passo sugerido: enviar o PDF (`base64_pdf`) para a ZapSign; não fiz agora para não mexer num fluxo que não dá para testar contra a API real daqui.
- **Datas por produto**: a venda não guarda datas por produto, então seguro/hotel/pacote usam o início e o fim da viagem da venda. Os voos são da venda e saem no primeiro produto aéreo.
- **Passageiros**: a venda não liga passageiro a produto, então cada quadro lista os passageiros da venda (sem passageiro cadastrado, sai o cliente).
- **Parcelas da agência**: o plano de recebimento não guarda "cartão em Nx", então sai "Cartão de crédito" com o vencimento; quando a branch do financeiro trouxer isso, o ajuste é só em `buildClientPayments`.
- Referências internas no texto ("no item anterior") não são renumeradas ao reordenar; só os subitens no começo da linha.
- A impressão do navegador não numera as páginas por parte (limitação do navegador); o PDF oficial numera.
- Logo em WEBP não entra no PDF (o pdf-lib só aceita PNG/JPG); na tela aparece.
