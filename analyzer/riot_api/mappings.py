"""Tabelas offline e helpers de tradução para mapas, agentes, armas, armaduras e shards do Valorant."""

import re

_UUID_PATTERN = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)

MAP_CODENAME_TO_NAME: dict[str, str] = {
    "ascent": "Ascent",
    "duality": "Bind",
    "triad": "Haven",
    "bonsai": "Split",
    "port": "Icebox",
    "foxtrot": "Breeze",
    "canyon": "Fracture",
    "pitt": "Pearl",
    "jam": "Lotus",
    "juliett": "Sunset",
    "infinity": "Abyss",
    "rook": "Corrode",
    "summit": "Summit",
    "plummet": "Summit",
    # Mapas TDM / Skirmish
    "hurm_alley": "District",
    "hurm_bowl": "Kasbah",
    "hurm_yard": "Piazza",
    "hurm_helix": "Drift",
    "hurm_hightide": "Glitch",
    "range": "The Range",
}

MAP_ASSET_TO_NAME: dict[str, str] = {
    "/game/maps/ascent/ascent": "Ascent",
    "/game/maps/duality/duality": "Bind",
    "/game/maps/triad/triad": "Haven",
    "/game/maps/bonsai/bonsai": "Split",
    "/game/maps/port/port": "Icebox",
    "/game/maps/foxtrot/foxtrot": "Breeze",
    "/game/maps/canyon/canyon": "Fracture",
    "/game/maps/pitt/pitt": "Pearl",
    "/game/maps/jam/jam": "Lotus",
    "/game/maps/juliett/juliett": "Sunset",
    "/game/maps/infinity/infinity": "Abyss",
    "/game/maps/rook/rook": "Corrode",
    "/game/maps/summit/summit": "Summit",
    "/game/maps/plummet/plummet": "Summit",
    "/game/maps/hurm/hurm_alley/hurm_alley": "District",
    "/game/maps/hurm/hurm_bowl/hurm_bowl": "Kasbah",
    "/game/maps/hurm/hurm_yard/hurm_yard": "Piazza",
    "/game/maps/hurm/hurm_helix/hurm_helix": "Drift",
    "/game/maps/hurm/hurm_hightide/hurm_hightide": "Glitch",
    "/game/maps/poveglia/range": "The Range",
}

AGENT_UUID_TO_NAME: dict[str, str] = {
    "41fb69c1-4189-7b37-f117-bcaf1e96f1bf": "Astra",
    "5f8d3a7f-467b-97f3-062c-13acf203c006": "Breach",
    "9f0d8ba9-4140-b941-57d3-a7ad57c6b417": "Brimstone",
    "22697a3d-45bf-8dd7-4fec-84a9e28c69d7": "Chamber",
    "1dbf2edd-4729-0984-3115-daa5eed44993": "Clove",
    "117ed9e3-49f3-6512-3ccf-0cada7e3823b": "Cypher",
    "cc8b64c8-4b25-4ff9-6e7f-37b4da43d235": "Deadlock",
    "dade69b4-4f5a-8528-247b-219e5a1facd6": "Fade",
    "e370fa57-4757-3604-3648-499e1f642d3f": "Gekko",
    "95b78ed7-4637-86d9-7e41-71ba8c293152": "Harbor",
    "0e38b510-41a8-5780-5e8f-568b2a4f2d6c": "Iso",
    "add6443a-41bd-e414-f6ad-e58d267f4e95": "Jett",
    "601dbbe7-43ce-be57-2a40-4abd24953621": "KAY/O",
    "1e58de9c-4950-5125-93e9-a0aee9f98746": "Killjoy",
    "bb2a4828-46eb-8cd1-e765-15848195d751": "Neon",
    "8e253930-4c05-31dd-1b6c-968525494517": "Omen",
    "eb93336a-449b-9c1b-0a54-a891f7921d69": "Phoenix",
    "f94c3b30-42be-e959-889c-5aa313dba261": "Raze",
    "a3bfb853-43b2-7238-a4f1-ad90e9e46bcc": "Reyna",
    "569fdd95-4d10-43ab-ca70-79becc718b46": "Sage",
    "6f2a04ca-43e0-be17-7f36-b3908627744d": "Skye",
    "320b2a48-4d9b-a075-30f1-1f93a9b638fa": "Sova",
    "b444168c-4e35-8076-db47-ef9bf368f384": "Tejo",
    "707eab51-4836-f488-046a-cda6bf494859": "Viper",
    "efba5359-4016-a1e5-7626-b1ae76895940": "Vyse",
    "df1cb487-4902-002e-5c17-d28e83e78588": "Waylay",
    "7f94d92c-4234-0a36-9646-3a87eb8b5c89": "Yoru",
}

_CANONICAL_AGENT_BY_LOWER: dict[str, str] = {
    name.lower(): name for name in (*AGENT_UUID_TO_NAME.values(), "Veto")
}

