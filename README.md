# Apartment twin

A browser-based 3D "digital twin" of an apartment: walk through it, drag furniture around with collision rules (walls,
windows, columns, fixtures, door swings), save layouts, and let an AI assistant rearrange the furniture over **MCP**.

The repository ships with an **invented sample apartment** (2 bedrooms, 1 bath, round dimensions, no real address) so it
runs out of the box. To model your own place, edit one table in a Python script and regenerate (see below).

## Features

- **3D viewer**: orbit, top-down, isometric and first-person walkthrough (WASD).
- **Furniture editing**: drag, rotate, duplicate and nudge pieces; clearances shown on all four sides; pieces cannot pass
  through walls, windows, columns or fixtures, and cannot leave through the entry door. Wall-mount and pillar-mount modes.
- **Bedroom arrangements**: one-click alternative layouts for Bedroom #1.
- **Live sync + MCP**: a small Node server keeps the layout (with undo history), pushes changes to the viewer live, and
  exposes the same placement rules to Claude over MCP.
- **Window view** (optional): Google Photorealistic 3D Maps outside the windows; needs your own Maps API key.

## Architecture

```
web/      React + three.js viewer (Vite). Reads spec/apartment_spec.json, the furniture catalog and apartment.glb.
server/   Node (Express) service: serves the viewer, stores the layout as JSON, MCP at POST /mcp, SSE live updates.
spec/     The apartment as data (walls, rooms, doors, windows, fixtures) + furniture catalog + default layout.
scripts/  make_sample_apartment.py: generates the spec and the 3D model (standard library only).
deploy/   Kubernetes manifest.   Dockerfile: one small Node image.
```

## Get it running

Needs Node.js 22+ (and Python 3 only if you want to regenerate the apartment). Full guide, including Docker, k3s and
the MCP client setup: **[docs/GETTING_STARTED.md](docs/GETTING_STARTED.md)**.

```bash
cd web && npm ci && npm run dev            # viewer only (layout saved in the browser): http://127.0.0.1:5173

# or the full stack with the server and MCP:
cd web && npm ci && npm run build
cd ../server && npm ci && npm test
WEB_DIR=../web/dist node index.js          # http://127.0.0.1:8080  (no login outside production)
```

## Make it your apartment

1. Edit the tables at the top of [`scripts/make_sample_apartment.py`](scripts/make_sample_apartment.py): `ROOMS`, `WINDOWS`,
   `DOORS`, `OPENINGS`, `COLUMNS`, `FIXTURES`, the interior wall runs and the default `LAYOUT`. All values are inches in plan
   space: origin = outer south-west corner, +x east, +y north.
2. `python3 scripts/make_sample_apartment.py` (optional `--ceiling 120`). It refuses to write anything if the default furniture
   collides with a wall, window, fixture or door swing, then writes `spec/*.json`, `web/public/*.json` and `web/public/apartment.glb`.
3. Reload the viewer.

## MCP tools

`get_apartment` (coordinates, rooms, doors, windows) · `list_furniture_catalog` · `create_furniture` (design a new piece from
boxes) · `delete_furniture` · `get_layout` · `add_item` (optionally `mount_on_wall`, `elev`, `locked`) · `update_item` ·
`mount_on_wall` · `remove_item` · `undo` · `check_layout`. See [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) for how to add the
server to Claude Code and Claude Desktop.

**Furniture frame** (inches): x = width, y = depth with **+y the back** (the side against a wall), z = up. `rot` 0 = front faces
south; degrees counter-clockwise (90 = east, 180 = north, 270 = west).

## License

MIT, see [LICENSE](LICENSE). Part of [The Mischief Department](https://github.com/The-Mischief-Department).
