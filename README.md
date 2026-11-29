# Financial ERP Access Control

This standalone ERP demo implements role-based access control. It uses a React/Vite frontend, a TypeScript/Express API and MongoDB.

## Local development

Use Node.js 22 or later and a running Docker Desktop installation. Start the dedicated local replica set and install dependencies.

```sh
node scripts/configure-local-mongo.mjs
docker compose up -d --build --wait
npm ci
npm test
```

The setup command creates local MongoDB credentials in `backend/.env.mongo` and writes the database-scoped API URI to `backend/.env`. Set an administrator email and password in `backend/.env`. Generate a session secret with `openssl rand -hex 48` and paste it into the local file. Keep the environment file private. MongoDB listens on loopback port 27018 and uses a dedicated Docker volume.

```sh
npm run seed
npm start
```

From another terminal run `npm run dev`, then open [the login screen](http://localhost:5173). Sign in with the seeded administrator credentials from your local environment file. Re-running the seed keeps the existing administrator and password. Use `docker compose stop` to stop MongoDB while keeping its data.

## MongoDB authentication

For an existing unauthenticated project container, run `node scripts/configure-local-mongo.mjs --upgrade-existing` while the previous container is running, then run `docker compose up -d --build --wait`. This provisions database users before restarting the replica set on its existing volume. Keep both local environment files private. For Compass, use the URI in `backend/.env`; if Compass rejects combining replica-set and direct connection options, keep `directConnection=true` and `authSource` and remove the `replicaSet` option.

The local API connects as `thinq_api`, which has read/write access to the application database only. The bootstrap account is reserved for local setup and the isolated acceptance suite. For a real deployment, provision authenticated MongoDB separately, enable TLS, use a dedicated database-scoped account and store credentials in a secret manager. With `NODE_ENV=production`, set `TRUSTED_ORIGIN` explicitly to the HTTPS origin used by the frontend.

## Inspect role permissions in Compass

Open the `role_permissions` collection and expand `permissionIds`. Each role has one grant document, and each ID references a document in `permissions`. Startup and seeding migrate older records to this shape in a transaction.

## Project references

- [Requirements](docs/requirements.md)
- [System design](docs/system-design.md)
- [Database design](docs/database-design.md)
- [API contracts](docs/api-design.md)
- [Stitch designs](https://stitch.withgoogle.com/projects/4780681898304522149)

## Submission walkthrough

1. Sign in as the seeded administrator. Use **Branches** to create branches and **Roles** to configure grants, branch scope and approval authority.
2. Use **Employees** to create an employee and assign the employee an active role and branch. Select the built-in System Administrator role to create an additional administrator. A branch is optional for that role.
3. Run `npm run seed:demo` to add sample customers and pending loans in Kochi and Kannur. Give an employee explicit customer and loan grants. Assign an approval level of at least 1 and, for example, a limit of INR 50,000 to demonstrate both an allowed INR 10,000 approval and a denied INR 75,000 approval. Run the optional seed before assigning the employee to a sample branch.
4. Sign in as the employee in a separate browser profile. Verify allowed actions and branch access. Revoke a grant or deactivate the role from the admin profile and retry the employee request.
5. Inspect **Permission Matrix**, **Approval Levels**, the four **Reports**, filtered CSV export, **Audit Log**, and **Notifications**.

Import [the Postman collection](postman/collection.json) and [example environment](postman/environment.example.json). Set the admin credentials and an employee test password in the local environment. Run the collection in order. It creates uniquely named verification fixtures, so use a local demo database. The requests use separate captured admin and employee cookies.

Run `npm run test:acceptance` after `npm test` with Docker running to repeat the API verification, including stale edits, simultaneous assignment/deactivation, the last-admin guard, CSV escaping, and failed-transaction rollback. It uses a uniquely named temporary database on the project's local MongoDB instance and removes that database after the run.

The original brief covers access control. Customer and loan screens are sample operations for demonstrating enforcement. The selected-branch scope applies at role level. A loan approval requires an explicit grant, sufficient level, an authorized branch, and a configured amount limit.

## Stitch screen coverage

The workspace uses a persistent left sidebar on desktop and a menu overlay on smaller screens. The screen names and available project theme informed this implementation. The private Stitch image and HTML exports returned HTTP 401, so exact visual comparison is pending.

| Stitch screen | App route |
| --- | --- |
| 01 Login | `/login` |
| 02 Roles & Permissions | `/roles` |
| 03 Create Role | `/roles/new` |
| 04 Role Details | `/roles/:id` |
| 05 Edit Role | `/roles/:id/edit` |
| 06 Permission Matrix | `/permissions` |
| 07 Clone Role | `/roles/:id/clone` |
| 08 Approval Levels | `/approval-levels` |
| 09 Branch Management | `/branches` |
| 10 Employee List | `/employees` |
| 11 Add Employee | `/employees/new` |
| 12 Employee Details | `/employees/:id` |
| 13 Reports | `/reports` |
| 14 Audit Logs | `/audit` |
| 15 Notifications | `/notifications` |
| 16 Employee Dashboard | `/workspace` |
| 17 Customer Management | `/customers` |
| 18 Loan Management | `/loans` |
