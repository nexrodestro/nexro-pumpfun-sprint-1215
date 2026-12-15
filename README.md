# Swarm-Cross Rider — Pump.fun 6H Paper Sprint (Dec 15)

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/nexrodestro/nexro-pumpfun-sprint-1215/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/nexrodestro/nexro-pumpfun-sprint-1215/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Competition: https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815

Deterministic paper-trading bot for make.fun's `pumpfun-replay` template
(`pumpfun-forward-6h`, ranked by `net_pnl`). Paper money only; no real
funds are traded and the bot makes no network calls.

## Strategy

Enter a curve only when a broad crowd confirms the launch fast:

- age ≤ 60 slots after creation, real SOL reserve in [10, 30]
- ≥ 18 distinct buyers, buy volume ≥ 65% of total volume
- largest single buy ≤ 22% of buy volume (a swarm, not a whale)
- creator's own buys ≤ 0.8 SOL and the creator has not sold
- price within [0.9, 5.0]× the first print and ≥ 92% of the peak price

Sizing uses the harness cap (1% of real reserve). One pyramid add is
allowed when reserves grow ≥ 1.35× past entry with the position in profit.
Mechanical exits: take profit at value ratio 1.38, stop at 0.88, trailing
stop armed at 1.15 with a 20% drop, whale-sell and net-flow panic exits,
2500-slot max hold. Tiny 0.012 SOL guardrail round trips on liquid curves
are paced so at least 24 coins are banked inside a 6-hour window.

## Local dev grade

`grade-local` (process driver) on the kit dev window:

- net PnL +0.773 SOL, 90% interval +0.058 .. +1.566 SOL
- 132 fills, 62 coins / 62 round trips, win rate 33.9%
- max drawdown 2.03%, guardrails met
- at 2× fees net PnL +0.532 SOL; without the top 3 coins +0.14 SOL
- action log reproduced byte for byte across runs

Parameters were selected with a local replay simulator sweeping entry,
exit and sizing configurations, then verified with `grade-local`. The dev
window is one sample; the final window is unseen, so the dev score is not
a forecast.
