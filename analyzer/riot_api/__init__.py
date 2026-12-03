"""Coletor e normalizador da API local do Riot Client / Valorant."""

from .cli import run_riot_cli
from .client import RiotApiError, RiotLocalClient
from .lockfile import (
    DEFAULT_LOCKFILE_PATH,
    LockfileInfo,
    RiotClientNotRunningError,
    read_lockfile,
)
from .normalizer import normalize_riot_match

__all__ = [
    "DEFAULT_LOCKFILE_PATH",
    "LockfileInfo",
    "RiotApiError",
    "RiotClientNotRunningError",
    "RiotLocalClient",
    "normalize_riot_match",
    "read_lockfile",
    "run_riot_cli",
]
