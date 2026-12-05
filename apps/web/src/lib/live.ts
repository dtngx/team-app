/**
 * Live-Aktualisierung: eine WebSocket-Verbindung für alle Abos.
 * Der Server meldet nur „hat sich geändert“; die Oberfläche lädt dann neu.
 */
type Listener = (msg: { topic: string; type: string; by: string }) => void;

const listeners = new Map<string, Set<Listener>>();
let socket: WebSocket | null = null;
let retry = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function send(msg: object) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}

function connect() {
  if (socket || !listeners.size) return;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/events`;
  const ws = new WebSocket(url);
  socket = ws;
  ws.onopen = () => {
    const reconnect = retry > 0;
    retry = 0;
    for (const topic of listeners.keys()) send({ type: 'sub', id: topic });
    // Nach Verbindungsabbruch: alles einmal neu laden, falls etwas verpasst wurde.
    if (reconnect) {
      for (const [topic, set] of listeners)
        set.forEach((l) => l({ topic, type: 'changed', by: '' }));
    }
  };
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(String(e.data)) as { topic: string; type: string; by: string };
      listeners.get(msg.topic)?.forEach((l) => l(msg));
    } catch {
      /* ignorieren */
    }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    if (!listeners.size) return;
    retry++;
    clearTimeout(timer);
    timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(retry, 5)));
  };
}

export function subscribe(topic: string, listener: Listener) {
  let set = listeners.get(topic);
  if (!set) {
    set = new Set();
    listeners.set(topic, set);
    send({ type: 'sub', id: topic });
  }
  set.add(listener);
  connect();
  return () => {
    set.delete(listener);
    if (set.size) return;
    listeners.delete(topic);
    send({ type: 'unsub', id: topic });
    if (!listeners.size) {
      clearTimeout(timer);
      socket?.close();
      socket = null;
    }
  };
}
