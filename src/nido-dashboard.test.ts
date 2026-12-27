import { describe, expect, it } from "vitest";
import { dashboardConfig, registerStrategy } from "./nido-dashboard";

describe("tableau de bord Nido", () => {
  it("est proposé une seule fois même si nido.js est chargé deux fois", () => {
    const list: Parameters<typeof registerStrategy>[0] = [];
    registerStrategy(list);
    registerStrategy(list);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: "nido", strategyType: "dashboard" });
  });

  it("produit une vue pleine page avec la seule carte Nido", () => {
    const { views } = dashboardConfig();
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ type: "panel", cards: [{ type: "custom:nido-card" }] });
  });
});
