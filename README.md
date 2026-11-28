# Financial ERP Access Control

This project implements role-based access control for a standalone financial ERP demo. The first milestone provides a TypeScript/Express API starter and policy functions for explicit permissions, branch visibility, and loan approval authority.

## Run the starter

Use Node.js 22 or later.

```sh
npm install
npm test
npm start
```

The server listens on loopback at port 5000 by default. Set `PORT` to override it. Check that the API is running with:

```sh
curl -i http://127.0.0.1:5000/api/v1/health
```

## Project references

- [Requirements](docs/requirements.md)
- [System design](docs/system-design.md)
- [Database design](docs/database-design.md)
- [API contracts](docs/api-design.md)
- [Stitch designs](https://stitch.withgoogle.com/projects/4780681898304522149)

## Implementation status

The health endpoint is available. Policy functions are ready for a server-side access context loaded from persisted data. MongoDB models and seeding, authentication, role and permissions endpoints, branches and employees, audit and reports, notifications, protected demo operations, the Stitch-based frontend and Postman scenarios are pending.
