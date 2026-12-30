import { requireRole } from "@/lib/auth/guard";
import { PAGE_MAIN_CLASS } from "@/components/ui";
import { StatementView } from "@/components/payouts/StatementView";

export default async function InstitutionPayoutsPage({ searchParams }: { searchParams: Promise<{ ref?: string; application?: string }> }) {
  await requireRole(["INSTITUTION_ADMIN", "INSTITUTION_ADMISSION_USER"]);
  // Set when arriving from an application review: the transaction to select, and what to search for.
  const { ref, application } = await searchParams;
  return (
    <main className={PAGE_MAIN_CLASS}>
      <StatementView url="/api/institution/payouts" focus={application ? { reference: ref ?? "", applicationId: application } : undefined} />
    </main>
  );
}
