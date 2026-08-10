"""Configuration. Everything env-driven so the same code runs on your laptop,
in GitHub Actions, and on Vercel without edits."""

from __future__ import annotations

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    # --- database -------------------------------------------------------
    database_url: str = Field(
        default="postgresql://nahj:nahj@localhost:5432/nahj",
        description="Postgres connection string. Neon and Supabase both give you one.",
    )

    # --- LLM ------------------------------------------------------------
    # One place to change the model. That was the requirement, and it is why
    # there is no framework in between: swapping providers is editing a string.
    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"

    model_transcript: str = "deepseek/deepseek-v4-flash"
    model_recommend: str = "deepseek/deepseek-v4-pro"
    model_normalize: str = "deepseek/deepseek-v4-flash"

    # Hard stop. Checked before every call against the recommendation table.
    # A runaway loop should cost you a few cents, not the whole balance.
    llm_monthly_budget_usd: float = 5.0
    llm_max_output_tokens: int = 2048
    llm_timeout_seconds: int = 90

    # --- scraping -------------------------------------------------------
    # Identify yourself. qeeem and unirate are small volunteer projects too.
    user_agent: str = (
        "NahjBot/0.1 (+https://github.com/nahj/nahj; student course guide; "
        "contact: swager2014@gmail.com)"
    )
    request_delay_seconds: float = 1.5
    request_timeout_seconds: int = 30
    max_retries: int = 3

    # --- source URLs ----------------------------------------------------
    # Hardcoded on purpose. There are about fifteen of these and they rarely
    # move. An "agent that discovers documents" would be slower, costlier and
    # less reliable than this list plus a weekly diff.
    ccis_base: str = "https://units.imamu.edu.sa/colleges/ComputerAndInformation"
    admission_announcements: str = (
        "https://units.imamu.edu.sa/deanships/admission/announcements/Pages/default.aspx"
    )
    unirate_base: str = "https://unirate.xyz"
    unirate_university_slug: str = "imamu"
    qeeem_base: str = "https://qeeem.com"
    qeeem_university_slug: str = "imamu"
    box_shared_link: str = "https://app.box.com/s/wlrcpuv7bm0qqvxjwx67dj9taaadfhl2"

    banner_base: str = "https://bstss.imamu.edu.sa"
    banner_session_file: str = ".banner_session.json"
    banner_profile_dir: str = ".banner_profile"

    # --- behaviour ------------------------------------------------------
    log_level: str = "INFO"
    dry_run: bool = False


@lru_cache(maxsize=1)
def settings() -> Settings:
    return Settings()
