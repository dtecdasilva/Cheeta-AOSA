import { createApiCollection } from "./store";
import type { Role, AccountStatus } from "@/lib/auth/roles";
import { PERMISSION_CATALOGUE, type PermissionDef } from "@/lib/auth/permissions";

/**
 * Platform accounts as the Access management screen lists them.
 *
 * The admin-facing projection of the users table: no credentials, plus
 * the audit fields the screen shows.
 */

export interface PlatformAccount {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: Role;
  institutionId: string;
  status: AccountStatus;
  /** Admin accounts must use a second factor. */
  mfa: boolean;
  /** Cheeta staff only: the tasks the main administrator ticked for the account. */
  taskFeePayments: boolean;
  taskStudentsApps: boolean;
  lastSignInAt: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * What each role can do. Shown as a matrix on the Access screen.
 *
 * Read from the platform's permission catalogue, leaving out the ones
 * granted to institution staff individually: those vary per person, so
 * they have no place in a role-by-role matrix.
 */
export const PERMISSIONS: { key: string; label: string; roles: Role[] }[] = (PERMISSION_CATALOGUE as readonly PermissionDef[])
  .filter((p) => !p.assignableTo)
  .map((p) => ({ key: p.key, label: p.label, roles: [...p.roles] }));

type Seed = [id: string, name: string, email: string, phone: string, role: Role, inst: string, status: AccountStatus, mfa: boolean, lastSignIn: string, created: string];

// The first five match the demo accounts in src/lib/auth/users.ts.
const SEEDS: Seed[] = [
  ["usr-aosa-admin-1", "Chantal Biya-Fouda", "root@aosa.cheeta.local", "+237 670 100 001", "AOSA_ADMIN", "", "ACTIVE", true, "2026-10-02T16:40:00Z", "2026-01-01"],
  ["usr-inst-admin-1", "Dr. Rose Ateba", "admin@montfebe.cheeta.local", "+237 670 200 001", "INSTITUTION_ADMIN", "inst-1", "ACTIVE", true, "2026-10-01T08:12:00Z", "2026-01-10"],
  ["usr-inst-admission-1", "Jules Etoundi", "admissions@montfebe.cheeta.local", "+237 670 200 002", "INSTITUTION_ADMISSION_USER", "inst-1", "ACTIVE", false, "2026-09-30T14:03:00Z", "2026-01-10"],
  ["usr-student-1", "Aïssatou Mballa", "student@cheeta.local", "+237 670 000 001", "STUDENT", "", "ACTIVE", false, "2026-10-02T19:21:00Z", "2026-01-15"],
  ["usr-student-2", "Paul Nguemo", "inactive.student@cheeta.local", "+237 670 000 002", "STUDENT", "", "INACTIVE", false, "2026-02-03T10:00:00Z", "2026-01-16"],
  ["usr-aosa-admin-2", "Hervé Nkodo", "payments@aosa.cheeta.local", "+237 670 100 002", "AOSA_ADMIN", "", "ACTIVE", true, "2026-10-02T11:55:00Z", "2026-02-01"],
  ["usr-inst-admin-2", "Eng. Roland Ekwalla", "admin@sanagapoly.example.cm", "+237 670 300 001", "INSTITUTION_ADMIN", "inst-2", "ACTIVE", true, "2026-09-28T09:30:00Z", "2026-01-22"],
  ["usr-inst-admission-2", "Amina Kouotou", "admissions@sanagapoly.example.cm", "+237 670 300 002", "INSTITUTION_ADMISSION_USER", "inst-2", "INACTIVE", false, "2026-05-11T15:47:00Z", "2026-01-22"],
  ["usr-inst-admin-3", "Mrs. Florence Ngwa", "admin@bpsh.example.cm", "+237 670 400 001", "INSTITUTION_ADMIN", "inst-3", "ACTIVE", false, "2026-09-25T07:58:00Z", "2026-02-11"],
  ["usr-inst-admin-4", "M. Jean-Paul Tchoua", "admin@lgbafoussam.example.cm", "+237 670 500 001", "INSTITUTION_ADMIN", "inst-4", "ACTIVE", false, "2026-09-19T12:20:00Z", "2026-02-20"],
];

/** Sample accounts the demo database is filled with (server/db/seed.ts). The screen itself reads the real ones. */
export const SAMPLE_ACCOUNTS: PlatformAccount[] = SEEDS.map(([id, fullName, email, phone, role, institutionId, status, mfa, lastSignInAt, created]) => ({
    id,
    fullName,
    email,
    phone,
    role,
    institutionId,
    status,
    mfa,
    taskFeePayments: false,
    taskStudentsApps: false,
    lastSignInAt,
    createdAt: `${created}T09:00:00.000Z`,
    updatedAt: `${created}T09:00:00.000Z`,
  }));

/**
 * Stored in the database: /api/admin/accounts. Creating an account sends
 * the invitation with a temporary code; nothing about credentials ever
 * reaches the browser.
 */
export const accountStore = createApiCollection<PlatformAccount>("accounts", () => [], {
  url: "/api/admin/accounts",
  canRemove: true,
  fromApi: (r) => ({
    id: String(r.id),
    fullName: String(r.fullName ?? ""),
    email: String(r.email ?? ""),
    phone: String(r.phone ?? ""),
    role: r.role as Role,
    institutionId: String(r.institutionId ?? ""),
    status: (r.status === "INACTIVE" ? "INACTIVE" : "ACTIVE") as AccountStatus,
    mfa: r.mfaEnabled === true,
    taskFeePayments: Array.isArray(r.permissions) && r.permissions.includes("ADMIN_FEE_PAYMENTS"),
    taskStudentsApps: Array.isArray(r.permissions) && r.permissions.includes("ADMIN_STUDENTS_APPS"),
    lastSignInAt: String(r.lastSignInAt ?? ""),
    createdAt: String(r.createdAt ?? ""),
    updatedAt: String(r.updatedAt ?? ""),
  }),
  toApi: (a) => {
    const out: Record<string, unknown> = {};
    if (a.fullName !== undefined) out.fullName = a.fullName;
    if (a.email !== undefined) out.email = a.email;
    if (a.phone !== undefined) out.phone = a.phone || null;
    if (a.role !== undefined) out.role = a.role;
    if (a.institutionId !== undefined) out.institutionId = a.institutionId || null;
    if (a.mfa !== undefined) out.mfaEnabled = a.mfa;
    if (a.status !== undefined) out.status = a.status;
    // The tasks go with the whole form, never with a status switch.
    if (a.role === "AOSA_STAFF" && (a.taskFeePayments !== undefined || a.taskStudentsApps !== undefined)) {
      out.permissions = [...(a.taskFeePayments ? ["ADMIN_FEE_PAYMENTS"] : []), ...(a.taskStudentsApps ? ["ADMIN_STUDENTS_APPS"] : [])];
    }
    return out;
  },
});

/**
 * Emails the account a password reset link. `delivered` is false when the server could not actually email it (no email
 * provider is set up, or the send failed), so the screen doesn't claim a link went out that didn't.
 */
export async function sendAccountPasswordReset(id: string): Promise<{ error: string } | { delivered: boolean }> {
  try {
    const res = await fetch(`/api/admin/accounts/${encodeURIComponent(id)}/reset-password`, { method: "POST" });
    const body = (await res.json().catch(() => ({}))) as { error?: string; delivered?: boolean };
    if (!res.ok) return { error: body.error ?? "The reset could not be sent." };
    return { delivered: body.delivered === true };
  } catch {
    return { error: "The reset could not be sent. Check your connection and try again." };
  }
}

/** Sets a temporary password for the account; the server returns it once, and the person must change it at their next sign-in. */
export async function setAccountTemporaryPassword(id: string): Promise<{ error: string } | { password: string }> {
  try {
    const res = await fetch(`/api/admin/accounts/${encodeURIComponent(id)}/temporary-password`, { method: "POST" });
    const body = (await res.json().catch(() => ({}))) as { error?: string; fieldErrors?: Record<string, string>; temporaryPassword?: string };
    if (!res.ok || !body.temporaryPassword) return { error: Object.values(body.fieldErrors ?? {})[0] ?? body.error ?? "The temporary password could not be set." };
    return { password: body.temporaryPassword };
  } catch {
    return { error: "The temporary password could not be set. Check your connection and try again." };
  }
}
