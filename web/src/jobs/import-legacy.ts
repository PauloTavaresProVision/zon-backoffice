// Passagem do sistema de cobrança anterior: traz as referências por pagar (e as expiradas há pouco, que
// ainda podem ser pagas), as pagas que ainda não tiveram baixa no IXC e os avisos de 7, 3 e 1 dia já enviados.
//
//   node dist/import-legacy.cjs            só mostra o que faria
//   node dist/import-legacy.cjs --aplicar  grava
//
// Lê LEGACY_DATABASE_URL (só leitura na base anterior). Pode correr várias vezes: o que já existe fica igual.
// Antes: sincronizar o IXC neste backoffice (os títulos têm de estar cá) e parar as tarefas do sistema anterior.
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Pool } from "pg";
import { logActivity } from "@/lib/activity";
import { NO_ID } from "@/lib/cycle/confirm";
import { db, pool, schema } from "@/lib/db";
import { refFmt } from "@/lib/format";
import { dayOf, legacyAppypayId, legacyStatus, pickTitle, stagesSent, type OpenTitle } from "@/lib/legacy/map";

const APPLY = process.argv.includes("--aplicar");
const EXPIRED_DAYS = 30;
const log = (msg: string) => console.log(msg);

type LegacyRow = {
  id: string;
  reference: string;
  expires: Date;
  status: string;
  price: number;
  paid_at: Date | null;
  appypay_id: string | null;
  created_at: Date | null;
  ixc_contract: string | null;
  sent7: Date | null;
  sent3: Date | null;
  sent1: Date | null;
};

// Os nomes vêm do mapeamento EF Core do sistema anterior (tabelas e colunas em PascalCase)
const LEGACY_SQL = `
  select p."Id"::text as id, p."ReferenceNumber" as reference, p."ExpirationDate" as expires, p."Status"::text as status,
         p."Price"::float8 as price, p."PaymentAt" as paid_at, p."PaymentIdAppyPay"::text as appypay_id, p."CreatedAt" as created_at,
         c."IdContractSystemIcx" as ixc_contract,
         c."NotificationSent7Days" as sent7, c."NotificationSent3Days" as sent3, c."NotificationSent1Day" as sent1
    from "Payment" p join "Contract" c on c."ContractId" = p."ContractId"
   where p."InactivatedAt" is null and (
         p."Status"::text in ('ReferenceGenerated', '1')
      or (p."Status"::text in ('ReferenceExpired', '3') and p."ExpirationDate" > now() - interval '${EXPIRED_DAYS} days')
      or (p."Status"::text in ('ReferencePaid', '2') and not coalesce(p."FnAReceberProcessed", false)))
   order by p."CreatedAt"`;

type Outcome = { ref: string; what: string };

