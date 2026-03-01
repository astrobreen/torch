import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { WsMessage } from "../types";

const SESSION_ID_KEY = "yw_session_id";

function getOrCreateSessionId(): string {
  let id = sessionStorage.getItem(SESSION_ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(SESSION_ID_KEY, id);
  }
  return id;
}

export interface WebSocketContextValue {
  connected: boolean;
  subscribe: (symbols: string[]) => void;
  unsubscribe: (symbols: string[]) => void;
  onMessage: (handler: (msg: WsMessage) => void) => () => void;
}

export const WebSocketContext = createContext<WebSocketContextValue | null>(null);

export function useWebSocket(): WebSocketContextValue {
  const ctx = useContext(WebSocketContext);
  if (!ctx) throw new Error("useWebSocket must be used inside <WebSocketProvider>");
  return ctx;
}

/** Call once at the app root to create a single shared WebSocket per tab. */
export function useWebSocketProvider(): WebSocketContextValue {
  const sessionId = getOrCreateSessionId();
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const handlersRef = useRef<Set<(msg: WsMessage) => void>>(new Set());
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSubscriptions = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  const send = useCallback((payload: object) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const connect = useCallback(() => {
    if (!mountedRef.current) return;
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${protocol}://${window.location.host}/ws/${sessionId}`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      const syms = Array.from(pendingSubscriptions.current);
      if (syms.length > 0) {
        ws.send(JSON.stringify({ action: "subscribe", symbols: syms }));
      }
    };

    ws.onmessage = (event: MessageEvent) => {
      try {
        const msg = JSON.parse(event.data as string) as WsMessage;
        handlersRef.current.forEach((h) => h(msg));
      } catch {
        // ignore parse errors
      }
    };

    ws.onclose = () => {
      setConnected(false);
      // Only reconnect if this WS is still the current one (avoid stale reconnects from StrictMode cleanup)
      if (mountedRef.current && wsRef.current === ws) {
        reconnectTimer.current = setTimeout(connect, 3000);
      }
    };

    ws.onerror = () => ws.close();
  }, [sessionId]);

  useEffect(() => {
    mountedRef.current = true;
    connect();
    return () => {
      mountedRef.current = false;
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
    };
  }, [connect]);

  const subscribe = useCallback(
    (symbols: string[]) => {
      symbols.forEach((s) => pendingSubscriptions.current.add(s));
      send({ action: "subscribe", symbols });
    },
    [send]
  );

  const unsubscribe = useCallback(
    (symbols: string[]) => {
      symbols.forEach((s) => pendingSubscriptions.current.delete(s));
      send({ action: "unsubscribe", symbols });
    },
    [send]
  );

  const onMessage = useCallback((handler: (msg: WsMessage) => void) => {
    handlersRef.current.add(handler);
    return () => {
      handlersRef.current.delete(handler);
    };
  }, []);

  return { connected, subscribe, unsubscribe, onMessage };
}
