"""Normalizador do JSON de match-details da Riot para o Schema Unificado Kring VLR."""

import datetime as dt
import time
from typing import Any

try:
    from analyzer.interpret import (
        compute_tactical_metrics,
        format_time,
        normalize_nick,
        parse_ally_roster,
    )
except ImportError:
    from interpret import (
        compute_tactical_metrics,
        format_time,
        normalize_nick,
        parse_ally_roster,
    )

from .mappings import (
    classify_buy_type,
    resolve_agent_name,
    resolve_armor_name,
    resolve_map_name,
    resolve_weapon_name,
)


def _format_riot_id(player_obj: dict[str, Any]) -> str:
    game_name = str(player_obj.get("gameName") or "").strip()
    tag_line = str(player_obj.get("tagLine") or "").strip()
    if game_name and tag_line:
        return f"{game_name}#{tag_line}"
    if game_name:
        return game_name
    return str(player_obj.get("subject") or "Jogador")


def _parse_ally_nicks(ally_roster: list[str] | str | dict | None) -> list[str]:
    """Extrai nicks do elenco aliado (suporta 5 jogadores ou listas parciais para matches parciais)."""
    if not ally_roster:
        return []
    strict = parse_ally_roster(ally_roster)
    if strict:
        return strict
    if isinstance(ally_roster, str):
        return [s.strip() for s in ally_roster.split(",") if s.strip()]
    if isinstance(ally_roster, list):
        return [str(s).strip() for s in ally_roster if str(s).strip()]
    return []


def _resolve_friendly_riot_team(
    active_players: list[dict[str, Any]],
    user_puuid: str | None = None,
    ally_roster: list[str] | str | dict | None = None,
    friendly_riot_team: str | None = None,
) -> tuple[str, str, str | None]:
    """
    Determina qual equipe da Riot ('Blue' ou 'Red') corresponde a 'friendly':
    1. Seleção explícita (--friendly-team Blue|Red)
    2. Jogador logado (user_puuid) entre os 10 ativos
    3. Match por nome com defaultAllyRoster (modo Coach/Observer)
    4. Fallback seguro para 'Blue' com aviso
    """
    if isinstance(friendly_riot_team, str):
        clean_team = friendly_riot_team.strip().lower()
        if clean_team == "blue":
            return "Blue", "explicit", None
        if clean_team == "red":
            return "Red", "explicit", None

    if user_puuid:
        for p in active_players:
            if p.get("subject") == user_puuid and p.get("teamId") in ("Blue", "Red"):
                return str(p["teamId"]), "user_puuid", None

    ally_nicks = _parse_ally_nicks(ally_roster)
    if ally_nicks:
        ally_norms = {normalize_nick(n) for n in ally_nicks if normalize_nick(n)}
        # Aceita também comparação sem #TAG caso o usuário tenha cadastrado nick completo ou só gameName
        ally_base_norms = {
            normalize_nick(n.split("#", 1)[0]) for n in ally_nicks if normalize_nick(n.split("#", 1)[0])
        }
        blue_hits = 0
        red_hits = 0
        for p in active_players:
            g_norm = normalize_nick(str(p.get("gameName") or ""))
            full_norm = normalize_nick(_format_riot_id(p))
            matched = (
                full_norm in ally_norms
                or g_norm in ally_norms
                or g_norm in ally_base_norms
            )
            if matched:
                if p.get("teamId") == "Blue":
                    blue_hits += 1
                elif p.get("teamId") == "Red":
                    red_hits += 1
        if blue_hits > red_hits:
            return "Blue", "ally_roster", None
        if red_hits > blue_hits:
            return "Red", "ally_roster", None

    return (
        "Blue",
        "fallback_blue",
        "Conta logada não participou como jogadora (modo Coach/Observer) e nenhum elenco aliado "
        "pôde ser associado automaticamente; Time Azul foi definido como Aliado por padrão.",
    )


def _round_side_for_friendly(round_number: int, starting_side: str) -> str:
    other_side = "Defesa" if starting_side == "Ataque" else "Ataque"
    if round_number <= 12:
        return starting_side
    if round_number <= 24:
        return other_side
    return starting_side if (round_number - 25) % 2 == 0 else other_side


