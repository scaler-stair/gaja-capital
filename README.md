# Gaja Capital Board Intelligence

A private dashboard for Gaja Capital's Board and Audit Committee. The super admin uploads each board or audit committee report (PDF). Claude reads it and turns it into a live dashboard: every observation with its rating, owner, target date and source page, the executive summary, key figures, next steps and the asks of the Committee. Reports are linked across meetings, so the board can see what is new, repeated, escalated or closed, and an AI assistant answers questions from the reports with links back to the page each finding came from.

## What it does

- **Email and password sign-in, with recorded consent.** At first sign-in each user reads the privacy notice and agrees to it; the decision is stored in an append-only consent ledger and can be withdrawn from the account page. Up to 5 user accounts (configurable), starting with `superadmin@gajacapital.com`. Super admins upload reports and manage access; members read everything and use the AI assistant. Accounts lock for 15 minutes after 5 failed attempts, and deactivating a user or resetting a password signs them out everywhere.
- **Report upload.** Drag in a PDF (up to 14 MB on AWS, 20 MB on Anthropic's own API). It is checked in the browser, uploaded in 2 MB parts, stored in the database, and read by Claude in the background (about a minute for a 30-page deck) while a progress indicator (the five Gaja pillars) fills.
- **One report.** Headline, key figures, executive summary, findings by area and by owner, what falls due, the full observation register with filters, way forward, asks of the Committee, period-on-period movement and audit scope. Every chart is clickable and every observation opens its full write-up and the highlighted passage in the original PDF.
- **Several reports.** Compare and compile: observations per meeting, findings by area and meeting, what changed between meetings, an issue-by-meeting tracker, and a consolidated board brief written by the AI (printable).
- **AI assistant.** Plain-English questions answered only from the uploaded reports, with charts when useful and citation chips that open the source page. Counts come from precomputed statistics, not the model's arithmetic.
- **Exports and audit trail.** Excel (CSV) export of the register; sign-ins, PDF views and downloads, uploads, exports, consent decisions and access changes are logged with network address and browser in the paginated audit log (super admins only). In production the app's database role can add to this log but cannot edit or delete it.

## Stack

Next.js 16 (App Router) in one container on AWS ECS Fargate, Amazon RDS for PostgreSQL (data and the PDFs themselves), Claude through Amazon Bedrock or Anthropic's own API (chosen at deploy time), pdf.js for the in-app viewer, Recharts for charts. The app and all stored data run in AWS Mumbai (`ap-south-1`). With Bedrock, AI requests use the India inference profile, which runs only in Mumbai and Hyderabad; with Anthropic's API, every request is pinned to inference in the United States. The infrastructure is defined in `infra/` (AWS CDK).

## Run it locally

1. Install dependencies: `npm install`
2. Fill in `.env.local` (copy `.env.example` if it does not exist):
   - `DATABASE_URL`: a Postgres connection string for a development database
   - `ANTHROPIC_API_KEY`: from platform.claude.com (local development calls Anthropic's API directly; on AWS the key, when used, is kept in Secrets Manager)
   - `SESSION_SECRET`: any random string of 32+ characters (`openssl rand -hex 32`)
   - `SUPERADMIN_EMAIL` (default `superadmin@gajacapital.com`), `SUPERADMIN_NAME`, `SUPERADMIN_PASSWORD`: the first super admin. Leave the password empty to have one generated.
3. Create the tables and the super admin: `npm run setup` (safe to re-run; it never changes an existing password)
4. Start: `npm run dev` and open http://localhost:3000

Use a development database with test reports. Real board material belongs only in the production deployment.

## Deploy to AWS

The full runbook, with the one-time account steps (Claude access through Bedrock or an Anthropic API key, the HTTPS certificate, DNS), is in [infra/README.md](infra/README.md). In short:

```
cd infra
npm install
npx cdk bootstrap aws://ACCOUNT_ID/ap-south-1
npx cdk deploy -c domainName=board.example.com -c superAdminEmail=name@example.com
```

One command builds the container image, creates the network, the encrypted database, the load balancer with its certificate, the firewall and the monitoring, and starts the app. On every start a short-lived setup container applies `db/schema.sql`, prepares the app's restricted database role and creates the first super admin if there is none.

Reading a report runs in the background after the upload finishes. The 28-page Q2 FY27 report took 64 seconds in testing. If the container is replaced while a report is being read, the report page offers "Read again".

## First steps after deploying

1. Sign in as the super admin. On AWS the initial password is in Secrets Manager under `gaja-board/first-super-admin-password`; locally it is the one setup printed. Accept the privacy notice, then change the password under Account and privacy.
2. Board reports: upload the latest board or audit committee report and wait for the five pillars to fill.
3. Users and access: add each person by name and email. Set their password or leave it blank to generate one; it is shown once to pass on privately, and they can change it under Account and privacy.
4. Open the report, then try the AI assistant and, once a second report is in, Compare and compile.

## How a report is read

1. **Reading the document**: the PDF is reassembled from the database and its checksum verified.
2. **Indexing the observations**: Claude reads the whole PDF and returns the report's details (title, period, meeting, auditor) and an index of every observation with its rating, area, owner, target date and status.
3. **Reading each finding in detail**: in parallel, Claude reads each batch of observations for background, exceptions, root causes, recommendations, management response, amount involved, page and a verbatim quote, and reads the overview sections (headline, executive summary, key figures, areas, way forward, asks of the Committee, variance analysis, status updates on earlier observations). These are separate calls because a single structured-output schema for everything is larger than the API accepts.
4. **Linking with earlier reports**: Claude matches the new observations against the open issues from earlier reports (repeats, and action-taken updates), with a cautious text-similarity fallback.
5. **Ready**.

If a step fails, the report shows the reason and the super admin can retry. If detail could not be read for some observations, they still appear with their tracker-level fields and the report page offers "Read again".

Rough AI cost: about US$1 to read a 30-page report and a few US cents per assistant question (measured on Sonnet 5.5 through Anthropic's API; Bedrock's India profile for Sonnet 5 is priced about 10 percent higher per token). Use is summarised on the admin page.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `AI_PROVIDER` | `anthropic` | `bedrock` (IAM role, no API key, AI processing in India) or `anthropic` (API key, inference pinned to the US). Set by the deployment's `aiProvider` setting; also selects the privacy notice wording |
| `BEDROCK_MODEL_ID` | `in.anthropic.claude-sonnet-5` | Bedrock inference profile. Ids starting `in.` stay in India; anything else is refused unless `BEDROCK_ALLOW_NON_INDIA=1` |
| `BEDROCK_REGION` | `ap-south-1` | Region the Bedrock call is made from |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | (none), `claude-sonnet-5-5` | Only when `AI_PROVIDER=anthropic` |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | (set by the deployment) | Production database, TLS verified against `DB_SSL_CA_FILE` |
| `DB_ADMIN_USER`, `DB_ADMIN_PASSWORD` | (setup container only) | Schema owner, used by setup and never given to the app |
| `DATABASE_URL` | (local development) | Postgres connection string, used when `DB_HOST` is not set |
| `SESSION_SECRET` | (required in production) | Signs login sessions |
| `PRIVACY_CONTACT` | the dashboard administrator | Name and email shown in the privacy notice for data requests |
| `MAX_USERS` | `5` | Total user accounts, super admins included |
| `EXTRACTION_EFFORT` | `medium` | Effort for reading reports (`low` to `max`) |
| `CHAT_EFFORT` | `medium` | Effort for assistant answers and briefs |
| `CSP_REPORT_ONLY` | (off) | `1` logs Content Security Policy violations in the browser without blocking |

On Anthropic's own API, requests opt into the server-side fallback (`fallbacks: "default"`), so a request the model declines for a policy reason is retried on Anthropic's recommended fallback model, and set `inference_geo: "us"`, so inference runs only in the United States (1.1 times the standard price). Bedrock offers neither; there a declined request is reported as declined, and the India inference profile decides where the request runs.

## Branding

The Gaja Capital mark (five red pillars, `#DF2A2F`) and navy (`#171F2D`) are drawn in code from the logo artwork, in `components/brand.tsx`, with colour tokens at the top of `app/globals.css`. To use an official logo file instead, put it in `public/brand/` and set `logoSrc` in `lib/brand.ts`.

## Security and privacy

- **In transit:** HTTPS only, on TLS 1.3 or 1.2 with an Amazon-issued certificate; HTTP redirects to HTTPS and browsers are told to refuse plain HTTP (HSTS). The app verifies the database's TLS certificate.
- **At rest:** the database, its backups, every secret and the application logs are encrypted with a customer-managed KMS key in Mumbai.
- **Network:** the database has no route to the internet and accepts connections only from the app; the app accepts connections only from the load balancer; a web application firewall filters known attacks and rate-limits sign-in attempts.
- **Access:** every page and API route checks the session on the server; the session token holds only the user id and a version checked against the database on every request. Passwords are bcrypt-hashed; accounts lock after five failed attempts. State-changing requests from other sites are rejected (SameSite cookies plus an Origin check).
- **Least privilege:** the running app's database role can read and write rows but cannot change the schema, and cannot edit or delete the audit trail or the consent ledger. With Bedrock, its AWS role can call Claude only through India inference profiles; with Anthropic's API, it has no Bedrock access and reads the API key from Secrets Manager.
- **Browser:** a strict Content Security Policy (scripts need a per-request nonce, no third-party origins), anti-framing and `noindex` headers. PDFs are served only to signed-in users with private caching.
- **AI:** content sent to Claude through Bedrock is not used to train models and is not shared with Anthropic. Through Anthropic's API, it is processed in the United States, is not used for training without permission, and is deleted within 30 days under Anthropic's commercial policy (longer if the law requires it or its safety systems flag misuse; a zero data retention agreement with Anthropic removes the 30 days). Answers are grounded in the stored report data and link to their source pages. They can still be wrong: the interface says so, and figures should be checked against the PDF before decisions.
- **Consent and notice:** the privacy notice (`lib/privacy.ts`, shown at `/privacy`) must be accepted before anything else opens; changing `NOTICE_VERSION` asks every user again. The AI section of the notice follows `AI_PROVIDER`, and each provider has its own notice version.

## Project layout

- `infra/` the AWS infrastructure (CDK) and the deployment runbook
- `Dockerfile` the production image; `proxy.ts` the Content Security Policy
## Project layout

- `app/` pages and API routes (`app/(app)` is the signed-in area)
- `components/` UI, charts, the observation register and PDF viewer, the assistant, the compile view
- `lib/` database access, auth, the processing pipeline, lineage across reports, and `lib/ai/` for every Claude call and prompt
- `db/schema.sql` the database schema, applied by `npm run setup`
