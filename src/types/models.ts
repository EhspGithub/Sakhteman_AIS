export type PaymentMethod = 'cash' | 'card' | 'transfer' | 'check' | 'other';
export type PaymentStatus = 'paid' | 'unpaid';
export type SettlementTag = 'settled' | 'unsettled';
export type TransferPurpose = 'land' | 'construction' | 'general';
export type AuditEntityType =
  | 'project'
  | 'partner'
  | 'share_period'
  | 'land'
  | 'land_transfer'
  | 'category'
  | 'expense'
  | 'partner_transfer'
  | 'backup';
export type AuditActionType = 'create' | 'update' | 'delete' | 'restore';

export interface ProjectInfo {
  id: string;
  name: string;
  address: string;
  startDate: string; // Jalali YYYY/MM/DD
  currency: string; // default: 'تومان'
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Partner {
  id: string;
  name: string;
  phone: string;
  active: boolean;
  notes: string;
  createdAt: string;
}

/**
 * Dated equity share period.
 * shares maps partnerId -> basis points (0..10000), where 10000 = 100.00%.
 * Sum of shares across partners MUST equal 10000.
 */
export interface SharePeriod {
  id: string;
  effectiveDate: string; // Jalali YYYY/MM/DD
  shares: Record<string, number>;
  notes: string;
  createdAt: string;
}

export interface LandInfo {
  totalAgreedValue: number; // Integer Toman
  dealDate: string; // Jalali YYYY/MM/DD
  /** Initial ownership before inter-partner LandShareTransfers (basis points summing to 10000) */
  initialOwnershipShares: Record<string, number>;
  /** Direct payments made by each partner to the external land seller (integer Toman) */
  externalPayments: Record<string, number>;
  initialOwnersNote: string;
  description: string;
}

/**
 * Represents an inter-partner land share purchase/sale agreement.
 * Example: Partner B buys 50% of land from Partner A for 5,000,000,000 Toman.
 * This is NEVER counted as a construction expense.
 */
export interface LandShareTransfer {
  id: string;
  date: string; // Jalali YYYY/MM/DD
  sellerPartnerId: string;
  buyerPartnerId: string;
  shareBasisPoints: number; // e.g., 5000 = 50%
  agreedAmount: number; // Integer Toman
  notes: string;
  createdAt: string;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  active: boolean;
  order: number;
}

export interface Expense {
  id: string;
  date: string; // Jalali YYYY/MM/DD
  title: string;
  categoryId: string;
  amount: number; // Integer Toman
  payerPartnerId: string;
  payee: string; // Vendor / recipient
  paymentMethod: PaymentMethod;
  checkNumber: string;
  checkDueDate: string; // Jalali YYYY/MM/DD or ''
  paymentStatus: PaymentStatus;
  /** Purely visual reconciliation tag; NEVER enters cash settlement math to prevent double counting */
  settlementTag: SettlementTag;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Direct money transfer between partners (e.g., paying for land share or settling construction costs).
 * NEVER counted as a new project construction expense.
 */
export interface PartnerTransfer {
  id: string;
  date: string; // Jalali YYYY/MM/DD
  fromPartnerId: string;
  toPartnerId: string;
  amount: number; // Integer Toman
  purpose: TransferPurpose;
  paymentMethod: PaymentMethod;
  referenceNumber: string;
  notes: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string; // ISO string
  jalaliDate: string; // YYYY/MM/DD
  entityType: AuditEntityType;
  action: AuditActionType;
  summary: string;
  before?: unknown;
  after?: unknown;
}

export interface ProjectDatabase {
  schemaVersion: number;
  project: ProjectInfo;
  partners: Partner[];
  sharePeriods: SharePeriod[];
  land: LandInfo;
  landShareTransfers: LandShareTransfer[];
  categories: ExpenseCategory[];
  expenses: Expense[];
  partnerTransfers: PartnerTransfer[];
  auditLogs: AuditLogEntry[];
}

export interface BackupFileEnvelope {
  app: 'hesab-sakhteman';
  schemaVersion: number;
  exportedAt: string;
  exportedJalaliDate: string;
  checksum: string;
  data: ProjectDatabase;
}

export interface SettlementRecommendation {
  fromPartnerId: string;
  toPartnerId: string;
  amount: number;
}

export interface PartnerFinancialSummary {
  partnerId: string;
  partnerName: string;
  active: boolean;
  currentShareBasisPoints: number;
  currentLandOwnershipBasisPoints: number;

  // Land accounting
  landExternalPaid: number;
  landInitialPaidObligation: number;
  landAgreedOwnershipValue: number;
  landSharePurchaseObligation: number;
  landShareSaleReceivable: number;
  landTransfersOut: number;
  landTransfersIn: number;
  landNetContribution: number; // Actual cash tied up in land
  landBalance: number; // + creditor, - debtor

  // Construction accounting (paid expenses only enter settlement balance)
  constructionShareObligation: number; // Share of PAID construction expenses
  constructionUnpaidProjectedShare: number; // Share of UNPAID construction expenses (informational)
  constructionPaid: number; // Actually PAID construction expenses by this partner
  constructionUnpaidRecorded: number; // UNPAID expenses recorded under this partner
  constructionTransfersOut: number;
  constructionTransfersIn: number;
  constructionRawBalance: number; // constructionPaid - constructionShareObligation
  constructionBalance: number; // Including construction transfers

  // General transfers between partners
  generalTransfersOut: number;
  generalTransfersIn: number;
  generalTransferBalance: number;

  // Totals
  totalObligations: number; // landAgreedOwnershipValue (or initial+purchase) + constructionShareObligation
  totalActualOutflows: number; // landExternalPaid + constructionPaid + all transfers out
  totalActualInflows: number; // all transfers in
  netCashContributed: number; // totalActualOutflows - totalActualInflows
  netBalance: number; // landBalance + constructionBalance + generalTransferBalance
  status: 'creditor' | 'debtor' | 'settled';
}

export interface CategorySummary {
  categoryId: string;
  categoryName: string;
  paidAmount: number;
  unpaidAmount: number;
  totalAmount: number;
  count: number;
  percentageOfTotal: number; // 0..100 for display/charts
}

export interface CheckAlertItem {
  expense: Expense;
  daysUntilDue: number;
  severity: 'overdue' | 'upcoming' | 'future';
}

export interface ProjectFinancialReport {
  totalLandAgreedValue: number;
  totalLandExternalPaid: number;
  totalLandExternalRemaining: number;
  totalLandShareTransfersValue: number;

  totalConstructionAll: number;
  totalConstructionPaid: number;
  totalConstructionUnpaid: number;
  totalChecksPending: number;

  totalPartnerTransfersLand: number;
  totalPartnerTransfersConstruction: number;
  totalPartnerTransfersGeneral: number;
  totalPartnerTransfersAll: number;

  totalCreditsSum: number;
  totalDebtsSum: number;
  zeroSumInvariantDelta: number; // MUST ALWAYS BE 0

  partnerSummaries: PartnerFinancialSummary[];
  categorySummaries: CategorySummary[];
  netSettlements: SettlementRecommendation[];
  landSettlements: SettlementRecommendation[];
  constructionSettlements: SettlementRecommendation[];
  pendingChecks: CheckAlertItem[];
}
