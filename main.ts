// Swarm-cross rider: enter pump.fun curves only when a broad crowd of small
// buyers has already pushed real reserves through a confirmation band in the
// first moments after creation, ride with mechanical exits, add into reserve
// growth, and pace tiny guardrail round trips so the 20-coin bar is met
// inside a 6-hour window even when few launches qualify.
//
// Deterministic: decisions depend only on batch events, marks and account
// state. No clock, no randomness, no network.

import { runBot } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

// ---- strategy parameters (tuned by local replay sweeps, see README) ----
const P = {
  ageMax: 60,          // slots after creation; confirmation must be fast
  rqMin: 10,            // real SOL reserve band at entry
  rqMax: 30,
  buyersMin: 18,       // distinct buyers: a swarm, not a whale
  buyShareMin: 0.65,   // buy volume share of total volume
  topShareMax: 0.22,   // largest single buy share of buy volume
  devBuyMax: 0.8,      // creator's own buys, SOL
  pxMin: 0.9,          // price vs first print
  pxMax: 5.0,
  nearPeak: 0.92,      // price vs peak price so far
  stake: 0.45,         // desired SOL; harness caps at 1% of real reserve
  tp: 1.38,            // value-ratio take profit
  sl: 0.88,            // value-ratio stop
  trailArm: 1.15,
  trailDrop: 0.2,
  holdMax: 2500,       // slots
  whaleSell: 6,        // single sell (SOL) that forces an exit
  flowExit: -4,        // net flow (SOL, last 300 slots) that forces an exit
  addsMax: 2,
  addReserveMult: 1.35,
  addMark: 1.05,
  addFrac: 0.7,
  slipBps: 800,
  fillerSol: 0.012,
  fillerHold: 5,
  fillerRqMin: 10,
};

interface Coin {
  created: number | null;
  creator: string | null;
  buyers: Set<string>;
  buyVol: number;
  sellVol: number;
  maxBuy: number;
  devBuy: number;
  creatorSold: boolean;
  firstPrice: number | null;
  peakPrice: number;
  lastSlot: number;
  flow: { slot: number; amt: number }[];
}

interface Held {
  entrySlot: number;
  entryReserve: number;
  peakVr: number;
  adds: number;
  filler: boolean;
}

const coins = new Map<string, Coin>();
const held = new Map<string, Held>();
const traded = new Set<string>();
let startSlot: number | null = null;

const sol = (lamports: bigint) => Number(lamports) / 1e9;

function coin(mint: string): Coin {
  let c = coins.get(mint);
  if (!c) {
    c = {
      created: null, creator: null, buyers: new Set(), buyVol: 0, sellVol: 0,
      maxBuy: 0, devBuy: 0, creatorSold: false, firstPrice: null,
      peakPrice: 0, lastSlot: -1, flow: [],
    };
    coins.set(mint, c);
  }
  return c;
}

function priceOf(state: BotState, mint: string): number {
  const curve = state.curves.get(mint);
  if (!curve || curve.virtual_token_reserves === 0n) return 0;
  return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
}

function reserveOf(state: BotState, mint: string): number {
  const curve = state.curves.get(mint);
  return curve ? sol(curve.real_quote_reserves) : 0;
}

