// Automated Communication Triggers Service
// Handles automatic sending of appointment reminders, birthday wishes, payment reminders, etc.

import prisma from '@/lib/prisma'
import { smsService } from './sms.service'
import { emailService } from './email.service'
import { templateService } from './template.service'
import { addDays, startOfDay, endOfDay, format, subDays } from 'date-fns'
import { logger } from '@/lib/logger'
import { runWithSystemContext } from '@/lib/audit-context'

class CommunicationTriggersService {
  // Send appointment reminders (24 hours before)
  async sendAppointmentReminders24Hours() {
    const tomorrow = addDays(new Date(), 1)
    const tomorrowStart = startOfDay(tomorrow)
    const tomorrowEnd = endOfDay(tomorrow)

    const hospitals = await prisma.hospital.findMany({ select: { id: true } })

    for (const hospital of hospitals) {
      await runWithSystemContext(
        { reason: 'communication-trigger', hospitalId: hospital.id },
        async () => {
          // Get this clinic's appointments scheduled for tomorrow.
          const appointments = await prisma.appointment.findMany({
            where: {
              hospitalId: hospital.id,
              scheduledDate: {
                gte: tomorrowStart,
                lte: tomorrowEnd,
              },
              status: {
                in: ['SCHEDULED', 'CONFIRMED'],
              },
            },
            include: {
              patient: true,
              doctor: {
                include: {
                  user: true,
                },
              },
            },
          })

          logger.info(`Found ${appointments.length} appointments for tomorrow`)

          for (const appointment of appointments) {
            try {
              // Check if patient has communication preferences
              const preferences = await prisma.patientCommunicationPreference.findUnique({
                where: { hospitalId: appointment.hospitalId, patientId: appointment.patientId },
              })

              if (preferences && !preferences.appointmentReminders) {
                logger.info(`Patient ${appointment.patientId} has disabled appointment reminders`)
                continue
              }

              // Get clinic info for variables
              const clinicInfo = await prisma.hospital.findUnique({
                where: { id: appointment.hospitalId },
                select: { name: true, phone: true },
              })

              const variables = {
                patientName: `${appointment.patient.firstName} ${appointment.patient.lastName}`,
                firstName: appointment.patient.firstName,
                appointmentDate: format(appointment.scheduledDate, 'dd-MMM-yyyy'),
                appointmentTime: appointment.scheduledTime,
                appointmentNo: appointment.appointmentNo,
                doctorName: `Dr. ${appointment.doctor.firstName} ${appointment.doctor.lastName}`,
                chairNumber: appointment.chairNumber?.toString() || 'TBA',
                clinicName: clinicInfo?.name || 'Your Dental Clinic',
                clinicPhone: clinicInfo?.phone || '',
              }

              // Send SMS if enabled
              if (preferences?.smsEnabled !== false && appointment.patient.phone) {
                const smsTemplate = await templateService.getDefaultTemplate(
                  appointment.hospitalId,
                  'APPOINTMENT',
                  'SMS'
                )

                if (smsTemplate) {
                  const message = templateService.replaceVariables(smsTemplate.content, variables)

                  await smsService.sendSMS({
                    hospitalId: appointment.hospitalId,
                    phone: appointment.patient.phone,
                    message,
                    patientId: appointment.patientId,
                    templateId: smsTemplate.id,
                  })

                  logger.info(
                    `SMS reminder sent to ${appointment.patient.phone} for appointment ${appointment.appointmentNo}`
                  )
                }
              }

              // Send Email if enabled
              if (preferences?.emailEnabled !== false && appointment.patient.email) {
                const emailTemplate = await templateService.getDefaultTemplate(
                  appointment.hospitalId,
                  'APPOINTMENT',
                  'EMAIL'
                )

                if (emailTemplate) {
                  const body = await emailService.generateEmailHTML(
                    appointment.hospitalId,
                    templateService.replaceVariables(emailTemplate.content, variables)
                  )

                  await emailService.sendEmail({
                    hospitalId: appointment.hospitalId,
                    to: appointment.patient.email,
                    subject: templateService.replaceVariables(
                      emailTemplate.subject || 'Appointment Reminder',
                      variables
                    ),
                    body,
                    patientId: appointment.patientId,
                    templateId: emailTemplate.id,
                  })

                  logger.info(
                    `Email reminder sent to ${appointment.patient.email} for appointment ${appointment.appointmentNo}`
                  )
                }
              }

              // Update appointment reminder record
              await prisma.appointmentReminder.create({
                data: {
                  hospitalId: appointment.hospitalId,
                  appointmentId: appointment.id,
                  reminderType: 'SMS',
                  scheduledFor: new Date(),
                  sentAt: new Date(),
                  status: 'SENT',
                },
              })
            } catch (error) {
              logger.error(
                { err: error },
                `Error sending reminder for appointment ${appointment.appointmentNo}:`
              )
            }
          }
        }
      )
    }
  }

