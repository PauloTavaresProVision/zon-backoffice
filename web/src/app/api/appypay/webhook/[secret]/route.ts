import { sameSecret, webhookJson, webhookResponse } from "@/lib/appypay/webhook-http";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ secret: string }> };

// O segredo vale mesmo antes de as credenciais da AppyPay estarem no .env: o portal testa o URL ao gravar o webhook.
async function secretOk({ params }: Ctx) {
  const { secret } = await params;
  const expected = env().APPYPAY_WEBHOOK_SECRET?.trim();
  return !!expected && expected.length >= 24 && sameSecret(secret, expected);
}

/** Para o portal da AppyPay (ou um browser) confirmar que o URL existe. */
export async function GET(_req: Request, ctx: Ctx) {
  return (await secretOk(ctx)) ? webhookJson(200, "OK") : webhookJson(404, "Not found");
}

// Notificação de pagamento da AppyPay. O segredo vai no caminho do URL.
export async function POST(req: Request, ctx: Ctx) {
  if (!(await secretOk(ctx))) return webhookJson(404, "Not found");
  return webhookResponse(req, "appypay.webhook");
}
