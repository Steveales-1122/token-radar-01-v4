// Token Radar v4 model: an empirical size curve fitted at runtime.
//
// The snapshot's 128 priced protocols (mcap > 0, tvl > 0) are the only evidence
// available for what a launch is worth, so the model fits them directly:
//
//   log(mcap) = a + b * log(tvl)          (ordinary least squares, fitted at runtime)
//
// and prices every pre-token protocol off that curve. No coefficient is hard-coded:
// the fit runs on whatever snapshot the program is handed. The dashboard also shows
// a leave-one-out audit of this model against the previous version's approach
// (category-median multiple x momentum x maturity x risk), recomputed at runtime,
// so a reader can check the claim instead of trusting it.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {}

export const MODEL_VERSION = 'radar-4-size-curve';

/** The fitted size curve plus the leave-one-out audit figures. */
export interface Fit {
  a: number;
  b: number;
  priced_n: number;
  loo: {
    v4: { median_log_err: number; within_2x: number; spearman: number };
    v3: { median_log_err: number; within_2x: number; spearman: number };
    band_low_x: number;
    band_high_x: number;
  };
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  low_usd: number;
  high_usd: number;
  curve_usd: number;
  cat_adj: number;
  cat_peers: number;
  watchlist: boolean;
  listed_at: string | null;
  age: number | null;
}

export interface RadarRow extends BoardRow {
  breakdown: string[];
}

export interface RadarData {
  as_of: string;
  floor_usd: number;
  model: string;
  counts: { watchlist: number; board: number; pre_token: number; priced_peers: number };
  fit: Fit;
  rows: RadarRow[];
  live: { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; mcap_usd: number | null; change_7d: number | null }[];
}

/* ---------- small statistics helpers ---------- */

function median(sorted: number[]): number {
  const n = sorted.length;
  const mid = n >> 1;
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function ranksOf(v: number[]): number[] {
  const order = v.map((_, i) => i).sort((i, j) => v[i]! - v[j]!);
  const r = new Array<number>(v.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && v[order[j + 1]!] === v[order[i]!]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[order[k]!] = avg;
    i = j + 1;
  }
  return r;
}

function spearman(xs: number[], ys: number[]): number {
  const rx = ranksOf(xs);
  const ry = ranksOf(ys);
  const n = xs.length;
  const mx = rx.reduce((s, x) => s + x, 0) / n;
  const my = ry.reduce((s, x) => s + x, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    num += (rx[i]! - mx) * (ry[i]! - my);
    dx += (rx[i]! - mx) ** 2;
    dy += (ry[i]! - my) ** 2;
  }
  return num / Math.sqrt(dx * dy);
}

function metrics(preds: number[], acts: number[]): { median_log_err: number; within_2x: number; spearman: number } {
  const errs = preds.map((p, i) => Math.abs(Math.log(p / acts[i]!))).sort((x, y) => x - y);
  const within = errs.filter((e) => e < Math.log(2)).length / errs.length;
  return {
    median_log_err: Math.round(median(errs) * 1000) / 1000,
    within_2x: Math.round(within * 1000) / 1000,
    spearman: Math.round(spearman(preds, acts) * 1000) / 1000,
  };
}

/* ---------- the size curve ---------- */

function ols(train: SnapshotProtocol[]): { a: number; b: number } {
  const xs = train.map((p) => Math.log(p.tvl_usd));
  const ys = train.map((p) => Math.log(p.mcap_usd!));
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, x) => s + x, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  const b = num / den;
  return { a: my - b * mx, b };
}

function curvePredict(p: SnapshotProtocol, train: SnapshotProtocol[]): number {
  const { a, b } = ols(train);
  return Math.exp(a + b * Math.log(p.tvl_usd) + categoryAdj(p, train, a, b));
}

/** Median log-residual of the protocol's category, shrunk toward zero by n/(n+10):
 *  categories the market prices rich or cheap against their TVL keep part of that
 *  signal, but a category with few priced peers cannot swing the price. */
export const SHRINK_K = 10;

function categoryAdj(p: SnapshotProtocol, train: SnapshotProtocol[], a: number, b: number): number {
  const res = train
    .filter((q) => (q.category ?? 'Uncategorised') === (p.category ?? 'Uncategorised'))
    .map((q) => Math.log(q.mcap_usd!) - (a + b * Math.log(q.tvl_usd)))
    .sort((x, y) => x - y);
  if (res.length === 0) return 0;
  return median(res) * (res.length / (res.length + SHRINK_K));
}

function categoryPeers(p: SnapshotProtocol, train: SnapshotProtocol[]): number {
  return train.filter((q) => (q.category ?? 'Uncategorised') === (p.category ?? 'Uncategorised')).length;
}