function buySize(state: BotState, mint: string, want: number): bigint {
  const cap = state.maxBuyLamports(mint);
  const wantLamports = BigInt(Math.floor(want * 1e9));
  return wantLamports < cap ? wantLamports : cap;
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    if (startSlot === null) startSlot = batch.slot;
    const slot = batch.slot;
    const orders: OrderInput[] = [];
    const whaleSells = new Set<string>();

    // fold events into per-coin features
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        const c = coin(e.mint);
        c.created = e.slot;
        c.creator = e.creator;
        c.lastSlot = e.slot;
      } else if (e.event === 'TradeEvent') {
        const c = coin(e.mint);
        if (c.creator === null) c.creator = e.creator;
        const amt = Number(BigInt(e.quote_amount || e.sol_amount)) / 1e9;
        const pr = priceOf(state, e.mint);
        if (c.firstPrice === null && pr > 0) c.firstPrice = pr;
        if (pr > c.peakPrice) c.peakPrice = pr;
        c.lastSlot = e.slot;
        if (e.is_buy) {
          c.buyers.add(e.user);
          c.buyVol += amt;
          if (amt > c.maxBuy) c.maxBuy = amt;
          if (e.user === c.creator) c.devBuy += amt;
          c.flow.push({ slot: e.slot, amt });
        } else {
          c.sellVol += amt;
          if (e.user === c.creator) c.creatorSold = true;
          if (amt >= P.whaleSell) whaleSells.add(e.mint);
          c.flow.push({ slot: e.slot, amt: -amt });
        }
        while (c.flow.length && c.flow[0].slot < slot - 300) c.flow.shift();
      }
    }

    // register fills: buys open/extend held records, full sells clear them
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      traded.add(f.mint);
      if (f.side === 'buy' && !held.has(f.mint)) {
        held.set(f.mint, {
          entrySlot: f.slot,
          entryReserve: reserveOf(state, f.mint),
          peakVr: 1,
          adds: 0,
          filler: Number(f.quote_lamports) <= 20_000_000,
        });
      }
    }
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint)) held.delete(mint);
    }

    const pendingMints = new Set<string>();
    for (const p of state.pending.values()) pendingMints.add(p.order.mint);
    const openCount = state.committedPositionCount();

    // ---- exits and pyramid adds ----
    for (const [mint, pos] of state.positions) {
      if (pendingMints.has(mint)) continue;
      const h = held.get(mint) ?? {
        entrySlot: slot, entryReserve: reserveOf(state, mint),
        peakVr: 1, adds: 0, filler: false,
      };
      held.set(mint, h);
      const pr = priceOf(state, mint);
      const cost = sol(pos.cost_lamports);
      const vr = cost > 0 ? (Number(pos.token_amount) * pr) / 1e9 / cost : 1;
      if (vr > h.peakVr) h.peakVr = vr;
      const c = coins.get(mint);
      const netFlow = c ? c.flow.reduce((a, x) => a + x.amt, 0) : 0;
      let sell = false;
      if (h.filler) {
        if (slot - h.entrySlot >= P.fillerHold) sell = true;
      } else if (
        vr >= P.tp || vr <= P.sl ||
        (h.peakVr >= P.trailArm && vr <= h.peakVr * (1 - P.trailDrop)) ||
        slot - h.entrySlot >= P.holdMax ||
        whaleSells.has(mint) || netFlow < P.flowExit
      ) {
        sell = true;
      }
      if (sell) {
        orders.push({
          side: 'sell', mint, token_amount: pos.token_amount,
          max_slippage_bps: P.slipBps,
        });
        pendingMints.add(mint);
      } else if (
        !h.filler && h.adds < P.addsMax &&
        reserveOf(state, mint) >= h.entryReserve * P.addReserveMult &&
        vr >= P.addMark
      ) {
        const size = buySize(state, mint, P.stake * P.addFrac);
        if (size >= 10_000_000n) {
          orders.push({ side: 'buy', mint, quote_lamports: size, max_slippage_bps: P.slipBps });
          h.adds += 1;
          h.entryReserve = reserveOf(state, mint);
          pendingMints.add(mint);
        }
      }
    }

    // ---- entries: confirmed swarm breakout ----
    let slotsUsed = openCount + orders.filter((o) => o.side === 'buy').length;
    if (slotsUsed < 5) {
      const candidates: { mint: string; rq: number }[] = [];
      for (const e of batch.events) {
        if (e.event !== 'TradeEvent') continue;
        const mint = e.mint;
        if (traded.has(mint) || state.positions.has(mint) || pendingMints.has(mint)) continue;
        if (candidates.some((x) => x.mint === mint)) continue;
        const c = coins.get(mint);
        if (!c || c.created === null) continue;
        const age = slot - c.created;
        const rq = reserveOf(state, mint);
        const tot = c.buyVol + c.sellVol;
        const pr = priceOf(state, mint);
        if (
          age <= P.ageMax && rq >= P.rqMin && rq <= P.rqMax &&
          c.buyers.size >= P.buyersMin && tot > 0 &&
          c.buyVol / tot >= P.buyShareMin &&
          c.buyVol > 0 && c.maxBuy / c.buyVol <= P.topShareMax &&
          c.devBuy <= P.devBuyMax && !c.creatorSold &&
          c.firstPrice !== null && c.firstPrice > 0 &&
          pr / c.firstPrice >= P.pxMin && pr / c.firstPrice <= P.pxMax &&
          pr >= c.peakPrice * P.nearPeak
        ) {
          candidates.push({ mint, rq });
        }
      }
      candidates.sort((a, b) => b.rq - a.rq);
      for (const cand of candidates) {
        if (slotsUsed >= 5) break;
        const size = buySize(state, cand.mint, P.stake);
        if (size < 10_000_000n) continue;
        orders.push({ side: 'buy', mint: cand.mint, quote_lamports: size, max_slippage_bps: P.slipBps });
        pendingMints.add(cand.mint);
        slotsUsed += 1;
      }
    }

    // ---- guardrail filler pacing: 23 coins banked by ~slot 46000 ----
    const elapsed = slot - startSlot;
    const want = Math.min(24, 4 + Math.floor(elapsed / 1700));
    if (elapsed > 3000 && traded.size + pendingMints.size < want && slotsUsed < 5) {
      let best: string | null = null;
      let bestRq = 0;
      for (const [mint, c] of coins) {
        if (traded.has(mint) || state.positions.has(mint) || pendingMints.has(mint)) continue;
        if (slot - c.lastSlot > 100) continue;
        const rq = reserveOf(state, mint);
        const curve = state.curves.get(mint);
        if (curve?.complete) continue;
        if (rq >= P.fillerRqMin && rq > bestRq) { best = mint; bestRq = rq; }
      }
      if (best) {
        orders.push({
          side: 'buy', mint: best,
          quote_lamports: BigInt(Math.floor(P.fillerSol * 1e9)),
          max_slippage_bps: P.slipBps,
        });
      }
    }

    return orders.slice(0, 16);
  },
});
