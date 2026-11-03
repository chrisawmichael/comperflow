# Comp-Pulse

## Overview

Comp-Pulse is a modern, high-performance competition directory and tracking utility. It aggregates free-to-enter draws, quizzes, and competitions across the UK market, serving both 'power compers' and casual users with a fast and elegant interface.

## Project Structure

The project is structured as an Angular Monorepo Workspace:

```
comp-pulse/
├── apps/
│   ├── comp-pulse-public/          # Public user directory & tracking PWA
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── components/
│   │   │   │   ├── services/
│   │   │   │   ├── signals/
│   │   │   │   ├── models/
│   │   │   │   └── store/          # Signal-based state management
│   │   │   ├── specs/
│   │   │   └── e2e/
│   │   └── package.json
│   ├── comp-pulse-backoffice/      # Private admin curation & review panel
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── components/
│   │   │   │   ├── services/
│   │   │   │   ├── signals/
│   │   │   │   ├── models/
│   │   │   │   └── store/          # Signal-based review store
│   │   │   ├── specs/
│   │   │   └── e2e/
│   │   └── package.json
├── libs/
│   ├── shared-models/              # Shared TypeScript domain models & types
│   └── ingest-core/                # URL canonicalization & Tier-1 dedup engine
├── database/
│   ├── docker-compose.yml          # PostgreSQL 17 + pgvector container
│   ├── schema.sql                  # Extensions, enums, tables, indexes
│   ├── seed.sql                    # Baseline seed & test fixtures
│   ├── functions/
│   │   └── index.sql               # Database API stored procedures
│   └── tools/
│       └── apply.ts                # TypeScript database migration/apply runner
├── workers/                        # Local Ollama AI processing hub
│   ├── src/
│   └── package.json
├── project-context.md
└── README.md
```

## Setup Instructions

1. Clone the repository:
   ```sh
   git clone https://github.com/chrisawmichael/comp-pulse.git
   cd comp-pulse
   ```
2. Install dependencies:
   ```sh
   npm install
   ```
3. Start the PostgreSQL container:
   ```sh
   npm run db:up
   ```
4. Apply the database schema, functions, and seed data:
   ```sh
   npm run db:apply
   ```
5. Start the development server:
   ```sh
   npm start               # Serves comp-pulse-public on http://localhost:4200
   # or
   npm run start:backoffice # Serves comp-pulse-backoffice on http://localhost:4300
   ```

## Database Management & SQL Execution

The database layer runs PostgreSQL 17 with `pgvector` inside Docker.

### SQL File Execution Order & Dependencies

When executing or modifying the SQL files, they must run in this exact order:

1. **`database/schema.sql`**
   * **Purpose:** Sets up core extensions (`vector`, `pg_trgm`, `pgcrypto`), creates custom enum types (`competition_status`, `tracking_state`), base tables (`users`, `promoters`, `competitions`), foreign keys, check constraints, and vector indexes.
2. **`database/functions/index.sql`**
   * **Purpose:** Installs database utility functions and stored procedures (e.g. `canonicalize_url`, `url_sha256`, `normalize_promoter`, `competition_title_key`, and JSON API endpoints). Relies on the tables and types created in `schema.sql`.
3. **`database/seed.sql`**
   * **Purpose:** Populates deterministic sample data (users, promoters, and competitions with relative offsets). Relies on both the tables from `schema.sql` and the normalization/hash functions from `functions/index.sql`.

### How to Run the SQL Files

#### 1. Native Workspace Script (Recommended)
Applies `schema.sql` ➔ `functions/index.sql` ➔ `seed.sql` idempotently to both the primary database (`comp_pulse`) and the isolated test database (`comp_pulse_test`):
```sh
npm run db:apply
```

#### 2. Automatic Docker Initialization (Fresh Volumes)
The `database/docker-compose.yml` mounts the SQL files to `/docker-entrypoint-initdb.d/` with ordered prefixes (`01-schema.sql`, `02-functions.sql`, `03-seed.sql`). PostgreSQL executes them automatically on first boot:
```sh
npm run db:up
```

#### 3. Complete Reset (Wipe Volume & Re-apply)
To destroy existing data volumes and rebuild both databases cleanly:
```sh
npm run db:reset
```

#### 4. Direct CLI Execution via Docker
To pipe SQL scripts manually into the running container (`comp-pulse-db`):
```sh
docker exec -i comp-pulse-db psql -U comp_pulse -d comp_pulse < database/schema.sql
docker exec -i comp-pulse-db psql -U comp_pulse -d comp_pulse < database/functions/index.sql
docker exec -i comp-pulse-db psql -U comp_pulse -d comp_pulse < database/seed.sql
```

## Contributing

Contributions are welcome! Please open an issue or submit a pull request.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.