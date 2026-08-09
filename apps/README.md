# Applications

X-studio is one repository with three application modules:

- `x-time`: browser extension for queue review, draft saving and native X scheduling.
- `xheat`: browser extension for local heat and trend badges on visible posts.
- `x-ketch`: Edge extension plus a local Node.js companion for SQLite, Markdown and Playwright archiving.

They share one source repository and root validation command, but remain separate runtime modules. In particular, X-ketch's local service cannot run inside a Manifest V3 extension because it needs filesystem, SQLite and Playwright access.

The next product-level consolidation can combine the three extension entry points without changing this runtime boundary.
