export const MAP_CALIBRATIONS = {
  abyss: {
    displayName: 'Abyss',
    mapUrl: '/Game/Maps/Infinity/Infinity',
    xMultiplier: 8.1e-5,
    yMultiplier: -8.1e-5,
    xScalarToAdd: 0.5,
    yScalarToAdd: 0.5,
    displayIcon:
      'https://media.valorant-api.com/maps/224b0a95-48b9-f703-1bd8-67aca101a61f/displayicon.png',
  },
  ascent: {
    displayName: 'Ascent',
    mapUrl: '/Game/Maps/Ascent/Ascent',
    xMultiplier: 7e-5,
    yMultiplier: -7e-5,
    xScalarToAdd: 0.813895,
    yScalarToAdd: 0.573242,
    displayIcon:
      'https://media.valorant-api.com/maps/7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/displayicon.png',
  },
  bind: {
    displayName: 'Bind',
    mapUrl: '/Game/Maps/Duality/Duality',
    xMultiplier: 5.9e-5,
    yMultiplier: -5.9e-5,
    xScalarToAdd: 0.576941,
    yScalarToAdd: 0.967566,
    displayIcon:
      'https://media.valorant-api.com/maps/2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba/displayicon.png',
  },
  breeze: {
    displayName: 'Breeze',
    mapUrl: '/Game/Maps/Foxtrot/Foxtrot',
    xMultiplier: 7e-5,
    yMultiplier: -7e-5,
    xScalarToAdd: 0.465123,
    yScalarToAdd: 0.833078,
    displayIcon:
      'https://media.valorant-api.com/maps/2fb9a4fd-47b8-4e7d-a969-74b4046ebd53/displayicon.png',
  },
  corrode: {
    displayName: 'Corrode',
    mapUrl: '/Game/Maps/Rook/Rook',
    xMultiplier: 7e-5,
    yMultiplier: -7e-5,
    xScalarToAdd: 0.526158,
    yScalarToAdd: 0.5,
    displayIcon:
      'https://media.valorant-api.com/maps/1c18ab1f-420d-0d8b-71d0-77ad3c439115/displayicon.png',
  },
  fracture: {
    displayName: 'Fracture',
    mapUrl: '/Game/Maps/Canyon/Canyon',
    xMultiplier: 7.8e-5,
    yMultiplier: -7.8e-5,
    xScalarToAdd: 0.556952,
    yScalarToAdd: 1.155886,
    displayIcon:
      'https://media.valorant-api.com/maps/b529448b-4d60-346e-e89e-00a4c527a405/displayicon.png',
  },
  haven: {
    displayName: 'Haven',
    mapUrl: '/Game/Maps/Triad/Triad',
    xMultiplier: 7.5e-5,
    yMultiplier: -7.5e-5,
    xScalarToAdd: 1.09345,
    yScalarToAdd: 0.642728,
    displayIcon:
      'https://media.valorant-api.com/maps/2bee0dc9-4ffe-519b-1cbd-7fbe763a6047/displayicon.png',
  },
  icebox: {
    displayName: 'Icebox',
    mapUrl: '/Game/Maps/Port/Port',
    xMultiplier: 7.2e-5,
    yMultiplier: -7.2e-5,
    xScalarToAdd: 0.460214,
    yScalarToAdd: 0.304687,
    displayIcon:
      'https://media.valorant-api.com/maps/e2ad5c54-4114-a870-9641-8ea21279579a/displayicon.png',
  },
  lotus: {
    displayName: 'Lotus',
    mapUrl: '/Game/Maps/Jam/Jam',
    xMultiplier: 7.2e-5,
    yMultiplier: -7.2e-5,
    xScalarToAdd: 0.454789,
    yScalarToAdd: 0.917752,
    displayIcon:
      'https://media.valorant-api.com/maps/2fe4ed3a-450a-948b-6d6b-e89a78e680a9/displayicon.png',
  },
  pearl: {
    displayName: 'Pearl',
    mapUrl: '/Game/Maps/Pitt/Pitt',
    xMultiplier: 7.8e-5,
    yMultiplier: -7.8e-5,
    xScalarToAdd: 0.480469,
    yScalarToAdd: 0.916016,
    displayIcon:
      'https://media.valorant-api.com/maps/fd267378-4d1d-484f-ff52-77821ed10dc2/displayicon.png',
  },
  split: {
    displayName: 'Split',
    mapUrl: '/Game/Maps/Bonsai/Bonsai',
    xMultiplier: 7.8e-5,
    yMultiplier: -7.8e-5,
    xScalarToAdd: 0.842188,
    yScalarToAdd: 0.697578,
    displayIcon:
      'https://media.valorant-api.com/maps/d960549e-485c-e861-8d71-aa9d1aed12a2/displayicon.png',
  },
  summit: {
    displayName: 'Summit',
    mapUrl: '/Game/Maps/Plummet/Plummet',
    xMultiplier: 7.5e-5,
    yMultiplier: -7.5e-5,
    xScalarToAdd: 0.047401,
    yScalarToAdd: 0.978891,
    displayIcon:
      'https://media.valorant-api.com/maps/756da597-416b-c0f2-f47b-afbdf28670bc/displayicon.png',
  },
  sunset: {
    displayName: 'Sunset',
    mapUrl: '/Game/Maps/Juliett/Juliett',
    xMultiplier: 7.8e-5,
    yMultiplier: -7.8e-5,
    xScalarToAdd: 0.5,
    yScalarToAdd: 0.515625,
    displayIcon:
      'https://media.valorant-api.com/maps/92584fbe-486a-b1b2-9faa-39b0f486b498/displayicon.png',
  },
};

