import type { HassObject } from "./types";

/* Installation sans YAML : la stratégie produit un tableau de bord d'une seule vue,
   qui contient une seule carte, qui contient <nido-panel>. */

export const STRATEGY_TYPE = "nido";
const CARD_TAG = "nido-card";
const STRATEGY_TAG = `ll-strategy-dashboard-${STRATEGY_TYPE}`;

interface CustomStrategy {
  type: string;
  strategyType: "dashboard";
  name: string;
  description: string;
  documentationURL: string;
}

type PanelElement = HTMLElement & { hass: HassObject };

export function dashboardConfig() {
  return {
    title: "Nido",
    views: [{ title: "Nido", path: "nido", type: "panel", cards: [{ type: `custom:${CARD_TAG}` }] }],
  };
}

export function registerStrategy(list: CustomStrategy[]): CustomStrategy[] {
  if (!list.some((s) => s.type === STRATEGY_TYPE)) {
    list.push({
      type: STRATEGY_TYPE,
      strategyType: "dashboard",
      name: "Nido",
      description: "Dashboard familial : favoris, pièces, plan de la maison",
      documentationURL: "https://github.com/SomonGitHub/nido",
    });
  }
  return list;
}

/* La vue laisse en haut la place de la barre de HA : la carte remonte d'autant.
   L'interligne de 1,6 des tableaux de bord HA est annulé : Nido en hériterait. */
const CARD_CSS = `
:host { display: block; line-height: normal; }
:host([data-fullscreen]) {
  margin-top: calc(-1 * (var(--header-height, 56px) + var(--view-container-padding-top, 0px)));
}
`;

function findHaHeader(from: Node): HTMLElement | null {
  let root = from.getRootNode();
  while (root instanceof ShadowRoot) {
    if (root.host.localName === "hui-root") return root.querySelector<HTMLElement>(".header");
    root = root.host.getRootNode();
  }
  return null;
}

export function defineDashboard() {
  if (!customElements.get(CARD_TAG)) {
    customElements.define(CARD_TAG, class extends HTMLElement {
      private _panel = document.createElement("nido-panel") as PanelElement;
      private _header: HTMLElement | null = null;
      private _editing = false;

      constructor() {
        super();
        const style = document.createElement("style");
        style.textContent = CARD_CSS;
        this.attachShadow({ mode: "open" }).append(style, this._panel);
      }

      setConfig() {}
      getCardSize() { return 12; }
      set hass(value: HassObject) { this._panel.hass = value; }
      set preview(value: boolean) {
        this._editing = value;
        if (this.isConnected) this._syncHeader();
      }

      connectedCallback() { this._syncHeader(); }
      disconnectedCallback() { this._releaseHeader(); }

      /* Barre masquée plutôt que recouverte : un z-index sur la carte enfermerait la
         veille et les panneaux de Nido sous la barre latérale de HA. En mode édition,
         ou si la barre est introuvable, la carte reste dessous. */
      private _syncHeader() {
        this._releaseHeader();
        if (!this._editing) this._header = findHaHeader(this);
        if (this._header) this._header.style.visibility = "hidden";
        this.toggleAttribute("data-fullscreen", this._header !== null);
      }

      private _releaseHeader() {
        this._header?.style.removeProperty("visibility");
        this._header = null;
      }
    });
  }

  if (!customElements.get(STRATEGY_TAG)) {
    customElements.define(STRATEGY_TAG, class extends HTMLElement {
      static async generate() { return dashboardConfig(); }
    });
  }

  const w = window as Window & { customStrategies?: CustomStrategy[] };
  w.customStrategies = registerStrategy(w.customStrategies ?? []);
}
