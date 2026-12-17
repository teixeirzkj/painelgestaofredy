/** Variáveis {{...}} dos modelos de contrato e o preenchimento delas. */

/** Variáveis disponíveis nos modelos de contrato. */
export const CONTRACT_VARIABLES: { key: string; label: string; required?: boolean }[] = [
  { key: "agencia.nome", label: "Nome da agência", required: true },
  { key: "agencia.razao_social", label: "Razão social da agência" },
  { key: "agencia.nome_fantasia", label: "Nome fantasia da agência" },
  { key: "agencia.documento", label: "CNPJ da agência" },
  { key: "agencia.endereco", label: "Endereço da agência" },
  { key: "agencia.telefone", label: "Telefone da agência" },
  { key: "agencia.email", label: "E-mail da agência" },
  { key: "agencia.site", label: "Site da agência" },
  { key: "cliente.nome", label: "Nome do cliente", required: true },
  { key: "cliente.identificacao", label: "Documento do cliente (CPF, CNPJ, passaporte ou RNE)", required: true },
  { key: "cliente.documento", label: "CPF/CNPJ do cliente (ou passaporte/RNE do estrangeiro)", required: true },
  { key: "cliente.nascimento", label: "Data de nascimento do cliente" },
  { key: "cliente.nacionalidade", label: "Nacionalidade do cliente" },
  { key: "cliente.endereco", label: "Endereço do cliente", required: true },
  { key: "cliente.email", label: "E-mail do cliente" },
  { key: "cliente.telefone", label: "Telefone do cliente" },
  { key: "venda.codigo", label: "Código da venda", required: true },
  { key: "venda.data", label: "Data da venda", required: true },
  { key: "venda.destino", label: "Destino", required: true },
  { key: "venda.inicio", label: "Data de início da viagem", required: true },
  { key: "venda.retorno", label: "Data de retorno" },
  { key: "venda.passageiros", label: "Quantidade de passageiros" },
  { key: "venda.localizador", label: "Localizador" },
  { key: "venda.valor_total", label: "Valor total", required: true },
  { key: "venda.valor_extenso", label: "Valor total por extenso" },
  { key: "venda.produtos", label: "Lista de produtos", required: true },
  { key: "venda.pagamento", label: "Condições de pagamento (como o cliente pagou: à agência e direto ao fornecedor)", required: true },
  { key: "pagamento.cliente_agencia", label: "Pagamentos do cliente à agência (parcelas)" },
  { key: "pagamento.cliente_fornecedor", label: "Pagamentos do cliente direto ao fornecedor" },
  { key: "venda.lista_passageiros", label: "Lista de passageiros" },
  { key: "vendedor.nome", label: "Vendedor" },
  { key: "multa_cancelamento", label: "Multa administrativa da agência em cancelamentos" },
  { key: "foro_cidade", label: "Cidade do foro", required: true },
  { key: "clausulas", label: "Cláusulas específicas do produto (modelo em texto)" },
];

/**
 * Troca as {{variáveis}} pelos valores. Variável vazia vira "[Rótulo não informado]" e, se for obrigatória,
 * entra em `missing` (o contrato não pode ser emitido até completar).
 */
export function fillVariables(text: string, vars: Record<string, string>, missing: Set<string>) {
  return text.replace(/\{\{\s*([a-z_.]+)\s*\}\}/g, (_, key: string) => {
    // pagamento interno da agência ao fornecedor nunca vai para o contrato do cliente
    if (key.startsWith("interno.")) return "";
    const v = vars[key];
    if (!v) {
      const def = CONTRACT_VARIABLES.find((d) => d.key === key);
      if (def?.required) missing.add(def.label);
      return `[${def?.label ?? key} não informado]`;
    }
    return v;
  });
}
