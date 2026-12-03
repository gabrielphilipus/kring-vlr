export const BOARD_SVG_SIZE = 360;

export const BOARD_COLORS = [
  '#38bdf8',
  '#34d399',
  '#fb7185',
  '#facc15',
  '#a855f7',
  '#ffffff',
];

export const BOARD_TOOLS = ['select', 'arrow', 'circle', 'pen'];

export const DEFAULT_AGENT_NAMES = [
  'Astra',
  'Breach',
  'Brimstone',
  'Chamber',
  'Clove',
  'Cypher',
  'Deadlock',
  'Fade',
  'Gekko',
  'Harbor',
  'Iso',
  'Jett',
  'KAY/O',
  'Killjoy',
  'Neon',
  'Omen',
  'Phoenix',
  'Raze',
  'Reyna',
  'Sage',
  'Skye',
  'Sova',
  'Tejo',
  'Veto',
  'Viper',
  'Vyse',
  'Waylay',
  'Yoru',
];

const AGENT_ABBR_OVERRIDES = {
  killjoy: 'KJ',
  'kay/o': 'KAY',
  brimstone: 'BRM',
  chamber: 'CHM',
  phoenix: 'PHX',
  cypher: 'CYP',
  deadlock: 'DLK',
  breach: 'BRC',
  harbor: 'HRB',
  skye: 'SKY',
  viper: 'VPR',
  waylay: 'WYL',
  clove: 'CLV',
};

