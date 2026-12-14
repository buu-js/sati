/**
 * Typed errors thrown by sati-orm writes, so callers can match on a stable
 * class instead of engine-specific SQLSTATE codes or message text.
 */

/** A write violated a unique constraint. Thrown on D1, SQLite, and Postgres. */
export class UniqueViolation extends Error {
  /** Stable discriminator, independent of the underlying engine. */
  readonly kind = "UniqueViolation" as const

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "UniqueViolation"
  }
}

/**
 * Re-throws `error` as a `UniqueViolation` when the engine reported a unique
 * constraint failure, and re-throws everything else unchanged.
 */
export function mapUniqueError(error: unknown): never {
  if (error instanceof UniqueViolation) throw error

  const code = (error as { code?: unknown } | null)?.code
  const message = error instanceof Error ? error.message : String(error)

  const isUnique =
    code === "23505" || // Postgres unique_violation
    /UNIQUE constraint failed/i.test(message) || // SQLite / D1
    /duplicate key value violates unique constraint/i.test(message) // Postgres fallback

  if (isUnique) throw new UniqueViolation(message, { cause: error })
  throw error
}
