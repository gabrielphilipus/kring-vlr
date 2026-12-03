import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Circle as CircleIcon,
  Coins,
  Crosshair,
  Flame,
  Link2,
  MapPin,
  MousePointer2,
  Pencil,
  RotateCcw,
  Shield,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  UserPlus,
  Zap,
} from 'lucide-react';
import {
  getMapCalibration,
  projectGameCoordToMinimap,
} from '../../constants/mapCalibrations';
import {
  BOARD_COLORS,
  DEFAULT_AGENT_NAMES,
  addAgentToken,
  addBoardStroke,
  buildBoardPreviewDataUrl,
  buildBoardSummary,
  computeEconomyOverview,
  computeRoundTacticalBrief,
  createEmptyBoardState,
  deleteBoardItem,
  moveBoardItem,
  sanitizeBoardSnapshot,
} from './tacticalBoardModel';

const SVG_SIZE = 360;
const SVG_PAD = 24;

const BUY_TYPE_LABELS = {
  pistol: 'Pistol',
  eco: 'Eco',
  half_buy: 'Half / Forçado',
  full_buy: 'Armado',
};

export function computeCoordBounds(rounds = []) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;

  const includePoint = (pt) => {
    if (!pt || typeof pt !== 'object') return;
    const x = Number(pt.x);
    const y = Number(pt.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    count += 1;
  };

  (Array.isArray(rounds) ? rounds : []).forEach((r) => {
    if (!r || typeof r !== 'object') return;
    includePoint(r.plant?.location);
    includePoint(r.defuse?.location);
    (Array.isArray(r.plant?.player_locations)
      ? r.plant.player_locations
      : []
    ).forEach(includePoint);
    (Array.isArray(r.defuse?.player_locations)
      ? r.defuse.player_locations
      : []
    ).forEach(includePoint);
    (Array.isArray(r.kills) ? r.kills : []).forEach((k) => {
      includePoint(k?.victim_location);
      includePoint(k?.killer_location);
      (Array.isArray(k?.player_locations) ? k.player_locations : []).forEach(
        includePoint
      );
    });
  });

  if (count === 0) return null;

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const maxSpan = Math.max(spanX, spanY);
  const safeSpan = maxSpan > 0 ? maxSpan : 1000;
  const margin = Math.max(250, safeSpan * 0.12);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const halfSide = safeSpan / 2 + margin;

  return {
    minX: cx - halfSide,
    maxX: cx + halfSide,
    minY: cy - halfSide,
    maxY: cy + halfSide,
    count,
  };
}

export function projectPoint(pt, bounds, size = SVG_SIZE, pad = SVG_PAD) {
  if (!pt || !bounds || typeof pt !== 'object') return null;
  const x = Number(pt.x);
  const y = Number(pt.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const spanX = bounds.maxX - bounds.minX;
  const spanY = bounds.maxY - bounds.minY;
  const inner = size - pad * 2;
  const px =
    Number.isFinite(spanX) && spanX > 0
      ? pad + ((x - bounds.minX) / spanX) * inner
      : size / 2;
  const py =
    Number.isFinite(spanY) && spanY > 0
      ? pad + ((y - bounds.minY) / spanY) * inner
      : size / 2;
  return {
    cx: Math.round(px * 10) / 10,
    cy: Math.round(py * 10) / 10,
  };
}

export function isSameKill(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a === b) return true;
  if (a.round != null && b.round != null && Number(a.round) !== Number(b.round)) {
    return false;
  }
  const tsA = Number(a.timestamp_sec);
  const tsB = Number(b.timestamp_sec);
  const sameTs =
    Number.isFinite(tsA) && Number.isFinite(tsB)
      ? Math.abs(tsA - tsB) < 0.01
      : String(a.time || '') === String(b.time || '');
  if (!sameTs) return false;
  return (
    String(a.killer || '').trim() === String(b.killer || '').trim() &&
    String(a.victim || '').trim() === String(b.victim || '').trim()
  );
}

export function resolveMarkerOffsets(
  markers = [],
  { minDist = 15, size = SVG_SIZE, pad = 24, maxOffset = 22 } = {}
) {
  const clampDraw = (val) =>
    Math.max(pad, Math.min(size - pad, Math.round(val * 10) / 10));
  const clampAnchor = (val) =>
    Math.max(10, Math.min(size - 10, Math.round(val * 10) / 10));

  const valid = (Array.isArray(markers) ? markers : []).map((m) => ({
    ...m,
    anchorX: clampAnchor(Number(m.cx)),
    anchorY: clampAnchor(Number(m.cy)),
    drawX: Number(m.cx),
    drawY: Number(m.cy),
  }));

  const visited = new Array(valid.length).fill(false);
  for (let i = 0; i < valid.length; i += 1) {
    if (visited[i]) continue;
    const queue = [i];
    const cluster = [];
    visited[i] = true;

    while (queue.length > 0) {
      const idx = queue.shift();
      cluster.push(idx);
      const a = valid[idx];
      for (let j = 0; j < valid.length; j += 1) {
        if (visited[j]) continue;
        const b = valid[j];
        if (Math.hypot(a.cx - b.cx, a.cy - b.cy) < minDist) {
          visited[j] = true;
          queue.push(j);
        }
      }
    }

    if (cluster.length > 1) {
      const centerX =
        cluster.reduce((sum, idx) => sum + valid[idx].cx, 0) / cluster.length;
      const centerY =
        cluster.reduce((sum, idx) => sum + valid[idx].cy, 0) / cluster.length;

      const useTwoRings = cluster.length > 6;
      const singleRingRadius = Math.min(
        maxOffset,
        Math.max(12, 8 + cluster.length * 1.5)
      );
      const outerRadius = Math.min(maxOffset, 22);
      const innerRadius = Math.min(12, outerRadius * 0.55);
      const maxRingRadius = useTwoRings ? outerRadius : singleRingRadius;

      const safeMin = pad + maxRingRadius;
      const safeMax = size - pad - maxRingRadius;
      const safeCenterX =
        safeMin <= safeMax
          ? Math.max(safeMin, Math.min(safeMax, centerX))
          : size / 2;
      const safeCenterY =
        safeMin <= safeMax
          ? Math.max(safeMin, Math.min(safeMax, centerY))
          : size / 2;

      if (useTwoRings) {
        const innerCount = 5;
        const outerCount = cluster.length - innerCount;
        cluster.forEach((idx, k) => {
          if (k < innerCount) {
            const angle = (2 * Math.PI * k) / innerCount - Math.PI / 4;
            valid[idx].drawX = clampDraw(
              safeCenterX + Math.cos(angle) * innerRadius
            );
            valid[idx].drawY = clampDraw(
              safeCenterY + Math.sin(angle) * innerRadius
            );
          } else {
            const outerIdx = k - innerCount;
            const angle =
              (2 * Math.PI * outerIdx) / outerCount +
              Math.PI / outerCount -
              Math.PI / 4;
            valid[idx].drawX = clampDraw(
              safeCenterX + Math.cos(angle) * outerRadius
            );
            valid[idx].drawY = clampDraw(
              safeCenterY + Math.sin(angle) * outerRadius
            );
          }
        });
      } else {
        cluster.forEach((idx, k) => {
          const angle = (2 * Math.PI * k) / cluster.length - Math.PI / 4;
          valid[idx].drawX = clampDraw(
            safeCenterX + Math.cos(angle) * singleRingRadius
          );
          valid[idx].drawY = clampDraw(
            safeCenterY + Math.sin(angle) * singleRingRadius
          );
        });
      }
    } else {
      const only = valid[cluster[0]];
      only.drawX = clampDraw(only.drawX);
      only.drawY = clampDraw(only.drawY);
    }
  }

  return valid;
}

function formatCredits(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '—';
  return `${num.toLocaleString('pt-BR')} cr`;
}

