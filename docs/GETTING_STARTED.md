# Getting started: Tiny Flat

*Tiny Flat was formerly called `apartment-twin`; the repository is now `tiny-flat` (the old GitHub URL redirects). Environment variable prefixes, API paths and Python package names keep their original names.*

## 1. What you need

| Need | For | Check |
|---|---|---|
| Node.js 22+ and npm | viewer and server | `node --version` |
| Python 3.8+ (optional) | regenerate the apartment | `python3 --version` |
| Docker (optional) | image | `docker --version` |
| `kubectl` + k3s/Kubernetes (optional) | deploy | |
| A Google Maps API key (optional) | the "window view" | |

## 2. Run the viewer

```bash
git clone https://github.com/The-Mischief-Department/tiny-flat.git
cd tiny-flat/web
npm ci
npm test               # geometry + window-view unit tests
npm run dev            # http://127.0.0.1:5173 (layout is saved in this browser only)
```

## 3. Run the full stack (server, live sync, MCP)

```bash
cd web && npm ci && npm run build        # viewer bundle -> web/dist
cd ../server && npm ci
npm test                                 # includes a real MCP client against the server
WEB_DIR=../web/dist node index.js        # http://127.0.0.1:8080
```

The server stores the layout under `DATA_DIR` (default `../data`), with undo history. Outside production there is **no login**:
bind it to localhost or a trusted network only.

## 4. Connect Claude over MCP

The server speaks MCP over streamable HTTP at `POST /mcp`.

**Claude Code**

```bash
claude mcp add --transport http apartment http://127.0.0.1:8080/mcp
```

**Claude Desktop** (`claude_desktop_config.json`), through the `mcp-remote` bridge:

```json
{ "mcpServers": { "apartment": { "command": "npx", "args": ["-y", "mcp-remote", "http://127.0.0.1:8080/mcp"] } } }
```

**Behind Cloudflare Access** (production): add the service-token headers:

```bash
claude mcp add --transport http apartment https://apartment.example.com/mcp \
  --header "CF-Access-Client-Id: <service token id>" --header "CF-Access-Client-Secret: <service token secret>"
```

Tools:

| Tool | What it does |
|---|---|
| `get_apartment` | Coordinate system, rooms, doors, windows, columns |
| `list_furniture_catalog` | Built-in and custom pieces with sizes |
| `create_furniture` / `delete_furniture` | Design a new piece from boxes / remove a custom piece |
| `get_layout` | Everything currently placed |
| `add_item` | Place a piece (`x`, `y`, `rot`, optional `elev`, `mount_on_wall`, `surface`, `locked`) |
| `update_item` / `remove_item` | Move, rotate, recolour or delete (locked pieces refuse) |
| `mount_on_wall` | Snap a piece flush to a wall or pillar |
| `undo` | Undo recent changes, from Claude or from the viewer |
| `check_layout` | Report collisions and clearance problems |

Placement uses the same collision rules as the viewer. Pieces mounted 36 in or higher may hang over kitchen and bath fixtures.

## 5. Use your own apartment

Edit the tables at the top of `scripts/make_sample_apartment.py`, then:

```bash
python3 scripts/make_sample_apartment.py
cd web && npm test && npm run dev
```

The script validates that the default furniture fits before writing anything. If `npm test` fails afterwards, the
`geometry.test.js` cases that name specific coordinates (they target the sample apartment) need new numbers for your plan.

## 6. Docker

```bash
docker build -t tiny-flat:local .
docker run --rm -p 8080:8080 -e NODE_ENV=development -v apartment-data:/data tiny-flat:local
```

The image sets `NODE_ENV=production`. In production the server **refuses to start** without `CF_ACCESS_TEAM_DOMAIN` and
`CF_ACCESS_AUD` (it verifies Cloudflare Access JWTs). Run behind Cloudflare Access and set both, or, on a trusted LAN only,
pass `-e NODE_ENV=development` as above (no login).

## 7. Build and publish your own image

The manifest references `ghcr.io/the-mischief-department/tiny-flat:v0.3.4`, which **does not exist until you build it**.

```bash
docker login ghcr.io -u <your-github-user>        # token with write:packages
docker buildx build --platform linux/amd64,linux/arm64 -t ghcr.io/<you>/tiny-flat:v0.1.0 --push .
```

Or fork the repository and push a tag (`git tag v0.1.0 && git push origin v0.1.0`): `.github/workflows/build-image.yml` runs the
tests and pushes `ghcr.io/<owner>/tiny-flat:<tag>`. Make the package public or create a pull secret, then edit `image:` in
`deploy/k8s/apartment.yaml`.

## 8. Deploy to k3s / Kubernetes

```bash
kubectl create namespace apartment
kubectl -n apartment create secret generic apartment-env --from-literal=CF_ACCESS_AUD='<Access application AUD tag>'
kubectl -n apartment create secret generic google-maps-key --from-literal=key='<Maps browser key>'   # optional (window view)
# only if your image is private:
kubectl -n apartment create secret docker-registry ghcr-pull --docker-server=ghcr.io --docker-username=<user> --docker-password=<token with read:packages>
kubectl apply -f deploy/k8s/apartment.yaml
kubectl -n apartment rollout status deploy/apartment
```

Edit before applying: `image:` and `CF_ACCESS_TEAM_DOMAIN` (placeholder `example.cloudflareaccess.com`). The Service is a ClusterIP on
purpose: put your own authenticating ingress or tunnel in front. To run without Cloudflare Access on a trusted network add
`NODE_ENV=development` to the container `env:`. The pod stores its data on a 1 Gi PVC (`local-path`).

## 9. Configuration reference

| Variable | Where | Purpose | Example (placeholder) |
|---|---|---|---|
| `PORT` | server | Listen port (default 8080) | `8080` |
| `DATA_DIR` | server | Where the layout JSON and history are stored | `/data` |
| `WEB_DIR` | server | Directory with the built viewer | `../web/dist` |
| `NODE_ENV` | server | `production` enforces Cloudflare Access | `development` |
| `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` | server | Cloudflare Access verification (required in production) | `yourteam.cloudflareaccess.com` / `REPLACE_ME` |
| `GOOGLE_MAPS_API_KEY` | server | Browser Maps key for the window view (optional) | `REPLACE_ME` |
| `VITE_BUILDING_LAT`, `VITE_BUILDING_LNG` | web build/dev | Where the window view looks (default: a public landmark) | `48.8584` / `2.2945` |

## 10. Troubleshooting

| Symptom | Likely cause |
|---|---|
| "Refusing to start in production" | See step 6: set the Cloudflare variables or use development mode on a trusted LAN. |
| Window view says a key is missing | Set `GOOGLE_MAPS_API_KEY` on the server; the view is optional. |
| `npm test` fails after you changed the apartment | The coordinate-specific cases in `web/src/geometry.test.js` target the sample; adjust them. |
