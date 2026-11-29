# Access Control — API Design and Contracts
Version 1.1 | 29 November 2026 | Local implementation contract

Basis: interviewer PDD §§7–9, 13–29 and Enterprise Recommendation; requirements.md, system-design.md and database-design.md. Preserve all eight PDD endpoints and the grouped module/actions request format. Other routes and exact contracts below are proposed standalone mini ERP implementation decisions. Approval policy: null means not configured, deny financial approvals (chosen working assumption when proceeding; not prescribed by PDD).

## 1. API conventions

Base `/api/v1`; local example `http://localhost:5000/api/v1`. Production startup requires an explicit HTTPS `TRUSTED_ORIGIN`. JSON request/response except CSV. All IDs are ObjectId strings (24 hex characters); examples use valid-looking illustrative IDs. UTC ISO 8601 timestamps. Monetary values are decimal strings with at most two fractional digits, INR, exact Decimal128 comparisons; null allowed for role approvalLimit. Accept safe nonnegative JSON numeric limits from PDD example only if representable exactly, normalize to decimal string; prefer strings in clients. Reject negative, nonfinite, exponent-form and excessive-precision amounts; positive loan amounts. Never accept Mongo operators, unknown fields, internal counters, systemKey, passwordHash, arbitrary filters or actorId from client. JSON size limits and explicit field allowlists. Zod schemas for params, query, body; Mongoose constraints/unique indexes as defense in depth.

Success (single role, PDD compatible):
```json
{"success":true,"role":{"id":"64b000000000000000000001","name":"Cashier"}}
```
Other entities use named keys (`user`, `branch`, `loan`, `customer`); collections use `items` and `pagination` with `page`, `limit`, `total`, `totalPages`. Non-list results may use `data`. No passwordHash or internal coordination fields in responses. Error:
```json
{"success":false,"error":{"code":"PERMISSION_DENIED","message":"You do not have permission to perform this action.","requestId":"req-example"}}
```
For validation errors include optional `details` array of `{field,message}`. Every request has a generated request ID echoed in `X-Request-Id`; no stack traces or secrets in production errors. Mutations return 200 unless new resource (201), logout 200. Empty list is 200. No HTTP 200 for failed operations.

Pagination: page defaults 1, limit defaults 20, max 100; positive integers. Stable sorting with `_id` tiebreaker; reject unknown sort/filter values. Search trimmed, capped at 100 chars, escaped literal case-insensitive matching; never accept raw regex. CSV exports use same filters/sort across all matching records, with documented cap of 10,000 rows; reject oversized exports rather than silently truncating. Quote CSV values and neutralize formula-injection prefixes. CSV success `text/csv; charset=utf-8`, attachment filename, JSON errors before streaming.

## 2. Authentication and authorization

Same-origin browser deployment preferred (Vite proxy locally). JWT in `access_token` HttpOnly cookie; Secure in production, SameSite=Lax, Path=/, no broad Domain. Suggested expiration 1 hour, server verifies signature, algorithm, issuer, audience, subject and expiry. JWT contains identity and a unique session ID. Active sessions are stored server-side with an expiry and TTL index. Hash passwords with bcrypt; proposed cost 12, min 8 characters, max 72 UTF-8 bytes; don't trim passwords. Rate-limit login; generic invalid-credential response. Require exact trusted Origin for browser unsafe requests (POST/PUT/PATCH/DELETE), including login/logout, fail closed for missing or mismatched Origin; Postman explicitly sends configured Origin. Restrictive CORS if cross-origin is needed; no wildcard credentialed origins. GET routes have no side effects. No refresh token or public signup in v1. Logout deletes the server-side session and clears the cookie with matching attributes. A copied token from that session is rejected on its next request.

For protected request: authenticate token -> fetch current user/role/grants using a consistent committed primary-read view -> check user/role active -> enforce admin marker or explicit action -> validate applicable branch/resource and approval constraints -> execute service. Database errors fail closed (503 if unavailable); never grant default access. Admin-only operations require protected `SYSTEM_ADMIN` role identity, not a user-supplied role name. No automatic financial approval bypass. Branch predicates in DB queries, not client-only filtering. For object lookup use 404 for missing/out-of-scope objects to avoid revealing existence; action denial is 403. For explicit forbidden create/list branch filter return 403. No branch restriction for global admin configuration routes. Current access is fetched after permission changes even with the same JWT; protected writes recheck the active session, account, role, grants, and scope inside their transaction. UI refresh `/auth/me` on login/reload/focus/relevant 403; no infinite retries.