  // Send birthday wishes
  async sendBirthdayWishes() {
    const today = new Date()
    const todayMonth = today.getMonth() + 1
    const todayDate = today.getDate()

    const hospitals = await prisma.hospital.findMany({ select: { id: true } })

    for (const hospital of hospitals) {
      await runWithSystemContext(
        { reason: 'communication-trigger', hospitalId: hospital.id },
        async () => {
          // Get this clinic's patients with birthday today
          const patients = await prisma.patient.findMany({
            where: {
              hospitalId: hospital.id,
              isActive: true,
              dateOfBirth: {
                not: null,
              },
            },
          })

          const birthdayPatients = patients.filter((patient) => {
            if (!patient.dateOfBirth) return false
            const dob = new Date(patient.dateOfBirth)
            return dob.getMonth() + 1 === todayMonth && dob.getDate() === todayDate
          })

          logger.info(`Found ${birthdayPatients.length} patients with birthday today`)

          for (const patient of birthdayPatients) {
            try {
              const preferences = await prisma.patientCommunicationPreference.findUnique({
                where: { hospitalId: patient.hospitalId, patientId: patient.id },
              })

              if (preferences && !preferences.birthdayWishes) {
                continue
              }

              const clinicInfo = await prisma.hospital.findUnique({
                where: { id: patient.hospitalId },
                select: { name: true, phone: true },
              })

              const variables = {
                patientName: `${patient.firstName} ${patient.lastName}`,
                firstName: patient.firstName,
                clinicName: clinicInfo?.name || 'Your Dental Clinic',
              }

              // Send SMS
              if (preferences?.smsEnabled !== false && patient.phone) {
                const smsTemplate = await templateService.getDefaultTemplate(
                  patient.hospitalId,
                  'BIRTHDAY',
                  'SMS'
                )

                if (smsTemplate) {
                  const message = templateService.replaceVariables(smsTemplate.content, variables)

                  await smsService.sendSMS({
                    hospitalId: patient.hospitalId,
                    phone: patient.phone,
                    message,
                    patientId: patient.id,
                    templateId: smsTemplate.id,
                  })
                }
              }
            } catch (error) {
              logger.error({ err: error }, `Error sending birthday wish to patient ${patient.id}:`)
            }
          }
        }
      )
    }
  }

