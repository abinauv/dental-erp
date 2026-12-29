/**
 * Human-approval flow for mutating AI intents.
 *
 * A pending action is persisted as an `AISkillExecution` row with status
 * PENDING. The returned approval token is HMAC-signed and bound to the user,
 * hospital, intent, params and an expiry. Approval is a separate POST that
 * submits only the token; the server verifies the signature/claims and
 * atomically claims the pending row (`PENDING -> RUNNING`) so a token cannot
 * be replayed, including across multiple server instances.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'

export const APPROVAL_TTL_MS = 10 * 60 * 1000

export interface ApprovalPayload {
  nonce: string
  userId: string
  hospitalId: string
  intent: string
  params: Record<string, string>
  exp: number
}

function getSecret(): string {
  const secret = process.env.AI_APPROVAL_SECRET || process.env.NEXTAUTH_SECRET
  if (!secret) {
    throw new Error('AI_APPROVAL_SECRET or NEXTAUTH_SECRET must be set')
  }
  return secret
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export function createApprovalToken(
  input: {
    nonce: string
    userId: string
    hospitalId: string
    intent: string
    params: Record<string, string>
  },
  ttlMs: number = APPROVAL_TTL_MS
): { token: string; exp: number } {
  const payload: ApprovalPayload = {
    nonce: input.nonce,
    userId: input.userId,
    hospitalId: input.hospitalId,
    intent: input.intent,
    params: input.params,
    exp: Date.now() + ttlMs,
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return { token: `${encoded}.${sign(encoded, getSecret())}`, exp: payload.exp }
}

export function verifyApprovalToken(
  token: string | null | undefined,
  expected: { userId: string; hospitalId: string }
): ApprovalPayload | null {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encoded, signature] = parts
  if (!encoded || !signature) return null

  let expectedSig: string
  try {
    expectedSig = sign(encoded, getSecret())
  } catch {
    return null
  }
  const providedBuf = Buffer.from(signature, 'utf8')
  const expectedBuf = Buffer.from(expectedSig, 'utf8')
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return null
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

  const p = parsed as Partial<ApprovalPayload>
  if (typeof p.nonce !== 'string' || !p.nonce) return null
  if (typeof p.userId !== 'string' || !p.userId) return null
  if (typeof p.hospitalId !== 'string' || !p.hospitalId) return null
  if (typeof p.intent !== 'string' || !p.intent) return null
  if (!p.params || typeof p.params !== 'object' || Array.isArray(p.params)) return null
  if (typeof p.exp !== 'number' || !Number.isFinite(p.exp) || p.exp <= Date.now()) return null
  if (p.userId !== expected.userId || p.hospitalId !== expected.hospitalId) return null

  const params: Record<string, string> = {}
  for (const [key, value] of Object.entries(p.params as Record<string, unknown>)) {
    if (typeof value !== 'string') return null
    params[key] = value
  }

  return {
    nonce: p.nonce,
    userId: p.userId,
    hospitalId: p.hospitalId,
    intent: p.intent,
    params,
    exp: p.exp,
  }
}

export async function createPendingApproval(input: {
  hospitalId: string
  userId: string
  intent: string
  params: Record<string, string>
  summary?: string
  command?: string
  patientId?: string
  page?: string
}): Promise<{ token: string; exp: number; nonce: string }> {
  const nonce = randomBytes(16).toString('hex')
  const { token, exp } = createApprovalToken({
    nonce,
    userId: input.userId,
    hospitalId: input.hospitalId,
    intent: input.intent,
    params: input.params,
  })

  await prisma.aISkillExecution.create({
    data: {
      id: nonce,
      hospitalId: input.hospitalId,
      userId: input.userId,
      skill: input.intent,
      input: {
        command: input.command,
        patientId: input.patientId,
        page: input.page,
        params: input.params,
        approvalNonce: nonce,
        requiresApproval: true,
      } as any,
      output: { pendingApproval: true, summary: input.summary ?? null } as any,
      status: 'PENDING',
    },
  })

  return { token, exp, nonce }
}

/**
 * Verify the token and atomically claim the pending execution row. Returns
 * null for invalid/expired/tampered tokens, wrong user/hospital, missing
 * rows, or already-consumed approvals.
 */
export async function consumePendingApproval(input: {
  token: string
  userId: string
  hospitalId: string
}): Promise<ApprovalPayload | null> {
  const payload = verifyApprovalToken(input.token, {
    userId: input.userId,
    hospitalId: input.hospitalId,
  })
  if (!payload) return null

  const record = await prisma.aISkillExecution.findUnique({ where: { id: payload.nonce } })
  if (!record) return null
  if (
    record.hospitalId !== input.hospitalId ||
    record.userId !== input.userId ||
    record.skill !== payload.intent ||
    record.status !== 'PENDING'
  ) {
    return null
  }

  const claimed = await prisma.aISkillExecution.updateMany({
    where: {
      id: payload.nonce,
      hospitalId: input.hospitalId,
      userId: input.userId,
      status: 'PENDING',
    },
    data: { status: 'RUNNING' },
  })
  if (!claimed || claimed.count !== 1) return null

  return payload
}

export async function finishPendingApproval(input: {
  nonce: string
  result: unknown
  duration: number
  success: boolean
  error?: string
}): Promise<void> {
  try {
    await prisma.aISkillExecution.update({
      where: { id: input.nonce },
      data: {
        output: input.result as any,
        status: input.success ? 'COMPLETED' : 'FAILED',
        duration: input.duration,
        error: input.success ? null : (input.error ?? 'Execution failed'),
      },
    })
  } catch (err) {
    logger.error({ err }, 'Failed to finalize AI approval execution')
  }
}
