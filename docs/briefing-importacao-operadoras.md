# Briefing: importar vendas das operadoras (pedido da cliente)

## Contexto
- Sistema: Frédy Gestão (este repo, `teixeirzkj/painelgestaofredy`). Produção: https://gestao.teteatete.com.br (Cloudflare Workers / OpenNext, `npm run cf:deploy`). Banco Postgres (Neon).
- A agência hoje lança a venda na operadora, clica em **Importar** no Monde e a venda aparece pronta. Lançar à mão no nosso sistema demora. Ela quer o mesmo aqui.
- Operadoras pedidas: **Azul Viagens (Azul agências), BWT, FRT Operadora, FRT Consolidadora, Orinter**.
- Decisão do usuário: fazer **os dois caminhos**:
  1. **Atalho via Monde** (agora): a venda continua indo da operadora para o Monde pelo "Importar" de sempre, e o nosso sistema puxa do Monde pela API oficial (o site do Monde diz que a API, inclusa no plano, dá acesso a vendas, financeiro, pessoas, orçamentos e tarefas). Já existe código Monde no repo: `src/components/monde-import.tsx`, `src/app/api/integracoes/monde/webhook/[key]/route.ts`, importação de clientes do Monde. O `PROXIMOS_PASSOS.md` dizia que a API "não entrega vendas" — **verifique de novo na documentação atual da API do Monde** se há endpoint de vendas e use-o; se de fato não houver, registre e explique alternativas (ex.: webhook do Monde, exportação).
  2. **Integração direta com as operadoras** (base pronta agora, ligar quando chegarem as credenciais).

## Como o Monde faz (pesquisado na central de ajuda do Monde, ajuda.monde.com.br)
| Operadora | Sistema / padrão | Busca | Observações |
|---|---|---|---|
| Orinter | **Infotravel** (Infotera) — código da agência + liberação de API; a operadora precisa liberar o parceiro no Infotravel dela | nº do documento (reserva/localizador/voucher) ou data | importa hospedagem, pacote, aéreo, seguro, serviços, transfer, excursão; trem e serviços cancelados não vêm; pagamento direto à agência não vem; pacote com valor único vira 1 produto Pacote; data da venda = data de confirmação |
| BWT | **Infotravel** ou **Wooba API Sales** | localizador ou data | Wooba: aluguel de carro, hospedagem, aéreo, seguro |
| FRT Operadora | **CompreFácil (Genius)** ou **Infotravel** | nº do **orçamento** (não o localizador) | |
| FRT Consolidadora | **Wooba API Sales**, URL `https://frtconsolidadora.tur.br/`, usuário/senha de API Sales, "Inibir restrição de IP = Sim" | localizador ou data | aéreo, hospedagem, locação |
| Azul Viagens | sistema próprio da Azul (credencial pedida a elaine.souza@voeazul.com.br c/c nucleocomercialazv@voeazul.com.br; até 30 dias) | **só por data** (localizador vem como informação) | sem encargos e sem pagamentos |

Documentação pública útil:
- Infotravel API: https://developers.infotravel.com.br/pt/api (auth `POST /api/v1/authenticate` com username/password/client/agency; token Bearer), backoffice: https://developers.infotravel.com.br/pt/api/backoffice (busca/check de reservas), prontidão de produção: https://developers.infotravel.com.br/pt/prg
- Liberação de backoffice pela operadora: https://infotera.movidesk.com/kb/pt-br/article/611156
- Wooba developer: https://www.wooba.com.br/developer
- Genius/CompreFácil e Azul Viagens: sem documentação pública encontrada — deixar o conector preparado (interface) e registrar o que precisa pedir.

## O que construir agora
1. **Plano curto** em `docs/plano-importacao-operadoras.md` (decisões, mapeamento de campos, o que depende de terceiros). Copie este briefing para `docs/briefing-importacao-operadoras.md`. Siga sem esperar aprovação.
2. **Arquitetura de conectores** plugável por agência (multi-tenant): interface `SupplierConnector` com `testCredentials`, `searchByLocator`, `searchByDate`, `fetchBooking` → formato normalizado (cliente/pagador, passageiros, produtos/serviços com tipo, datas, valores de venda/custo/taxas/comissão/over quando houver, operadora/fornecedor, localizador/reserva/orçamento, status, moeda). Conectores: `monde` (atalho), `infotravel` (Orinter, BWT, FRT Operadora — parametrizado por fornecedor: domínio, client, código da agência, identificador do fornecedor), `wooba` (FRT Consolidadora, BWT — URL do webservice + usuário/senha), `genius` (FRT CompreFácil — stub) e `azulViagens` (stub). Implemente Infotravel e Wooba a partir da documentação pública, com testes usando respostas simuladas (fixtures) — **não invente endpoints**: onde a doc não for acessível ou clara, deixe marcado e documente.
3. **Configurações → Integrações**: cadastro das credenciais por operadora (somente admin; segredos criptografados no banco, nunca exibidos depois de salvos, nunca em log), botão "Testar conexão", e vínculo com o cadastro do fornecedor/operadora já existente (para conta a pagar, over e fatura irem para quem fatura).
4. **Vendas → "Importar da operadora"**: escolher operadora → buscar por localizador/reserva/orçamento (conforme a operadora) ou por data → lista de reservas encontradas → **tela de conferência** com a venda pré-preenchida (cliente casado com cadastro existente por CPF/e-mail ou novo; vendedor; produtos; valores) e avisos do que não veio (ex.: pagamentos, encargos na Azul) → salvar. Ao salvar, usar o MESMO fluxo de criação de venda que já gera parcelas, contas a pagar, comissão, reservas e eventos. **Sem duplicar**: guardar origem + id externo e avisar se já foi importada (oferecer abrir a existente). Registrar log/auditoria de cada importação.
5. Operadora sem credencial configurada: aparece na lista como "não configurada" com o passo a passo de como pedir a credencial (texto pronto de e-mail para a agência mandar à operadora).
6. **Documento para a agência**: `docs/como-pedir-credenciais-operadoras.md` com o e-mail-modelo para cada operadora e o que pedir, incluindo a liberação do nosso sistema como parceiro no Infotravel.
7. **Documento para o dono do sistema**: o que ele precisa fazer para virar parceiro/backoffice na Infotera (Infotravel) e na Wooba (cadastro de parceiro, checagem de prontidão), e o que pedir à FRT (Genius) e à Azul.

## Regras
- Siga as convenções do repo (leia `AGENTS.md`, `README.md`, `MONDE_GAP_ANALYSIS.md`, `PROXIMOS_PASSOS.md`). Next.js desta versão tem mudanças: leia a doc em `node_modules/next/dist/docs/` antes de mexer.
- Migrações só aditivas e compatíveis. Isolamento entre agências (tenant) em todas as consultas, com teste.
- `npm run lint` e `npm test` verdes; adicionar testes dos conectores (fixtures), do mapeamento e da deduplicação.
- **NÃO publicar em produção ainda.** Deixe tudo pronto e testado localmente e me resuma: o que foi feito, o que ficou como stub, e o que depende da cliente/operadoras/Monde. Eu confirmo com o usuário antes do deploy.
- Nenhuma credencial real no código, em log ou em docs.
- Atualize `MONDE_GAP_ANALYSIS.md` (linha "Importação de vendas de portais de fornecedores") e `PROXIMOS_PASSOS.md`.
