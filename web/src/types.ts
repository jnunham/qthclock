/** One spot, as sent by the server (short keys keep the stream small). */
export interface Spot {
  id: number;
  src: "pskr" | "rbn" | "cluster" | "demo" | string;
  t: number;   // unix ms
  f: number;   // kHz
  b: string;   // band, e.g. "20m"
  m: string;   // mode
  dx: string;  // station heard
  dxg?: string;
  dxla?: number;
  dxlo?: number;
  dxc?: string; // DX country (DXCC entity)
  dxk?: string; // DX continent
  de: string;  // spotter
  deg?: string;
  dela?: number;
  delo?: number;
  dc?: string; // spotter's continent
  snr?: number;
  wpm?: number;
  c?: string;
  /** "me": someone heard me · "here": I heard them · "near": spotted near my QTH */
  rel: "me" | "here" | "near";
  km?: number;
  dek?: number; // for "near": how far the spotter is from you (km)
}

export interface KpPoint { t: number; kp: number }

/** A NOAA space weather scale (R, S or G): level now, or forecast chances. */
export interface NoaaScale { level: number; text?: string; prob?: number; minorPct?: number; majorPct?: number }

export interface Solar {
  sfi?: number;
  sfiAt?: number;
  ssn?: number;      // daily sunspot number
  ssnAt?: number;
  kp?: number;       // latest estimated Kp
  kpMax24?: number;  // highest 3-hour Kp in the last 24 h
  a?: number;        // estimated planetary A, today
  wind?: number;     // solar wind speed, km/s
  windAt?: number;
  bt?: number;       // IMF total field, nT
  bz?: number;       // IMF Bz, nT (negative = southward)
  magAt?: number;
  hpiN?: number;     // hemispheric power, GW
  hpiS?: number;
  xray?: string;
  xrayRaw?: number;
  xrayAt?: number;
  kp24?: KpPoint[];
  kpFc?: KpPoint[];  // NOAA's predicted Kp, next ~3 days
  scales?: { date: string; r: NoaaScale; s: NoaaScale; g: NoaaScale }[]; // [0] = now
  iono?: { station: string; km: number; at: number; cs: number; ageMin?: number; muf?: number; fof2?: number; foes?: number; hmf2?: number };
  ionoNote?: string; // why there is no ionosonde reading
  ionoMap?: { muf?: number; fof2?: number; at: number }; // KC2G's assimilated map read at the QTH
  aurora?: number;   // aurora image version
  updated: number;
}

export interface ServerConfig {
  callsign: string;
  grid: string;
  lat?: number;
  lon?: number;
  demo: boolean;
  nearKm: number;
  configured: boolean;
  country?: string; // my DXCC entity
  cont?: string;    // my continent
  wavelog: boolean;
  dxhunter?: boolean;
  boot: number;
  ips?: string[];
  feeds?: { pskreporter: boolean; rbn: boolean; cluster: boolean; clusterAddr: string; nearKm: number };
}

export interface QSO {
  call: string;
  t: number;
  b?: string;
  m?: string;
  sent?: string;
  rcvd?: string;
  grid?: string;     // grid in the log
  /** Where lat/lon came from: "spot" = the grid they reported when they spotted me (spotGrid), "grid" = the log's grid; unset = unknown, no position. */
  loc?: "spot" | "grid";
  spotGrid?: string;
  name?: string;
  country?: string;
  src: string;
  lat?: number;
  lon?: number;
}

/** A DXCC you still need, on the air now (from DX Hunter). */
export interface NeededSpot {
  watched?: boolean;
  call: string;
  entity: string;
  dxcc?: number;
  f: number;   // kHz
  b: string;   // band
  m: string;   // mode
  de: string;  // receiving station
  src: string; // RBN | Cluster | WSJT-X
  snr?: number;
  km?: number; // receiver's distance from you
  t: number;   // unix ms of the report
  lat?: number;
  lon?: number;
}

export interface DXHunterState {
  ok: boolean;
  off?: boolean;
  error?: string;
  at?: number;
  profile?: string;
  sync?: string;
  stats?: { confirmed: number; worked: number; unconfirmed: number; atno: number };
  total?: number;
  spots?: NeededSpot[];
}

/** The station the operator is looking at (clicked on the map or a list). */
export interface DXSelection {
  needed?: NeededSpot;
  call: string;
  /** Unset when the station's location is unknown: shown without a map position. */
  lat?: number;
  lon?: number;
  /** The station's real grid, if known. Never made up from lat/lon. */
  grid?: string;
  /** Where that grid came from: their own spot of me, or the log. */
  gridFrom?: "spot" | "log";
  /** Set when the position is only a guess (a clicked spot or needed DXCC placed by country). */
  approx?: "country";
  place?: string; // the country for that guess
  spot?: Spot;
  /** Why this station is the DX: you're working it, you clicked it, or it was picked automatically. */
  reason?: "working" | "manual" | "last";
}

/** Every panel implements this; main.ts calls update() about once a second. */
export interface Panel {
  el: HTMLElement;
  update(ctx: UpdateContext): void;
}

export interface UpdateContext {
  now: number;
  spots: Spot[];         // filtered, newest first
  allCount: number;      // before filtering
  ratePerMin: number;
  solar?: Solar;
  connected: boolean;
  dx?: DXSelection;
  select(sel: DXSelection | undefined): void;
  qsos: QSO[];
  wavelog?: { ok: boolean; error: string; at: number };
  /** DXCC you still need that are on the air (DX Hunter). */
  dxhunter?: DXHunterState;
  /** Where you're being spotted right now (from PSK Reporter / RBN). */
  onAir?: OnAir;
  /** The band/mode the display is following (onAir, when "follow" is on). */
  active?: { band: string; mode: string };
}

/** The band and mode you're being spotted on, worked out from your spots. */
export interface OnAir {
  band: string;
  mode: string;
  last: number;    // time of the newest spot on that band/mode
  count: number;   // spots in the last 10 minutes
}
