# Como pedir as credenciais das operadoras

Guia para a agência. Com a credencial, a venda feita na operadora entra na gestão pelo **Vendas › Importar da operadora**, sem digitar de novo.

Enquanto a credencial não chega, use o **atalho pelo Monde**: importe a venda no Monde como sempre e depois busque-a em *Vendas › Importar da operadora › Monde*, pelo número da venda no Monde ou pela data.

Os mesmos e-mails aparecem na tela, com o botão **Copiar e-mail**. Troque o que está entre colchetes pelos dados da agência.

Quando a credencial chegar, o administrador cadastra em **Configurações › Integrações › Importação de reservas das operadoras**, escolhe o fornecedor que fatura e clica em **Testar conexão**. A senha fica guardada criptografada e não aparece de novo.

> Nunca mande senha por WhatsApp ou e-mail para o suporte do sistema. Quem cadastra é o administrador da agência, direto na tela.

---

## Orinter (Infotravel)

**Para:** comercial/backoffice da Orinter (seu executivo de contas)
**Assunto:** Liberação de acesso de backoffice (API Infotravel) para a agência [Agência]

> Olá,
>
> Somos a agência [Agência], código [código da agência na Orinter]. Queremos importar automaticamente as nossas reservas da Orinter para o nosso sistema de gestão, Frédy Gestão (sistema de gestão da agência).
>
> Para isso, pedimos:
> 1. A liberação do nosso sistema como parceiro de Backoffice no Infotravel da Orinter (Produtos > Conectores > Central de integrações > Distribuição), com a permissão "Backoffice" e somente a nossa unidade.
> 2. Os dados de acesso da integração: endereço (domínio) do Infotravel, client (sigla), código da agência, usuário e senha da integração.
> 3. Se for exigido cadastro de IP, nos avisem para enviarmos os endereços do sistema.
>
> Não precisamos de acesso para emitir ou cancelar reservas, apenas consultar as reservas da nossa agência.

**O que cadastrar:** endereço do Infotravel, client (sigla), agência (número), usuário e senha.
**Na busca:** o número da reserva no Infotravel.
**Não vem:** pagamentos que o cliente fez direto à agência, trem e serviços cancelados. Pacote com valor único entra como um produto Pacote.

## BWT Operadora (Infotravel ou Wooba)

**Para:** comercial/backoffice da BWT
**Assunto:** Acesso de integração de backoffice para a agência [Agência]

> Olá,
>
> Somos a agência [Agência], código [código da agência na BWT]. Queremos importar as nossas reservas da BWT para o nosso sistema de gestão, Frédy Gestão.
>
> Podem nos informar qual integração vocês liberam para backoffice (Infotravel ou Wooba API Sales) e nos enviar os dados de acesso?
> - Infotravel: liberação do nosso sistema como parceiro de Backoffice (permissão "Backoffice", só a nossa unidade) e endereço do Infotravel, client, código da agência, usuário e senha da integração.
> - Wooba API Sales: URL do webservice, usuário e senha da API Sales, com a restrição de IP desativada (ou a lista de IPs que devemos enviar).
>
> Precisamos apenas consultar as reservas da nossa agência.

**O que cadastrar:** escolha "Infotravel" ou "Wooba API Sales", conforme a resposta da BWT.

## FRT Operadora (CompreFácil/Genius ou Infotravel)

**Para:** comercial/backoffice da FRT Operadora
**Assunto:** Acesso de integração de backoffice (CompreFácil/Genius ou Infotravel) para a agência [Agência]

> Olá,
>
> Somos a agência [Agência], código [código da agência na FRT]. Queremos importar as nossas reservas da FRT Operadora para o nosso sistema de gestão, Frédy Gestão, pelo número do orçamento.
>
> Podem nos informar qual integração vocês liberam para backoffice (CompreFácil/Genius ou Infotravel) e enviar:
> - a documentação técnica da consulta de orçamentos/reservas (para o nosso fornecedor de sistema);
> - os dados de acesso: endereço do webservice, usuário, senha e código da agência;
> - se houver restrição de IP, como enviar os IPs do sistema.
>
> Precisamos apenas consultar as reservas da nossa agência.

**Na busca:** o número do **orçamento** (não o localizador).

## FRT Consolidadora (Wooba API Sales)

**Para:** suporte/comercial da FRT Consolidadora
**Assunto:** Usuário da API Sales (Wooba) para a agência [Agência]

> Olá,
>
> Somos a agência [Agência], código [código da agência na FRT Consolidadora]. Queremos importar as nossas vendas da FRT Consolidadora para o nosso sistema de gestão, Frédy Gestão.
>
> Pedimos:
> 1. Um usuário e senha da API Sales (Wooba) para a nossa agência, no webservice https://frtconsolidadora.tur.br/.
> 2. A opção "Inibir restrição de IP" ligada (Sim) para esse usuário, ou a lista de IPs que devemos enviar.
> 3. Se possível, a documentação técnica da API Sales para o nosso fornecedor de sistema.
>
> Precisamos apenas consultar as vendas da nossa agência.

**O que cadastrar:** URL `https://frtconsolidadora.tur.br/` (já vem sugerida), usuário e senha da API Sales.
**Vem:** aéreo, hospedagem e locação.

## Azul Viagens

**Para:** elaine.souza@voeazul.com.br, com cópia para nucleocomercialazv@voeazul.com.br
**Assunto:** Credencial de integração de backoffice para a agência [Agência]

> Olá, Elaine,
>
> Somos a agência [Agência], código [código da agência na Azul Viagens]. Queremos importar as nossas reservas da Azul Viagens para o nosso sistema de gestão, Frédy Gestão, como já é feito com outros sistemas de backoffice.
>
> Pedimos a credencial de integração (usuário, senha e código da agência) e, se possível, a documentação técnica para o nosso fornecedor de sistema.
>
> Sabemos que o prazo pode ser de até 30 dias. Obrigado!

**Na busca:** só por data (o localizador vem como informação).
**Não vem:** encargos e pagamentos. Lance as parcelas e as taxas na conferência.