let boardIdCounter = 1;
function nextBoardId(prefix) {
  boardIdCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${boardIdCounter}`;
}

export function createEmptyBoardState() {
  return { strokes: [], tokens: [] };
}

export function clampBoardCoord(val, size = BOARD_SVG_SIZE, pad = 14) {
  const num = Number(val);
  if (!Number.isFinite(num)) return Math.round((size / 2) * 10) / 10;
  return Math.max(pad, Math.min(size - pad, Math.round(num * 10) / 10));
}

export function getAgentAbbreviation(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'AG';
  const override = AGENT_ABBR_OVERRIDES[raw.toLowerCase()];
  if (override) return override;
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return cleaned.slice(0, 3) || 'AG';
}

export function addBoardStroke(
  state,
  stroke,
  { size = BOARD_SVG_SIZE } = {}
) {
  const prev = state && typeof state === 'object' ? state : createEmptyBoardState();
  if (!stroke || typeof stroke !== 'object') return prev;
  const color = BOARD_COLORS.includes(stroke.color)
    ? stroke.color
    : BOARD_COLORS[0];
  const id = stroke.id || nextBoardId('stroke');

  let normalized = null;
  if (stroke.type === 'arrow') {
    const x1 = clampBoardCoord(stroke.x1, size, 8);
    const y1 = clampBoardCoord(stroke.y1, size, 8);
    const x2 = clampBoardCoord(stroke.x2, size, 8);
    const y2 = clampBoardCoord(stroke.y2, size, 8);
    if (Math.hypot(x2 - x1, y2 - y1) < 4) return prev;
    normalized = { id, type: 'arrow', x1, y1, x2, y2, color };
  } else if (stroke.type === 'circle') {
    const cx = clampBoardCoord(stroke.cx, size, 10);
    const cy = clampBoardCoord(stroke.cy, size, 10);
    const r = Math.max(
      6,
      Math.min(Math.round(size * 0.42), Math.round((Number(stroke.r) || 0) * 10) / 10)
    );
    normalized = { id, type: 'circle', cx, cy, r, color };
  } else if (stroke.type === 'pen' && Array.isArray(stroke.points)) {
    const points = stroke.points
      .filter((pt) => pt && Number.isFinite(Number(pt.x)) && Number.isFinite(Number(pt.y)))
      .slice(0, 400)
      .map((pt) => ({
        x: clampBoardCoord(pt.x, size, 6),
        y: clampBoardCoord(pt.y, size, 6),
      }));
    if (points.length < 2) return prev;
    normalized = { id, type: 'pen', points, color };
  }

  if (!normalized) return prev;
  return {
    strokes: [...(Array.isArray(prev.strokes) ? prev.strokes : []), normalized],
    tokens: Array.isArray(prev.tokens) ? prev.tokens : [],
  };
}

export function addAgentToken(
  state,
  { agent, side = 'ATK', x, y, size = BOARD_SVG_SIZE } = {}
) {
  const prev = state && typeof state === 'object' ? state : createEmptyBoardState();
  const tokens = Array.isArray(prev.tokens) ? prev.tokens : [];
  const safeAgent = String(agent || '').trim() || 'Jett';
  const safeSide = side === 'DEF' ? 'DEF' : 'ATK';

  const baseX = Number.isFinite(Number(x))
    ? clampBoardCoord(x, size, 18)
    : safeSide === 'ATK'
      ? Math.round(size * 0.72)
      : Math.round(size * 0.28);
  const baseY = Number.isFinite(Number(y))
    ? clampBoardCoord(y, size, 18)
    : Math.round(size * 0.5);

  let targetX = baseX;
  let targetY = baseY;
  const sameSideCount = tokens.filter((t) => t.side === safeSide).length;
  if (!Number.isFinite(Number(x)) && !Number.isFinite(Number(y))) {
    const offsetStep = sameSideCount % 6;
    targetX = clampBoardCoord(
      baseX + (offsetStep % 2 === 0 ? -12 : 12) * Math.floor(offsetStep / 2),
      size,
      20
    );
    targetY = clampBoardCoord(baseY + (offsetStep - 2) * 22, size, 20);
  } else {
    while (
      tokens.some((t) => Math.hypot(t.x - targetX, t.y - targetY) < 10)
    ) {
      targetX = clampBoardCoord(targetX + 14, size, 18);
      targetY = clampBoardCoord(targetY + 10, size, 18);
      if (targetX >= size - 20) break;
    }
  }

  const nextToken = {
    id: nextBoardId('token'),
    agent: safeAgent,
    abbr: getAgentAbbreviation(safeAgent),
    side: safeSide,
    x: targetX,
    y: targetY,
  };

  return {
    strokes: Array.isArray(prev.strokes) ? prev.strokes : [],
    tokens: [...tokens, nextToken],
  };
}

export function moveBoardItem(
  state,
  itemType,
  id,
  dx,
  dy,
  size = BOARD_SVG_SIZE
) {
  const prev = state && typeof state === 'object' ? state : createEmptyBoardState();
  const safeDx = Number(dx) || 0;
  const safeDy = Number(dy) || 0;
  if (!id || (!safeDx && !safeDy)) return prev;

  if (itemType === 'token') {
    return {
      strokes: Array.isArray(prev.strokes) ? prev.strokes : [],
      tokens: (Array.isArray(prev.tokens) ? prev.tokens : []).map((tok) =>
        tok.id === id
          ? {
              ...tok,
              x: clampBoardCoord(tok.x + safeDx, size, 16),
              y: clampBoardCoord(tok.y + safeDy, size, 16),
            }
          : tok
      ),
    };
  }

  if (itemType === 'stroke') {
    return {
      tokens: Array.isArray(prev.tokens) ? prev.tokens : [],
      strokes: (Array.isArray(prev.strokes) ? prev.strokes : []).map((st) => {
        if (st.id !== id) return st;
        if (st.type === 'arrow') {
          return {
            ...st,
            x1: clampBoardCoord(st.x1 + safeDx, size, 8),
            y1: clampBoardCoord(st.y1 + safeDy, size, 8),
            x2: clampBoardCoord(st.x2 + safeDx, size, 8),
            y2: clampBoardCoord(st.y2 + safeDy, size, 8),
          };
        }
        if (st.type === 'circle') {
          return {
            ...st,
            cx: clampBoardCoord(st.cx + safeDx, size, 10),
            cy: clampBoardCoord(st.cy + safeDy, size, 10),
          };
        }
        if (st.type === 'pen' && Array.isArray(st.points)) {
          return {
            ...st,
            points: st.points.map((pt) => ({
              x: clampBoardCoord(pt.x + safeDx, size, 6),
              y: clampBoardCoord(pt.y + safeDy, size, 6),
            })),
          };
        }
        return st;
      }),
    };
  }

  return prev;
}

export function deleteBoardItem(state, itemType, id) {
  const prev = state && typeof state === 'object' ? state : createEmptyBoardState();
  if (!id) return prev;
  if (itemType === 'token') {
    return {
      strokes: Array.isArray(prev.strokes) ? prev.strokes : [],
      tokens: (Array.isArray(prev.tokens) ? prev.tokens : []).filter(
        (t) => t.id !== id
      ),
    };
  }
  if (itemType === 'stroke') {
    return {
      tokens: Array.isArray(prev.tokens) ? prev.tokens : [],
      strokes: (Array.isArray(prev.strokes) ? prev.strokes : []).filter(
        (s) => s.id !== id
      ),
    };
  }
  return prev;
}

export function sanitizeBoardSnapshot(raw, size = BOARD_SVG_SIZE) {
  if (!raw || typeof raw !== 'object') {
    return { map: '', round: 0, strokes: [], tokens: [] };
  }

  let acc = createEmptyBoardState();
  const rawStrokes = Array.isArray(raw.strokes) ? raw.strokes.slice(0, 150) : [];
  rawStrokes.forEach((st) => {
    acc = addBoardStroke(acc, st, { size });
  });

  const rawTokens = Array.isArray(raw.tokens) ? raw.tokens.slice(0, 30) : [];
  const safeTokens = rawTokens
    .filter((t) => t && typeof t === 'object' && t.agent)
    .map((t) => ({
      id: typeof t.id === 'string' && t.id ? t.id : nextBoardId('token'),
      agent: String(t.agent).trim(),
      abbr: String(t.abbr || getAgentAbbreviation(t.agent))
        .trim()
        .slice(0, 4)
        .toUpperCase(),
      side: t.side === 'DEF' ? 'DEF' : 'ATK',
      x: clampBoardCoord(t.x, size, 16),
      y: clampBoardCoord(t.y, size, 16),
    }));

  const roundNum = Number(raw.round);
  return {
    map: typeof raw.map === 'string' ? raw.map.trim() : '',
    round: Number.isFinite(roundNum) && roundNum > 0 ? Math.floor(roundNum) : 0,
    strokes: acc.strokes,
    tokens: safeTokens,
  };
}

export function buildBoardSummary(state, { map = '', round = 0 } = {}) {
  const strokes = Array.isArray(state?.strokes) ? state.strokes : [];
  const tokens = Array.isArray(state?.tokens) ? state.tokens : [];
  const arrows = strokes.filter((s) => s.type === 'arrow').length;
  const circles = strokes.filter((s) => s.type === 'circle').length;
  const pens = strokes.filter((s) => s.type === 'pen').length;

  const parts = [];
  if (arrows > 0) parts.push(`${arrows} ${arrows === 1 ? 'seta' : 'setas'}`);
  if (circles > 0) parts.push(`${circles} ${circles === 1 ? 'área' : 'áreas'}`);
  if (pens > 0) parts.push(`${pens} ${pens === 1 ? 'traço' : 'traços'}`);
  if (tokens.length > 0) {
    parts.push(`${tokens.length} ${tokens.length === 1 ? 'agente' : 'agentes'}`);
  }

  const scope = [
    map ? map.trim() : '',
    round > 0 ? `Round ${round}` : 'Mapa completo',
  ]
    .filter(Boolean)
    .join(' · ');

  return parts.length > 0
    ? `Board tático · ${scope} (${parts.join(', ')})`
    : `Board tático · ${scope}`;
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildBoardPreviewDataUrl(
  state,
  { mapName = 'Valorant', size = BOARD_SVG_SIZE } = {}
) {
  const safe = sanitizeBoardSnapshot(state, size);
  const strokesSvg = safe.strokes
    .map((st) => {
      const color = escapeXml(st.color || '#38bdf8');
      if (st.type === 'arrow') {
        return `<line x1="${st.x1}" y1="${st.y1}" x2="${st.x2}" y2="${st.y2}" stroke="${color}" stroke-width="2.6" stroke-linecap="round" /><circle cx="${st.x2}" cy="${st.y2}" r="3.4" fill="${color}" />`;
      }
      if (st.type === 'circle') {
        return `<circle cx="${st.cx}" cy="${st.cy}" r="${st.r}" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2" />`;
      }
      if (st.type === 'pen' && st.points?.length >= 2) {
        const pts = st.points.map((p) => `${p.x},${p.y}`).join(' ');
        return `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />`;
      }
      return '';
    })
    .join('');

  const tokensSvg = safe.tokens
    .map((tok) => {
      const isAtk = tok.side === 'ATK';
      const fill = isAtk ? '#f59e0b' : '#0ea5e9';
      const stroke = isAtk ? '#fef3c7' : '#e0f2fe';
      return `<g transform="translate(${tok.x}, ${tok.y})"><circle cx="0" cy="0" r="11" fill="${fill}" stroke="${stroke}" stroke-width="1.6" /><text x="0" y="3" text-anchor="middle" font-size="8" font-weight="800" fill="#0f172a" font-family="sans-serif">${escapeXml(tok.abbr)}</text></g>`;
    })
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="12" fill="#0f172a" /><text x="14" y="22" font-size="11" font-weight="700" fill="#94a3b8" font-family="sans-serif">${escapeXml(mapName)}</text>${strokesSvg}${tokensSvg}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function computeRoundTacticalBrief(round) {
  if (!round || typeof round !== 'object') return null;
  const kills = Array.isArray(round.kills) ? round.kills : [];
  const sortedKills = kills
    .slice()
    .sort((a, b) => (Number(a?.timestamp_sec) || 0) - (Number(b?.timestamp_sec) || 0));
  const firstKill =
    sortedKills.find((k) => k?.first_kill) || sortedKills[0] || null;
  const firstBloodTeam =
    firstKill?.killer_team === 'friendly' || firstKill?.killer_team === 'enemy'
      ? firstKill.killer_team
      : null;

  const friendlyDeaths = kills.filter((k) => k?.victim_team === 'friendly').length;
  const enemyDeaths = kills.filter((k) => k?.victim_team === 'enemy').length;
  const friendlyAlive = Math.max(0, 5 - friendlyDeaths);
  const enemyAlive = Math.max(0, 5 - enemyDeaths);

  const friendlyLoadout = Number(round.economy?.friendly?.loadout_total);
  const enemyLoadout = Number(round.economy?.enemy?.loadout_total);
  const hasEcon =
    Number.isFinite(friendlyLoadout) && Number.isFinite(enemyLoadout);
  const econDelta = hasEcon ? friendlyLoadout - enemyLoadout : null;
  const econStatus =
    econDelta === null
      ? null
      : econDelta >= 3000
        ? 'advantage'
        : econDelta <= -3000
          ? 'disadvantage'
          : 'even';

  return {
    roundNumber: round.round_number,
    winner: round.winner || null,
    winType: round.win_type || '',
    firstBloodTeam,
    firstBloodPlayer: firstKill?.killer || '',
    openingBalance:
      firstBloodTeam === 'friendly'
        ? '5v4'
        : firstBloodTeam === 'enemy'
          ? '4v5'
          : null,
    friendlyAlive,
    enemyAlive,
    econDelta,
    econStatus,
  };
}

