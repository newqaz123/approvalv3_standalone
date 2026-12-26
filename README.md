# Approval System (Standalone)

A fully self-contained internal document approval workflow system. No external services required — just clone, configure, and run. Replaces email-based tracking with centralized status management, approval chains, and audit trails.

## Quick Start

### Development

Use Node.js 22.12 or newer. Docker builds include Node.js 22. The build needs access to the npm registry and `cdn.sheetjs.com` for the pinned SheetJS release.

```bash
# 1. Clone and install
git clone <your-repo-url>
cd ApprovalAppV3_Standalone
npm ci

# 2. Configure environment
cp .env.example .env.local
# Edit .env.local — set DATABASE_URL and NEXTAUTH_SECRET, and override the
# application URL variables (AUTH_URL, NEXTAUTH_URL, NEXT_PUBLIC_APP_URL)
# with http://localhost:3000 for local development

# 3. Set up database
npx prisma migrate deploy
npx prisma db seed

# 4. Start dev server
npm run dev
```

Open `http://localhost:3000` and sign in:

- **Email:** `admin@example.com`
- **Password:** `changeme`

### Local verification

During an edit, run the affected regression files by path. Run the full check before handing off a change.

```bash
npm run test:regression -- tests/regression/pdf-filename.test.ts
npm run check
```

`npm run check` runs TypeScript, the management tests and every top-level
`tests/regression/*.test.ts` file. The regression step ignores local database
and SMTP settings, keeps each file in a separate process and uses at most
four workers by default. Set `REGRESSION_WORKERS=2` on a smaller machine.
Node caches compiled modules under `node_modules/.cache/approval-regression`
between runs. Set `NODE_DISABLE_COMPILE_CACHE=1` to opt out. The native and
database integration suites have their own setup and run separately.

### Docker development

Use the development Compose file explicitly:

```bash
docker compose -f docker-compose.dev.yml up -d
```

### Production deployment

