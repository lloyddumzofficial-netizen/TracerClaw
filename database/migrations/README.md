# Ordered Migrations

Run these files in numeric order for a fresh DesaynClaw database.

The files are copied from the existing production SQL scripts without changing
SQL behavior. This directory is the canonical forward path for future database
changes; the root-level SQL files are historical references.

## Current Order

1. `001_setup_base.sql`
2. `002_setup_auth.sql`
3. `003_setup_payments.sql`
4. `004_setup_dodo_payments.sql`
5. `005_setup_zip_cache.sql`
6. `006_add_reviews.sql`
7. `007_add_billing_columns.sql`
8. `008_add_project_failure_tracking.sql`
9. `009_add_performance_indexes.sql`
10. `010_enable_projects_rls.sql`
11. `011_harden_projects_rls.sql`
12. `012_fix_projects_select_policy.sql`
13. `013_secure_payment_proofs.sql`
14. `014_add_financial_atomic_rpcs.sql`
15. `015_add_scalability_admin_rpcs.sql`
16. `016_add_scalability_public_stats_rpcs.sql`
17. `017_add_palette_studio_gate.sql`
18. `018_add_profile_avatar_public_stats.sql`
19. `019_setup_paymongo_payments.sql`
20. `020_setup_user_integrations.sql`
21. `021_generation_attempt_idempotency.sql`
22. `022_fix_generation_attempt_charge_parameter.sql`
23. `023_fix_generation_attempt_timestamp_type.sql`
24. `024_mockup_studio.sql`
25. `025_repair_mockup_billing_rpc.sql`
26. `026_expand_mockup_garment_catalog.sql`
27. `027_guard_paid_credits_and_precision_refunds.sql`
28. `028_log_dodo_credit_grants.sql`
29. `029_persist_project_reviews.sql`
30. `030_secure_referrals.sql`
31. `031_harden_referral_identity_and_qualification.sql`
32. `032_referral_reward_acknowledgements.sql`
33. `033_require_google_for_referral_rewards.sql`
34. `034_lifetime_referral_reward_cap.sql`
35. `035_version_payment_catalog.sql`
36. `036_artwork_edits.sql` — Optional selective garment editing, independent billing, versioned Apply/Restore. Deploy before enabling `ARTWORK_EDITS_MODE`.
37. `037_google_welcome_trial.sql` — Unified Google welcome/referral invitee trial, atomic daily budget, and durable abuse-prevention receipts. Deploy disabled, backfill, then activate using `docs/google-welcome-trial.md`.

Run `npm run migrations:check` before every deployment. It verifies that the
ordered migration files are sequential and that this manifest contains every
file. Production dependency readiness is verified separately by the
authenticated deep-health endpoint.

## Historical Root Scripts

The root `database/*.sql` files remain for audit history. Do not mix root-level
scripts with this ordered directory during a fresh setup.

`setup_refunds.sql` and `setup_increment_credits.sql` are intentionally not part
of this ordered migration path because the current atomic RPC migrations replace
that older refund/credit approach.
`038_design_extract.sql` — Admin-only Design Extract projects and durable layer operations (3-day retention).

- `039_design_extract_billing.sql` — Atomic Design Extract reservations, server-set tariffs, and one-time settlement/refunds.

- `040_design_extract_processing.sql` — Optional Workflow driver, atomic outbox, processing leases, per-user concurrency, and stale-run fencing. Existing jobs remain on the legacy driver; billing mode is unchanged.

- `041_design_extract_sam2.sql` — Adds SAM 2 automatic/manual models to the existing job-claim allowlist, retaining legacy recovery. No tariff, refund, privilege or access-policy changes.

- `042_design_extract_local_processor.sql` — Isolates new local Design Extract jobs from hosted workers while using the existing reservation and review functions.
- `043_design_refined.sql` — Adds the local Design Refined batch and refunds the held 2 Claws when fewer than three previews are saved. Apply after 042, then set `DESIGN_REFINED_ENABLED=true` locally.
- `044_design_extract_finish_bundle.sql` — Adds the opt-in 1-Claw Upscale + SVG allowance for accepted Nano Banana batches in local paid Design Extract. Apply after 043.
- `045_polar_payments.sql` — Adds the Polar checkout ledger and atomic Claw fulfillment for signed paid orders.
- `046_paddle_sandbox_claws.sql` — Records one isolated sandbox Claw grant per completed Paddle test transaction.
- `047_garment_pair_claims.sql` — Adds paired Garment projects and atomic per-side Claw reservations. Apply before enabling `GARMENT_PAIR_ENABLED=1`.
- `048_garment_pair_side_retry.sql` — Adds atomic, replay-safe retry claims for refunded Garment sides. Apply after 047 before deploying the side Retry feature.
- `049_upscale_credits.sql` — Adds the standalone Upscaler wallet, 2K/4K reservations and refunds, and the ₱89 QR Ph pack. Apply before deploying the new Upscaler and checkout.
- `050_paymongo_qrph_references.sql` — Repairs missing QR Ph payment intent and method columns on existing PayMongo ledgers, preserves unique intent references, and reloads the Data API schema.
- `051_upscale_credit_packs.sql` — Adds 25/50-credit packs and separate atomic Dodo Upscale fulfillment. Apply with the matching checkout and webhook release.
