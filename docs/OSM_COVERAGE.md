# How much of UK golf is on OpenStreetMap?

Checked 23 December 2026, using the OpenStreetMap golf layer in the Overture Maps release of 16 December 2026.
Contains information from OpenStreetMap, © OpenStreetMap contributors, available under the [Open Database Licence](https://www.openstreetmap.org/copyright).

## The answer

It's a real second source for greens, tees, fairways and bunkers. It is not one for hole-by-hole play yet, because the holes aren't numbered in this copy.

- About **six in ten** UK courses have most of their greens mapped.
- **78 of 3,096** have nine or more numbered greens or tees.
- Of 240 different UK courses that players asked for, **188 (78%)** are on the map by name, and **129 (54%)** have usable greens.

## UK courses

| Grade | What it means | All 3,096 | 15 ha and over (2,403) |
|---|---|---|---|
| A | A full set of greens and tees, and at least six fairways | 1,256 (41%) | 1,186 (49%) |
| B | At least nine greens | 527 (17%) | 430 (18%) |
| C | Some greens | 295 (10%) | 210 (9%) |
| D | An outline only | 1,018 (33%) | 577 (24%) |

A full 18 holes needs about 40 hectares or more. Many of the smallest outlines are pitch and putts or practice grounds.

| Nation, 15 ha and over | A or B |
|---|---|
| Scotland | 311 of 463 (67%) |
| England | 1,173 of 1,710 (69%) |
| Northern Ireland | 56 of 81 (69%) |
| Wales | 76 of 149 (51%) |
| Ireland (Republic) | 216 of 333 (65%) |

## How far to trust this

- The course requests were a sample: 1,025 of about 5,600, picked by date and by common words. 387 were for the UK, and 240 were left after removing repeats.
- Requests were matched on name alone, because they carry no location. A few will be wrong.
- The comparison with Wedge's own course list hasn't been done. That list couldn't be reached.
- "Has greens" was counted, not looked at. Nobody has checked the shapes against a photo.
- The original OpenStreetMap data also holds hole lines, which often carry the number and par. Overture leaves those out. The Geofabrik extract has them, but its server refused this machine.

## Next

1. Get the Geofabrik UK extract and count numbered hole lines. This decides whether missing holes can be filled without hand work.
2. Compare with Wedge's own list once there's a read-only account.
3. Load the shapes into the separate OpenStreetMap store once R2 is on.
