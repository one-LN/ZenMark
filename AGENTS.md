# Repository Guidelines

## Scope

ZenMark is a self-hosted bookmark manager. Keep public repository content limited to source code, docs, sample configuration, and generated assets required to run the app.

## Privacy

- Do not commit `.env`, `data/`, logs, uploaded covers/icons/backgrounds, database files, or personal bookmark exports.
- Keep `.env.example` placeholder-only.
- Treat API keys, access tokens, SMTP credentials, invite codes, and local user paths as private.

## Checks

Before publishing changes, run the smallest relevant checks:

```bash
npm run check:bad-scrape
npm run check:performance-budget
```

Use `node --check <file>` for focused JavaScript syntax checks when touching only a few files.
