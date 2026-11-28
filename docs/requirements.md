# Access Control (Roles & Permissions)
## Requirements and implementation scope

Version 1.0 | 28 November 2026 | Standalone mini ERP (Option B)

**Source:** Interviewer-provided `Task 1 - Access Control .pdf` (18 pages, sections 1–30 and Enterprise Recommendation).

**Status:** Scope and core stack agreed. Where the PDF is ambiguous or silent, the proposed implementation defaults are identified below; these are not interviewer instructions. No submission deadline has been supplied.

## 1. Purpose and objectives (PDD §§1–3)

Implement centralized Role-Based Access Control (RBAC) for a financial ERP. Roles are reusable job definitions; permissions specify actions on business modules. Access control determines module access, action access, branch access, approval authority and data visibility. Enforce least privilege, fine-grained permissions, easy maintenance, secure access, reusable role templates and scalability for future roles and workflow approvals. Every business module depends on this authorization layer.

## 2. Scope and dependencies (PDD §§4–5)

| Scope | Deliverable |
|---|---|
| Required Access Control | Role management, permission management, module and action access, branch scope assignment, approval levels and limits, activation/deactivation |
| Required supporting features | Search/filter/sort, export, reports, notification triggers, audit logs, business rules and security |
| Demo extension: Authentication (PDD-001) | Common email/password login, logout, current session; secure JWT cookie |
| Demo extension: User Management (PDD-003) | List/create employees, assign active role and branch, edit assignment/transfer and activate/deactivate employees with administrator safeguards |
| Demo extension: Branch Management (PDD-005) | List and create branches; minimal branch selection data |
| Demo extension: Employee workspace | Show authorized modules/actions and demonstrate protected operations on sample customer/loan records |
| Not in scope | Full customer, membership, savings, RD, loan, chitty or accounting systems; full branch/user/authentication PDDs; production financial approval workflow |

The original PDD explicitly excludes user creation, authentication, branch creation and customer management. The first three are intentionally added only as minimal supporting capabilities under Option B, not presented as requirements of the original module. Sample customer/loan endpoints demonstrate authorization, not full business modules.

## 3. Actors and business concepts (PDD §6)

