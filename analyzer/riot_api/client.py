"""Cliente HTTP/HTTPS baseado apenas em stdlib para os endpoints locais do Riot Client e PD do Valorant."""

import base64
import datetime as dt
import json
import os
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from .lockfile import LockfileInfo, RiotClientNotRunningError, read_lockfile
from .mappings import REGION_TO_SHARD, resolve_agent_name, resolve_map_name

_PLATFORM_OBJ = {
    "platformType": "PC",
    "platformOS": "Windows",
    "platformOSVersion": "10.0.19045.1.256.64bit",
    "platformChipset": "Unknown",
}
CLIENT_PLATFORM_B64 = base64.b64encode(
    json.dumps(_PLATFORM_OBJ, separators=(",", ":")).encode("utf-8")
).decode("ascii")

VALORANT_API_VERSION_URL = "https://valorant-api.com/v1/version"
_MATCH_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{8,80}$")
_SHARD_URL_RE = re.compile(r"https://(?:pd|glz-[a-z0-9-]+)\.([a-z0-9]+)\.a\.pvp\.net", re.IGNORECASE)
_FULL_VERSION_RE = re.compile(r"(release-\d+\.\d+-shipping-\d+-\d+)", re.IGNORECASE)
_CI_VERSION_RE = re.compile(r"CI server version:\s*(release-[^\s]+)", re.IGNORECASE)
_BRANCH_RE = re.compile(r"Branch:\s*(release-[^\s]+)", re.IGNORECASE)
_BUILD_VER_RE = re.compile(r"Build version:\s*(\d+)", re.IGNORECASE)
_CHANGELIST_RE = re.compile(r"Changelist:\s*(\d+)", re.IGNORECASE)


class RiotApiError(RuntimeError):
    """Erro estruturado da camada de comunicação com a API da Riot."""

    def __init__(self, message: str, code: str = "RIOT_API_ERROR"):
        super().__init__(message)
        self.code = code


def get_default_shooter_log_path() -> str:
    """Caminho padrão do log do Valorant onde ficam registrados shard e versão."""
    local_app_data = os.environ.get("LOCALAPPDATA", "")
    return os.path.join(local_app_data, "VALORANT", "Saved", "Logs", "ShooterGame.log")


def _local_ssl_context() -> ssl.SSLContext:
    """Contexto TLS sem verificação de CA estritamente para loopback 127.0.0.1 do Riot Client."""
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _format_duration_mmss(duration_ms: int | float | None) -> str:
    total_sec = max(0, round(float(duration_ms or 0) / 1000.0))
    return f"{total_sec // 60:02d}:{total_sec % 60:02d}"