WEAPON_UUID_TO_NAME: dict[str, str] = {
    "63e6c2b6-4a8e-869c-3d4c-e38355226584": "Odin",
    "55d8a0f4-4274-ca67-fe2c-06ab45efdf58": "Ares",
    "9c82e19d-4575-0200-1a81-3eacf00cf872": "Vandal",
    "ae3de142-4d85-2547-dd26-4e90bed35cf7": "Bulldog",
    "ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a": "Phantom",
    "ec845bf4-4f79-ddda-a3da-0db3774b2794": "Judge",
    "910be174-449b-c412-ab22-d0873436b21b": "Bucky",
    "44d4e95c-4157-0037-81b2-17841bf2e8e3": "Frenzy",
    "29a0cfab-485b-f5d5-779a-b59f85e204a8": "Classic",
    "1baa85b4-4c70-1284-64bb-6481dfc3bb4e": "Ghost",
    "e336c6b8-418d-9340-d77f-7a9e4cfe0702": "Sheriff",
    "42da8ccc-40d5-affc-beec-15aa47b42eda": "Shorty",
    "a03b24d3-4319-996d-0f8c-94bbfba1dfc7": "Operator",
    "4ade7faa-4cf1-8376-95ef-39884480959b": "Guardian",
    "5f0aaf7a-4b89-7992-d2a4-4dd797499702": "Outlaw",
    "c4883e50-4494-202c-3ec3-6b8a9284f00b": "Marshal",
    "462080d1-4035-2937-7c09-27aa2a5c27a7": "Spectre",
    "f7e1b454-4ad4-1063-ec0a-159e56b58941": "Stinger",
    "2f59173c-4bed-b6c3-2191-dea9b58be9c7": "Melee",
}

ARMOR_UUID_TO_NAME: dict[str, str] = {
    "4dec83d5-4902-9ab3-bed6-a7a390761157": "Light",
    "822bcab2-40a2-324e-c137-e09195ad7692": "Heavy",
    "b1b9086d-41bd-a516-5d29-e3b34a6f1644": "Regen",
}

REGION_TO_SHARD: dict[str, str] = {
    "br": "na",
    "latam": "na",
    "na": "na",
    "eu": "eu",
    "europe": "eu",
    "ap": "ap",
    "apac": "ap",
    "oce": "ap",
    "sea": "ap",
    "kr": "kr",
    "pbe": "pbe",
}

_ABILITY_LABELS: dict[str, str] = {
    "ability1": "Habilidade (Q)",
    "ability2": "Habilidade (E)",
    "grenadeability": "Habilidade (C)",
    "ultimate": "Ultimate",
}


def resolve_map_name(map_id: str | None) -> str:
    """Traduz um asset path ou codinome de mapa da Riot para o nome canônico no catálogo."""
    if not map_id:
        return ""
    raw = str(map_id).strip()
    lowered = raw.lower().rstrip("/")
    if lowered in MAP_ASSET_TO_NAME:
        return MAP_ASSET_TO_NAME[lowered]

    segment = lowered.rsplit("/", 1)[-1]
    if segment in MAP_CODENAME_TO_NAME:
        return MAP_CODENAME_TO_NAME[segment]

    # Fallback legível caso a Riot lance mapa novo fora do mapeamento local
    cleaned = raw.rstrip("/").rsplit("/", 1)[-1].replace("_", " ").strip()
    return cleaned.title() if cleaned else ""


def resolve_agent_name(value: str | None) -> str:
    """Traduz um UUID de agente da Riot para o nome canônico ou retorna 'Agente' com segurança."""
    if not value:
        return "Agente"
    cleaned = str(value).strip()
    low = cleaned.lower()
    if low in AGENT_UUID_TO_NAME:
        return AGENT_UUID_TO_NAME[low]
    if low in _CANONICAL_AGENT_BY_LOWER:
        return _CANONICAL_AGENT_BY_LOWER[low]
    if _UUID_PATTERN.match(cleaned):
        return "Agente"
    return cleaned


def resolve_weapon_name(damage_item: str | None, damage_type: str | None = None) -> str:
    """Traduz UUID da arma, slot de habilidade ou tipo de dano para rótulo legível."""
    d_type = str(damage_type or "").strip()
    item = str(damage_item or "").strip()
    low = item.lower()

    if low in WEAPON_UUID_TO_NAME:
        return WEAPON_UUID_TO_NAME[low]
    if d_type.lower() == "bomb" or low in ("bomb", "spike"):
        return "Spike"
    if d_type.lower() == "melee":
        return "Melee"
    if d_type.lower() == "fall":
        return "Queda"
    if low in _ABILITY_LABELS:
        return _ABILITY_LABELS[low]
    if d_type.lower() == "ability":
        return "Habilidade"
    if item and not _UUID_PATTERN.match(item):
        return item
    return ""


def resolve_armor_name(value: str | None) -> str:
    """Traduz UUID do colete na economia do round."""
    if not value:
        return "None"
    cleaned = str(value).strip()
    low = cleaned.lower()
    if low in ARMOR_UUID_TO_NAME:
        return ARMOR_UUID_TO_NAME[low]
    if _UUID_PATTERN.match(cleaned):
        return "Armor"
    return cleaned


def classify_buy_type(round_number: int, avg_loadout: float) -> str:
    """Classifica o tipo de compra média da equipe na rodada."""
    if round_number in (1, 13):
        return "pistol"
    if avg_loadout < 2000:
        return "eco"
    if avg_loadout < 3700:
        return "half_buy"
    return "full_buy"
