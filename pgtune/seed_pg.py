"""Deterministic PostgreSQL corpus seeder for local Docker and direct DSN runs."""

from __future__ import annotations

import argparse
import os
import sys

import psycopg

SCALE_PRESETS = {
    "compact": {"tickets": 12_000, "policy_tenants": 150, "policy_windows": 20, "docs": 4_000},
    "standard": {"tickets": 25_000, "policy_tenants": 250, "policy_windows": 24, "docs": 8_000},
    "full": {"tickets": 50_000, "policy_tenants": 400, "policy_windows": 25, "docs": 12_000},
}


def seed_database(dsn: str, scale: str = "standard") -> dict[str, int]:
    """Seed deterministic tickets, temporal policies, and 128-dim pgvector docs."""
    if scale not in SCALE_PRESETS:
        raise ValueError(f"Unsupported scale '{scale}'. Choose one of: {', '.join(SCALE_PRESETS)}")

    cfg = SCALE_PRESETS[scale]
    tickets_n = cfg["tickets"]
    tenants_n = cfg["policy_tenants"]
    windows_n = cfg["policy_windows"]
    docs_n = cfg["docs"]

    with psycopg.connect(dsn, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.pgtune_tickets (id, tenant_id, created_at, status, amount_cents, error_code, subject)
                SELECT
                    g,
                    CASE
                        WHEN g % 100 = 0 THEN 'tenant_rare'
                        WHEN g % 100 < 9 THEN 'tenant_small'
                        WHEN g % 100 < 27 THEN 'tenant_std'
                        WHEN g % 100 < 55 THEN 'tenant_growth'
                        ELSE 'tenant_mega'
                    END,
                    timestamptz '2026-12-01 00:00:00+00' - make_interval(secs => (g * 2629) % 31536000),
                    (ARRAY['open', 'pending', 'resolved', 'escalated'])[1 + (g % 4)],
                    1500 + ((g * 7919) % 240000),
                    CASE
                        WHEN g % 83 = 0 THEN 'ERR-402'
                        WHEN g % 53 = 0 THEN 'ERR-503'
                        WHEN g % 37 = 0 THEN 'ERR-429'
                        WHEN g % 29 = 0 THEN 'TIMEOUT-90'
                        WHEN g % 17 = 0 THEN 'INV-884'
                        ELSE 'OK-200'
                    END,
                    CASE
                        WHEN g % 83 = 0 THEN 'Payment gateway rejected card renewal'
                        WHEN g % 53 = 0 THEN 'Upstream inference worker returned service unavailable'
                        WHEN g % 37 = 0 THEN 'Burst API quota exceeded during nightly sync'
                        WHEN g % 29 = 0 THEN 'Webhook delivery exceeded 90 second deadline'
                        WHEN g % 17 = 0 THEN 'Invoice reconciliation mismatch after partial refund'
                        ELSE 'Routine workspace telemetry checkpoint completed'
                    END
                FROM generate_series(1, %s) AS g
                ON CONFLICT (id) DO NOTHING;
                """,
                (tickets_n,),
            )

            cur.execute(
                """
                INSERT INTO public.pgtune_tickets_opt (id, tenant_id, created_at, status, amount_cents, error_code, subject)
                SELECT id, tenant_id, created_at, status, amount_cents, error_code, subject
                FROM public.pgtune_tickets
                ON CONFLICT (id) DO NOTHING;
                """
            )
            cur.execute(
                """
                INSERT INTO public.pgtune_tickets_cover (id, tenant_id, created_at, status, amount_cents, error_code, subject)
                SELECT id, tenant_id, created_at, status, amount_cents, error_code, subject
                FROM public.pgtune_tickets
                ON CONFLICT (id) DO NOTHING;
                """
            )

            cur.execute(
                """
                INSERT INTO public.pgtune_policies (id, tenant_id, policy_name, tier, valid_from, valid_to)
                SELECT
                    (t - 1) * %s + w,
                    'org_' || lpad(t::text, 3, '0'),
                    'SLA Window ' || w,
                    (ARRAY['starter', 'pro', 'enterprise'])[1 + ((t + w) % 3)],
                    DATE '2025-01-01' + ((w - 1) * 30 + (t % 7)),
                    DATE '2025-01-01' + (w * 30 + (t % 7))
                FROM generate_series(1, %s) AS t
                CROSS JOIN generate_series(1, %s) AS w
                ON CONFLICT (id) DO NOTHING;
                """,
                (windows_n, tenants_n, windows_n),
            )

            cur.execute(
                """
                INSERT INTO public.pgtune_docs (id, tenant_id, category, title, embedding)
                SELECT
                    g,
                    CASE
                        WHEN g % 100 = 0 THEN 'tenant_rare'
                        WHEN g % 100 < 9 THEN 'tenant_small'
                        WHEN g % 100 < 27 THEN 'tenant_std'
                        WHEN g % 100 < 55 THEN 'tenant_growth'
                        ELSE 'tenant_mega'
                    END,
                    (ARRAY['runbook', 'postmortem', 'billing', 'security'])[1 + (g % 4)],
                    'Engineering note ' || g,
                    (
                        SELECT (array_agg(round((sin((g * 0.137) + d * 0.31) + cos((g * 0.071) - d * 0.19))::numeric, 4)::float4 ORDER BY d))::vector(128)
                        FROM generate_series(1, 128) AS d
                    )
                FROM generate_series(1, %s) AS g
                ON CONFLICT (id) DO NOTHING;
                """,
                (docs_n,),
            )

            cur.execute("VACUUM ANALYZE public.pgtune_tickets;")
            cur.execute("VACUUM ANALYZE public.pgtune_tickets_opt;")
            cur.execute("VACUUM ANALYZE public.pgtune_tickets_cover;")
            cur.execute("VACUUM ANALYZE public.pgtune_policies;")
            cur.execute("VACUUM ANALYZE public.pgtune_docs;")

            counts: dict[str, int] = {}
            for table in (
                "pgtune_tickets",
                "pgtune_tickets_opt",
                "pgtune_tickets_cover",
                "pgtune_policies",
                "pgtune_docs",
            ):
                cur.execute(f"SELECT count(*) FROM public.{table}")
                counts[table] = int(cur.fetchone()[0])
            return counts


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed pgtune PostgreSQL lab tables deterministically.")
    parser.add_argument("--scale", choices=tuple(SCALE_PRESETS), default="standard")
    parser.add_argument("--dsn", default=os.getenv("PGTUNE_DATABASE_URL", ""))
    args = parser.parse_args()

    if not args.dsn:
        print("Error: set PGTUNE_DATABASE_URL or pass --dsn.", file=sys.stderr)
        return 1

    counts = seed_database(args.dsn, scale=args.scale)
    print(f"Seeded pgtune ({args.scale}): {counts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
