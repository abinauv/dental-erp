// Generated from prisma/schema.prisma (keep in sync when adding models/relations).
// Relation metadata lets the tenant-scope extension inject hospitalId into nested
// creates and verify that connected/scalar parent IDs belong to the actor's clinic.

export interface RelationMeta {
  model: string
  /** Scalar foreign-key fields on this model for this relation, when present. */
  fields?: readonly string[]
}

export const PLATFORM_GLOBAL_MODELS: ReadonlySet<string> = new Set([
  'Hospital',
  'SubscriptionPayment',
  'Account',
  'Session',
  'VerificationToken',
  'BaSession',
  'BaAccount',
  'BaVerification',
])

export const TENANT_MODEL_RELATIONS: Readonly<
  Record<string, Readonly<Record<string, RelationMeta>>>
> = {
  Hospital: {
    users: { model: 'User' },
    staff: { model: 'Staff' },
    patients: { model: 'Patient' },
    appointments: { model: 'Appointment' },
    treatments: { model: 'Treatment' },
    treatmentPlans: { model: 'TreatmentPlan' },
    dentalChartEntries: { model: 'DentalChartEntry' },
    prescriptions: { model: 'Prescription' },
    procedures: { model: 'Procedure' },
    medications: { model: 'Medication' },
    invoices: { model: 'Invoice' },
    payments: { model: 'Payment' },
    insuranceClaims: { model: 'InsuranceClaim' },
    inventoryCategories: { model: 'InventoryCategory' },
    inventoryItems: { model: 'InventoryItem' },
    inventoryBatches: { model: 'InventoryBatch' },
    stockTransactions: { model: 'StockTransaction' },
    stockAlerts: { model: 'StockAlert' },
    suppliers: { model: 'Supplier' },
    purchaseOrders: { model: 'PurchaseOrder' },
    labVendors: { model: 'LabVendor' },
    labOrders: { model: 'LabOrder' },
    staffDocuments: { model: 'StaffDocument' },
    notifications: { model: 'Notification' },
    auditLogs: { model: 'AuditLog' },
    settings: { model: 'Setting' },
    holidays: { model: 'Holiday' },
    communicationTemplates: { model: 'CommunicationTemplate' },
    smsLogs: { model: 'SMSLog' },
    emailLogs: { model: 'EmailLog' },
    surveys: { model: 'Survey' },
    bulkCommunications: { model: 'BulkCommunication' },
    staffInvites: { model: 'StaffInvite' },
    subscription: { model: 'Subscription' },
    attendance: { model: 'Attendance' },
    staffShifts: { model: 'StaffShift' },
    leaves: { model: 'Leave' },
    aiConversations: { model: 'AIConversation' },
    aiSkillExecutions: { model: 'AISkillExecution' },
    aiInsights: { model: 'AIInsight' },
    patientRiskScores: { model: 'PatientRiskScore' },
    paymentGatewayConfig: { model: 'PaymentGatewayConfig' },
    paymentLinks: { model: 'PaymentLink' },
    patientOTPs: { model: 'PatientOTP' },
    formTemplates: { model: 'FormTemplate' },
    formSubmissions: { model: 'FormSubmission' },
    insuranceProviders: { model: 'InsuranceProviderMaster' },
    patientInsurances: { model: 'PatientInsurance' },
    preAuthorizations: { model: 'PreAuthorization' },
    patientMemberships: { model: 'PatientMembership' },
    referrals: { model: 'Referral' },
    loyaltyTransactions: { model: 'LoyaltyTransaction' },
    calendarIntegrations: { model: 'CalendarIntegration' },
    waitlistEntries: { model: 'Waitlist' },
    paymentPlans: { model: 'PaymentPlan' },
    videoConsultations: { model: 'VideoConsultation' },
    instruments: { model: 'Instrument' },
    sterilizationLogs: { model: 'SterilizationLog' },
    devices: { model: 'Device' },
    pushDevices: { model: 'PushDevice' },
    medicalHistories: { model: 'MedicalHistory' },
    appointmentReminders: { model: 'AppointmentReminder' },
    treatmentPlanItems: { model: 'TreatmentPlanItem' },
    prescriptionMedications: { model: 'PrescriptionMedication' },
    invoiceItems: { model: 'InvoiceItem' },
    supplierItems: { model: 'SupplierItem' },
    purchaseOrderItems: { model: 'PurchaseOrderItem' },
    labOrderHistories: { model: 'LabOrderHistory' },
    labOrderDocuments: { model: 'LabOrderDocument' },
    paymentPlanSchedules: { model: 'PaymentPlanSchedule' },
    surveyResponses: { model: 'SurveyResponse' },
    patientCommunicationPreferences: { model: 'PatientCommunicationPreference' },
    documents: { model: 'Document' },
    marketingAutomations: { model: 'MarketingAutomation' },
    membershipPlans: { model: 'MembershipPlan' },
    dataImportJobs: { model: 'DataImportJob' },
    deviceDataLogs: { model: 'DeviceDataLog' },
  },
  Subscription: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    payments: { model: 'SubscriptionPayment' },
  },
  SubscriptionPayment: {
    subscription: { model: 'Subscription', fields: ['subscriptionId'] },
  },
  User: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    staff: { model: 'Staff' },
    auditLogs: { model: 'AuditLog' },
    notifications: { model: 'Notification' },
    sessions: { model: 'Session' },
    accounts: { model: 'Account' },
    baSessions: { model: 'BaSession' },
    baAccounts: { model: 'BaAccount' },
    aiConversations: { model: 'AIConversation' },
    calendarIntegrations: { model: 'CalendarIntegration' },
    pushDevices: { model: 'PushDevice' },
    acknowledgedStockAlerts: { model: 'StockAlert' },
    labOrderStatusChanges: { model: 'LabOrderHistory' },
    uploadedLabOrderDocuments: { model: 'LabOrderDocument' },
    dataImportJobs: { model: 'DataImportJob' },
  },
  Account: {
    user: { model: 'User', fields: ['userId'] },
  },
  Session: {
    user: { model: 'User', fields: ['userId'] },
  },
  VerificationToken: {},
  BaSession: {
    user: { model: 'User', fields: ['userId'] },
  },
  BaAccount: {
    user: { model: 'User', fields: ['userId'] },
  },
  BaVerification: {},
  StaffInvite: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  Staff: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    user: { model: 'User', fields: ['userId'] },
    appointments: { model: 'Appointment' },
    treatments: { model: 'Treatment' },
    prescriptions: { model: 'Prescription' },
    attendance: { model: 'Attendance' },
    shifts: { model: 'StaffShift' },
    leaves: { model: 'Leave' },
    videoConsultations: { model: 'VideoConsultation' },
    documents: { model: 'StaffDocument' },
  },
  Attendance: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    staff: { model: 'Staff', fields: ['staffId'] },
  },
  StaffShift: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    staff: { model: 'Staff', fields: ['staffId'] },
  },
  Leave: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    staff: { model: 'Staff', fields: ['staffId'] },
  },
  Patient: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    medicalHistory: { model: 'MedicalHistory' },
    appointments: { model: 'Appointment' },
    treatments: { model: 'Treatment' },
    treatmentPlans: { model: 'TreatmentPlan' },
    dentalChart: { model: 'DentalChartEntry' },
    prescriptions: { model: 'Prescription' },
    invoices: { model: 'Invoice' },
    labOrders: { model: 'LabOrder' },
    riskScores: { model: 'PatientRiskScore' },
    insurancePolicies: { model: 'PatientInsurance' },
    insuranceClaims: { model: 'InsuranceClaim' },
    preAuthorizations: { model: 'PreAuthorization' },
    memberships: { model: 'PatientMembership' },
    paymentPlans: { model: 'PaymentPlan' },
    videoConsultations: { model: 'VideoConsultation' },
    documents: { model: 'Document' },
  },
  MedicalHistory: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
  },
  Appointment: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    doctor: { model: 'Staff', fields: ['doctorId'] },
    treatments: { model: 'Treatment' },
    reminders: { model: 'AppointmentReminder' },
    videoConsultation: { model: 'VideoConsultation' },
  },
  AppointmentReminder: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    appointment: { model: 'Appointment', fields: ['appointmentId'] },
  },
  DentalChartEntry: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
  },
  Procedure: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    treatments: { model: 'Treatment' },
    treatmentPlanItems: { model: 'TreatmentPlanItem' },
  },
  TreatmentPlan: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    items: { model: 'TreatmentPlanItem' },
  },
  TreatmentPlanItem: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    treatmentPlan: { model: 'TreatmentPlan', fields: ['treatmentPlanId'] },
    procedure: { model: 'Procedure', fields: ['procedureId'] },
  },
  Treatment: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    appointment: { model: 'Appointment', fields: ['appointmentId'] },
    procedure: { model: 'Procedure', fields: ['procedureId'] },
    doctor: { model: 'Staff', fields: ['doctorId'] },
    invoiceItems: { model: 'InvoiceItem' },
    documents: { model: 'Document' },
  },
  Prescription: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    doctor: { model: 'Staff', fields: ['doctorId'] },
    medications: { model: 'PrescriptionMedication' },
  },
  PrescriptionMedication: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    prescription: { model: 'Prescription', fields: ['prescriptionId'] },
    medication: { model: 'Medication', fields: ['medicationId'] },
  },
  Medication: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    prescriptionMedications: { model: 'PrescriptionMedication' },
  },
  Invoice: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    items: { model: 'InvoiceItem' },
    payments: { model: 'Payment' },
    paymentLinks: { model: 'PaymentLink' },
    paymentPlans: { model: 'PaymentPlan' },
    insuranceClaim: { model: 'InsuranceClaim', fields: ['insuranceClaimId'] },
  },
  InvoiceItem: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    invoice: { model: 'Invoice', fields: ['invoiceId'] },
    treatment: { model: 'Treatment', fields: ['treatmentId'] },
  },
  Payment: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    invoice: { model: 'Invoice', fields: ['invoiceId'] },
  },
  InsuranceClaim: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    invoices: { model: 'Invoice' },
  },
  InsuranceProviderMaster: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    policies: { model: 'PatientInsurance' },
  },
  PatientInsurance: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    provider: { model: 'InsuranceProviderMaster', fields: ['providerId'] },
    preAuthorizations: { model: 'PreAuthorization' },
  },
  PreAuthorization: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    policy: { model: 'PatientInsurance', fields: ['insurancePolicyId'] },
  },
  PaymentGatewayConfig: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  PaymentLink: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    invoice: { model: 'Invoice', fields: ['invoiceId'] },
  },
  InventoryCategory: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    parent: { model: 'InventoryCategory', fields: ['parentId'] },
    children: { model: 'InventoryCategory' },
    items: { model: 'InventoryItem' },
  },
  InventoryItem: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    category: { model: 'InventoryCategory', fields: ['categoryId'] },
    preferredSupplier: { model: 'Supplier', fields: ['preferredSupplierId'] },
    stockTransactions: { model: 'StockTransaction' },
    batches: { model: 'InventoryBatch' },
    supplierItems: { model: 'SupplierItem' },
    alerts: { model: 'StockAlert' },
  },
  InventoryBatch: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    item: { model: 'InventoryItem', fields: ['itemId'] },
    supplier: { model: 'Supplier', fields: ['supplierId'] },
    stockTransactions: { model: 'StockTransaction' },
  },
  StockTransaction: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    item: { model: 'InventoryItem', fields: ['itemId'] },
    batch: { model: 'InventoryBatch', fields: ['batchId'] },
    supplier: { model: 'Supplier', fields: ['supplierId'] },
  },
  Supplier: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    purchaseOrders: { model: 'PurchaseOrder' },
    batches: { model: 'InventoryBatch' },
    supplierItems: { model: 'SupplierItem' },
    preferredForItems: { model: 'InventoryItem' },
    stockTransactions: { model: 'StockTransaction' },
  },
  SupplierItem: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    supplier: { model: 'Supplier', fields: ['supplierId'] },
    item: { model: 'InventoryItem', fields: ['itemId'] },
  },
  PurchaseOrder: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    supplier: { model: 'Supplier', fields: ['supplierId'] },
    items: { model: 'PurchaseOrderItem' },
  },
  PurchaseOrderItem: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    purchaseOrder: { model: 'PurchaseOrder', fields: ['purchaseOrderId'] },
  },
  StockAlert: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    item: { model: 'InventoryItem', fields: ['itemId'] },
    acknowledgedByUser: { model: 'User', fields: ['acknowledgedBy'] },
  },
  LabVendor: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    labOrders: { model: 'LabOrder' },
  },
  LabOrder: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    labVendor: { model: 'LabVendor', fields: ['labVendorId'] },
    history: { model: 'LabOrderHistory' },
    documents: { model: 'LabOrderDocument' },
  },
  LabOrderHistory: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    labOrder: { model: 'LabOrder', fields: ['labOrderId'] },
    changedByUser: { model: 'User', fields: ['changedBy'] },
  },
  LabOrderDocument: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    labOrder: { model: 'LabOrder', fields: ['labOrderId'] },
    uploadedByUser: { model: 'User', fields: ['uploadedBy'] },
  },
  StaffDocument: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    staff: { model: 'Staff', fields: ['staffId'] },
  },
  Notification: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    user: { model: 'User', fields: ['userId'] },
  },
  AuditLog: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    user: { model: 'User', fields: ['userId'] },
  },
  Setting: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  Holiday: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  CommunicationTemplate: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    smsLogs: { model: 'SMSLog' },
    emailLogs: { model: 'EmailLog' },
  },
  SMSLog: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    template: { model: 'CommunicationTemplate', fields: ['templateId'] },
  },
  EmailLog: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    template: { model: 'CommunicationTemplate', fields: ['templateId'] },
  },
  PatientCommunicationPreference: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  Survey: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    responses: { model: 'SurveyResponse' },
  },
  SurveyResponse: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    survey: { model: 'Survey', fields: ['surveyId'] },
  },
  BulkCommunication: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  AIConversation: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    user: { model: 'User', fields: ['userId'] },
  },
  AISkillExecution: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  AIInsight: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  PatientRiskScore: {
    patient: { model: 'Patient', fields: ['patientId'] },
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  FormTemplate: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    submissions: { model: 'FormSubmission' },
  },
  FormSubmission: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    template: { model: 'FormTemplate', fields: ['templateId'] },
  },
  PatientOTP: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  PatientMembership: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    plan: { model: 'MembershipPlan', fields: ['planId'] },
  },
  Document: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    treatment: { model: 'Treatment', fields: ['treatmentId'] },
  },
  MembershipPlan: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    memberships: { model: 'PatientMembership' },
  },
  MarketingAutomation: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  DeviceDataLog: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    device: { model: 'Device', fields: ['deviceId'] },
  },
  DataImportJob: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    user: { model: 'User', fields: ['userId'] },
  },
  Referral: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  LoyaltyTransaction: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  CalendarIntegration: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    user: { model: 'User', fields: ['userId'] },
  },
  Waitlist: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
  PaymentPlan: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    invoice: { model: 'Invoice', fields: ['invoiceId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    schedules: { model: 'PaymentPlanSchedule' },
  },
  PaymentPlanSchedule: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    plan: { model: 'PaymentPlan', fields: ['planId'] },
  },
  VideoConsultation: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    appointment: { model: 'Appointment', fields: ['appointmentId'] },
    patient: { model: 'Patient', fields: ['patientId'] },
    doctor: { model: 'Staff', fields: ['doctorId'] },
  },
  Instrument: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    sterilizationLogs: { model: 'SterilizationLog' },
  },
  SterilizationLog: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    instrument: { model: 'Instrument', fields: ['instrumentId'] },
  },
  Device: {
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
    dataLogs: { model: 'DeviceDataLog' },
  },
  PushDevice: {
    user: { model: 'User', fields: ['userId'] },
    hospital: { model: 'Hospital', fields: ['hospitalId'] },
  },
}

export function relationTarget(model: string, field: string): RelationMeta | undefined {
  return TENANT_MODEL_RELATIONS[model]?.[field]
}
