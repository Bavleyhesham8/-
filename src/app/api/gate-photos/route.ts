import { isDevelopmentDemoMode } from "@/lib/app-config";
import {
  getAuthorizationErrorStatus,
  requireScreenAccess,
} from "@/lib/auth-session";
import {
  GatePhotoStorageError,
  storeGatePhoto,
} from "@/lib/gate-photos";

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

function errorResponse(error: string, status: number) {
  return Response.json(
    { ok: false, error },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function storageErrorMessage(error: GatePhotoStorageError) {
  switch (error.code) {
    case "not-configured":
      return "تخزين صور البوابة غير مهيأ على الخادم. تأكد من إعداد BLOB_READ_WRITE_TOKEN.";
    case "invalid-type":
      return "الملف المختار ليس صورة صالحة. استخدم صورة JPG أو PNG أو WEBP.";
    case "invalid-image":
      return "تعذر قراءة الصورة. أعد التقاط الصورة وحاول مرة أخرى.";
    case "too-large":
      return "حجم الصورة كبير جدًا. حاول مرة أخرى بصورة أصغر.";
    case "expired":
      return "انتهت صلاحية الصورة.";
  }
}

export async function POST(request: Request) {
  if (isDevelopmentDemoMode()) {
    return errorResponse("التقاط الصور متاح في وضع قاعدة البيانات الدائمة فقط.", 503);
  }

  try {
    const session = await requireScreenAccess("gate");
    const formData = await request.formData();
    const value = formData.get("photo");
    if (!(value instanceof File) || value.size === 0) {
      return errorResponse("لم يتم إرسال صورة صالحة.", 400);
    }
    if (value.size > MAX_UPLOAD_BYTES) {
      return errorResponse("حجم الصورة أكبر من المسموح.", 400);
    }
    const contentType = value.type || "image/jpeg";
    const input = Buffer.from(await value.arrayBuffer());
    const capturedAtValue = formData.get("capturedAt");
    const capturedAt =
      typeof capturedAtValue === "string" ? capturedAtValue : undefined;
    const photo = await storeGatePhoto({
      input,
      contentType,
      capturedAt,
      uploadedBy: session.user.id,
    });
    return Response.json(
      { ok: true, photo },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const authorizationStatus = getAuthorizationErrorStatus(error);
    if (authorizationStatus) {
      return errorResponse(
        authorizationStatus === 401
          ? "انتهت جلسة الدخول. سجّل الدخول مرة أخرى."
          : "هذا الحساب لا يملك صلاحية شاشة البوابة.",
        authorizationStatus,
      );
    }
    if (error instanceof GatePhotoStorageError) {
      return errorResponse(
        storageErrorMessage(error),
        error.code === "not-configured" ? 503 : 400,
      );
    }
    console.error("Failed to upload gate photo.", error);
    return errorResponse("تعذر رفع الصورة. تحقق من الاتصال وحاول مرة أخرى.", 500);
  }
}
