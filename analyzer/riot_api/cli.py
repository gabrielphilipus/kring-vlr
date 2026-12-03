"""Interface CLI JSON para o coletor local da API do Riot Client (--riot-api)."""

import argparse
import json
from typing import Any

from .client import RiotApiError, RiotLocalClient
from .lockfile import RiotClientNotRunningError
from .normalizer import normalize_riot_match


def _emit(payload: dict[str, Any]) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def run_riot_cli(argv: list[str]) -> int:
    """
    Executa subcomandos --riot-api (status, list-customs, fetch-match)
    emitindo exclusivamente JSON estruturado no stdout.
    """
    parser = argparse.ArgumentParser(
        prog="analyzer --riot-api",
        description="Coletor local de partidas personalizadas via API do Riot Client",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_status = sub.add_parser("status", help="Verifica se Riot Client e sessão local estão ativos")
    p_status.add_argument("--lockfile", default=None, help="Caminho customizado do lockfile (opcional)")
    p_status.add_argument("--shooter-log", default=None, help="Caminho customizado do ShooterGame.log")

    p_list = sub.add_parser("list-customs", help="Lista últimas partidas custom do histórico local")
    p_list.add_argument("--start-index", type=int, default=0)
    p_list.add_argument("--end-index", type=int, default=20)
    p_list.add_argument("--limit", type=int, default=10)
    p_list.add_argument("--no-enrich", action="store_true", help="Não buscar resumo detalhado por partida")
    p_list.add_argument("--lockfile", default=None)
    p_list.add_argument("--shooter-log", default=None)

    p_fetch = sub.add_parser("fetch-match", help="Baixa e normaliza uma partida específica")
    p_fetch.add_argument("--match-id", required=True, help="MatchID retornado pelo list-customs")
    p_fetch.add_argument("--friendly-team", choices=["Blue", "Red"], default=None)
    p_fetch.add_argument("--ally-roster", default=None, help="5 nicks aliados separados por vírgula")
    p_fetch.add_argument("--lockfile", default=None)
    p_fetch.add_argument("--shooter-log", default=None)

    args = parser.parse_args(argv)
    client = RiotLocalClient(
        lockfile_path=args.lockfile,
        shooter_log_path=args.shooter_log,
    )

    try:
        if args.command == "status":
            status_data = client.get_status()
            _emit({"type": "riot_status", "ok": True, "data": status_data})
            return 0

        if args.command == "list-customs":
            data = client.list_custom_matches(
                start_index=args.start_index,
                end_index=args.end_index,
                limit=args.limit,
                enrich_summary=not args.no_enrich,
            )
            _emit({"type": "riot_matches", "ok": True, "data": data})
            return 0

        if args.command == "fetch-match":
            raw_match, ctx = client.get_match_details(args.match_id)
            normalized = normalize_riot_match(
                raw_match=raw_match,
                user_puuid=ctx.get("puuid"),
                ally_roster=args.ally_roster,
                friendly_riot_team=args.friendly_team,
            )
            _emit({"type": "riot_match_details", "ok": True, "data": normalized})
            return 0

    except RiotClientNotRunningError as err:
        _emit({"type": "error", "ok": False, "code": "RIOT_NOT_RUNNING", "error": str(err)})
        return 1
    except RiotApiError as err:
        _emit({"type": "error", "ok": False, "code": err.code, "error": str(err)})
        return 1
    except Exception as err:
        _emit({"type": "error", "ok": False, "code": "UNEXPECTED_ERROR", "error": str(err)})
        return 1

    return 1