async function main() {
  const url = process.env.LEGACY_DATABASE_URL?.trim();
  if (!url) throw new Error("Falta LEGACY_DATABASE_URL (a base de dados do sistema anterior).");
  const legacy = new Pool({ connectionString: url, max: 2 });
  try {
    const { rows } = await legacy.query<LegacyRow>(LEGACY_SQL);
    log(`${rows.length} referências no sistema anterior por tratar (por pagar, expiradas há menos de ${EXPIRED_DAYS} dias, pagas sem baixa)`);

    const imported: Outcome[] = [];
    const skipped: Outcome[] = [];
    const counts = { pending: 0, paid: 0, expired: 0, sms: 0 };
    // Títulos que já levaram uma referência por pagar nesta passagem (duas para o mesmo título não pode)
    const claimed = new Set<string>();

    for (const r of rows) {
      const reference = r.reference.replace(/\D/g, "");
      const status = legacyStatus(r.status);
      if (!reference || !status || status === "cancelled") {
        skipped.push({ ref: r.reference, what: `estado "${r.status}" ou número inválido` });
        continue;
      }
      const [exists] = await db().select({ id: schema.payments.id }).from(schema.payments).where(eq(schema.payments.reference, reference)).limit(1);
      if (exists) {
        skipped.push({ ref: reference, what: "já importada" });
        continue;
      }
      const ixcContract = Number.parseInt(r.ixc_contract ?? "", 10);
      const [k] = Number.isFinite(ixcContract)
        ? await db().select({ id: schema.contracts.id, customerId: schema.contracts.customerId, phone: schema.customers.phone })
          .from(schema.contracts).innerJoin(schema.customers, eq(schema.customers.id, schema.contracts.customerId))
          .where(eq(schema.contracts.ixcId, ixcContract)).limit(1)
        : [];
      if (!k) {
        skipped.push({ ref: reference, what: `contrato ${r.ixc_contract ?? "?"} do IXC não está neste backoffice (sincronizar o IXC)` });
        continue;
      }

      const titles = await db().select({ ixcId: schema.receivables.ixcId, amountKz: schema.receivables.amountKz, dueDate: schema.receivables.dueDate })
        .from(schema.receivables).where(and(eq(schema.receivables.contractId, k.id), isNull(schema.receivables.closedAt)));
      const pendingIds = titles.length
        ? new Set((await db().select({ id: schema.payments.ixcReceivableId }).from(schema.payments)
          .where(and(eq(schema.payments.status, "pending"), inArray(schema.payments.ixcReceivableId, titles.map((t) => t.ixcId))))).map((x) => x.id))
        : new Set<string | null>();
      const open: OpenTitle[] = titles.map((t) => ({ ...t, hasPending: pendingIds.has(t.ixcId) || claimed.has(t.ixcId) }));
      const amountKz = Math.round(r.price);
      const pick = pickTitle(open, amountKz, status);
      if (!pick.ok) {
        skipped.push({ ref: reference, what: `contrato ${ixcContract}: ${pick.reason}` });
        continue;
      }

      const createdAt = r.created_at ?? new Date();
      const stages = status === "pending" ? stagesSent({ 7: r.sent7, 3: r.sent3, 1: r.sent1 }, createdAt) : [];
      const appypayId = legacyAppypayId(r.appypay_id) ?? `${NO_ID}${reference}`;
      const [taken] = await db().select({ id: schema.payments.id }).from(schema.payments).where(eq(schema.payments.appypayId, appypayId)).limit(1);
      if (taken) {
        skipped.push({ ref: reference, what: "o id da AppyPay já está noutra referência" });
        continue;
      }
      if (!APPLY) {
        counts[status] += 1;
        counts.sms += stages.length;
        if (status === "pending") claimed.add(pick.title.ixcId);
      }
      const line = {
        ref: reference,
        what: [
          status === "pending" ? "por pagar" : status === "paid" ? "paga, baixa por fazer" : "expirada",
          `título ${pick.title.ixcId} (${pick.title.dueDate})`,
          pick.others ? `+${pick.others} títulos iguais, escolhido o mais antigo` : null,
          stages.length ? `avisos já enviados: ${stages.map((s) => s.kind.slice(6)).join(", ")} dia(s)` : null,
        ].filter(Boolean).join(" · "),
      };
      if (!APPLY) {
        imported.push(line);
        continue;
      }

      const saved = await db().transaction(async (tx) => {
        const [p] = await tx.insert(schema.payments).values({
          customerId: k.customerId,
          contractId: k.id,
          ixcReceivableId: pick.title.ixcId,
          reference,
          amountKz,
          period: `${pick.title.dueDate.slice(0, 7)}-01`,
          issuedAt: createdAt,
          dueDate: dayOf(r.expires),
          status,
          paidAt: status === "paid" ? (r.paid_at ?? new Date()) : null,
          paidAmountKz: status === "paid" ? amountKz : null,
          appypayId,
          sms: stages.length ? "sent" : "none",
        }).onConflictDoNothing().returning({ id: schema.payments.id });
        if (!p) return false;
        const note = "(enviada pelo sistema anterior)";
        const sms = [
          ...stages.map((s) => ({ kind: s.kind, at: s.at })),
          // O agradecimento não sai outra vez
          ...(status === "paid" ? [{ kind: "paid", at: r.paid_at ?? new Date() }] : []),
        ];
        if (sms.length) {
          await tx.insert(schema.smsMessages).values(sms.map((s) => ({
            customerId: k.customerId, paymentId: p.id, kind: s.kind, phone: k.phone ?? "", body: note, status: "sent", at: s.at,
          }))).onConflictDoNothing();
        }
        return true;
      });
      if (!saved) {
        skipped.push({ ref: reference, what: "o título já tem uma referência por pagar (gravada entretanto)" });
        continue;
      }
      imported.push(line);
      counts[status] += 1;
      counts.sms += stages.length;
      await logActivity({
        kind: "payment.reference",
        customerId: k.customerId,
        message: `Referência **${refFmt(reference)}** trazida do sistema anterior (${status === "pending" ? "por pagar" : status === "paid" ? "paga, baixa no IXC por fazer" : "expirada"})`,
        meta: { legacyId: r.id, receivable: pick.title.ixcId },
      });
    }

    log("");
    log(`${APPLY ? "Importadas" : "A importar"}: ${imported.length} (${counts.pending} por pagar · ${counts.paid} pagas sem baixa · ${counts.expired} expiradas · ${counts.sms} avisos já enviados)`);
    for (const x of imported) log(`  ${refFmt(x.ref)}  ${x.what}`);
    log(`Ficam de fora: ${skipped.length}`);
    for (const x of skipped) log(`  ${x.ref}  ${x.what}`);

    // Faturas: a emissão automática estava desligada no sistema anterior; só se conta o que lá existe
    try {
      const { rows: [inv] } = await legacy.query<{ n: number }>(`select count(*)::int as n from "Invoice"`);
      log(`Faturas no sistema anterior: ${inv?.n ?? 0} (não são trazidas; as faturas vêm do OfficeGest)`);
    } catch {
      log("Faturas no sistema anterior: tabela não encontrada");
    }
    if (counts.paid) log(`As ${counts.paid} pagas vão ter baixa no IXC (modo ativo) e fatura no OfficeGest se a emissão automática estiver ligada desde antes do pagamento.`);
    if (!APPLY) log("\nNada foi gravado. Para gravar: node dist/import-legacy.cjs --aplicar");
  } finally {
    await legacy.end();
  }
}

main()
  .then(() => pool().end())
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await pool().end().catch(() => {});
    process.exit(1);
  });
