import { createHash, timingSafeEqual } from "node:crypto";
import { handleWebhook } from "@/lib/cycle/confirm";

const MAX_BODY = 64 * 1024;
const digest = (s: string) => createHash("sha256").update(s).digest();

export const webhookJson = (status: number, message: string) =>
  Response.json({ message }, { status, headers: { "cache-control": "no-store" } });

/** Compara dois segredos sem revelar pelo tempo de resposta quantos caracteres batem certo. */
export const sameSecret = (got: string, expected: string) => timingSafeEqual(digest(got), digest(expected));

/**
 * Trata uma notificação de pagamento da AppyPay já autenticada. A AppyPay não assina os pedidos, por isso
 * o estado do pagamento é sempre confirmado de novo na AppyPay antes de dar a referência como paga.
 */
export async function webhookResponse(req: Request, tag: string): Promise<Response> {
  const text = await req.text();
  if (text.length > MAX_BODY) return webhookJson(413, "Pedido demasiado grande");
  let body: unknown = {};
  try {
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return webhookJson(400, "JSON inválido");
  }
  try {
    const r = await handleWebhook(body);
    return webhookJson(r.status, r.message);
  } catch (err) {
    console.error(`[${tag}]`, err instanceof Error ? err.message : err);
    // 503: a AppyPay volta a tentar; a verificação periódica também apanha o pagamento
    return webhookJson(503, "Indisponível; tente de novo");
  }
}
