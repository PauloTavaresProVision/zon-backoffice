import { logActivity } from "@/lib/activity";
import { env, smsConfig } from "@/lib/env";
import { kvGet, kvSet } from "@/lib/kv";
import { angolaMobile } from "@/lib/phone";
import { wesenderSend } from "@/lib/sms/wesender";

const MAX_LEN = 300;

/** Pode sair já um alerta com esta chave? Um por problema em cada `minutes` minutos. */
export function alertDue(lastIso: string | null, now: Date, minutes: number): boolean {
  if (!lastIso) return true;
  const last = Date.parse(lastIso);
  return !Number.isFinite(last) || now.getTime() - last >= minutes * 60_000;
}

/**
 * SMS ao administrador (ALERT_SMS_PHONE) quando algo falha: baixa no IXC, AppyPay ou IXC sem resposta,
 * referências por criar. No máximo uma por problema em cada ALERT_THROTTLE_MINUTES. Nunca lança.
 * Vai sempre para o número do administrador, mesmo com SMS_TEST_PHONE definido.
 * `once`: um só alerta para esta chave (casos de um pagamento, que a verificação volta a encontrar).
 */
export async function alertAdmin(key: string, message: string, opts: { once?: boolean } = {}): Promise<void> {
  try {
    const e = env();
    const cfg = smsConfig();
    const phone = angolaMobile(e.ALERT_SMS_PHONE);
    if (!cfg || !phone) return;
    const kvKey = `alert:${key}`;
    const now = new Date();
    const last = await kvGet(kvKey);
    if (opts.once ? last : !alertDue(last, now, e.ALERT_THROTTLE_MINUTES)) return;
    // Marca antes de enviar: com a WeSender em baixo não se tenta de minuto a minuto
    await kvSet(kvKey, now.toISOString());
    const text = `ZON backoffice: ${message}`.slice(0, MAX_LEN);
    let error: string | undefined;
    try {
      await wesenderSend(cfg, phone, text);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    await logActivity({
      kind: error ? "alert.failed" : "alert.sent",
      message: error ? `Alerta ao administrador falhou: ${error}` : `Alerta ao administrador: ${message}`,
      meta: { key },
    });
  } catch (err) {
    console.error(`[alerta] ${key}:`, err instanceof Error ? err.message : err);
  }
}