const CALIBRATION_LOOKUP = new Map();
for (const [key, entry] of Object.entries(MAP_CALIBRATIONS)) {
  CALIBRATION_LOOKUP.set(key, entry);
  CALIBRATION_LOOKUP.set(entry.displayName.toLowerCase(), entry);
  const normalizedUrl = entry.mapUrl.toLowerCase();
  CALIBRATION_LOOKUP.set(normalizedUrl, entry);
  const codename = normalizedUrl.split('/').filter(Boolean).pop();
  if (codename) {
    CALIBRATION_LOOKUP.set(codename, entry);
  }
}

/**
 * Resolve offline Valorant minimap calibration by map name, asset path (mapUrl), or codename.
 */
export function getMapCalibration(...candidates) {
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const normalized = raw.trim().toLowerCase();
    if (!normalized) continue;

    if (CALIBRATION_LOOKUP.has(normalized)) {
      return CALIBRATION_LOOKUP.get(normalized);
    }

    const tail = normalized.split('/').filter(Boolean).pop();
    if (tail && CALIBRATION_LOOKUP.has(tail)) {
      return CALIBRATION_LOOKUP.get(tail);
    }
  }
  return null;
}

/**
 * Project Valorant 2D world coordinates { x, y } into normalized [0..1] and SVG coordinates.
 * Note: Valorant API swaps game axes relative to the minimap image (game.y -> normX, game.x -> normY).
 */
export function projectGameCoordToMinimap(pt, calibration, size = 360) {
  if (!pt || !calibration || typeof pt !== 'object') return null;
  const x = Number(pt.x);
  const y = Number(pt.y);
  const { xMultiplier, yMultiplier, xScalarToAdd, yScalarToAdd } = calibration;
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(size) ||
    size <= 0 ||
    !Number.isFinite(xMultiplier) ||
    !Number.isFinite(yMultiplier) ||
    !Number.isFinite(xScalarToAdd) ||
    !Number.isFinite(yScalarToAdd)
  ) {
    return null;
  }

  const rawNormX = y * xMultiplier + xScalarToAdd;
  const rawNormY = x * yMultiplier + yScalarToAdd;
  if (!Number.isFinite(rawNormX) || !Number.isFinite(rawNormY)) return null;

  const pad = Math.min(8, size / 4);
  const clampSvg = (val) =>
    Math.max(pad, Math.min(size - pad, Math.round(val * 10) / 10));

  return {
    cx: clampSvg(rawNormX * size),
    cy: clampSvg(rawNormY * size),
    normX: Math.round(rawNormX * 10000) / 10000,
    normY: Math.round(rawNormY * 10000) / 10000,
  };
}
