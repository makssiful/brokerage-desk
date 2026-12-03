export type WorkspaceRole = "owner" | "editor" | "contributor" | "viewer";

export interface RolePermissions {
  canRead: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canImport: boolean;
  canRestoreBackup: boolean;
  canWipe: boolean;
  canManageMembers: boolean;
  canEditCbpFees: boolean;
}

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  editor: "Editor",
  contributor: "Contributor",
  viewer: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<WorkspaceRole, string> = {
  owner: "Full control: add, edit, delete, wipe database, and manage all member roles.",
  editor: "Add, edit, delete, wipe database, and invite Contributors or Viewers.",
  contributor: "Can add, edit, import, and delete records; cannot wipe database or manage access.",
  viewer: "Read-only access: search, view dossiers, copy HTS codes, and inspect Activity.",
};

/**
 * Canonical access-control matrix matching Postgres RLS in supabase/schema.sql.
 * Local-only (IndexedDB) mode runs as "owner".
 */
export function getRolePermissions(role: WorkspaceRole): RolePermissions {
  switch (role) {
    case "owner":
    case "editor":
      return {
        canRead: true,
        canEdit: true,
        canDelete: true,
        canImport: true,
        canRestoreBackup: true,
        canWipe: true,
        canManageMembers: true,
        canEditCbpFees: true,
      };
    case "contributor":
      return {
        canRead: true,
        canEdit: true,
        canDelete: true,
        canImport: true,
        canRestoreBackup: false,
        canWipe: false,
        canManageMembers: false,
        canEditCbpFees: false,
      };
    case "viewer":
    default:
      return {
        canRead: true,
        canEdit: false,
        canDelete: false,
        canImport: false,
        canRestoreBackup: false,
        canWipe: false,
        canManageMembers: false,
        canEditCbpFees: false,
      };
  }
}

export function canAssignRole(actorRole: WorkspaceRole, targetRole: WorkspaceRole): boolean {
  if (actorRole === "owner") return true;
  if (actorRole === "editor") return targetRole === "contributor" || targetRole === "viewer";
  return false;
}
