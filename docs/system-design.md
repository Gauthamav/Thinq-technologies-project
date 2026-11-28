# Access Control (Roles & Permissions)
## High-Level System Design (HLD)

Version 1.0 | 28 November 2026 | Standalone mini ERP

**Basis:** Interviewer-provided `Task 1 - Access Control .pdf` (18 pages), `requirements.md` v1.0, and the agreed centralized administrator model. This document specifies architecture, not implemented code. Detailed schemas, API contracts and screen specifications follow in separate documents.

## 1. Architecture goals and scope

Build a modular monolith with one React frontend, one Express backend and one MongoDB database. The Access Control module is the core product; authentication (PDD-001), user management (PDD-003) and branch management (PDD-005) are minimal standalone supporting modules, explicitly outside the original PDD scope (§§4–5). Customer and loan records are demonstration fixtures only, not full financial modules.

**Agreed authority:** System Administrator alone creates branches, creates/manages employee accounts, assigns roles and branches, and manages roles and permissions. The PDD explicitly describes administrator role assignment (§8) and role management (§18); administrator-only employee and branch creation is our standalone design decision. No delegation to branch managers.

Goals: centralized authorization, least privilege, reusable dynamic roles, fine-grained access, branch isolation, configurable approval authority, auditability, maintainability and demonstrable correctness. No microservices, Redis, WebSockets, Redux, TanStack Query or shadcn/ui initially. No full workflow engine or multiple roles per user.

## 2. Technology and deployment topology

| Layer | Technology / choice |
|---|---|
| Browser UI | React, Vite, TypeScript, Tailwind CSS |
| Navigation | React Router |
| Forms / validation | React Hook Form + Zod; server-side Zod validation |
| Client state | React hooks and Context for current session; shared HTTP client |
| API | Node.js, Express, TypeScript; REST/JSON |
| Persistence | MongoDB, Mongoose; replica set or Atlas deployment supporting transactions |
| Authentication | Password hashes (bcrypt or Argon2id); signed short-lived JWT in HttpOnly cookie |
| Authorization | Resolve current identity, role, grants and scope from DB; deny by default |
| Verification | Postman collection and scenario checklist; optional automated tests |
| Source control | Single Git repository; frontend and backend packages |

Prefer same-origin production deployment: reverse proxy serves the frontend and forwards `/api/*` to Express. During local development use a Vite proxy to the backend. HTTPS in production; MongoDB accessible only to the backend. The PDD endpoints are relative to the API base (e.g. `/api/roles`). Hosting provider is not decided; this topology is a recommendation, not a requirement.

```mermaid
flowchart TD
    A[System Administrator] --> F[React SPA]
    E[Employee] --> F
    F <-->|HTTPS REST JSON + cookie| B[Express API]
    B --> M[Authentication and authorization middleware]
    M --> S[Business modules and services]
    S --> D[(MongoDB)]
    S --> L[Audit and notification services]
    L --> D
```

## 3. Components and module boundaries

| Component | Responsibility | Depends on |
|---|---|---|
| Auth | Common login/logout/current session; verify password and issue token | Users, authorization |
| Users | List/create/update employees, assign one active role and branch, transfer and deactivate | Roles, branches, admin guard |
| Branches | List/create branches and provide branch options | Admin guard |
| Roles | List, details, create, edit, clone, activate/deactivate | Permissions, branches, audit, notifications |
| Permissions | Seed/read supported module-action catalogue; update role grants | Roles, audit, notifications |
| Authorization | Resolve access context, check role status, action, branch and approval constraints | Users, roles, role_permissions, permissions |
| Approvals | Manage role approval settings through role service; evaluate demo approvals | Authorization, roles |
| Reports | Role summary, permission matrix, role assignments, inactive roles; CSV export | Roles, grants, users |
| Audit logs | Persist immutable records of administrative mutations | Actor and target IDs; mutation transaction |
| Notifications | Persist in-app administrative events | Role mutation transaction |
| Demo operations | Sample customers and loans for authorization testing | Authorization, branches |

No circular dependency between HTTP controllers: controllers call services; shared authorization policy functions consume a resolved access context; role service owns writes to role settings and grant mappings. Approvals need not be an independent database entity for v1. Reports are derived from current records, not separate stored copies. All modules share the same database but use explicit service boundaries. No internal network calls between modules.

