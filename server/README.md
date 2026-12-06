# BikriPro on your own VPS (many shops, one server)

One VPS serves every shop. Each shop has its own address (`rupa.bikripro.com.bd`) and **its own PostgreSQL
database** (`bikripro_shop_rupa`); shops never share data, sign-ins or photos. The shop app and API are the
same code as a single-shop BikriPro (`backend/`, `frontend/`), and every shop database is built from the same
`supabase/migrations`. You run all shops from the **super admin panel** at `admin.<your domain>`.

```
Browser ──HTTPS──> Caddy ──> Node (127.0.0.1:8788) ──> PostgreSQL: bikripro_shop_<shop>   (one per shop)
                                 │                       bikripro_control           (shops, plans, payments, admins)
                                 ├─ <shop>.<domain>   the BikriPro web app + /api on that shop's database
                                 ├─ admin.<domain>    super admin panel
                                 └─ <domain>          public website (plans, free-trial requests, "go to my shop")
```

## First setup (once, on a fresh Ubuntu 24.04 VPS)

1. DNS for the domain (DNS only, no proxy): `A  @  <VPS IP>`, `A  www  <VPS IP>`, `A  *  <VPS IP>`.
2. Log in to the VPS as root (`ssh root@<VPS IP>`) and run:
   ```
   curl -fsSL https://raw.githubusercontent.com/CodeWithRoni/BikriPro/main/server/deploy/install.sh | bash -s -- bikripro.com.bd you@example.com
   ```
   (A private repository: download `install.sh` yourself and run it with
   `BIKRIPRO_REPO=https://<read-only token>@github.com/CodeWithRoni/BikriPro.git`.)
   It installs PostgreSQL 16, Node.js 22, Caddy (automatic HTTPS), the firewall, swap and nightly backups,
   downloads BikriPro from GitHub, builds it on the server and starts it.
3. Create your admin sign-in (the password is typed, never shown or saved in history):
   `sudo -u bikripro bikripro admin:password <your-name>`

## Super admin panel (`https://admin.<your domain>`)

Pages: Dashboard (income for 12 months, shops, renewals, server and backup status), Shops (each shop's own page:
usage, payments, receipts, notes, SMS log), Trial requests (from the website), Payments (filters, Excel download,
printable receipts), Plans, Server (disk, memory, CPU, database sizes, nightly copies) and Settings.
Light and dark themes, English and Bangla.

- **New shop:** name, address, plan, owner phone and (optionally) the first payment. BikriPro creates the shop's
  database and shows the owner's sign-in once: username `admin`, a random password and a random security PIN.
  Give them to the owner; they change the password after signing in.
- **Forgot password:** shop page → *Reset owner password* makes a new password and PIN (shown once) and signs
  every device of that shop out.
- **Subscriptions:** each shop has a plan and a paid-until date. Recording a payment moves the date forward by the
  plan's months. Settings: plan prices, free-trial days, warning days (the shop's Administrator sees "renew soon")
  and grace days. After the grace days the shop pauses itself (its users see "Shop paused"); recording a payment
  opens it again at once. Shops you pause by hand stay paused until you resume them.
- **Renewal SMS:** Settings → Renewal SMS (any https SMS gateway link with `{api_key}`, `{sender_id}`, `{number}`,
  `{message}`, or OneCodeSoft). Every day after the chosen hour, owners whose paid-until date is one of the chosen
  days away get one SMS.
- **Two-step sign-in:** Settings → Two-step sign-in → scan the QR code with Google Authenticator.
  Lost phone: `sudo -u bikripro bikripro admin:2fa-off <name>` on the server.
- **Delete a shop:** keeps a last copy (database + photos) in `backups/` for 7 days; its payments stay in the
  income history.

## Server commands

```
sudo -u bikripro bikripro shop:create rupa "Rupa Fashion House"   # prints the owner's sign-in
sudo -u bikripro bikripro shop:list
sudo -u bikripro bikripro shop:pause rupa | shop:resume rupa
sudo -u bikripro bikripro shop:owner-password rupa                # new owner password + PIN
sudo -u bikripro bikripro migrate                                 # every shop database up to date
sudo -u bikripro bikripro admin:password <name> | admin:2fa-off <name>
```

## Updates

