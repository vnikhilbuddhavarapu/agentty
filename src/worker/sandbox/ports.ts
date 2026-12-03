/** The part of `ctx.container` the sandbox uses; tests supply a fake. */
export type ContainerPort = Pick<
  Container,
  | "running"
  | "images"
  | "start"
  | "monitor"
  | "setInactivityTimeout"
  | "exec"
  | "interceptAllOutboundHttp"
  | "interceptOutboundHttps"
  | "snapshotContainer"
  | "destroy"
>;

/** The part of a server WebSocket the terminal bridge uses. */
export interface TerminalSocket {
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code: number, reason: string): void;
  onMessage(listener: (data: string | ArrayBuffer) => void): void;
  onClose(listener: () => void): void;
}

export function wrapWebSocket(ws: WebSocket): TerminalSocket {
  return {
    send(data) {
      ws.send(data);
    },
    close(code, reason) {
      ws.close(code, reason);
    },
    onMessage(listener) {
      ws.addEventListener("message", (event) => {
        const data: unknown = event.data;
        if (typeof data === "string" || data instanceof ArrayBuffer) {
          listener(data);
        }
      });
    },
    onClose(listener) {
      ws.addEventListener("close", listener);
      ws.addEventListener("error", listener);
    },
  };
}
