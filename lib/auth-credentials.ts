import type { Prisma } from '@/lib/generated/prisma/client'
import { prisma } from './prisma'
import { logger } from './logger'
import { runWithSystemContext, runWithTenantContext } from './audit-context'

// Better Auth's email/password sign-in verifies the hash stored on the user's
// `credential` BaAccount row, while the mobile token route and the app's own
// user management read and write User.password. The two must always hold the
// same bcrypt hash: a user created with only User.password set cannot sign in
// on the web, and a password reset that misses BaAccount leaves the old
// password working there.
//
// Every place that sets a password writes User.password as before and then
// calls syncCredentialAccount() inside the same transaction. For credential
// writes Better Auth makes itself, lib/auth registers
// mirrorCredentialPassword() as an account database hook.

export const CREDENTIAL_PROVIDER_ID = 'credential'

// Matches the id the 20261029130000 backfill used, so a user can never end up
// with two credential rows from the app (a concurrent second create hits the
// primary key instead).
export function credentialAccountId(userId: string): string {
  return `bacred_${userId}`
}

type Db = Pick<Prisma.TransactionClient, 'baAccount'>

/** Point the user's Better Auth credential at `passwordHash` (a bcrypt hash). */
export async function syncCredentialAccount(
  db: Db,
  userId: string,
  passwordHash: string
): Promise<void> {
  const { count } = await db.baAccount.updateMany({
    where: { userId, providerId: CREDENTIAL_PROVIDER_ID },
    data: { password: passwordHash },
  })
  if (count > 0) return

  await db.baAccount.create({
    data: {
      id: credentialAccountId(userId),
      accountId: userId,
      providerId: CREDENTIAL_PROVIDER_ID,
      userId,
      password: passwordHash,
    },
  })
}

// Copy a credential hash Better Auth wrote (e.g. via its /change-password
// endpoint) back onto User.password. Better Auth only writes a password the
// person chose themselves, so this also clears mustChangePassword. It runs
// after the account write has committed, so a failure is logged rather than
// thrown: the new password is already in effect for web sign-in.
//
// A reset (/reset-password) updates the account in a way that doesn't pass
// the row here; lib/auth-passwords handles that one.
export async function mirrorCredentialPassword(account: {
  providerId?: unknown
  userId?: unknown
  password?: unknown
}): Promise<void> {
  if (account.providerId !== CREDENTIAL_PROVIDER_ID) return
  const userId = account.userId
  const password = account.password
  if (typeof userId !== 'string' || typeof password !== 'string') return
  try {
    const row = await runWithSystemContext({ reason: 'user-lookup' }, () =>
      prisma.user.findUnique({
        where: { id: userId },
        select: { hospitalId: true },
      })
    )
    if (!row?.hospitalId) {
      logger.error(
        { userId },
        'Cannot mirror credential password: user clinic unknown'
      )
      return
    }
    await runWithTenantContext(row.hospitalId, () =>
      prisma.user.update({
        where: { id: userId },
        data: { password, mustChangePassword: false },
      })
    )
  } catch (err) {
    logger.error(
      { err, userId: account.userId },
      'Failed to mirror credential password to User.password'
    )
  }
}
