# Contributing to Hakerl

Thank you for helping. Issues and pull requests are welcome in English or German.

## Before you start

- **A bug:** open an issue with the steps that lead to it, what you expected, and the version (Settings → System).
- **An idea:** open an issue first and describe the problem you want to solve. Please wait for an answer before you write a lot of code.
- **A security problem:** do not open an issue. See [SECURITY.md](SECURITY.md).

Two things are decided and will not change: no access without an account (no guests, no public links), and the AI never changes data by itself.

## Set up

[docs/ENTWICKLUNG.md](docs/ENTWICKLUNG.md) explains it step by step (German). In short, with Node.js 22.12 or newer, pnpm and Docker:

```bash
pnpm install
docker compose -f docker-compose.dev.yml up -d   # PostgreSQL
cp .env.example .env
pnpm --filter @hakerl/api db:deploy
pnpm seed                                        # sample data
pnpm dev                                         # http://localhost:5173
```

## Rules for a change

- These have to pass: `pnpm lint`, `pnpm test`, `pnpm build`. For a change of the interface also `pnpm test:e2e`.
- Every rule of how Hakerl behaves has a test. A new rule needs one, too.
- Every endpoint checks the sign-in and the permission, with a test in which a stranger is turned away.
- Tests never call the real AI API. There is a stand-in for it.
- Interface: usable with the keyboard, contrast of at least 4.5:1, targets of at least 44 px on touch devices, colour never the only hint. Use the building blocks in `apps/web/src/components/ui`; the colours and sizes come from `design/tokens.json`.
- Texts of the interface stand in `apps/web/src/i18n/locales/de.json` and `en.json`. Both need the same keys; a test compares them.
- Code and comments are in English, the documents in `docs/` in simple German. If you do not write German, write the text in English and say so in the pull request.
- No secrets, no real names and no real addresses in code, tests and pictures. Use `example.com` or `hakerl.example`.

Letters with numbers such as `A5` or `V79`, and references such as "spec 4.4" in comments, belong to the planning of the maintainers, which is not public. You do not need them; the comment says what matters.

## License of your contribution

Hakerl is under the [AGPL-3.0-only](LICENSE). By contributing you agree that your contribution comes under the same license, and you state that you have the right to submit it. You keep your copyright.

Please follow the [code of conduct](CODE_OF_CONDUCT.md).
