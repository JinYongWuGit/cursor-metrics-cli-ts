# cursor-usage (standalone)

Standalone CLI that shows your Cursor usage similarly to the editor status bar, with optional dashboard-like detail.

## Install (dev)

```bash
npm install
npm run build
node dist/cli.js status
```

## Commands

- `cursor-usage status` – one-line status output
- `cursor-usage summary` – multi-line summary
- `cursor-usage models` – per-model usage breakdown
- `cursor-usage events` – recent events table
- `cursor-usage export --what events|models|all --format json|csv`

## Common flags

- `--duration 1d|7d|30d|billingCycle`
- `--minimal`
- `--json`
- `--db-path <path>`
- `--verbose`

## Notes

This CLI uses your existing signed-in Cursor session locally by reading Cursor's `state.vscdb` and then calling Cursor's dashboard/usage endpoints. No API key is required.