/* ---------- the previous model, replicated for the audit panel ---------- */

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const ms = Date.parse(asOf) - Date.parse(listedAt);
  if (Number.isNaN(ms) || ms < 0) return null;
  return Math.floor(ms / 86_400_000);
}

function v3Predict(p: SnapshotProtocol, train: SnapshotProtocol[], asOf: string): number {
  const ratios = train.map((q) => q.mcap_usd! / q.tvl_usd).sort((x, y) => x - y);
  const catRatios = train
    .filter((q) => (q.category ?? 'Uncategorised') === (p.category ?? 'Uncategorised'))
    .map((q) => q.mcap_usd! / q.tvl_usd)
    .sort((x, y) => x - y);
  const mult = catRatios.length >= 3 ? median(catRatios) : median(ratios);
  const momentum = p.change_7d === null ? 1 : 1 + clamp(p.change_7d, -50, 100) / 200;
  const age = ageDays(asOf, p.listed_at);
  const maturity = age === null ? 0.95 : age < 90 ? 0.85 : age < 365 ? 0.95 : age <= 1095 ? 1.05 : 1.1;
  const risk = p.chains.length >= 3 ? 1.05 : p.chains.length === 2 ? 1 : 0.95;
  return Math.max(1, Math.round(p.tvl_usd * mult * momentum * maturity * risk));
}

/** Fit the curve on all priced protocols and audit both models leave-one-out. */
export function fitModel(snapshot: Snapshot): Fit {
  const priced = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const { a, b } = ols(priced);
  const acts = priced.map((p) => p.mcap_usd!);
  const v4Preds: number[] = [];
  const v3Preds: number[] = [];
  const v4Residuals: number[] = [];
  for (const p of priced) {
    const train = priced.filter((q) => q !== p);
    const v4 = curvePredict(p, train);
    v4Preds.push(v4);
    v4Residuals.push(Math.log(p.mcap_usd! / v4));
    v3Preds.push(v3Predict(p, train, snapshot.as_of));
  }
  const sortedRes = [...v4Residuals].sort((x, y) => x - y);
  return {
    a: Math.round(a * 1e6) / 1e6,
    b: Math.round(b * 1e6) / 1e6,
    priced_n: priced.length,
    loo: {
      v4: metrics(v4Preds, acts),
      v3: metrics(v3Preds, acts),
      band_low_x: Math.round(Math.exp(quantile(sortedRes, 0.25)) * 100) / 100,
      band_high_x: Math.round(Math.exp(quantile(sortedRes, 0.75)) * 100) / 100,
    },
  };
}

/* ---------- eligibility: the house watchlist rule applied below the floor ---------- */

const NON_CANDIDATE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (p.category !== null && NON_CANDIDATE_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_NAMES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/* ---------- farm plans ---------- */

const CATEGORY_STEPS: Record<string, string[]> = {
  Dexs: [
    'Swap a small amount on {name} twice a month on {chain}, using different token pairs each time so the volume looks like real trading rather than one repeated route.',
    'Add a modest amount of liquidity to one {name} pool on {chain} and leave it in place for several weeks, collecting any fees instead of entering and exiting daily.',
  ],
  Lending: [
    'Supply collateral to {name} on {chain} and keep the position open for several weeks, topping it up once so the account shows a sustained deposit rather than a flash loan.',
    'Borrow a small amount against the deposit on {name}, repay it in full, and repeat once a month to record genuine borrow-and-repay activity.',
  ],
  Yield: [
    'Deposit into one {name} vault on {chain} and hold the position for at least a month, harvesting any yield back into the same vault instead of withdrawing it at once.',
    'Try a second {name} strategy on {chain} with a different asset so the account shows more than one vault interaction over time.',
  ],
  RWA: [
    'Complete the identity and onboarding steps {name} asks for on {chain}, then hold a small position in one tokenised asset for several weeks.',
    'Reinvest one distribution or yield payout from {name} back into the same asset to show a holding pattern instead of a single purchase.',
  ],
  Restaking: [
    'Restake a small amount through {name} on {chain} and leave it staked for at least a month, then claim any rewards once rather than compounding daily.',
    'Delegate to a second operator on {name} if the protocol supports it, so the account is not a single-deposit, single-operator record.',
  ],
  Derivatives: [
    'Deposit margin on {name} on {chain} and keep one small, hedged position open for several weeks instead of opening and closing within a day.',
    'Trade a second market on {name} once a month at modest size, so the account shows breadth as well as a sustained margin balance.',
  ],
};

function fill(template: string, p: SnapshotProtocol): string {
  const chain = p.chains[0] ?? 'its main chain';
  return template.replaceAll('{name}', p.name).replaceAll('{chain}', chain);
}

export function farmSteps(p: SnapshotProtocol): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const category = CATEGORY_STEPS[p.category ?? ''] ?? [
    'Use the core feature of {name} on {chain} twice a month with a real position, varying the amount and the asset so the activity reads as genuine use.',
    'Try a second feature of {name} on {chain}, such as a different pool, market or product line, so the account is not a single-action record.',
  ];
  const raw: string[] = [
    `Set up a fresh wallet for farming ${p.name} and fund it with only enough ${chain} gas money for a few weeks of transactions, keeping the main holdings in a separate wallet.`,
    `Bridge a modest amount of stablecoins to ${chain} for ${p.name} and keep the transfer receipt, so the account starts with a funded, traceable arrival rather than an empty wallet.`,
    ...category,
    `Repeat one real transaction on ${p.name} every week for at least eight weeks, so the activity reads as a sustained user pattern instead of a single-day burst.`,
    `Complete every official quest, role and feedback task ${p.name} publishes, and save a dated screenshot of each completion as proof of the work.`,
    `Before any token launch, re-check ${p.name} through its official announcements, revoke any approval no longer in use, and never sign a blind transaction or share a seed phrase.`,
  ];
  return raw.map((s) => fill(s, p));
}

