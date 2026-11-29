# Token prices + measured burn — single source with MODEL_CREDIT_MULTIPLIERS.

**Rate-writing canon (2026-11-26, Barry):** a rate figure is written `N×`
(1×, 2×, 7.5×) — never `×N` or `xN` — and the relative-cost key `$ / $$ / $$$`
(cheapest / mid-range / most expensive) accompanies it, with the one-line
legend rendered wherever the key appears (picker section headers, docs).
Pinned by tests/ai-models-tier-contract.test.mjs.

**2026-11-26:** Token prices ($/1M input→output) verified against
ollama.com/pricing and the per-library pages (hy4 from its library page).
Measured burn = billed output tokens for a standard ~100-word conversion
("convert rough notes to a warm parish announcement email, under 80 words",
max_tokens 2500, one probe each, 2026-11-26). Burn varies by task; treat as a
sample, not a meter. glm-5.3 context confirmed 1M on its library page (note:
one ai_models DB row still says 200000 — stale display metadata only).

| id | $/1M in→out | rate | measured burn |
| --- | --- | --- | --- |
| gemma4 | 0.14 → 0.40 | 1.0 | 100 |
| beam | 0.125 → 0.40 | 1.0 | 378 |
| mimo_v2_6_flash | 0.14 → 0.28 | 1.0 | 110 |
| mimo_v2_6_pro | 0.435 → 0.87 | 2.0 | 100 |
| minimax_m3_1_flash | 0.15 → 0.60 | 1.0 | 200 |
| nemotron_3_super | 0.015 → 0.60 | 1.0 | 390 |
| hy4 | 0.834 → 2.501 | 4.5 | 1744 |
| muse_spark_open | 1.25 → 4.25 | 7.0 | 701 |
| deepseek_v4_pro | 1.32 → 3.96 | 7.0 | 352 |
| glm_5_3 | 1.40 → 4.40 | 7.5 | 954 |
| kimi_k3_1_pro | 2.00 → 10.00 | 16.0 | 634 |
| kimi_k3 | 3.00 → 15.00 | 24.0 | 458 |

Dormant lanes (kept for billing history): deepseek_v4.1-flash 0.30→1.20 (×2),
gpt-oss:20b 0.07→0.30 (×1), gpt-oss:120b 0.15→0.60 (×1).

Typical-conversion credit floors (from getTypicalConversionCredits):
simple 1x=400, intermediate 1x=700, advanced 1x=1200, academic 1x=1200,
saint 1x=700 (rate scales linearly).
