import type { Grant } from "./catalogue.js";

export type BranchScope =
  | Readonly<{ mode: "ASSIGNED_BRANCH"; branchId: string | null }>
  | Readonly<{ mode: "SELECTED_BRANCHES"; branchIds: readonly string[] }>
  | Readonly<{ mode: "ALL_BRANCHES" }>;

// Construct from current persisted user, role and grants after authentication.
export interface AccessContext {
  readonly userStatus: "ACTIVE" | "INACTIVE";
  readonly roleStatus: "ACTIVE" | "INACTIVE";
  readonly systemKey: "SYSTEM_ADMIN" | null;
  readonly grants: readonly Grant[];
  readonly scope: BranchScope;
  readonly approvalLevel: number;
  readonly approvalLimit: string | null;
}

function isActive(context: AccessContext): boolean {
  return context.userStatus === "ACTIVE" && context.roleStatus === "ACTIVE";
}

export function canAdminister(context: AccessContext): boolean {
  return isActive(context) && context.systemKey === "SYSTEM_ADMIN";
}

export function hasGrant(context: AccessContext, required: Grant): boolean {
  return isActive(context) && context.grants.some(
    ({ module, action }) => module === required.module && action === required.action,
  );
}

// null represents unrestricted access. An empty list matches no branch.
export function allowedBranchIds(context: AccessContext): readonly string[] | null {
  if (!isActive(context)) return [];

  switch (context.scope.mode) {
    case "ALL_BRANCHES": return null;
    case "SELECTED_BRANCHES": return context.scope.branchIds;
    case "ASSIGNED_BRANCH": return context.scope.branchId ? [context.scope.branchId] : [];
  }
}

export function canAccessBranch(context: AccessContext, branchId: string): boolean {
  const allowed = allowedBranchIds(context);
  return allowed === null || allowed.includes(branchId);
}

function parsePaise(value: string): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match || match[0] !== value) return null;

  return BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
}

interface PendingLoan {
  readonly branchId: string;
  readonly amount: string;
  readonly requiredApprovalLevel: number;
  readonly status: string;
}

export function canApproveLoan(context: AccessContext, loan: PendingLoan): boolean {
  if (!hasGrant(context, { module: "LOAN", action: "APPROVE" })
    || !canAccessBranch(context, loan.branchId)
    || loan.status !== "PENDING"
    || !Number.isSafeInteger(context.approvalLevel)
    || !Number.isSafeInteger(loan.requiredApprovalLevel)
    || loan.requiredApprovalLevel < 1
    || context.approvalLevel < loan.requiredApprovalLevel) {
    return false;
  }

  const amount = parsePaise(loan.amount);
  if (amount === null || amount <= 0n || context.approvalLimit === null) return false;

  const limit = parsePaise(context.approvalLimit);
  return limit !== null && amount <= limit;
}
