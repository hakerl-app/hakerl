# Hakerl

**Self-hosted tasks, Kanban boards and projects for small teams, with AI that suggests and never decides.**

[Deutsch](README.de.md) · [Install](docs/INSTALL.md) · [Changelog](CHANGELOG.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)

Hakerl replaces Microsoft To Do and Planner, and plans whole projects with a timeline, dependencies and milestones. It runs on your own server with Docker Compose, keeps everything in one PostgreSQL database and works on the desktop, the tablet and the phone. "Hakerl" is Austrian for the little tick on a finished task.

> **Language:** the interface is in English and German; everybody switches with “DE | EN” at the top of the menu. The guides in `docs/`, the commands on the server and the example data are in German.

## What it does

- **Tasks and "My Day":** due dates, reminders, recurring tasks, subtasks, priorities, dependencies, time tracking, a plan for the day by the hour.
- **Projects:** Kanban board, list, table, calendar and timeline (Gantt), dependencies, milestones, subprojects, swimlanes, workload per person, custom fields, notes, customers. No critical path, no sprints.
- **Teamwork:** private or shared projects, roles per project, comments with mentions, approvals, live updates, notifications by push and e-mail. An admin does not see other people's private projects.
- **Automation:** templates, buttons, if-then rules, internal request forms, weekly reports.
- **AI (optional):** turns text or a photo into tasks, breaks work down, drafts a project, summarises. Uses the Anthropic API with your own key and a monthly budget. Every suggestion is editable and waits for your confirmation. Without a key, everything else works.
- **On the phone:** installable web app (PWA), works offline, share to Hakerl, sign in with Face ID or fingerprint (passkeys).
- **Interfaces:** REST API with tokens, webhooks, calendar feed, import from Microsoft Planner and Trello, export as CSV, Excel and JSON, browser extension, Microsoft sign-in, e-mail to task.
- **Operation:** nightly backup with a tested way back, updates from inside the app, two-factor sign-in, audit log, guides for a public server and for WireGuard.

Hakerl is made for people who have an account. There are no guest accounts and no public share links.

## Install

You need a server with Debian 12 or newer, 4 GB of memory and Docker. [docs/INSTALL.md](docs/INSTALL.md) has every step as a command to copy (German).

To have a look on your own machine:

```bash
git clone https://github.com/hakerl-app/hakerl hakerl && cd hakerl
cp .env.example .env      # read the comments; set the passwords and APP_SECRET
docker compose up -d --build
```

Then open `http://localhost:8080`. [docs/INSTALL.md](docs/INSTALL.md) shows how to create the first admin and how to load the sample data.

## Built with

TypeScript throughout: NestJS, Prisma and PostgreSQL on the server, React, Vite and Tailwind CSS in the browser. Background jobs run in PostgreSQL as well (pg-boss), so there is no Redis. More in [docs/ENTWICKLUNG.md](docs/ENTWICKLUNG.md) (German).

Most of the code was written by Claude Code, an AI coding agent, following a written specification. Over 3,600 unit and API tests and more than 580 browser tests check it.

## Maintainer

Hakerl is maintained by [Daniel Leitgeb](https://github.com/flaash88).

## License

[GNU Affero General Public License 3.0](LICENSE) (AGPL-3.0-only). You may use, change and share Hakerl, also in a company. If you offer a changed version to others over a network, you have to give them its source code.

The fonts Inter and Space Grotesk come under the SIL Open Font License 1.1.
