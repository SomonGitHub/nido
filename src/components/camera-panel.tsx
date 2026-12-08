import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import Hls from "hls.js/light";
import type { HassObject } from "../types";
import { IconX } from "../icons";
import { loadCameraLiveMap, saveCameraLiveMapping } from "../core/storage";
import { useOverlay } from "../core/use-overlay";
import { liveModes } from "../core/camera-live";

interface CameraPanelProps {
  hass: HassObject;
  entityId: string;
  title: string;
  onClose: () => void;
}

interface StreamResponse {
  url: string;
}

interface RegistryEntry {
  entity_id: string;
  device_id: string | null;
  disabled_by: string | null;
}

function resolveUrl(hass: HassObject, path: string): string {
  if (path.startsWith("http")) return path;
  const base = (hass as { hassUrl?: (p?: string) => string }).hassUrl?.("") ?? "";
  return base.replace(/\/$/, "") + path;
}

function buildProxyUrl(hass: HassObject, entityId: string, kind: "camera_proxy" | "camera_proxy_stream"): string | null {
  const token = hass.states[entityId]?.attributes?.access_token as string | undefined;
  if (!token) return null;
  const base = (hass as { hassUrl?: (p?: string) => string }).hassUrl?.("") ?? "";
  return `${base.replace(/\/$/, "")}/api/${kind}/${entityId}?token=${token}`;
}

async function fetchStreamTypes(hass: HassObject, entityId: string): Promise<string[] | null> {
  try {
    const res = await hass.callWS<{ frontend_stream_types?: string[] }>({
      type: "camera/capabilities",
      entity_id: entityId,
    });
    return Array.isArray(res?.frontend_stream_types) ? res.frontend_stream_types : null;
  } catch {
    return null;
  }
}

const SNAPSHOT_MS = 1000;
const MJPEG_FIRST_FRAME_MS = 8000;

interface WebRTCSession {
  pc: RTCPeerConnection;
  unsubscribe: () => void;
}

interface WebRTCMessage {
  type: "session" | "answer" | "candidate" | "error";
  session_id?: string;
  answer?: string;
  candidate?: { candidate: string; sdpMid?: string; sdpMLineIndex?: number };
  code?: string;
  message?: string;
}

async function startWebRTC(
  hass: HassObject,
  entityId: string,
  video: HTMLVideoElement,
): Promise<WebRTCSession> {
  let config: RTCConfiguration = {
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  };
  try {
    const cfg = await hass.callWS<{ configuration?: RTCConfiguration }>({
      type: "camera/webrtc/get_client_config",
      entity_id: entityId,
    });
    if (cfg?.configuration) config = cfg.configuration;
  } catch {
    /* keep STUN default */
  }

  const pc = new RTCPeerConnection(config);
  try {
    return await negotiate(hass, entityId, video, pc);
  } catch (err) {
    pc.close();
    throw err;
  }
}