| Method/path | Access | Request | Response |
|---|---|---|---|
| POST /auth/login | Public, rate limited, Origin check | email, password | 200 + cookie, user/access context |
| GET /auth/me | Active authenticated user | none | 200 current user/access context |
| POST /auth/logout | Origin check; may clear expired cookie | none | 200 `{success:true}` and cleared cookie |

Login/me example response:
```json
{"success":true,"user":{"id":"64b000000000000000000002","name":"Rahul","email":"rahul@abc.example","status":"ACTIVE","roleId":"64b000000000000000000001","branchId":"64b000000000000000000003"},"access":{"roleName":"Cashier","isSystemAdmin":false,"branchScope":"ASSIGNED_BRANCH","allowedBranchIds":["64b000000000000000000003"],"approvalLevel":1,"approvalLimit":"50000.00","permissions":[{"module":"CUSTOMER","actions":["VIEW","CREATE","EDIT"]}]}}
```
For ALL_BRANCHES, `allowedBranchIds:null` denotes unrestricted branch predicate, never an empty array meaning all; ASSIGNED_BRANCH with no branch is empty and grants no branch data access. User status inactive or role inactive returns 403 for a valid token; invalid/missing token 401. Login with inactive account/role denied with generic 401 to avoid account disclosure. Admin dashboard role is derived server-side.

## 3. Core RBAC endpoints (PDD §23)

All eight endpoints admin-only. Paths shown relative to API base.

| Method/path | Request/query | Success |
|---|---|---|
| GET /roles | search, status, branchScope, sortBy=name/createdAt/userCount, sortOrder=asc/desc, page, limit | 200 items/pagination; default name asc |
| GET /roles/:id | ID | 200 role detail |
| POST /roles | role fields + permissions | 201 role detail |
| PUT /roles/:id | full editable role configuration + permissions + expectedRevision | 200 role detail |
| PATCH /roles/:id/status | status, expectedRevision | 200 role detail |
| POST /roles/:id/clone | name, optional description, optional status (default INACTIVE), expectedRevision of source | 201 new role detail |
| GET /permissions | no query; full catalogue | 200 items grouped by module |
| PUT /roles/:id/permissions | permissions, expectedRevision | 200 role detail |

### 3.1 Create role
POST /roles
```json
{
  "name":"Cashier",
  "description":"Handles daily transactions",
  "branchScope":"ASSIGNED_BRANCH",
  "selectedBranchIds":[],
  "approvalLevel":1,
  "approvalLimit":"50000.00",
  "status":"ACTIVE",
  "permissions":[
    {"module":"DASHBOARD","actions":["VIEW"]},
    {"module":"CUSTOMER","actions":["VIEW","CREATE","EDIT"]},
    {"module":"LOAN","actions":["VIEW","APPROVE"]}
  ]
}
```
Name trim required max 100, case-insensitive unique nameKey. Description optional max 500 default empty. Defaults scope ASSIGNED_BRANCH, selectedBranchIds [], level 0, limit null, status ACTIVE. Selected branch scope requires distinct valid active IDs (at least one); other scopes require empty selected IDs. Nonnegative safe integer level. Grant list must be nonempty; each module unique, actions nonempty and distinct; all pairs in seeded 38-item catalogue. Module access derived from any granted action; VIEW not implied. Grant arrays store resolved catalogue IDs, not trusting arbitrary permission IDs. Initial permissions are a required extension of PDD's role request to satisfy its minimum-one-grant rule atomically.

Response 201 (detail shape reused by mutations and GET detail):
```json
{"success":true,"role":{"id":"64b000000000000000000001","name":"Cashier","description":"Handles daily transactions","status":"ACTIVE","isProtected":false,"branchScope":"ASSIGNED_BRANCH","selectedBranchIds":[],"approvalLevel":1,"approvalLimit":"50000.00","revision":0,"userCount":0,"permissions":[{"module":"DASHBOARD","actions":["VIEW"]},{"module":"CUSTOMER","actions":["VIEW","CREATE","EDIT"]},{"module":"LOAN","actions":["VIEW","APPROVE"]}],"createdAt":"2026-11-28T10:00:00Z","updatedAt":"2026-11-28T10:00:00Z"}}
```
Use transaction for role + grant document + audit and notifications. Duplicate normalized name returns 409 (including unique-index race). No partial role creation.

