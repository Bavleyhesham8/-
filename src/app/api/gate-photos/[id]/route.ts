import { isDevelopmentDemoMode } from "@/lib/app-config";
import {
  getAuthorizationErrorStatus,
  requireScreenAccess,
} from "@/lib/auth-session";
import {
  getGatePhotoForServing,
  readGatePhotoBlob,
} from "@/lib/gate-photos";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (isDevelopmentDemoMode()) {
    return new Response("Not found", { status: 404 });
  }

  try {
    await requireScreenAccess("gate");
    const { id } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return new Response("Not found", { status: 404 });
    }
    const photo = await getGatePhotoForServing(id);
    if (!photo) {
      return new Response("Not found", { status: 404 });
    }
    if (photo.expiresAt.getTime() <= Date.now()) {
      return new Response("Not found", { status: 404 });
    }

    const blob = await readGatePhotoBlob(photo.pathname);
    if (!blob) {
      return new Response("Not found", { status: 404 });
    }
    if (blob.statusCode !== 200) {
      return new Response(null, { status: 304 });
    }

    return new Response(blob.stream, {
      headers: {
        "Cache-Control": "private, max-age=300",
        "Content-Disposition": 'inline; filename="gate-photo.jpg"',
        "Content-Type": blob.blob.contentType || photo.contentType || "image/jpeg",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const authorizationStatus = getAuthorizationErrorStatus(error);
    if (authorizationStatus) {
      return new Response(
        authorizationStatus === 401
          ? "Authentication required."
          : "Gate access is required.",
        { status: authorizationStatus },
      );
    }
    console.error("Failed to load gate photo image.", error);
    return new Response("Not found", { status: 404 });
  }
}