## 4. Conceptual data relationships

```mermaid
erDiagram
    ROLES ||--o{ USERS : assigned_to
    BRANCHES o|--o{ USERS : assigned_branch
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : references
    BRANCHES ||--o{ CUSTOMERS : contains
    BRANCHES ||--o{ LOANS : contains
    ROLES ||--o{ AUDIT_LOGS : target_role
```

Core collections from PDD §26: `roles`, `permissions`, `role_permissions`. User stores a single roleId, not a duplicated permission list. Ordinary employee account has its assigned branchId. Role contains scope mode and, where applicable, selected branch IDs, numeric approval level (default 0), optional approval limit and status. A protected stable system identity identifies the System Administrator role; a display name is not an authority check. A cloned role never inherits system administrator identity.

Supporting collections: `users`, `branches`, `audit_logs`, `notifications`, `customers` and `loans` (demo). Audit records retain actor and target references/snapshots. Notifications can use one event record visible to administrators; per-user read receipts are optional and not required in v1. Detailed schema and index definitions are deferred. An internal coordination record or equivalent shared write guard will be needed for concurrency-safe administrator invariants (see §9).

## 5. Initial setup and common login

### 5.1 Seed process

Run an explicit idempotent setup script before first use. Seed the valid module/action catalogue from the PDD matrix (dash = unsupported, cross = valid but not granted in that example). Seed protected System Administrator role with administrative authority and catalogue grants. Seed one active administrator account with environment-provided email and password, storing only the password hash; do not overwrite credentials on later runs. The administrator is organization-wide and may have no assigned branch. All other roles, branches, employees, notifications and audit records begin empty. Sample business records may be loaded separately after branches exist.

### 5.2 Login sequence

```mermaid
sequenceDiagram
    actor U as Employee or Admin
    participant F as React
    participant B as Express
    participant D as MongoDB
    U->>F: Enter email and password
    F->>B: POST /auth/login
    B->>D: Find user by normalized email
    D-->>B: Account and password hash
    B->>B: Verify password and active account
    B->>D: Resolve role, status and grants
    D-->>B: Current access context
    B-->>F: 200 + HttpOnly JWT cookie + safe user/access data
    F-->>U: Admin Roles page or employee workspace
```

No role selector or public registration. The backend derives the identity and role from stored assignments. Invalid credentials return a generic 401; inactive account/role denied. JWT contains subject (user ID), expiry and appropriate issuer/audience, not permission grants. On reload, fetch current session through an authenticated endpoint (proposed `/auth/me`). Logout clears the cookie; short token expiry limits replay, but clearing a cookie alone does not revoke stolen tokens. Server-side token revocation can be added if required. Cookie-based mutation routes need CSRF protection; cookie flags and origin policy are described below.

## 6. Main administrator journey

```mermaid
flowchart TD
    A[Seed administrator and catalogue] --> B[Common login]
    B --> C[Admin role list]
    C --> D[Branch Management: create Kochi and Kannur]
    D --> E[Access Control: create Cashier role]
    E --> F[Set module/action grants]
    F --> G[Configure branch scope and approval settings]
    G --> H[Save role atomically]
    H --> I[User Management: create Rahul]
    I --> J[Assign Cashier role and Kochi branch]
    J --> K[Employee login]
    K --> L[Employee workspace and protected demo operations]
```

Branches are created before employees need a branch and before configuring Selected Branches. Creating an Assigned Branch role itself does not require selecting a branch. Employee creation requires a valid active role and valid branch, except protected organization-wide administrator accounts. Administrators may perform tasks in a different order where dependencies permit. After login, the recommended landing route is Roles, with Branches and Users available in the sidebar. The original ERP landing screen is not specified.

### Role creation and change flow

1. React loads the permission catalogue and branch options; administrator enters role details and selects supported grants.
2. Submit validated settings and initial grants together. Preserve PDD `POST /roles`; extend its body to include grants so the at-least-one-permission rule holds immediately.
3. Backend authenticates and checks protected administrator authority; validates unique normalized name, fields, scope IDs, grant combinations, approval fields and administrator invariants.
4. Within a transaction save role and mappings, append required audit event(s) and in-app notification event(s). Commit or roll back as a unit.
5. Return safe role representation; refresh list and details. Editing follows the same model; preserve separate `PUT /roles/:id/permissions` for permission replacement. Clone copies settings and grants to a unique new ordinary role, not users or system authority. Status change uses PATCH; no permanent delete endpoint.