async function negotiate(
  hass: HassObject,
  entityId: string,
  video: HTMLVideoElement,
  pc: RTCPeerConnection,
): Promise<WebRTCSession> {
  pc.addTransceiver("audio", { direction: "recvonly" });
  pc.addTransceiver("video", { direction: "recvonly" });
  pc.ontrack = (event) => {
    video.srcObject = event.streams[0];
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  if (pc.iceGatheringState !== "complete") {
    await new Promise<void>((resolve) => {
      const onChange = () => {
        if (pc.iceGatheringState === "complete") {
          pc.removeEventListener("icegatheringstatechange", onChange);
          resolve();
        }
      };
      pc.addEventListener("icegatheringstatechange", onChange);
      setTimeout(() => {
        pc.removeEventListener("icegatheringstatechange", onChange);
        resolve();
      }, 3000);
    });
  }

  const conn = (hass.connection as unknown as {
    subscribeMessage: (
      cb: (msg: WebRTCMessage) => void,
      payload: Record<string, unknown>,
    ) => Promise<() => void>;
  });

  let answered = false;
  let firstError: { code?: string; message?: string } | null = null;

  const unsub = await conn.subscribeMessage(
    (msg: WebRTCMessage) => {
      if (msg.type === "answer" && msg.answer) {
        answered = true;
        pc.setRemoteDescription({ type: "answer", sdp: msg.answer }).catch((err) => {
          console.warn("[Nido] setRemoteDescription failed:", err);
        });
      } else if (msg.type === "candidate" && msg.candidate) {
        pc.addIceCandidate(msg.candidate).catch((err) => {
          console.warn("[Nido] addIceCandidate failed:", err);
        });
      } else if (msg.type === "error") {
        firstError = { code: msg.code, message: msg.message };
        console.warn("[Nido] WebRTC error event:", msg);
      }
    },
    {
      type: "camera/webrtc/offer",
      entity_id: entityId,
      offer: pc.localDescription!.sdp,
    },
  );

  try {
    await new Promise<void>((resolve, reject) => {
      const start = Date.now();
      const id = setInterval(() => {
        if (answered) {
          clearInterval(id);
          resolve();
        } else if (firstError) {
          clearInterval(id);
          reject(firstError);
        } else if (Date.now() - start > 10_000) {
          clearInterval(id);
          reject(new Error("Timeout WebRTC: aucune réponse SDP"));
        }
      }, 100);
    });
  } catch (err) {
    unsub();
    throw err;
  }
  return { pc, unsubscribe: unsub };
}

async function autoPickStreamEntity(hass: HassObject, entityId: string): Promise<string | null> {
  try {
    const registry = await hass.callWS<RegistryEntry[]>({
      type: "config/entity_registry/list",
    });
    const me = registry.find((e) => e && e.entity_id === entityId);
    if (!me?.device_id) return null;
    const siblings = registry.filter(
      (e) =>
        e &&
        typeof e.entity_id === "string" &&
        e.device_id === me.device_id &&
        e.entity_id.startsWith("camera.") &&
        e.entity_id !== entityId &&
        !e.disabled_by &&
        hass.states[e.entity_id],
    );
    const live =
      siblings.find((e) => e.entity_id.includes("live_view")) ||
      siblings.find((e) => e.entity_id.includes("live")) ||
      siblings.find((e) => e.entity_id.includes("stream")) ||
      siblings[0];
    return live?.entity_id ?? null;
  } catch (e) {
    console.warn("[Nido] entity_registry lookup failed:", e);
    return null;
  }
}

export function CameraPanel({ hass, entityId, title, onClose }: CameraPanelProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [streamEntity, setStreamEntity] = useState<string | null>(null);
  const [needsPicker, setNeedsPicker] = useState(false);
  const [pickerSelection, setPickerSelection] = useState<string>("");
  const [mjpegUrl, setMjpegUrl] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState(false);
  const [mjpegReady, setMjpegReady] = useState(false);
  const [snapTick, setSnapTick] = useState(0);

  const cameraOptions = useMemo(() => {
    return Object.keys(hass.states)
      .filter((id) => id.startsWith("camera.") && id !== entityId)
      .sort();
  }, [hass.states, entityId]);

  const overlayRef = useOverlay<HTMLDivElement>(onClose);

  useEffect(() => {
    let cancelled = false;

    async function resolve() {
      const saved = loadCameraLiveMap()[entityId];
      if (saved && hass.states[saved]) {
        if (!cancelled) setStreamEntity(saved);
        return;
      }
      const auto = await autoPickStreamEntity(hass, entityId);
      if (cancelled) return;
      if (auto) {
        setStreamEntity(auto);
      } else {
        setStreamEntity(entityId);
      }
    }
    resolve();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hass != null, entityId]);

  useEffect(() => {
    if (!streamEntity) return;
    let cancelled = false;
    let hls: Hls | null = null;
    let rtc: WebRTCSession | null = null;
    const video = videoRef.current;
    setError(null);
    setLoading(true);
    setNeedsPicker(false);
    setMjpegUrl(null);
    setSnapshot(false);
    setMjpegReady(false);

    function tryMjpeg(): boolean {
      const url = buildProxyUrl(hass, streamEntity!, "camera_proxy_stream");
      if (!url) return false;
      setMjpegUrl(url);
      setLoading(false);
      return true;
    }

    function trySnapshot(): boolean {
      if (!buildProxyUrl(hass, streamEntity!, "camera_proxy")) return false;
      setSnapshot(true);
      setLoading(false);
      return true;
    }

    async function tryHls(): Promise<void> {
      const res = await hass.callWS<StreamResponse>({
        type: "camera/stream",
        entity_id: streamEntity!,
      });
      if (cancelled || !video) return;
      if (!res?.url) throw new Error("aucune URL HLS");
      const url = resolveUrl(hass, res.url);
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = url;
        video.addEventListener("loadedmetadata", () => setLoading(false), { once: true });
        video.addEventListener("error", () => setError("Erreur de lecture"), { once: true });
      } else if (Hls.isSupported()) {
        hls = new Hls({ liveSyncDuration: 1, liveMaxLatencyDuration: 5, lowLatencyMode: true });
        hls.attachMedia(video);
        hls.loadSource(url);
        hls.on(Hls.Events.MANIFEST_PARSED, () => setLoading(false));
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) setError("Erreur de stream");
        });
      } else {
        throw new Error("Lecteur non supporté");
      }
    }

    async function tryWebRtc(): Promise<void> {
      if (!video) throw new Error("video element missing");
      const session = await startWebRTC(hass, streamEntity!, video);
      if (cancelled) {
        session.unsubscribe();
        session.pc.close();
        return;
      }
      rtc = session;
      setLoading(false);
    }

    async function start() {
      const types = await fetchStreamTypes(hass, streamEntity!);
      if (cancelled) return;
      const features = hass.states[streamEntity!]?.attributes?.supported_features as number | undefined;
      let lastErr: unknown = null;
      for (const mode of liveModes(types, features)) {
        if (mode === "mjpeg" && tryMjpeg()) return;
        if (mode === "snapshot" && trySnapshot()) return;
        if (mode !== "hls" && mode !== "webrtc") continue;
        try {
          await (mode === "hls" ? tryHls() : tryWebRtc());
          return;
        } catch (err) {
          if (cancelled) return;
          console.warn(`[Nido] live ${mode} failed:`, err);
          lastErr = err;
        }
      }
      const err = lastErr as { message?: string; code?: string } | null;
      setError(`Live indisponible : ${err?.message || err?.code || "caméra sans image"}`);
      setNeedsPicker(true);
      setLoading(false);
    }
    start();

    return () => {
      cancelled = true;
      if (hls) hls.destroy();
      if (rtc) {
        try { rtc.unsubscribe(); } catch { /* ignore */ }
        try { rtc.pc.close(); } catch { /* ignore */ }
      }
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.srcObject = null;
        video.load();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hass != null, streamEntity]);

  useEffect(() => {
    if (!mjpegUrl || mjpegReady) return;
    const id = window.setTimeout(() => {
      console.warn("[Nido] MJPEG sent no frame, falling back to snapshots");
      setMjpegUrl(null);
      setSnapshot(true);
    }, MJPEG_FIRST_FRAME_MS);
    return () => window.clearTimeout(id);
  }, [mjpegUrl, mjpegReady]);

  const polling = snapshot || (mjpegUrl != null && !mjpegReady);

  useEffect(() => {
    if (!polling) return;
    const id = window.setInterval(() => setSnapTick((t) => t + 1), SNAPSHOT_MS);
    return () => window.clearInterval(id);
  }, [polling]);

  const snapshotBase = polling && streamEntity ? buildProxyUrl(hass, streamEntity, "camera_proxy") : null;
  const snapshotUrl = snapshotBase ? `${snapshotBase}&_=${snapTick}` : null;

  function handlePickerSubmit() {
    if (!pickerSelection) return;
    saveCameraLiveMapping(entityId, pickerSelection);
    setStreamEntity(pickerSelection);
  }

  return (
    <div class="nido-camera-panel" onClick={onClose}>
      <div class="nido-camera-panel__backdrop" />
      <div
        ref={overlayRef}
        class="nido-camera-panel__content"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="nido-camera-panel__header">
          <h2>{title}</h2>
          <button
            type="button"
            class="nido-camera-panel__close"
            onClick={onClose}
            aria-label="Fermer"
          >
            <IconX size={20} />
          </button>
        </div>
        <div class="nido-camera-panel__body">
          {snapshotUrl && (
            <SnapshotImage
              src={snapshotUrl}
              alt={title}
              onFail={() => {
                if (!snapshot) return;
                setSnapshot(false);
                setError("Live indisponible : la caméra ne renvoie pas d'image");
                setNeedsPicker(true);
              }}
            />
          )}
          {mjpegUrl && (
            <img
              class="nido-camera-panel__video"
              src={mjpegUrl}
              alt={title}
              style={mjpegReady ? undefined : { position: "absolute", inset: 0, opacity: 0 }}
              onLoad={() => setMjpegReady(true)}
              onError={() => {
                console.warn("[Nido] MJPEG failed, falling back to snapshots");
                setMjpegUrl(null);
                setSnapshot(true);
              }}
            />
          )}
          <video
            ref={videoRef}
            class="nido-camera-panel__video"
            style={snapshot || mjpegUrl ? { display: "none" } : undefined}
            autoplay
            playsInline
            muted
            controls
          />
          {loading && !error && (
            <div class="nido-camera-panel__overlay">Chargement du live…</div>
          )}
          {error && !needsPicker && (
            <div class="nido-camera-panel__overlay nido-camera-panel__overlay--error">{error}</div>
          )}
        </div>
        {needsPicker && (
          <div class="nido-camera-panel__picker">
            <p class="nido-camera-panel__picker-msg">{error}</p>
            <p class="nido-camera-panel__picker-hint">
              Sélectionne l'entité caméra à utiliser pour le live de cette card :
            </p>
            <div class="nido-camera-panel__picker-row">
              <select
                class="nido-camera-panel__picker-select"
                value={pickerSelection}
                onChange={(e) => setPickerSelection((e.target as HTMLSelectElement).value)}
              >
                <option value="">— Choisir une entité —</option>
                {cameraOptions.map((id) => (
                  <option value={id}>
                    {hass.states[id]?.attributes?.friendly_name ?? id} ({id})
                  </option>
                ))}
              </select>
              <button
                type="button"
                class="nido-camera-panel__picker-save"
                disabled={!pickerSelection}
                onClick={handlePickerSubmit}
              >
                Sauvegarder & lancer
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SnapshotImage({ src, alt, onFail }: { src: string; alt: string; onFail: () => void }) {
  const [shown, setShown] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  return (
    <>
      {shown && <img class="nido-camera-panel__video" src={shown} alt={alt} />}
      <img
        key={src}
        src={src}
        alt=""
        aria-hidden="true"
        style={{ display: "none" }}
        onLoad={() => {
          setShown(src);
          setFailures(0);
        }}
        onError={() => {
          const n = failures + 1;
          setFailures(n);
          if (!shown && n >= 3) onFail();
        }}
      />
    </>
  );
}
