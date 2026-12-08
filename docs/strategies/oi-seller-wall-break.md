# OI Seller Wall Break

Uses the largest qualifying nearby call and put open-interest walls, prior-session levels and pivots. Walls require at least 5,00,000 OI within 350 spot points. The scanner observes price within 45 points and looks for a five-point break. The option needs absolute delta at least 0.60 and must pass contract checks. Put/call ratio gives context. The ledger starts at ₹1,00,000. Spot risk and reward references are 30 and 55 points from the setup level, translated to option premium using 0.9 × absolute delta.

| Scenario | Example and outcome |
| --- | --- |
| Call wall breaks upward | A qualifying 25,750 call wall is approached from 25,720, then price crosses the buffered wall around 25,755. Look for a CE with sufficient delta and usable depth. |
| Put wall breaks downward | A 25,500 put wall is approached from above and spot breaks near 25,495. The scanner can look for a PE rather than buying the bounce. |
| Wrong delta | A PE with delta −0.57 fails the minimum even if its premium rises. |
| Projected premium levels | At absolute delta 0.65, 30 × 0.9 × 0.65 projects about 17.55 premium points of risk and 55 × 0.9 × 0.65 projects about 32.18 points of upside before applicable rounding/checks. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/oi-seller.js)
