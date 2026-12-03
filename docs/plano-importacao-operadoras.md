# Importação de vendas das operadoras: plano e decisões

Pedido da cliente: lançar a venda na operadora e trazê-la pronta para a gestão, como o "Importar" do Monde faz.
Operadoras: **Orinter, BWT, FRT Operadora, FRT Consolidadora e Azul Viagens**. Briefing: [briefing-importacao-operadoras.md](briefing-importacao-operadoras.md).

## Decisões

| Decisão | Por quê |
|---|---|
| **Dois caminhos ao mesmo tempo**: atalho pelo Monde e conector direto por operadora | O atalho funciona hoje, com a credencial do Monde que a agência já tem. O direto depende de credenciais e documentação de terceiros. |
| A **API v3 do Monde entrega vendas** | O `PROXIMOS_PASSOS.md` dizia que não, mas isso valia para a API v2. Na v3 (doc oficial, snapshot de 11/11/2026) existem `GET /sales` (filtros `number`, `date_field`/`date_from`/`date_to`, `status`, `updated_since`, `kind`) e `GET /sales/{id}` (venda completa). Não há filtro por localizador. O repositório já importava vendas do Monde em lote e por webhook. |
| Atalho do Monde grava pela **importação do Monde que já existia** (`importMondeSaleById`) | Ela já traz parcelas, baixas do que foi pago lá, voos, anexos e comissões. Refazer o mapeamento numa tela de conferência perderia isso. A conferência do Monde mostra o resumo e um botão "Importar esta venda". |
| Conector direto grava pela **tela de nova venda pré-preenchida** e pelo **mesmo `createSale`** | É o fluxo que gera parcelas, contas a pagar, comissão, reservas, contrato e eventos. O vendedor confere e completa o que a operadora não manda (pagamentos, vendedor). |
| **Sem duplicar**: `Sale.externalRef` = `op:<OPERADORA>:<id>` (ou `monde:<id>`), único por agência | O índice único já existia. Uma busca marca o que já foi importado. Salvar de novo devolve "já importada na venda V-…". Duas abas salvando juntas caem no índice único e recebem a mesma mensagem. |
| Aviso por **localizador igual** | Uma reserva lançada à mão, ou vinda pelo Monde sem o vínculo, não tem `externalRef`. A conferência avisa se existe outra venda com o mesmo localizador. |
| Produto no modelo **Intermediação**, fornecedor = cadastro vinculado à operadora | A agência recebe do cliente e paga o líquido à operadora. Conta a pagar, over e fatura vão para quem fatura. |
| **Custo** = valor líquido da operadora; sem ele, valor − comissão; sem os dois, 0 com aviso | O mesmo raciocínio do Monde (repasse = valor − parte da agência). |
| Credenciais por agência em `OperatorConnection`, segredos em AES-256-GCM (`src/server/secrets.ts`) | Segue o padrão do token do Frédy e da chave de IA. A tela nunca recebe a senha nem parte dela (mostra só "senha salva em dd/mm/aaaa"). A auditoria registra só "senha alterada: sim/não". |
| Endereço do webservice: só `https`, sem usuário/senha, conferido contra rede interna (SSRF) | O endereço é digitado pelo administrador. Usa `assertPublicHttpsUrl`. |
| Nenhum endpoint presumido | Onde a documentação não é pública, o conector fica preparado (interface e configuração) e responde explicando o que falta. |

## Arquitetura

```
src/server/operators/
  types.ts        interface SupplierConnector + formato normalizado (NormalizedBooking)
  catalog.ts      operadoras, conectores permitidos, modo de busca, avisos e e-mail para pedir credencial
  infotravel.ts   Infotravel/Infotera (Orinter, BWT, FRT Operadora)  ← implementado (ver limites abaixo)
  stubs.ts        Wooba API Sales, Genius/CompreFácil, Azul Viagens   ← preparados, aguardando especificação
  monde.ts        atalho pelo Monde (API v3)                           ← implementado
  mapping.ts      reserva normalizada → venda pré-preenchida + avisos
  util.ts         valores, datas, URL base, status
src/server/services/operator-import.ts   conexões, teste, busca, conferência, deduplicação, registro
src/app/(app)/vendas/importar/           tela "Importar da operadora" e conferência
src/app/(app)/configuracoes/integracoes/operators-client.tsx   credenciais por operadora (só administrador)
prisma/migrations/20261203120000_importacao_operadoras        só tabelas novas (OperatorConnection, OperatorImport)
tests/operators.test.ts                                        conectores com respostas simuladas, mapeamento, dedup, isolamento
```

`SupplierConnector`: `testCredentials`, `searchByLocator`, `searchByDate`, `fetchBooking`. Cada um devolve `BookingSummary` ou `NormalizedBooking`, com cliente, passageiros, produtos (tipo, datas, localizador, prestador, valor, líquido, taxas, comissão, over), situação, moeda, voucher e avisos.

## Fluxo na tela

1. **Vendas › Importar da operadora**. Cartões: Monde (atalho) e as 5 operadoras, com a situação de cada uma: pronta, não configurada ou aguardando a operadora.
2. Operadora não configurada: aparece o passo a passo e o **e-mail pronto** para pedir a credencial, com botão Copiar.
3. A busca é por número ou por data, conforme a operadora. Na lista de reservas, a que já foi importada mostra "Já importada · V-…".
4. **Conferir** abre a tela de nova venda pré-preenchida:
   - cliente casado pelo CPF/CNPJ, e-mail ou passaporte, ou o botão "Cadastrar cliente com os dados da reserva";
   - produtos, passageiros, datas, localizador e observações vêm preenchidos;
   - avisos mostram o que não veio (pagamentos, encargos na Azul, produto cancelado, custo ausente, moeda estrangeira).
