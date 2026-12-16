// World layout constants for Port Solano.
// X = east, Z = south, Y = up. One unit = one metre.

export const N = 10;               // blocks per side
export const ROAD = 16;            // road width (4 lanes)
export const BLOCK = 74;           // block size (incl. sidewalk)
export const CELL = ROAD + BLOCK;  // 90
export const HALF = (N * CELL) / 2; // 450
export const SIDEWALK = 4;
export const CURB = 0.2;
export const LANES = [1.75, 5.25];  // lane centre offsets from road centre line
export const WATER_LEVEL = -1.2;
export const ISLAND = HALF + ROAD / 2 + 12; // 470: east shore of the flat land

export const roadPos = (i) => i * CELL - HALF;

// Pier runs east from the coastal road at z = 0.
export const PIER = {
  x0: HALF + ROAD / 2,       // 458 (start of ramp)
  rampEnd: HALF + ROAD / 2 + 22,
  x1: ISLAND + 260,
  z0: -7, z1: 7,
  y: 1.6,
  plat: { x0: ISLAND + 190, x1: ISLAND + 260, z0: -32, z1: 32 },
};

export const QUALITY = {
  low:    { shadows: 0,    bloom: false, pixelRatio: 0.75, traffic: 14, peds: 14, antialias: false, far: 900 },
  medium: { shadows: 1024, bloom: true,  pixelRatio: 1,    traffic: 22, peds: 22, antialias: true,  far: 1400 },
  high:   { shadows: 2048, bloom: true,  pixelRatio: 2,    traffic: 30, peds: 30, antialias: true,  far: 2200 },
};

export const DISTRICT_NAMES = {
  downtown: 'Downtown Solano',
  beach: 'Coral Sands',
  deco: 'Old Town',
  resN: 'Palmetto Heights',
  resS: 'Vista Verde',
  industrial: 'Dockside',
  park: 'Mangrove Park',
  plaza: 'Plaza del Sol',
  pier: 'Solano Pier',
  shore: 'Mangrove Point',
  sea: 'Gulf of Solano',
};