export function computeEconomyOverview(rounds = []) {
  const safeRounds = Array.isArray(rounds)
    ? rounds.filter((r) => r && r.economy)
    : [];
  const initBucket = () => ({ won: 0, total: 0 });
  const pistol = initBucket();
  const fullBuy = initBucket();
  const ecoOrHalf = initBucket();
  const econAdvantage = initBucket();

  safeRounds.forEach((r) => {
    const won = r.winner === 'friendly' ? 1 : 0;
    const buyType = r.economy?.friendly?.buy_type;
    if (buyType === 'pistol') {
      pistol.total += 1;
      pistol.won += won;
    } else if (buyType === 'full_buy') {
      fullBuy.total += 1;
      fullBuy.won += won;
    } else if (buyType === 'eco' || buyType === 'half_buy') {
      ecoOrHalf.total += 1;
      ecoOrHalf.won += won;
    }

    const fl = Number(r.economy?.friendly?.loadout_total);
    const el = Number(r.economy?.enemy?.loadout_total);
    if (Number.isFinite(fl) && Number.isFinite(el) && fl - el >= 3000) {
      econAdvantage.total += 1;
      econAdvantage.won += won;
    }
  });

  return {
    total: safeRounds.length,
    pistol,
    fullBuy,
    ecoOrHalf,
    econAdvantage,
  };
}
