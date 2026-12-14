import "server-only";
import { getTableName, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Executor } from "@/server/db/client";

/**
 * What still points at a record. References that would stop the database deleting it count. References that are
 * cleared or removed along with it (sessions, notices, set-null links) do not, except the cascading tables named in
 * `alsoCount`: work that would be silently destroyed, such as a student's applications.
 * The result names the tables and how many rows, so a refusal can say what is in the way.
 */
export async function dependentsOf(db: Executor, table: PgTable, id: string, opts: { ignoreTables?: string[]; alsoCount?: string[] } = {}): Promise<{ table: string; count: number }[]> {
  const target = getTableName(table);
  const refs = (await db.execute(sql`
    SELECT cl.relname AS child, a.attname AS col, c.confdeltype AS rule
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_class tg ON tg.oid = c.confrelid
    JOIN pg_namespace ns ON ns.oid = tg.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND tg.relname = ${target} AND ns.nspname = current_schema()
      AND c.confdeltype IN ('a', 'r', 'c') AND array_length(c.conkey, 1) = 1
  `)) as unknown as { rows?: { child: string; col: string; rule: string }[] } | { child: string; col: string; rule: string }[];
  const list = Array.isArray(refs) ? refs : (refs.rows ?? []);
  const out: { table: string; count: number }[] = [];
  for (const r of list) {
    if (opts.ignoreTables?.includes(r.child)) continue;
    // Rows that are removed along with it (sessions, notices, profile details) aren't "use", unless named as work worth protecting.
    if (r.rule === "c" && !opts.alsoCount?.includes(r.child)) continue;
    const q: SQL = sql`SELECT count(*)::int AS n FROM ${sql.identifier(r.child)} WHERE ${sql.identifier(r.col)} = ${id}`;
    const res = (await db.execute(q)) as unknown as { rows?: { n: number }[] } | { n: number }[];
    const n = Number((Array.isArray(res) ? res : (res.rows ?? []))[0]?.n ?? 0);
    if (n > 0) out.push({ table: r.child, count: n });
  }
  return out;
}

const NAMES: Record<string, string> = {
  application_institutions: "applications",
  applications: "applications",
  programs: "study programs",
  faculties: "faculties",
  departments: "departments",
  admissions: "admissions",
  deliberation_runs: "deliberation runs",
  deliberation_subscriptions: "deliberation subscriptions",
  admission_rules: "admission rules",
  users: "accounts",
};
const readable = (t: string) => NAMES[t] ?? t.replace(/_/g, " ");

/** "applications (3), study programs (2)": what is in the way, in words. */
export function describeDependents(list: { table: string; count: number }[]): string {
  return list.map((d) => `${readable(d.table)} (${d.count})`).join(", ");
}
