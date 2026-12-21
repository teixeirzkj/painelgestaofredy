/** Erro de negócio com mensagem segura para exibição ao usuário. */
export class AppError extends Error {
  constructor(
    message: string,
    public code: "VALIDATION" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" | "UNAUTHENTICATED" = "VALIDATION",
    public issues?: { field: string; message: string }[],
  ) {
    super(message);
    this.name = "AppError";
  }
}

export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; error: string; issues?: { field: string; message: string }[] };

/** Erros de conexão/driver: a mensagem diz o que houve com a conexão e não traz dados do usuário. */
const CONNECTION_MSG = /connect|connection|conex|terminat|timeout|timed out|socket|ECONN|EPIPE|closed|hung|segunda conex/i;

/**
 * Identificação de um erro inesperado para o log, SEM dados pessoais: tipo, código do Prisma (ex.: P2028 tempo da
 * transação, P2002 chave repetida, P2003 chave estrangeira), código do Postgres e os nomes de modelo/campos.
 * Mensagem só a primeira linha, e só de erro de conexão/driver (ex.: "Connection terminated unexpectedly").
 * O resto da mensagem e os valores não entram aqui (o console.error(e) completo continua logo depois).
 */
export function errorTag(e: unknown): Record<string, unknown> {
  if (!e || typeof e !== "object") return { tipo: typeof e };
  const err = e as { name?: unknown; code?: unknown; meta?: Record<string, unknown> };
  const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 120) : undefined);
  const names = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 10) : str(v));
  const meta = err.meta && typeof err.meta === "object" ? err.meta : {};
  const cause = (meta.driverAdapterError as { cause?: Record<string, unknown> } | undefined)?.cause ?? {};
  const tag: Record<string, unknown> = {
    tipo: str(err.name) ?? (e as object).constructor?.name,
    codigo: str(err.code),
    modelo: str(meta.modelName),
    campos: names(meta.target) ?? names(meta.field_name) ?? names((cause.constraint as { fields?: unknown } | undefined)?.fields),
    postgres: str(cause.originalCode),
    tipoPostgres: str(cause.kind),
  };
  // P2028 (tempo da transação): a frase do Prisma diz o limite e o tempo gasto, sem dados do usuário
  if (err.code === "P2028") tag.detalhe = str(meta.error);
  const msg = typeof (e as { message?: unknown }).message === "string" ? (e as { message: string }).message.split("\n").find((l) => l.trim()) ?? "" : "";
  if (!err.code && CONNECTION_MSG.test(msg)) tag.mensagem = msg.trim().slice(0, 160);
  return Object.fromEntries(Object.entries(tag).filter(([, v]) => v !== undefined));
}

/** Quem sabe mais sobre o erro (ex.: o banco: última consulta e quantas) acrescenta ao log por aqui. */
let diagnostics: (() => Record<string, unknown> | undefined) | null = null;
export function registerErrorDiagnostics(fn: () => Record<string, unknown> | undefined) {
  diagnostics = fn;
}

/**
 * Executa uma operação e converte erros em resultado serializável para server actions.
 * `action` (nome da server action) vai para o log quando o erro é inesperado.
 */
export async function toResult<T>(fn: () => Promise<T>, message?: string, action?: string): Promise<ActionResult<T>> {
  const started = Date.now();
  try {
    const data = await fn();
    return { ok: true, data, message };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, error: e.message, issues: e.issues };
    // ZodError
    if (e && typeof e === "object" && "issues" in e && Array.isArray((e as { issues: unknown[] }).issues)) {
      const issues = (e as { issues: { path: (string | number)[]; message: string }[] }).issues.map((i) => ({
        field: i.path.join("."),
        message: i.message,
      }));
      return { ok: false, error: issues[0]?.message ?? "Dados inválidos.", issues };
    }
    if (e && typeof e === "object" && "digest" in e) throw e; // redirect/notFound do Next
    let extra: Record<string, unknown> | undefined;
    try {
      extra = diagnostics?.();
    } catch {
      extra = undefined;
    }
    console.error(`[erro-inesperado] acao=${action ?? "?"} ms=${Date.now() - started} ${JSON.stringify({ ...errorTag(e), ...extra })}`);
    console.error(e);
    return { ok: false, error: "Erro inesperado. Tente novamente ou contate o suporte." };
  }
}