For a **first Ubuntu VPS install**, run `npm run manage` from the trusted checkout on `main` as an authorized root administrator and choose **1**. Enter your public domain or HTTPS URL. The installer adds `https://` if omitted, generates PostgreSQL and application secrets, deploys the services and prompts for the initial admin account. SMTP is optional. Option `1` can also finish a previous installation with zero users. See the [first installation guide](DEPLOY.md#first-installation-only).

For updates and offline deployments, run the coordinator from a trusted checkout or extracted package as an authorized administrator with effective UID 0 and a trusted administrator `PATH`:

```bash
bash scripts/deploy.sh
```

Keep the existing `.env.production` for updates. Use **Ubuntu VPS / GitHub update** from `main`, or **Offline intranet package** from the extracted package using its own coordinator. The script validates the environment and offline checksums, tags the running images for rollback, records data state, backs up PostgreSQL and uploads, applies migrations, verifies health, and checks that data and attachments were preserved. For a legacy departments database, follow the [upgrade runbook](docs/upgrade-runbook.md) first.

The production Compose contract is always explicit:

```bash
docker compose -p approval-app --env-file .env.production -f docker-compose.prod.yml up -d db migrate app
```

Option `1` runs the interactive seed automatically. For a manual or offline first install with zero users, run it once after the health check:

```bash
docker compose -p approval-app --env-file .env.production -f docker-compose.prod.yml --profile first-install run --rm --no-deps seed
```

## Interactive Deployment Manager

For an update from a repository checkout, start the manager in the same authorized root deployment session:

```bash
npm run manage
```

Option `2` delegates an existing-installation update exactly once to `bash scripts/deploy.sh` in the checkout and does not elevate privileges. Use the archive's own coordinator directly for offline updates. Backup, restore, health, and rollback remain separate manager options.

Online deployment requires the checked-out `main` branch and a fast-forward-only update. If tracked source changes are present, deployment aborts by default or offers an explicitly named stash. The stash is never automatically restored or deleted; recover it later with the exact name printed by the script.

Offline deployment verifies `SHA256SUMS` before loading any image and requires no Git or external network access. Checksums detect corruption, not package provenance.

Every update preserves and verifies:

- `.env.production`;
- the PostgreSQL data volume;
- the private uploads volume;
- verified database and uploads backups; and
- pre-existing attachment gaps without allowing new missing files.

Rollback restores only the previous app image. It does not reverse database migrations; when migration state is applied or unknown, the operator must type `ROLLBACK APP ONLY` after confirming schema compatibility.

## Features

- **Request Workflow** — Create requests with file attachments, route through configurable approval chains
- **Level-Based Approvals** — Any-one-per-level logic with sequential routing through configured levels
- **Engineering Solutions** — Submit solutions with cost estimates and custom approval chains
- **Role-Based Access** — Admin, Engineering, and General Department roles
- **Drag-and-Drop Hierarchy Builder** — Visual approval chain configuration
- **Dashboard Views** — My Requests, Pending Approval, All Requests with search and filters
- **Activity Timeline** — Immutable audit trail with day-grouped chronological events
- **PDF Reports** — Generate A4 approval reports with full history
- **Analytics Dashboard** — Pipeline charts, approval time metrics, department breakdowns
- **Request Templates** — Predefined templates for common submissions
- **Mobile-Responsive** — Touch-friendly UI across all screen sizes
- **Email Notifications** — Configure SMTP in Admin → Email notifications (provider presets, master toggle, test send); `SMTP_*` env values are the fallback until the first save

## Tech Stack

| Layer | Technology |
| ------- | ----------- |
| **Framework** | Next.js 15 (App Router) |
| **Language** | TypeScript |
| **Authentication** | NextAuth.js v5 (Credentials + JWT) |
| **Database** | PostgreSQL 15 |
| **ORM** | Prisma |
| **UI** | shadcn/ui + Tailwind CSS + Radix UI |
| **Data Tables** | TanStack Table |
| **Charts** | Recharts |
| **PDF** | Puppeteer (headless Chromium) |
| **Email** | Nodemailer (optional SMTP) |
| **Deployment** | Docker Compose |

**Zero external service dependencies.** Authentication, database, file storage, and email are all self-hosted.

## Environment Variables

| Variable | Required | Description |
| ---------- | ---------- | ------------- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `AUTH_URL` | Yes | Canonical Auth.js v5 origin — must match `NEXTAUTH_URL` (e.g., `https://approval.example.com`; `http://localhost:3000` in `.env.local`) |
| `NEXTAUTH_URL` | Yes | App URL — must match `AUTH_URL` (e.g., `https://approval.example.com`; `http://localhost:3000` in `.env.local`) |
| `NEXT_PUBLIC_APP_URL` | Yes | App API base — must match `AUTH_URL` / `NEXTAUTH_URL` |
| `AUTH_TRUST_HOST` | Yes (production) | `true` so Auth.js trusts the host/protocol forwarded by the Nginx proxy |
| `NEXTAUTH_SECRET` | Yes | JWT secret — generate with `openssl rand -base64 32` |
| `UPLOAD_DIR` | No | File upload directory (default: `public/uploads`) |
| `CRON_SECRET` | No | Secret for cron job endpoints |
| `SMTP_HOST` | No | SMTP server for email notifications |
| `SMTP_PORT` | No | SMTP port (default: `587`) |
| `SMTP_USER` | No | SMTP username |
| `SMTP_PASS` | No | SMTP password |
| `SMTP_FROM` | No | Sender email address |

SMTP_* values are used only until an admin saves Email notifications.
After that, Admin settings win and rotating NEXTAUTH_SECRET requires
re-entering the SMTP password.

### Authentication Origin and Logout

In production the app runs behind a controlled Nginx reverse proxy that
forwards the public host and protocol to the app container:

```nginx
proxy_set_header Host              $host;
proxy_set_header X-Forwarded-Host  $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
```

All three URL variables (`AUTH_URL`, `NEXTAUTH_URL`, `NEXT_PUBLIC_APP_URL`)
must match the public HTTPS origin, and `AUTH_TRUST_HOST=true` permits Auth.js
to trust the forwarded host/protocol. Local development overrides the three
URL variables to `http://localhost:3000` in `.env.local`; the production
template keeps the HTTPS origin. Sign out uses a relative `/sign-in` callback
so the browser stays on the trusted origin — no absolute URL is baked into
the client. If sign out redirects to `localhost`, check that the three URL
variables match the public origin and that the forwarded headers above are
present. See [docs/DEPLOY.md](docs/DEPLOY.md) for the full deployment guide.

## User Roles

| Role | Capabilities |
| ------ | ------------- |
| **Admin** | System configuration, user/department management, hierarchy builder, audit export |
| **General Department** | Create requests, approve within hierarchy, view dashboards |
| **Engineering** | Submit solutions with cost estimates, approve within hierarchy |

All users can view dashboards, search/filter requests, and track status.

## Approval Workflow

```
Request Created → Approval Chain (Level 1 → 2 → 3)
    → Sent to Engineering → Solution Submitted
    → Solution Approval Chain → Final Approval
    → Sent Back to Requester → Completed
```

- Approval hierarchies are configurable per department via drag-and-drop UI
- Any one approver per level can approve (any-one-per-level logic)
- Engineering solutions support custom approval chains
- Requesters and engineers can cancel at appropriate stages

## Project Structure

```
├── prisma/
│   ├── schema.prisma          # Database schema
│   ├── seed.ts                # Production bootstrap: company root, positions, admin (idempotent)
│   ├── seed-dev.ts            # Dev/test fixture (app_cleanstart_dev only): test org, accounts, routes
│   └── migrations/            # Database migrations
├── src/
│   ├── app/                   # Next.js App Router pages
│   │   ├── (admin)/           # Admin pages
│   │   ├── (auth)/            # Staff sign-in
│   │   ├── (dashboard)/       # Dashboard, requests, engineering
│   │   └── api/               # API routes (auth, upload, health)
│   ├── components/            # React components (shadcn/ui based)
│   ├── lib/                   # Auth config, Prisma client, utilities
│   ├── server-actions/        # Server-side business logic
│   └── middleware.ts          # Route protection
├── docker-compose.dev.yml     # Local Docker development
├── docker-compose.prod.yml    # Production and offline deployment
├── Dockerfile                 # Multi-stage build
└── .env.example               # Environment template
```

## Development Scripts

```bash
npm run dev              # Start development server
npm run build            # Production build
npm run start            # Start production server
npm run lint             # Run ESLint
npx prisma studio        # Visual database browser
npx prisma migrate dev   # Create new migration
npx prisma db seed       # Production bootstrap seed (prisma/seed.ts, idempotent)
npm run seed:dev         # Dev fixture (prisma/seed-dev.ts, app_cleanstart_dev only)
```

## Docker Deployment

The Docker setup includes PostgreSQL 15, a persistent private uploads volume, a standalone Next.js image, a one-shot migration service, health checks, log rotation, and resource limits.

- Development: `docker compose -f docker-compose.dev.yml up -d`
- Production (authorized root deployment session): `bash scripts/deploy.sh`
- Production status: `docker compose -p approval-app --env-file .env.production -f docker-compose.prod.yml ps`
- Application logs: `docker compose -p approval-app --env-file .env.production -f docker-compose.prod.yml logs -f app`

See [DEPLOY.md](DEPLOY.md) for the safe update, backup, restore, and rollback runbook.

## Security

- Password hashing with bcrypt (12 salt rounds)
- JWT session tokens (7-day expiry)
- Role-based middleware route protection
- Database-backed admin verification (defense-in-depth)
- Immutable audit trail
- Non-root Docker user
- CSRF protection via NextAuth.js

## Documentation

- [Deployment Guide](docs/DEPLOY.md) — Docker deployment instructions
- [Admin Features](docs/ADMIN-DELETE-FEATURE.md) — Administrative controls

## License

Internal use only.

---

**Version:** 1.0.0-standalone
**Last Updated:** 2026-03-02
