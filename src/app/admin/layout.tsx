import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/guard";
import { pathAllowed, staffAllowedPaths } from "@/lib/auth/permissions";
import { AuthProvider } from "@/context/AuthContext";
import { getDb } from "@/server/db/client";
import { permissionsOf } from "@/server/auth/access";
import { AdminShell } from "./AdminShell";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole(["AOSA_ADMIN", "AOSA_STAFF"]);
  // Cheeta staff reach only the pages for the tasks ticked for them; the API refuses the rest as well.
  let allowedPaths: string[] | null = null;
  if (user.role === "AOSA_STAFF") {
    allowedPaths = staffAllowedPaths(await permissionsOf(getDb(), user));
    const pathname = (await headers()).get("x-pathname") ?? "";
    if (!pathAllowed(pathname, allowedPaths)) redirect("/admin/dashboard");
  }
  return (
    <AuthProvider initialUser={user}>
      <AdminShell user={user} allowedPaths={allowedPaths}>
        {children}
      </AdminShell>
    </AuthProvider>
  );
}
