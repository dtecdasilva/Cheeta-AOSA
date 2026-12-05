import { handler } from "@/server/http/handler";
import { created } from "@/server/http/respond";
import { BadRequestError, ValidationError } from "@/server/http/errors";
import { fileUrl, storeUpload } from "@/server/storage/files.service";

/**
 * Upload the proof of a payout to an institution (multipart/form-data: file; PDF, JPG or PNG, up to 5 MB). Cheeta
 * administration only. The proof is attached by recording the payout (or saving it on an existing one) with
 * `proofFileId` set to the id returned here; until then only the administrator who uploaded it can open it.
 */
export const POST = handler({ auth: ["AOSA_ADMIN"] }, async ({ req, user }) => {
  const form = await req.formData().catch(() => {
    throw new BadRequestError("Send the file as multipart/form-data.");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new ValidationError({ file: "Choose the receipt or transfer slip to upload." });
  const stored = await storeUpload({ owner: user, file, purpose: "payout-proof" });
  return created({ data: { id: stored.id, name: stored.originalName, url: fileUrl(stored) } });
});
