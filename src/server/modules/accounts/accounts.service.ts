import "server-only";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { ROLES, type Role } from "@/lib/auth/roles";
import { generateTemporaryCode, hashPassword } from "@/lib/auth/password";
import { createResetToken } from "@/lib/auth/session";
import { getDb, type Executor } from "@/server/db/client";
import { administratorProfiles, institutions, userPermissions, users } from "@/server/db/schema";
import { newId } from "@/server/db/ids";
import { audit } from "@/server/audit/audit";
import { clearUserPermissions, setUserPermissions } from "@/server/auth/access";
import { ConflictError, NotFoundError, ValidationError } from "@/server/http/errors";
import { requiredText } from "@/server/http/validate";
import { deleteResource, type ResourceDef } from "@/server/modules/resource";
import { dependentsOf, describeDependents } from "@/server/modules/dependents";
import { resetUrlFor, sendLoginCredentials, sendPasswordReset as sendResetEmail } from "@/server/notifications/delivery";
import { env } from "@/server/config/env";

/**
 * Platform accounts for Access management. Listing and reading go through
 * the generic resource layer; creating (an invitation with a temporary
 * code), updating and password resets are here because they touch
 * credentials and sessions.
 */

const isInstitutionRole = (r: string) => r === "INSTITUTION_ADMIN" || r === "INSTITUTION_ADMISSION_USER";

/** Never send credentials or lockout internals to the client. */
function present(row: Record<string, unknown>) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { passwordHash, sessionVersion, failedLoginCount, ...rest } = row;
  return rest;
}

export const accountResource: ResourceDef<z.ZodObject> = {
  name: "account",
  table: users,
  idColumn: users.id,
  idPrefix: "usr",
  create: z.object({}),
  searchColumns: [users.fullName, users.email, users.phone],
  filters: { role: users.role, institutionId: users.institutionId },
  orderBy: [users.role, users.fullName],
  statusColumn: users.status,
  institutionColumn: users.institutionId,
  present,
  /** Only an account with no history of its own (a test account, or one made by mistake). Otherwise: deactivate it. */
  async remove(db, row) {
    const id = String(row.id);
    if (row.role === "AOSA_ADMIN") {
      const others = await db.select({ id: users.id }).from(users).where(and(eq(users.role, "AOSA_ADMIN"), eq(users.status, "ACTIVE"), ne(users.id, id))).limit(1);
      if (!others.length) throw new ConflictError("The last active administrator can't be deleted.");
    }
    const history = await dependentsOf(db, users, id, { alsoCount: ["applications"] });
    if (history.length) throw new ConflictError(`This account already has records (${describeDependents(history)}), so it can't be deleted. Deactivate it instead.`);
  },
  // Cheeta staff accounts list the tasks the main administrator ticked for them.
  decorateList: async (db, rows) => {
    const staff = rows.filter((r) => r.role === "AOSA_STAFF").map((r) => String(r.id));
    if (!staff.length) return rows;
    const grants = await db.select({ userId: userPermissions.userId, key: userPermissions.permissionKey }).from(userPermissions).where(inArray(userPermissions.userId, staff));
    return rows.map((r) => (r.role === "AOSA_STAFF" ? { ...r, permissions: grants.filter((g) => g.userId === r.id).map((g) => g.key) } : r));
  },
};

const roleEnum = z.enum(ROLES as [Role, ...Role[]]);

const inviteSchema = z
  .object({
    fullName: requiredText(200),
    email: z.email().transform((v) => v.trim().toLowerCase()),
    // The form sends null for a field left empty (no phone; no institution for a Cheeta administrator).
    phone: z.string().trim().max(40).nullish().transform((v) => v || undefined),
    role: roleEnum,
    institutionId: z.string().trim().nullish().transform((v) => v || undefined),
    mfaEnabled: z.boolean().default(false),
    /** For a Cheeta staff account: the tasks it may do. */
    permissions: z.array(z.string().max(60)).max(50).default([]),
  })
  .refine((v) => !isInstitutionRole(v.role) || !!v.institutionId, { path: ["institutionId"], message: "Choose the institution." });