### 3.2 List and detail
GET /roles?search=cash&status=ACTIVE&branchScope=ASSIGNED_BRANCH&sortBy=userCount&sortOrder=desc&page=1&limit=20. List items contain role metadata as above minus permissions (detail loads full grants); userCount derived from all assigned accounts including inactive. Derive count before sorting/paginating when sorting by userCount. `GET /roles/:id` includes full grants and revision. 404 ROLE_NOT_FOUND for absent ID, 400 for malformed ID. No separate role deletion endpoint.

### 3.3 Edit role
PUT /roles/:id is a full replacement of editable form fields and grants, with `expectedRevision` from last read. Body same as create, but all editable fields required including explicit null limit, selectedBranchIds and status, plus expectedRevision. If status changed, coordinate same rules as status endpoint; emit appropriate events. Protected admin configuration read-only; reject edits with 409 PROTECTED_ROLE. Revision check + transaction prevents silent overwrites. Stale revision 409 REVISION_CONFLICT, reload details and review changes. No-op with current revision returns unchanged role and no change events. PUT permission endpoint is an alternative for a dedicated matrix page, not a second write required after the full edit.

### 3.4 Activate/deactivate
PATCH /roles/:id/status
```json
{"status":"INACTIVE","expectedRevision":0}
```
No permanent deletion. Deactivated role retains existing users/grants; new assignments forbidden, subsequent protected access denied. Re-activation restores existing grants for active employees. Protect system role. No-op status update with current revision returns unchanged. Use assignmentFence coordination in DB with concurrent user assignments. Changes increment revision, audit and notify.

### 3.5 Clone role
POST /roles/:id/clone
```json
{"name":"Senior Cashier","expectedRevision":1}
```
Copy current source permissions, scope, selected branches, approval settings and description unless overridden. New role defaults INACTIVE for review; optional ACTIVE accepted. No user assignments, no systemKey, new ObjectId and revision 0. Source can be inactive or protected; cloning protected role creates ordinary role with business grants only. Validate branch references and unique name; transaction includes audit/notification. Use consistent source snapshot and expectedRevision. 201.

### 3.6 Permission catalogue and matrix
GET /permissions returns all supported module/actions (not just granted actions) e.g. `{"success":true,"items":[{"module":"DASHBOARD","actions":["VIEW"]},{"module":"CUSTOMER","actions":["VIEW","CREATE","EDIT","DELETE","EXPORT"]}]}`; actual response includes all eight modules, 38 pairs. No custom catalogue creation route. Matrix uses catalogue plus role detail; absent grant = false, unsupported pair = not applicable. Full cross-role matrix via report endpoint.

PUT /roles/:id/permissions replaces entire grant set (not additive merge):
```json
{"expectedRevision":1,"permissions":[{"module":"CUSTOMER","actions":["VIEW","CREATE"]},{"module":"DASHBOARD","actions":["VIEW"]}]}
```
Omitted old grants are removed. Reject empty set, unknown pairs, duplicates, protected role edits, stale revision. Transaction updates mapping diff and revision, records before/after audit and notification. No user documents need updates. Response 200 role detail.

## 4. Supporting Branch and User Management (outside PDD core)

Admin-only; minimal endpoints, no branch lifecycle/delete or public account signup.

| Method/path | Request/query | Success |
|---|---|---|
| GET /branches | search, page, limit | 200 items/pagination |
| POST /branches | name, code | 201 branch |
| GET /users | search, roleId, branchId, status, page, limit | 200 items/pagination |
| GET /users/:id | ID | 200 user |
| POST /users | name, email, password, roleId, branchId | 201 user |
| PATCH /users/:id/assignment | roleId, branchId | 200 user |
| PATCH /users/:id/status | status | 200 user |