## 7. Authorization engine (core design)

```mermaid
flowchart TD
    R[Protected request] --> T{Valid token?}
    T -- No --> X[401]
    T -- Yes --> U[Fetch current user and role]
    U --> V{User and role active?}
    V -- No --> Y[403]
    V -- Yes --> P[Resolve current grants and branch scope]
    P --> Q{Administrator route or business route?}
    Q -- Admin --> A{Protected admin identity?}
    Q -- Business --> G{Required module and action granted?}
    A -- No --> Y
    A -- Yes --> H[Validate request and applicable constraints]
    G -- No --> Y
    G -- Yes --> S{Actual record / query within branch scope?}
    S -- No --> Y
    S -- Yes --> L{Approval authority satisfied if applicable?}
    L -- No --> Y
    L -- Yes --> H
    H --> C[Execute service and return result]
```

Request flow: parse and validate parameters/body before using them in lookups; authenticate before protected data access. Resolve access once per request and attach an immutable server-side context. Middleware and services must never trust a role, permission, branch assignment, amount or administrator flag supplied by the client. Database failures fail closed (appropriate server error, no execution). Use current primary DB reads and a consistent view of related role/grant records (e.g. snapshot transaction for multi-read resolution). Never cache authority across requests in v1. Global settings/admin routes use protected administrator identity and have no branch-record filter unless relevant.

### 7.1 Module and action

A permission is a supported pair, e.g. `{module: "CUSTOMER", action: "EDIT"}`. Deny if the pair is not granted. Module visibility can be derived from grants, but an actual list/detail operation specifically requires VIEW. No implicit grant of VIEW or any other action. No hardcoded role names for normal business access; roles are dynamic. Catalogue is developer-seeded, not a role creation input capable of inventing new business functionality.

### 7.2 Branch scope

| Mode | Allowed branch set |
|---|---|
| ASSIGNED_BRANCH | Current employee branch; deny branch data if no assignment |
| SELECTED_BRANCHES | Explicit role-selected valid branch IDs |
| ALL_BRANCHES | All branches, subject to other checks |

For list/export operations add the branch predicate to the database query. For reads/updates/deletes by ID use actual persisted branch (prefer scoped lookup and conditional mutation); a guessed ID cannot bypass access. For create, validate the requested target branch. Prevent unauthorized branch reassignment; validate both source and destination if an operation supports a move. Branch scope is role-wide in v1, in line with the PDD request model; the final PDD recommendation also depicts module data scope, so per-module scope remains a documented ambiguity and future extension pending clarification.

### 7.3 Approval level and limit

Role settings persist numeric level (default 0) and optional amount. For the demo loan approval operation require LOAN/APPROVE, branch access, positive approval level meeting the sample loan's required level, and amount within configured limit if present. Use the stored loan amount and status, not a value provided in the approval request. Demo policy: missing limit does not impose an amount cap; level and explicit permission still required. This is an illustrative policy only; production financial policy must clarify null limits, thresholds and workflows before use. No actual funds movement or multi-step approval engine. Level numbers and example limits are not mandatory mappings in the PDD.

### 7.4 Permission changes during an active session

```mermaid
sequenceDiagram
    actor A as Admin
    actor E as Employee
    participant B as Express
    participant D as MongoDB
    A->>B: Remove CUSTOMER EDIT grant
    B->>D: Transaction: grants + audit + notification
    D-->>B: Committed
    B-->>A: Success
    E->>B: Edit customer with existing cookie
    B->>D: Read current role and grants
    D-->>B: EDIT not granted
    B-->>E: 403 Forbidden
```

Permission changes are visible to subsequent requests resolving access after the commit; no re-login required. The same mechanism handles role deactivation, employee deactivation, role reassignment and branch transfer. Frontend refreshes its access display at login, reload, focus and on relevant 403 responses. The backend is authoritative even while UI is stale. A request already authorized before a revocation may still complete; stronger in-flight revocation would require coordinated authorization/write concurrency control and is not promised in this version.

