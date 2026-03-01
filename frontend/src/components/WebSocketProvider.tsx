import type { ReactNode } from "react";
import { WebSocketContext, useWebSocketProvider } from "../hooks/useWebSocket";

export function WebSocketProvider({ children }: { children: ReactNode }) {
  const value = useWebSocketProvider();
  return (
    <WebSocketContext.Provider value={value}>
      {children}
    </WebSocketContext.Provider>
  );
}
