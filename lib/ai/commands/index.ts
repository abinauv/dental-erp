/**
 * The AI command layer.
 *
 * Every intent the assistant can act on lives in the domain module it belongs
 * to (./patients, ./appointments, ...). This file is the one place that maps an
 * intent name to its handler.
 *
 * It replaces a 1,433-line module that held all 31 commands plus a 35-branch
 * `switch` that dispatched them. Adding a command used to mean editing that
 * switch; now it means adding a handler and one line to the table below, and
 * the table is the only list of what the assistant can do, so it can be read,
 * tested and diffed on its own.
 */

import {
  execCheckPatient,
  execCreatePatient,
  execSearchPatients,
  execUpdatePatient,
} from './patients'
import {
  execBookAppointment,
  execCancelAppointment,
  execCompleteAppointment,
  execRescheduleAppointment,
  execShowAppointments,
} from './appointments'
import { execCompleteTreatment, execCreateTreatment, execShowTreatments } from './treatments'
import {
  execCheckOverdue,
  execCreateInvoice,
  execRecordPayment,
  execShowInvoices,
  execShowRevenue,
} from './billing'
import { execAddInventoryItem, execCheckStock, execLowStock, execUpdateStock } from './inventory'
import { execCreateLabOrder, execShowLabOrders, execUpdateLabOrder } from './lab'
import {
  execAddMedication,
  execCreatePrescription,
  execSearchMedications,
  execShowPrescriptions,
} from './prescriptions'
import { execShowStaff } from './staff'
import { execDailySummary } from './analytics'

export * from './shared'
export * from './patients'
export * from './appointments'
export * from './treatments'
export * from './billing'
export * from './inventory'
export * from './lab'
export * from './prescriptions'
export * from './staff'
export * from './analytics'

/**
 * What every command handler looks like. Handlers that need only the clinic
 * (a listing, a summary) are wrapped below so the table stays uniform.
 */
export type CommandHandler = (params: Record<string, string>, hospitalId: string) => Promise<any>

/**
 * Intent name to handler. Adding an intent is one entry here plus the handler.
 *
 * Aliases are spelled out rather than hidden in the switch: `generate_invoice`
 * is the name the model used to emit, `create_invoice` is the current one, and
 * both resolve to the same handler.
 */
export const INTENT_HANDLERS: Readonly<Record<string, CommandHandler>> = {
  // Patient
  create_patient: execCreatePatient,
  update_patient: execUpdatePatient,
  search_patients: execSearchPatients,
  check_patient: execCheckPatient,

  // Appointments
  book_appointment: execBookAppointment,
  cancel_appointment: execCancelAppointment,
  reschedule_appointment: execRescheduleAppointment,
  complete_appointment: execCompleteAppointment,
  show_appointments: execShowAppointments,

  // Treatments
  create_treatment: execCreateTreatment,
  complete_treatment: execCompleteTreatment,
  show_treatments: execShowTreatments,

  // Billing
  create_invoice: execCreateInvoice,
  generate_invoice: execCreateInvoice, // alias kept for older prompts
  record_payment: execRecordPayment,
  show_invoices: execShowInvoices,
  check_overdue: (_params, hospitalId) => execCheckOverdue(hospitalId),
  show_revenue: execShowRevenue,

  // Inventory
  check_stock: execCheckStock,
  low_stock: (_params, hospitalId) => execLowStock(hospitalId),
  add_inventory_item: execAddInventoryItem,
  update_stock: execUpdateStock,

  // Lab
  create_lab_order: execCreateLabOrder,
  update_lab_order: execUpdateLabOrder,
  show_lab_orders: execShowLabOrders,

  // Prescriptions
  create_prescription: execCreatePrescription,
  show_prescriptions: execShowPrescriptions,

  // Medications (drug catalogue)
  add_medication: execAddMedication,
  search_medications: execSearchMedications,

  // Staff
  show_staff: (_params, hospitalId) => execShowStaff(hospitalId),

  // Analytics
  daily_summary: (_params, hospitalId) => execDailySummary(hospitalId),
}

/** Whether an intent name has a handler. */
export function hasIntent(intent: string): boolean {
  return Object.prototype.hasOwnProperty.call(INTENT_HANDLERS, intent)
}

/**
 * Run an intent.
 *
 * Returns `null` when the intent has no handler. That is deliberate and is what
 * both callers already relied on: `/api/ai/command` treats a null result as
 * "this was not a command" and falls back to a normal chat answer. Callers that
 * need to distinguish the two cases should ask {@link hasIntent} first.
 */
export async function executeIntent(
  intent: string,
  params: Record<string, string>,
  hospitalId: string
): Promise<any> {
  const handler = INTENT_HANDLERS[intent]
  if (!handler) return null
  return handler(params, hospitalId)
}