Create branch `{ "name":"Kochi", "code":"KCH" }`; trim name max 100, uppercase unique code max 20, status always ACTIVE. Create user:
```json
{"name":"Rahul","email":"rahul@abc.example","password":"example-password","roleId":"64b000000000000000000001","branchId":"64b000000000000000000003"}
```
Validate normalized unique email <=254, trimmed name <=100, password policy, existing active role and branch. `branchId:null` allowed only for protected admin; ordinary users require branch. Status initially ACTIVE. User response never exposes password/hash; includes id/name/email/roleId/roleName/branchId/branchName/status/timestamps. Assignment PATCH requires both roleId and branchId; current role remains only if valid active role (including transfer); no assigning inactive role. Status change allows reactivation only when assigned role and required branch are active. Deactivation revokes all account sessions in the same transaction. A reactivated employee must sign in again. User reassignment and status mutations that could reduce active administrators take ADMIN_INVARIANT shared transaction guard, verify at least one active administrator after intended mutation; protect role independently. Coordinate assignment and role status with assignmentFence and deterministic lock order, retry transient conflicts. Log branch created, user created, assignment/branch/status changes (without password/hash). Admin can view assigned users from role detail via GET /users?roleId=... . No delegated branch-manager admin. Login uses current assignments, no separate per-role login.

## 5. Reports, export, approval settings, audit and notifications

Admin-only. Reports derived from live collections, no report collection. All list results use pagination, consistent filters and stable sorting. For UI approval-level list, reuse roles and role edit; no separate workflow configuration collection.

| Method/path | Query/behavior | Success |
|---|---|---|
| GET /reports/role-summary | role list filters/sort/page/limit; include role attributes and assigned count | 200 items/pagination |
| GET /reports/permission-matrix | roleId optional, module optional, page/limit (roles paginated) | 200 items (roleId/name/grants), catalogue, pagination |
| GET /reports/role-assignments | roleId, branchId, status, search, page/limit | 200 items (employee, role, branch, status), pagination |
| GET /reports/inactive-roles | search, branchScope, sortBy/sortOrder, page/limit; forced INACTIVE | 200 items/pagination |
| GET /reports/:reportType/export | allowlisted role-summary/permission-matrix/role-assignments/inactive-roles; same filters/sort; no paging | 200 CSV |
| GET /audit-logs | targetType, targetId, actorId, eventType, from/to ISO dates, page/limit; newest first | 200 items/pagination |
| GET /notifications | eventType, targetRoleId, page/limit; newest first | 200 items/pagination |

Role List Export uses role-summary CSV. Matrix CSV rows role/module/action/granted; applicable pairs only. Audit item includes id, actorId, actorSnapshot, eventType, targetType/id, before/after, requestId, createdAt. No update/delete routes. Notification item includes id, eventType, targetRoleId, actorId, message, requestId, createdAt; shared admin feed, no misleading shared unread flag. Role mutations atomically persist events:

| Operation | Audit | Notification |
|---|---|---|
| Create | ROLE_CREATED | ROLE_CREATED |
| Clone | ROLE_CLONED and ROLE_CREATED | ROLE_CREATED |
| Edit | ROLE_UPDATED plus relevant PERMISSION_MODIFIED, BRANCH_SCOPE_CHANGED, APPROVAL_LEVEL_CHANGED, APPROVAL_LIMIT_CHANGED, status event | ROLE_UPDATED plus relevant PERMISSION_CHANGED/status event |
| Replace permissions | PERMISSION_MODIFIED | PERMISSION_CHANGED |
| Status change | ROLE_ACTIVATED / ROLE_DEACTIVATED | same |

Emit only actual changes; correlation requestId shared; do not emit on failed/no-op writes. PDD requires role created/updated, permission modified, branch scope changed, approval level changed audit and five notification triggers. Additional event names are implementation decisions.

## 6. Demo protected business operations (not full ERP)

These endpoints demonstrate security; no real financial transactions. System administrator may use these only under same business-action/branch/approval checks. Seed optional sample records after branches exist; create endpoints can build fixtures via Postman. Business modules without sample routes are catalogue/UI only.

| Method/path | Grant | Request/query | Success |
|---|---|---|---|
| GET /customers | CUSTOMER/VIEW | branchId optional, search, page/limit | 200 scoped items |
| GET /customers/:id | CUSTOMER/VIEW | ID | 200 customer |
| POST /customers | CUSTOMER/CREATE | name, optional email, branchId | 201 customer |
| PUT /customers/:id | CUSTOMER/EDIT | name, optional email; no branch change | 200 customer |
| DELETE /customers/:id | CUSTOMER/DELETE | ID | 200 success; soft delete |
| GET /loans | LOAN/VIEW | branchId optional, status, page/limit | 200 scoped items |
| GET /loans/:id | LOAN/VIEW | ID | 200 loan |
| POST /loans/:id/approve | LOAN/APPROVE | no body/empty object | 200 loan |