/* ---------- the board ---------- */

export function breakdownLines(row: BoardRow, fit: Fit): string[] {
  const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;
  const cat = row.category ?? 'Uncategorised';
  return [
    `Size curve fitted on ${fit.priced_n} priced protocols: mcap = e^${fit.a} x TVL^${fit.b}`,
    `TVL ${money(row.tvl_usd)} prices at ${money(row.curve_usd)} on the curve`,
    `Category adjustment ${row.cat_adj >= 0 ? '+' : ''}${row.cat_adj.toFixed(3)} in log terms (${cat}, ${row.cat_peers} priced peer${row.cat_peers === 1 ? '' : 's'}, shrunk toward the curve)`,
    `= implied value ${money(row.implied_value_usd)} — leave-one-out band ${money(row.low_usd)} to ${money(row.high_usd)} (x${fit.loo.band_low_x} to x${fit.loo.band_high_x}, the model's own measured spread)`,
    `Audit: leave-one-out median log error ${fit.loo.v4.median_log_err} and ${(fit.loo.v4.within_2x * 100).toFixed(1)}% within 2x, against ${fit.loo.v3.median_log_err} and ${(fit.loo.v3.within_2x * 100).toFixed(1)}% for the previous multiple-based model`,
  ];
}

export function buildBoard(snapshot: Snapshot, fit: Fit): BoardRow[] {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = snapshot.watchlist.map((s) => bySlug.get(s)!).filter(Boolean);
  const watchSlugs = new Set(watch.map((p) => p.slug));
  const rest = snapshot.protocols
    .filter((p) => isPreToken(p) && !watchSlugs.has(p.slug) && isLaunchCandidate(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
  const picked = [...watch, ...rest];
  const rows: BoardRow[] = picked.map((p) => {
    const priced = snapshot.protocols.filter((q) => q.mcap_usd !== null && q.mcap_usd > 0 && q.tvl_usd > 0);
    const adj = categoryAdj(p, priced, fit.a, fit.b);
    const curve = Math.exp(fit.a + fit.b * Math.log(p.tvl_usd));
    const implied = Math.max(1, Math.round(curve * Math.exp(adj)));
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      farm_steps: farmSteps(p),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      low_usd: Math.max(1, Math.round(implied * fit.loo.band_low_x)),
      high_usd: Math.max(1, Math.round(implied * fit.loo.band_high_x)),
      curve_usd: Math.round(curve),
      cat_adj: Math.round(adj * 1000) / 1000,
      cat_peers: categoryPeers(p, priced),
      watchlist: watchSlugs.has(p.slug),
      listed_at: p.listed_at,
      age: ageDays(snapshot.as_of, p.listed_at),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  return rows;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitModel(snapshot);
  const board = buildBoard(snapshot, fit);
  const rows: RadarRow[] = board.map((r) => ({ ...r, breakdown: breakdownLines(r, fit) }));
  const preToken = snapshot.protocols.filter(isPreToken);
  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    model: MODEL_VERSION,
    counts: {
      watchlist: snapshot.watchlist.length,
      board: board.length,
      pre_token: preToken.length,
      priced_peers: fit.priced_n,
    },
    fit,
    rows,
    live,
  };
  return { board, radar };
}

/* ---------- snapshot parsing and board validation ---------- */

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board has ${board.length} rows, under the 100-row floor`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