const updateSchema = z.object({
  fullName: requiredText(200).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  role: roleEnum.optional(),
  institutionId: z.string().trim().nullable().optional(),
  mfaEnabled: z.boolean().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  permissions: z.array(z.string().max(60)).max(50).optional(),
});

async function assertInstitution(id: string | null | undefined, db: Executor = getDb()) {
  if (!id) return;
  const [row] = await db.select({ id: institutions.id }).from(institutions).where(eq(institutions.id, id)).limit(1);
  if (!row) throw new ValidationError({ institutionId: "Choose an institution from the list." });
}

export async function inviteAccount(input: unknown, actorId: string | null = null) {
  const { permissions: grants, ...v } = inviteSchema.parse(input);
  if (v.role === "STUDENT") throw new ValidationError({ role: "Applicants register themselves; invite staff accounts here." });
  await assertInstitution(v.institutionId);
  const temporaryCode = generateTemporaryCode();
  const id = newId("usr");
  const row = await getDb().transaction(async (tx) => {
    const [inserted] = await tx
      .insert(users)
      .values({
        id,
        email: v.email,
        passwordHash: hashPassword(temporaryCode),
        mustChangePassword: true,
        fullName: v.fullName,
        role: v.role,
        phone: v.phone || null,
        institutionId: isInstitutionRole(v.role) ? v.institutionId! : null,
        mfaEnabled: v.mfaEnabled,
      })
      .onConflictDoNothing({ target: users.email })
      .returning();
    if (!inserted) throw new ConflictError("Another account already uses this email.", { field: "email" });
    if (v.role === "AOSA_ADMIN") await tx.insert(administratorProfiles).values({ userId: id });
    if (v.role === "AOSA_STAFF") await setUserPermissions(tx, { id, role: v.role }, grants, actorId);
    await audit(tx, { action: "create", entityType: "account", entityId: id, institutionId: inserted.institutionId, before: null, after: present(inserted) });
    return inserted;
  });
  const delivery = await sendLoginCredentials({ id, email: v.email, fullName: v.fullName, mobileNumber: v.phone }, temporaryCode);
  return { data: { ...present(row), ...(row.role === "AOSA_STAFF" ? { permissions: grants } : {}) }, ...delivery };
}