Admin-only test-fixture creation command (seed script, not public route) creates loans with existing nondeleted customer, matching branchId, positive Decimal128 amount, positive requiredApprovalLevel and PENDING status. This avoids letting employees choose required authority. Optional future LOAN/CREATE route would require server-derived policy. No full customer or loan lifecycle. Soft-deleted customer excluded from queries; retain historical loans, do not allow new fixtures for deleted customer; approval denies if applicant deleted. Coordinate fixture creation/deletion if run concurrently. Delete is logical, not physical. Customer names max 100, optional email valid; updates cannot move branches. Audit demo mutations without sensitive customer content beyond necessary IDs/changed fields.

Loan response example: `{"success":true,"loan":{"id":"64b000000000000000000004","customerId":"64b000000000000000000005","branchId":"64b000000000000000000003","amount":"40000.00","requiredApprovalLevel":1,"status":"APPROVED","approvedBy":"64b000000000000000000002","approvedAt":"2026-11-28T10:05:00Z"}}`.
Approval uses persisted branch, amount, required level and PENDING status; require grant, permitted branch, active role/account, level >= requiredApprovalLevel and >0, non-null cap >= amount. Null or zero cap denies positive amount. Use conditional pending update (prevent duplicate approvals); 409 LOAN_ALREADY_PROCESSED if already approved; 403 APPROVAL_LEVEL_INSUFFICIENT/APPROVAL_LIMIT_EXCEEDED/APPROVAL_LIMIT_NOT_CONFIGURED as applicable. No multi-stage workflow, money movement or override. Sample role values and limits are not PDD-mandated.

## 7. Error catalogue

| HTTP | Code examples | Meaning |
|---|---|---|
| 400 | VALIDATION_ERROR, INVALID_BRANCH_SCOPE, INVALID_BRANCH, MINIMUM_PERMISSION_REQUIRED, INVALID_PERMISSION_COMBINATION | Invalid inputs/references; malformed IDs |
| 401 | INVALID_CREDENTIALS, AUTH_REQUIRED, INVALID_TOKEN | Login/identity failure |
| 403 | ADMIN_REQUIRED, PERMISSION_DENIED, ACCOUNT_INACTIVE, ROLE_INACTIVE, BRANCH_ACCESS_DENIED, CSRF_DENIED, APPROVAL_LEVEL_INSUFFICIENT, APPROVAL_LIMIT_EXCEEDED, APPROVAL_LIMIT_NOT_CONFIGURED | Authentication valid but denied (or CSRF) |
| 404 | ROLE_NOT_FOUND, PERMISSION_NOT_FOUND, USER_NOT_FOUND, RESOURCE_NOT_FOUND | Missing resource; scoped objects concealed; unknown catalogue pair may use PERMISSION_NOT_FOUND |
| 409 | DUPLICATE_ROLE_NAME, DUPLICATE_EMAIL, DUPLICATE_BRANCH_CODE, PROTECTED_ROLE, LAST_ACTIVE_ADMIN, ROLE_INACTIVE_ASSIGNMENT, REVISION_CONFLICT, LOAN_ALREADY_PROCESSED | Business conflict |
| 413 | REQUEST_TOO_LARGE | Body size limit |
| 429 | RATE_LIMITED | Login throttling |
| 500 | INTERNAL_ERROR | Unexpected failure |
| 503 | AUTHORIZATION_UNAVAILABLE, DATABASE_UNAVAILABLE | Dependency failure, fail closed |

PDD deletion errors: no DELETE /roles route exposed; unknown route 404, or 405 if method-aware router. Thus assigned/protected roles cannot be deleted. If deletion is later introduced, explicit conflict CANNOT_DELETE_ASSIGNED_ROLE and protected-role check required. Oversized CSV returns 400 EXPORT_LIMIT_EXCEEDED. Unknown route 404. Distinguish unsupported module/action from absent catalogue record consistently in implementation; use 400 INVALID_PERMISSION_COMBINATION for unsupported pair, 404 PERMISSION_NOT_FOUND for missing referenced catalogue record. No secret or internal DB errors exposed.

