/**
 * Operadoras pedidas pela agência e como cada uma se conecta (levantado na central de ajuda do Monde,
 * ajuda.monde.com.br). Cada agência escolhe, por operadora, um dos conectores permitidos.
 */
import type { ConnectorKind, SearchMode, SupplierConnector } from "./types";
import { infotravelConnector } from "./infotravel";
import { azulViagensConnector, geniusConnector, woobaConnector } from "./stubs";
import { mondeConnector } from "./monde";

export const CONNECTORS: Record<ConnectorKind, SupplierConnector> = {
  INFOTRAVEL: infotravelConnector,
  WOOBA: woobaConnector,
  GENIUS: geniusConnector,
  AZUL_VIAGENS: azulViagensConnector,
  MONDE: mondeConnector,
};

export type OperatorKey = "ORINTER" | "BWT" | "FRT_OPERADORA" | "FRT_CONSOLIDADORA" | "AZUL_VIAGENS";

export type OperatorInfo = {
  key: OperatorKey;
  label: string;
  connectors: Exclude<ConnectorKind, "MONDE">[];
  /** nome do campo de busca na tela (o que a operadora chama de número da reserva) */
  locatorLabel: string;
  /** padrões sugeridos na configuração */
  defaults?: Partial<Record<string, string>>;
  /** o que não vem da operadora (aparece na conferência) */
  notes: string[];
  /** a quem pedir a credencial e o que pedir (texto pronto de e-mail) */
  request: { to: string; subject: string; body: string };
};

const SIGN = "\n\nAtenciosamente,\n[Nome do responsável]\n[Agência] · CNPJ [00.000.000/0000-00]\n[Telefone]";
const PARTNER = "Frédy Gestão (sistema de gestão da agência)";

