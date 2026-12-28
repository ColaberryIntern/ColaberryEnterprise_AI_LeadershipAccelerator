# Ali's email signature line (Synapse Connect SC8.4)

Paste this as the last line of your email signature. Nothing else in the signature changes, and no code touches it (R5_DESIGN_NOTE.md D8).

```
See what AI could do for your business: https://enterprise.colaberry.ai/ali?s=sig
```

## What the link does

- It opens your card at `/ali`, the same card your printed QR code opens.
- Every visit through it is attributed to the standing field source **Email signature** (slug `email-signature`, code `sig`). That is the source shown under "Where Ali met them" in Admin leads and on the lead's 360 profile.
- The source is seeded at every backend boot, active, with no owner. Starting or stopping an event in admin never switches it off.

## Checking it after the Release 5 deploy

1. Open https://enterprise.colaberry.ai/ali?s=sig in a private window and tap one tile.
2. In Admin leads, "Where Ali met them" lists **Email signature**.
3. A visitor who then taps Exchange, saves a blueprint or creates an account shows up as a lead met through the email signature.

If the backend log shows `SchemaInvariantViolation` with `field_lead_sources:email-signature`, another row already holds the slug `email-signature` or the code `sig`. Until it is fixed, signature visits count as printed-card visits. The fix is in `directives/run-synapse-connect.md` (edge cases).
