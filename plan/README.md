# Floor plan sources (v4, angled view)

This folder is the source of truth for the office map. It has a picture of the plan, the drawing it came from, and the exact numbers for every room.

**View:** angled 3/4 view. Every horizontal wall shows its front face (60 px tall) directly below the wall line, with windows, screens, art and signs on it. Furniture rises upward from its spot on the floor, so you see its top and its front. All coordinates are floor positions. Walkable areas start below each wall face.

## What's in this folder

| File                  | What it is                                                                                 | Use it for                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `floor-plan.svg`      | Vector drawing; every piece of furniture is its own shape                                  | Editing, or pulling out single furniture pieces as sprites       |
| `generate_plan.py`    | Writes `floor-plan.svg`; needs `generate_base.py` (patterns and materials)                 | Changing the layout and drawing it again                         |
| `layout.json`         | Rooms, walls, doors, capacities, materials and signs, as numbers                           | Room zones, collision walls, spawn points and labels             |
| `extract_geometry.py` | Reads `generate_plan.py`; writes `geometry.json` (seats, desks, solids) and `objects.json` | Rerun after changing furniture                                   |
| `geometry.json`       | Every seat, desk and solid footprint, read by `gen-map.js`                                 | Collision and seats                                              |
| `objects.json`        | Every furniture shape, for the sprite renderer                                             | `node tools/render-sprites.mjs` (writes `public/plan/sprites.*`) |
| `desk_clean.py`       | Writes `desk-clean.json` (the plan with each desk taken out)                               | `node tools/render-desk-clean.mjs`                               |

The rendered map background is `public/plan/floor-plan.webp` (2632 × 1378 px) and `public/plan/floor-plan@2x.webp` (5264 × 2756 px).

## Rebuilding the map

```sh
python3 plan/generate_plan.py        # floor-plan.svg from the layout
python3 plan/extract_geometry.py     # geometry.json and objects.json
node tools/render-sprites.mjs        # furniture sprites
node gen-map.js                      # map.json; fails if a seat count is off or a room cannot be reached
```

## Coordinate system

- Pixels, with the origin at the top-left of a 2632 × 1378 canvas. In the `@2x` image, multiply every number by 2.
- Scale: 1 px ≈ 1.5 cm (a chair is about 34 px, or 50 cm).
- Building interior: x 84–2532, y 94–1296. Exterior walls are 24 px thick; interior walls are 12 px.
- Main corridor: y 442–654, with walls at y 430–442 (top) and y 654–666 (bottom). There are entrances at both end walls, between y 506 and 590.

## Rooms

**Top row, left to right**

| #   | Room            | x range   | Seats                               | Floor        | Corridor wall | Door x    |
| --- | --------------- | --------- | ----------------------------------- | ------------ | ------------- | --------- |
| 1   | Office 1        | 84–384    | 1 + 2 guests                        | Light oak    | Solid         | 300–364   |
| 2   | Office 2        | 396–676   | 1 + 2 guests (+ 3 at a round table) | Light oak    | Solid         | 592–656   |
| 3   | Brainstorm room | 688–948   | 2 (moderators only)                 | Light oak    | Solid         | 864–928   |
| 4   | Conference room | 960–1520  | 14                                  | Smoked oak   | Glass         | 1440–1504 |
| 5   | Genesis         | 1532–1832 | 6                                   | Light carpet | Glass         | 1600–1664 |
| 6   | Sunrise         | 1844–2144 | 6                                   | Light carpet | Glass         | 1900–1964 |
| 7   | Spark           | 2156–2532 | 8                                   | Light carpet | Glass         | 2220–2284 |

All top-row rooms run from y 94 to 430. Their doors open into the room.

**Bottom row (y 666–1296)**

| Room       | x range   | Capacity                                                             | Floor        | Way in from the corridor           |
| ---------- | --------- | -------------------------------------------------------------------- | ------------ | ---------------------------------- |
| Team space | 84–1084   | 24 desks in 4 team groups, a team lounge, 1 table for 4              | Carpet tiles | Open gaps at x 400–520 and 700–820 |
| Café       | 1096–1696 | Kitchen along the back wall, island with stools, 3 tables, ping-pong | Terrazzo     | Open gap at x 1590–1690            |
| Town hall  | 1708–2532 | 72 seats facing a stage and screen on the back (top) wall            | Dark carpet  | Doors at x 1730–1826 and 2430–2526 |

**Corridor**

- Reception desk near the left entrance, with 2 waiting armchairs.
- OFFICE VIEW brand plate on the front of the reception desk. The corridor wall behind it carries the Office 1 sign.
- Planters along the walls. Keep the middle of the corridor clear.

Positions and sizes for every piece of furniture are in `layout.json` under `rooms[].furniture`, and in `generate_plan.py`.

## Signs

Room names appear on door signs, not on labels floating over the map.

- **Plate:** dark (`#1F2429`), corner radius 5 px, with an amber accent bar (`#E8B04B`) on the left.
- **Text:** title in Inter Bold 12.5 px capitals, letter-spacing 1.4. Seat count below it in Inter Medium 10 px, colour `#B9C2CB`.
- **Placement:** top-row signs sit on each room's own corridor wall face beside its door (14 px clear of the frame), never over the doorway: left of the door for the offices and the conference room, right of it for Genesis, Sunrise and Spark. Bottom-row signs sit on each room's back wall face, next to its entrance.
- **Team area labels** (Team 1, Team 2, Team 3, Team 4): light pills on the floor above each desk group.
