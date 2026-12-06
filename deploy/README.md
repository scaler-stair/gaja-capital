# Running Board Intelligence on Lightsail: production, staging and CI/CD

Each environment is one AWS Lightsail server in Mumbai. The app runs there as a container, next to its own PostgreSQL database and Caddy, which provides HTTPS. Every push to GitHub `main` builds the app once, deploys it to staging, and deploys the same image to production after an approval in GitHub.

| | Staging | Production |
|---|---|---|
| Purpose | Testing, with sample reports only | Real work for Gaja |
| Server | Lightsail, 1 GB memory | Lightsail, 2 GB memory |
| Address | for example `gajacapital-staging.stair.digital` | `gajacapital.stair.digital` |
| Gets a new version | automatically after every push to `main` | after someone approves it in GitHub |
| Cost a month (Mumbai, before 18% GST) | about US$7.70 | about US$13.20 |

The old setup in [`infra/`](../infra) (ECS, RDS, load balancer) was replaced by this one and deleted on 28 November 2026; see [Retiring the old AWS setup](#retiring-the-old-aws-setup).

## Release of 6 December 2026 (tester's fix list): do these in order

1. **Change the passwords that were shared in messages:** the staging demo admin and the production super admin, under Account and privacy. Pass passwords on by phone or a password manager, never in a chat or email.
2. **Push to `main`, then straight away re-run the provisioning for both servers** from a fresh clone in CloudShell, with the same `--domain` and `--admin-email` as before (it only refreshes settings on existing servers; add `--alert-email <address>` for email alarms). This lets each server record the commit it runs in Parameter Store, which is now how the workflow checks a release (the public `/api/health` no longer says which version runs). If the staging job timed out before you finished, re-run it in GitHub Actions.
3. **Staging:** sign in, accept the updated privacy notice, and retest the fix list there.
4. **Production:** approve the release. Then, in Parameter Store, replace `/gaja-board/prod/first-super-admin-password` (and the staging one) with a new random value: it is only used to create the first admin in an empty database, and the old value was shared. Do not delete it; the server reads it at every deploy.
5. **Evidence:** run `bash deploy/evidence/aws-evidence.sh > aws-evidence.txt` in CloudShell and `sudo gaja evidence` on each server, and test both addresses at ssllabs.com/ssltest. These fill Annex B of the client document.

This release recreates the app and database containers, so their earlier logs are removed with them; from now on they hold no report text, questions or answers (see [Security, in short](#security-in-short)).

## How a change reaches users

1. A commit is pushed to `main`.
2. GitHub Actions ([`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml)) builds the image and stores it in ECR, tagged with the commit.
3. It moves the `staging` tag to that image. The staging server checks every minute, sees the new image, runs the database setup, starts the new version and keeps the old one if the new one fails its health check. After a healthy start the server records the commit in Parameter Store (`/gaja-board/staging/running-version`), and the workflow waits for that and for the site to answer.
4. The production job waits for approval (GitHub, Actions, the run, Review deployments). Once approved, it moves the `prod` tag to the same image, and the production server deploys it the same way.

GitHub never connects to the servers and stores no AWS keys: it signs in to AWS with a short-lived OIDC token, and the servers pull their releases themselves.

## One-time setup

Do these in order. Until steps 2 to 5 are done, the workflow fails at its first step; that is expected.

1. **Push this code to `main`.**
2. **Create both environments** from AWS CloudShell in Mumbai (`ap-south-1`):

   ```
   git clone https://github.com/scaler-stair/gaja-capital.git && cd gaja-capital
   bash deploy/provision.sh staging --domain gajacapital-staging.stair.digital --admin-email <staging admin's email>
   bash deploy/provision.sh prod --domain gajacapital.stair.digital --admin-email <production admin's email>
   ```

   Each run prints the server's IP address, the GitHub settings and the next steps. A new server finishes setting itself up within about 10 minutes (log: `/var/log/gaja-bootstrap.log`).
3. **Claude keys.** In the Claude Console, create two workspaces, for example "Gaja staging" (with a monthly spend limit such as US$25) and "Gaja production", and an API key in each. In AWS Systems Manager, Parameter Store, open `/gaja-board/staging/anthropic-api-key` and `/gaja-board/prod/anthropic-api-key`, choose Edit, and replace the placeholder with each key. The servers read it at every deploy.
4. **GitHub settings** (repository Settings):
   - Secrets and variables, Actions, **Variables**: `AWS_DEPLOY_ROLE_ARN` (printed by `provision.sh`), `STAGING_URL` (`https://` plus the staging address) and `PRODUCTION_URL`.
   - **Environments**: create `staging` (no rules) and `production` with **Required reviewers** (Raj, and whoever else may approve releases) and **Deployment branches**: `main` only.
5. **Staging DNS.** At GoDaddy, in stair.digital, add an A record `gajacapital-staging` pointing at the staging IP (TTL 600).
6. **First release.** GitHub, Actions, Build and deploy, Run workflow. Staging goes live within a few minutes. Sign in with the staging admin's email and the password in `/gaja-board/staging/first-super-admin-password`, then change it.
7. **Production cut-over**, when staging works. The site is unavailable for about 5 minutes, so choose a quiet time.
   1. If real reports are already in the old production database, move them first (see [Moving data from the old setup](#moving-data-from-the-old-setup)). Otherwise production starts empty.
   2. At GoDaddy, delete the CNAME record `gajacapital` (it points to the old load balancer) and add an A record `gajacapital` pointing at the production IP (TTL 600). Switch DNS before the release, so the new server can get its HTTPS certificate on the first try.
   3. Approve the waiting production release (or re-run the production job). The server deploys within a minute, Caddy gets the certificate, and the job turns green when production reports the commit. If the certificate has not arrived after 10 minutes, run `sudo gaja restart caddy` on the server.
   4. Sign in with the production admin's email and the password in `/gaja-board/prod/first-super-admin-password`, then change it.
   5. Keep the old setup for a day, then retire it.

## Day to day

- **Release:** push to `main`. Test on staging. Approve the production job when it is ready.
- **Roll back:** in GitHub Actions, open the run of the earlier commit and re-run its jobs; the servers return to that image. In a hurry, on the server: `sudo gaja deploy <commit SHA>` (this pins the server; `sudo gaja resume` follows the channel again).
- **Change the Claude key:** edit its Parameter Store entry, then on the server run `sudo gaja reload` (or wait for the next release).
- **AI questions and answers** are kept for 90 days, then cleared every night before the backup (set `AI_RETENTION_DAYS=<days>` in `/etc/gaja/config` to change it). Super admins see what is stored, and can delete it sooner, under Users and access.

## On a server

Open the Lightsail console, the server, **Connect using SSH**. SSH is open only to this browser console.

| Command | What it does |
|---|---|
| `sudo gaja status` | Running version, containers, health check (details from inside the server), disk space, latest backups |
| `sudo gaja evidence` | Read-only facts for the security evidence pack: ports, containers, permissions, timers, backups, database rights and logging, TLS |
| `sudo gaja logs app` | Recent app logs (also `db`, `caddy`) |
| `sudo gaja backup` | Dump the database now |
| `sudo gaja restore <file>` | Replace the database with a dump (takes a safety dump first) |
| `sudo gaja reload` | Re-read the settings (for example a new Claude key) and restart the app |
| `sudo gaja restart caddy` | Restart a container (`app`, `db` or `caddy`) |
| `sudo gaja deploy <commit>` / `sudo gaja resume` | Pin a version / follow releases again |
| `journalctl -u gaja-update` | What the automatic updater did |

## Backups

- **Nightly database dump** at 00:30 IST to `/srv/data/backups` on the data disk; the last 14 are kept. Just before it, AI question and answer text older than the retention period is cleared.
- **Daily automatic snapshots** of the server and of the data disk at 01:30 IST; Lightsail keeps the last 7. They are stored by AWS, away from the server, and include that night's dump.
- **Restore** from a dump with `sudo gaja restore <file>`. If the server itself is lost, create a new server and disk from the latest snapshots in the Lightsail console (or run `provision.sh` again and restore the dump from a disk snapshot).

## Security, in short

- Only ports 80 and 443 are open to the internet; SSH only from the Lightsail browser console.
- HTTPS with a Let's Encrypt certificate that Caddy renews automatically; TLS 1.2 and 1.3 only; HSTS and the other security headers come from the app.
- The database has no port on the network: only the app and the setup container on the same server reach it. The app signs in with a role that can read and write rows only.
- Database files, backups and every secret are on the separate data disk, which Lightsail encrypts at rest. Secret files are readable by root only.
- Database passwords and the session key are generated on the server and never leave it. The Claude key and the first admin password are encrypted in Parameter Store.
- The server's AWS user can only pull this app's images, read its own environment's settings and record the commit it runs. GitHub uses short-lived OIDC credentials limited to `main` and the two environments; it can push images and read which commit each server runs.
- Automatic security updates for Ubuntu and Docker, with a reboot at 03:00 IST when one is needed. The app container runs read-only, as a non-root user.
- Logs hold no board material, questions or answers: the app logs errors by type and code only, and the database logs statements without their values. The public health check says only whether the site is up.
- Sign-in gives one generic message for every failed attempt, so it never reveals which email addresses have accounts, and pauses for 15 minutes after 5 failed attempts.
- With `--alert-email`, Lightsail emails when the server fails its status check or its processor stays above 80% for 15 minutes. It does not notice the app failing while the server is up; the release process checks the app's health on every deploy.

## Moving data from the old setup

The old database is on a private network that only the old app can reach, so moving its data needs a one-off export task inside that network. Do this only if real reports were uploaded to the old production: export it, copy the dump to the new production server's `/srv/data/backups`, then run `sudo gaja restore <file>`.

## Retiring the old AWS setup

Done on 28 November 2026. What follows is the procedure that was used. Kept on purpose: the final database snapshot and the KMS key that encrypts it, the 13-month log groups, the CloudTrail trail and GuardDuty.

After the cut-over has run for a day: delete the CloudFormation stack `GajaBoard` (turn off termination protection first), then the resources it keeps on purpose: the RDS database (turn off deletion protection; take a final snapshot if wanted), the KMS key (schedule deletion), the log groups starting `/gaja-board/` and `aws-waf-logs-gaja-board`, and the S3 buckets for load balancer and CloudTrail logs. GuardDuty can be switched off in its console. This saves about US$90 to 100 a month.
