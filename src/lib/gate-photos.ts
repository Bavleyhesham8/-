import "server-only";

import { del, get, put } from "@vercel/blob";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import sharp from "sharp";
import { getDatabase } from "@/db";
import { gatePhotoSettings, gatePhotos } from "@/db/schema";
import {
  DEFAULT_GATE_PHOTO_RETENTION_DAYS,
  calculateGatePhotoExpiry,
  normalizeGatePhotoCapturedAt,
  normalizeGatePhotoRetentionDays,
} from "@/lib/gate-photo-utils";
import type { GatePhoto } from "@/lib/gate-types";

const MAX_GATE_PHOTO_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_GATE_PHOTO_OUTPUT_BYTES = 3 * 1024 * 1024;

type GatePhotoRow = {
  id: string;
  pathname: string;
  contentType: string;
  capturedAt: Date;
  expiresAt: Date;
  visitId: string | null;
  linkedAt: Date | null;
  uploadedBy: string | null;
  createdAt: Date;
};

export class GatePhotoStorageError extends Error {
  code:
    | "not-configured"
    | "invalid-type"
    | "invalid-image"
    | "too-large"
    | "expired";

  constructor(
    code:
      | "not-configured"
      | "invalid-type"
      | "invalid-image"
      | "too-large"
      | "expired",
  ) {
    super(`GATE_PHOTO_${code.toUpperCase().replaceAll("-", "_")}`);
    this.code = code;
  }
}

export function gatePhotoUrl(id: string) {
  return `/api/gate-photos/${id}`;
}

function toGatePhoto(row: GatePhotoRow): GatePhoto {
  return {
    id: row.id,
    url: gatePhotoUrl(row.id),
    capturedAt: row.capturedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    visitId: row.visitId,
    linkedAt: row.linkedAt ? row.linkedAt.toISOString() : null,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt.toISOString(),
  };
}

const gatePhotoSelect = {
  id: gatePhotos.id,
  pathname: gatePhotos.pathname,
  contentType: gatePhotos.contentType,
  capturedAt: gatePhotos.capturedAt,
  expiresAt: gatePhotos.expiresAt,
  visitId: gatePhotos.visitId,
  linkedAt: gatePhotos.linkedAt,
  uploadedBy: gatePhotos.uploadedBy,
  createdAt: gatePhotos.createdAt,
};

export async function getGatePhotoRetentionDays() {
  const database = getDatabase();
  const [existing] = await database
    .select({ defaultRetentionDays: gatePhotoSettings.defaultRetentionDays })
    .from(gatePhotoSettings)
    .where(eq(gatePhotoSettings.id, 1))
    .limit(1);
  if (existing) return existing.defaultRetentionDays;

  await database
    .insert(gatePhotoSettings)
    .values({ id: 1, defaultRetentionDays: DEFAULT_GATE_PHOTO_RETENTION_DAYS })
    .onConflictDoNothing();
  const [created] = await database
    .select({ defaultRetentionDays: gatePhotoSettings.defaultRetentionDays })
    .from(gatePhotoSettings)
    .where(eq(gatePhotoSettings.id, 1))
    .limit(1);
  return created?.defaultRetentionDays ?? DEFAULT_GATE_PHOTO_RETENTION_DAYS;
}

export async function setGatePhotoRetentionDays(
  daysInput: number,
  actorUserId: string,
) {
  const days = normalizeGatePhotoRetentionDays(daysInput);
  const now = new Date();
  const [saved] = await getDatabase()
    .insert(gatePhotoSettings)
    .values({
      id: 1,
      defaultRetentionDays: days,
      updatedAt: now,
      updatedBy: actorUserId,
    })
    .onConflictDoUpdate({
      target: gatePhotoSettings.id,
      set: {
        defaultRetentionDays: days,
        updatedAt: now,
        updatedBy: actorUserId,
      },
    })
    .returning({ defaultRetentionDays: gatePhotoSettings.defaultRetentionDays });
  return saved?.defaultRetentionDays ?? days;
}

