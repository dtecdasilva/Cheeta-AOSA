/**
 * An institution's accreditations. It has a primary one (the "Accredited by"
 * body and its number, the original fields) and may hold others: another body's
 * number, or a second number from the same one. The server and the form
 * apply the same rules, so they can't disagree.
 */

export interface Accreditation {
  /** Parameter id in "accreditation-bodies". */
  bodyId: string;
  code: string;
}

/** The primary accreditation plus the others. */
export const MAX_ACCREDITATIONS = 10;

/** Two numbers are the same number when they match ignoring capitals and surrounding spaces. */
export const codeKey = (code: string) => code.trim().toLowerCase();

/** Every accreditation of an institution, the primary one first. */
export function allAccreditations(i: { accreditationBodyId: string; accreditationCode: string; additionalAccreditations?: Accreditation[] | null }): Accreditation[] {
  return [{ bodyId: i.accreditationBodyId, code: i.accreditationCode }, ...(i.additionalAccreditations ?? [])];
}

/** The numbers that appear more than once in one institution's list, as typed (empty when there are none). */
export function repeatedCodes(list: Accreditation[]): string[] {
  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const { code } of list) {
    const key = codeKey(code);
    if (!key) continue;
    if (seen.has(key) && !repeated.some((r) => codeKey(r) === key)) repeated.push(code.trim());
    seen.add(key);
  }
  return repeated;
}
