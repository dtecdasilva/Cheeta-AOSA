import Link from "next/link";
import { PAGE_MAIN_CLASS } from "@/components/ui";
import { AdminDashboard } from "@/components/admin/dashboard/AdminDashboard";
import { platformIntake } from "@/server/modules/institutions/discovery.service";
import { getDb } from "@/server/db/client";
import { getT } from "@/lib/i18n/server";
import { getSessionUser } from "@/lib/auth/guard";
import { staffAllowedPaths } from "@/lib/auth/permissions";
import { permissionsOf } from "@/server/auth/access";

export default async function AdminDashboardPage() {
  const tr = await getT();
  const user = await getSessionUser();
  // Cheeta staff see only the tasks the main administrator has ticked for them.
  if (user?.role === "AOSA_STAFF") {
    const paths = staffAllowedPaths(await permissionsOf(getDb(), user));
    const links = [
      { href: "/admin/payments", label: "Application fee payments", text: "Check each recorded payment, then approve or reject it." },
      { href: "/admin/students/register", label: "Student Registration", text: "Register a student." },
      { href: "/admin/students/summary", label: "Student Summary", text: "Find and view student records." },
      { href: "/admin/applications", label: "Student Application", text: "View applications to every institution." },
    ].filter((l) => paths.some((p) => l.href === p || l.href.startsWith(p + "/")));
    return (
      <main className={PAGE_MAIN_CLASS}>
        <h1 className="text-xl font-semibold">{tr("Welcome, {name}", { name: user.fullName })}</h1>
        <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{tr("Your account can do the tasks below. Anything else stays with the main administrator.")}</p>
        <ul className="mt-5 grid gap-3 sm:grid-cols-2">
          {links.length === 0 && <li className="text-sm text-[var(--color-ink-soft)]">{tr("No task has been ticked for your account yet. Ask the main administrator.")}</li>}
          {links.map((l) => (
            <li key={l.href} className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4">
              <Link href={l.href} className="font-medium underline underline-offset-4">{tr(l.label)}</Link>
              <p className="mt-1 text-sm text-[var(--color-ink-soft)]">{tr(l.text)}</p>
            </li>
          ))}
        </ul>
      </main>
    );
  }
  // No institution can be applied to outside the current academic year's intake: say so where Cheeta looks first.
  const intake = await platformIntake(getDb());
  return (
    <main className={PAGE_MAIN_CLASS}>
      {!intake.open && (
        <div role="alert" className="mb-6 rounded-lg border border-[var(--color-warning-soft)] bg-[var(--color-warning-soft)] px-4 py-3 text-sm text-[var(--color-ink)]">
          <p className="font-semibold">{tr("Students can't apply to any institution right now.")}</p>
          <p className="mt-1">
            {tr(intake.reason)}{" "}
            {tr("Set the current academic year's opening and closing dates under")}{" "}
            <Link href="/admin/parameters/application/academic-years" className="font-medium underline underline-offset-4">
              {tr("Application parameters → Academic years")}
            </Link>
            .
          </p>
        </div>
      )}
      <AdminDashboard />
    </main>
  );
}
