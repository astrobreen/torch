import json
import logging
from collections import defaultdict

from fastapi import WebSocket

logger = logging.getLogger(__name__)


class ConnectionManager:
    """
    Manages WebSocket connections and per-session symbol subscriptions.

    Session IDs are client-generated UUIDs, allowing the frontend to
    reconnect and restore subscriptions without server-side session storage.
    """

    def __init__(self) -> None:
        self._sockets: dict[str, WebSocket] = {}
        self._subs: dict[str, set[str]] = defaultdict(set)
        self._sym_sessions: dict[str, set[str]] = defaultdict(set)

    async def connect(self, session_id: str, ws: WebSocket) -> None:
        await ws.accept()
        self._sockets[session_id] = ws
        logger.info("WS connected  sid=%s", session_id)

    def disconnect(self, session_id: str) -> None:
        self._sockets.pop(session_id, None)
        for sym in self._subs.pop(session_id, set()):
            self._sym_sessions[sym].discard(session_id)
        logger.info("WS disconnected sid=%s", session_id)

    def subscribe(self, session_id: str, symbols: list[str]) -> None:
        for sym in symbols:
            self._subs[session_id].add(sym)
            self._sym_sessions[sym].add(session_id)

    def unsubscribe(self, session_id: str, symbols: list[str]) -> None:
        for sym in symbols:
            self._subs[session_id].discard(sym)
            self._sym_sessions[sym].discard(session_id)

    def subscribed_symbols(self) -> set[str]:
        return set(self._sym_sessions.keys())

    async def broadcast_quote(self, symbol: str, data: dict) -> None:
        sessions = list(self._sym_sessions.get(symbol, set()))
        dead: list[str] = []
        for sid in sessions:
            ws = self._sockets.get(sid)
            if ws is None:
                dead.append(sid)
                continue
            try:
                await ws.send_text(
                    json.dumps({"type": "quote", "symbol": symbol, "data": data})
                )
            except Exception:
                dead.append(sid)
        for sid in dead:
            self.disconnect(sid)

    async def broadcast_all(self, payload: dict) -> None:
        dead: list[str] = []
        for sid, ws in list(self._sockets.items()):
            try:
                await ws.send_text(json.dumps(payload))
            except Exception:
                dead.append(sid)
        for sid in dead:
            self.disconnect(sid)

    async def send_error(self, session_id: str, message: str) -> None:
        ws = self._sockets.get(session_id)
        if ws:
            try:
                await ws.send_text(json.dumps({"type": "error", "message": message}))
            except Exception:
                pass


manager = ConnectionManager()
