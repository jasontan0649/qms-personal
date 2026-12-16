export type QueueLiveStatus = "connecting" | "connected" | "reconnecting";

type QueueLiveMessage = {
  type?: string;
};

export function connectToQueueLive(options: {
  onQueueChange: () => void;
  onStatusChange?: (status: QueueLiveStatus) => void;
}): () => void {
  let socket: WebSocket | null = null;
  let retryTimer: number | undefined;
  let retryDelay = 1000;
  let hasConnected = false;
  let stopped = false;

  const setStatus = (status: QueueLiveStatus) => options.onStatusChange?.(status);

  const connect = () => {
    if (stopped) return;

    setStatus(hasConnected ? "reconnecting" : "connecting");
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const currentSocket = new WebSocket(`${protocol}//${window.location.host}/api/live`);
    socket = currentSocket;

    currentSocket.addEventListener("open", () => {
      if (stopped) return;
      hasConnected = true;
      retryDelay = 1000;
      setStatus("connected");
      options.onQueueChange();
    });

    currentSocket.addEventListener("message", (event) => {
      try {
        const message = JSON.parse(String(event.data)) as QueueLiveMessage;
        if (message.type === "queue.changed") options.onQueueChange();
      } catch {
        // Ignore malformed or unrelated live messages.
      }
    });

    currentSocket.addEventListener("close", () => {
      if (stopped) return;
      setStatus("reconnecting");
      const delay = retryDelay;
      retryDelay = Math.min(retryDelay * 2, 30_000);
      retryTimer = window.setTimeout(connect, delay);
    });

    currentSocket.addEventListener("error", () => currentSocket.close());
  };

  connect();

  return () => {
    stopped = true;
    if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    socket?.close(1000, "Queue live connection closed");
  };
}
