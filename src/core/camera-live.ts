export type LiveMode = "hls" | "webrtc" | "mjpeg" | "snapshot";

const STREAM_FEATURE = 2;

export function liveModes(
  frontendStreamTypes: readonly string[] | null,
  supportedFeatures: number | undefined,
): LiveMode[] {
  const modes: LiveMode[] = [];
  if (frontendStreamTypes) {
    if (frontendStreamTypes.includes("hls")) modes.push("hls");
    if (frontendStreamTypes.includes("web_rtc")) modes.push("webrtc");
  } else if (((supportedFeatures ?? 0) & STREAM_FEATURE) !== 0) {
    modes.push("hls", "webrtc");
  }
  modes.push("mjpeg", "snapshot");
  return modes;
}
