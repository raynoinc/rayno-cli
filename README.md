# rayno

A menu that installs and runs Rayno on a Linux server. One Bash file; nothing to remember but its name.

```
1) Install        new installation: brand, domain, edition
2) Upgrade        Rayno or the frontend, to the newest version
3) Status         version, addresses, services, last backup
4) Logs           follow the logs of a service
5) Backup         back up the database and keys now
6) Restart        restart or start the services
7) Stop           take the site offline
8) Custom install also choose version, currency, ports, frontend
9) Add frontend   serve your own site on the domain
```

## Install

Requirements: Linux, Bash 4+, Docker with Compose v2.20+, openssl, ports 80 and 443 free (Rayno brings its own Caddy, which
obtains TLS certificates).

1. Point DNS `api.`, `dash.`, `console.` and `storage.` of the domain at the server (plus the domain and `www.` with a
   frontend).
2. Once per server:

   ```bash
   sudo curl -fsSL https://raw.githubusercontent.com/raynoinc/rayno-cli/stable/launcher -o /usr/local/bin/rayno && sudo chmod 755 /usr/local/bin/rayno && sudo rayno
   ```

3. Choose **Install** and give the brand (`acme`), the domain (`example.com`) and the edition (`full`, `shop` or `content`).
   The first time it asks for a GitHub name and an access token, see below.
4. Open `https://dash.<domain>` and finish setup. Choose S3 as the storage provider.

From then on `sudo rayno` opens the menu. It loads the newest version of the `stable` branch every time, so there is nothing to
update; when GitHub does not answer it uses the last one it got. It finds the installations in `/opt` itself.

**Upgrade** asks what to upgrade when there is a frontend, and takes the newest version on Enter. Rayno is backed up first;
a frontend that does not start goes back to the version it had.

**Add frontend** puts any website you have as a Docker image on the domain and `www.`: a shop, a blog, a company site. It asks
for the image, its version and the port it listens on, and undoes everything when the site does not answer. The frontend
reaches the API at `RAYNO_API_URL`. Its other settings go under `environment` of `frontend` in `compose.yml`; choose
**Restart** afterwards.

**Install** takes the newest release, currency IRT, ports 80 and 443 and no frontend; **Custom install** asks for each.
The currency cannot be changed after the first start. Other ports only work when a proxy in front forwards the internet's 80
and 443 to them, because Let's Encrypt connects on those.

First-time setup has no login, so it is accepted only from the address of your SSH session. Behind a CDN the server sees the
CDN's address: point DNS straight at the server until setup is done.

### The token

A classic personal access token with `read:packages` and nothing else. Never add `repo`: that gives source code, with write
access, to anyone who gets into the server. Only the images need it, not this menu. Docker keeps one login per registry, so a private frontend on
`ghcr.io` must be readable with the same token. Docker keeps the token in `/root/.docker/config.json`. Use one per server, so it
can be revoked alone. When it expires, the menu asks for a new one.

## What it writes

`/opt/<brand>` holds `compose.yml`, `Caddyfile`, `backup.sh`, `.env` and `api.env`. The last two contain the passwords and
encryption keys: they cannot be regenerated, so keep a copy somewhere safe. Data is in Docker volumes named `<brand>_*`.

Every night, and before each upgrade, the database and the keys are saved to `/opt/<brand>/backups` (kept 14 days;
`BACKUP_HOUR_UTC` and `BACKUP_KEEP_DAYS` in `.env`). Copy that folder to another machine. Uploaded media is not in it.
Migrations only go forward, so going back to an older version means restoring a backup.

**Restore** lists the ten newest backups and puts one back: the database and the keys, with the Rayno version that made it.
The current state is backed up first, and its file is named when the restore ends, so a restore can be undone the same way.
Uploaded files (MinIO) are not in a backup and are not touched. Each backup records its version in a `.version` file next to
the dump; backups from before that have none, and the menu asks for the version.

## Development

```bash
node --test     # Node 20+, Bash and openssl; Docker and the network are faked
```

**A push to `stable` runs as root on every server the next time someone opens the menu.** Work goes to `main`; move `stable`
forward only after `node --test` passes on the exact commit, with `git push origin main:stable` (fast-forward only). Limit who
can push to `stable`. `launcher` is the exception: servers keep the copy they were installed with, so a server installed
before this change keeps reading `main` until its `launcher` is replaced with the command above.

`test/expected` holds the complete files of one installation. When a change to them is intended, edit them by hand.
