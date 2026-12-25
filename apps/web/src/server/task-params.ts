import { z } from "zod";

export const taskParamsSchema = z.object({
  id: z.uuid(),
  key: z
    .string()
    .min(1)
    .max(100)
    .transform((k) => {
      try {
        return decodeURIComponent(k);
      } catch {
        return k;
      }
    })
    // Postgres text cannot hold a NUL character.
    .refine((k) => !k.includes("\0")),
});
