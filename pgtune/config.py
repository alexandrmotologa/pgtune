"""Environment configuration and safety bounds for pgtune."""

from __future__ import annotations

import os
from dataclasses import dataclass

from dotenv import load_dotenv

load_dotenv()


def _parse_int(name: str, default: int, minimum: int, maximum: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        val = int(raw)
    except ValueError:
        return default
    return max(minimum, min(maximum, val))


@dataclass(frozen=True)
class Settings:
    """Validated runtime settings loaded from environment variables."""

    database_url: str
    supabase_url: str
    supabase_key: str
    statement_timeout_ms: int
    rate_limit_per_min: int
    cors_origins: tuple[str, ...]

    @property
    def execution_mode(self) -> str:
        if self.database_url:
            return "live_postgres"
        if self.supabase_url and self.supabase_key:
            return "live_rpc"
        return "snapshot"


def load_settings() -> Settings:
    """Read current environment variables into an immutable Settings instance."""
    raw_origins = os.getenv("PGTUNE_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
    origins = tuple(origin.strip() for origin in raw_origins.split(",") if origin.strip())
    supabase_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    supabase_key = (
        os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip()
        or os.getenv("SUPABASE_ANON_KEY", "").strip()
    )
    return Settings(
        database_url=os.getenv("PGTUNE_DATABASE_URL", "").strip(),
        supabase_url=supabase_url,
        supabase_key=supabase_key,
        statement_timeout_ms=_parse_int("PGTUNE_STATEMENT_TIMEOUT_MS", 3000, 250, 10_000),
        rate_limit_per_min=_parse_int("PGTUNE_RATE_LIMIT_PER_MIN", 60, 5, 600),
        cors_origins=origins or ("http://localhost:3000",),
    )
