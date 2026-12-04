from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # shortcut: .env paths resolve from the working directory, run from services/ghost
    model_config = SettingsConfigDict(env_file=("../../.env", ".env"), extra="ignore")

    hedera_network: str = "testnet"
    mirror_node_url: str = "https://testnet.mirrornode.hedera.com"
    ghost_account_id: str = ""
    ghost_private_key: str = ""
    topic_commits: str = ""
    topic_rounds: str = ""
    topic_ledger: str = ""
    ens_name: str = ""
    ghost_url: str = "http://localhost:8001"
    ghost_database_url: str = "sqlite:///ghost.db"
    settlement_url: str = "http://localhost:8002"
    internal_token: str = ""
    ghost_paused: bool = False
    entry_fee_tinybar: str = "50000000"
    fortune_fee_tinybar: str = "100000000"
    max_swap_usd: float = 5.0
    max_daily_usd: float = 50.0
    team_accounts: str = ""
    fortune_llm: bool = False
    seal_lead_seconds: int = 60
    entry_window_seconds: int = 60
    round_seconds: int = 300
    fortune_horizon_seconds: int = 86400


@lru_cache
def get_settings() -> Settings:
    return Settings()
