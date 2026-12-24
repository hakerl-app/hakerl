# Security

## Report a vulnerability

Please do not open a public issue. Use **Security → Report a vulnerability** in this repository on GitHub. Only the maintainers can read that report.

Helpful are: the version (Settings → System), what an attacker needs, the steps, and what they can reach. Please do not test on servers of other people.

You get an answer as soon as possible. Hakerl is a small project without a guaranteed response time and without a bounty.

## Supported versions

Only the newest version gets fixes. [docs/UPDATE.md](docs/UPDATE.md) explains how to update; an admin can also do it in the app under Settings → System.

## How Hakerl protects data

- Passwords are stored with Argon2id. Two-factor sign-in, passkeys and a lock after failed attempts are built in.
- The key of the AI, the secrets of two-factor sign-in and of webhooks are stored encrypted (AES-256-GCM) with `APP_SECRET` from the server and never reach the browser.
- An address on the internet needs `PUBLIC_MODE=true` and two-factor sign-in for everybody: [docs/BETRIEB-INTERNET.md](docs/BETRIEB-INTERNET.md).
- Hakerl sends no usage data to anybody. It contacts other servers only for functions you turn on: the AI (Anthropic), push and e-mail notifications, Microsoft sign-in, calendars, webhooks and the search for updates.
