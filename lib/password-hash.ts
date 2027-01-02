import { logger } from '@/lib/logger'

/**
 * Hashing and checking passwords with bcrypt.
 *
 * bcrypt is slow on purpose: about 50 ms of pure calculation per password.
 * bcryptjs does that in JavaScript on the thread that also answers every other
 * request, so each sign-in made everyone else wait. @node-rs/bcrypt does the
 * same calculation in compiled (Rust) code on Node's background threads. The
 * hashes are the same format, and each library accepts the other's.
 *
 * @node-rs/bcrypt comes as a ready-made binary for each platform. Should there
 * be none for the one we're on, bcryptjs takes over: slower, but people can
 * sign in.
 */

/** bcrypt's cost factor: 2^10 rounds. Don't lower it. */
export const BCRYPT_COST = 10

interface Bcrypt {
  hash(password: string, cost: number): Promise<string>
  compare(password: string, hash: string): Promise<boolean>
}

async function load(): Promise<Bcrypt> {
  try {
    const native = await import('@node-rs/bcrypt')
    return {
      hash: (password, cost) => native.hash(password, { cost }),
      compare: (password, hash) => native.compare(password, hash),
    }
  } catch (err) {
    logger.warn({ err }, 'No compiled bcrypt for this platform: signing in will be slower')
    return (await import('bcryptjs')).default
  }
}

let bcrypt: Promise<Bcrypt> | undefined
const loaded = () => (bcrypt ??= load())

/** The bcrypt hash to store for `password`. */
export async function hashPassword(password: string): Promise<string> {
  return (await loaded()).hash(password, BCRYPT_COST)
}

/** Whether `password` is the one `hash` was made from. False for anything that isn't a hash. */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return (await loaded()).compare(password, hash)
}
