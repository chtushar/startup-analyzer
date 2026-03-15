# Startup Analyzer

AI-powered startup intelligence system that analyzes websites and prints thermal receipt reports. Built for festival booths and trade shows.

An AI agent takes a screenshot of any startup website via Cloudflare Browser Rendering, analyzes it with Gemini 2.5 Flash, and produces a structured report — rendered as an SVG and printed on a 58mm Bluetooth thermal printer (MPT-II).

## Architecture

```
POST /analyze { url }
  → Cloudflare Browser Rendering (screenshot)
  → Gemini 2.5 Flash (analysis via OpenAI Agents SDK)
  → Zod-validated structured report
  → SVG render (Eta template) → saved to exports/
  → ESC/POS text commands → BLE thermal printer
```

## Setup

```bash
pnpm install
```

### Environment variables

Create a `.env` file:

```
OPENROUTER_API_KEY=your_openrouter_key
CF_ACCOUNT_ID=your_cloudflare_account_id
CF_API_TOKEN=your_cloudflare_api_token
```

### Build the BLE printer helper

Requires Go 1.23+:

```bash
cd tools/bleprint
go build -o ../../bin/bleprint .
```

## Running

### 1. Start the printer daemon

The printer daemon maintains a persistent BLE connection to the MPT-II thermal printer. Start it before the server:

```bash
./bin/bleprint daemon
```

You should see:

```
bleprint daemon starting...
connect attempt 1/3: scanning...
found, connecting...
connected and ready
listening on /tmp/bleprint.sock
```

> **Tip:** If the daemon can't connect, toggle Bluetooth: `blueutil --power 0 && sleep 2 && blueutil --power 1`, then retry.

### 2. Start the server

```bash
pnpm dev
```

## API

### `POST /analyze`

Streams a full startup analysis via SSE.

```bash
curl -N -X POST http://localhost:3000/analyze \
  -H "Content-Type: application/json" \
  -d '{"url": "https://stripe.com"}'
```

SSE events: `status`, `delta`, `report`, `saved`, `printed` / `print_error`, `complete`

### `POST /print`

Print a report directly.

```bash
curl -X POST http://localhost:3000/print \
  -H "Content-Type: application/json" \
  -d '{"report": { ... }}'
```

### `GET /printer/status`

Check if the printer daemon is reachable.

### `GET /health`

Health check.

## Project Structure

```
src/
  index.ts       — Hono HTTP server, SSE streaming, API routes
  agent.ts       — OpenAI Agents SDK agent with Cloudflare snapshot tool
  schema.ts      — Zod schemas for structured report validation
  render.ts      — SVG report rendering with Eta templates
  printer.ts     — ESC/POS text formatter, sends to bleprint daemon
  template/      — Eta SVG templates (full + lite)
tools/bleprint/  — Go BLE daemon that holds printer connection
bin/bleprint     — Compiled Go binary (daemon + client)
exports/         — Generated SVG reports
```

## Stack

- **Hono** — HTTP server with SSE streaming
- **OpenAI Agents SDK** — Multi-step agent with tool use
- **Gemini 2.5 Flash** via OpenRouter — Vision + analysis
- **Cloudflare Browser Rendering** — Website screenshots
- **Zod** — LLM output validation
- **Eta** — SVG template engine
- **Go + tinygo/bluetooth** — BLE printer communication
- **LLMOps SDK** — Tracing and observability
