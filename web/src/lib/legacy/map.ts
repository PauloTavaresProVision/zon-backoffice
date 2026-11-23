// Regras da importação do sistema de cobrança anterior (tabelas "Payment" e "Contract" em PostgreSQL).
// Só funções puras: a leitura e a escrita estão em src/jobs/import-legacy.ts.

export type LegacyStatus = "pending" | "paid" | "expired" | "cancelled";

/** O estado vem como nome do enum (ReferenceGenerated…) ou como número (1…4), conforme a versão. */
export function legacyStatus(raw: string | number | null | undefined): LegacyStatus | null {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "1" || s === "referencegenerated") return "pending";
  if (s === "2" || s === "referencepaid") return "paid";
  if (s === "3" || s === "referenceexpired") return "expired";
  if (s === "4" || s === "referencecancelled") return "cancelled";
  return null;
}

const EMPTY_GUID = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;

/** Id do pagamento na AppyPay; o sistema anterior grava um GUID vazio quando não o recebeu. */
export function legacyAppypayId(raw: string | null | undefined): string | null {
  const s = raw?.trim().toLowerCase();
  return s && !EMPTY_GUID.test(s) ? s : null;
}

export type OpenTitle = { ixcId: string; amountKz: number; dueDate: string; hasPending: boolean };
export type TitlePick =
  | { ok: true; title: OpenTitle; others: number }
  | { ok: false; reason: string };

/**
 * O título do IXC que a referência paga: aberto, do mesmo contrato, com o mesmo valor (±1 Kz).
 * O sistema anterior liquidava o mais antigo, por isso é esse o escolhido.
 * Uma referência por pagar não pode ir para um título que já tem outra por pagar neste backoffice.
 */
export function pickTitle(open: OpenTitle[], amountKz: number, status: LegacyStatus): TitlePick {
  const same = open.filter((t) => Math.abs(t.amountKz - amountKz) <= 1).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (!same.length) {
    return { ok: false, reason: open.length ? `nenhum título em aberto de ${amountKz} Kz (há ${open.length} com outro valor)` : "contrato sem títulos em aberto" };
  }
  const free = status === "pending" ? same.filter((t) => !t.hasPending) : same;
  if (!free.length) return { ok: false, reason: "o título já tem uma referência por pagar criada neste backoffice" };
  return { ok: true, title: free[0]!, others: free.length - 1 };
}

/** Dia (AAAA-MM-DD, UTC) de um instante vindo da base anterior. */
export const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Avisos de 7, 3 e 1 dia que o sistema anterior já enviou para esta referência. As datas estão no contrato
 * (a última vez de cada aviso): só contam as posteriores à criação da referência, menos um dia de folga.
 */
export function stagesSent(
  sent: { 7: Date | null; 3: Date | null; 1: Date | null },
  createdAt: Date,
): { kind: "stage_7" | "stage_3" | "stage_1"; at: Date }[] {
  const from = createdAt.getTime() - 86_400_000;
  return ([7, 3, 1] as const)
    .filter((n) => sent[n] && sent[n]!.getTime() >= from)
    .map((n) => ({ kind: `stage_${n}` as const, at: sent[n]! }));
}