class RiotLocalClient:
    """
    Consulta o servidor local do Riot Client (lockfile) e os endpoints PD do Valorant.
    Mantém tokens e senhas estritamente em memória durante a chamada.
    """

    def __init__(
        self,
        lockfile_path: str | None = None,
        shooter_log_path: str | None = None,
        timeout: float = 10.0,
    ):
        self.lockfile_path = lockfile_path
        self.shooter_log_path = shooter_log_path or get_default_shooter_log_path()
        self.timeout = timeout

    def _http_get_json(
        self,
        url: str,
        headers: dict[str, str],
        is_local: bool = False,
    ) -> Any:
        req = urllib.request.Request(url, headers=headers, method="GET")
        ctx = _local_ssl_context() if is_local else ssl.create_default_context()
        try:
            with urllib.request.urlopen(req, timeout=self.timeout, context=ctx) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return json.loads(raw) if raw.strip() else {}
        except urllib.error.HTTPError as err:
            status = getattr(err, "code", 0)
            if is_local and status in (401, 403, 404):
                raise RiotApiError(
                    "Sessão do Riot Client indisponível ou não autenticada. "
                    "Faça login no Riot Client / Valorant e tente novamente.",
                    code="AUTH_FAILED",
                ) from err
            if status in (401, 403):
                raise RiotApiError(
                    "Token de sessão expirado ou recusado pela Riot. Reabra o Valorant.",
                    code="AUTH_FAILED",
                ) from err
            if status == 404:
                raise RiotApiError(
                    "Recurso ou partida não encontrado na API da Riot.",
                    code="NOT_FOUND",
                ) from err
            raise RiotApiError(
                f"Falha HTTP {status} ao consultar API da Riot.",
                code="HTTP_ERROR",
            ) from err
        except urllib.error.URLError as err:
            if is_local:
                raise RiotClientNotRunningError(
                    "Não foi possível conectar ao Riot Client local. Verifique se o jogo está aberto."
                ) from err
            raise RiotApiError(
                "Erro de rede ao consultar os servidores da Riot.",
                code="NETWORK_ERROR",
            ) from err
        except (json.JSONDecodeError, ValueError) as err:
            raise RiotApiError(
                "Resposta JSON inválida recebida da API.",
                code="INVALID_RESPONSE",
            ) from err

    def _local_get(self, lock: LockfileInfo, path_suffix: str) -> Any:
        return self._http_get_json(
            url=f"{lock.base_url}{path_suffix}",
            headers={
                "Authorization": lock.basic_auth_header,
                "Accept": "application/json",
            },
            is_local=True,
        )

    def _read_shooter_log_text(self, max_bytes: int = 2_000_000) -> str:
        if not self.shooter_log_path or not os.path.isfile(self.shooter_log_path):
            return ""
        try:
            file_size = os.path.getsize(self.shooter_log_path)
            with open(self.shooter_log_path, encoding="utf-8", errors="replace") as fh:
                if file_size > max_bytes:
                    fh.seek(file_size - max_bytes)
                return fh.read()
        except OSError:
            return ""

    def _get_entitlements(self, lock: LockfileInfo) -> tuple[str, str, str]:
        data = self._local_get(lock, "/entitlements/v1/token")
        access_token = str(data.get("accessToken") or "").strip()
        entitlements_jwt = str(data.get("token") or "").strip()
        puuid = str(data.get("subject") or "").strip()
        if not access_token or not entitlements_jwt or not puuid:
            raise RiotApiError(
                "Conta Riot ainda não autenticada no cliente local.",
                code="AUTH_FAILED",
            )
        return access_token, entitlements_jwt, puuid

    def _get_local_account_identity(self, lock: LockfileInfo) -> tuple[str, str]:
        """Tenta ler (riot_id, region) dos endpoints locais opcionais de sessão."""
        riot_id = ""
        region = ""
        try:
            session = self._local_get(lock, "/chat/v1/session")
            if isinstance(session, dict):
                g_name = str(session.get("game_name") or "").strip()
                g_tag = str(session.get("game_tag") or "").strip()
                if g_name and g_tag:
                    riot_id = f"{g_name}#{g_tag}"
                elif g_name:
                    riot_id = g_name
                region = str(session.get("region") or "").strip().lower()
        except Exception:
            pass

        if not region:
            try:
                loc = self._local_get(lock, "/riotclient/region-locale")
                if isinstance(loc, dict):
                    region = str(loc.get("region") or "").strip().lower()
            except Exception:
                pass

        return riot_id, region

    def resolve_shard(self, lock: LockfileInfo, region_hint: str = "") -> str:
        """
        Determina o shard PD da conta (na/eu/ap/kr/pbe).
        Contas BR/LATAM mapeiam automaticamente para o shard 'na'.
        """
        log_text = self._read_shooter_log_text()
        if log_text:
            matches = _SHARD_URL_RE.findall(log_text)
            if matches:
                candidate = matches[-1].lower()
                return REGION_TO_SHARD.get(candidate, candidate)

        region = region_hint
        if not region:
            _, region = self._get_local_account_identity(lock)
        if region:
            mapped = REGION_TO_SHARD.get(region.lower())
            if mapped:
                return mapped

        return "na"

    def resolve_client_version(self, lock: LockfileInfo) -> str:
        """
        Resolve X-Riot-ClientVersion com fallback duplo:
        1) Sessão local do Riot Client (/product-session/v1/external-sessions) e ShooterGame.log
        2) Consulta HTTPS pública a https://valorant-api.com/v1/version
        """
        local_raw_ci_version = ""

        # 1a. API local do Riot Client
        try:
            sessions = self._local_get(lock, "/product-session/v1/external-sessions")
            if isinstance(sessions, dict):
                for _sid, s_info in sessions.items():
                    if not isinstance(s_info, dict):
                        continue
                    version = str(s_info.get("version") or "").strip()
                    if _FULL_VERSION_RE.search(version):
                        return _FULL_VERSION_RE.search(version).group(1)
                    product_id = str(
                        s_info.get("productId")
                        or s_info.get("launchConfiguration", {}).get("productId")
                        or ""
                    ).lower()
                    if "valorant" in product_id and version.lower().startswith("release-"):
                        local_raw_ci_version = version
        except Exception:
            pass

        # 1b. ShooterGame.log local
        log_text = self._read_shooter_log_text()
        if log_text:
            full_matches = _FULL_VERSION_RE.findall(log_text)
            if full_matches:
                return full_matches[-1]

            branches = _BRANCH_RE.findall(log_text)
            builds = _BUILD_VER_RE.findall(log_text)
            changelists = _CHANGELIST_RE.findall(log_text)
            if branches and builds and changelists:
                return f"{branches[-1]}-shipping-{builds[-1]}-{changelists[-1]}"

            ci_matches = _CI_VERSION_RE.findall(log_text)
            if ci_matches:
                ci_ver = ci_matches[-1]
                if "-shipping-" in ci_ver.lower():
                    return ci_ver
                local_raw_ci_version = local_raw_ci_version or ci_ver

        # 2. Fallback HTTPS externo para valorant-api.com
        try:
            ext = self._http_get_json(
                url=VALORANT_API_VERSION_URL,
                headers={"Accept": "application/json", "User-Agent": "kring-vlr/1.2"},
                is_local=False,
            )
            api_ver = str((ext.get("data") or {}).get("riotClientVersion") or "").strip()
            if api_ver:
                return api_ver
        except Exception:
            pass

        if local_raw_ci_version:
            return local_raw_ci_version

        raise RiotApiError(
            "Não foi possível determinar a versão atual do cliente Valorant (X-Riot-ClientVersion).",
            code="VERSION_UNAVAILABLE",
        )

    def _pd_headers(
        self,
        access_token: str,
        entitlements_jwt: str,
        client_version: str,
    ) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {access_token}",
            "X-Riot-Entitlements-JWT": entitlements_jwt,
            "X-Riot-ClientPlatform": CLIENT_PLATFORM_B64,
            "X-Riot-ClientVersion": client_version,
            "User-Agent": "ShooterGame/13 Windows/10.0.19045.1.256.64bit",
            "Accept": "application/json",
        }

    def get_status(self) -> dict[str, Any]:
        """Verifica se Riot Client e sessão do usuário estão prontos, sem expor tokens."""
        try:
            lock = read_lockfile(self.lockfile_path)
            _access_token, _ent_jwt, puuid = self._get_entitlements(lock)
            riot_id, region = self._get_local_account_identity(lock)
            shard = self.resolve_shard(lock, region_hint=region)
            client_version = ""
            try:
                client_version = self.resolve_client_version(lock)
            except RiotApiError:
                client_version = ""
            return {
                "connected": True,
                "puuid": puuid,
                "riot_id": riot_id or puuid,
                "shard": shard,
                "client_version": client_version,
                "error": None,
            }
        except (RiotClientNotRunningError, RiotApiError) as err:
            return {
                "connected": False,
                "puuid": "",
                "riot_id": "",
                "shard": "",
                "client_version": "",
                "error": str(err),
            }

    def _build_session_context(self) -> tuple[str, str, str, dict[str, str]]:
        lock = read_lockfile(self.lockfile_path)
        access_token, ent_jwt, puuid = self._get_entitlements(lock)
        _riot_id, region = self._get_local_account_identity(lock)
        shard = self.resolve_shard(lock, region_hint=region)
        client_version = self.resolve_client_version(lock)
        headers = self._pd_headers(access_token, ent_jwt, client_version)
        return puuid, shard, client_version, headers

    def get_match_details(self, match_id: str) -> tuple[dict[str, Any], dict[str, Any]]:
        """
        Retorna (raw_match, context) onde context possui puuid e shard logados.
        Valida match_id antes de construir a URL.
        """
        clean_id = str(match_id or "").strip()
        if not _MATCH_ID_RE.fullmatch(clean_id):
            raise RiotApiError("Identificador de partida inválido.", code="INVALID_MATCH_ID")

        puuid, shard, client_version, headers = self._build_session_context()
        url = f"https://pd.{shard}.a.pvp.net/match-details/v1/matches/{clean_id}"
        raw_match = self._http_get_json(url, headers=headers, is_local=False)
        return raw_match, {
            "puuid": puuid,
            "shard": shard,
            "client_version": client_version,
        }

    def _summarize_match_details(
        self,
        raw_match: dict[str, Any],
        user_puuid: str,
        fallback_start_ms: int = 0,
    ) -> dict[str, Any]:
        info = raw_match.get("matchInfo") or {}
        start_ms = int(info.get("gameStartMillis") or fallback_start_ms or 0)
        duration_ms = int(info.get("gameLengthMillis") or 0)
        start_dt = (
            dt.datetime.fromtimestamp(start_ms / 1000.0, tz=dt.UTC)
            if start_ms > 0
            else None
        )

        teams_map = {t.get("teamId"): t for t in raw_match.get("teams") or [] if isinstance(t, dict)}
        blue_rounds = int((teams_map.get("Blue") or {}).get("roundsWon") or 0)
        red_rounds = int((teams_map.get("Red") or {}).get("roundsWon") or 0)

        blue_players = []
        red_players = []
        user_team = None
        is_observer = True

        for p in raw_match.get("players") or []:
            if not isinstance(p, dict):
                continue
            p_puuid = str(p.get("subject") or "")
            t_id = str(p.get("teamId") or "")
            g_name = str(p.get("gameName") or "").strip()
            t_line = str(p.get("tagLine") or "").strip()
            riot_id = f"{g_name}#{t_line}" if g_name and t_line else (g_name or p_puuid)
            agent_id = p.get("characterId")
            has_play_stats = isinstance(p.get("stats"), dict) and bool(agent_id)
            if t_id in ("Blue", "Red") and has_play_stats:
                entry = {
                    "puuid": p_puuid,
                    "riot_id": riot_id,
                    "agent": resolve_agent_name(agent_id),
                }
                if t_id == "Blue":
                    blue_players.append(entry)
                else:
                    red_players.append(entry)
                if p_puuid == user_puuid:
                    user_team = t_id
                    is_observer = False

        return {
            "match_id": str(info.get("matchId") or ""),
            "queue_id": str(info.get("queueID") or "custom"),
            "map": resolve_map_name(info.get("mapId")),
            "map_asset_path": str(info.get("mapId") or ""),
            "game_start_ms": start_ms,
            "game_start_iso": start_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if start_dt else "",
            "date": start_dt.strftime("%Y-%m-%d") if start_dt else "",
            "duration_ms": duration_ms,
            "duration": _format_duration_mmss(duration_ms),
            "blue_rounds": blue_rounds,
            "red_rounds": red_rounds,
            "score_text": f"{blue_rounds}-{red_rounds}",
            "user_team": user_team,
            "is_observer": is_observer,
            "blue_players": blue_players,
            "red_players": red_players,
            "summary_loaded": True,
        }

    def list_custom_matches(
        self,
        start_index: int = 0,
        end_index: int = 20,
        limit: int = 10,
        enrich_summary: bool = True,
    ) -> dict[str, Any]:
        """Lista partidas personalizadas (queue=custom) do histórico local do usuário."""
        puuid, shard, _client_version, headers = self._build_session_context()
        params = urllib.parse.urlencode(
            {
                "startIndex": max(0, int(start_index)),
                "endIndex": max(1, int(end_index)),
                "queue": "custom",
            }
        )
        history_url = f"https://pd.{shard}.a.pvp.net/match-history/v1/history/{puuid}?{params}"
        payload = self._http_get_json(history_url, headers=headers, is_local=False)

        raw_history = payload.get("History") or []
        custom_entries = [
            item
            for item in raw_history
            if isinstance(item, dict)
            and (not item.get("QueueID") or str(item.get("QueueID")).lower() == "custom")
            and item.get("MatchID")
        ][: max(1, int(limit))]

        matches: list[dict[str, Any]] = []
        for entry in custom_entries:
            m_id = str(entry.get("MatchID") or "").strip()
            g_start_ms = int(entry.get("GameStartTime") or 0)
            if enrich_summary and _MATCH_ID_RE.fullmatch(m_id):
                try:
                    details_url = f"https://pd.{shard}.a.pvp.net/match-details/v1/matches/{m_id}"
                    raw_match = self._http_get_json(details_url, headers=headers, is_local=False)
                    matches.append(self._summarize_match_details(raw_match, puuid, g_start_ms))
                    continue
                except RiotApiError:
                    pass

            start_dt = (
                dt.datetime.fromtimestamp(g_start_ms / 1000.0, tz=dt.UTC)
                if g_start_ms > 0
                else None
            )
            matches.append(
                {
                    "match_id": m_id,
                    "queue_id": str(entry.get("QueueID") or "custom"),
                    "map": "",
                    "map_asset_path": "",
                    "game_start_ms": g_start_ms,
                    "game_start_iso": start_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if start_dt else "",
                    "date": start_dt.strftime("%Y-%m-%d") if start_dt else "",
                    "duration_ms": 0,
                    "duration": "",
                    "blue_rounds": None,
                    "red_rounds": None,
                    "score_text": "",
                    "user_team": None,
                    "is_observer": True,
                    "blue_players": [],
                    "red_players": [],
                    "summary_loaded": False,
                }
            )

        return {
            "puuid": puuid,
            "shard": shard,
            "total": int(payload.get("Total") or len(matches)),
            "matches": matches,
        }
