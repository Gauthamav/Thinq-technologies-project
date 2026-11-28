# Financial ERP Access Control

This standalone ERP demo implements role-based access control. It uses a React/Vite frontend, a TypeScript/Express API and MongoDB.

## Local development

Use Node.js 22 or later and a running Docker Desktop installation. Start the dedicated local replica set and install dependencies.

```sh
docker compose up -d --wait
npm ci
npm test
```

Copy `backend/.env.example` to `backend/.env` if you do not already have one. Set an administrator email and password. Generate a session secret with `openssl rand -hex 48` and paste it into the local file. Keep the environment file private. MongoDB listens on loopback port 27018 and uses a dedicated Docker volume.

```sh
npm run seed
npm start
```

From another terminal run `npm run dev`, then open [the login screen](http://localhost:5173). Sign in with the seeded administrator credentials from your local environment file. Re-running the seed keeps the existing administrator and password. Use `docker compose stop` to stop MongoDB while keeping its data.

## Inspect role permissions in Compass

Open the `roles` collection and expand a role's `permissionIds` array. Each ID references a document in `permissions`. Startup and seeding backfill existing roles from the legacy `role_permissions` collection. Existing legacy documents are retained for reference. The app reads and writes the array on the role.

## Project references

- [Requirements](docs/requirements.md)
- [System design](docs/system-design.md)
- [Database design](docs/database-design.md)
- [API contracts](docs/api-design.md)
- [Stitch designs](https://stitch.withgoogle.com/projects/4780681898304522149)

## Implementation status

The local replica set, administrator and 38-permission catalogue seed, login/session/logout API, protected React landing page and authorization policy functions are implemented. Administrators can list, search, filter, sort and create roles with explicit permissions, branch scope and approval settings. Role details show the saved configuration, and administrators can edit or clone a role. Clones start inactive in the UI and have zero assigned users. Role creation persists its grants, audit event and notification together. Administrators can activate or deactivate ordinary roles from the list. Status changes are audited and take effect on subsequent authenticated requests. Selected Branches uses existing active branch records. Branch creation, the standalone Permission Matrix screen, employee management, audit and notification views, reports, protected demo operations and Postman scenarios are pending.
