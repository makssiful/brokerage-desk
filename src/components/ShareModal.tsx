import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  Check,
  Cloud,
  Copy,
  HardDrive,
  LogOut,
  Plus,
  Share2,
  Trash2,
  UploadCloud,
  UserPlus,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import {
  canAssignRole,
  getRolePermissions,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  type WorkspaceRole,
} from "../domain/permissions";
import {
  createCloudWorkspace,
  inviteToWorkspace,
  isSupabaseConfigured,
  listWorkspaceMembersAndInvites,
  removeWorkspaceMember,
  revokeWorkspaceInvite,
  updateMemberRole,
  type WorkspaceInvite,
  type WorkspaceMember,
  type WorkspaceSummary,
} from "../storage/supabaseClient";

export function ShareModal({
  open,
  onClose,
  client,
  user,
  mode,
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onUseLocal,
  onRefreshWorkspaces,
  onUploadLocalToCloud,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  client: SupabaseClient | null;
  user: User | null;
  mode: "local" | "cloud";
  workspaces: WorkspaceSummary[];
  activeWorkspace: WorkspaceSummary | null;
  onSelectWorkspace: (ws: WorkspaceSummary) => void;
  onUseLocal: () => void;
  onRefreshWorkspaces: () => Promise<void>;
  onUploadLocalToCloud: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  // Auth form state
  const [authTab, setAuthTab] = useState<"signin" | "signup" | "magic">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authMsg, setAuthMsg] = useState("");
  const [authErr, setAuthErr] = useState("");

  // Workspace creation / invite state
  const [newWsName, setNewWsName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<WorkspaceRole, "owner">>("contributor");
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [busy, setBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const activeRole: WorkspaceRole = activeWorkspace?.role || "owner";
  const perms = getRolePermissions(activeRole);

  const loadMembers = useCallback(async () => {
    if (!client || !activeWorkspace || mode !== "cloud") return;
    try {
      const res = await listWorkspaceMembersAndInvites(
        client,
        activeWorkspace.id,
        perms.canManageMembers,
      );
      setMembers(res.members);
      setInvites(res.invites);
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : String(err));
    }
  }, [client, activeWorkspace, mode, perms.canManageMembers]);

  useEffect(() => {
    if (open && mode === "cloud" && activeWorkspace) {
      setAuthErr("");
      loadMembers();
    }
  }, [open, mode, activeWorkspace, loadMembers]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setAuthLoading(true);
    setAuthErr("");
    setAuthMsg("");
    try {
      if (authTab === "magic") {
        const { error } = await client.auth.signInWithOtp({
          email: email.trim(),
          options: { emailRedirectTo: window.location.origin + window.location.pathname },
        });
        if (error) throw error;
        setAuthMsg("Magic sign-in link sent! Check your email and open it in this browser.");
      } else if (authTab === "signup") {
        const { error } = await client.auth.signUp({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        setAuthMsg("Account created! If email confirmation is enabled in Supabase, confirm your email then sign in.");
      } else {
        const { error } = await client.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        await onRefreshWorkspaces();
        onNotify("Signed in to shared Brokerage Desk.");
      }
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !newWsName.trim()) return;
    setBusy(true);
    setAuthErr("");
    try {
      await createCloudWorkspace(client, newWsName.trim());
      setNewWsName("");
      await onRefreshWorkspaces();
      onNotify(`Created shared workspace "${newWsName.trim()}".`);
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || !activeWorkspace || !inviteEmail.trim()) return;
    setBusy(true);
    setAuthErr("");
    try {
      await inviteToWorkspace(client, activeWorkspace.id, inviteEmail, inviteRole);
      setInviteEmail("");
      await loadMembers();
      onNotify(`Invited ${inviteEmail.trim()} as ${ROLE_LABELS[inviteRole]}.`);
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyShareLink = async () => {
    const url = window.location.origin + window.location.pathname;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      onNotify("Copied workspace link to clipboard.");
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      onNotify("Could not access clipboard.");
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="mask"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Share & Cloud Sync"
        >
          <motion.div
            className="modal"
            style={{ maxWidth: 680 }}
            initial={{ opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
          >
        <div className="modal-header">
          <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Share2 size={17} /> Share &amp; Live Cloud Sync
          </h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        {authErr && <div className="banner bad">{authErr}</div>}
        {authMsg && <div className="banner ok">{authMsg}</div>}

        {/* Case 1: Supabase env vars not configured yet -> Clear setup card */}
        {!isSupabaseConfigured ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="banner info">
              <HardDrive size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>Currently running in Local Browser Mode (IndexedDB)</strong>
                <div style={{ marginTop: 4 }}>
                  All records stay privately in this browser with full Owner access. To enable live shared data and
                  Share access levels (Owner / Editor / Contributor / Viewer), connect a free Supabase project:
                </div>
              </div>
            </div>

            <div className="card" style={{ background: "var(--surface-2)" }}>
              <h3 style={{ marginBottom: 8 }}>3-Step Shared Team Setup</h3>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7 }}>
                <li>
                  Create a project at <b>supabase.com</b> and run{" "}
                  <code className="mono">supabase/schema.sql</code> in the SQL Editor (creates tables, Realtime sync,
                  and Postgres Row-Level Security for Owner/Editor/Contributor/Viewer).
                </li>
                <li>
                  Copy <code className="mono">.env.example</code> → <code className="mono">.env.local</code> and fill in{" "}
                  <code className="mono">VITE_SUPABASE_URL</code> and{" "}
                  <code className="mono">VITE_SUPABASE_ANON_KEY</code> (or set them as GitHub Actions / host secrets).
                </li>
                <li>
                  <em>(Optional for production USITC lookups)</em> Deploy{" "}
                  <code className="mono">supabase/functions/usitc-proxy</code> and set{" "}
                  <code className="mono">VITE_USITC_PROXY_URL</code>.
                </li>
              </ol>
            </div>

            <div className="card" style={{ background: "var(--surface-2)" }}>
              <h3 style={{ marginBottom: 8 }}>Role Access Matrix (Enforced in Postgres RLS + UI)</h3>
              <table>
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Permissions</th>
                  </tr>
                </thead>
                <tbody>
                  {(["owner", "editor", "contributor", "viewer"] as WorkspaceRole[]).map((r) => (
                    <tr key={r}>
                      <td>
                        <span className={`pill ${r === "owner" ? "purple" : r === "editor" ? "blue" : r === "contributor" ? "ok" : "none"}`}>
                          {ROLE_LABELS[r]}
                        </span>
                      </td>
                      <td className="muted" style={{ fontSize: 12.5 }}>{ROLE_DESCRIPTIONS[r]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : !user ? (
          /* Case 2: Supabase configured, user not signed in */
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`btn btn-sm ${authTab === "signin" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setAuthTab("signin")}
              >
                Sign In
              </button>
              <button
                type="button"
                className={`btn btn-sm ${authTab === "signup" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setAuthTab("signup")}
              >
                Create Account
              </button>
              <button
                type="button"
                className={`btn btn-sm ${authTab === "magic" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setAuthTab("magic")}
              >
                Magic Link
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="field">
                <label>Email</label>
                <input
                  type="email"
                  required
                  className="input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="broker@firm.com"
                />
              </div>
              {authTab !== "magic" && (
                <div className="field">
                  <label>Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    className="input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                  />
                </div>
              )}
              <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                <button type="submit" className="btn btn-primary" disabled={authLoading}>
                  <Cloud size={14} />{" "}
                  {authLoading
                    ? "Working…"
                    : authTab === "magic"
                      ? "Send Magic Link"
                      : authTab === "signup"
                        ? "Create Account"
                        : "Sign In"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={onUseLocal}>
                  Continue Local Only
                </button>
              </div>
            </form>
          </div>
        ) : (
          /* Case 3: Signed in to Supabase */
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              <span className="pill ok">
                <Cloud size={12} /> Signed in as {user.email}
              </span>
              <div className="spacer" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyShareLink}>
                {copiedLink ? <Check size={13} /> : <Copy size={13} />} Copy App Link
              </button>
              {mode === "cloud" && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={onUseLocal}>
                  <HardDrive size={13} /> Switch to Local
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  await client?.auth.signOut();
                  onUseLocal();
                  onNotify("Signed out — switched to Local Browser Mode.");
                }}
              >
                <LogOut size={13} /> Sign Out
              </button>
            </div>

            {/* Workspace selector + create */}
            <div className="card" style={{ background: "var(--surface-2)" }}>
              <h3 style={{ marginBottom: 8 }}>Shared Workspaces</h3>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                {workspaces.length === 0 ? (
                  <span className="hint">No shared workspaces yet — create one below.</span>
                ) : (
                  workspaces.map((ws) => {
                    const isActive = mode === "cloud" && activeWorkspace?.id === ws.id;
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        className={`btn btn-sm ${isActive ? "btn-primary" : "btn-ghost"}`}
                        onClick={() => onSelectWorkspace(ws)}
                      >
                        {ws.name} ({ROLE_LABELS[ws.role]})
                      </button>
                    );
                  })
                )}
              </div>
              <form onSubmit={handleCreateWorkspace} style={{ display: "flex", gap: 8 }}>
                <input
                  className="input input-sm"
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  placeholder="New shared workspace name (e.g., Pacific Customs Desk)"
                />
                <button type="submit" className="btn btn-ghost btn-sm" disabled={busy || !newWsName.trim()}>
                  <Plus size={13} /> Create
                </button>
              </form>
            </div>

            {/* Active Shared Workspace Access Controls */}
            {mode === "cloud" && activeWorkspace && (
              <>
                <div className="toolbar" style={{ marginBottom: 0 }}>
                  <div>
                    <strong>{activeWorkspace.name}</strong>{" "}
                    <span className="pill blue">Your role: {ROLE_LABELS[activeRole]}</span>
                    <div className="hint">{ROLE_DESCRIPTIONS[activeRole]}</div>
                  </div>
                  <div className="spacer" />
                  {perms.canImport && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={onUploadLocalToCloud}
                      title="Copy accounts, consignees, and HTS lines from your local browser into this shared workspace"
                    >
                      <UploadCloud size={14} /> Upload Local Data
                    </button>
                  )}
                </div>

                {perms.canManageMembers && (
                  <form onSubmit={handleInvite} className="card" style={{ background: "var(--surface-2)" }}>
                    <h3 style={{ marginBottom: 8 }}>
                      <UserPlus size={12} style={{ verticalAlign: "middle", marginRight: 5 }} />
                      Invite Collaborator by Email
                    </h3>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <input
                        type="email"
                        required
                        className="input input-sm"
                        style={{ flex: 1, minWidth: 200 }}
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="friend@brokerage.com"
                      />
                      <select
                        className="input input-sm"
                        style={{ width: 160 }}
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as Exclude<WorkspaceRole, "owner">)}
                      >
                        <option value="viewer">Viewer (read-only)</option>
                        <option value="contributor">Contributor (add/edit)</option>
                        {canAssignRole(activeRole, "editor") && (
                          <option value="editor">Editor (full + wipe)</option>
                        )}
                      </select>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                        Invite
                      </button>
                    </div>
                    <div className="hint" style={{ marginTop: 6 }}>
                      When they sign in with this email, they automatically join with the selected role.
                    </div>
                  </form>
                )}

                <div className="card card-flush">
                  <div className="card-header" style={{ padding: "10px 12px", marginBottom: 0 }}>
                    <h3>People with Access ({members.length})</h3>
                  </div>
                  <table>
                    <thead>
                      <tr>
                        <th>Member</th>
                        <th>Role</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {members.map((m) => {
                        const isSelf = m.userId === user.id;
                        const canChangeThis =
                          perms.canManageMembers &&
                          !isSelf &&
                          (activeRole === "owner" || (activeRole === "editor" && m.role !== "owner" && m.role !== "editor"));
                        return (
                          <tr key={m.userId}>
                            <td>
                              <strong>{m.displayName}</strong> {isSelf && <span className="pill none">You</span>}
                              <div className="hint mono">{m.email}</div>
                            </td>
                            <td>
                              {canChangeThis ? (
                                <select
                                  className="input input-sm"
                                  style={{ width: 140 }}
                                  value={m.role}
                                  onChange={async (e) => {
                                    await updateMemberRole(
                                      client!,
                                      activeWorkspace.id,
                                      m.userId,
                                      e.target.value as WorkspaceRole,
                                    );
                                    await loadMembers();
                                    onNotify(`Updated ${m.email} role to ${e.target.value}.`);
                                  }}
                                >
                                  <option value="viewer">Viewer</option>
                                  <option value="contributor">Contributor</option>
                                  {activeRole === "owner" && <option value="editor">Editor</option>}
                                  {activeRole === "owner" && <option value="owner">Owner</option>}
                                </select>
                              ) : (
                                <span className="pill blue">{ROLE_LABELS[m.role]}</span>
                              )}
                            </td>
                            <td style={{ textAlign: "right" }}>
                              {canChangeThis && (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={async () => {
                                    await removeWorkspaceMember(client!, activeWorkspace.id, m.userId);
                                    await loadMembers();
                                    onNotify(`Removed ${m.email} from workspace.`);
                                  }}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {invites.map((inv) => (
                        <tr key={inv.id}>
                          <td>
                            <span className="mono">{inv.email}</span>{" "}
                            <span className="pill warn">Pending invite</span>
                          </td>
                          <td>
                            <span className="pill none">{ROLE_LABELS[inv.role]}</span>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            {perms.canManageMembers && (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={async () => {
                                  await revokeWorkspaceInvite(client!, inv.id);
                                  await loadMembers();
                                  onNotify(`Revoked invite for ${inv.email}.`);
                                }}
                              >
                                Revoke
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
