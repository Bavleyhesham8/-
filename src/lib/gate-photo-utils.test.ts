import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GATE_PHOTO_RETENTION_DAYS,
  MAX_GATE_PHOTO_RETENTION_DAYS,
  MIN_GATE_PHOTO_RETENTION_DAYS,
  calculateGatePhotoExpiry,
  isGatePhotoExpired,
  normalizeGatePhotoCapturedAt,
  normalizeGatePhotoRetentionDays,
} from "@/lib/gate-photo-utils";

test("defaults gate photo retention to 10 days and clamps invalid values", () => {
  assert.equal(DEFAULT_GATE_PHOTO_RETENTION_DAYS, 10);
  assert.equal(normalizeGatePhotoRetentionDays(undefined), 10);
  assert.equal(normalizeGatePhotoRetentionDays(""), 10);
  assert.equal(normalizeGatePhotoRetentionDays("abc"), 10);
  assert.equal(normalizeGatePhotoRetentionDays(Number.NaN), 10);
  assert.equal(normalizeGatePhotoRetentionDays(0), MIN_GATE_PHOTO_RETENTION_DAYS);
  assert.equal(normalizeGatePhotoRetentionDays(-5), MIN_GATE_PHOTO_RETENTION_DAYS);
  assert.equal(
    normalizeGatePhotoRetentionDays(99999),
    MAX_GATE_PHOTO_RETENTION_DAYS,
  );
  assert.equal(normalizeGatePhotoRetentionDays("30"), 30);
  assert.equal(normalizeGatePhotoRetentionDays(7.9), 7);
});

test("calculates retention expiry from the capture date rather than now", () => {
  const capturedAt = new Date("2026-11-01T08:30:00.000Z");
  const expiresAt = calculateGatePhotoExpiry(capturedAt, 10);
  assert.equal(expiresAt.toISOString(), "2026-11-11T08:30:00.000Z");

  const extended = calculateGatePhotoExpiry(capturedAt, 30);
  assert.equal(extended.toISOString(), "2026-12-01T08:30:00.000Z");
});

test("uses valid past capture timestamps and rejects future or invalid ones", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const past = new Date("2026-12-29T22:15:00.000Z");
  assert.equal(normalizeGatePhotoCapturedAt(past, now).getTime(), past.getTime());
  assert.equal(
    normalizeGatePhotoCapturedAt(past.toISOString(), now).getTime(),
    past.getTime(),
  );
  assert.equal(
    normalizeGatePhotoCapturedAt(past.getTime(), now).getTime(),
    past.getTime(),
  );

  const future = new Date("2026-12-31T00:00:00.000Z");
  assert.equal(normalizeGatePhotoCapturedAt(future, now).getTime(), now.getTime());
  assert.equal(
    normalizeGatePhotoCapturedAt("2099-01-01T00:00:00.000Z", now).getTime(),
    now.getTime(),
  );
  assert.equal(normalizeGatePhotoCapturedAt("not-a-date", now).getTime(), now.getTime());
  assert.equal(normalizeGatePhotoCapturedAt(null, now).getTime(), now.getTime());
});

test("detects expired gate photos at or after the expiry instant", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  assert.equal(isGatePhotoExpired("2026-12-30T12:00:01.000Z", now), false);
  assert.equal(isGatePhotoExpired("2026-12-30T12:00:00.000Z", now), true);
  assert.equal(isGatePhotoExpired("2026-12-30T11:59:59.000Z", now), true);
  assert.equal(isGatePhotoExpired(new Date("2026-12-31T00:00:00.000Z"), now), false);
  assert.equal(isGatePhotoExpired("invalid", now), true);
});
