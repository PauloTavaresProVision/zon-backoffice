import { sameSecret, webhookJson, webhookResponse } from "@/lib/appypay/webhook-http";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * O webhook que já está registado no portal da AppyPay (o do sistema de cobrança anterior): mesmo caminho e
 * mesma chave no cabeçalho X-AppyPay-Webhook-Key. Apontando o domínio antigo para este backoffice, as
 * notificações passam a chegar aqui sem mexer no portal.
 */
function keyOk(req: Request) {
  const expected = env().APPYPAY_WEBHOOK_KEY?.trim();
  const got = req.headers.get("x-appypay-webhook-key")?.trim() ?? "";
  return !!expected && !!got && sameSecret(got, expected);
}

export async function POST(req: Request) {
  if (!env().APPYPAY_WEBHOOK_KEY?.trim()) return webhookJson(503, "Webhook por configurar");
  if (!keyOk(req)) return webhookJson(401, "Chave do webhook inválida");
  return webhookResponse(req, "appypay.webhook.v1");
}
