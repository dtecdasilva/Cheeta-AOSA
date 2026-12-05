import { createApiCollection, type RemoteSpec } from "./store";
import { paramId, type ParamStatus } from "./parameters";
import { mockFaculties } from "@/lib/mockData/faculties";
import { mockDepartments } from "@/lib/mockData/departments";
import { mockPrograms } from "@/lib/mockData/programs";

/**
 * Faculties, departments and study programs across every institution, as
 * the Administration portal manages them.
 *
 * Stored in the database: these collections read and write
 * /api/admin/faculties, /api/admin/departments and /api/admin/programs.
 * Each record points at its parent by id (program → department → faculty
 * → institution). The seed lists come from the institution portal's
 * sample data (src/lib/mockData); they are what an empty database is
 * first filled from (never shown on screen).
 */

export interface AdminFaculty {
  id: string;
  institutionId: string;
  name: string;
  code: string;
  dean: string;
  email: string;
  phone: string;
  address: string;
  location?: string;
  regionId?: string | null;
  townId?: string | null;
  status: ParamStatus;
  updatedAt: string;
}

export interface AdminDepartment {
  id: string;
  institutionId: string;
  facultyId: string;
  name: string;
  code: string;
  head: string;
  email: string;
  phone: string;
  address?: string;
  location?: string;
  regionId?: string | null;
  townId?: string | null;
  status: ParamStatus;
  updatedAt: string;
}

export type StudyMode = "FULL_TIME" | "PART_TIME" | "DISTANCE";
export type TeachingLanguage = "EN" | "FR" | "BILINGUAL";

export interface AdminProgram {
  id: string;
  institutionId: string;
  facultyId: string;
  departmentId: string;
  code: string;
  name: string;
  /** Parameter id in the "qualification-types" list. */
  qualificationId: string;
  durationYears: number;
  studyMode: StudyMode;
  language: TeachingLanguage;
  availableSpaces: number;
  entryRequirements: string;
  status: ParamStatus;
  updatedAt: string;
}

export const STUDY_MODE_LABELS: Record<StudyMode, string> = {
  FULL_TIME: "Full time",
  PART_TIME: "Part time",
  DISTANCE: "Distance learning",
};

export const LANGUAGE_LABELS: Record<TeachingLanguage, string> = {
  EN: "English",
  FR: "French",
  BILINGUAL: "Bilingual",
};

const SEEDED_AT = "2026-01-10T09:00:00.000Z";

/**
 * These records have the same fields in the API as on the screens, so
 * they pass straight through; only the id and timestamps, which the
 * server owns, are left out of what is sent.
 */
function remoteFor<T extends { id: string; updatedAt: string }>(url: string): RemoteSpec<T> {
  return {
    url,
    fromApi: (row) => row as unknown as T,
    toApi: (item) => {
      const { id: _id, updatedAt: _u, ...rest } = item as Record<string, unknown>;
      void _id, _u;
      delete rest.createdAt;
      return rest;
    },
  };
}
const toStatus = (s: "active" | "inactive"): ParamStatus => (s === "active" ? "ACTIVE" : "INACTIVE");
const initials = (name: string) =>
  name
    .replace(/^(Faculty|School|Department|Institute) of /i, "")
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 4);

export const facultyStore = createApiCollection<AdminFaculty>("faculties", () =>
  mockFaculties.map((f) => ({
    id: f.id,
    institutionId: f.institutionId,
    name: f.name,
    code: initials(f.name),
    dean: f.dean,
    email: f.email ?? "",
    phone: f.phone ?? "",
    address: f.address ?? "",
    status: toStatus(f.status),
    updatedAt: SEEDED_AT,
  })),
  remoteFor<AdminFaculty>("/api/admin/faculties")
);

export const departmentStore = createApiCollection<AdminDepartment>("departments", () =>
  mockDepartments.map((d) => ({
    id: d.id,
    institutionId: d.institutionId,
    facultyId: d.facultyId ?? "",
    name: d.name,
    code: initials(d.name),
    head: d.head,
    email: d.email ?? "",
    phone: d.phone ?? "",
    status: toStatus(d.status),
    updatedAt: SEEDED_AT,
  })),
  remoteFor<AdminDepartment>("/api/admin/departments")
);

/** The institution portal's qualification ids, mapped onto the parameter list. */
const QUALIFICATION_CODES: Record<string, string> = { "q-bsc": "BSC", "q-msc": "MSC", "q-bcom": "BCOM", "q-hnd": "HND" };

export const programStore = createApiCollection<AdminProgram>("programs", () =>
  mockPrograms.map((p) => {
    const qual = QUALIFICATION_CODES[p.qualificationId ?? ""] ?? "BSC";
    return {
      id: p.id,
      institutionId: p.institutionId,
      facultyId: p.facultyId ?? "",
      departmentId: p.departmentId ?? "",
      code: p.code,
      name: p.name,
      qualificationId: paramId("qualification-types", qual),
      durationYears: qual === "HND" ? 2 : 3,
      studyMode: "FULL_TIME" as const,
      language: p.institutionId === "inst-2" ? ("FR" as const) : ("BILINGUAL" as const),
      availableSpaces: p.availableSpaces ?? 0,
      entryRequirements: "",
      status: toStatus(p.status),
      updatedAt: SEEDED_AT,
    };
  }),
  remoteFor<AdminProgram>("/api/admin/programs")
);
