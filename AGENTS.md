# NIFTY Paper Desk project instructions

- Read [README.md](README.md) and the relevant [CHANGELOG.md](CHANGELOG.md) entries before changing the desk.
- Update [CHANGELOG.md](CHANGELOG.md) as part of every change. Record the reason, affected behavior or modules, compatibility and data implications, and verification actually performed. Use a local date for delivered work or **Unreleased** for pending work. Preserve prior entries.
- Update [README.md](README.md) when setup, usage, rules, fees, code layout, routes, diagnostics or storage behavior changes.
- Keep paper execution local and the live ticket isolated, manually confirmed, and locked by default. Never use live broker writes for testing. Preserve strategy IDs, browser ledger keys and archive paths unless a requested change requires a documented migration.
- Use placeholders for credentials in all examples. Do not include local generated tick, order and diagnostic records in documentation.


- Commit and push each completed change with its changelog entry to the user-owned repository `https://github.com/darshan-7977/nifty-paper-desk.git`. Verify the remote branch. Keep `.env`, token caches, and generated session records local.

- For rule changes, introduce a new replay revision or named version and preserve earlier runnable versions if they remain offered. Keep saved backtest revision labels stable; never relabel new rules as an old version.