def _extract_location(raw_loc: dict[str, Any] | None) -> dict[str, int] | None:
    if not isinstance(raw_loc, dict):
        return None
    x = raw_loc.get("x")
    y = raw_loc.get("y")
    if x is None or y is None:
        return None
    return {"x": int(x), "y": int(y)}


def _normalize_player_locations(
    raw_locs: list[dict[str, Any]] | None,
    puuid_to_info: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    if not isinstance(raw_locs, list):
        return []
    out = []
    for item in raw_locs:
        if not isinstance(item, dict):
            continue
        p_puuid = str(item.get("subject") or "")
        loc = _extract_location(item.get("location"))
        if not loc:
            continue
        p_info = puuid_to_info.get(p_puuid, {})
        out.append(
            {
                "puuid": p_puuid,
                "player": p_info.get("riot_id") or p_puuid,
                "team": p_info.get("team", "unknown"),
                "x": loc["x"],
                "y": loc["y"],
                "view_radians": round(float(item.get("viewRadians") or 0.0), 4),
            }
        )
    return out


def _win_type_label(raw_result: str | None) -> str:
    res = str(raw_result or "").strip()
    return res or "Eliminated"


def normalize_riot_match(
    raw_match: dict[str, Any],
    user_puuid: str | None = None,
    ally_roster: list[str] | str | dict | None = None,
    friendly_riot_team: str | None = None,
) -> dict[str, Any]:
    """
    Converte um JSON bruto de match-details da Riot no Schema Unificado Kring VLR (`schema_version: 2`),
    executando em seguida `compute_tactical_metrics` para unificar trades, clutches e KAST exato.
    """
    if not isinstance(raw_match, dict):
        raise ValueError("Payload de match-details da Riot inválido.")

    match_info = raw_match.get("matchInfo") or {}
    raw_players = [p for p in (raw_match.get("players") or []) if isinstance(p, dict)]

    active_players: list[dict[str, Any]] = []
    observers: list[dict[str, Any]] = []

    for p in raw_players:
        t_id = str(p.get("teamId") or "")
        stats = p.get("stats")
        has_agent = bool(str(p.get("characterId") or "").strip())
        if t_id in ("Blue", "Red") and isinstance(stats, dict) and has_agent:
            active_players.append(p)
        else:
            observers.append(
                {
                    "puuid": str(p.get("subject") or ""),
                    "riot_id": _format_riot_id(p),
                    "team_id": t_id or "Neutral",
                }
            )

    friendly_team_id, resolution_mode, resolution_warning = _resolve_friendly_riot_team(
        active_players=active_players,
        user_puuid=user_puuid,
        ally_roster=ally_roster,
        friendly_riot_team=friendly_riot_team,
    )
    enemy_team_id = "Red" if friendly_team_id == "Blue" else "Blue"

    # Na API da Riot, o time Red sempre inicia no Ataque e o Blue na Defesa no R1
    starting_side = "Ataque" if friendly_team_id == "Red" else "Defesa"

    warnings: list[str] = []
    if resolution_warning:
        warnings.append(resolution_warning)

    puuid_to_info: dict[str, dict[str, Any]] = {}
    roster: dict[str, dict[str, Any]] = {}

    for p in active_players:
        p_puuid = str(p.get("subject") or "")
        riot_id = _format_riot_id(p)
        agent_name = resolve_agent_name(p.get("characterId"))
        riot_team = str(p.get("teamId") or "Blue")
        app_team = "friendly" if riot_team == friendly_team_id else "enemy"

        info_obj = {
            "puuid": p_puuid,
            "game_name": str(p.get("gameName") or "").strip(),
            "tag_line": str(p.get("tagLine") or "").strip(),
            "riot_id": riot_id,
            "agent": agent_name,
            "team": app_team,
            "riot_team_id": riot_team,
            "stats": p.get("stats") or {},
        }
        puuid_to_info[p_puuid] = info_obj
        r_key = p_puuid or normalize_nick(riot_id) or riot_id
        roster[r_key] = {
            "canonical_nick": riot_id,
            "agent": agent_name,
            "team": app_team,
        }

    # Prepara fallback de kills globais caso roundResults[].playerStats[].kills esteja vazio
    raw_rounds = [r for r in (raw_match.get("roundResults") or []) if isinstance(r, dict)]
    raw_rounds.sort(key=lambda r: int(r.get("roundNum") or 0))

    top_kills_by_round: dict[int, list[dict[str, Any]]] = {}
    for k in raw_match.get("kills") or []:
        if isinstance(k, dict) and k.get("round") is not None:
            top_kills_by_round.setdefault(int(k["round"]), []).append(k)

    # Estimativa de start_ms/end_ms para cada rodada
    duration_ms = int(match_info.get("gameLengthMillis") or 0)
    round_start_estimates: list[int | None] = []
    for r in raw_rounds:
        r_num0 = int(r.get("roundNum") or 0)
        cand_kills: list[dict[str, Any]] = []
        for ps in r.get("playerStats") or []:
            if isinstance(ps, dict):
                cand_kills.extend([kk for kk in (ps.get("kills") or []) if isinstance(kk, dict)])
        if not cand_kills:
            cand_kills = top_kills_by_round.get(r_num0, [])

        starts = [
            max(0, int(kk.get("gameTime") or 0) - int(kk.get("roundTime") or 0))
            for kk in cand_kills
            if kk.get("gameTime") is not None and kk.get("roundTime") is not None
        ]
        round_start_estimates.append(min(starts) if starts else None)

    for idx in range(len(round_start_estimates)):
        if round_start_estimates[idx] is None:
            if idx == 0:
                round_start_estimates[idx] = 0
            else:
                prev = round_start_estimates[idx - 1] or 0
                round_start_estimates[idx] = prev + 45_000
        elif idx > 0 and round_start_estimates[idx] < (round_start_estimates[idx - 1] or 0):
            round_start_estimates[idx] = round_start_estimates[idx - 1]

    # Acumuladores por jogador a partir dos dados granulares dos rounds
    player_damage_dealt: dict[str, int] = {}
    player_damage_received: dict[str, int] = {}
    player_hs_hits: dict[str, int] = {}
    player_body_hits: dict[str, int] = {}
    player_leg_hits: dict[str, int] = {}
    player_loadout_sum: dict[str, int] = {}
    player_loadout_count: dict[str, int] = {}
    player_spent_sum: dict[str, int] = {}
    player_spent_count: dict[str, int] = {}

    score_friendly = 0
    score_enemy = 0
    rounds: list[dict[str, Any]] = []

    for r_idx, r in enumerate(raw_rounds):
        r_num0 = int(r.get("roundNum") or r_idx)
        round_number = r_num0 + 1
        win_riot_team = str(r.get("winningTeam") or friendly_team_id)
        winner = "friendly" if win_riot_team == friendly_team_id else "enemy"
        if winner == "friendly":
            score_friendly += 1
        else:
            score_enemy += 1

        start_ms = round_start_estimates[r_idx] or 0
        if r_idx + 1 < len(round_start_estimates):
            end_ms = max(start_ms, round_start_estimates[r_idx + 1] or start_ms)
        else:
            end_ms = max(start_ms, duration_ms)

        r_side = _round_side_for_friendly(round_number, starting_side)

        # Dano granular por (attacker, receiver) na rodada
        round_damage: list[dict[str, Any]] = []
        weapon_hs_pairs: set[tuple[str, str]] = set()

        player_stats_list = [ps for ps in (r.get("playerStats") or []) if isinstance(ps, dict)]
        econ_by_puuid: dict[str, dict[str, Any]] = {}

        for pe in r.get("playerEconomies") or []:
            if isinstance(pe, dict) and pe.get("subject"):
                econ_by_puuid[str(pe["subject"])] = pe

        raw_round_kills: list[dict[str, Any]] = []
        seen_kill_sigs: set[tuple[int, str, str]] = set()

        for ps in player_stats_list:
            attacker_puuid = str(ps.get("subject") or "")
            attacker_info = puuid_to_info.get(attacker_puuid, {})
            attacker_name = attacker_info.get("riot_id") or attacker_puuid

            if isinstance(ps.get("economy"), dict) and attacker_puuid not in econ_by_puuid:
                econ_by_puuid[attacker_puuid] = ps["economy"]

            for dmg in ps.get("damage") or []:
                if not isinstance(dmg, dict):
                    continue
                recv_puuid = str(dmg.get("receiver") or "")
                recv_info = puuid_to_info.get(recv_puuid, {})
                recv_name = recv_info.get("riot_id") or recv_puuid
                dmg_val = int(dmg.get("damage") or 0)
                hs_hits = int(dmg.get("headshots") or 0)
                body_hits = int(dmg.get("bodyshots") or 0)
                leg_hits = int(dmg.get("legshots") or 0)

                player_damage_dealt[attacker_puuid] = player_damage_dealt.get(attacker_puuid, 0) + dmg_val
                player_damage_received[recv_puuid] = player_damage_received.get(recv_puuid, 0) + dmg_val
                player_hs_hits[attacker_puuid] = player_hs_hits.get(attacker_puuid, 0) + hs_hits
                player_body_hits[attacker_puuid] = player_body_hits.get(attacker_puuid, 0) + body_hits
                player_leg_hits[attacker_puuid] = player_leg_hits.get(attacker_puuid, 0) + leg_hits

                if hs_hits > 0:
                    weapon_hs_pairs.add((attacker_puuid, recv_puuid))

                round_damage.append(
                    {
                        "attacker_puuid": attacker_puuid,
                        "attacker": attacker_name,
                        "receiver_puuid": recv_puuid,
                        "receiver": recv_name,
                        "damage": dmg_val,
                        "headshots": hs_hits,
                        "bodyshots": body_hits,
                        "legshots": leg_hits,
                    }
                )

            for rk in ps.get("kills") or []:
                if not isinstance(rk, dict):
                    continue
                sig = (
                    int(rk.get("gameTime") or 0),
                    str(rk.get("killer") or attacker_puuid),
                    str(rk.get("victim") or ""),
                )
                if sig not in seen_kill_sigs:
                    seen_kill_sigs.add(sig)
                    raw_round_kills.append(rk)

        if not raw_round_kills and r_num0 in top_kills_by_round:
            for rk in top_kills_by_round[r_num0]:
                sig = (
                    int(rk.get("gameTime") or 0),
                    str(rk.get("killer") or ""),
                    str(rk.get("victim") or ""),
                )
                if sig not in seen_kill_sigs:
                    seen_kill_sigs.add(sig)
                    raw_round_kills.append(rk)

        raw_round_kills.sort(key=lambda x: (int(x.get("gameTime") or 0), int(x.get("roundTime") or 0)))

        round_kills: list[dict[str, Any]] = []
        for k_idx, rk in enumerate(raw_round_kills):
            k_puuid = str(rk.get("killer") or "")
            v_puuid = str(rk.get("victim") or "")
            k_info = puuid_to_info.get(k_puuid, {})
            v_info = puuid_to_info.get(v_puuid, {})

            k_name = k_info.get("riot_id") or k_puuid or "Desconhecido"
            v_name = v_info.get("riot_id") or v_puuid or "Desconhecido"
            k_agent = k_info.get("agent") or "Agente"
            v_agent = v_info.get("agent") or "Agente"
            k_team = k_info.get("team") or "friendly"
            v_team = v_info.get("team") or ("enemy" if k_team == "friendly" else "friendly")

            g_ms = int(rk.get("gameTime") or start_ms)
            r_ms = int(rk.get("roundTime") or 0)
            t_sec = round(max(0.0, g_ms / 1000.0), 2)
            r_sec = round(max(0.0, r_ms / 1000.0), 2)

            fin_dmg = rk.get("finishingDamage") or {}
            d_type = str(fin_dmg.get("damageType") or "")
            d_item = str(fin_dmg.get("damageItem") or "")
            weapon_name = resolve_weapon_name(d_item, d_type)

            if isinstance(rk.get("headshot"), bool):
                is_hs = rk["headshot"]
            else:
                is_hs = d_type.lower() == "weapon" and (k_puuid, v_puuid) in weapon_hs_pairs

            is_fk = k_idx == 0
            event_label = "First Kill" if (is_fk and k_team == "friendly") else ("First Death" if is_fk else "Kill")

            assistant_puuids = [str(ap) for ap in (rk.get("assistants") or []) if ap]
            assistant_names = [
                (puuid_to_info.get(ap) or {}).get("riot_id") or ap for ap in assistant_puuids
            ]

            p_locs = _normalize_player_locations(rk.get("playerLocations"), puuid_to_info)
            k_loc = next(
                ({"x": pl["x"], "y": pl["y"]} for pl in p_locs if pl["puuid"] == k_puuid),
                None,
            )
            v_loc = _extract_location(rk.get("victimLocation"))

            round_kills.append(
                {
                    "round": round_number,
                    "time": format_time(t_sec),
                    "timestamp_sec": t_sec,
                    "round_time_sec": r_sec,
                    "killer": k_name,
                    "killer_puuid": k_puuid,
                    "killer_agent": k_agent,
                    "killer_team": k_team,
                    "victim": v_name,
                    "victim_puuid": v_puuid,
                    "victim_agent": v_agent,
                    "victim_team": v_team,
                    "headshot": is_hs,
                    "first_kill": is_fk,
                    "event_label": event_label,
                    "weapon": weapon_name,
                    "damage_type": d_type,
                    "assistants": assistant_names,
                    "assistant_puuids": assistant_puuids,
                    "victim_location": v_loc,
                    "killer_location": k_loc,
                    "player_locations": p_locs,
                }
            )

        # Economia da rodada
        team_econ = {
            "friendly": {"loadout_total": 0, "spent_total": 0, "remaining_total": 0, "count": 0},
            "enemy": {"loadout_total": 0, "spent_total": 0, "remaining_total": 0, "count": 0},
        }
        econ_players: dict[str, dict[str, Any]] = {}
        for p_puuid, p_info in puuid_to_info.items():
            raw_e = econ_by_puuid.get(p_puuid)
            if not isinstance(raw_e, dict):
                continue
            loadout_val = int(raw_e.get("loadoutValue") or 0)
            spent_val = int(raw_e.get("spent") or 0)
            rem_val = int(raw_e.get("remaining") or 0)
            w_name = resolve_weapon_name(raw_e.get("weapon"), "Weapon")
            a_name = resolve_armor_name(raw_e.get("armor"))

            player_loadout_sum[p_puuid] = player_loadout_sum.get(p_puuid, 0) + loadout_val
            player_loadout_count[p_puuid] = player_loadout_count.get(p_puuid, 0) + 1
            player_spent_sum[p_puuid] = player_spent_sum.get(p_puuid, 0) + spent_val
            player_spent_count[p_puuid] = player_spent_count.get(p_puuid, 0) + 1

            tm_key = p_info["team"]
            team_econ[tm_key]["loadout_total"] += loadout_val
            team_econ[tm_key]["spent_total"] += spent_val
            team_econ[tm_key]["remaining_total"] += rem_val
            team_econ[tm_key]["count"] += 1

            econ_players[p_info["riot_id"]] = {
                "puuid": p_puuid,
                "loadout_value": loadout_val,
                "spent": spent_val,
                "remaining": rem_val,
                "weapon": w_name,
                "armor": a_name,
            }

        economy_obj = None
        if econ_players:
            f_cnt = max(1, team_econ["friendly"]["count"])
            e_cnt = max(1, team_econ["enemy"]["count"])
            economy_obj = {
                "friendly": {
                    "loadout_total": team_econ["friendly"]["loadout_total"],
                    "spent_total": team_econ["friendly"]["spent_total"],
                    "remaining_total": team_econ["friendly"]["remaining_total"],
                    "buy_type": classify_buy_type(round_number, team_econ["friendly"]["loadout_total"] / f_cnt),
                },
                "enemy": {
                    "loadout_total": team_econ["enemy"]["loadout_total"],
                    "spent_total": team_econ["enemy"]["spent_total"],
                    "remaining_total": team_econ["enemy"]["remaining_total"],
                    "buy_type": classify_buy_type(round_number, team_econ["enemy"]["loadout_total"] / e_cnt),
                },
                "players": econ_players,
            }

        # Plant e Defuse (coordenadas 2D)
        plant_obj = None
        planter_puuid = str(r.get("bombPlanter") or "").strip()
        plant_loc = _extract_location(r.get("plantLocation"))
        if planter_puuid or plant_loc:
            p_info = puuid_to_info.get(planter_puuid, {})
            plant_obj = {
                "round_time_sec": round(max(0.0, float(r.get("plantRoundTime") or 0) / 1000.0), 2),
                "site": str(r.get("plantSite") or "").strip(),
                "planter_puuid": planter_puuid,
                "planter": p_info.get("riot_id") or planter_puuid,
                "location": plant_loc,
                "player_locations": _normalize_player_locations(r.get("plantPlayerLocations"), puuid_to_info),
            }

        defuse_obj = None
        defuser_puuid = str(r.get("bombDefuser") or "").strip()
        defuse_loc = _extract_location(r.get("defuseLocation"))
        if defuser_puuid or defuse_loc:
            d_info = puuid_to_info.get(defuser_puuid, {})
            defuse_obj = {
                "round_time_sec": round(max(0.0, float(r.get("defuseRoundTime") or 0) / 1000.0), 2),
                "defuser_puuid": defuser_puuid,
                "defuser": d_info.get("riot_id") or defuser_puuid,
                "location": defuse_loc,
                "player_locations": _normalize_player_locations(r.get("defusePlayerLocations"), puuid_to_info),
            }

        rounds.append(
            {
                "round_number": round_number,
                "start_time": format_time(start_ms / 1000.0),
                "end_time": format_time(end_ms / 1000.0),
                "winner": winner,
                "winner_team": winner,
                "score_after": f"{score_friendly}-{score_enemy}",
                "side": r_side,
                "win_type": _win_type_label(r.get("roundResult")),
                "plant": plant_obj,
                "defuse": defuse_obj,
                "economy": economy_obj,
                "kills": round_kills,
                "damage": round_damage,
            }
        )

    all_kills = [k for r in rounds for k in r.get("kills", [])]

    # Se roundResults veio vazio (fallback via teams)
    teams_by_id = {t.get("teamId"): t for t in (raw_match.get("teams") or []) if isinstance(t, dict)}
    if not rounds:
        score_friendly = int((teams_by_id.get(friendly_team_id) or {}).get("roundsWon") or 0)
        score_enemy = int((teams_by_id.get(enemy_team_id) or {}).get("roundsWon") or 0)

    # Consolidação de players_stats a partir dos totais oficiais da Riot + detalhes calculados
    hs_kills_by_puuid: dict[str, int] = {}
    fk_by_puuid: dict[str, int] = {}
    fd_by_puuid: dict[str, int] = {}
    for k in all_kills:
        kp = k.get("killer_puuid")
        vp = k.get("victim_puuid")
        if kp:
            if k.get("headshot"):
                hs_kills_by_puuid[kp] = hs_kills_by_puuid.get(kp, 0) + 1
            if k.get("first_kill"):
                fk_by_puuid[kp] = fk_by_puuid.get(kp, 0) + 1
        if vp and k.get("first_kill"):
            fd_by_puuid[vp] = fd_by_puuid.get(vp, 0) + 1

    players_stats: dict[str, dict[str, Any]] = {}
    for p_puuid, p_info in puuid_to_info.items():
        st = p_info["stats"]
        kills = int(st.get("kills") or 0)
        deaths = int(st.get("deaths") or 0)
        assists = int(st.get("assists") or 0)
        rounds_played = max(1, int(st.get("roundsPlayed") or len(rounds) or 1))
        score = int(st.get("score") or 0)
        acs = round(score / rounds_played, 1)

        dmg_dealt = player_damage_dealt.get(p_puuid, 0)
        dmg_recv = player_damage_received.get(p_puuid, 0)
        adr = round(dmg_dealt / rounds_played, 1)

        hs_hits = player_hs_hits.get(p_puuid, 0)
        body_hits = player_body_hits.get(p_puuid, 0)
        leg_hits = player_leg_hits.get(p_puuid, 0)
        total_hits = hs_hits + body_hits + leg_hits
        shot_hs_pct = round((hs_hits / total_hits) * 100.0, 1) if total_hits > 0 else 0.0

        kill_hs = hs_kills_by_puuid.get(p_puuid, 0)
        hs_rate = round((kill_hs / kills) * 100.0, 1) if kills > 0 else 0.0
        kd_ratio = round(kills / deaths, 2) if deaths > 0 else round(float(kills), 2)

        l_cnt = player_loadout_count.get(p_puuid, 0)
        s_cnt = player_spent_count.get(p_puuid, 0)
        avg_loadout = round(player_loadout_sum.get(p_puuid, 0) / l_cnt) if l_cnt else 0
        avg_spent = round(player_spent_sum.get(p_puuid, 0) / s_cnt) if s_cnt else 0

        raw_casts = st.get("abilityCasts") or {}
        ability_casts = {
            "grenade": int(raw_casts.get("grenadeCasts") or 0),
            "ability1": int(raw_casts.get("ability1Casts") or 0),
            "ability2": int(raw_casts.get("ability2Casts") or 0),
            "ultimate": int(raw_casts.get("ultimateCasts") or 0),
        }

        riot_id = p_info["riot_id"]
        players_stats[riot_id] = {
            "puuid": p_puuid,
            "game_name": p_info["game_name"],
            "tag_line": p_info["tag_line"],
            "riot_id": riot_id,
            "agent": p_info["agent"],
            "team": p_info["team"],
            "riot_team_id": p_info["riot_team_id"],
            "kills": kills,
            "deaths": deaths,
            "assists": assists,
            "headshots": kill_hs,
            "first_kills": fk_by_puuid.get(p_puuid, 0),
            "first_deaths": fd_by_puuid.get(p_puuid, 0),
            "kd_ratio": kd_ratio,
            "headshot_rate": hs_rate,
            "scoreboard_verified": True,
            "score": score,
            "acs": acs,
            "damage_dealt": dmg_dealt,
            "damage_received": dmg_recv,
            "adr": adr,
            "delta_damage": dmg_dealt - dmg_recv,
            "headshots_hits": hs_hits,
            "bodyshots_hits": body_hits,
            "legshots_hits": leg_hits,
            "shot_hs_pct": shot_hs_pct,
            "avg_loadout_value": avg_loadout,
            "avg_spent": avg_spent,
            "ability_casts": ability_casts,
        }

    # Executa compute_tactical_metrics compartilhado para enriquecer trades, clutches e KAST exato
    tactical_summary = compute_tactical_metrics(
        rounds=rounds,
        roster=roster,
        scoreboard_players=players_stats,
    )
    all_kills = [k for r in rounds for k in r.get("kills", [])]

    start_ms = int(match_info.get("gameStartMillis") or 0)
    start_dt = dt.datetime.fromtimestamp(start_ms / 1000.0, tz=dt.UTC) if start_ms > 0 else None

    return {
        "schema_version": 2,
        "source": "riot_local_api",
        "riot_match_id": str(match_info.get("matchId") or ""),
        "queue_id": str(match_info.get("queueID") or "custom"),
        "map": resolve_map_name(match_info.get("mapId")),
        "map_asset_path": str(match_info.get("mapId") or ""),
        "duration": format_time(duration_ms / 1000.0),
        "duration_ms": duration_ms,
        "game_start_iso": start_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if start_dt else "",
        "date": start_dt.strftime("%Y-%m-%d") if start_dt else "",
        "starting_side": starting_side,
        "friendly_riot_team": friendly_team_id,
        "team_resolution_mode": resolution_mode,
        "observers": observers,
        "scoreboard_verified": True,
        "final_score": {
            "friendly": score_friendly,
            "enemy": score_enemy,
        },
        "rounds_count": len(rounds),
        "rounds": rounds,
        "all_kills": all_kills,
        "players_stats": players_stats,
        "tactical_summary": tactical_summary,
        "quality": {
            "warnings": warnings,
        },
        "analyzed_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
