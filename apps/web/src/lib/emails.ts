import { z } from "zod";

/** Email addresses typed in one field, apart by commas or spaces. */
export const Emails = z
  .string()
  .trim()
  .transform((s) => s.split(/[\s,]+/).filter(Boolean))
  .pipe(z.array(z.string().email("One of those isn't an email address.")).min(1, "Add at least one email address.").max(20, "That's more than 20 addresses."));
