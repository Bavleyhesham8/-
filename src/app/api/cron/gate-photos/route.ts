import { connection } from "next/server";
import { isDevelopmentDemoMode } from "@/lib/app-config";
import { purgeExpiredGatePhotos } from "@/lib/gate-photos";

export async function GET(request: Request) {
  await connection();
  if (isDevelopmentDemoMode()) {
    return Response.json(
      { ok: false, error: "Not available in demo mode." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const secret = process.env.CRON_SECRET;
  if (secret) {
    const authorization = request.headers.get("authorization");
    if (authorization !== `Bearer ${secret}`) {
      return new Response("Unauthorized", { status: 401 });
    }
  }

  try {
    const deleted = await purgeExpiredGatePhotos(200);
    return Response.json(
      { ok: true, deleted },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Failed to purge expired gate photos.", error);
    return Response.json(
      { ok: false, error: "Failed to purge expired gate photos." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
