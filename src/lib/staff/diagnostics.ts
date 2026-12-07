import { ZodError } from "zod";

/**
 * What may be written to the server log about a failure nobody planned for. A database or provider message can quote a
 * customer's name or a file name, so only the kind of failure and, for a wrongly shaped answer, the names of the fields are kept.
 */
export function describeUnexpected(error: unknown): Record<string, unknown> {
  if (error instanceof ZodError) return { kind: "unexpected_shape", paths: error.issues.map((i) => i.path.join(".") || "(root)") };
  if (error instanceof Error) return { kind: "error", name: error.name };
  return { kind: typeof error };
}