## 8. API and UI boundaries

Retain all eight PDD endpoints under the chosen API base:

| Method | Path | Owner |
|---|---|---|
| GET | /roles | Roles |
| GET | /roles/:id | Roles |
| POST | /roles | Roles |
| PUT | /roles/:id | Roles |
| PATCH | /roles/:id/status | Roles |
| POST | /roles/:id/clone | Roles |
| GET | /permissions | Permissions |
| PUT | /roles/:id/permissions | Permissions |

Additional supporting endpoints will be defined in API design: auth, branches, users, reports, audit, notifications and demo customer/loan operations. Consistent JSON envelopes; 401 for invalid identity, 403 for denied authorization, 400 for validation, 404 for missing resources, 409 for uniqueness/protected-role conflicts and 5xx for unexpected failures. Scoped object lookups can return 404 to avoid revealing out-of-scope records; document the selected behavior in API contracts.

Frontend workspaces: common login; admin Role List, Create Role, Edit Role, Permission Matrix, Role Details, Clone Role (six PDD views); Approval Levels navigation; basic branches/users screens; reports, audit and notifications; employee workspace with access-aware module display and protected demo actions. Admin routes are guarded for usability, not security. The backend enforces authority independently. Show loading, empty, error and validation states. Resolve the source's conflicting RBAC-003 label by using the six-screen list in §10; exact routes and layouts follow in frontend design.

## 9. Integrity, security and concurrency

- Role name: normalize and enforce unique database index; enforce length and nonempty grant set. Permission pair and role/permission mapping unique indexes. Validate selected branch IDs. Do not expose delete role endpoint; protected system role cannot be deactivated, deleted or stripped of its administrator identity/authority. Inactive roles cannot be assigned.
- Last active administrator: all mutations that could reduce the active administrator population (account status or role reassignment) must take a shared database write guard in a transaction, then verify at least one active administrator remains. Merely counting in independent concurrent transactions is insufficient (write skew). Use a common coordination document, retry transient write conflicts, and test concurrent deactivation attempts. Protect system role independently. All role-status changes and user assignment operations must coordinate on the relevant role record/version when racing, so a new assignment cannot commit against an already deactivated role.
- Role creation, editing, clone, grant changes and status changes are atomic with audit/notification records. Use transactional deployment. Validate before writes; rollback on errors. Read a consistent committed role/grant view; use scoped/conditional writes for record operations. Concurrent role edits: proposed version check or documented last-write-wins policy; prefer version check in detailed schema/API to avoid silent overwrites.
- JWT signature/expiry verification; current account status; password hashing; HttpOnly, Secure (HTTPS production), SameSite cookie attributes. CSRF token or robust origin checking for unsafe cookie-authenticated requests; restrictive CORS if cross-origin is necessary. Rate-limit login, use generic invalid-credential errors, avoid secret/password/token logging. No plaintext credentials in DB or repository.
- Enforce allowlisted inputs, limits and request sizes; never construct unrestricted MongoDB filters from client objects. Use server-side authorization and least privilege, no mass assignment of system fields. Audit entries not editable via application. No hardcoded production credentials.
- Approval decisions operate on persisted amount/branch/status; conditional write prevents approving an already processed demo record twice. No production financial guarantees claimed.

## 10. Reports, notifications and audit

| Capability | Implementation design |
|---|---|
| Role List | Paginated query; name search, status/branch scope filter; sorting by name, creation date, assigned-user count; include metadata and actions |
| Role Summary | Derived role attributes and assigned-user counts |
| Permission Matrix | Catalogue plus granted role mappings |
| Role Assignment Report | Employee-role-branch relationships |
| Inactive Roles | Filtered inactive role records |
| Export | Administrator-only CSV using same authorized filters; escape formula-injection cells |
| Notification events | ROLE_CREATED, ROLE_UPDATED, ROLE_ACTIVATED, ROLE_DEACTIVATED, PERMISSION_CHANGED |
| Audit events | ROLE_CREATED, ROLE_UPDATED, PERMISSION_MODIFIED, BRANCH_SCOPE_CHANGED, APPROVAL_LEVEL_CHANGED; also status/clone/limit and demo assignments/transfers |

