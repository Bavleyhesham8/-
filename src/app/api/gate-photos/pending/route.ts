import { connection } from "next/server";
import { isDevelopmentDemoMode } from "@/lib/app-config";
import {
  getAuthorizationErrorStatus,
  requireScreenAccess,
} from "@/lib/auth-session";
import {
  getGatePhotoRetentionDays,
  listPendingGatePhotos,
  purgeExpiredGatePhotosSafely,
} from "@/lib/gate-photos";

export async function GET() {
  await connection();
  if (isDevelopmentDemoMode()) {
    return Response.json(
      { ok: false, error: "Not available in demo mode." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    await requireScreenAccess("gate");
    await purgeExpiredGatePhotosSafely();
    const [pending, defaultPhotoRetentionDays] = await Promise.all([
      listPendingGatePhotos(),
      getGatePhotoRetentionDays(),
    ]);
    return Response.json(
      { ok: true, pending, defaultPhotoRetentionDays },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const authorizationStatus = getAuthorizationErrorStatus(error);
    if (authorizationStatus) {
      return Response.json(
        {
          ok: false,
          error:
            authorizationStatus === 401
              ? "Authentication required."
              : "Gate access is required.",
        },
        { status: authorizationStatus, headers: { "Cache-Control": "no-store" } },
      );
    }
    console.error("Failed to load pending gate photos.", error);
    return Response.json(
      { ok: false, error: "تعذر تحميل صور البوابة." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