  // Send payment reminders for overdue invoices
  async sendPaymentReminders() {
    const today = new Date()
    const hospitals = await prisma.hospital.findMany({ select: { id: true } })

    for (const hospital of hospitals) {
      await runWithSystemContext(
        { reason: 'communication-trigger', hospitalId: hospital.id },
        async () => {
          // Get this clinic's invoices that are overdue or due soon
          const overdueInvoices = await prisma.invoice.findMany({
            where: {
              hospitalId: hospital.id,
              status: {
                in: ['PENDING', 'PARTIALLY_PAID', 'OVERDUE'],
              },
              balanceAmount: {
                gt: 0,
              },
              dueDate: {
                lte: today,
              },
            },
            include: {
              patient: true,
            },
          })

          logger.info(`Found ${overdueInvoices.length} overdue invoices`)

          for (const invoice of overdueInvoices) {
            try {
              const preferences = await prisma.patientCommunicationPreference.findUnique({
                where: { hospitalId: invoice.hospitalId, patientId: invoice.patientId },
              })

              if (preferences && !preferences.paymentReminders) {
                continue
              }

              const clinicInfo = await prisma.hospital.findUnique({
                where: { id: invoice.hospitalId },
                select: { name: true, phone: true },
              })

              const variables = {
                patientName: `${invoice.patient.firstName} ${invoice.patient.lastName}`,
                firstName: invoice.patient.firstName,
                invoiceNo: invoice.invoiceNo,
                invoiceAmount: `₹${invoice.totalAmount.toFixed(2)}`,
                balanceAmount: `₹${invoice.balanceAmount.toFixed(2)}`,
                dueDate: invoice.dueDate ? format(invoice.dueDate, 'dd-MMM-yyyy') : 'ASAP',
                clinicName: clinicInfo?.name || 'Your Dental Clinic',
                clinicPhone: clinicInfo?.phone || '',
              }

              // Send SMS
              if (preferences?.smsEnabled !== false && invoice.patient.phone) {
                const smsTemplate = await templateService.getDefaultTemplate(
                  invoice.hospitalId,
                  'PAYMENT',
                  'SMS'
                )

                if (smsTemplate) {
                  const message = templateService.replaceVariables(smsTemplate.content, variables)

                  await smsService.sendSMS({
                    hospitalId: invoice.hospitalId,
                    phone: invoice.patient.phone,
                    message,
                    patientId: invoice.patientId,
                    templateId: smsTemplate.id,
                  })
                }
              }
            } catch (error) {
              logger.error(
                { err: error },
                `Error sending payment reminder for invoice ${invoice.invoiceNo}:`
              )
            }
          }
        }
      )
    }
  }

  // Send lab work ready notifications
  async sendLabWorkReadyNotifications() {
    const hospitals = await prisma.hospital.findMany({ select: { id: true } })

    for (const hospital of hospitals) {
      await runWithSystemContext(
        { reason: 'communication-trigger', hospitalId: hospital.id },
        async () => {
          const labOrders = await prisma.labOrder.findMany({
            where: {
              hospitalId: hospital.id,
              status: 'READY',
              deliveredDate: null, // Not yet delivered to patient
            },
            include: {
              patient: true,
            },
          })

          logger.info(`Found ${labOrders.length} ready lab orders`)

          for (const order of labOrders) {
            try {
              const clinicInfo = await prisma.hospital.findUnique({
                where: { id: order.hospitalId },
                select: { name: true, phone: true },
              })

              const variables = {
                patientName: `${order.patient.firstName} ${order.patient.lastName}`,
                firstName: order.patient.firstName,
                labOrderNo: order.orderNumber,
                labWorkType: order.workType,
                clinicName: clinicInfo?.name || 'Your Dental Clinic',
                clinicPhone: clinicInfo?.phone || '',
              }

              // Send SMS
              if (order.patient.phone) {
                const smsTemplate = await templateService.getDefaultTemplate(
                  order.hospitalId,
                  'LAB_WORK',
                  'SMS'
                )

                if (smsTemplate) {
                  const message = templateService.replaceVariables(smsTemplate.content, variables)

                  await smsService.sendSMS({
                    hospitalId: order.hospitalId,
                    phone: order.patient.phone,
                    message,
                    patientId: order.patientId,
                    templateId: smsTemplate.id,
                  })
                }
              }

              // Update status to prevent duplicate notifications
              await prisma.labOrder.update({
                where: { id: order.id },
                data: {
                  notes:
                    (order.notes || '') +
                    '\nReady notification sent on ' +
                    format(new Date(), 'dd-MMM-yyyy HH:mm'),
                },
              })
            } catch (error) {
              logger.error(
                { err: error },
                `Error sending lab work notification for order ${order.orderNumber}:`
              )
            }
          }
        }
      )
    }
  }