Reports use live data and pagination, not a separate reporting database. Persist notifications as in-app admin events; channel/recipients are not specified by PDD. Audit events contain actor, target, timestamp, changed fields/before-after values, and correlation identifier as useful; exclude secrets. Store changes and corresponding records in the same transaction. On status/permission edit, generate the appropriate event(s) without misleading duplicate events. Retention policy is unspecified; no destructive pruning in demo.

## 11. Source code layout

```text
access-control-erp/
  frontend/
    src/
      app/                 # router, providers
      features/            # auth, dashboard, branches, users, roles,
                           # permissions, approvals, reports, audit-logs,
                           # notifications, employee
      components/          # ui, forms, layout
      hooks/
      context/
      services/api.ts
      types/
      utils/
      main.tsx
    .env.example
  backend/
    src/
      config/              # database, env
      modules/             # auth, users, branches, roles, permissions,
                           # approvals, reports, audit-logs, notifications, demo
      authorization/       # access context resolver and policy functions
      middlewares/         # authenticate, authorize, branchScope, validate, errorHandler
      common/              # constants, errors, types, utilities
      seeds/               # permission catalogue and initial administrator
      app.ts
      server.ts
    .env.example
  docs/
    requirements.md
    system-design.md
    database-design.md
    api-design.md
    frontend-design.md
  postman/
    collection.json
    environment.example.json
  .gitignore
  README.md
```

Each backend business feature can have `.routes.ts`, `.controller.ts`, `.service.ts`, `.model.ts` (where it owns persistence), `.validation.ts` and `.types.ts`. Controllers handle HTTP, services orchestrate rules and persistence, models define schema, policies enforce authorization. Avoid unnecessary repository abstractions. Feature-local frontend pages/components/API functions/types/schemas share only genuinely reusable UI and utilities.

## 12. Verification plan

Postman and UI walkthrough: seed admin; login; create branches; create role with grants; inspect matrix and details; clone; assign role to employee; login as employee; exercise permitted and denied customer operations; exercise assigned/selected/all branch scopes; change permissions while same employee cookie remains valid; deactivate role; transfer employee; test approval amounts and levels; inspect audit events, notifications, reports and CSV. Use separate Postman cookies/session contexts for admin and employee. Verify all FR-001–015, six RBAC views and eight PDD routes. Test duplicate names, invalid grants, missing role, invalid branch scope, minimum-one-permission, protected admin role, inactive role assignment, cross-branch ID attempts, non-admin administration, failed transaction and concurrent last-admin mutations. Confirm no role is permanently deleted. Automated tests are useful but not mandated by agreed scope.

## 13. Traceability and remaining design work

| PDD sections | HLD coverage |
|---|---|
| 1–6 | §§1–4: objectives, scope, dependencies, roles and concepts |
| 7–8, 12 | §§5–6: role/user workflows and actor responsibilities |
| 9 | §§3, 6–8: FR-001–015 |
| 10–11, 13–16 | §§6–8, 10: screens, navigation, fields, permission matrix; details in UI/schema docs |
| 17–18 | §§6–9: business rules and protected authority |
| 19–22 | §10: search, reports, notifications, audit |
| 23–25 | §§6, 8: source endpoints/request/response baseline; detailed contracts next |
| 26 and final Enterprise Recommendation | §§4, 7: normalized grants, role→module→actions/data scope, approval settings |
| 27–29 | §§7, 9, 12: security, errors and edge cases |
| 30 | Future backlog below |

Future enhancements (not current scope): multiple roles per user, temporary assignments, time-based permissions, IP and device restrictions, maker-checker configuration, custom permission groups and dynamic approval workflows. Optional performance optimization: permission caching only with reliable invalidation after measurement.

Next: database-design.md (exact fields, relations, indexes, guard record, constraints and sample documents), api-design.md (contracts, validation, errors and transactions), frontend-design.md (routes, layouts, forms and states). No implementation or deployment is claimed. Decisions not supplied by PDD include centralized demo branch/user administration, same-origin deployment, protected role marker, role-wide scope, CSV, in-app notifications and illustrative approval policy. Exact production auth, approval workflow and separate dependency PDDs are unavailable. Submission deadline remains unspecified.