export async function updateAccount(id: string, input: unknown, actorId: string) {
  const { permissions: grants, ...patch } = updateSchema.parse(input);
  const db = getDb();
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) throw new NotFoundError("Account");

    const role = patch.role ?? existing.role;
    const institutionId = patch.institutionId !== undefined ? patch.institutionId : existing.institutionId;
    if (isInstitutionRole(role) && !institutionId) throw new ValidationError({ institutionId: "Choose the institution." });
    // On the transaction's own connection: embedded PGlite has only one, so a second would wait forever.
    if (patch.institutionId) await assertInstitution(patch.institutionId, tx);
    if ((patch.role && patch.role !== existing.role) || patch.institutionId !== undefined) {
      if (existing.role === "STUDENT" || patch.role === "STUDENT") throw new ValidationError({ role: "Applicant accounts can't be turned into staff accounts, or the reverse." });
    }

    const losingAdmin = existing.role === "AOSA_ADMIN" && existing.status === "ACTIVE" && (patch.status === "INACTIVE" || (patch.role && patch.role !== "AOSA_ADMIN"));
    if (losingAdmin) {
      const [other] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, "AOSA_ADMIN"), eq(users.status, "ACTIVE"), ne(users.id, id)))
        .limit(1);
      if (!other) throw new ValidationError({ status: "The last active administrator can't be deactivated or demoted." });
    }
    if (id === actorId && patch.status === "INACTIVE") throw new ValidationError({ status: "You can't deactivate your own account." });

    // Losing access or changing what the account can do ends its sessions.
    const endSessions = patch.status === "INACTIVE" || (patch.role && patch.role !== existing.role) || (patch.institutionId !== undefined && patch.institutionId !== existing.institutionId);
    const [updated] = await tx
      .update(users)
      .set({
        ...patch,
        institutionId: isInstitutionRole(role) ? institutionId : null,
        ...(endSessions ? { sessionVersion: sql`${users.sessionVersion} + 1` } : {}),
      })
      .where(eq(users.id, id))
      .returning();

    if (role !== existing.role) {
      // Individual grants and the administrator profile belong to the old role.
      await clearUserPermissions(tx, id);
      if (role === "AOSA_ADMIN") await tx.insert(administratorProfiles).values({ userId: id }).onConflictDoNothing();
      else await tx.delete(administratorProfiles).where(eq(administratorProfiles.userId, id));
    }
    if (updated.role === "AOSA_STAFF" && (grants || role !== existing.role)) await setUserPermissions(tx, { id, role: updated.role }, grants ?? [], actorId);
    await audit(tx, { action: Object.keys(patch).length === 1 && patch.status ? "status" : "update", entityType: "account", entityId: id, institutionId: updated.institutionId, before: present(existing), after: present(updated) });
    const held = updated.role === "AOSA_STAFF" ? (await tx.select({ key: userPermissions.permissionKey }).from(userPermissions).where(eq(userPermissions.userId, id))).map((r) => r.key) : undefined;
    return { ...present(updated), ...(held ? { permissions: held } : {}) };
  });
}

/** Emails the account a reset link. The link is also returned outside production, for testing. */
export async function sendPasswordReset(id: string) {
  const [user] = await getDb().select().from(users).where(eq(users.id, id)).limit(1);
  if (!user) throw new NotFoundError("Account");
  if (user.status !== "ACTIVE") throw new ValidationError({ status: "Activate the account before resetting its password." });
  const token = await createResetToken(user.id, user.sessionVersion);
  const resetUrl = resetUrlFor(token);
  const sent = await sendResetEmail(user, token);
  await audit(getDb(), { action: "password_reset_requested", entityType: "account", entityId: id, institutionId: user.institutionId });
  // Said plainly, so the screen can tell an administrator when nothing was actually emailed (no provider set up, or the send failed).
  const delivered = sent.emailStatus === "SENT" && sent.emailProvider !== "console";
  return { ok: true, delivered, emailProvider: sent.emailProvider, ...(env.NODE_ENV !== "production" ? { devResetUrl: resetUrl } : {}) };
}

/**
 * Sets a temporary password for an account, for an administrator to pass on when the reset link can't reach the person
 * (no email provider, a lost mailbox). The account must then choose its own password at its next sign-in, every
 * session it has is ended, and any reset link already sent stops working. The code is returned once and never kept.
 */
export async function setTemporaryPassword(id: string, actorId: string) {
  if (id === actorId) throw new ValidationError({ status: "Use Change password to set your own password." });
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!user) throw new NotFoundError("Account");
  if (user.status !== "ACTIVE") throw new ValidationError({ status: "Activate the account before setting its password." });
  const temporaryPassword = generateTemporaryCode();
  await db
    .update(users)
    .set({ passwordHash: hashPassword(temporaryPassword), mustChangePassword: true, sessionVersion: sql`${users.sessionVersion} + 1`, failedLoginCount: 0, lockedUntil: null })
    .where(eq(users.id, id));
  await audit(db, { action: "password_set_by_admin", entityType: "account", entityId: id, institutionId: user.institutionId });
  return { temporaryPassword };
}

/** Deletes an account (see accountResource.remove). Nobody deletes the account they are signed in with. */
export async function deleteAccount(id: string, actorId: string) {
  if (id === actorId) throw new ValidationError({ status: "You can't delete the account you are signed in with." });
  await deleteResource(accountResource, id, {});
}
