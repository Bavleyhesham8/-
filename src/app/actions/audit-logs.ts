"use server";

import { listAuditLogsForAdministrator } from "@/lib/audit-log-data";
import type { AuditLogEntry } from "@/lib/audit-log-types";

export async function getAuditLogsAction(): Promise<AuditLogEntry[]> {
  return listAuditLogsForAdministrator();
}
