/**
 * WebSocket-Verbindung zum Host mit automatischem Reconnect (Exponential
 * Backoff, 0,5 s → 5 s) und Latenz-Messung per Ping/Pong. Der Host schickt
 * nach jedem (Re)Connect einen vollen Snapshot — der Client hält nie eigenen
 * Wahrheits-State.
 *
 * Reißt das WLAN still ab, meldet der Browser das oft erst nach Minuten.
 * Bleiben mehrere Pings unbeantwortet, verbinden wir deshalb selbst neu.
 */

import {
  WS_PATH,
  parseServerMessage,
  serializeMessage,
  type ClientMessage,
} from '@unableset/shared';
import { selectPlaybackMode, useAppStore } from './store.js';
import { isMessageAllowed } from './editMode.js';
import { reloadIfOutdated } from './buildCheck.js';

const PING_INTERVAL_MS = 2000;
const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 5000;
/** So viele Pings ohne jede Antwort → Verbindung gilt als tot (rund 6 s). */
const MAX_UNANSWERED_PINGS = 3;
/** Ein Verbindungsaufbau ins Leere hängt sonst bis zum TCP-Timeout. */
const CONNECT_TIMEOUT_MS = 5000;

let socket: WebSocket | null = null;
let backoffMs = BACKOFF_MIN_MS;
let pingTimer: number | null = null;
let pingId = 0;
let unansweredPings = 0;

export function send(message: ClientMessage): void {
  // Rehearsal edit mode: only Play/Continue/Stop, note saves and housekeeping
  // leave the client — every jump/cue/structure change is dropped here, so no
  // code path (buttons, shortcuts, canvas scripts) can move Ableton by accident.
  const state = useAppStore.getState();
  if (!isMessageAllowed(selectPlaybackMode(state), message, state.setlists)) {
    console.info('[Bearbeiten] nicht gesendet:', message.type);
    return;
  }
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(serializeMessage(message));
  }
}

function startPinging(): void {
  stopPinging();
  unansweredPings = 0;
  pingTimer = window.setInterval(() => {
    if (unansweredPings >= MAX_UNANSWERED_PINGS) {
      dropConnection();
      return;
    }
    unansweredPings += 1;
    pingId += 1;
    send({ type: 'ping', id: pingId, sentAt: Date.now() });
  }, PING_INTERVAL_MS);
}

function stopPinging(): void {
  if (pingTimer !== null) window.clearInterval(pingTimer);
  pingTimer = null;
}

/** Tote Verbindung aufgeben, ohne auf das `close` des Browsers zu warten. */
function dropConnection(): void {
  const dead = socket;
  if (!dead) return;
  dead.onopen = dead.onmessage = dead.onerror = dead.onclose = null;
  dead.close();
  handleClosed();
}

function handleClosed(): void {
  socket = null;
  stopPinging();
  useAppStore.getState().setConnection('closed');
  const delay = backoffMs;
  backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
  window.setTimeout(connectToHost, delay);
}

export function connectToHost(): void {
  const store = useAppStore.getState();
  store.setConnection('connecting');

  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${WS_PATH}`;
  socket = new WebSocket(url);
  const connectTimer = window.setTimeout(dropConnection, CONNECT_TIMEOUT_MS);

  socket.onopen = () => {
    window.clearTimeout(connectTimer);
    backoffMs = BACKOFF_MIN_MS;
    useAppStore.getState().setConnection('open');
    send({ type: 'hello', deviceName: navigator.userAgent.slice(0, 60) });
    startPinging();
    void reloadIfOutdated();
  };

  socket.onmessage = (event) => {
    unansweredPings = 0;
    const message = parseServerMessage(event.data);
    if (!message) return;
    if (message.type === 'pong') {
      useAppStore.getState().setLatency(Date.now() - message.sentAt);
      return;
    }
    useAppStore.getState().applyServerMessage(message);
  };

  socket.onclose = () => {
    window.clearTimeout(connectTimer);
    handleClosed();
  };

  socket.onerror = () => {
    socket?.close();
  };
}
