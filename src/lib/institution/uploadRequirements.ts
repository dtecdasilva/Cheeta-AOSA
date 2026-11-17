/**
 * An institution's upload requirements: the documents it asks applicants
 * for, and the rules each must meet.
 *
 * A requirement is for one document type from the platform's "Upload
 * types" list (Cheeta administration, Application parameters). The type
 * sets the outer limits (which formats it may be uploaded in and its
 * largest size) and the institution chooses within them. Both the form
 * and the API apply the rules below, so they can't disagree.
 */

/** The formats an upload can be checked to really be, by its content. Anything else is refused whatever a list says. */
export const UPLOAD_FILE_TYPES = ["pdf", "jpg", "png"] as const;
export type UploadFileType = (typeof UPLOAD_FILE_TYPES)[number];

export const UPLOAD_FILE_TYPE_LABELS: Record<UploadFileType, string> = { pdf: "PDF", jpg: "JPG", png: "PNG" };

/** The smallest limit an institution can set; below this nothing legible fits. */
export const MIN_UPLOAD_SIZE_KB = 50;

export interface UploadRequirement {
  id: string;
  institutionId: string;
  /** Null only on a requirement entered before document types were chosen from the list. */
  documentTypeId: string | null;
  /** The document type's name, as applicants see it (or the institution's own name for a custom document). */
  name: string;
  /** A document the institution named itself because the platform's list has nothing that fits. */
  custom?: boolean;
  description: string;
  required: boolean;
  /** Applicants upload its front and its back (two files), as for an ID card. */
  bothSides: boolean;
  /** Requirements with the same group name are alternatives: the applicant provides any one of them. Empty: it stands alone. */
  alternativeGroup: string;
  fileTypes: string[];
  maxSizeKb: number;
  status: "ACTIVE" | "INACTIVE";
  updatedAt: string;
}

/** The pseudo document type an institution picks to name a document of its own ("Additional uploads"). */
export const CUSTOM_DOCUMENT_TYPE = "custom";

/** A document type an institution can ask for, with the limits it sets. */
export interface DocumentTypeOption {
  id: string;
  label: string;
  /** Formats the type may be uploaded in, limited to those the platform can check. */
  fileTypes: UploadFileType[];
  /** The type's largest size, never more than the platform's own upload limit. */
  maxSizeKb: number;
  /** A certified copy is expected. */
  certified: boolean;
  /** Already on this institution's list (a type is asked for once). */
  inUse: boolean;
}

/** "JPEG" and ".jpg" are the same format as "jpg". */
export function normaliseFileType(value: string): string {
  const v = value.trim().toLowerCase().replace(/^\./, "");
  return v === "jpeg" ? "jpg" : v;
}

/** The formats in a list (as an administrator typed them) that uploads can be checked against, each once. */
export function supportedFileTypes(formats: unknown): UploadFileType[] {
  const wanted = new Set((Array.isArray(formats) ? formats : []).map((f) => normaliseFileType(String(f))));
  return UPLOAD_FILE_TYPES.filter((t) => wanted.has(t));
}

/** A document type's size limit in KB, capped by the platform's. */
export function documentTypeMaxKb(maxSizeMb: unknown, platformMaxKb: number): number {
  const mb = Number(maxSizeMb);
  return Number.isFinite(mb) && mb > 0 ? Math.min(Math.round(mb * 1024), platformMaxKb) : platformMaxKb;
}

/** Checks an institution's choices against the document type's limits. Returns a message per field that is wrong. */
export function validateRequirementLimits(input: { fileTypes: string[]; maxSizeKb: number }, type: Pick<DocumentTypeOption, "label" | "fileTypes" | "maxSizeKb">): Partial<Record<"fileTypes" | "maxSizeKb", string>> {
  const errors: Partial<Record<"fileTypes" | "maxSizeKb", string>> = {};
  const chosen = input.fileTypes.map(normaliseFileType);
  const refused = chosen.filter((t) => !(type.fileTypes as string[]).includes(t));
  if (chosen.length === 0) errors.fileTypes = "Choose at least one file type.";
  else if (refused.length) errors.fileTypes = `${type.label} can be uploaded as ${type.fileTypes.map((t) => UPLOAD_FILE_TYPE_LABELS[t]).join(", ")} only.`;
  if (!Number.isInteger(input.maxSizeKb) || input.maxSizeKb < MIN_UPLOAD_SIZE_KB) errors.maxSizeKb = `Enter a size of at least ${MIN_UPLOAD_SIZE_KB} KB.`;
  else if (input.maxSizeKb > type.maxSizeKb) errors.maxSizeKb = `The largest size allowed for this document is ${formatFileSize(type.maxSizeKb)}.`;
  return errors;
}

