import { render, h } from "preact";
import { App } from "./app";
import { defineDashboard } from "./nido-dashboard";
import type { HassObject, PanelInfo } from "./types";
import { loadTheme } from "./core/storage";
import tokens from "./tokens.css?inline";
import styles from "./styles.css?inline";
import { FONT_FACES_CSS } from "./fonts";
import { literalCustomProperties, rewriteColorMix, supportsColorMix } from "./core/css-compat";

const BASE_CSS = `${tokens}\n${styles}`;

let fontsInjected = false;
function ensureFonts() {
  if (fontsInjected || typeof document === "undefined") return;
  if (!document.getElementById("nido-fonts")) {
    const style = document.createElement("style");
    style.id = "nido-fonts";
    style.textContent = FONT_FACES_CSS;
    document.head.appendChild(style);
  }
  fontsInjected = true;
}

class NidoPanel extends HTMLElement {
  private _hass: HassObject | null = null;
  private _narrow = false;
  private _route: { prefix: string; path: string } = { prefix: "", path: "" };
  private _panel: PanelInfo = {};
  private _mountPoint: HTMLDivElement;
  private _style: HTMLStyleElement;

  constructor() {
    super();
    ensureFonts();

    const shadow = this.attachShadow({ mode: "open" });
    this._style = document.createElement("style");
    this._style.textContent = BASE_CSS;
    this._mountPoint = document.createElement("div");
    this._mountPoint.className = "nido-root-mount";
    shadow.append(this._style, this._mountPoint);
  }

  set hass(value: HassObject) {
    this._hass = value;
    this._render();
  }
  get hass(): HassObject | null { return this._hass; }

  set narrow(value: boolean) { this._narrow = value; }
  get narrow(): boolean { return this._narrow; }

  set route(value: { prefix: string; path: string }) { this._route = value; }
  get route() { return this._route; }

  set panel(value: PanelInfo) { this._panel = value; }
  get panel(): PanelInfo { return this._panel; }

  connectedCallback() {
    const { theme, mode } = loadTheme();
    if (!this.hasAttribute("data-theme")) this.setAttribute("data-theme", theme);
    if (!this.hasAttribute("data-mode")) this.setAttribute("data-mode", mode);
    this._applyCompat();
    this._render();
  }
  disconnectedCallback() { render(null, this._mountPoint); }

  applyTheme(theme: string, mode: string) {
    this.setAttribute("data-theme", theme);
    this.setAttribute("data-mode", mode);
    this._applyCompat();
  }

  /* Vieille WebView sans color-mix() : les mélanges sont calculés pour le thème
     affiché, d'où un nouveau calcul à chaque changement de thème ou de mode. */
  private _applyCompat() {
    if (supportsColorMix()) return;
    this._style.textContent = BASE_CSS;
    const computed = getComputedStyle(this);
    const literals = literalCustomProperties(BASE_CSS);
    this._style.textContent = rewriteColorMix(
      BASE_CSS,
      (name) => computed.getPropertyValue(name).trim() || literals.get(name) || null,
    );
  }

  private _render() {
    render(h(App, { hass: this._hass, host: this }), this._mountPoint);
  }
}

if (!customElements.get("nido-panel")) {
  customElements.define("nido-panel", NidoPanel);
}
defineDashboard();

console.info(
  `%c NIDO %c v${__NIDO_VERSION__} `,
  "background:#c75a2a;color:#fff;padding:2px 6px;border-radius:3px 0 0 3px;",
  "background:#1a1410;color:#fff;padding:2px 6px;border-radius:0 3px 3px 0;",
);