- System Administrator: primary actor; protected role that manages roles and permissions.
- Example roles: Branch Manager, Cashier, Accountant, Collection Officer and Auditor. Custom roles are dynamically created; example role names and permission assignments are not mandatory fixed presets.
- User: employee account with a single role reference and an assigned branch where applicable. Store no duplicated permission list on a user. Multiple roles per user are deferred.
- Module: business area, e.g. Customers, Membership, Savings, Loan, Chitty.
- Permission: a specific module/action combination, e.g. CUSTOMER + CREATE or LOAN + APPROVE.
- Branch scope: Assigned Branch Only (employee's current branch), Selected Branches (explicit allowed IDs), All Branches.
- Approval level: numeric authority; the PDD illustrates Level 1 Cashier, Level 2 Branch Manager, Level 3 Head Office. These examples are not mandatory mappings. Approval limit: optional financial amount for future approvals.

## 4. Workflows and user stories (PDD §§7–8, 12)

**Source workflow:** Create Role → Assign Module Permissions → Assign Action Permissions → Configure Branch Scope → Configure Approval Level → Save Role → Assign Role to User (in User Management).

**Create role screen workflow:** Click Create Role → Enter Role Details → Select Modules → Assign Actions → Select Branch Scope → Configure Approval → Save → Role Ready.

| User story | Acceptance outcome |
|---|---|
| As a System Administrator, I want to create reusable roles, so that users can inherit permissions. | A valid new role is persisted with its selected permissions and settings. |
| As a System Administrator, I want to edit permissions, so that access can change without modifying users. | Existing user assignments remain unchanged; subsequent authorized requests evaluate the updated role. |
| As a System Administrator, I want to assign a role to a user, so that they receive the correct permissions. | The demo User Management module assigns an active role to an employee. |

**Standalone setup flow (extension):** Seed administrator and catalogue → common login → administrator role-list landing → create branches → create roles → create employees and assign roles/branches → employee login → employee workspace → test authorized and denied operations → administrator changes role → subsequent employee requests reflect changes.

## 5. Functional requirements (PDD §9)

| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR-001 | View Roles | List persisted roles and required metadata. |
| FR-002 | Create Role | Validate and atomically save unique role with at least one valid permission. |
| FR-003 | Edit Role | Load existing settings, save valid changes and audit them. |
| FR-004 | Activate Role | Enable eligible inactive role and audit/notify. |
| FR-005 | Deactivate Role | Disable eligible role, deny subsequent protected requests, protect administrator role. |
| FR-006 | Clone Role | Create a separate role with copied settings/permissions and new unique name; do not copy assigned users or protected administrator authority. |
| FR-007 | Assign Modules | Select available business modules and grant applicable actions. |
| FR-008 | Assign Permissions | Persist supported module/action grants. |
| FR-009 | Remove Permissions | Revoke grants while retaining at least one permission per role. |
| FR-010 | View Permission Matrix | Display available and granted actions by module. |
| FR-011 | Assigned Branch | Branch-scoped operations use employee's current assigned branch. |
| FR-012 | Multiple Branches | Allow only explicitly selected valid branch IDs. |
| FR-013 | All Branches | Allow all branches, still subject to action permissions. |
| FR-014 | Approval Level | Persist valid numeric level, default 0. |
| FR-015 | Approval Limit | Persist optional nonnegative numeric amount; expose to future approval workflows. |

## 6. Screens, navigation and fields (PDD §§10–15)

| ID | Screen | Required content |
|---|---|---|
| RBAC-001 | Role List | Search, Filter, Add Role, Export; Role Name, Description, Users Assigned, Status, Created Date, Actions; View, Edit, Clone, Activate, Deactivate |
| RBAC-002 | Create Role | General Information, Module Permissions, Branch Scope, Approval Settings, Status |
| RBAC-003 | Edit Role | Pre-populated reusable role form |
| RBAC-004 | Permission Matrix | Configure permissions for every module; select role to inspect or edit |
| RBAC-005 | Role Details | Role information, permissions, branch scope, approvals, status, assigned user count |
| RBAC-006 | Clone Role | Copy role configuration; new unique name; confirmation |

Navigation from PDF: Settings → Access Control → Roles / Permission Matrix / Approval Levels. Role form layout: Role Information → Permission Matrix → Branch Scope → Approval Settings (include Status). Proposed additional navigation: Reports, Audit Logs, Notifications, Branch Management, User Management and employee workspace. Approval Levels page will show role-level approval settings and link to role editing; no independent approval-workflow engine.

**Source inconsistency:** §10 calls RBAC-003 Edit Role and RBAC-004 Permission Matrix; §13 labels Permission Matrix RBAC-003. Use §10's IDs and retain both functions.

| Field | PDD definition | Implementation default / validation |
|---|---|---|
| Role Name | Text, required, unique, max 100 | Trim; case-insensitive unique index |
| Description | Textarea, optional, max 500 | Trim; empty allowed |
| Status | Active / Inactive | New roles default Active; protected administrator always active |
| Branch Scope | Dropdown: Assigned Branch, Selected Branches, All Branches | Default Assigned Branch; require nonempty valid branch IDs for Selected Branches; clear irrelevant selected IDs on scope change |
| Approval Level | Number, default 0 | Nonnegative integer; no invented upper cap |
| Approval Limit | Optional numeric, future approvals | Nonnegative monetary amount, null when unset; demo approval fails closed if unset |
| Permissions | Module/action matrix | At least one grant; only supported combinations |

## 7. Permission catalogue (PDD §16)

Preserve the PDF example matrix. ✓ = granted in example, × = supported but not granted in example, — = not applicable. It is not a required fixed role preset.

| Module | View | Create | Edit | Delete | Approve | Export |
|---|---|---|---|---|---|---|
| Dashboard | ✓ | — | — | — | — | — |
| Customers | ✓ | ✓ | ✓ | × | — | ✓ |
| Membership | ✓ | ✓ | ✓ | × | ✓ | ✓ |
| Savings | ✓ | ✓ | ✓ | × | ✓ | ✓ |
| RD | ✓ | ✓ | ✓ | × | ✓ | ✓ |
| Loan | ✓ | ✓ | ✓ | × | ✓ | ✓ |
| Chitty | ✓ | ✓ | ✓ | × | ✓ | ✓ |
| Reports | ✓ | — | — | — | — | ✓ |

Seed supported combinations (including ×). Administrators choose granted actions dynamically. Do not grant every action by default or allow invented modules. A module is accessible through granted actions; viewing its records specifically requires VIEW. The interpretation of module selection is a proposed implementation default because the PDD does not specify an independent module flag. No automatic grant of VIEW merely because another action is selected; design the interface to make this clear.

## 8. Business rules and administrator permissions (PDD §§17–18)

- Unique role names; at least one permission per role; inactive roles cannot be assigned.
- A role assigned to users cannot be deleted; System Administrator role cannot be deleted; permanent role deletion is not exposed, following the PDD's deactivation recommendation.
- At least one active System Administrator must always exist. Protect the system role from deactivation or removal of administrative authority; validate administrator-account changes concurrency-safely so the last active administrator is never lost.
- Only System Administrators create, edit, clone, activate and deactivate roles; only administrator may modify the matrix and approval settings in this demo. Proposed: administrative read/report/export/log routes also restricted to administrator.
- Prevent privilege escalation: administrator authority comes from protected system identity, never a client-provided name, arbitrary role field or cloned role.
- New sessions use latest permissions immediately. Proposed stronger rule: subsequent protected requests also use latest committed employee, role, permissions and branch data; no logout required for permission edits. Requests already authorized before revocation may require additional concurrency controls; do not claim instantaneous cancellation of in-flight requests.
- Deny by default. Validate actual target-record branch on backend; never rely only on client branch ID.

## 9. Search, reports, notifications and audit (PDD §§19–22)

| Area | Required behavior |
|---|---|
| Search | Role name |
| Filters | Status, branch scope |
| Sorting | Name, created date, user count; ascending/descending proposed |
| Reports | Role Summary, Permission Matrix, Role Assignment Report, Inactive Roles |
| Export | Role List export; proposed CSV for filtered roles and reports |
| Notification triggers | Role Created, Role Updated, Role Activated, Role Deactivated, Permission Changed |
| Audit events | Role Created, Role Updated, Permission Modified, Branch Scope Changed, Approval Level Changed |

Proposed defaults: paginate role/report lists; provide a simple in-app notifications list for administrators (no email/SMS integration, since channel and recipients are not specified); persistent audit events with actor, target, timestamp and before/after values; also audit role clone/status, approval-limit changes, and demo user assignments/branch transfers. Audit entries are not user-editable. Write role changes and associated records atomically where applicable. Reports and notifications must be implemented, not silently deferred.

## 10. API baseline and models (PDD §§23–25)

Preserve all eight specified endpoints; detailed contracts will be designed separately.

| Method | Endpoint |
|---|---|
| GET | /roles |
| GET | /roles/:id |
| POST | /roles |
| PUT | /roles/:id |
| PATCH | /roles/:id/status |
| POST | /roles/:id/clone |
| GET | /permissions |
| PUT | /roles/:id/permissions |

Source role request example:

```json
{"name":"Branch Manager","description":"Manages a branch","branchScope":"ASSIGNED_BRANCH","approvalLevel":2,"status":"ACTIVE"}
```

Source permission update example:

```json
{"permissions":[{"module":"CUSTOMER","actions":["VIEW","CREATE","EDIT"]},{"module":"LOAN","actions":["VIEW","APPROVE"]}]}
```

Source response example:

```json
{"success":true,"role":{}}
```

Proposed extension: creation request includes initial grants (required to satisfy minimum-one-permission rule atomically), selected branch IDs where relevant and optional approval limit; retain separate permission update API. Additional routes for demo auth/users/branches, current access, reports, audit, notifications and protected business examples will be specified during API design. Use a consistent JSON error envelope and appropriate HTTP statuses.

## 11. Data model baseline and enterprise recommendation (PDD §26 and final recommendation)

Required collections: `roles`, `permissions`, `role_permissions`. User authorization reference is `roleId` only; ordinary user identity and assigned `branchId` are still required by the separate user/branch modules. Resolve effective grants through role, not per-user copies or flat string permission lists. Preserve conceptual layers Role → Module → Actions and Data Scope; role also holds Approval Level. For the initial design, branch scope is role-wide per field/request model; the final recommendation's module-level data-scope diagram is ambiguous. Per-module branch scopes would require explicit extension/clarification, not silently assumed.

Demo collections: `users`, `branches`, sample records; supporting `audit_logs` and `notifications`. Detailed fields, indexes and relations are deferred to database design.

## 12. Security, errors and edge cases (PDD §§27–29)

Security: all protected operations enforce server-side checks; UI hiding is not security. Verify identity, account/role status, permission and branch scope wherever applicable; approval level/limit when the demo approval operation requires them. Global role-management routes use protected administrator authority. Audit changes; restrict high-privilege role modifications. Use password hashing, short-lived signed JWT in HttpOnly cookie, secure production cookie settings, CSRF protections for cookie-authenticated mutations, explicit CORS if needed, validation, rate limiting for login and no secret logging. MongoDB is the authorization source of truth; no Redis or WebSockets initially. Use primary reads for authorization; use atomic updates/transactions for consistent multi-collection role changes; fail closed on lookup failures.

| PDD error | Proposed handling |
|---|---|
| Duplicate role name | 409 conflict |
| Role not found | 404 |
| Permission not found | 400 for invalid grant in request; 404 for direct lookup if applicable |
| Cannot deactivate protected role | 409 |
| Cannot delete assigned role | No delete route; rule still preserved and documented |
| Invalid branch scope | 400 |
| Unauthenticated / unauthorized | 401 / 403 respectively |

| Edge case from PDD | Acceptance test |
|---|---|
| User logs in while role is modified | Subsequent protected requests resolve committed role data, not claims from login. |
| Role deactivated while users logged in | Next protected operation denied. |
| Permission removed during active session | Next relevant operation denied despite stale UI. |
| Employee transferred to another branch with same role | Assigned Branch access follows latest employee branch; old branch denied. |
| Last administrator modified/deactivated | Reject any change that leaves no active administrator, including concurrent attempts. |

Additional negative tests: invalid login, stale token, missing permissions, direct API access, cross-branch resource ID, invalid selected branch IDs, invalid approval level/limit, role name length and uniqueness, failed transaction, clone with no user assignments, non-admin role management attempts. Test using Postman; provide a collection and scenario checklist. Automated tests may be added but are not a user-agreed deliverable.

## 13. Future enhancements (PDD §30)

Retain in backlog, not current implementation: multiple roles per user; temporary role assignment; time-based permissions; IP-restricted roles; device-based access; maker-checker workflow configuration; custom permission groups; dynamic approval workflows.

## 14. Agreed technology and initial setup

- Frontend: React + Vite + TypeScript, Tailwind CSS only (no shadcn/ui), React Hook Form + Zod. React hooks and a shared API client initially; TanStack Query omitted (interpretation of user's statement).
- Backend: Node.js, Express, TypeScript; Zod server-side validation; JWT cookie authentication for demo.
- Database: MongoDB + Mongoose.
- Testing: Postman; README, setup and seed instructions. No mandatory Swagger, Redis, WebSockets or microservices.
- Initial data: protected System Administrator role and one active administrator account; pre-seeded permission catalogue; branches, other roles/employees, audit/notification data initially empty. Administrator can be organization-wide without an assigned branch. Use environment-provided initial password, hash it, seed idempotently; no hardcoded production credentials. Optionally provide a separate demo fixture for test records, not mandatory initial setup.

## 15. Non-functional requirements and completion criteria

Maintainable feature-based modular code, responsive accessible basic UI, validation on both layers, indexed search and paginated lists, predictable errors, secure defaults, auditable atomic mutations, documentation and reproducible local startup. No arbitrary performance SLA supplied. Use a MongoDB deployment supporting transactions if using separate role/permission/audit writes.

Deliver all FR-001–015, six named screens, all listed reports, notification triggers and audit events, eight source API endpoints, business/security rules and edge-case scenarios. Demonstrate complete Option B setup and role changes using Postman and UI. Record any unfinished feature explicitly in README; future enhancements remain outside current scope.

## 16. Traceability checklist

| Source section | Covered in this document |
|---|---|
| 1–3 Overview, purpose, objectives | §1 |
| 4–5 Scope, dependencies | §2 |
| 6 Business concepts | §3 |
| 7–8 Workflow, stories | §4 |
| 9 Functional requirements (all 15) | §5 |
| 10–11 Screens, navigation | §6 |
| 12 Workflow | §4 |
| 13–15 Screen specification, layout, fields | §6 |
| 16 Permission matrix | §7 |
| 17–18 Rules, user permissions | §8 |
| 19–22 Search, reports, notifications, audits | §9 |
| 23–25 Endpoints, request and response models | §10 |
| 26 Collections | §11 |
| 27–29 Security, errors, edge cases | §12 |
| 30 Future enhancements | §13 |
| Enterprise Recommendation | §11 |

Open assumptions to revisit during design: role-wide versus per-module scope, notification channel/recipients, exact semantics of approval levels and optional limits, separate module-access flag, currency representation, full external-module integration contracts and deadline. These details are not fully defined by the PDF. Defaults above allow implementation without blocking while preserving source requirements.