/** 2048 → "2 MB", 1536 → "1.5 MB", 500 → "500 KB". */
export function formatFileSize(kb: number): string {
  if (kb < 1024) return `${kb} KB`;
  const mb = kb / 1024;
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

export function formatFileTypes(types: string[]): string {
  return types.map((t) => t.toUpperCase()).join(", ");
}

// ---------------------------------------------------------------------------
// Two-sided documents, and "either / or" groups
//
// The rules for what an applicant still has to upload live here, and only
// here: the server's readiness check, the applicant's screens and the
// institution's review all ask these functions, so they can't disagree.
// ---------------------------------------------------------------------------

export type DocumentSide = "FRONT" | "BACK";
export const DOCUMENT_SIDES: readonly DocumentSide[] = ["FRONT", "BACK"];
// "Front side" / "Back side", not "Front" / "Back": a bare "Back" is the navigation button in the translations.
export const SIDE_LABELS: Record<DocumentSide, string> = { FRONT: "Front side", BACK: "Back side" };

export const MAX_GROUP_NAME_CHARS = 80;

/** A group name tidied: no stray spaces. */
export const cleanGroupName = (name: string) => name.trim().replace(/\s+/g, " ");
/** Two groups are the same group when their names match ignoring capitals and spacing. */
export const groupKey = (name: string) => cleanGroupName(name).toLowerCase();

/** What the rules need to know of a requirement. */
export interface RequirementRule {
  id: string;
  name: string;
  required: boolean;
  bothSides?: boolean;
  alternativeGroup?: string;
}

/** What the rules need to know of an uploaded document (one whose file is still stored). */
export interface UploadedDocument {
  requirementId: string | null;
  side?: DocumentSide | null;
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED";
}

/** The files a requirement needs: one, or its front and its back. */
export const slotsOf = (r: Pick<RequirementRule, "bothSides">): (DocumentSide | null)[] => (r.bothSides ? [...DOCUMENT_SIDES] : [null]);

/**
 * The document filling one slot of a requirement. A file with no side on a two-sided requirement counts as its front:
 * it was uploaded when one file was enough.
 */
export function documentIn<D extends UploadedDocument>(r: Pick<RequirementRule, "id" | "bothSides">, docs: D[], side: DocumentSide | null): D | undefined {
  const mine = docs.filter((d) => d.requirementId === r.id);
  return r.bothSides ? mine.find((d) => (d.side ?? "FRONT") === side) : mine[0];
}

/** The slots of a requirement that have no file yet. */
export const missingSlots = <D extends UploadedDocument>(r: Pick<RequirementRule, "id" | "bothSides">, docs: D[]) => slotsOf(r).filter((side) => !documentIn(r, docs, side));

/** A requirement's name with the side, for a file of a two-sided one: "National ID card (front)". */
export const nameWithSide = (name: string, side: DocumentSide | null | undefined) => (side ? `${name} (${SIDE_LABELS[side].toLowerCase()})` : name);

/** One thing the applicant has to provide: a requirement on its own, or a group of alternatives of which any one will do. */
export interface UploadUnit<R extends RequirementRule, D extends UploadedDocument> {
  requirements: R[];
  /** The group's name when this is a group of two or more alternatives. */
  group: string | null;
  /** Asked for: any of its requirements is required. */
  required: boolean;
  /** At least one of its requirements has all its files uploaded (whatever the institution made of them). */
  complete: boolean;
  /** Complete, and none of those files was rejected: nothing more to do. */
  satisfied: boolean;
  /** The requirement that satisfied it, for a group. */
  satisfiedBy: R | null;
  /** Rejected files the applicant must upload again: those of a group that no alternative satisfies, or of a requirement on its own. */
  rejected: D[];
}

export function uploadUnits<R extends RequirementRule, D extends UploadedDocument>(requirements: R[], docs: D[]): UploadUnit<R, D>[] {
  const buckets: R[][] = [];
  const byGroup = new Map<string, R[]>();
  for (const r of requirements) {
    const key = r.alternativeGroup ? groupKey(r.alternativeGroup) : "";
    if (!key) buckets.push([r]);
    else if (byGroup.has(key)) byGroup.get(key)!.push(r);
    else {
      const bucket = [r];
      byGroup.set(key, bucket);
      buckets.push(bucket);
    }
  }
  return buckets.map((members) => {
    const rejectedOf = (r: R) => docs.filter((d) => d.requirementId === r.id && d.reviewStatus === "REJECTED");
    const complete = (r: R) => missingSlots(r, docs).length === 0;
    const satisfiedBy = members.find((r) => complete(r) && rejectedOf(r).length === 0) ?? null;
    return {
      requirements: members,
      group: members.length > 1 ? cleanGroupName(members[0].alternativeGroup ?? "") : null,
      required: members.some((r) => r.required),
      complete: members.some(complete),
      satisfied: satisfiedBy !== null,
      satisfiedBy,
      rejected: satisfiedBy ? [] : members.flatMap(rejectedOf),
    };
  });
}

/** What a unit is called when something is missing: its name, "front", "back", or "A or B" for alternatives. */
export function unitLabel<R extends RequirementRule, D extends UploadedDocument>(unit: UploadUnit<R, D>, docs: D[]): string {
  if (unit.group) return unit.requirements.map((r) => r.name).join(" or ");
  const r = unit.requirements[0];
  const missing = missingSlots(r, docs);
  return r.bothSides && missing.length === 1 ? nameWithSide(r.name, missing[0]) : r.name;
}

/**
 * Whether the uploads are done: what is missing (only what is asked for), and the rejected files that still need
 * replacing. Documents the institution rejected on an alternative that another one makes up for don't count.
 */
export function uploadReadiness<R extends RequirementRule, D extends UploadedDocument>(requirements: R[], docs: D[]) {
  const units = uploadUnits(requirements, docs);
  const asked = units.filter((u) => u.required);
  return {
    units,
    askedFor: asked.length,
    missing: asked.filter((u) => !u.complete).map((u) => unitLabel(u, docs)),
    rejected: units.flatMap((u) => u.rejected),
  };
}
