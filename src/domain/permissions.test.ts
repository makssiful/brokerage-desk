import { describe, expect, it } from "vitest";
import { canAssignRole, getRolePermissions } from "./permissions";

describe("Workspace RBAC permission matrix", () => {
  it("grants owners and editors full edit, wipe, and member management access", () => {
    for (const role of ["owner", "editor"] as const) {
      const p = getRolePermissions(role);
      expect(p.canRead).toBe(true);
      expect(p.canEdit).toBe(true);
      expect(p.canDelete).toBe(true);
      expect(p.canImport).toBe(true);
      expect(p.canWipe).toBe(true);
      expect(p.canManageMembers).toBe(true);
      expect(p.canEditCbpFees).toBe(true);
    }
    expect(canAssignRole("owner", "editor")).toBe(true);
    expect(canAssignRole("editor", "editor")).toBe(false);
    expect(canAssignRole("editor", "contributor")).toBe(true);
    expect(canAssignRole("editor", "viewer")).toBe(true);
  });

  it("allows contributors to add/edit/import/delete but blocks wipe and member management", () => {
    const p = getRolePermissions("contributor");
    expect(p.canRead).toBe(true);
    expect(p.canEdit).toBe(true);
    expect(p.canDelete).toBe(true);
    expect(p.canImport).toBe(true);
    expect(p.canWipe).toBe(false);
    expect(p.canManageMembers).toBe(false);
    expect(p.canEditCbpFees).toBe(false);
    expect(canAssignRole("contributor", "viewer")).toBe(false);
  });

  it("restricts viewers strictly to read-only access", () => {
    const p = getRolePermissions("viewer");
    expect(p.canRead).toBe(true);
    expect(p.canEdit).toBe(false);
    expect(p.canDelete).toBe(false);
    expect(p.canImport).toBe(false);
    expect(p.canRestoreBackup).toBe(false);
    expect(p.canWipe).toBe(false);
    expect(p.canManageMembers).toBe(false);
    expect(p.canEditCbpFees).toBe(false);
  });
});