5. **Salvar** chama o mesmo `createSale` da nova venda e grava a origem. A importação fica em `OperatorImport` (importada, duplicada ou erro), no log de auditoria (`venda.importada_operadora`) e em "Últimas importações".

## Mapeamento de campos

| Normalizado | Venda na gestão |
|---|---|
| `holder` (contato/pagante) | Cliente: casado por CPF/CNPJ, e-mail ou passaporte, ou cadastrado na conferência |
| `passengers[]` | Passageiros (CPF só quando tem 11 dígitos) e a quantidade de passageiros |
| `products[].type` | Tipo do produto (HOTEL, AEREO, PACOTE, PASSEIO, TRANSFER, LOCACAO, SEGURO, OUTROS) |
| `products[].description` + prestador | Descrição do produto |
| `products[].priceCents` | Valor de venda (com taxas) |
| `netCents` ou `priceCents − commissionCents` | Custo (repasse à operadora) |
| `overCents` | Over |
| `products[].locator` (ou o da reserva) | Localizador do produto |
| menor início / maior fim | Ida / volta da viagem |
| `saleDate` (confirmação) | Data da venda (data futura vira hoje) |
| operadora vinculada | Fornecedor do produto (quem fatura) |
| `externalId`, situação, total e voucher | Observações da venda |
| pagamentos | **não vêm**: o vendedor lança as parcelas |

### Infotravel (o que está confirmado e o que falta)

Confirmado na documentação pública (developers.infotravel.com.br: Autenticação, Ambientes & limites, Fluxos comuns, Erros & status e Webhooks; lida em 03/12/2026):

- caminho `/infotravel/api/v1` no domínio de cada operadora;
- `POST /authenticate` com `{username, password, client, agency}`, que devolve `{accessToken, type, expire_seconds}` (cerca de 24 h). A recusa vem em 400 com `exceptionCode`;
- `GET /booking/{id}` (id numérico; inexistente = 204), com `status`, `contact` (e-mail em `mail`), `bookingAmount`, `urlVoucher` e as listas `bookingHotels`, `bookingFlights`, `bookingTours`, `bookingTickets`, `bookingExperiences` e `bookingPackages` (cada item com `status` e `names`);
- os 21 status da reserva e os 49 tipos de valor (`FareType`);
- limite de 15 requisições por segundo por credencial.

**Falta**, porque está na referência da API, que exige chave da Infotera:

1. Os endpoints do grupo **Backoffice** (busca por período, localizador e voucher). Por isso, hoje a busca é só pelo número da reserva.
2. O formato exato dos valores (onde ficam tarifa, taxas e comissão). A leitura é tolerante e foi testada com respostas simuladas. **Antes de ligar em produção, confira o mapeamento com uma reserva real em homologação.**

### Wooba API Sales, Genius/CompreFácil e Azul Viagens

Não há especificação pública. A Wooba lista outras APIs no site, mas não a API Sales, e o acesso passa pelo time de integração. Os três conectores já guardam a configuração (URL, usuário e senha, criptografada) e respondem "aguardando documentação". Quando a especificação chegar, basta implementar o arquivo `stubs.ts` (ou um arquivo próprio) e marcar `ready = true`. A tela, a conferência, a venda e a deduplicação já funcionam para qualquer conector.

## O que depende de terceiros

| Quem | O quê |
|---|---|
| **Agência** | Pedir as credenciais às operadoras: modelos de e-mail em [como-pedir-credenciais-operadoras.md](como-pedir-credenciais-operadoras.md) e na própria tela. Para o atalho, conectar o Monde com a credencial da API. |
| **Orinter / BWT / FRT (Infotravel)** | Liberar o sistema como parceiro de Backoffice na Central de integrações e cadastrar os IPs, se exigido. Entregar domínio, client, agência, usuário e senha. |
| **Infotera** | Cadastro do sistema como parceiro/backoffice. Chave da referência da API (Backoffice e formato dos valores). Homologação e Production Readiness Gate. |
| **Wooba / FRT Consolidadora** | Especificação da API Sales e usuário com "Inibir restrição de IP = Sim". |
| **FRT (Genius)** | Documentação da consulta de orçamentos do CompreFácil. |
| **Azul Viagens** | Credencial e documentação (prazo informado: até 30 dias). |
| **Dono do sistema** | Ver [operadoras-parcerias-dono-do-sistema.md](operadoras-parcerias-dono-do-sistema.md). |

## Riscos e pontos de atenção

- **IP fixo**: o Infotravel pode exigir de 1 a 10 IPs cadastrados no "Adicionar distribuidor", e a Wooba tem restrição de IP. O sistema roda no Cloudflare Workers, que não sai por IP fixo. Pedir "inibir restrição de IP" quando possível. Se não der, um proxy de saída com IP fixo vai precisar ser definido.
- **Cota por operadora**: no Infotravel, cada operadora define a cota do parceiro. O conector repete uma vez no 429 e avisa.
- **Câmbio**: reservas em moeda estrangeira entram com aviso para converter (sem câmbio automático).
- O atalho do Monde exige permissão de financeiro e de editar todas as vendas, porque grava a venda já confirmada com as baixas, como a importação em lote.
