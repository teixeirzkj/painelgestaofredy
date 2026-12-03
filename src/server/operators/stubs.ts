/**
 * Conectores preparados, aguardando a especificação do fornecedor. Nenhum endpoint é presumido: guardam a
 * configuração (validada e criptografada) e respondem com a explicação do que falta. Quando a documentação
 * chegar, basta implementar testCredentials/search/fetchBooking aqui e marcar ready = true.
 *
 * - Wooba "API Sales" (FRT Consolidadora; BWT como alternativa): a especificação não é pública. O site da Wooba
 *   (wooba.travel/desenvolvedores, lido em 03/12/2026) lista Travellink, Woopay, SafeGuard, Wooffice e CRS360, mas
 *   não a API Sales; o acesso é pelo time de integração (cadastro → reunião → credencial de sandbox →
 *   homologação). Pelo que o Monde pede à agência: URL do webservice da consolidadora, usuário e senha da
 *   API Sales e "Inibir restrição de IP = Sim"; busca por localizador ou por data; aéreo, hospedagem e locação.
 * - Genius / CompreFácil (FRT Operadora): sem documentação pública. O Monde busca pelo número do ORÇAMENTO.
 * - Azul Viagens (sistema próprio): sem documentação pública. O Monde busca só por data (o localizador vem como
 *   informação) e a reserva vem sem encargos e sem pagamentos. Credencial pedida pela agência à Azul (até 30 dias).
 */
import type { ConnectorField, SupplierConnector } from "./types";
import { notReady } from "./util";

function stub(kind: SupplierConnector["kind"], label: string, fields: ConnectorField[], searchModes: SupplierConnector["searchModes"], why: string): SupplierConnector {
  const fail = async (): Promise<never> => {
    throw notReady(why);
  };
  return { kind, label, ready: false, pendingNote: why, fields, searchModes, testCredentials: fail, searchByLocator: fail, searchByDate: fail, fetchBooking: fail };
}

export const woobaConnector = stub(
  "WOOBA",
  "Wooba API Sales",
  [
    { key: "baseUrl", label: "URL do webservice (API Sales)", placeholder: "https://dominio-da-consolidadora/", required: true, hint: "Ex.: a FRT Consolidadora usa https://frtconsolidadora.tur.br/" },
    { key: "username", label: "Usuário da API Sales", required: true },
    { key: "password", label: "Senha da API Sales", secret: true, required: true },
  ],
  ["LOCATOR", "DATE"],
  "A Wooba ainda não entregou a especificação da API Sales (ela não é pública).",
);

export const geniusConnector = stub(
  "GENIUS",
  "Genius / CompreFácil",
  [
    { key: "baseUrl", label: "Endereço do webservice", placeholder: "https://…", required: true },
    { key: "username", label: "Usuário", required: true },
    { key: "password", label: "Senha", secret: true, required: true },
    { key: "agencyCode", label: "Código da agência na operadora" },
  ],
  ["LOCATOR"],
  "A FRT/Genius ainda não entregou a documentação da integração de backoffice do CompreFácil.",
);

export const azulViagensConnector = stub(
  "AZUL_VIAGENS",
  "Azul Viagens",
  [
    { key: "baseUrl", label: "Endereço do webservice", placeholder: "https://…", hint: "Informado pela Azul Viagens junto com a credencial." },
    { key: "username", label: "Usuário", required: true },
    { key: "password", label: "Senha", secret: true, required: true },
    { key: "agencyCode", label: "Código da agência na Azul Viagens" },
  ],
  ["DATE"],
  "A Azul Viagens ainda não entregou a credencial e a documentação da integração.",
);
