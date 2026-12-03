import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import type { WorkspaceRole } from "../domain/permissions";

const env = (import.meta as unknown as { env?: Record<string, string> }).env || {};
const SUPABASE_URL = (env.VITE_SUPABASE_URL || "").trim();
const SUPABASE_ANON_KEY = (env.VITE_SUPABASE_ANON_KEY || "").trim();

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return cachedClient;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  role: WorkspaceRole;
}

export interface WorkspaceMember {
  workspaceId: string;
  userId: string;
  email: string;
  displayName: string;
  role: WorkspaceRole;
  createdAt: string;
}

export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  email: string;
  role: Exclude<WorkspaceRole, "owner">;
  createdAt: string;
}

export function getActorLabel(user: User | null): string {
  if (!user) return "Local Broker";
  const metaName =
    typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name.trim() : "";
  return metaName || user.email || user.id.slice(0, 8);
}

/** Claims any pending email invites for the signed-in user, then returns all their workspaces */
export async function listUserWorkspaces(client: SupabaseClient): Promise<WorkspaceSummary[]> {
  await client.rpc("accept_pending_invites");
  const { data, error } = await client
    .from("workspace_members")
    .select("workspace_id, role, workspaces(id, name)")
    .order("created_at", { ascending: true });

  if (error) throw new Error(error.message);
  return (data || [])
    .map((row) => {
      const ws = Array.isArray(row.workspaces) ? row.workspaces[0] : row.workspaces;
      if (!ws) return null;
      return {
        id: String(ws.id),
        name: String(ws.name),
        role: row.role as WorkspaceRole,
      };
    })
    .filter((w): w is WorkspaceSummary => Boolean(w));
}

export async function createCloudWorkspace(client: SupabaseClient, name: string): Promise<string> {
  const { data, error } = await client.rpc("create_workspace", { p_name: name });
  if (error) throw new Error(error.message);
  return String(data);
}

export async function listWorkspaceMembersAndInvites(
  client: SupabaseClient,
  workspaceId: string,
  canViewInvites: boolean,
): Promise<{ members: WorkspaceMember[]; invites: WorkspaceInvite[] }> {
  const { data: memRows, error: memErr } = await client
    .from("workspace_members")
    .select("workspace_id, user_id, email, display_name, role, created_at")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: true });
  if (memErr) throw new Error(memErr.message);

  const members: WorkspaceMember[] = (memRows || []).map((r) => ({
    workspaceId: r.workspace_id,
    userId: r.user_id,
    email: r.email,
    displayName: r.display_name || r.email,
    role: r.role as WorkspaceRole,
    createdAt: r.created_at,
  }));

  let invites: WorkspaceInvite[] = [];
  if (canViewInvites) {
    const { data: invRows, error: invErr } = await client
      .from("workspace_invites")
      .select("id, workspace_id, email, role, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false });
    if (!invErr && invRows) {
      invites = invRows.map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        email: r.email,
        role: r.role as Exclude<WorkspaceRole, "owner">,
        createdAt: r.created_at,
      }));
    }
  }

  return { members, invites };
}

export async function inviteToWorkspace(
  client: SupabaseClient,
  workspaceId: string,
  email: string,
  role: Exclude<WorkspaceRole, "owner">,
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    throw new Error("Enter a valid email address.");
  }
  const { error } = await client
    .from("workspace_invites")
    .upsert(
      { workspace_id: workspaceId, email: cleanEmail, role },
      { onConflict: "workspace_id,email" },
    );
  if (error) throw new Error(error.message);
}

export async function updateMemberRole(
  client: SupabaseClient,
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<void> {
  const { error } = await client
    .from("workspace_members")
    .update({ role })
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
}

export async function removeWorkspaceMember(
  client: SupabaseClient,
  workspaceId: string,
  userId: string,
): Promise<void> {
  const { error } = await client
    .from("workspace_members")
    .delete()
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
}

export async function revokeWorkspaceInvite(
  client: SupabaseClient,
  inviteId: string,
): Promise<void> {
  const { error } = await client.from("workspace_invites").delete().eq("id", inviteId);
  if (error) throw new Error(error.message);
}
