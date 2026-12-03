/** Utilitários comuns dos conectores de operadoras. */
import { AppError } from "../errors";
import type { BookingStatus } from "./types";

export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
export const str = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
export const digits = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\D/g, "") || null : null);
export const isoDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);
/** Valor decimal (reais com ponto) para centavos. */
export const toCents = (v: unknown) => {
  const n = num(v);
  return n === null ? null : Math.round(n * 100);
};

/** Endereço base de webservice informado pelo administrador: só https, sem usuário/senha, sem barra no fim. */
export function normalizeBaseUrl(raw: string | undefined, label = "o endereço do webservice") {
  const v = (raw ?? "").trim();
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new AppError(`Informe ${label} completo, começando com https://.`);
  }
  if (u.protocol !== "https:") throw new AppError(`Use um endereço https:// para ${label}.`);
  if (u.username || u.password) throw new AppError("O endereço não pode ter usuário e senha.");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** Período de busca: datas válidas, início antes do fim e no máximo 31 dias (as APIs limitam e pesa no rate limit). */
export function checkRange(range: { from: string; to: string }, maxDays = 31) {
  const from = isoDate(range.from);
  const to = isoDate(range.to);
  if (!from || !to) throw new AppError("Informe a data inicial e a final.");
  if (from > to) throw new AppError("A data inicial é depois da final.");
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > maxDays) throw new AppError(`Busque no máximo ${maxDays} dias por vez.`);
  return { from, to };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Situação da reserva no formato da gestão, com um caso padrão para o que não conhecemos. */
export function statusFrom(raw: string | null, map: Record<string, BookingStatus>): BookingStatus {
  if (!raw) return "DESCONHECIDO";
  return map[raw.toUpperCase()] ?? "DESCONHECIDO";
}

export const notReady = (what: string) =>
  new AppError(`${what} Os dados ficam salvos e o conector é ativado assim que a documentação e a credencial forem liberadas.`);
