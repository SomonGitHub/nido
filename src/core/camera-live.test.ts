import { describe, expect, it } from "vitest";
import { liveModes } from "./camera-live";

describe("liveModes", () => {
  it("caméra MJPEG seule (imprimante 3D) : pas de HLS ni de WebRTC", () => {
    expect(liveModes([], 0)).toEqual(["mjpeg", "snapshot"]);
    expect(liveModes(null, 0)).toEqual(["mjpeg", "snapshot"]);
  });

  it("suit les types annoncés par HA", () => {
    expect(liveModes(["web_rtc"], 2)).toEqual(["webrtc", "mjpeg", "snapshot"]);
    expect(liveModes(["hls", "web_rtc"], 2)).toEqual(["hls", "webrtc", "mjpeg", "snapshot"]);
  });

  it("sans camera/capabilities (vieux HA) : se fie à la fonction STREAM", () => {
    expect(liveModes(null, 2)).toEqual(["hls", "webrtc", "mjpeg", "snapshot"]);
    expect(liveModes(null, undefined)).toEqual(["mjpeg", "snapshot"]);
  });
});
