# rayno

A menu that installs and runs Rayno on a Linux server. One Bash file; nothing to remember but its name.

```
1) Install        new installation: brand, domain, edition
2) Upgrade        move to another version (backs up first)
3) Status         version, addresses, services, last backup
4) Logs           follow the logs of a service
5) Backup         back up the database and keys now
6) Restart        restart or start the services
7) Stop           take the site offline
8) Update menu    get the newest version of this menu
9) Custom install also choose version, currency, ports, storefront
```

## Install

Requirements: Linux, Bash 4+, Docker with Compose v2.20+, openssl, ports 80 and 443 free (Rayno brings its own Caddy, which
obtains TLS certificates).

1. Point DNS `api.`, `dash.`, `console.` and `storage.` of the domain at the server (plus the domain and `www.` with a
   storefront).
2. Log in with a GitHub account that can read Rayno's packages. The password is a token, see below.

   ```bash
   sudo docker login ghcr.io
   ```

3. Get the menu and open it:

   ```bash
   sudo docker run --rm --pull always -v /usr/local/bin:/out ghcr.io/raynoinc/rayno-cli && sudo rayno
   ```

4. Choose **Install** and give the brand (`acme`), the domain (`example.com`) and the edition (`full`, `shop` or `content`).
5. Open `https://dash.<domain>` and finish setup. Choose S3 as the storage provider.

From then on `sudo rayno` opens the menu. It finds the installations in `/opt` itself.

**Install** takes the newest release, currency IRT, ports 80 and 443 and no storefront; **Custom install** asks for each.
The currency cannot be changed after the first start. Other ports only work when a proxy in front forwards the internet's 80
and 443 to them, because Let's Encrypt connects on those.

First-time setup has no login, so it is accepted only from the address of your SSH session. Behind a CDN the server sees the
CDN's address: point DNS straight at the server until setup is done.

### The token

A classic personal access token with `read:packages` and nothing else. Never add `repo`: that gives source code, with write
access, to anyone who gets into the server. Docker keeps the token in `/root/.docker/config.json`. Use one per server, so it
can be revoked alone. When it expires, the menu asks for a new one.

## What it writes

`/opt/<brand>` holds `compose.yml`, `Caddyfile`, `backup.sh`, `.env` and `api.env`. The last two contain the passwords and
encryption keys: they cannot be regenerated, so keep a copy somewhere safe. Data is in Docker volumes named `<brand>_*`.

Every night, and before each upgrade, the database and the keys are saved to `/opt/<brand>/backups` (kept 14 days;
`BACKUP_HOUR_UTC` and `BACKUP_KEEP_DAYS` in `.env`). Copy that folder to another machine. Uploaded media is not in it.
Migrations only go forward, so going back to an older version means restoring a backup.

## Development

```bash
node --test            # Node 20+, Bash and openssl; Docker is faked
bash publish.sh        # tests, builds and pushes ghcr.io/raynoinc/rayno-cli:latest
```

`test/expected` holds the complete files of one installation. When a change to them is intended, edit them by hand.