export async function listPendingGatePhotos(): Promise<GatePhoto[]> {
  const rows = await getDatabase()
    .select(gatePhotoSelect)
    .from(gatePhotos)
    .where(
      and(
        isNull(gatePhotos.visitId),
        isNull(gatePhotos.linkedAt),
        gt(gatePhotos.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(gatePhotos.capturedAt), desc(gatePhotos.createdAt))
    .limit(100);
  return rows.map(toGatePhoto);
}

export async function listGatePhotosForVisits(
  visitIds: string[],
): Promise<Map<string, GatePhoto[]>> {
  const grouped = new Map<string, GatePhoto[]>();
  if (visitIds.length === 0) return grouped;
  const rows = await getDatabase()
    .select(gatePhotoSelect)
    .from(gatePhotos)
    .where(
      and(
        inArray(gatePhotos.visitId, visitIds),
        gt(gatePhotos.expiresAt, new Date()),
      ),
    )
    .orderBy(asc(gatePhotos.capturedAt), asc(gatePhotos.createdAt));
  for (const row of rows) {
    if (!row.visitId) continue;
    const list = grouped.get(row.visitId) ?? [];
    list.push(toGatePhoto(row));
    grouped.set(row.visitId, list);
  }
  return grouped;
}

export async function listGatePhotosForVisit(
  visitId: string,
): Promise<GatePhoto[]> {
  const grouped = await listGatePhotosForVisits([visitId]);
  return grouped.get(visitId) ?? [];
}

export async function getGatePhotoForServing(id: string) {
  const [row] = await getDatabase()
    .select({
      id: gatePhotos.id,
      pathname: gatePhotos.pathname,
      contentType: gatePhotos.contentType,
      expiresAt: gatePhotos.expiresAt,
    })
    .from(gatePhotos)
    .where(eq(gatePhotos.id, id))
    .limit(1);
  return row ?? null;
}

export async function readGatePhotoBlob(pathname: string) {
  return get(pathname, { access: "private" });
}

export async function storeGatePhoto({
  input,
  contentType,
  capturedAt: capturedAtInput,
  uploadedBy,
}: {
  input: Buffer;
  contentType: string;
  capturedAt?: Date | string | number | null;
  uploadedBy: string;
}): Promise<GatePhoto> {
  if (!contentType.startsWith("image/")) {
    throw new GatePhotoStorageError("invalid-type");
  }
  if (input.length === 0) {
    throw new GatePhotoStorageError("invalid-image");
  }
  if (input.length > MAX_GATE_PHOTO_INPUT_BYTES) {
    throw new GatePhotoStorageError("too-large");
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new GatePhotoStorageError("not-configured");
  }

  let output: Buffer;
  try {
    output = await sharp(input)
      .rotate()
      .resize({
        width: 1600,
        height: 1600,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
  } catch {
    throw new GatePhotoStorageError("invalid-image");
  }
  if (output.length > MAX_GATE_PHOTO_OUTPUT_BYTES) {
    throw new GatePhotoStorageError("too-large");
  }

  const now = new Date();
  const capturedAt = normalizeGatePhotoCapturedAt(capturedAtInput, now);
  const retentionDays = await getGatePhotoRetentionDays();
  const expiresAt = calculateGatePhotoExpiry(capturedAt, retentionDays);
  const pathname = `gate-photos/${crypto.randomUUID()}.jpg`;

  let blob: Awaited<ReturnType<typeof put>>;
  try {
    blob = await put(pathname, output, {
      access: "private",
      contentType: "image/jpeg",
      addRandomSuffix: false,
    });
  } catch (error) {
    console.error("Failed to store gate photo blob.", error);
    throw new GatePhotoStorageError("not-configured");
  }

  try {
    const [created] = await getDatabase()
      .insert(gatePhotos)
      .values({
        pathname: blob.pathname,
        contentType: "image/jpeg",
        capturedAt,
        expiresAt,
        uploadedBy,
      })
      .returning(gatePhotoSelect);
    if (!created) throw new Error("Gate photo row was not created.");
    return toGatePhoto(created);
  } catch (error) {
    await del(blob.pathname).catch((deleteError) => {
      console.error("Failed to remove orphaned gate photo blob.", deleteError);
    });
    throw error;
  }
}

export async function extendGatePhotoRetention({
  id,
  expiresAt,
  actorUserId,
}: {
  id: string;
  expiresAt: Date;
  actorUserId: string;
}): Promise<GatePhoto | "not-found" | "not-longer"> {
  const database = getDatabase();
  const now = new Date();
  if (expiresAt.getTime() <= now.getTime()) return "not-longer";

  const [current] = await database
    .select({ expiresAt: gatePhotos.expiresAt })
    .from(gatePhotos)
    .where(eq(gatePhotos.id, id))
    .limit(1);
  if (!current) return "not-found";
  if (expiresAt.getTime() <= current.expiresAt.getTime()) return "not-longer";

  const [updated] = await database
    .update(gatePhotos)
    .set({ expiresAt, updatedAt: now })
    .where(eq(gatePhotos.id, id))
    .returning(gatePhotoSelect);
  if (!updated) return "not-found";
  void actorUserId;
  return toGatePhoto(updated);
}

export async function deletePendingGatePhoto(
  id: string,
): Promise<"deleted" | "not-found" | "linked"> {
  const database = getDatabase();
  const [row] = await database
    .select({
      id: gatePhotos.id,
      pathname: gatePhotos.pathname,
      visitId: gatePhotos.visitId,
      linkedAt: gatePhotos.linkedAt,
    })
    .from(gatePhotos)
    .where(eq(gatePhotos.id, id))
    .limit(1);
  if (!row) return "not-found";
  if (row.visitId || row.linkedAt) return "linked";

  const [deleted] = await database
    .delete(gatePhotos)
    .where(
      and(
        eq(gatePhotos.id, id),
        isNull(gatePhotos.visitId),
        isNull(gatePhotos.linkedAt),
      ),
    )
    .returning({ pathname: gatePhotos.pathname });
  if (!deleted) return "linked";

  try {
    await del(deleted.pathname);
  } catch (error) {
    console.error("Failed to remove pending gate photo blob.", error);
  }
  return "deleted";
}

/**
 * يحذف الصور المنتهية من التخزين الخاص ثم من قاعدة البيانات. لا تُحذف الصور
 * عند حذف الزيارة أو تسجيل الخروج؛ الحذف هنا مرتبط فقط بانتهاء مدة الاحتفاظ.
 */
export async function purgeExpiredGatePhotos(limit = 100) {
  const database = getDatabase();
  const now = new Date();
  const expired = await database
    .select({ id: gatePhotos.id, pathname: gatePhotos.pathname })
    .from(gatePhotos)
    .where(lte(gatePhotos.expiresAt, now))
    .orderBy(asc(gatePhotos.expiresAt))
    .limit(limit);
  if (expired.length === 0) return 0;

  // نحذف صفوف قاعدة البيانات أولًا وبشرط بقاء الانتهاء حتى لا نحذف ملف صورة
  // مُدّدت مدة الاحتفاظ لها للتو، ثم نحذف الملفات من التخزين الخاص.
  const claimed = await database
    .delete(gatePhotos)
    .where(
      and(
        inArray(
          gatePhotos.id,
          expired.map((row) => row.id),
        ),
        lte(gatePhotos.expiresAt, now),
      ),
    )
    .returning({ pathname: gatePhotos.pathname });
  if (claimed.length === 0) return 0;

  const results = await Promise.allSettled(
    claimed.map((row) => del(row.pathname)),
  );
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      console.warn(
        "Failed to delete expired gate photo blob.",
        claimed[index].pathname,
        result.reason,
      );
    }
  });
  return claimed.length;
}

let lastOpportunisticPurgeAt = 0;

export async function purgeExpiredGatePhotosSafely() {
  const now = Date.now();
  if (now - lastOpportunisticPurgeAt < 60_000) return 0;
  lastOpportunisticPurgeAt = now;
  try {
    return await purgeExpiredGatePhotos(50);
  } catch (error) {
    console.warn("Failed to purge expired gate photos.", error);
    return 0;
  }
}

export async function gatePhotoExistsForPending(ids: string[]) {
  if (ids.length === 0) return new Set<string>();
  const rows = await getDatabase()
    .select({ id: gatePhotos.id })
    .from(gatePhotos)
    .where(
      and(
        inArray(gatePhotos.id, ids),
        isNull(gatePhotos.visitId),
        isNull(gatePhotos.linkedAt),
        gt(gatePhotos.expiresAt, new Date()),
      ),
    );
  return new Set(rows.map((row) => row.id));
}

export async function countPendingGatePhotos() {
  const [row] = await getDatabase()
    .select({ count: sql<number>`count(*)::int` })
    .from(gatePhotos)
    .where(
      and(
        isNull(gatePhotos.visitId),
        isNull(gatePhotos.linkedAt),
        gt(gatePhotos.expiresAt, new Date()),
      ),
    );
  return Number(row?.count ?? 0);
}
