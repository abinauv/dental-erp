import { NextIntlClientProvider } from 'next-intl'
import { prisma } from '@/lib/prisma'
import { notFound } from 'next/navigation'
import { resolvePublicLocale } from '@/lib/i18n/config'
import enIN from '@/messages/en-IN.json'
import enUS from '@/messages/en-US.json'
import deDE from '@/messages/de-DE.json'
import { PayPage } from './pay-page'
import { runWithCapabilityContext, runWithSystemContext } from '@/lib/audit-context'

// Static catalogues for the public pay page. It resolves its own locale from
// the clinic + `?lang=` (anonymous visitor, no account to store a preference
// on), so it carries its own NextIntlClientProvider rather than inheriting the
// request locale. Add new locales here as their catalogues land.
const CATALOGUES: Record<string, Record<string, unknown>> = {
  'en-IN': enIN as Record<string, unknown>,
  'en-US': enUS as Record<string, unknown>,
  'de-DE': deDE as Record<string, unknown>,
}

export default async function PublicPayPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ lang?: string | string[] }>
}) {
  const { token } = await params
  const { lang } = await searchParams

  // Resolve the clinic for the secret token, then load the link pinned to it.
  const linkRef = await runWithSystemContext({ reason: 'capability-lookup' }, () =>
    prisma.paymentLink.findUnique({
      where: { token },
      select: { id: true, hospitalId: true },
    })
  )
  if (!linkRef) {
    notFound()
  }

  const link = await runWithCapabilityContext(
    { capability: 'payment-link', hospitalId: linkRef.hospitalId },
    () =>
      prisma.paymentLink.findUnique({
        where: { token },
        include: {
          invoice: {
            select: {
              id: true,
              invoiceNo: true,
              totalAmount: true,
              paidAmount: true,
              balanceAmount: true,
              status: true,
              patient: {
                select: {
                  firstName: true,
                  lastName: true,
                  phone: true,
                  email: true,
                },
              },
            },
          },
          hospital: {
            select: {
              name: true,
              logo: true,
              phone: true,
              email: true,
              address: true,
              city: true,
              state: true,
              locale: true,
              currency: true,
            },
          },
        },
      })
  )

  if (!link) {
    notFound()
  }

  // Check if expired
  const isExpired = new Date() > new Date(link.expiresAt)
  // Check if already used
  const isUsed = !!link.usedAt
  // Check if invoice is already paid
  const isPaid = Number(link.invoice.balanceAmount) <= 0

  const amount = Number(link.amount)
  const currentBalance = Number(link.invoice.balanceAmount)
  // Use the lesser of link amount and current balance (in case partial payments were made)
  const payableAmount = Math.min(amount, currentBalance)

  // Anonymous visitor: there is no account to hang a preference on, so the
  // clinic's locale is the baseline and `?lang=` applies to this render only.
  // It is never written anywhere — see resolvePublicLocale.
  const locale = resolvePublicLocale(link.hospital.locale, lang)
  const messages = CATALOGUES[locale] ?? enIN

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <PayPage
        token={token}
        locale={locale}
        currency={link.hospital.currency}
        hospital={{
          name: link.hospital.name,
          logo: link.hospital.logo,
          phone: link.hospital.phone,
          email: link.hospital.email,
          address: link.hospital.address,
          city: link.hospital.city,
          state: link.hospital.state,
        }}
        invoice={{
          id: link.invoice.id,
          invoiceNo: link.invoice.invoiceNo,
          totalAmount: Number(link.invoice.totalAmount),
          paidAmount: Number(link.invoice.paidAmount),
          balanceAmount: currentBalance,
        }}
        patient={{
          name: `${link.invoice.patient.firstName} ${link.invoice.patient.lastName}`,
          phone: link.invoice.patient.phone,
        }}
        amount={payableAmount}
        isExpired={isExpired}
        isUsed={isUsed}
        isPaid={isPaid}
      />
    </NextIntlClientProvider>
  )
}
