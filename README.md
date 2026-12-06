# Gaja Capital Board Intelligence

A private dashboard for Gaja Capital's Board and Audit Committee. The super admin uploads each board or audit committee report (PDF). Claude reads it and turns it into a live dashboard: every observation with its rating, owner, target date and source page, the executive summary, key figures, next steps and the asks of the Committee. Reports are linked across meetings, so the board can see what is new, repeated, escalated or closed, and an AI assistant answers questions from the reports with links back to the page each finding came from.

## What it does

- **Email and password sign-in, with recorded consent.** A failed attempt always gets the same message, whether the email exists or not, and sign-in pauses for 15 minutes after 5 failed attempts. At first sign-in each user reads the privacy notice and agrees to it; the decision is stored in an append-only consent ledger and can be withdrawn from the account page. Up to 5 user accounts (configurable). Super admins upload reports and manage access; members read everything and use the AI assistant. Deactivating a user or resetting a password signs them out everywhere.
- **Report upload.** Drag in a PDF (up to 20 MB through Anthropic's API, 14 MB through Bedrock, and 300 pages). It is checked in the browser, uploaded in 2 MB parts, stored in the database, and read by Claude in the background (about a minute for a 30-page deck) while a progress indicator (the five Gaja pillars) fills. A report that names a company other than Gaja is flagged when it is ready.
- **One report.** Headline, key figures, executive summary, findings by area and by owner, what falls due, the full observation register with filters, way forward, asks of the Committee, period-on-period movement and audit scope. Every chart is clickable and every observation opens its full write-up and the highlighted passage in the original PDF.
- **Several reports.** Compare and compile: observations per meeting, findings by area and meeting, what changed between meetings, an issue-by-meeting tracker, and a consolidated board brief written by the AI (printable).
- **AI assistant.** Plain-English questions answered only from the uploaded reports, with charts when useful and citation chips that open the source page. Counts come from precomputed statistics, not the model's arithmetic. Questions and answers are kept for 90 days (configurable), and super admins can see and delete them sooner.
- **Exports and audit trail.** CSV export of the register (opens in Excel, protected against spreadsheet formula injection). Sign-ins and failed sign-ins (including unknown email addresses), PDF views and downloads, uploads, exports, AI questions and briefs (which reports, never the question), consent decisions and access changes are logged with network address and browser in the paginated audit log (super admins only). In production the app's database role can add to this log but cannot edit or delete it.

## Stack

Next.js 16 (App Router) in a container on one AWS Lightsail server per environment in Mumbai (`ap-south-1`), next to PostgreSQL 17 (data and the PDFs themselves) and Caddy (HTTPS), with releases through GitHub Actions. Claude through Anthropic's API, with every request pinned to inference in the United States, or through Amazon Bedrock's India profile (`AI_PROVIDER=bedrock`, not in use yet). pdf.js for the in-app viewer, Recharts for charts. Deployment: [deploy/README.md](deploy/README.md). The earlier ECS and RDS setup in `infra/` was retired on 28 November 2026 and is kept for reference only.

## Run it locally

1. Install dependencies: `npm install`
2. Fill in `.env.local` (copy `.env.example` if it does not exist):
   - `DATABASE_URL`: a Postgres connection string for a development database
   - `ANTHROPIC_API_KEY`: from platform.claude.com (on the servers the key is kept in Parameter Store)
   - `SESSION_SECRET`: any random string of 32+ characters (`openssl rand -hex 32`)
   - `SUPERADMIN_EMAIL` (default `superadmin@gajacapital.com`), `SUPERADMIN_NAME`, `SUPERADMIN_PASSWORD`: the first super admin. Leave the password empty to have one generated.
3. Create the tables and the super admin: `npm run setup` (safe to re-run; it never changes an existing password)
4. Start: `npm run dev` and open http://localhost:3000
5. Checks: `npm test` (unit tests), `npm run typecheck`, `npm run lint`

Use a development database with test reports. Real board material belongs only in the production deployment.

## Deploy

Every push to `main` builds the image once, releases it to staging, and releases it to production after an approval in GitHub. The servers pull their releases themselves. One-time setup, day-to-day use, backups and the server commands are in [deploy/README.md](deploy/README.md). On every release a short-lived setup container applies `db/schema.sql`, prepares the app's restricted database role and creates the first super admin if there is none.

Reading a report runs in the background after the upload finishes. The 28-page Q2 FY27 report took 64 seconds in testing. If the container is replaced while a report is being read, the report page offers "Read again".

## First steps after deploying

1. Sign in as the super admin with the password in Parameter Store, `/gaja-board/<env>/first-super-admin-password` (locally, the one setup printed). Accept the privacy notice, then change the password under Account and privacy. Then replace that Parameter Store value with a new random one.
2. Board reports: upload the latest board or audit committee report and wait for the five pillars to fill.
3. Users and access: add each person by name and email. Set their password or leave it blank to generate one; it is shown once, to pass on privately (by phone or a password manager, never in a chat or email).
4. Open the report, then try the AI assistant and, once a second report is in, Compare and compile.

## How a report is read

1. **Reading the document**: the PDF is reassembled from the database and its checksum verified.
2. **Indexing the observations**: Claude reads the whole PDF and returns the report's details (title, company, period, meeting, auditor) and an index of every observation with its rating, area, owner, target date and status. A company name that does not match Gaja's is flagged.
3. **Reading each finding in detail**: in parallel, Claude reads each batch of observations for background, exceptions, root causes, recommendations, management response, amount involved, page and a verbatim quote, and reads the overview sections (headline, executive summary, key figures, areas, way forward, asks of the Committee, variance analysis, status updates on earlier observations). These are separate calls because a single structured-output schema for everything is larger than the API accepts.
4. **Linking with earlier reports**: Claude matches the new observations against the open issues from earlier reports (repeats, and action-taken updates), with a cautious text-similarity fallback.
5. **Ready**.

If a step fails, the report shows the reason and the super admin can retry. If detail could not be read for some observations, they still appear with their tracker-level fields and the report page offers "Read again".

Rough AI cost: about US$1 to read a 30-page report and a few US cents per assistant question (measured on Sonnet 5.5 through Anthropic's API; Bedrock's India profile for Sonnet 5 is priced about 10 percent higher per token).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `AI_PROVIDER` | `anthropic` | `anthropic` (API key, inference pinned to the US) or `bedrock` (IAM credentials, AI processing in India). Also selects the privacy notice wording |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | (none), `claude-sonnet-5-5` | Only when `AI_PROVIDER=anthropic` |
| `BEDROCK_MODEL_ID` | `in.anthropic.claude-sonnet-5` | Bedrock inference profile. Ids starting `in.` stay in India; anything else is refused unless `BEDROCK_ALLOW_NON_INDIA=1` |
| `BEDROCK_REGION` | `ap-south-1` | Region the Bedrock call is made from |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL` | (set by the server) | The database on the same server |
| `DB_ADMIN_USER`, `DB_ADMIN_PASSWORD` | (setup container only) | Schema owner, used by setup and never given to the app |
| `DATABASE_URL` | (local development) | Postgres connection string, used when `DB_HOST` is not set |
| `SESSION_SECRET` | (required in production) | Signs login sessions |
| `AI_RETENTION_DAYS` | `90` | Days AI question and answer text is kept (on the servers, set it in `/etc/gaja/config`) |
| `EXPECTED_ENTITIES` | (none) | Extra company names, separated by `;`, that a report may name without a warning |
| `PRIVACY_CONTACT` | the dashboard administrator | Name and email shown in the privacy notice for data requests |
| `MAX_USERS` | `5` | Total user accounts, super admins included |
| `EXTRACTION_EFFORT` | `medium` | Effort for reading reports (`low` to `max`) |
| `CHAT_EFFORT` | `medium` | Effort for assistant answers and briefs |
| `CSP_REPORT_ONLY` | (off) | `1` logs Content Security Policy violations in the browser without blocking |

On Anthropic's own API every request sets `inference_geo: "us"`, so inference runs only in the United States (1.1 times the standard price), and the region Anthropic reports back is logged and saved with each question and report. Reports are sent inside the Messages API request itself; the app uses no Files API, Message Batches, code execution, MCP connector or server-side fallback, so it uses only features that zero data retention covers.

## Branding

The Gaja Capital mark (five red pillars, `#DF2A2F`) and navy (`#171F2D`) are drawn in code from the logo artwork, in `components/brand.tsx`, with colour tokens at the top of `app/globals.css`. To use an official logo file instead, put it in `public/brand/` and set `logoSrc` in `lib/brand.ts`.

## Security and privacy

- **In transit:** HTTPS only, through Caddy with a Let's Encrypt certificate, on TLS 1.3 or 1.2; HTTP redirects to HTTPS and browsers are told to refuse plain HTTP (HSTS). Database traffic never leaves the server.
- **At rest:** the database, its backups and the server's secrets are on a separate data disk; Lightsail encrypts every disk and disk snapshot at rest with keys AWS manages. The Claude key and the first admin password are Parameter Store SecureStrings, encrypted with the AWS managed key for Systems Manager. Secret files on the server are readable by root only.
- **Network:** the Lightsail firewall opens only ports 80 and 443 to the internet, and SSH only to the Lightsail browser console. The database publishes no port: only the app and the setup container on the same server can reach it.
- **Access:** every page and API route checks the session on the server; the session token holds only the user id and a version checked against the database on every request. Passwords are bcrypt-hashed. Every failed sign-in gets the same message, and sign-in pauses for 15 minutes after five failed attempts. State-changing requests from other sites are rejected (SameSite cookies plus an Origin check).
- **Least privilege:** the running app's database role can read and write rows but cannot change the schema, and cannot edit or delete the audit trail or the consent ledger. The server's AWS user can only pull this app's images, read its own settings and record the commit it runs.
- **Logs:** no report content, question or answer is written to any log. The app logs errors by type and code only (`lib/log.ts`, also applied to errors Next.js prints itself), and the database logs statements without their values. The public health check (`/api/health`) says only whether the site is up.
- **Browser:** a strict Content Security Policy (scripts need a per-request nonce, no third-party origins), anti-framing and `noindex` headers. PDFs are served only to signed-in users and are never cached. The assistant's conversation is kept in the browser tab for the signed-in user only and is cleared at sign-out and sign-in.
- **AI:** through Anthropic's API, content is processed in the United States, is not used for training, and is deleted by Anthropic within 30 days under its commercial policy (longer if the law requires it or its safety systems flag misuse). Zero data retention is not in place on the account yet; a written confirmation from Anthropic, or Bedrock with retention off, is needed before the dashboard is described that way. Through Bedrock, content is not used to train models and is not shared with Anthropic. Answers are grounded in the stored report data and link to their source pages. They can still be wrong: the interface says so, and figures should be checked against the PDF before decisions.
- **AI records:** questions and answers are cleared after the retention period (nightly, before the backup), when the person's account is removed, or when a super admin deletes them; only the date, the person and the amount of AI processing remain.
- **Consent and notice:** the privacy notice (`lib/privacy.ts`, shown at `/privacy`) must be accepted before anything else opens; changing `NOTICE_VERSION` asks every user again. The AI section of the notice follows `AI_PROVIDER`, and each provider has its own notice version.

## Project layout

- `app/` pages and API routes (`app/(app)` is the signed-in area)
- `components/` UI, charts, the observation register and PDF viewer, the assistant, the compile view
- `lib/` database access, auth, the processing pipeline, lineage across reports, logging, and `lib/ai/` for every Claude call and prompt
- `db/schema.sql` the database schema, applied by `npm run setup`
- `deploy/` the Lightsail servers, the release scripts and the evidence script; `.github/workflows/` the release pipeline
- `tests/` unit tests (`npm test`)
- `Dockerfile` the production image; `proxy.ts` the Content Security Policy
- `infra/` the retired ECS and RDS setup (reference only, not deployed)
