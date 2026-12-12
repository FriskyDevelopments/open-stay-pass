# Deploy Open Stay Pass on Hostinger

[![Deploy on Hostinger](https://assets.hostinger.com/vps/deploy.svg)](https://www.hostinger.com/docker-hosting?compose_url=https://raw.githubusercontent.com/FriskyDevelopments/open-stay-pass/refs/heads/main/deploy/hostinger/docker-compose.yml)

The button opens Hostinger's Docker VPS checkout with
[`deploy/hostinger/docker-compose.yml`](../deploy/hostinger/docker-compose.yml)
loaded in Docker Manager. The same file runs on any Docker host.

## What you get

- The Open Stay Pass server, with its database (MySQL 8.4) in the same project.
- Automatic HTTPS through Caddy for the domain you set.
- Owner sign-in set up on first run. No outside login service.
- Server secrets created on first start and kept in the `app-data` volume.

## Steps

1. Press the button and finish the VPS checkout.
2. In Docker Manager, set `DOMAIN` to a domain that points at the VPS, or to the
   VPS hostname Hostinger gives you. Set `MYSQL_PASSWORD` to a long random value.
3. Deploy. On first start the app container prints a setup code:

   ```
   [Open Stay Pass] Setup code: …
   ```

4. Open `https://<your DOMAIN>/setup`, enter the code, and choose the owner email
   and password (12+ characters). That's your sign-in from then on, at `/login`.

## What needs more setup

| Feature | Needs |
| --- | --- |
| QR, NFC links, arrival guide | Nothing more |
| Apple Wallet passes | Your Apple Pass Type ID certificate (see the Wallet docs) |
| Google Wallet passes | Your Google Wallet issuer and service account |
| File uploads, AI concierge | The optional storage and AI variables in `.env.example` |

Don't want to manage Apple and Google certificates yourself? Get a free Stay Pass
code at [staypass.dev](https://staypass.dev) and issue signed Wallet passes from
the hosted service instead.

## Updating

The compose file pulls `ghcr.io/friskydevelopments/open-stay-pass:latest`. In
Docker Manager, pull the image again and restart the project. Your data stays in
the `app-data` and `db-data` volumes.