## 8. Middleware and service boundaries

```mermaid
flowchart TD
  A[Request ID, body size and Origin policy] --> B[JWT authentication]
  B --> C[Resolve current access from primary]
  C --> D{Admin or required action?}
  D -- No --> E[403]
  D -- Yes --> F[Validate params/query/body]
  F --> G[Resolve target with branch predicate]
  G --> H[Check applicable financial authority]
  H --> I[Controller/service with transaction or scoped conditional write]
  I --> J[Response]
```
Auth routes have separate public pipeline. Access context is request-local only. All role mutations atomic with event persistence; consistent role/grant reads via snapshot or equivalent, primary read preference. `expectedRevision` checks protect config changes; transaction write fences coordinate assignment/status and admin invariant. Never use UI permissions as authority. Protected writes share transaction write conflicts with session revocation, account changes, and role updates. A write ordered after revocation uses the new authority. A write ordered before revocation may complete. Use exact decimal comparisons (e.g. convert valid decimal strings to integer paise using BigInt internally). No external services required.

## 9. Postman test sequence and acceptance criteria

Use separate cookie contexts (separate Postman sessions or capture and explicitly manage cookies without sharing tokens); configure baseUrl, trustedOrigin, roleId, branchKochiId, branchKannurId, userId, customerId, loanId, expectedRevision. Keep real secrets outside exported environment. Send Origin on unsafe requests. Check status, success/error code, persisted state and audit/notification side effects.

1. Seed administrator/catalogue; login and GET /auth/me; verify 38 catalogue pairs and protected role.
2. Create Kochi and Kannur, create Cashier with nonempty grants; inspect role detail and list search/status/scope/sort/count.
3. Test duplicate name incl. case/space, invalid scope, missing branches, unsupported grant, empty grants, role name/description bounds, negative/invalid approval values. Confirm no partial writes or events.
4. Clone role with unique name, verify inactive default, new ID, copied settings, zero users and no system marker. Test duplicate clone name and stale revisions.
5. Create Rahul in Kochi, log in, verify only assigned branch data. Use both direct resource IDs and list filter; deny forbidden action even if manually called. Repeat selected/all scopes. Test VIEW not implied by EDIT.
6. With same employee cookie, admin removes EDIT; next PUT customer 403. Remove final grant rejected. Deactivate role; employee next request 403; new assignment rejected. Reactivate and check restored grants. Transfer employee to Kannur and confirm prior branch denied.
7. Test approval at/below limit, over cap, insufficient level, no grant, wrong branch, null/zero cap, repeated approval, attempted amount override. Use seed fixtures with separate pending records.
8. Try non-admin calls to all administrative endpoints; protect system role and last active admin. Simultaneously attempt conflicting role edits and last-admin changes in separate clients; verify no lockout and expected conflicts. Test assignment versus role deactivation race.
9. Check four reports, CSV filters and formula escaping, all required events, no password/hash/token leakage, no-op/rollback logs absent. Test invalid/missing/expired token, wrong Origin, logout, login rate limit, DB failure (controlled local test). No role deletion API.
10. UI integration checks: login route, create/edit/clone/details/matrix, Approval Levels navigation, branch/user pages, employee preview, empty/error/loading states and stale permission refresh.

The [Postman collection](../postman/collection.json) and [environment template](../postman/environment.example.json) cover the main workflow. The README describes how to run the automated acceptance checks against an isolated MongoDB database.

## 10. Traceability and scope notes

PDD §§7–9 role workflow + FR-001–015: §§3–4; §§10–16 screens/fields/matrix: §§3,5; §§17–18 business rules and admin: §§2–4,7–8; §§19–22 search/reports/events: §§1,3,5; §§23–25 all eight routes and grouped body/role response: §§1,3; §26 normalized collections: §3 and database-design.md; §§27–29 security/errors/edge cases: §§2,6–9. §30 future features not implemented. PDD branch scope is role-wide in request model, enterprise diagram suggests module scope; v1 follows role-wide choice. Separate dependency PDDs not supplied. Email/password, API version, cookie security, exact response/error shapes, revision, CSV, notifications, demo routes and approval policy are additional design decisions. No complete external ERP modules, maker-checker, multiple roles, temporary roles or dynamic approval workflows. The [README](../README.md) lists implemented frontend routes and startup commands.
