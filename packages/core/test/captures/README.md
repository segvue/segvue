# Captures

The raw input of a session, in the order the core got it: the player's events
(`*-player.json`) or the DevTools panel's requests (`*-panel.json`). The
baseline test replays each one and compares the figures, notes and verdict
with what SegVue 1.1.2 made of it (`../baseline/`).

- `synthetic.ts`: small made-up sessions, one per case that a review found or
  that a planned change touches on purpose.
- `real/`: public test streams played in the built extension by the field run
  (`.github/workflows/field.yml`, `apps/extension/e2e/field.real.ts`). Each was
  cleaned with `sanitizeCapture`: no query or fragment on any address (CMCD
  kept), the same inside manifest text, and no cookie or authorization
  headers. The streams and their manifests belong to their publishers; the
  list is in `apps/extension/e2e/field/streams.ts`.

To record a new real capture, open the player or the panel with `?capture`,
run `globalThis.__segvueCapture()` in its console, and save the result here.
Never commit a raw HAR or a capture of a private stream.

To accept an intended change, add an entry to `../baseline/allowed.json`
(`case`, `path`, `reason`); to record the baseline again on purpose, run
`UPDATE_BASELINE=1 pnpm --filter @segvue/core test`.
