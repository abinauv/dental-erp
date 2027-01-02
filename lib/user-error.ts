/**
 * An error whose message is written for the person who made the request, such
 * as "Patient is on DND registry". Every other error is the server's own
 * business: it's logged, and the request gets the route's general message.
 */
export class UserError extends Error {
  // Checked instead of the class: Next.js may load this module more than once.
  readonly forUser = true
}

/** What to tell the person about an error: its own message, or the route's. */
export function errorForUser(error: unknown, fallback: string): string {
  return error instanceof Error && (error as Partial<UserError>).forUser === true
    ? error.message
    : fallback
}
