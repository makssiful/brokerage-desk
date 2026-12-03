export type AccountType = "FF" | "DIRECT_CLIENT";
export type PoaChannel = "THROUGH_FF" | "DIRECT";
export type PoaStatus = "ACTIVE" | "PENDING" | "EXPIRED" | "REVOKED";
export type BondType = "CONTINUOUS" | "SINGLE" | "NONE";
export type TransportMode = "OCEAN" | "AIR" | "TRUCK" | "RAIL";

export interface Contact {
  name: string;
  role: string;
  email: string;
  phone: string;
}

export interface FeeRules {
  baseEntryFee: number;
  includedLines: number;
  extraLineFee: number;
  isfFee: number;
  pgaFee: number;
  disbursementFee: number;
  disbursementRatePct: number;
  messengerFee: number;
  otherFeeLabel: string;
  otherFeeAmount: number;
}

export const DEFAULT_FEE_RULES: FeeRules = {
  baseEntryFee: 0,
  includedLines: 3,
  extraLineFee: 0,
  isfFee: 0,
  pgaFee: 0,
  disbursementFee: 0,
  disbursementRatePct: 0,
  messengerFee: 0,
  otherFeeLabel: "",
  otherFeeAmount: 0,
};

export interface Account {
  id: string;
  accountName: string;
  accountType: AccountType;
  accountRefNo: string;
  folderInfo: string;
  importantFlags: string[];
  billingEmail: string;
  achPms: boolean;
  billingRules: string;
  feesSchedule: string;
  feeRules: FeeRules;
  contacts: Contact[];
  generalNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Importer {
  id: string;
  consigneeName: string;
  poaChannel: PoaChannel;
  /** Primary account is accountIds[0]; supports multi-forwarder consignees */
  accountIds: string[];
  importerNo: string;
  poaStatus: PoaStatus;
  poaRefNo: string;
  poaSignedDate: string;
  poaExpiry: string;
  poaSigner: string;
  bondType: BondType;
  bondNo: string;
  bondSuretyCode: string;
  bondExpiry: string;
  defaultPort: string;
  contacts: Contact[];
  standingDocRequirements: string[];
  importantFlags: string[];
  importerNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface HtsRecord {
  id: string;
  importerId: string | null;
  sku: string;
  netchbRefNo: string;
  htsCode: string;
  htsNorm: string;
  /** One or more Chapter 99 tariff numbers (semicolon-separated if stacked) */
  secondaryHts: string;
  itemDesc: string;
  countryOfOrigin: string;
  manufacturerId: string;
  specialProgram: string;
  dutyRate: string;
  flags: string[];
  adcvdCaseNo: string;
  unit1: string;
  unit2: string;
  rulingRef: string;
  verifiedBy: string;
  verifiedAt: string;
  itemNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface EntryLine {
  id: string;
  lineNo: number;
  invoiceNo: string;
  sku: string;
  htsCode: string;
  secondaryHts: string;
  description: string;
  enteredValue: number;
  countryOfOrigin: string;
  manufacturerId: string;
  quantity1: number;
  uom1: string;
  quantity2: number;
  uom2: string;
  grossWeightKg: number;
  specialProgram: string;
  dutyRate: string;
  additionalDutyPct: number;
  adcvdCaseNo: string;
  flags: string[];
  matchedHtsId: string | null;
  notes: string;
}

export interface EntryWorksheet {
  id: string;
  netchbRefNo: string;
  entryType: string;
  entryDate: string;
  portOfEntry: string;
  transportMode: TransportMode;
  importerId: string | null;
  accountId: string | null;
  includeIsf: boolean;
  includeDisbursement: boolean;
  includeMessenger: boolean;
  lines: EntryLine[];
  updatedAt: string;
}

export type AuditAction = "CREATE" | "UPDATE" | "DELETE" | "UNDO" | "IMPORT" | "RESTORE" | "WIPE";
export type EntityKind = "account" | "importer" | "hts" | "system";

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: AuditAction;
  entityType: EntityKind;
  entityId: string;
  summary: string;
}

export interface BackupPayloadV2 {
  _meta: {
    app: "brokerage_desk";
    version: 2;
    exported: string;
  };
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  audit?: AuditEntry[];
}

export interface LegacyAccountV1 {
  id?: number;
  account_name?: string;
  account_type?: string;
  account_ref_no?: string;
  folder_info?: string;
  important_flags?: string[];
  billing_rules?: string;
  fees_schedule?: string;
  general_notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface LegacyImporterV1 {
  id?: number;
  consignee_name?: string;
  poa_channel?: string;
  account_id?: number | null;
  importer_no?: string;
  poa_ref_no?: string;
  poa_expiry?: string;
  importer_notes?: string;
  important_flags?: string[];
  created_at?: string;
  updated_at?: string;
}

export interface LegacyHtsV1 {
  id?: number;
  importer_id?: number | null;
  netchb_ref_no?: string;
  hts_code?: string;
  hts_norm?: string;
  item_desc?: string;
  flags?: string[];
  unit_1?: string;
  unit_2?: string;
  item_notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface BackupPayloadV1 {
  _meta?: {
    app?: string;
    version?: number;
    exported?: string;
  };
  accounts?: LegacyAccountV1[];
  importers?: LegacyImporterV1[];
  hts?: LegacyHtsV1[];
}

export interface WorkspaceSnapshot {
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  audit: AuditEntry[];
}
