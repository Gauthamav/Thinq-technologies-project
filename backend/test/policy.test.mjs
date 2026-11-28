import assert from "node:assert/strict";
import test from "node:test";
import { permissionCatalogue } from "../dist/authorization/catalogue.js";
import {
  allowedBranchIds,
  canAccessBranch,
  canAdminister,
  canApproveLoan,
  hasGrant,
} from "../dist/authorization/policy.js";

const employee = {
  userStatus: "ACTIVE",
  roleStatus: "ACTIVE",
  systemKey: null,
  grants: [{ module: "CUSTOMER", action: "EDIT" }, { module: "LOAN", action: "APPROVE" }],
  scope: { mode: "ASSIGNED_BRANCH", branchId: "branch-a" },
  approvalLevel: 2,
  approvalLimit: "9007199254740992.01",
};
const loan = {
  branchId: "branch-a",
  amount: employee.approvalLimit,
  requiredApprovalLevel: 2,
  status: "PENDING",
};

test("the catalogue contains the 38 supported action pairs", () => {
  assert.equal(Object.values(permissionCatalogue).flat().length, 38);
  assert.equal(permissionCatalogue.CUSTOMER.includes("APPROVE"), false);
});

test("editing does not imply viewing and inactive identities cannot use grants", () => {
  const edit = { module: "CUSTOMER", action: "EDIT" };
  assert.equal(hasGrant(employee, edit), true);
  assert.equal(hasGrant(employee, { ...edit, action: "VIEW" }), false);
  assert.equal(hasGrant({ ...employee, roleStatus: "INACTIVE" }, edit), false);
  assert.equal(hasGrant({ ...employee, userStatus: "INACTIVE" }, edit), false);
});

test("branch access follows the current scope and denies missing assignments", () => {
  assert.equal(canAccessBranch(employee, "branch-b"), false);
  assert.deepEqual(allowedBranchIds({ ...employee, scope: { mode: "ASSIGNED_BRANCH", branchId: null } }), []);
  const selected = { ...employee, scope: { mode: "SELECTED_BRANCHES", branchIds: ["branch-b"] } };
  assert.equal(canAccessBranch(selected, "branch-b"), true);
  assert.equal(canAccessBranch(selected, "branch-a"), false);
  assert.equal(allowedBranchIds({ ...employee, scope: { mode: "ALL_BRANCHES" } }), null);
});

test("loan approval checks grant, branch, state, level and exact amount", () => {
  assert.equal(canApproveLoan(employee, loan), true);
  assert.equal(canApproveLoan(employee, { ...loan, amount: "9007199254740992.02" }), false);
  assert.equal(canApproveLoan(employee, { ...loan, branchId: "branch-b" }), false);
  assert.equal(canApproveLoan(employee, { ...loan, status: "APPROVED" }), false);
  assert.equal(canApproveLoan({ ...employee, approvalLevel: 1 }, loan), false);
  assert.equal(canApproveLoan({ ...employee, approvalLimit: null }, loan), false);
  const admin = { ...employee, systemKey: "SYSTEM_ADMIN", grants: [] };
  assert.equal(canAdminister(admin), true);
  assert.equal(canApproveLoan(admin, loan), false);
});
