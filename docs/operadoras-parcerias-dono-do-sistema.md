# Integrações com operadoras: o que o dono do sistema precisa fazer

As credenciais das operadoras são da **agência**: ela pede e cadastra (ver [como-pedir-credenciais-operadoras.md](como-pedir-credenciais-operadoras.md)). Já a **documentação técnica e o cadastro como parceiro** são do sistema (Frédy Gestão). Sem isso, os conectores ficam prontos na estrutura, mas não chegam ao ar.

Situação do código: [plano-importacao-operadoras.md](plano-importacao-operadoras.md).

## 1. Infotera (Infotravel): Orinter, BWT e FRT Operadora

Status: conector implementado para login e consulta por número da reserva. A busca por data/localizador (Backoffice) e o formato exato dos valores dependem da Infotera.

1. **Pedir credenciais e acesso à referência da API**: e-mail para **suporte@infotera.com.br** (canal indicado na doc pública). Informe a empresa (Frédy, CNPJ) e o que será integrado: *backoffice de agências*, só consulta de reservas, sem venda. Peça:
   - cadastro do Frédy Gestão como **parceiro/distribuidor do tipo Backoffice**, para aparecer em "Parceiros disponíveis" na Central de integrações das operadoras;
   - a **chave da referência da API** (o site developers.infotravel.com.br carrega a referência só com chave), em especial o grupo **Backoffice** (busca de reservas por período, localizador e voucher) e o schema completo da reserva (valores por FareType, comissão e líquido);
   - um **ambiente de homologação** (domínio + client/agency de teste).
2. **Production Readiness Gate** (checklist da Infotera antes de liberar produção):
   - renovação do token e nova tentativa no 401: **feito**;
   - backoff no 429: **feito**;
   - mapeamento de status de negócio e de códigos HTTP: **feito**;
   - logs correlacionados por id da reserva: **feito**, via `OperatorImport` e auditoria;
   - idempotência: **feita**, via `externalRef` único;
   - cancelamento por SIMULATION e webhooks: **não se aplica** (só consulta).

   Para certificar: rode o cenário em homologação, envie os logs ao contato Infotera e receba a liberação.
3. **IPs**: no fluxo "Adicionar distribuidor", a operadora cadastra **de 1 a 10 IPs** permitidos. O Cloudflare Workers não sai por IP fixo. Pergunte à Infotera se dá para dispensar a restrição para o parceiro backoffice. Se não der, defina um proxy de saída com IP fixo (decisão de infraestrutura pendente).
4. **Cota de requests**: cada operadora define a cota do parceiro. Peça uma cota compatível com consultas avulsas, de poucas por minuto.
5. Depois de receber a referência: implemente a busca por data/localizador em `src/server/operators/infotravel.ts` (`searchByDate`, `searchByLocator`). Confira `mapInfotravelBooking` com uma reserva real e atualize as fixtures de `tests/operators.test.ts`.

Como a operadora libera um parceiro (artigo da Infotera, "Gestão e liberação de backoffice – Novo Fluxo Infotravel"):

1. Na tela Profissionais, a operadora liga a opção "Central de integrações" para o seu usuário; no Perfil de usuário, faz o mesmo para o perfil.
2. Em Produtos › Conectores › Central de integrações › Distribuição, abre a aba "Parceiros disponíveis", clica em "Importar" e marca a permissão **Backoffice**.
3. Escolhe as unidades: **só a unidade da agência** (a Infotera não recomenda liberar todas).

## 2. Wooba (API Sales): FRT Consolidadora e BWT

Status: conector preparado (configuração e criptografia), aguardando a especificação.

1. Cadastre-se em **https://wooba.travel/desenvolvedores/cadastro/** (ou fale pelo suporte https://support.wooba.travel). O processo informado pela Wooba é: conte o projeto, faça uma reunião com o time de integração, formalize as condições, receba a credencial do sandbox, passe por certificação/homologação e entre em produção.
2. Peça especificamente a **API Sales** (exportação de vendas para backoffice, a usada pelo Monde), que **não aparece** na lista pública de APIs do site (Travellink, Woopay, SafeGuard, Wooffice, CRS360). Peça também:
   - protocolo (REST ou SOAP), autenticação, consulta por localizador e por período, formato da venda;
   - ambiente de teste;
   - como funciona a opção "Inibir restrição de IP".
3. Alternativa: pedir a especificação à **FRT Consolidadora** (é ela quem cria o usuário da API Sales da agência).
4. Implemente em `src/server/operators/stubs.ts` (`woobaConnector`) ou num arquivo próprio e marque `ready: true`.

## 3. FRT Operadora: Genius / CompreFácil

Status: conector preparado, aguardando documentação.

- Pergunte à FRT quem fornece a integração de backoffice do CompreFácil (Genius) e peça a documentação da **consulta por número do orçamento**, a autenticação e o ambiente de teste.
- Se a FRT oferecer Infotravel para a agência, o conector Infotravel já atende: a agência só escolhe "Infotravel" na configuração.

## 4. Azul Viagens

Status: conector preparado, aguardando credencial e documentação.

- A agência pede a credencial a elaine.souza@voeazul.com.br (c/c nucleocomercialazv@voeazul.com.br), com prazo de até 30 dias.
- O sistema precisa da **documentação técnica** da integração de backoffice: consulta **por data**, formato da reserva e autenticação. Peça junto ou logo depois da credencial da agência.
- Pelo que o Monde informa, a reserva vem sem encargos e sem pagamentos. A conferência já avisa isso.

## 5. Monde (atalho, já funciona)

- A agência gera a credencial em *Cadastros › Integrações › API Monde* e conecta em *Vendas › Importar do Monde*. A credencial precisa ter "Visualizar" em Vendas, Pessoas e Contas a pagar e receber.
- Para virar parceiro com "conexão automática" (OAuth, sem a agência copiar a credencial), o cadastro é em https://web.monde.com.br/partners/signup. É opcional.
