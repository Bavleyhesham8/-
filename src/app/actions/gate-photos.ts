"use server";

import { z } from "zod";
import {
  requireAdministrator,
  requireStaffPermission,
} from "@/lib/auth-session";
import { recordAuditEvent } from "@/lib/audit-log";
import {
  deletePendingGatePhoto,
  extendGatePhotoRetention,
  setGatePhotoRetentionDays,
} from "@/lib/gate-photos";
import type { GatePhoto } from "@/lib/gate-types";

const isoDateTime = z.string().datetime({ offset: true });

const settingsSchema = z
  .object({
    defaultRetentionDays: z.number().int().min(1).max(3650),
  })
  .strict();

const extendSchema = z
  .object({
    id: z.string().uuid(),
    expiresAt: isoDateTime,
  })
  .strict();

const deletePendingSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

export async function deletePendingGatePhotoAction(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireStaffPermission("canManageGate");
  const parsed = deletePendingSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "معرّف الصورة غير صالح." };
  }
  try {
    const result = await deletePendingGatePhoto(parsed.data.id);
    if (result === "not-found") {
      return { ok: false, error: "لم يتم العثور على الصورة." };
    }
    if (result === "linked") {
      return {
        ok: false,
        error: "هذه الصورة مرتبطة بزيارة ولا يمكن حذفها من قائمة الانتظار.",
      };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "delete",
      entity: "gate_photos",
      entityId: parsed.data.id,
      metadata: { scope: "pending" },
    });
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete pending gate photo.", error);
    return {
      ok: false,
      error: "تعذر حذف الصورة المعلقة. حاول مرة أخرى.",
    };
  }
}

export async function updateGatePhotoSettingsAction(
  input: unknown,
): Promise<
  { ok: true; defaultRetentionDays: number } | { ok: false; error: string }
> {
  const session = await requireAdministrator();
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "مدة الاحتفاظ يجب أن تكون عدد أيام صحيحًا بين 1 و3650 يومًا.",
    };
  }
  try {
    const defaultRetentionDays = await setGatePhotoRetentionDays(
      parsed.data.defaultRetentionDays,
      session.user.id,
    );
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "update",
      entity: "gate_photo_settings",
      entityId: 1,
      metadata: { defaultRetentionDays: String(defaultRetentionDays) },
    });
    return { ok: true, defaultRetentionDays };
  } catch (error) {
    console.error("Failed to update gate photo retention settings.", error);
    return {
      ok: false,
      error: "تعذر حفظ إعدادات الاحتفاظ بصور البوابة. حاول مرة أخرى.",
    };
  }
}

export async function extendGatePhotoRetentionAction(
  input: unknown,
): Promise<{ ok: true; photo: GatePhoto } | { ok: false; error: string }> {
  const session = await requireAdministrator();
  const parsed = extendSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع تاريخ انتهاء الاحتفاظ المطلوب." };
  }
  const expiresAt = new Date(parsed.data.expiresAt);
  if (!Number.isFinite(expiresAt.getTime())) {
    return { ok: false, error: "تاريخ انتهاء الاحتفاظ غير صالح." };
  }
  try {
    const result = await extendGatePhotoRetention({
      id: parsed.data.id,
      expiresAt,
      actorUserId: session.user.id,
    });
    if (result === "not-found") {
      return { ok: false, error: "لم يتم العثور على الصورة." };
    }
    if (result === "not-longer") {
      return {
        ok: false,
        error: "اختر تاريخًا لاحقًا لتاريخ انتهاء الاحتفاظ الحالي ولتاريخ اليوم.",
      };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "update",
      entity: "gate_photos",
      entityId: result.id,
      metadata: {
        field: "expiresAt",
        expiresAt: result.expiresAt,
      },
    });
    return { ok: true, photo: result };
  } catch (error) {
    console.error("Failed to extend gate photo retention.", error);
    return {
      ok: false,
      error: "تعذر تمديد مدة الاحتفاظ بالصورة. حاول مرة أخرى.",
    };
  }
}