function formatRoundSec(sec) {
  const num = Number(sec);
  if (!Number.isFinite(num) || num < 0) return null;
  const mins = Math.floor(num / 60);
  const rem = Math.floor(num % 60);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function getSvgPoint(e, svgEl, size = SVG_SIZE) {
  if (!svgEl) return { x: size / 2, y: size / 2 };
  const rect = svgEl.getBoundingClientRect?.();
  let x;
  let y;
  if (rect && rect.width > 0 && rect.height > 0) {
    x = ((e.clientX - rect.left) / rect.width) * size;
    y = ((e.clientY - rect.top) / rect.height) * size;
  } else {
    x = Number.isFinite(e.clientX) ? e.clientX : size / 2;
    y = Number.isFinite(e.clientY) ? e.clientY : size / 2;
  }
  return {
    x: Math.max(0, Math.min(size, Math.round(x * 10) / 10)),
    y: Math.max(0, Math.min(size, Math.round(y * 10) / 10)),
  };
}

export function MatchTactical2DPanel({
  vod,
  analysis = {},
  rounds = [],
  selectedRound = 0,
  activeKill = null,
  onSelectKill,
  onSelectRound,
  hasVideo = false,
  onLinkVideo,
  agents = [],
  onSaveBoardNote = null,
  onSaveBoardTactic = null,
  boardLoadRequest = null,
}) {
  const svgRef = useRef(null);
  const dragRef = useRef(null);

  const [subTab, setSubTab] = useState('map'); // 'map' | 'economy' | 'damage'
  const [mapMode, setMapMode] = useState('events'); // 'events' | 'board'
  const [showEventsInBoard, setShowEventsInBoard] = useState(true);
  const [minimapImgFailed, setMinimapImgFailed] = useState(false);
  const [internalRound, setInternalRound] = useState(selectedRound);
  const [internalSelectedKill, setInternalSelectedKill] = useState(null);
  const [teamFilter, setTeamFilter] = useState('all'); // 'all' | 'friendly' | 'enemy'
  const [showVectors, setShowVectors] = useState(true);
  const [showObjectives, setShowObjectives] = useState(true);
  const [hoveredEvent, setHoveredEvent] = useState(null);
  const [selectedObjective, setSelectedObjective] = useState(null);

  const availableAgents = useMemo(() => {
    const fromCatalog = Array.isArray(agents)
      ? agents
          .filter((a) => a && a.active !== false && a.name)
          .map((a) => String(a.name).trim())
          .filter(Boolean)
      : [];
    return fromCatalog.length > 0 ? fromCatalog : DEFAULT_AGENT_NAMES;
  }, [agents]);

  const [boardTool, setBoardTool] = useState('arrow'); // 'select' | 'arrow' | 'circle' | 'pen'
  const [boardColor, setBoardColor] = useState(BOARD_COLORS[0]);
  const [tokenSide, setTokenSide] = useState('ATK');
  const [tokenAgent, setTokenAgent] = useState(
    () =>
      availableAgents.find((a) => a.toLowerCase() === 'jett') ||
      availableAgents[0] ||
      'Jett'
  );
  const [boardState, setBoardState] = useState(createEmptyBoardState);
  const boardStateRef = useRef(boardState);
  boardStateRef.current = boardState;
  const [boardHistory, setBoardHistory] = useState([]);
  const [draftStroke, setDraftStroke] = useState(null);
  const [selectedBoardItem, setSelectedBoardItem] = useState(null);

  useEffect(() => {
    setInternalRound(selectedRound);
  }, [selectedRound]);

  useEffect(() => {
    setSelectedObjective(null);
  }, [activeKill]);

  useEffect(() => {
    setHoveredEvent(null);
  }, [teamFilter, showObjectives, internalRound, selectedRound]);

  useEffect(() => {
    if (!availableAgents.includes(tokenAgent)) {
      setTokenAgent(availableAgents[0] || 'Jett');
    }
  }, [availableAgents, tokenAgent]);

  useEffect(() => {
    if (!boardLoadRequest?.snapshot) return;
    const loaded = sanitizeBoardSnapshot(boardLoadRequest.snapshot, SVG_SIZE);
    setBoardHistory((hist) => [...hist.slice(-39), boardStateRef.current]);
    setBoardState({ strokes: loaded.strokes, tokens: loaded.tokens });
    setSelectedBoardItem(null);
    setDraftStroke(null);
    setSubTab('map');
    setMapMode('board');
  }, [boardLoadRequest]);

  const activeRound = onSelectRound ? selectedRound : internalRound;
  const effectiveActiveKill = onSelectKill ? activeKill : internalSelectedKill;

  const commitBoardChange = useCallback((updater) => {
    setBoardState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next === prev) return prev;
      setBoardHistory((hist) => [...hist.slice(-39), prev]);
      return next;
    });
  }, []);

  const handleBoardUndo = useCallback(() => {
    setBoardHistory((hist) => {
      if (hist.length === 0) return hist;
      const previous = hist[hist.length - 1];
      setBoardState(previous);
      setSelectedBoardItem(null);
      return hist.slice(0, -1);
    });
  }, []);

  const handleBoardClear = useCallback(() => {
    setBoardState((prev) => {
      if (prev.strokes.length === 0 && prev.tokens.length === 0) return prev;
      setBoardHistory((hist) => [...hist.slice(-39), prev]);
      return createEmptyBoardState();
    });
    setSelectedBoardItem(null);
    setDraftStroke(null);
  }, []);

  const handleAddBoardAgentToken = useCallback(() => {
    commitBoardChange((prev) =>
      addAgentToken(prev, {
        agent: tokenAgent,
        side: tokenSide,
        size: SVG_SIZE,
      })
    );
  }, [commitBoardChange, tokenAgent, tokenSide]);

  const handleDeleteSelectedBoardItem = useCallback(() => {
    if (!selectedBoardItem) return;
    const target = selectedBoardItem;
    commitBoardChange((prev) => deleteBoardItem(prev, target.type, target.id));
    setSelectedBoardItem(null);
  }, [commitBoardChange, selectedBoardItem]);

  const handleRoundChange = useCallback(
    (roundNum) => {
      setSelectedObjective(null);
      setHoveredEvent(null);
      if (onSelectRound) {
        onSelectRound(roundNum);
      } else {
        setInternalRound(roundNum);
      }
    },
    [onSelectRound]
  );

  const mapCalibration = useMemo(
    () =>
      getMapCalibration(
        analysis?.map_asset_path,
        vod?.map,
        analysis?.map
      ),
    [analysis?.map_asset_path, vod?.map, analysis?.map]
  );

  useEffect(() => {
    setMinimapImgFailed(false);
  }, [mapCalibration?.displayIcon]);

  const bounds = useMemo(
    () => (mapCalibration ? null : computeCoordBounds(rounds)),
    [mapCalibration, rounds]
  );

  const projectCoord = useCallback(
    (pt) =>
      mapCalibration
        ? projectGameCoordToMinimap(pt, mapCalibration, SVG_SIZE)
        : projectPoint(pt, bounds, SVG_SIZE, SVG_PAD),
    [mapCalibration, bounds]
  );

  const currentRound = useMemo(
    () =>
      activeRound > 0
        ? rounds.find((r) => r.round_number === activeRound) || null
        : null,
    [rounds, activeRound]
  );

  const scopedRounds = useMemo(
    () => (currentRound ? [currentRound] : rounds),
    [currentRound, rounds]
  );

  const playerAgentMap = useMemo(() => {
    const map = new Map();
    const rawStats = analysis?.players_stats;
    if (!rawStats || typeof rawStats !== 'object') return map;
    Object.entries(rawStats).forEach(([name, s]) => {
      if (!s || typeof s !== 'object' || !s.agent) return;
      if (name) map.set(name.trim().toLowerCase(), s.agent);
      if (s.riot_id) map.set(String(s.riot_id).trim().toLowerCase(), s.agent);
    });
    return map;
  }, [analysis?.players_stats]);

  const playerDamageRows = useMemo(() => {
    const rawStats = analysis?.players_stats;
    if (!rawStats || typeof rawStats !== 'object') return [];
    return Object.entries(rawStats)
      .filter(([, s]) => s && typeof s === 'object')
      .map(([name, s]) => ({
        name: (s.riot_id || name || '').trim(),
        agent: s.agent || 'Agente',
        team: s.team || 'friendly',
        damage_dealt: Number(s.damage_dealt) || 0,
        damage_received: Number(s.damage_received) || 0,
        adr: Number(s.adr) || 0,
        delta_damage:
          s.delta_damage != null
            ? Number(s.delta_damage)
            : (Number(s.damage_dealt) || 0) - (Number(s.damage_received) || 0),
        headshots_hits: Number(s.headshots_hits) || 0,
        bodyshots_hits: Number(s.bodyshots_hits) || 0,
        legshots_hits: Number(s.legshots_hits) || 0,
        shot_hs_pct: s.shot_hs_pct,
        ability_casts: s.ability_casts || null,
      }))
      .sort(
        (a, b) =>
          (a.team === b.team ? 0 : a.team === 'friendly' ? -1 : 1) ||
          b.damage_dealt - a.damage_dealt
      );
  }, [analysis?.players_stats]);

  const economySummaryList = useMemo(
    () => rounds.filter((r) => r && r.economy),
    [rounds]
  );

  const economyOverview = useMemo(
    () => computeEconomyOverview(rounds),
    [rounds]
  );

  const roundBrief = useMemo(
    () => (currentRound ? computeRoundTacticalBrief(currentRound) : null),
    [currentRound]
  );

  const playerTeamMap = useMemo(() => {
    const map = new Map();
    const rawStats = analysis?.players_stats;
    if (!rawStats || typeof rawStats !== 'object') return map;
    Object.entries(rawStats).forEach(([name, s]) => {
      if (!s || typeof s !== 'object' || !s.team) return;
      if (name) map.set(name.trim().toLowerCase(), s.team);
      if (s.riot_id) map.set(String(s.riot_id).trim().toLowerCase(), s.team);
    });
    return map;
  }, [analysis?.players_stats]);

  const sortedEconomyPlayers = useMemo(() => {
    const raw = currentRound?.economy?.players;
    if (!raw || typeof raw !== 'object') return [];
    return Object.entries(raw)
      .map(([playerName, eInfo]) => ({
        playerName,
        eInfo,
        team:
          eInfo?.team ||
          playerTeamMap.get(String(playerName).trim().toLowerCase()) ||
          'friendly',
      }))
      .sort(
        (a, b) =>
          (a.team === b.team ? 0 : a.team === 'friendly' ? -1 : 1) ||
          (Number(b.eInfo?.loadout_value) || 0) -
            (Number(a.eInfo?.loadout_value) || 0)
      );
  }, [currentRound?.economy?.players, playerTeamMap]);

  const plottedKills = useMemo(() => {
    const items = [];
    scopedRounds.forEach((r) => {
      (Array.isArray(r?.kills) ? r.kills : []).forEach((k, idx) => {
        const vPt = projectCoord(k?.victim_location);
        const kPt = projectCoord(k?.killer_location);
        if (!vPt && !kPt) return;
        items.push({
          key: `${r.round_number}-${idx}-${k.timestamp_sec}`,
          kill: k,
          roundNumber: r.round_number,
          vPt,
          kPt,
        });
      });
    });
    return items;
  }, [scopedRounds, projectCoord]);

  const plottedObjectives = useMemo(() => {
    const plants = [];
    const defuses = [];
    scopedRounds.forEach((r) => {
      const pPt = projectCoord(r?.plant?.location);
      if (pPt) {
        const planter = r.plant?.planter || '';
        plants.push({
          key: `plant-${r.round_number}`,
          roundNumber: r.round_number,
          site: r.plant?.site || '',
          planter,
          agent: playerAgentMap.get(planter.trim().toLowerCase()) || '',
          roundTimeSec: r.plant?.round_time_sec ?? null,
          pt: pPt,
        });
      }
      const dPt = projectCoord(r?.defuse?.location);
      if (dPt) {
        const defuser = r.defuse?.defuser || '';
        defuses.push({
          key: `defuse-${r.round_number}`,
          roundNumber: r.round_number,
          defuser,
          agent: playerAgentMap.get(defuser.trim().toLowerCase()) || '',
          roundTimeSec: r.defuse?.round_time_sec ?? null,
          pt: dPt,
        });
      }
    });
    return { plants, defuses };
  }, [scopedRounds, projectCoord, playerAgentMap]);

  const visibleKills = useMemo(
    () =>
      plottedKills.filter(
        (item) => teamFilter === 'all' || item.kill.killer_team === teamFilter
      ),
    [plottedKills, teamFilter]
  );

  const visiblePlants = useMemo(
    () => (showObjectives ? plottedObjectives.plants : []),
    [showObjectives, plottedObjectives.plants]
  );

  const visibleDefuses = useMemo(
    () => (showObjectives ? plottedObjectives.defuses : []),
    [showObjectives, plottedObjectives.defuses]
  );

  const hasAnyCoords =
    plottedKills.length > 0 ||
    plottedObjectives.plants.length > 0 ||
    plottedObjectives.defuses.length > 0;
  const hasVisibleMarkers =
    visibleKills.length > 0 ||
    visiblePlants.length > 0 ||
    visibleDefuses.length > 0;
  const showMinimapImage = Boolean(
    mapCalibration?.displayIcon && !minimapImgFailed
  );
  const coordModeNote = showMinimapImage
    ? 'Minimapa calibrado (Valorant)'
    : mapCalibration
      ? 'Projeção calibrada (minimapa indisponível offline)'
      : 'Projeção proporcional (mapa sem calibração)';

  const markerLayout = useMemo(() => {
    const rawMarkers = [];
    visibleKills.forEach((item) => {
      const pt = item.vPt || item.kPt;
      if (!pt) return;
      rawMarkers.push({
        id: item.key,
        kind: 'kill',
        cx: pt.cx,
        cy: pt.cy,
        killItem: item,
      });
    });
    visiblePlants.forEach((pl) => {
      rawMarkers.push({
        id: pl.key,
        kind: 'plant',
        cx: pl.pt.cx,
        cy: pl.pt.cy,
        objective: pl,
      });
    });
    visibleDefuses.forEach((df) => {
      rawMarkers.push({
        id: df.key,
        kind: 'defuse',
        cx: df.pt.cx,
        cy: df.pt.cy,
        objective: df,
      });
    });

    const positioned = resolveMarkerOffsets(rawMarkers);
    const sortedKills = positioned
      .filter((m) => m.kind === 'kill')
      .sort(
        (a, b) =>
          (isSameKill(effectiveActiveKill, a.killItem.kill) ? 1 : 0) -
          (isSameKill(effectiveActiveKill, b.killItem.kill) ? 1 : 0)
      );
    return {
      kills: sortedKills,
      plants: positioned.filter((m) => m.kind === 'plant'),
      defuses: positioned.filter((m) => m.kind === 'defuse'),
    };
  }, [visibleKills, visiblePlants, visibleDefuses, effectiveActiveKill]);

  const activeKillEvent = useMemo(() => {
    if (!effectiveActiveKill) return null;
    const match = visibleKills.find((item) =>
      isSameKill(effectiveActiveKill, item.kill)
    );
    if (!match) return null;
    return {
      kind: 'kill',
      roundNumber: match.roundNumber,
      kill: match.kill,
    };
  }, [effectiveActiveKill, visibleKills]);

  const isSelectedKillHiddenByFilter = Boolean(
    effectiveActiveKill && !activeKillEvent
  );

  const visibleSelectedObjective = useMemo(() => {
    if (!selectedObjective || !showObjectives) return null;
    const list =
      selectedObjective.kind === 'plant' ? visiblePlants : visibleDefuses;
    return list.some((obj) => obj.key === selectedObjective.objective?.key)
      ? selectedObjective
      : null;
  }, [selectedObjective, showObjectives, visiblePlants, visibleDefuses]);

  const inspectedEvent =
    hoveredEvent || visibleSelectedObjective || activeKillEvent;

  const boardElementCount =
    boardState.strokes.length + boardState.tokens.length;
  const showEventsLayer = mapMode === 'events' || showEventsInBoard;
  const hasBoardContent =
    boardState.strokes.length > 0 ||
    boardState.tokens.length > 0 ||
    Boolean(draftStroke);

  const handleSvgMouseDown = useCallback(
    (e) => {
      if (mapMode !== 'board') return;
      const pt = getSvgPoint(e, svgRef.current, SVG_SIZE);
      if (boardTool === 'select') {
        setSelectedBoardItem(null);
        return;
      }
      setSelectedBoardItem(null);
      if (boardTool === 'arrow') {
        setDraftStroke({
          type: 'arrow',
          x1: pt.x,
          y1: pt.y,
          x2: pt.x,
          y2: pt.y,
          color: boardColor,
        });
      } else if (boardTool === 'circle') {
        setDraftStroke({
          type: 'circle',
          cx: pt.x,
          cy: pt.y,
          r: 0,
          color: boardColor,
        });
      } else if (boardTool === 'pen') {
        setDraftStroke({
          type: 'pen',
          points: [pt],
          color: boardColor,
        });
      }
    },
    [mapMode, boardTool, boardColor]
  );

  const handleSvgMouseMove = useCallback(
    (e) => {
      if (mapMode !== 'board') return;
      const pt = getSvgPoint(e, svgRef.current, SVG_SIZE);
      if (dragRef.current) {
        const drag = dragRef.current;
        const dx = pt.x - drag.prevPt.x;
        const dy = pt.y - drag.prevPt.y;
        if (!dx && !dy) return;
        drag.moved = true;
        drag.prevPt = pt;
        setBoardState((prev) =>
          moveBoardItem(prev, drag.type, drag.id, dx, dy, SVG_SIZE)
        );
        return;
      }
      if (!draftStroke) return;
      setDraftStroke((prev) => {
        if (!prev) return prev;
        if (prev.type === 'arrow') {
          return { ...prev, x2: pt.x, y2: pt.y };
        }
        if (prev.type === 'circle') {
          return { ...prev, r: Math.hypot(pt.x - prev.cx, pt.y - prev.cy) };
        }
        if (prev.type === 'pen') {
          const last = prev.points[prev.points.length - 1];
          if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1) {
            return prev;
          }
          return { ...prev, points: [...prev.points, pt] };
        }
        return prev;
      });
    },
    [mapMode, draftStroke]
  );

  const handleSvgMouseUp = useCallback(() => {
    if (dragRef.current) {
      const drag = dragRef.current;
      dragRef.current = null;
      if (drag.moved && drag.snapshotBeforeDrag) {
        setBoardHistory((hist) => [
          ...hist.slice(-39),
          drag.snapshotBeforeDrag,
        ]);
      }
      return;
    }
    if (!draftStroke) return;
    const finished = draftStroke;
    setDraftStroke(null);
    const isValid =
      (finished.type === 'arrow' &&
        Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1) >= 4) ||
      (finished.type === 'circle' && finished.r >= 6) ||
      (finished.type === 'pen' &&
        Array.isArray(finished.points) &&
        finished.points.length >= 2);
    if (isValid) {
      commitBoardChange((prev) =>
        addBoardStroke(prev, finished, { size: SVG_SIZE })
      );
    }
  }, [draftStroke, commitBoardChange]);

  const startBoardItemDrag = useCallback(
    (e, type, id) => {
      if (mapMode !== 'board' || boardTool !== 'select') return;
      e.stopPropagation();
      const pt = getSvgPoint(e, svgRef.current, SVG_SIZE);
      setSelectedBoardItem({ type, id });
      dragRef.current = {
        type,
        id,
        prevPt: pt,
        moved: false,
        snapshotBeforeDrag: boardState,
      };
    },
    [mapMode, boardTool, boardState]
  );

  const handleSaveBoardAsNote = useCallback(() => {
    if (!onSaveBoardNote || boardElementCount === 0) return;
    const mapName = vod?.map || analysis?.map || '';
    const snapshot = sanitizeBoardSnapshot(
      { map: mapName, round: activeRound, ...boardState },
      SVG_SIZE
    );
    onSaveBoardNote({
      snapshot,
      summary: buildBoardSummary(boardState, {
        map: mapName,
        round: activeRound,
      }),
      round: activeRound > 0 ? activeRound : null,
    });
  }, [
    onSaveBoardNote,
    boardElementCount,
    vod?.map,
    analysis?.map,
    activeRound,
    boardState,
  ]);

  const handleSaveBoardAsTactic = useCallback(() => {
    if (!onSaveBoardTactic || boardElementCount === 0) return;
    const mapName = vod?.map || analysis?.map || 'Valorant';
    const snapshot = sanitizeBoardSnapshot(
      { map: mapName, round: activeRound, ...boardState },
      SVG_SIZE
    );
    const summary = buildBoardSummary(boardState, {
      map: mapName,
      round: activeRound,
    });

    const roundSideRaw = String(currentRound?.side || '').trim().toLowerCase();
    let inferredSide = 'Ambos';
    if (roundSideRaw === 'ataque' || roundSideRaw === 'attack') {
      inferredSide = 'Ataque';
    } else if (roundSideRaw === 'defesa' || roundSideRaw === 'defense') {
      inferredSide = 'Defesa';
    } else if (boardState.tokens.length > 0) {
      const hasAtk = boardState.tokens.some((t) => t.side === 'ATK');
      const hasDef = boardState.tokens.some((t) => t.side === 'DEF');
      if (hasAtk && !hasDef) inferredSide = 'Ataque';
      else if (hasDef && !hasAtk) inferredSide = 'Defesa';
    }

    const previewUrl = buildBoardPreviewDataUrl(boardState, {
      mapName,
      size: SVG_SIZE,
    });
    onSaveBoardTactic({
      title: `${mapName}${activeRound > 0 ? ` R${activeRound}` : ''} · ${vod?.title || 'Board Tático'}`,
      map: mapName,
      category: 'Execução',
      side: inferredSide,
      description: summary,
      imageData: previewUrl,
      image: previewUrl,
      boardSnapshot: snapshot,
    });
  }, [
    onSaveBoardTactic,
    boardElementCount,
    vod?.map,
    vod?.title,
    analysis?.map,
    activeRound,
    currentRound?.side,
    boardState,
  ]);

  const selectKillMarker = useCallback(
    (kill) => {
      setSelectedObjective(null);
      if (onSelectKill) {
        onSelectKill(kill);
      } else {
        setInternalSelectedKill(kill);
      }
    },
    [onSelectKill]
  );

  const toggleObjectiveSelection = useCallback((kind, obj) => {
    setSelectedObjective((prev) =>
      prev?.kind === kind && prev?.objective?.key === obj.key
        ? null
        : { kind, roundNumber: obj.roundNumber, objective: obj }
    );
  }, []);

  return (
    <div className={`tactical-2d-panel ${hasVideo ? 'is-compact' : ''}`}>
      <div className="tactical-2d-header">
        <div className="tactical-2d-subtabs">
          <button
            type="button"
            className={`review-tab-btn ${subTab === 'map' ? 'active' : ''}`}
            onClick={() => setSubTab('map')}
          >
            <MapPin size={13} /> Mapa Tático 2D
          </button>
          <button
            type="button"
            className={`review-tab-btn ${subTab === 'economy' ? 'active' : ''}`}
            onClick={() => setSubTab('economy')}
          >
            <Coins size={13} /> Economia
          </button>
          <button
            type="button"
            className={`review-tab-btn ${subTab === 'damage' ? 'active' : ''}`}
            onClick={() => setSubTab('damage')}
          >
            <Flame size={13} /> Dano & Habilidades
          </button>
        </div>

        {!hasVideo && onLinkVideo && (
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={onLinkVideo}
            title="Vincular arquivo de vídeo local para sincronizar replays com esta análise"
          >
            <Link2 size={13} /> Vincular vídeo local
          </button>
        )}
      </div>

      {subTab === 'map' && (
        <div className="tactical-2d-map-section">
          <div className="tactical-2d-map-meta">
            <span>
              <strong>{vod?.map || 'Mapa'}</strong> ·{' '}
              {activeRound > 0
                ? `Round ${activeRound} (${currentRound?.win_type || '—'})`
                : `Todos os rounds (${rounds.length})`}
            </span>
            <span className="tactical-2d-coord-note">{coordModeNote}</span>
          </div>

          <div
            className="tactical-2d-mode-bar"
            role="group"
            aria-label="Modo de visualização do mapa"
          >
            <button
              type="button"
              aria-pressed={mapMode === 'events'}
              className={`tactical-2d-filter-btn ${mapMode === 'events' ? 'active' : ''}`}
              onClick={() => setMapMode('events')}
            >
              Eventos da Partida
            </button>
            <button
              type="button"
              aria-pressed={mapMode === 'board'}
              className={`tactical-2d-filter-btn ${mapMode === 'board' ? 'active' : ''}`}
              onClick={() => setMapMode('board')}
            >
              <Pencil size={11} /> Board Tático
              {boardElementCount > 0 ? ` (${boardElementCount})` : ''}
            </button>
            {mapMode === 'board' && (
              <button
                type="button"
                aria-pressed={showEventsInBoard}
                className={`tactical-2d-filter-btn ${showEventsInBoard ? 'active' : ''}`}
                onClick={() => setShowEventsInBoard((prev) => !prev)}
              >
                Camada de eventos
              </button>
            )}
          </div>

          {roundBrief && (
            <div className="tactical-2d-round-brief">
              {roundBrief.winner && (
                <span
                  className={`tactical-2d-brief-pill ${roundBrief.winner === 'friendly' ? 'win' : 'loss'}`}
                >
                  {roundBrief.winner === 'friendly' ? 'Vitória' : 'Derrota'}
                </span>
              )}
              {roundBrief.firstBloodTeam && (
                <span className="tactical-2d-brief-pill">
                  FB:{' '}
                  <strong>
                    {roundBrief.firstBloodTeam === 'friendly'
                      ? 'Aliado'
                      : 'Rival'}
                  </strong>{' '}
                  ({roundBrief.openingBalance})
                </span>
              )}
              <span className="tactical-2d-brief-pill">
                Fim: <strong>{roundBrief.friendlyAlive}v{roundBrief.enemyAlive}</strong>
              </span>
              {roundBrief.econDelta !== null && (
                <span
                  className={`tactical-2d-brief-pill ${roundBrief.econStatus === 'advantage' ? 'win' : roundBrief.econStatus === 'disadvantage' ? 'loss' : ''}`}
                >
                  Δ Econ:{' '}
                  <strong>
                    {roundBrief.econDelta >= 0 ? '+' : '-'}
                    {Math.abs(roundBrief.econDelta).toLocaleString('pt-BR')} cr
                  </strong>
                </span>
              )}
            </div>
          )}

          {mapMode === 'board' && (
            <div className="tactical-board-toolbar">
              <div className="tactical-board-row">
                <div
                  className="tactical-2d-filter-group"
                  role="group"
                  aria-label="Ferramentas do board tático"
                >
                  {[
                    { id: 'select', label: 'Mover', icon: MousePointer2 },
                    { id: 'arrow', label: 'Seta', icon: TrendingUp },
                    { id: 'circle', label: 'Círculo', icon: CircleIcon },
                    { id: 'pen', label: 'Caneta', icon: Pencil },
                  ].map((tool) => {
                    const ToolIcon = tool.icon;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        aria-pressed={boardTool === tool.id}
                        className={`tactical-2d-filter-btn ${boardTool === tool.id ? 'active' : ''}`}
                        onClick={() => setBoardTool(tool.id)}
                      >
                        <ToolIcon size={11} /> {tool.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  className="tactical-board-colors"
                  role="group"
                  aria-label="Cor do traço"
                >
                  {BOARD_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={`Cor ${color}`}
                      aria-pressed={boardColor === color}
                      className={`tactical-board-color-swatch ${boardColor === color ? 'active' : ''}`}
                      style={{ backgroundColor: color }}
                      onClick={() => setBoardColor(color)}
                    />
                  ))}
                </div>
              </div>

              <div className="tactical-board-row">
                <div className="tactical-2d-filter-group">
                  {['ATK', 'DEF'].map((sideOpt) => (
                    <button
                      key={sideOpt}
                      type="button"
                      aria-pressed={tokenSide === sideOpt}
                      className={`tactical-2d-filter-btn ${tokenSide === sideOpt ? 'active' : ''}`}
                      onClick={() => setTokenSide(sideOpt)}
                    >
                      {sideOpt}
                    </button>
                  ))}
                  <select
                    className="tactical-board-select"
                    aria-label="Agente para o board"
                    value={tokenAgent}
                    onChange={(e) => setTokenAgent(e.target.value)}
                  >
                    {availableAgents.map((agentName) => (
                      <option key={agentName} value={agentName}>
                        {agentName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="tactical-2d-filter-btn"
                    onClick={handleAddBoardAgentToken}
                  >
                    <UserPlus size={11} /> + Agente
                  </button>
                </div>

                <div className="tactical-board-actions">
                  <button
                    type="button"
                    className="tactical-2d-filter-btn"
                    disabled={boardHistory.length === 0}
                    onClick={handleBoardUndo}
                  >
                    <RotateCcw size={11} /> Desfazer
                  </button>
                  {boardTool === 'select' && selectedBoardItem && (
                    <button
                      type="button"
                      className="tactical-2d-filter-btn"
                      onClick={handleDeleteSelectedBoardItem}
                    >
                      <Trash2 size={11} /> Remover
                    </button>
                  )}
                  <button
                    type="button"
                    className="tactical-2d-filter-btn"
                    disabled={boardElementCount === 0}
                    onClick={handleBoardClear}
                  >
                    Limpar
                  </button>
                  {onSaveBoardNote && (
                    <button
                      type="button"
                      className="tactical-2d-filter-btn"
                      disabled={boardElementCount === 0}
                      onClick={handleSaveBoardAsNote}
                    >
                      <BookmarkPlus size={11} /> Anexar na nota
                    </button>
                  )}
                  {onSaveBoardTactic && (
                    <button
                      type="button"
                      className="tactical-2d-filter-btn"
                      disabled={boardElementCount === 0}
                      onClick={handleSaveBoardAsTactic}
                    >
                      Salvar em Táticas
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {(mapMode === 'events' || showEventsInBoard) &&
            (hasAnyCoords || activeRound > 0) && (
            <div className="tactical-2d-controls">
              {rounds.length > 0 && (
                <select
                  className="tactical-2d-round-select"
                  aria-label="Filtrar round no mapa"
                  value={activeRound}
                  onChange={(e) => handleRoundChange(Number(e.target.value))}
                >
                  <option value={0}>Todos ({rounds.length})</option>
                  {rounds.map((r) => (
                    <option key={r.round_number} value={r.round_number}>
                      Round {r.round_number}
                    </option>
                  ))}
                </select>
              )}

              <div
                className="tactical-2d-filter-group"
                role="group"
                aria-label="Filtrar abates por equipe no mapa"
              >
                {[
                  { id: 'all', label: 'Todos' },
                  { id: 'friendly', label: 'Aliados' },
                  { id: 'enemy', label: 'Inimigos' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={teamFilter === opt.id}
                    className={`tactical-2d-filter-btn ${teamFilter === opt.id ? 'active' : ''}`}
                    onClick={() => setTeamFilter(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div
                className="tactical-2d-filter-group"
                role="group"
                aria-label="Camadas do mapa"
              >
                <button
                  type="button"
                  aria-pressed={showVectors}
                  className={`tactical-2d-filter-btn ${showVectors ? 'active' : ''}`}
                  onClick={() => setShowVectors((prev) => !prev)}
                  title="Mostrar ou ocultar linhas de trajetória dos abates"
                >
                  Vetores
                </button>
                <button
                  type="button"
                  aria-pressed={showObjectives}
                  className={`tactical-2d-filter-btn ${showObjectives ? 'active' : ''}`}
                  onClick={() => setShowObjectives((prev) => !prev)}
                  title="Mostrar ou ocultar marcadores de Plant (P) e Defuse (D)"
                >
                  Plant/Defuse
                </button>
              </div>
            </div>
          )}

          {!hasAnyCoords && mapMode === 'events' ? (
            <div className="tactical-2d-empty">
              <MapPin size={28} />
              <p>
                Sem coordenadas 2D registradas{' '}
                {activeRound > 0
                  ? `no Round ${activeRound}.`
                  : 'nesta partida.'}
              </p>
            </div>
          ) : (
            <div className="tactical-2d-canvas-wrap">
              <svg
                ref={svgRef}
                className={`tactical-2d-svg ${mapMode === 'board' ? `is-board-mode tool-${boardTool}` : ''}`}
                viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
                role="img"
                aria-label={`Mapa tático 2D de ${vod?.map || 'Valorant'}`}
                onMouseDown={handleSvgMouseDown}
                onMouseMove={handleSvgMouseMove}
                onMouseUp={handleSvgMouseUp}
                onMouseLeave={handleSvgMouseUp}
              >
                <defs>
                  <pattern
                    id="tactical-grid"
                    width="36"
                    height="36"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M 36 0 L 0 0 0 36"
                      fill="none"
                      stroke="rgba(148, 163, 184, 0.14)"
                      strokeWidth="1"
                    />
                  </pattern>
                  <clipPath id="tactical-map-clip">
                    <rect
                      x="0"
                      y="0"
                      width={SVG_SIZE}
                      height={SVG_SIZE}
                      rx="10"
                    />
                  </clipPath>
                  {BOARD_COLORS.map((color, idx) => (
                    <marker
                      key={color}
                      id={`tactical-board-arrow-${idx}`}
                      markerWidth="7"
                      markerHeight="7"
                      refX="6"
                      refY="3.5"
                      orient="auto"
                    >
                      <path d="M 0 0 L 7 3.5 L 0 7 z" fill={color} />
                    </marker>
                  ))}
                </defs>
                <rect
                  x="0"
                  y="0"
                  width={SVG_SIZE}
                  height={SVG_SIZE}
                  rx="10"
                  fill="rgba(10, 16, 28, 0.92)"
                />
                <rect
                  x="0"
                  y="0"
                  width={SVG_SIZE}
                  height={SVG_SIZE}
                  rx="10"
                  fill="url(#tactical-grid)"
                  opacity={showMinimapImage ? 0.32 : 1}
                />

                {showMinimapImage && (
                  <image
                    href={mapCalibration.displayIcon}
                    x="0"
                    y="0"
                    width={SVG_SIZE}
                    height={SVG_SIZE}
                    preserveAspectRatio="xMidYMid meet"
                    clipPath="url(#tactical-map-clip)"
                    opacity="0.76"
                    className="tactical-2d-minimap-img"
                    onError={() => setMinimapImgFailed(true)}
                  />
                )}

                {showEventsLayer && (
                <g
                  className="tactical-2d-marker-layer"
                  clipPath="url(#tactical-map-clip)"
                  style={
                    mapMode === 'board' ? { pointerEvents: 'none' } : undefined
                  }
                >
                  {/* Vetores Killer -> Victim */}
                  {showVectors &&
                    visibleKills.map((item) => {
                      if (!item.kPt || !item.vPt) return null;
                      const isKillSelected = isSameKill(
                        effectiveActiveKill,
                        item.kill
                      );
                      const isKillHovered =
                        hoveredEvent?.kind === 'kill' &&
                        isSameKill(hoveredEvent.kill, item.kill);
                      const isHighlighted = isKillSelected || isKillHovered;
                      const friendlyStroke = showMinimapImage
                        ? 'rgba(52, 211, 153, 0.68)'
                        : 'rgba(52, 211, 153, 0.45)';
                      const enemyStroke = showMinimapImage
                        ? 'rgba(251, 113, 133, 0.68)'
                        : 'rgba(251, 113, 133, 0.45)';
                      const strokeColor =
                        item.kill.killer_team === 'friendly'
                          ? friendlyStroke
                          : enemyStroke;
                      return (
                        <g key={`${item.key}-vec`}>
                          <line
                            x1={item.kPt.cx}
                            y1={item.kPt.cy}
                            x2={item.vPt.cx}
                            y2={item.vPt.cy}
                            stroke={isHighlighted ? '#38bdf8' : strokeColor}
                            strokeWidth={isHighlighted ? 2.4 : 1.3}
                            strokeDasharray={isHighlighted ? undefined : '3 3'}
                            opacity={
                              effectiveActiveKill && !isHighlighted ? 0.35 : 1
                            }
                          />
                          {isHighlighted && (
                            <polygon
                              className="tactical-2d-killer-origin"
                              points={`${item.kPt.cx},${item.kPt.cy - 4} ${item.kPt.cx + 4},${item.kPt.cy} ${item.kPt.cx},${item.kPt.cy + 4} ${item.kPt.cx - 4},${item.kPt.cy}`}
                              fill="#38bdf8"
                              stroke="#0f172a"
                              strokeWidth="1"
                            />
                          )}
                        </g>
                      );
                    })}

                  {/* Marcadores de Plant (com offset automático contido no mapa) */}
                  {markerLayout.plants.map((pl) => {
                    const obj = pl.objective;
                    const shifted =
                      Math.hypot(pl.drawX - pl.anchorX, pl.drawY - pl.anchorY) >
                      1.5;
                    const isObjActive =
                      (selectedObjective?.kind === 'plant' &&
                        selectedObjective?.objective?.key === obj.key) ||
                      (hoveredEvent?.kind === 'plant' &&
                        hoveredEvent?.objective?.key === obj.key);
                    return (
                      <g key={pl.id}>
                        {shifted && (
                          <line
                            className="tactical-2d-offset-guide"
                            x1={pl.anchorX}
                            y1={pl.anchorY}
                            x2={pl.drawX}
                            y2={pl.drawY}
                            stroke="rgba(245, 158, 11, 0.55)"
                            strokeWidth="1"
                            strokeDasharray="2 2"
                          />
                        )}
                        <g
                          className="tactical-2d-objective-marker tactical-2d-plant-marker"
                          transform={`translate(${pl.drawX}, ${pl.drawY})`}
                          style={{ cursor: 'pointer' }}
                          tabIndex={0}
                          role="button"
                          aria-label={`Plant R${obj.roundNumber} Site ${obj.site || '?'} por ${obj.planter}`}
                          data-active={isObjActive ? 'true' : 'false'}
                          onMouseEnter={() =>
                            setHoveredEvent({
                              kind: 'plant',
                              roundNumber: obj.roundNumber,
                              objective: obj,
                            })
                          }
                          onMouseLeave={() => setHoveredEvent(null)}
                          onFocus={() =>
                            setHoveredEvent({
                              kind: 'plant',
                              roundNumber: obj.roundNumber,
                              objective: obj,
                            })
                          }
                          onBlur={() => setHoveredEvent(null)}
                          onClick={() => toggleObjectiveSelection('plant', obj)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              toggleObjectiveSelection('plant', obj);
                            }
                          }}
                        >
                          {isObjActive && (
                            <polygon
                              points="0,-12 12,9 -12,9"
                              fill="none"
                              stroke="#fde68a"
                              strokeWidth="1.6"
                            />
                          )}
                          <polygon
                            points="0,-8 8,6 -8,6"
                            fill="rgba(245, 158, 11, 0.96)"
                            stroke={isObjActive ? '#ffffff' : '#fef3c7'}
                            strokeWidth={isObjActive ? '1.8' : '1.3'}
                          />
                          <text
                            x="0"
                            y="-11"
                            textAnchor="middle"
                            fontSize="9"
                            fontWeight="700"
                            fill="#fbbf24"
                            paintOrder="stroke"
                            stroke="rgba(15, 23, 42, 0.92)"
                            strokeWidth="2.6"
                            strokeLinejoin="round"
                          >
                            P{obj.site ? `·${obj.site}` : ''}
                          </text>
                          <title>
                            {`R${obj.roundNumber} Plant Site ${obj.site || '?'} por ${obj.planter}`}
                          </title>
                        </g>
                      </g>
                    );
                  })}

                  {/* Marcadores de Defuse (com offset automático contido no mapa) */}
                  {markerLayout.defuses.map((df) => {
                    const obj = df.objective;
                    const shifted =
                      Math.hypot(df.drawX - df.anchorX, df.drawY - df.anchorY) >
                      1.5;
                    const isObjActive =
                      (selectedObjective?.kind === 'defuse' &&
                        selectedObjective?.objective?.key === obj.key) ||
                      (hoveredEvent?.kind === 'defuse' &&
                        hoveredEvent?.objective?.key === obj.key);
                    return (
                      <g key={df.id}>
                        {shifted && (
                          <line
                            className="tactical-2d-offset-guide"
                            x1={df.anchorX}
                            y1={df.anchorY}
                            x2={df.drawX}
                            y2={df.drawY}
                            stroke="rgba(56, 189, 248, 0.55)"
                            strokeWidth="1"
                            strokeDasharray="2 2"
                          />
                        )}
                        <g
                          className="tactical-2d-objective-marker tactical-2d-defuse-marker"
                          transform={`translate(${df.drawX}, ${df.drawY})`}
                          style={{ cursor: 'pointer' }}
                          tabIndex={0}
                          role="button"
                          aria-label={`Defuse R${obj.roundNumber} por ${obj.defuser}`}
                          data-active={isObjActive ? 'true' : 'false'}
                          onMouseEnter={() =>
                            setHoveredEvent({
                              kind: 'defuse',
                              roundNumber: obj.roundNumber,
                              objective: obj,
                            })
                          }
                          onMouseLeave={() => setHoveredEvent(null)}
                          onFocus={() =>
                            setHoveredEvent({
                              kind: 'defuse',
                              roundNumber: obj.roundNumber,
                              objective: obj,
                            })
                          }
                          onBlur={() => setHoveredEvent(null)}
                          onClick={() => toggleObjectiveSelection('defuse', obj)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              toggleObjectiveSelection('defuse', obj);
                            }
                          }}
                        >
                          {isObjActive && (
                            <rect
                              x="-9"
                              y="-9"
                              width="18"
                              height="18"
                              rx="3"
                              fill="none"
                              stroke="#bae6fd"
                              strokeWidth="1.6"
                            />
                          )}
                          <rect
                            x="-6"
                            y="-6"
                            width="12"
                            height="12"
                            rx="2"
                            fill="rgba(56, 189, 248, 0.95)"
                            stroke={isObjActive ? '#ffffff' : '#e0f2fe'}
                            strokeWidth={isObjActive ? '1.8' : '1.3'}
                          />
                          <text
                            x="0"
                            y="17"
                            textAnchor="middle"
                            fontSize="9"
                            fontWeight="700"
                            fill="#38bdf8"
                            paintOrder="stroke"
                            stroke="rgba(15, 23, 42, 0.92)"
                            strokeWidth="2.6"
                            strokeLinejoin="round"
                          >
                            D
                          </text>
                          <title>{`R${obj.roundNumber} Defuse por ${obj.defuser}`}</title>
                        </g>
                      </g>
                    );
                  })}

                  {/* Marcadores de Abate (activeKill desenhado por último com halo) */}
                  {markerLayout.kills.map((mk) => {
                    const item = mk.killItem;
                    const isActive = isSameKill(effectiveActiveKill, item.kill);
                    const isHovered =
                      hoveredEvent?.kind === 'kill' &&
                      isSameKill(hoveredEvent.kill, item.kill);
                    const shifted =
                      Math.hypot(mk.drawX - mk.anchorX, mk.drawY - mk.anchorY) >
                      1.5;
                    const fill =
                      item.kill.killer_team === 'friendly'
                        ? '#34d399'
                        : '#fb7185';
                    const radius = isActive
                      ? 6.5
                      : isHovered
                        ? 5.8
                        : item.kill.first_kill
                          ? 5
                          : 4;
                    return (
                      <g key={mk.id}>
                        {shifted && (
                          <line
                            className="tactical-2d-offset-guide"
                            x1={mk.anchorX}
                            y1={mk.anchorY}
                            x2={mk.drawX}
                            y2={mk.drawY}
                            stroke="rgba(148, 163, 184, 0.45)"
                            strokeWidth="1"
                            strokeDasharray="2 2"
                          />
                        )}
                        {isActive && (
                          <circle
                            className="tactical-2d-active-halo"
                            cx={mk.drawX}
                            cy={mk.drawY}
                            r={10.5}
                            fill="none"
                            stroke="rgba(56, 189, 248, 0.92)"
                            strokeWidth="1.8"
                          />
                        )}
                        <circle
                          className="tactical-2d-kill-marker"
                          cx={mk.drawX}
                          cy={mk.drawY}
                          r={radius}
                          fill={fill}
                          stroke={
                            isActive || isHovered
                              ? '#38bdf8'
                              : item.kill.headshot
                                ? '#facc15'
                                : '#0f172a'
                          }
                          strokeWidth={isActive || isHovered ? 2.4 : 1.5}
                          style={{ cursor: 'pointer' }}
                          tabIndex={0}
                          role="button"
                          data-active={isActive ? 'true' : 'false'}
                          aria-label={`Abate R${item.roundNumber}: ${item.kill.killer} eliminou ${item.kill.victim}`}
                          onMouseEnter={() =>
                            setHoveredEvent({
                              kind: 'kill',
                              roundNumber: item.roundNumber,
                              kill: item.kill,
                            })
                          }
                          onMouseLeave={() => setHoveredEvent(null)}
                          onFocus={() =>
                            setHoveredEvent({
                              kind: 'kill',
                              roundNumber: item.roundNumber,
                              kill: item.kill,
                            })
                          }
                          onBlur={() => setHoveredEvent(null)}
                          onClick={() => selectKillMarker(item.kill)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              selectKillMarker(item.kill);
                            }
                          }}
                        >
                          <title>
                            {`R${item.roundNumber} · ${item.kill.killer} (${item.kill.weapon || 'Arma'}) ➔ ${item.kill.victim}${item.kill.headshot ? ' [HS]' : ''}`}
                          </title>
                        </circle>
                      </g>
                    );
                  })}
                </g>
                )}

                {(mapMode === 'board' || hasBoardContent) && (
                  <g
                    className="tactical-board-layer"
                    clipPath="url(#tactical-map-clip)"
                    style={
                      mapMode !== 'board' ? { pointerEvents: 'none' } : undefined
                    }
                  >
                    {[...boardState.strokes, ...(draftStroke ? [draftStroke] : [])].map(
                      (st, idx) => {
                        const isDraft = !st.id;
                        const isSelected =
                          selectedBoardItem?.type === 'stroke' &&
                          selectedBoardItem?.id === st.id;
                        const colorIdx = Math.max(
                          0,
                          BOARD_COLORS.indexOf(st.color)
                        );
                        const strokeKey = st.id || `draft-${idx}`;
                        if (st.type === 'arrow') {
                          return (
                            <line
                              key={strokeKey}
                              className={`tactical-board-stroke ${isSelected ? 'is-selected' : ''}`}
                              x1={st.x1}
                              y1={st.y1}
                              x2={st.x2}
                              y2={st.y2}
                              stroke={st.color}
                              strokeWidth={isSelected ? 3.4 : 2.4}
                              strokeLinecap="round"
                              strokeDasharray={isDraft ? '4 2' : undefined}
                              markerEnd={`url(#tactical-board-arrow-${colorIdx})`}
                              onMouseDown={
                                st.id
                                  ? (e) =>
                                      startBoardItemDrag(e, 'stroke', st.id)
                                  : undefined
                              }
                            />
                          );
                        }
                        if (st.type === 'circle') {
                          return (
                            <circle
                              key={strokeKey}
                              className={`tactical-board-shape ${isSelected ? 'is-selected' : ''}`}
                              cx={st.cx}
                              cy={st.cy}
                              r={Math.max(1, st.r)}
                              fill={st.color}
                              fillOpacity="0.16"
                              stroke={st.color}
                              strokeWidth={isSelected ? 2.8 : 2}
                              strokeDasharray={isDraft ? '4 2' : undefined}
                              onMouseDown={
                                st.id
                                  ? (e) =>
                                      startBoardItemDrag(e, 'stroke', st.id)
                                  : undefined
                              }
                            />
                          );
                        }
                        if (
                          st.type === 'pen' &&
                          Array.isArray(st.points) &&
                          st.points.length >= 2
                        ) {
                          return (
                            <polyline
                              key={strokeKey}
                              className={`tactical-board-stroke ${isSelected ? 'is-selected' : ''}`}
                              points={st.points
                                .map((p) => `${p.x},${p.y}`)
                                .join(' ')}
                              fill="none"
                              stroke={st.color}
                              strokeWidth={isSelected ? 3.2 : 2.3}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              onMouseDown={
                                st.id
                                  ? (e) =>
                                      startBoardItemDrag(e, 'stroke', st.id)
                                  : undefined
                              }
                            />
                          );
                        }
                        return null;
                      }
                    )}

                    {boardState.tokens.map((tok) => {
                      const isAtk = tok.side === 'ATK';
                      const isSelected =
                        selectedBoardItem?.type === 'token' &&
                        selectedBoardItem?.id === tok.id;
                      const fill = isAtk ? '#f59e0b' : '#0ea5e9';
                      return (
                        <g
                          key={tok.id}
                          className={`tactical-board-token ${isAtk ? 'is-atk' : 'is-def'} ${isSelected ? 'is-selected' : ''}`}
                          transform={`translate(${tok.x}, ${tok.y})`}
                          style={{
                            cursor:
                              mapMode === 'board' && boardTool === 'select'
                                ? 'grab'
                                : 'pointer',
                          }}
                          onMouseDown={(e) =>
                            startBoardItemDrag(e, 'token', tok.id)
                          }
                        >
                          <circle
                            cx="0"
                            cy="0"
                            r={isSelected ? 12.5 : 11}
                            fill={fill}
                            stroke={isSelected ? '#ffffff' : '#0f172a'}
                            strokeWidth={isSelected ? 2.2 : 1.6}
                          />
                          <text
                            x="0"
                            y="3"
                            textAnchor="middle"
                            fontSize="8"
                            fontWeight="800"
                            fill="#0f172a"
                          >
                            {tok.abbr}
                          </text>
                          <text
                            x="0"
                            y="19"
                            textAnchor="middle"
                            fontSize="7"
                            fontWeight="700"
                            fill={isAtk ? '#fcd34d' : '#7dd3fc'}
                            paintOrder="stroke"
                            stroke="rgba(15, 23, 42, 0.92)"
                            strokeWidth="2.2"
                          >
                            {tok.side}
                          </text>
                          <title>{`${tok.agent} (${tok.side})`}</title>
                        </g>
                      );
                    })}
                  </g>
                )}
              </svg>

              {mapMode === 'events' && !hasVisibleMarkers && (
                <div className="tactical-2d-filter-empty">
                  Nenhum evento visível com os filtros atuais.
                </div>
              )}

              {mapMode === 'events' ? (
                inspectedEvent?.kind === 'kill' && inspectedEvent.kill ? (
                <div className="tactical-2d-detail-card" role="status">
                  <div className="tactical-2d-detail-top">
                    <span
                      className={`tactical-2d-detail-badge ${inspectedEvent.kill.killer_team === 'friendly' ? 'kill-friendly' : 'kill-enemy'}`}
                    >
                      ABATE
                    </span>
                    {inspectedEvent.roundNumber != null && (
                      <span className="tactical-2d-detail-round">
                        Round {inspectedEvent.roundNumber}
                      </span>
                    )}
                    {(inspectedEvent.kill.time ||
                      formatRoundSec(inspectedEvent.kill.timestamp_sec)) && (
                      <span className="tactical-2d-detail-time">
                        {inspectedEvent.kill.time ||
                          formatRoundSec(inspectedEvent.kill.timestamp_sec)}
                      </span>
                    )}
                    {inspectedEvent.kill.first_kill && (
                      <span className="tactical-2d-detail-badge tag-fk">
                        <Zap size={10} /> First Kill
                      </span>
                    )}
                    {inspectedEvent.kill.headshot && (
                      <span className="tactical-2d-detail-badge tag-hs">
                        <Crosshair size={10} /> Headshot
                      </span>
                    )}
                    {(inspectedEvent.kill.is_trade_kill ||
                      inspectedEvent.kill.event_label === 'Trade') && (
                      <span className="tactical-2d-detail-badge tag-trade">
                        <Target size={10} /> Trade
                      </span>
                    )}
                  </div>
                  <div className="tactical-2d-detail-main">
                    <span
                      className={`badge-team-${inspectedEvent.kill.killer_team || 'friendly'}`}
                    >
                      {inspectedEvent.kill.killer}
                    </span>
                    {(inspectedEvent.kill.killer_agent ||
                      playerAgentMap.get(
                        String(inspectedEvent.kill.killer || '')
                          .trim()
                          .toLowerCase()
                      )) && (
                      <span className="tactical-2d-detail-agent">
                        (
                        {inspectedEvent.kill.killer_agent ||
                          playerAgentMap.get(
                            String(inspectedEvent.kill.killer || '')
                              .trim()
                              .toLowerCase()
                          )}
                        )
                      </span>
                    )}
                    <span className="tactical-2d-detail-arrow">➔</span>
                    <span
                      className={`badge-team-${inspectedEvent.kill.victim_team || 'enemy'}`}
                    >
                      {inspectedEvent.kill.victim}
                    </span>
                    {(inspectedEvent.kill.victim_agent ||
                      playerAgentMap.get(
                        String(inspectedEvent.kill.victim || '')
                          .trim()
                          .toLowerCase()
                      )) && (
                      <span className="tactical-2d-detail-agent">
                        (
                        {inspectedEvent.kill.victim_agent ||
                          playerAgentMap.get(
                            String(inspectedEvent.kill.victim || '')
                              .trim()
                              .toLowerCase()
                          )}
                        )
                      </span>
                    )}
                  </div>
                  <div className="tactical-2d-detail-meta">
                    <span>
                      Arma:{' '}
                      <strong>
                        {inspectedEvent.kill.weapon || 'Não informada'}
                      </strong>
                    </span>
                    {inspectedEvent.kill.event_label &&
                      inspectedEvent.kill.event_label !== 'First Kill' &&
                      inspectedEvent.kill.event_label !== 'Trade' && (
                        <span>Tipo: {inspectedEvent.kill.event_label}</span>
                      )}
                    {Array.isArray(inspectedEvent.kill.assistants) &&
                      inspectedEvent.kill.assistants.length > 0 && (
                        <span>
                          Assist.: {inspectedEvent.kill.assistants.join(', ')}
                        </span>
                      )}
                  </div>
                </div>
              ) : inspectedEvent?.kind === 'plant' &&
                inspectedEvent.objective ? (
                <div className="tactical-2d-detail-card" role="status">
                  <div className="tactical-2d-detail-top">
                    <span className="tactical-2d-detail-badge plant">PLANT</span>
                    <span className="tactical-2d-detail-round">
                      Round {inspectedEvent.roundNumber}
                    </span>
                    {formatRoundSec(inspectedEvent.objective.roundTimeSec) && (
                      <span className="tactical-2d-detail-time">
                        {formatRoundSec(inspectedEvent.objective.roundTimeSec)}
                      </span>
                    )}
                    {inspectedEvent.objective.site && (
                      <span className="tactical-2d-detail-badge tag-site">
                        Site {inspectedEvent.objective.site}
                      </span>
                    )}
                  </div>
                  <div className="tactical-2d-detail-main">
                    <span>
                      Spike plantada por{' '}
                      <strong>
                        {inspectedEvent.objective.planter || 'Jogador'}
                      </strong>
                    </span>
                    {inspectedEvent.objective.agent && (
                      <span className="tactical-2d-detail-agent">
                        ({inspectedEvent.objective.agent})
                      </span>
                    )}
                  </div>
                </div>
              ) : inspectedEvent?.kind === 'defuse' &&
                inspectedEvent.objective ? (
                <div className="tactical-2d-detail-card" role="status">
                  <div className="tactical-2d-detail-top">
                    <span className="tactical-2d-detail-badge defuse">
                      DEFUSE
                    </span>
                    <span className="tactical-2d-detail-round">
                      Round {inspectedEvent.roundNumber}
                    </span>
                    {formatRoundSec(inspectedEvent.objective.roundTimeSec) && (
                      <span className="tactical-2d-detail-time">
                        {formatRoundSec(inspectedEvent.objective.roundTimeSec)}
                      </span>
                    )}
                  </div>
                  <div className="tactical-2d-detail-main">
                    <span>
                      Spike desarmada por{' '}
                      <strong>
                        {inspectedEvent.objective.defuser || 'Jogador'}
                      </strong>
                    </span>
                    {inspectedEvent.objective.agent && (
                      <span className="tactical-2d-detail-agent">
                        ({inspectedEvent.objective.agent})
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="tactical-2d-detail-card is-empty">
                  {isSelectedKillHiddenByFilter
                    ? 'O abate selecionado está oculto pelos filtros ativos do mapa.'
                    : 'Passe o mouse ou clique em um marcador (Abate, P ou D) no mapa para inspecionar o evento.'}
                </div>
              )
              ) : (
                <div className="tactical-2d-detail-card is-empty">
                  {boardTool === 'select'
                    ? 'Clique e arraste um elemento ou token de agente no mapa para reposicionar.'
                    : 'Clique e arraste sobre o minimapa para desenhar rotas, áreas ou traços livres.'}
                </div>
              )}

              {showEventsLayer && (
                <div className="tactical-2d-legend">
                <span>
                  <i className="legend-dot friendly" /> Abate Aliado
                </span>
                <span>
                  <i className="legend-dot enemy" /> Abate Adversário
                </span>
                <span>
                  <i className="legend-dot hs" /> Borda Dourada: HS
                </span>
                <span>
                  <i className="legend-dot plant" /> P: Plant
                </span>
                <span>
                  <i className="legend-dot defuse" /> D: Defuse
                </span>
              </div>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === 'economy' && (
        <div className="tactical-2d-econ-section">
          {currentRound?.economy ? (
            <>
              {roundBrief?.econDelta !== null && roundBrief?.econDelta !== undefined && (
                <div
                  className={`tactical-econ-delta-bar ${roundBrief.econStatus || ''}`}
                >
                  <span>
                    Round {currentRound.round_number} — Δ Loadout:{' '}
                    <strong>
                      {roundBrief.econDelta >= 0 ? '+' : '-'}
                      {Math.abs(roundBrief.econDelta).toLocaleString('pt-BR')} cr
                    </strong>
                  </span>
                  <span>
                    {roundBrief.econStatus === 'advantage'
                      ? 'Vantagem econômica'
                      : roundBrief.econStatus === 'disadvantage'
                        ? 'Desvantagem econômica'
                        : 'Equilibrado'}
                  </span>
                </div>
              )}
              <div className="tactical-econ-team-grid">
                <div className="tactical-econ-card friendly">
                  <span>
                    Aliados —{' '}
                    <strong>
                      {BUY_TYPE_LABELS[currentRound.economy.friendly?.buy_type] ||
                        currentRound.economy.friendly?.buy_type}
                    </strong>
                  </span>
                  <div className="tactical-econ-metrics">
                    <span>
                      Loadout:{' '}
                      <strong>
                        {formatCredits(
                          currentRound.economy.friendly?.loadout_total
                        )}
                      </strong>
                    </span>
                    <span>
                      Gasto:{' '}
                      {formatCredits(
                        currentRound.economy.friendly?.spent_total
                      )}
                    </span>
                    <span>
                      Banco:{' '}
                      {formatCredits(
                        currentRound.economy.friendly?.remaining_total
                      )}
                    </span>
                  </div>
                </div>
                <div className="tactical-econ-card enemy">
                  <span>
                    Adversário —{' '}
                    <strong>
                      {BUY_TYPE_LABELS[currentRound.economy.enemy?.buy_type] ||
                        currentRound.economy.enemy?.buy_type}
                    </strong>
                  </span>
                  <div className="tactical-econ-metrics">
                    <span>
                      Loadout:{' '}
                      <strong>
                        {formatCredits(
                          currentRound.economy.enemy?.loadout_total
                        )}
                      </strong>
                    </span>
                    <span>
                      Gasto:{' '}
                      {formatCredits(currentRound.economy.enemy?.spent_total)}
                    </span>
                    <span>
                      Banco:{' '}
                      {formatCredits(
                        currentRound.economy.enemy?.remaining_total
                      )}
                    </span>
                  </div>
                </div>
              </div>

              <div className="tactical-2d-table-wrap">
                <table className="tactical-2d-table">
                  <thead>
                    <tr>
                      <th>JOGADOR</th>
                      <th>ARMA</th>
                      <th>COLETE</th>
                      <th className="col-center">LOADOUT</th>
                      <th className="col-center">GASTO</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedEconomyPlayers.map(({ playerName, eInfo, team }) => (
                      <tr key={playerName}>
                        <td>
                          <strong className={`badge-team-${team}`}>
                            {playerName}
                          </strong>
                        </td>
                        <td>{eInfo.weapon || '—'}</td>
                        <td>
                          <Shield
                            size={11}
                            style={{
                              verticalAlign: 'middle',
                              marginRight: 4,
                              opacity: 0.7,
                            }}
                          />
                          {eInfo.armor || 'None'}
                        </td>
                        <td className="col-center">
                          {formatCredits(eInfo.loadout_value)}
                        </td>
                        <td className="col-center">
                          {formatCredits(eInfo.spent)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : economySummaryList.length > 0 ? (
            <div className="tactical-econ-rounds-list">
              <div className="tactical-econ-overview-bar">
                <span>
                  Pistols:{' '}
                  <strong>
                    {economyOverview.pistol.won}/{economyOverview.pistol.total}
                  </strong>
                </span>
                <span>
                  Armados:{' '}
                  <strong>
                    {economyOverview.fullBuy.won}/{economyOverview.fullBuy.total}
                  </strong>
                </span>
                <span>
                  Eco/Forçado:{' '}
                  <strong>
                    {economyOverview.ecoOrHalf.won}/
                    {economyOverview.ecoOrHalf.total}
                  </strong>
                </span>
                <span>
                  Vantagem Econ.:{' '}
                  <strong>
                    {economyOverview.econAdvantage.won}/
                    {economyOverview.econAdvantage.total}
                  </strong>
                </span>
              </div>
              <p className="tactical-econ-tip">
                Selecione um round abaixo (ou acima na timeline) para abrir o
                inventário detalhado:
              </p>
              <div className="tactical-econ-round-grid">
                {economySummaryList.map((r) => {
                  const delta =
                    (Number(r.economy.friendly?.loadout_total) || 0) -
                    (Number(r.economy.enemy?.loadout_total) || 0);
                  const deltaLabel = `${delta >= 0 ? '+' : '-'}${(Math.abs(delta) / 1000).toFixed(1)}k`;
                  return (
                    <button
                      key={r.round_number}
                      type="button"
                      className={`tactical-econ-round-chip ${r.winner === 'friendly' ? 'won' : 'lost'}`}
                      onClick={() => handleRoundChange(r.round_number)}
                    >
                      <div className="tactical-econ-chip-head">
                        <strong>R{r.round_number}</strong>
                        <small
                          className={
                            delta >= 3000
                              ? 'win-text'
                              : delta <= -3000
                                ? 'loss-text'
                                : ''
                          }
                        >
                          {deltaLabel}
                        </small>
                      </div>
                      <span>
                        {BUY_TYPE_LABELS[r.economy.friendly?.buy_type] || '—'}
                      </span>
                      <small>
                        {formatCredits(r.economy.friendly?.loadout_total)} vs{' '}
                        {formatCredits(r.economy.enemy?.loadout_total)}
                      </small>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="tactical-2d-empty">
              <Coins size={26} />
              <p>Sem dados econômicos disponíveis para esta partida.</p>
            </div>
          )}
        </div>
      )}

      {subTab === 'damage' && (
        <div className="tactical-2d-damage-section">
          {currentRound && Array.isArray(currentRound.damage) && currentRound.damage.length > 0 && (
            <div className="tactical-round-damage-box">
              <strong>
                Trocas de dano no Round {currentRound.round_number} (
                {currentRound.damage.length})
              </strong>
              <div className="tactical-round-damage-list">
                {currentRound.damage.slice(0, 14).map((d, i) => (
                  <div key={i} className="tactical-round-damage-row">
                    <span>
                      <strong>{d.attacker}</strong> ➔ {d.receiver}
                    </span>
                    <span className="tactical-dmg-values">
                      <strong>{d.damage} dmg</strong> · {d.headshots}H /{' '}
                      {d.bodyshots}B / {d.legshots}L
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {playerDamageRows.length > 0 ? (
            <div className="tactical-2d-table-wrap">
              <table className="tactical-2d-table">
                <thead>
                  <tr>
                    <th>JOGADOR</th>
                    <th className="col-center">ADR</th>
                    <th className="col-center">DANO</th>
                    <th className="col-center">Δ DANO</th>
                    <th className="col-center">HS% TIROS</th>
                    <th className="col-center">HABS (C/Q/E/X)</th>
                  </tr>
                </thead>
                <tbody>
                  {playerDamageRows.map((p) => {
                    const casts = p.ability_casts;
                    const castsStr = casts
                      ? `${casts.grenade ?? 0}/${casts.ability1 ?? 0}/${casts.ability2 ?? 0}/${casts.ultimate ?? 0}`
                      : '—';
                    return (
                      <tr key={p.name}>
                        <td>
                          <span className={`badge-team-${p.team}`}>{p.name}</span>
                        </td>
                        <td className="col-center">
                          <strong>{p.adr.toFixed(1)}</strong>
                        </td>
                        <td className="col-center">{p.damage_dealt}</td>
                        <td
                          className={`col-center ${p.delta_damage >= 0 ? 'win-text' : 'loss-text'}`}
                        >
                          {p.delta_damage > 0 ? `+${p.delta_damage}` : p.delta_damage}
                        </td>
                        <td className="col-center">
                          <Crosshair
                            size={10}
                            style={{ verticalAlign: 'middle', marginRight: 3 }}
                          />
                          {p.shot_hs_pct != null ? `${p.shot_hs_pct}%` : '—'}
                        </td>
                        <td className="col-center">
                          <Sparkles
                            size={10}
                            style={{ verticalAlign: 'middle', marginRight: 3, opacity: 0.7 }}
                          />
                          {castsStr}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="tactical-2d-empty">
              <Flame size={26} />
              <p>Sem métricas detalhadas de dano e habilidades.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
