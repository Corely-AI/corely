import { Prisma } from "@prisma/client";

export function isDatabaseUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/** True when the unique constraint that failed covers exactly the given field. */
export function isUniqueConstraintErrorOn(error: unknown, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return false;
  }
  // Driver adapters report the fields in their own error instead of `meta.target`.
  const driverError = error.meta?.driverAdapterError as
    | { cause?: { constraint?: { fields?: unknown } } }
    | undefined;
  const fields = error.meta?.target ?? driverError?.cause?.constraint?.fields;
  return (
    Array.isArray(fields) &&
    fields.length === 1 &&
    String(fields[0]).replace(/^"|"$/g, "") === field
  );
}
