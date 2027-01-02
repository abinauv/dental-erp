/**
 * Who may run which chat and command-bar action.
 *
 * The executors in ./command-executors write to the database directly, so the
 * role checks in the app's own API routes and pages never applied to them: any
 * signed-in staff member could have the chat record a payment or list the
 * staff. Each action is limited to the roles that can do the same thing in the
 * app, which takes both of its rules into account: the API route's own check,
 * and who can open the screen (proxy.ts, config/nav.ts).
 */

const EVERYONE = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'ACCOUNTANT', 'LAB_TECH'] as const
const CLINICAL = ['ADMIN', 'DOCTOR'] as const // /treatments, /prescriptions, /medications
const BILLING = ['ADMIN', 'ACCOUNTANT', 'RECEPTIONIST'] as const // /billing
const REPORTS = ['ADMIN', 'ACCOUNTANT', 'DOCTOR'] as const // /reports
const LAB = ['ADMIN', 'DOCTOR', 'LAB_TECH'] as const // /lab
const ADMIN = ['ADMIN'] as const // /inventory, /staff

export const INTENT_ROLES: Readonly<Record<string, readonly string[]>> = {
  create_patient: EVERYONE,
  update_patient: EVERYONE,
  search_patients: EVERYONE,
  check_patient: EVERYONE,

  book_appointment: EVERYONE,
  cancel_appointment: EVERYONE,
  reschedule_appointment: EVERYONE,
  complete_appointment: EVERYONE,
  show_appointments: EVERYONE,

  create_treatment: CLINICAL,
  complete_treatment: CLINICAL,
  show_treatments: CLINICAL,

  create_invoice: BILLING,
  generate_invoice: BILLING,
  record_payment: BILLING,
  show_invoices: BILLING,
  check_overdue: BILLING,
  show_revenue: REPORTS,

  check_stock: ADMIN,
  low_stock: ADMIN,
  add_inventory_item: ADMIN,
  update_stock: ADMIN,

  create_lab_order: LAB,
  update_lab_order: LAB,
  show_lab_orders: LAB,

  create_prescription: CLINICAL,
  show_prescriptions: CLINICAL,
  add_medication: CLINICAL,
  search_medications: CLINICAL,

  show_staff: ADMIN,

  // For everyone, as the dashboard is: money only for the roles that see it there.
  daily_summary: EVERYONE,
}

/** Whether `role` may run `intent`. An action that isn't listed is refused. */
export function mayRunIntent(intent: string, role: string): boolean {
  return Object.hasOwn(INTENT_ROLES, intent) && INTENT_ROLES[intent].includes(role)
}
