"use client";

// Talk: a spoken conversation with the UVL Staff voice agent, for someone
// already signed in (no PIN). The server (POST /api/voice/start) opens a
// 30-minute app session and gets a one-time signed URL; the session token goes
// to the agent as a secret dynamic variable, so its tools act as this person.
// Ends on Stop, after 5 minutes of silence, or when this screen goes away
// (signing out included). Nothing is kept after it ends.

import { ConversationProvider, useConversation } from "@elevenlabs/react";
import { useEffect, useRef, useState } from "react";
import { micProblem, TALK_SILENCE_MS } from "@/lib/voice/talk";

/** How long Android needs after the microphone opens (the voice library's own default). */
const ANDROID_SOUND_MS = 3000;

type Line = { id: string; who: "you" | "agent"; text: string; fromRecords: boolean };

export default function VoiceTalk() {
  return (
    <ConversationProvider>
      <Talk />
    </ConversationProvider>
  );
}

function Talk() {
  const [lines, setLines] = useState<Line[]>([]);
  const [problem, setProblem] = useState("");
  const [starting, setStarting] = useState(false);
  const [ended, setEnded] = useState(false);
  const lastHeard = useRef(0);
  const askPending = useRef(false);

  const convo = useConversation({
    onMessage: ({ message, role, event_id }) => {
      const text = message.trim();
      if (!text) return;
      lastHeard.current = Date.now();
      const who = role === "user" ? "you" : "agent";
      const fromRecords = who === "agent" && askPending.current;
      if (fromRecords) askPending.current = false;
      setLines((ls) => [...ls, { id: `${event_id}-${ls.length}`, who, text, fromRecords }]);
    },
    onAgentToolResponse: (r) => {
      lastHeard.current = Date.now();
      if (r.tool_name === "ask" && !r.is_error) askPending.current = true;
    },
    onModeChange: () => {
      lastHeard.current = Date.now();
    },
    onDisconnect: (d) => {
      setEnded(true);
      if (d.reason === "error") setProblem("The voice connection dropped. Tap Talk to start again.");
    },
    onError: (message, context) => {
      console.error("Talk:", message);
      const name = context && typeof context === "object" && "name" in context ? String(context.name) : "";
      if (/^(NotAllowed|Security|NotFound|Overconstrained|NotReadable)Error$/.test(name)) setProblem(micProblem(context));
      else setProblem((p) => p || "Talk couldn't connect. Tap Talk to try again.");
    },
  });
  const { status, isSpeaking, endSession } = convo;
  const live = status === "connected" || status === "connecting";

  // End after 5 minutes with nothing said by either side.
  useEffect(() => {
    if (status !== "connected") return;
    const t = setInterval(() => {
      if (Date.now() - lastHeard.current > TALK_SILENCE_MS) {
        setProblem("Talk ended after 5 minutes of quiet. Tap Talk to start again.");
        endSession();
      }
    }, 15_000);
    return () => clearInterval(t);
  }, [status, endSession]);

  // Leaving the screen (or signing out) ends the call.
  const endRef = useRef(endSession);
  useEffect(() => {
    endRef.current = endSession;
  });
  useEffect(() => () => endRef.current(), []);

  // Wake the server up while Ask is open, so the tap doesn't wait for it.
  useEffect(() => {
    fetch("/api/voice/start", { method: "GET" }).catch(() => {});
  }, []);

  // Android only: the microphone opened at the tap (see start), kept open
  // until the call connects or fails, then let go.
  const earlyMic = useRef<MediaStream | null>(null);
  const releaseEarlyMic = () => {
    earlyMic.current?.getTracks().forEach((t) => t.stop());
    earlyMic.current = null;
  };
  useEffect(() => {
    if (status === "connected" || status === "disconnected") releaseEarlyMic();
  }, [status]);
  useEffect(() => releaseEarlyMic, []);

  async function start() {
    if (starting || live) return;
    setProblem("");
    setStarting(true);
    try {
      // The voice library asks for the microphone itself, inside startSession,
      // and keeps it open while it sets up sound. Opening and closing it here
      // first (as the 12/14 first version did) left iPhones silent: the agent
      // answered, but nothing played. A blocked microphone comes back through
      // onError with a plain message.
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem("This browser can't use a microphone here. Try Safari or Chrome.");
        return;
      }

      // Android phones need about 3 seconds after the microphone opens to
      // switch their sound over, and the voice library waits that long. Here
      // the microphone opens at the tap, at the same time as the server step,
      // and stays open (closing it early is what silenced iPhones), so that
      // wait overlaps the server instead of coming after it.
      const android = /android/i.test(navigator.userAgent);
      const micOpened = android
        ? navigator.mediaDevices.getUserMedia({ audio: true }).then(
            (stream) => {
              earlyMic.current = stream;
              return { at: Date.now() };
            },
            (e: unknown) => ({ error: e }),
          )
        : null;

      let data: { ok?: boolean; message?: string; signed_url?: string; session_token?: string; first_name?: string } = {};
      try {
        const res = await fetch("/api/voice/start", { method: "POST" });
        data = await res.json().catch(() => ({}));
      } catch {
        releaseEarlyMic();
        setProblem("No connection. Try again when you have signal.");
        return;
      }
      if (!data.ok || !data.signed_url || !data.session_token) {
        await micOpened;
        releaseEarlyMic();
        setProblem(data.message || "Talk couldn't start. Try again.");
        return;
      }
      const mic = micOpened ? await micOpened : null;
      if (mic && "error" in mic) {
        setProblem(micProblem(mic.error));
        return;
      }
      // If the library thinks this is Android but the check above didn't, it keeps its full wait.
      const androidWait = mic ? Math.max(0, ANDROID_SOUND_MS - (Date.now() - mic.at)) : ANDROID_SOUND_MS;

      setLines([]);
      setEnded(false);
      askPending.current = false;
      lastHeard.current = Date.now();
      const name = data.first_name ?? "";
      convo.startSession({
        signedUrl: data.signed_url,
        connectionDelay: { default: 0, android: androidWait },
        dynamicVariables: {
          channel: "app",
          staff_name: name,
          staff_greeting: name ? `Hi ${name}. What do you need?` : "Hi. What do you need?",
          secret__session_token: data.session_token,
        },
      });
    } finally {
      setStarting(false);
    }
  }

  const label = starting || status === "connecting"
    ? "Connecting…"
    : status === "connected"
      ? isSpeaking
        ? "Talking…"
        : "Listening…"
      : "Talk";

  return (
    <div className="card">
      <h2>Talk it through</h2>
      <p className="muted mb-2">
        Have a spoken conversation: ask questions or give an order, the same as the staff phone line. Orders save as drafts for Kathy to review.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className={`btn min-h-[64px] flex-1 text-[1.2rem] ${live ? "" : "ghost"}`}
          onClick={start}
          disabled={starting || live}
          aria-live="polite"
        >
          <span aria-hidden="true">{status === "connected" ? (isSpeaking ? "🔊" : "🎙️") : "📞"}</span> {label}
        </button>
        {(live || starting) && (
          <button type="button" className="btn danger min-h-[64px] px-5 text-[1.1rem]" onClick={() => endSession()}>
            Stop
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className="note bad mt-2 text-[1.02rem]">
          {problem}
        </p>
      )}
      {status === "connected" && (
        <p className="small muted mt-2">Can&apos;t hear it? Turn the volume up, and check the phone isn&apos;t on silent.</p>
      )}
      {ended && !problem && lines.length > 0 && <p className="small muted mt-2">Talk ended.</p>}

      {lines.length > 0 && (
        <ol className="mt-3 grid gap-2" aria-label="What was said">
          {lines.map((l) => (
            <li key={l.id} className={l.who === "you" ? "text-[1.05rem]" : "text-[1.05rem] font-medium"}>
              <span className="small muted">{l.who === "you" ? "You: " : "Assistant: "}</span>
              {l.text}
              {l.fromRecords && (
                <span className="small muted block">From the app&apos;s records. For the details, type the same question into Ask.</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