- On the VPS: `bikripro-update` (newest main) or `bikripro-update <commit>`. It builds the new version, copies every
  shop database to `backups/pre-update-<release>`, migrates, restarts. Something wrong? `bikripro-rollback` lists
  releases, `bikripro-rollback previous` goes back one (code only; restore a database from its pre-update copy if
  needed). The last five releases are kept in `/srv/bikripro/releases`.
- From GitHub, the same way as Karvio:
  1. Push to main → **Build & test BikriPro** (`ci.yml`) builds the web app and runs the backend unit tests and
     the API tests (`tests/api`, five shop days on a fresh PostgreSQL).
  2. Actions → **Deploy to VPS** → Run workflow. Only a commit that passed step 1 can go: leave *commit* empty for
     the newest passing main, or give an older passing commit to go back to it.
  3. Actions → **Build BikriPro apps** → Run workflow (server: `vps`) builds the Windows / macOS / Linux / Android /
     iOS apps. They ask for the shop's address (`<shop>.bikripro.bd`) on first start; a tag `v1.2.3` also publishes
     a GitHub Release.

  One-time setup: on the VPS run `bash /srv/bikripro-src/server/deploy/enable-github-deploy.sh <VPS IP>` and add
  the three secrets it prints (`VPS_HOST`, `VPS_KNOWN_HOSTS`, `VPS_SSH_KEY`) under Settings → Secrets and
  variables → Actions. That key can only run `bikripro-update <commit>`.
- API tests locally: start the backend on a fresh database, then `PSQL="psql -d bikripro" bash tests/api/run.sh`
  (`--update` re-records `tests/api/expected` after an intended change).

## Google Drive backup for the shops

Like Karvio, each shop backs up to its owner's own Google Drive with its own Google keys: Shop Setup → Google Drive
shows the steps (make a Google Cloud OAuth client with the redirect address the page shows, e.g.
`https://<shop>.<your domain>/api/drive/callback`), then Save keys → Connect Google Drive → daily time. The Client
secret and the Google sign-in are sealed in the shop's database and never written into a backup file. The admin panel
shows each shop's Drive status (Server page, and the shop's Details).

Optional: `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI=https://<your domain>/oauth/google` in
`/etc/bikripro/bikripro.env` give every shop without its own keys a shared Google project.

## SMS

Like Karvio, each shop sends its customer SMS through its own SMS account — never the super admin's: Shop Setup →
SMS gateway (main switch, templates for MRAM, OneCodeSoft, BulkSMSBD or any GET/POST gateway with
`{api_key} {sender_id} {number} {message} {sms_type}`, test SMS, SMS log) and Shop Setup → SMS settings (which SMS go
out and their messages). With the gateway off, SMS are only written to the SMS log. Only the renewal SMS from you to
shop owners use the gateway in the admin panel (Settings).

## Backups

Every night at 02:30 (Dhaka) `bikripro-backup` dumps every shop database and the shop list, plus all product
photos, to `/srv/bikripro/backups/<date>` (kept 7 days). Set `BIKRIPRO_OFFSITE` (an rclone remote) in
`/etc/bikripro/bikripro.env` to copy them off the VPS too. Each shop can also download its own backup file in the
app (Settings → Backup). Restore one shop:
`sudo -u bikripro pg_restore --clean --if-exists -d bikripro_shop_<shop> /srv/bikripro/backups/<date>/bikripro_shop_<shop>.dump`

## Size

A 2 GB / 2 CPU VPS (with `postgresql-2gb.conf` and 2 GB swap) is comfortable for about 15–25 shops of 2–5 users
each. Watch `free -h` and `df -h` (or the Server page); move to 4 GB when memory stays above 75%.

## Local development

```
createdb bikripro_control                     # as a PostgreSQL user that may create databases
cd server && npm install
BIKRIPRO_DEV_SHOP=demo BIKRIPRO_SCHEME=http PGUSER=… PGPASSWORD=… node cli.mjs shop:create demo "Demo Shop"
BIKRIPRO_DEV_SHOP=demo BIKRIPRO_SCHEME=http PGUSER=… PGPASSWORD=… node main.mjs   # http://localhost:8788 = shop "demo"
```
With `BIKRIPRO_BASE_DOMAIN=bikripro.test` and a hosts/DNS entry for `*.bikripro.test`, the admin panel and every
shop work locally too. A single-shop install (`npm start` in `backend/`, one `DATABASE_URL`) works as before.