export const OPERATORS: Record<OperatorKey, OperatorInfo> = {
  ORINTER: {
    key: "ORINTER",
    label: "Orinter",
    connectors: ["INFOTRAVEL"],
    locatorLabel: "Nº da reserva no Infotravel",
    notes: [
      "Pagamentos que o cliente fez direto à agência não vêm da operadora: lance as parcelas.",
      "Trem e serviços cancelados não vêm.",
      "Pacote com valor único entra como um produto Pacote.",
      "A data da venda é a data de confirmação da reserva.",
    ],
    request: {
      to: "Comercial/backoffice da Orinter (seu executivo de contas)",
      subject: "Liberação de acesso de backoffice (API Infotravel) para a agência [Agência]",
      body: `Olá,\n\nSomos a agência [Agência], código [código da agência na Orinter]. Queremos importar automaticamente as nossas reservas da Orinter para o nosso sistema de gestão, ${PARTNER}.\n\nPara isso, pedimos:\n1. A liberação do nosso sistema como parceiro de Backoffice no Infotravel da Orinter (Produtos > Conectores > Central de integrações > Distribuição), com a permissão "Backoffice" e somente a nossa unidade.\n2. Os dados de acesso da integração: endereço (domínio) do Infotravel, client (sigla), código da agência, usuário e senha da integração.\n3. Se for exigido cadastro de IP, nos avisem para enviarmos os endereços do sistema.\n\nNão precisamos de acesso para emitir ou cancelar reservas, apenas consultar as reservas da nossa agência.${SIGN}`,
    },
  },
  BWT: {
    key: "BWT",
    label: "BWT Operadora",
    connectors: ["INFOTRAVEL", "WOOBA"],
    locatorLabel: "Localizador / nº da reserva",
    notes: ["Pagamentos do cliente não vêm da operadora: lance as parcelas.", "Pela Wooba vêm aluguel de carro, hospedagem, aéreo e seguro."],
    request: {
      to: "Comercial/backoffice da BWT (seu executivo de contas)",
      subject: "Acesso de integração de backoffice para a agência [Agência]",
      body: `Olá,\n\nSomos a agência [Agência], código [código da agência na BWT]. Queremos importar as nossas reservas da BWT para o nosso sistema de gestão, ${PARTNER}.\n\nPodem nos informar qual integração vocês liberam para backoffice (Infotravel ou Wooba API Sales) e nos enviar os dados de acesso?\n- Infotravel: liberação do nosso sistema como parceiro de Backoffice (permissão "Backoffice", só a nossa unidade) e endereço do Infotravel, client, código da agência, usuário e senha da integração.\n- Wooba API Sales: URL do webservice, usuário e senha da API Sales, com a restrição de IP desativada (ou a lista de IPs que devemos enviar).\n\nPrecisamos apenas consultar as reservas da nossa agência.${SIGN}`,
    },
  },
  FRT_OPERADORA: {
    key: "FRT_OPERADORA",
    label: "FRT Operadora",
    connectors: ["INFOTRAVEL", "GENIUS"],
    locatorLabel: "Nº do orçamento (não o localizador)",
    notes: ["Busque pelo número do ORÇAMENTO, não pelo localizador.", "Pagamentos do cliente não vêm da operadora: lance as parcelas."],
    request: {
      to: "Comercial/backoffice da FRT Operadora (seu executivo de contas)",
      subject: "Acesso de integração de backoffice (CompreFácil/Genius ou Infotravel) para a agência [Agência]",
      body: `Olá,\n\nSomos a agência [Agência], código [código da agência na FRT]. Queremos importar as nossas reservas da FRT Operadora para o nosso sistema de gestão, ${PARTNER}, pelo número do orçamento.\n\nPodem nos informar qual integração vocês liberam para backoffice (CompreFácil/Genius ou Infotravel) e enviar:\n- a documentação técnica da consulta de orçamentos/reservas (para o nosso fornecedor de sistema);\n- os dados de acesso: endereço do webservice, usuário, senha e código da agência;\n- se houver restrição de IP, como enviar os IPs do sistema.\n\nPrecisamos apenas consultar as reservas da nossa agência.${SIGN}`,
    },
  },
  FRT_CONSOLIDADORA: {
    key: "FRT_CONSOLIDADORA",
    label: "FRT Consolidadora",
    connectors: ["WOOBA"],
    locatorLabel: "Localizador",
    defaults: { baseUrl: "https://frtconsolidadora.tur.br/" },
    notes: ["Vêm aéreo, hospedagem e locação.", "Pagamentos do cliente não vêm da consolidadora: lance as parcelas."],
    request: {
      to: "Suporte/comercial da FRT Consolidadora",
      subject: "Usuário da API Sales (Wooba) para a agência [Agência]",
      body: `Olá,\n\nSomos a agência [Agência], código [código da agência na FRT Consolidadora]. Queremos importar as nossas vendas da FRT Consolidadora para o nosso sistema de gestão, ${PARTNER}.\n\nPedimos:\n1. Um usuário e senha da API Sales (Wooba) para a nossa agência, no webservice https://frtconsolidadora.tur.br/.\n2. A opção "Inibir restrição de IP" ligada (Sim) para esse usuário, ou a lista de IPs que devemos enviar.\n3. Se possível, a documentação técnica da API Sales para o nosso fornecedor de sistema.\n\nPrecisamos apenas consultar as vendas da nossa agência.${SIGN}`,
    },
  },
  AZUL_VIAGENS: {
    key: "AZUL_VIAGENS",
    label: "Azul Viagens",
    connectors: ["AZUL_VIAGENS"],
    locatorLabel: "Data da venda",
    notes: ["Na Azul Viagens a busca é só por data; o localizador vem como informação.", "A reserva vem sem encargos e sem pagamentos: lance as parcelas e as taxas."],
    request: {
      to: "elaine.souza@voeazul.com.br, com cópia para nucleocomercialazv@voeazul.com.br",
      subject: "Credencial de integração de backoffice para a agência [Agência]",
      body: `Olá, Elaine,\n\nSomos a agência [Agência], código [código da agência na Azul Viagens]. Queremos importar as nossas reservas da Azul Viagens para o nosso sistema de gestão, ${PARTNER}, como já é feito com outros sistemas de backoffice.\n\nPedimos a credencial de integração (usuário, senha e código da agência) e, se possível, a documentação técnica para o nosso fornecedor de sistema.\n\nSabemos que o prazo pode ser de até 30 dias. Obrigado!${SIGN}`,
    },
  },
};

export const OPERATOR_KEYS = Object.keys(OPERATORS) as OperatorKey[];
export const isOperatorKey = (v: unknown): v is OperatorKey => typeof v === "string" && v in OPERATORS;

/** Modos de busca de uma operadora com o conector escolhido. */
export function searchModesOf(op: OperatorKey, connector: ConnectorKind): SearchMode[] {
  if (op === "AZUL_VIAGENS") return ["DATE"];
  return CONNECTORS[connector].searchModes;
}