  // Send Google Review request SMS after appointment completion
  // Only sends to patients who rated satisfaction >= 4/5 ("review gating")
  async sendReviewRequests() {
    // Check if review automation is enabled for each hospital
    const hospitals = await prisma.hospital.findMany({
      select: { id: true },
    })

    for (const hospital of hospitals) {
      try {
        await runWithSystemContext(
          { reason: 'communication-trigger', hospitalId: hospital.id },
          async () => {
            // Check if Google Review automation is enabled
            const reviewSettings = await prisma.setting.findMany({
              where: {
                hospitalId: hospital.id,
                key: {
                  in: ['google_review_url', 'auto_review_requests', 'review_request_delay_hours'],
                },
              },
            })

            const settingsMap: Record<string, string> = {}
            for (const s of reviewSettings) settingsMap[s.key] = s.value

            const reviewUrl = settingsMap['google_review_url']
            const autoEnabled = settingsMap['auto_review_requests'] === 'true'
            const delayHours = parseInt(settingsMap['review_request_delay_hours'] || '2', 10)

            if (!reviewUrl || !autoEnabled) return

            // Find appointments completed recently (within the delay window)
            const windowStart = new Date(Date.now() - (delayHours + 1) * 3600000)
            const windowEnd = new Date(Date.now() - delayHours * 3600000)

            const completedAppointments = await prisma.appointment.findMany({
              where: {
                hospitalId: hospital.id,
                status: 'COMPLETED',
                updatedAt: { gte: windowStart, lte: windowEnd },
              },
              include: {
                patient: true,
              },
            })

            for (const appt of completedAppointments) {
              try {
                // Review gating: check if patient has a recent positive survey response (rating >= 4)
                const recentPositiveResponse = await prisma.surveyResponse.findFirst({
                  where: {
                    hospitalId: hospital.id,
                    patientId: appt.patientId,
                    rating: { gte: 4 },
                    createdAt: { gte: subDays(new Date(), 30) },
                  },
                })

                // Only send review request if patient gave positive feedback
                if (!recentPositiveResponse) continue

                // Check preferences
                const preferences = await prisma.patientCommunicationPreference.findUnique({
                  where: { hospitalId: appt.hospitalId, patientId: appt.patientId },
                })
                if (preferences && !preferences.promotionalMessages) continue

                // Check if we already sent a review request recently (avoid duplicates)
                const recentReviewSms = await prisma.sMSLog.findFirst({
                  where: {
                    hospitalId: hospital.id,
                    patientId: appt.patientId,
                    message: { contains: 'review' },
                    createdAt: { gte: subDays(new Date(), 30) },
                  },
                })
                if (recentReviewSms) continue

                const clinicInfo = await prisma.hospital.findUnique({
                  where: { id: hospital.id },
                  select: { name: true, phone: true },
                })
                const clinicName = clinicInfo?.name || 'Our Dental Clinic'

                if (appt.patient.phone) {
                  const message = `Hi ${appt.patient.firstName}, thank you for visiting ${clinicName}! We'd love to hear about your experience. Please leave us a review: ${reviewUrl}`

                  await smsService.sendSMS({
                    hospitalId: hospital.id,
                    phone: appt.patient.phone,
                    message,
                    patientId: appt.patientId,
                  })

                  logger.info(`Review request sent to ${appt.patient.phone}`)
                }
              } catch (err) {
                logger.error({ err }, `Error sending review request for appointment ${appt.id}:`)
              }
            }
          }
        )
      } catch (err) {
        logger.error({ err }, `Error processing review requests for hospital ${hospital.id}:`)
      }
    }
  }

  // Main cron job runner - should be called periodically (e.g., every hour)
  async runAllTriggers() {
    logger.info('Starting communication triggers...')

    try {
      await this.sendAppointmentReminders24Hours()
      await this.sendBirthdayWishes()
      await this.sendPaymentReminders()
      await this.sendLabWorkReadyNotifications()
      await this.sendReviewRequests()

      logger.info('Communication triggers completed successfully')
    } catch (error) {
      logger.error({ err: error }, 'Error running communication triggers:')
    }
  }
}

export const communicationTriggersService = new CommunicationTriggersService()
