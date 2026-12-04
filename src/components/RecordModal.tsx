import { useAutoAnimate } from "@formkit/auto-animate/react";
import { Plus, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { formatHts, validateImporterNo } from "../domain/tariffs";
import {
  DEFAULT_FEE_RULES,
  type Account,
  type AccountType,
  type BondType,
  type Contact,
  type FeeRules,
  type HtsRecord,
  type Importer,
  type PoaChannel,
  type PoaStatus,
} from "../domain/types";
import { FlagPicker } from "./FlagPills";

export type ModalState =
  | { kind: "account"; record?: Account }
  | { kind: "importer"; record?: Importer }
  | { kind: "hts"; record?: HtsRecord; presetImporterId?: string; presetDraft?: Partial<HtsRecord> }
  | null;

function ContactsEditor({
  contacts,
  onChange,
}: {
  contacts: Contact[];
  onChange: (next: Contact[]) => void;
}) {
  const [listRef] = useAutoAnimate<HTMLDivElement>();
  const addRow = () => onChange([...contacts, { name: "", role: "", email: "", phone: "" }]);
  const updateRow = (idx: number, patch: Partial<Contact>) =>
    onChange(contacts.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  const removeRow = (idx: number) => onChange(contacts.filter((_, i) => i !== idx));

  return (
    <div ref={listRef} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {contacts.map((c, idx) => (
        <div
          key={idx}
          style={{ display: "grid", gridTemplateColumns: "1.1fr 0.9fr 1.2fr 0.9fr auto", gap: 6, alignItems: "center" }}
        >
          <input
            className="input input-sm"
            value={c.name}
            onChange={(e) => updateRow(idx, { name: e.target.value })}
            placeholder="Name"
          />
          <input
            className="input input-sm"
            value={c.role}
            onChange={(e) => updateRow(idx, { role: e.target.value })}
            placeholder="Role (Ops / AP)"
          />
          <input
            className="input input-sm mono"
            value={c.email}
            onChange={(e) => updateRow(idx, { email: e.target.value })}
            placeholder="email@example.com"
          />
          <input
            className="input input-sm mono"
            value={c.phone}
            onChange={(e) => updateRow(idx, { phone: e.target.value })}
            placeholder="Phone"
          />
          <button type="button" className="btn btn-danger btn-sm" onClick={() => removeRow(idx)} title="Remove contact">
            <Trash2 size={12} />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={addRow}>
          <Plus size={12} /> Add Contact
        </button>
      </div>
    </div>
  );
}

export function RecordModal({
  modal,
  accounts,
  importers,
  onClose,
  onSaveAccount,
  onSaveImporter,
  onSaveHts,
}: {
  modal: ModalState;
  accounts: Account[];
  importers: Importer[];
  onClose: () => void;
  onSaveAccount: (data: Omit<Account, "id" | "createdAt" | "updatedAt"> & { id?: string }) => Promise<void>;
  onSaveImporter: (data: Omit<Importer, "id" | "createdAt" | "updatedAt"> & { id?: string }) => Promise<void>;
  onSaveHts: (
    data: Omit<HtsRecord, "id" | "createdAt" | "updatedAt"> & { id?: string },
    newConsigneeName?: string,
  ) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Account fields
  const [accountName, setAccountName] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("FF");
  const [accountRefNo, setAccountRefNo] = useState("");
  const [folderInfo, setFolderInfo] = useState("");
  const [importantFlagsText, setImportantFlagsText] = useState("");
  const [billingEmail, setBillingEmail] = useState("");
  const [achPms, setAchPms] = useState(false);
  const [billingRules, setBillingRules] = useState("");
  const [feesSchedule, setFeesSchedule] = useState("");
  const [feeRules, setFeeRules] = useState<FeeRules>({ ...DEFAULT_FEE_RULES });
  const [acctContacts, setAcctContacts] = useState<Contact[]>([]);
  const [generalNotes, setGeneralNotes] = useState("");

  // Importer fields
  const [consigneeName, setConsigneeName] = useState("");
  const [poaChannel, setPoaChannel] = useState<PoaChannel>("THROUGH_FF");
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [importerNo, setImporterNo] = useState("");
  const [poaStatus, setPoaStatus] = useState<PoaStatus>("ACTIVE");
  const [poaRefNo, setPoaRefNo] = useState("");
  const [poaSignedDate, setPoaSignedDate] = useState("");
  const [poaExpiry, setPoaExpiry] = useState("");
  const [poaSigner, setPoaSigner] = useState("");
  const [bondType, setBondType] = useState<BondType>("CONTINUOUS");
  const [bondNo, setBondNo] = useState("");
  const [bondSuretyCode, setBondSuretyCode] = useState("");
  const [bondExpiry, setBondExpiry] = useState("");
  const [defaultPort, setDefaultPort] = useState("");
  const [impContacts, setImpContacts] = useState<Contact[]>([]);
  const [standingDocsText, setStandingDocsText] = useState("");
  const [impFlagsText, setImpFlagsText] = useState("");
  const [importerNotes, setImporterNotes] = useState("");

  // HTS fields
  const [htsConsigneeText, setHtsConsigneeText] = useState("");
  const [sku, setSku] = useState("");
  const [netchbRefNo, setNetchbRefNo] = useState("");
  const [htsCode, setHtsCode] = useState("");
  const [secondaryHts, setSecondaryHts] = useState("");
  const [itemDesc, setItemDesc] = useState("");
  const [countryOfOrigin, setCountryOfOrigin] = useState("");
  const [manufacturerId, setManufacturerId] = useState("");
  const [specialProgram, setSpecialProgram] = useState("");
  const [dutyRate, setDutyRate] = useState("");
  const [flags, setFlags] = useState<string[]>([]);
  const [adcvdCaseNo, setAdcvdCaseNo] = useState("");
  const [unit1, setUnit1] = useState("");
  const [unit2, setUnit2] = useState("");
  const [rulingRef, setRulingRef] = useState("");
  const [verifiedBy, setVerifiedBy] = useState("");
  const [itemNotes, setItemNotes] = useState("");

  useEffect(() => {
    setError("");
    if (!modal) return;
    if (modal.kind === "account") {
      const r = modal.record;
      setAccountName(r?.accountName || "");
      setAccountType(r?.accountType || "FF");
      setAccountRefNo(r?.accountRefNo || "");
      setFolderInfo(r?.folderInfo || "");
      setImportantFlagsText((r?.importantFlags || []).join("; "));
      setBillingEmail(r?.billingEmail || "");
      setAchPms(Boolean(r?.achPms));
      setBillingRules(r?.billingRules || "");
      setFeesSchedule(r?.feesSchedule || "");
      setFeeRules({ ...DEFAULT_FEE_RULES, ...(r?.feeRules || {}) });
      setAcctContacts(r?.contacts ? r.contacts.map((c) => ({ ...c })) : []);
      setGeneralNotes(r?.generalNotes || "");
    } else if (modal.kind === "importer") {
      const r = modal.record;
      setConsigneeName(r?.consigneeName || "");
      setPoaChannel(r?.poaChannel || "THROUGH_FF");
      setAccountIds(r?.accountIds || []);
      setImporterNo(r?.importerNo || "");
      setPoaStatus(r?.poaStatus || "ACTIVE");
      setPoaRefNo(r?.poaRefNo || "");
      setPoaSignedDate(r?.poaSignedDate || "");
      setPoaExpiry(r?.poaExpiry || "");
      setPoaSigner(r?.poaSigner || "");
      setBondType(r?.bondType || "CONTINUOUS");
      setBondNo(r?.bondNo || "");
      setBondSuretyCode(r?.bondSuretyCode || "");
      setBondExpiry(r?.bondExpiry || "");
      setDefaultPort(r?.defaultPort || "");
      setImpContacts(r?.contacts ? r.contacts.map((c) => ({ ...c })) : []);
      setStandingDocsText((r?.standingDocRequirements || []).join("; "));
      setImpFlagsText((r?.importantFlags || []).join("; "));
      setImporterNotes(r?.importerNotes || "");
    } else if (modal.kind === "hts") {
      const r = modal.record;
      const d = modal.presetDraft;
      const impId = r?.importerId ?? modal.presetImporterId ?? null;
      const impName = impId ? importers.find((i) => i.id === impId)?.consigneeName || "" : "";
      setHtsConsigneeText(impName);
      setSku(r?.sku || d?.sku || "");
      setNetchbRefNo(r?.netchbRefNo || d?.netchbRefNo || "");
      setHtsCode(r?.htsCode || d?.htsCode || "");
      setSecondaryHts(r?.secondaryHts || d?.secondaryHts || "");
      setItemDesc(r?.itemDesc || d?.itemDesc || "");
      setCountryOfOrigin(r?.countryOfOrigin || d?.countryOfOrigin || "");
      setManufacturerId(r?.manufacturerId || d?.manufacturerId || "");
      setSpecialProgram(r?.specialProgram || d?.specialProgram || "");
      setDutyRate(r?.dutyRate || d?.dutyRate || "");
      setFlags(r?.flags || d?.flags || []);
      setAdcvdCaseNo(r?.adcvdCaseNo || d?.adcvdCaseNo || "");
      setUnit1(r?.unit1 || d?.unit1 || "");
      setUnit2(r?.unit2 || d?.unit2 || "");
      setRulingRef(r?.rulingRef || d?.rulingRef || "");
      setVerifiedBy(r?.verifiedBy || d?.verifiedBy || "");
      setItemNotes(r?.itemNotes || d?.itemNotes || "");
    }
  }, [modal, importers]);

  const splitSemicolonOrLines = (raw: string) =>
    raw
      .split(/[;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const cleanContacts = (list: Contact[]) =>
    list
      .map((c) => ({
        name: c.name.trim(),
        role: c.role.trim(),
        email: c.email.trim(),
        phone: c.phone.trim(),
      }))
      .filter((c) => c.name || c.email || c.phone);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modal) return;
    setError("");
    setSaving(true);
    try {
      if (modal.kind === "account") {
        if (!accountName.trim()) {
          setError("Account name is required.");
          setSaving(false);
          return;
        }
        await onSaveAccount({
          id: modal.record?.id,
          accountName: accountName.trim(),
          accountType,
          accountRefNo: accountRefNo.trim(),
          folderInfo: folderInfo.trim(),
          importantFlags: splitSemicolonOrLines(importantFlagsText),
          billingEmail: billingEmail.trim(),
          achPms,
          billingRules: billingRules.trim(),
          feesSchedule: feesSchedule.trim(),
          feeRules,
          contacts: cleanContacts(acctContacts),
          generalNotes: generalNotes.trim(),
        });
      } else if (modal.kind === "importer") {
        if (!consigneeName.trim()) {
          setError("Consignee name is required.");
          setSaving(false);
          return;
        }
        const einCheck = validateImporterNo(importerNo);
        if (!einCheck.valid) {
          setError(einCheck.message || "Invalid importer number.");
          setSaving(false);
          return;
        }
        await onSaveImporter({
          id: modal.record?.id,
          consigneeName: consigneeName.trim(),
          poaChannel,
          accountIds,
          importerNo: einCheck.normalized,
          poaStatus,
          poaRefNo: poaRefNo.trim(),
          poaSignedDate: poaSignedDate.trim(),
          poaExpiry: poaExpiry.trim(),
          poaSigner: poaSigner.trim(),
          bondType,
          bondNo: bondNo.trim(),
          bondSuretyCode: bondSuretyCode.trim(),
          bondExpiry: bondExpiry.trim(),
          defaultPort: defaultPort.trim(),
          contacts: cleanContacts(impContacts),
          standingDocRequirements: splitSemicolonOrLines(standingDocsText),
          importantFlags: splitSemicolonOrLines(impFlagsText),
          importerNotes: importerNotes.trim(),
        });
      } else {
        if (!htsCode.trim()) {
          setError("HTS code is required.");
          setSaving(false);
          return;
        }
        const typed = htsConsigneeText.trim();
        const foundImp = typed
          ? importers.find((i) => i.consigneeName.toLowerCase() === typed.toLowerCase())
          : undefined;
        const prevVerifiedBy = modal.record?.verifiedBy || "";
        const nextVerifiedBy = verifiedBy.trim();
        const verifiedAt =
          nextVerifiedBy && nextVerifiedBy !== prevVerifiedBy
            ? new Date().toISOString().slice(0, 10)
            : modal.record?.verifiedAt || "";

        await onSaveHts(
          {
            id: modal.record?.id,
            importerId: foundImp?.id || null,
            sku: sku.trim(),
            netchbRefNo: netchbRefNo.trim(),
            htsCode: formatHts(htsCode),
            htsNorm: "",
            secondaryHts: secondaryHts.trim(),
            itemDesc: itemDesc.trim(),
            countryOfOrigin: countryOfOrigin.trim().toUpperCase().slice(0, 2),
            manufacturerId: manufacturerId.trim().toUpperCase(),
            specialProgram: specialProgram.trim().toUpperCase(),
            dutyRate: dutyRate.trim(),
            flags,
            adcvdCaseNo: adcvdCaseNo.trim(),
            unit1: unit1.trim().toUpperCase(),
            unit2: unit2.trim().toUpperCase(),
            rulingRef: rulingRef.trim(),
            verifiedBy: nextVerifiedBy,
            verifiedAt,
            itemNotes: itemNotes.trim(),
          },
          typed && !foundImp ? typed : undefined,
        );
      }
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  const title = !modal
    ? ""
    : modal.kind === "account"
      ? `${modal.record ? "Edit" : "New"} Account`
      : modal.kind === "importer"
        ? `${modal.record ? "Edit" : "New"} POA Importer / Consignee`
        : `${modal.record ? "Edit" : "New"} HTS Classification Precedent`;

  return (
    <AnimatePresence>
      {modal && (
        <motion.div
          className="mask"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.form
            className="modal"
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
          >
        <div className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        {error && <div className="banner bad">{error}</div>}

        {modal.kind === "account" && (
          <div className="grid-2">
            <div className="field">
              <label>Account Name *</label>
              <input className="input" value={accountName} onChange={(e) => setAccountName(e.target.value)} />
            </div>
            <div className="field">
              <label>Account Type</label>
              <select
                className="input"
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as AccountType)}
              >
                <option value="FF">Freight Forwarder</option>
                <option value="DIRECT_CLIENT">Direct Client</option>
              </select>
            </div>
            <div className="field">
              <label>Internal Ref #</label>
              <input className="input mono" value={accountRefNo} onChange={(e) => setAccountRefNo(e.target.value)} />
            </div>
            <div className="field">
              <label>Folder / Drive Path</label>
              <input className="input mono" value={folderInfo} onChange={(e) => setFolderInfo(e.target.value)} />
            </div>
            <div className="field">
              <label>AP / Billing Email</label>
              <input className="input mono" value={billingEmail} onChange={(e) => setBillingEmail(e.target.value)} />
            </div>
            <div className="field" style={{ justifyContent: "center" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, textTransform: "none", fontSize: 13 }}>
                <input type="checkbox" checked={achPms} onChange={(e) => setAchPms(e.target.checked)} />
                Uses ACH / Periodic Monthly Statement (PMS)
              </label>
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Important Alert Flags (separate multiple flags with ; or newline — commas stay inside flags)</label>
              <input
                className="input"
                value={importantFlagsText}
                onChange={(e) => setImportantFlagsText(e.target.value)}
                placeholder="HOLD RELEASE, CALL AP; PO # REQUIRED"
              />
            </div>

            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Contacts</label>
              <ContactsEditor contacts={acctContacts} onChange={setAcctContacts} />
            </div>

            <div style={{ gridColumn: "1 / -1", borderTop: "1px solid var(--border)", paddingTop: 10 }}>
              <div className="hint" style={{ marginBottom: 8, fontWeight: 600 }}>
                STRUCTURED FEE SCHEDULE (powers NetCHB Entry Builder billing calculator)
              </div>
              <div className="grid-3">
                <div className="field">
                  <label>Base Entry Fee ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input mono"
                    value={feeRules.baseEntryFee || ""}
                    onChange={(e) => setFeeRules({ ...feeRules, baseEntryFee: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="field">
                  <label>Included HTS Lines</label>
                  <input
                    type="number"
                    className="input mono"
                    value={feeRules.includedLines}
                    onChange={(e) => setFeeRules({ ...feeRules, includedLines: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="field">
                  <label>Extra Line Fee ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input mono"
                    value={feeRules.extraLineFee || ""}
                    onChange={(e) => setFeeRules({ ...feeRules, extraLineFee: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="field">
                  <label>ISF Fee ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input mono"
                    value={feeRules.isfFee || ""}
                    onChange={(e) => setFeeRules({ ...feeRules, isfFee: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="field">
                  <label>PGA Agency Fee ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input mono"
                    value={feeRules.pgaFee || ""}
                    onChange={(e) => setFeeRules({ ...feeRules, pgaFee: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="field">
                  <label>Disbursement Min ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input mono"
                    value={feeRules.disbursementFee || ""}
                    onChange={(e) => setFeeRules({ ...feeRules, disbursementFee: Number(e.target.value) || 0 })}
                  />
                </div>
                <div className="field">
                  <label>Disbursement Rate (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="input mono"
                    value={feeRules.disbursementRatePct || ""}
                    onChange={(e) =>
                      setFeeRules({ ...feeRules, disbursementRatePct: Number(e.target.value) || 0 })
                    }
                  />
                </div>
                <div className="field">
                  <label>Messenger / Docs ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="input mono"
                    value={feeRules.messengerFee || ""}
                    onChange={(e) => setFeeRules({ ...feeRules, messengerFee: Number(e.target.value) || 0 })}
                  />
                </div>
              </div>
            </div>

            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Billing Rules</label>
              <textarea className="input" value={billingRules} onChange={(e) => setBillingRules(e.target.value)} />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Fees Schedule Text Summary</label>
              <textarea className="input" value={feesSchedule} onChange={(e) => setFeesSchedule(e.target.value)} />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>General Account Notes</label>
              <textarea className="input" value={generalNotes} onChange={(e) => setGeneralNotes(e.target.value)} />
            </div>
          </div>
        )}

        {modal.kind === "importer" && (
          <div className="grid-2">
            <div className="field">
              <label>Consignee / Importer Name *</label>
              <input className="input" value={consigneeName} onChange={(e) => setConsigneeName(e.target.value)} />
            </div>
            <div className="field">
              <label>Importer # / EIN / CBP #</label>
              <input
                className="input mono"
                value={importerNo}
                onChange={(e) => setImporterNo(e.target.value)}
                placeholder="91-2345678"
              />
            </div>
            <div className="field">
              <label>POA Channel</label>
              <select
                className="input"
                value={poaChannel}
                onChange={(e) => setPoaChannel(e.target.value as PoaChannel)}
              >
                <option value="THROUGH_FF">Through Forwarder</option>
                <option value="DIRECT">Direct</option>
              </select>
            </div>
            <div className="field">
              <label>POA Status</label>
              <select
                className="input"
                value={poaStatus}
                onChange={(e) => setPoaStatus(e.target.value as PoaStatus)}
              >
                <option value="ACTIVE">Active</option>
                <option value="PENDING">Pending</option>
                <option value="EXPIRED">Expired</option>
                <option value="REVOKED">Revoked</option>
              </select>
            </div>
            <div className="field">
              <label>POA Signed Date</label>
              <input type="date" className="input" value={poaSignedDate} onChange={(e) => setPoaSignedDate(e.target.value)} />
            </div>
            <div className="field">
              <label>POA Expiry Date</label>
              <input type="date" className="input" value={poaExpiry} onChange={(e) => setPoaExpiry(e.target.value)} />
            </div>
            <div className="field">
              <label>POA Ref / File Path</label>
              <input className="input mono" value={poaRefNo} onChange={(e) => setPoaRefNo(e.target.value)} />
            </div>
            <div className="field">
              <label>POA Signer &amp; Title</label>
              <input className="input" value={poaSigner} onChange={(e) => setPoaSigner(e.target.value)} />
            </div>
            <div className="field">
              <label>Bond Type</label>
              <select className="input" value={bondType} onChange={(e) => setBondType(e.target.value as BondType)}>
                <option value="CONTINUOUS">Continuous Bond</option>
                <option value="SINGLE">Single Transaction Bond (STB)</option>
                <option value="NONE">No Bond on File</option>
              </select>
            </div>
            <div className="field">
              <label>Bond # &amp; Surety Code</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input mono"
                  value={bondNo}
                  onChange={(e) => setBondNo(e.target.value)}
                  placeholder="Bond #"
                />
                <input
                  className="input mono"
                  style={{ width: 95 }}
                  value={bondSuretyCode}
                  onChange={(e) => setBondSuretyCode(e.target.value)}
                  placeholder="Surety"
                />
              </div>
            </div>
            <div className="field">
              <label>Bond Expiry</label>
              <input type="date" className="input" value={bondExpiry} onChange={(e) => setBondExpiry(e.target.value)} />
            </div>
            <div className="field">
              <label>Default Port of Entry (4-digit)</label>
              <input
                className="input mono"
                value={defaultPort}
                onChange={(e) => setDefaultPort(e.target.value)}
                placeholder="2704"
              />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Linked Forwarders / Accounts (check all that apply; first selected is Primary)</label>
              <div className="flag-grid" style={{ padding: "6px 0" }}>
                {accounts.length === 0 ? (
                  <span className="hint">No accounts created yet.</span>
                ) : (
                  accounts.map((a) => {
                    const checked = accountIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        className={`flag-chip ${checked ? "selected" : ""}`}
                        onClick={() =>
                          setAccountIds((prev) =>
                            checked ? prev.filter((id) => id !== a.id) : [...prev, a.id],
                          )
                        }
                      >
                        {a.accountName}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Standing Document Requirements (semicolon separated)</label>
              <input
                className="input"
                value={standingDocsText}
                onChange={(e) => setStandingDocsText(e.target.value)}
                placeholder="Mill Test Certs; TSCA Negative Statement; Lacey Act PPQ 505"
              />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Contacts</label>
              <ContactsEditor contacts={impContacts} onChange={setImpContacts} />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Importer Important Flags (semicolon or newline separated)</label>
              <input
                className="input"
                value={impFlagsText}
                onChange={(e) => setImpFlagsText(e.target.value)}
                placeholder="MILL TEST CERTS REQUIRED; HOLD FOR TSCA STATEMENT"
              />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Importer Notes</label>
              <textarea className="input" value={importerNotes} onChange={(e) => setImporterNotes(e.target.value)} />
            </div>
          </div>
        )}

        {modal.kind === "hts" && (
          <div className="grid-2">
            <div className="field">
              <label>Consignee</label>
              <input
                className="input"
                list="consignee-datalist"
                value={htsConsigneeText}
                onChange={(e) => setHtsConsigneeText(e.target.value)}
                placeholder="Start typing… new name auto-creates consignee"
              />
              <datalist id="consignee-datalist">
                {importers.map((i) => (
                  <option key={i.id} value={i.consigneeName} />
                ))}
              </datalist>
            </div>
            <div className="field">
              <label>SKU / Part Number</label>
              <input className="input mono" value={sku} onChange={(e) => setSku(e.target.value)} placeholder="CH-HEX-10ZP" />
            </div>
            <div className="field">
              <label>10-Digit HTS Code *</label>
              <input
                className="input mono"
                value={htsCode}
                onChange={(e) => setHtsCode(e.target.value)}
                onBlur={() => setHtsCode(formatHts(htsCode))}
                placeholder="7318.15.2065"
              />
            </div>
            <div className="field">
              <label>Secondary HTS (Chapter 99 — separate multiple with ;)</label>
              <input
                className="input mono"
                value={secondaryHts}
                onChange={(e) => setSecondaryHts(e.target.value)}
                placeholder="9903.88.03; 9903.81.87"
              />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Specific Commercial Description (NetCHB / CBP compliant)</label>
              <input className="input" value={itemDesc} onChange={(e) => setItemDesc(e.target.value)} />
            </div>
            <div className="field">
              <label>Country of Origin (ISO-2)</label>
              <input
                className="input mono"
                maxLength={2}
                value={countryOfOrigin}
                onChange={(e) => setCountryOfOrigin(e.target.value.toUpperCase())}
                placeholder="CN, DE, MX, VN"
              />
            </div>
            <div className="field">
              <label>Manufacturer ID (MID)</label>
              <input
                className="input mono"
                value={manufacturerId}
                onChange={(e) => setManufacturerId(e.target.value.toUpperCase())}
                placeholder="CNNINGBO882NIN"
              />
            </div>
            <div className="field">
              <label>General Duty Rate</label>
              <input className="input mono" value={dutyRate} onChange={(e) => setDutyRate(e.target.value)} placeholder="Free, 3.2%, or 2.5¢/kg + 4.2%" />
            </div>
            <div className="field">
              <label>Special Program Indicator (SPI)</label>
              <input className="input mono" value={specialProgram} onChange={(e) => setSpecialProgram(e.target.value.toUpperCase())} placeholder="S, KR, AU, CL" />
            </div>
            <div className="field">
              <label>Unit 1 / Unit 2</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input className="input mono" value={unit1} onChange={(e) => setUnit1(e.target.value.toUpperCase())} placeholder="KG" />
                <input className="input mono" value={unit2} onChange={(e) => setUnit2(e.target.value.toUpperCase())} placeholder="NO" />
              </div>
            </div>
            <div className="field">
              <label>NetCHB Ref / CROSS Ruling</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input className="input mono" value={netchbRefNo} onChange={(e) => setNetchbRefNo(e.target.value)} placeholder="NCB-88231" />
                <input className="input mono" value={rulingRef} onChange={(e) => setRulingRef(e.target.value)} placeholder="NY N312450" />
              </div>
            </div>
            <div className="field">
              <label>AD/CVD Case # (if applicable)</label>
              <input className="input mono" value={adcvdCaseNo} onChange={(e) => setAdcvdCaseNo(e.target.value)} placeholder="A-570-xxx" />
            </div>
            <div className="field">
              <label>Verified By</label>
              <input className="input" value={verifiedBy} onChange={(e) => setVerifiedBy(e.target.value)} placeholder="LCB initials" />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Tariff &amp; PGA Flags</label>
              <FlagPicker value={flags} onChange={setFlags} />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Classification Notes</label>
              <textarea className="input" value={itemNotes} onChange={(e) => setItemNotes(e.target.value)} />
            </div>
          </div>
        )}

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
