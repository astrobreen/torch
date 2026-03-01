# 炬火 (Torch)

Production-ready Chinese equity market tracker.

**Coverage:** SSE A/B-shares · SZSE A/B-shares · HKEX H-shares · ETFs · Major indices
**Data source:** AKShare (free, no API key) — wraps Eastmoney & Sina Finance
**Refresh:** 5-second WebSocket streaming during market hours

---

## Architecture

```
React + Vite ──(WS/HTTP)──► FastAPI ──► AKShare (Eastmoney/Sina)
                                   ├──► Redis  (price cache 5s)
                                   └──► PostgreSQL (watchlists, alerts, OHLCV)
```

Market hours (CST / UTC+8):
- **A-shares (SSE/SZSE):** Mon–Fri 09:30–11:30 and 13:00–15:00
- **HKEX:** Mon–Fri 09:30–12:00 and 13:00–16:00

---

## Quick Start (Local with uv)

### Prerequisites
- Python 3.12+, Node 20+, PostgreSQL 15+, Redis 7+
- [uv](https://docs.astral.sh/uv/getting-started/installation/) installed

### 1. Clone and configure

```bash
git clone <repo>
cd torch
cp .env.example .env
# Edit .env — at minimum set DATABASE_URL and REDIS_URL
```

### 2. Backend

```bash
cd backend

# Install dependencies
uv sync

# Run database migrations
uv run alembic upgrade head

# Start the API server
uv run uvicorn app.main:app --reload --port 8000
```

The API is now at http://localhost:8000
Interactive docs: http://localhost:8000/api/docs

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173

---

## Quick Start (Docker Compose)

```bash
cp .env.example .env
docker compose up --build
```

Services:
- Frontend: http://localhost:5173
- Backend API: http://localhost:8000/api/docs
- PostgreSQL: localhost:5432
- Redis: localhost:6379

The backend container automatically runs `alembic upgrade head` on startup.

---

## Environment Variables

Copy `.env.example` to `.env` and fill in values before running anything.

| Variable | Default | Description |
|---|---|---|
| `SECRET_KEY` | — | 32+ char random secret — generate with `python3 -c "import secrets; print(secrets.token_hex(32))"` |
| `POSTGRES_PASSWORD` | — | Password for the PostgreSQL database (used by prod compose) |
| `DATABASE_URL` | set by compose | Async PostgreSQL URL (overridden automatically in Docker) |
| `REDIS_URL` | set by compose | Redis connection (overridden automatically in Docker) |
| `DEBUG` | `false` | Enable SQL echo + verbose logging |
| `PRICE_POLL_INTERVAL` | `5` | Price refresh interval in seconds (min 3) |
| `PRICE_CACHE_TTL` | `5` | Redis TTL for price data |
| `OHLCV_CACHE_TTL` | `3600` | Redis TTL for OHLCV data |
| `SEARCH_CACHE_TTL` | `300` | Redis TTL for search results |
| `SMTP_HOST` | `smtp.gmail.com` | SMTP host for alerts |
| `SMTP_PORT` | `587` | SMTP port |
| `SMTP_USER` | — | SMTP username |
| `SMTP_PASSWORD` | — | SMTP password (app password for Gmail) |
| `ALERT_FROM_EMAIL` | — | Sender address for alert emails |

---

## API Reference

### Stocks

```
GET  /api/v1/stocks/search?q={query}&market={SSE|SZSE|HKEX}
GET  /api/v1/stocks/market-status
GET  /api/v1/stocks/{symbol}/quote?market={market}
GET  /api/v1/stocks/{symbol}/bidask?market={SSE|SZSE}
GET  /api/v1/stocks/{symbol}/ohlcv?market={market}&timeframe={1m|1d}&days={n}
GET  /api/v1/stocks/{symbol}/indicators?market={market}&timeframe={1m|1d}&sma=20,60&ema=12,26&rsi_period=14
```

### Watchlists

```
GET    /api/v1/watchlists/?user_id={id}
POST   /api/v1/watchlists/              body: {name, user_id}
GET    /api/v1/watchlists/{id}
DELETE /api/v1/watchlists/{id}
POST   /api/v1/watchlists/{id}/items    body: {symbol, market, display_name?}
DELETE /api/v1/watchlists/{id}/items/{symbol}
```

### Alerts

```
GET    /api/v1/alerts/?symbol={sym}&triggered={bool}
POST   /api/v1/alerts/    body: {symbol, market, alert_type, threshold, email}
DELETE /api/v1/alerts/{id}
```

### WebSocket

Connect to `ws://localhost:8000/ws/{session_id}` (UUID required).

**Subscribe:**
```json
{"action": "subscribe", "symbols": ["600519", "000001"]}
```

**Unsubscribe:**
```json
{"action": "unsubscribe", "symbols": ["600519"]}
```

**Server pushes:**
```json
{"type": "quote", "symbol": "600519", "data": { ...Quote }}
{"type": "market_status", "data": { "sse": true, "szse": true, "hkex": false }}
{"type": "error", "message": "..."}
```

---

## Running Tests

```bash
cd backend

# Unit tests (no DB/Redis required for indicators + detect_market)
uv run pytest tests/test_indicators.py tests/test_market_data.py -v

# Integration tests (requires test DB)
# Create torch_test DB first:
# createdb torch_test
uv run pytest -v --cov=app
```

---

## Symbol Formats

| Market | Format | Example |
|---|---|---|
| SSE A-share | 6-digit, prefix 60/68 | `600519` (Moutai) |
| SZSE A-share | 6-digit, prefix 00/30 | `000858` (Wuliangye) |
| SZSE ChiNext | 6-digit, prefix 30 | `300750` (CATL) |
| HKEX | 5-digit | `00700` (Tencent) |
| Index | 6-digit code | `000300` (CSI 300) |

---

## Production Deployment (Oracle Cloud Always Free)

The production stack runs entirely on a single Oracle Cloud Ampere A1 VM (4 vCPU / 24 GB RAM — permanently free).

### Infrastructure setup (one-time)

1. Sign up at [cloud.oracle.com](https://cloud.oracle.com) → Start for free
2. Create a **VM.Standard.A1.Flex** instance: 4 OCPUs, 24 GB RAM, Ubuntu 22.04 (ARM)
3. In Oracle Console → Networking → Security List, add ingress rules for TCP ports 80 and 443
4. SSH into the VM and open the OS firewall:

```bash
sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

5. Install Docker:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker ubuntu && newgrp docker
```

### Deploy

```bash
git clone https://github.com/YOUR_USERNAME/torch.git
cd torch

cp .env.example .env
# Edit .env — set SECRET_KEY and POSTGRES_PASSWORD to real random values
nano .env

docker compose -f docker-compose.prod.yml up -d --build
```

The app is now live at `http://YOUR_VM_PUBLIC_IP`. All services restart automatically on VM reboot.

### Update

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

### HTTPS (optional)

Point a domain at your VM's IP, then:

```bash
sudo apt install certbot python3-certbot-nginx -y
sudo certbot --nginx -d yourdomain.com
```

### Scaling Notes

- The backend is stateless except for in-memory WebSocket state. For multi-instance, replace `ConnectionManager` with Redis pub/sub.
- AKShare rate limits are soft (Eastmoney/Sina CDN). The 5-second poll interval is well within safe limits. Reduce to 10s if you see 429 responses.
- For high-frequency data (>100 concurrent users, sub-second updates), integrate a paid provider (Tushare Pro, Wind, or Bloomberg B-PIPE).

---

## Data Provider Notes

**AKShare limitations on free tier:**
- No Level 2 order book (best-effort bid/ask via `stock_bid_ask_em`)
- HK minute data falls back to daily
- 1-minute data for A-shares covers the current trading day only
- Historical data: 10+ years daily OHLCV available
- No dividends-adjusted data for intraday (daily uses `qfq` forward-adjusted)

**If AKShare source changes:** The library is community-maintained. Pin a specific version in `pyproject.toml` (`akshare==x.y.z`). Monitor the [AKShare changelog](https://akshare.akfamily.xyz/).
