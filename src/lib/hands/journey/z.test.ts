import { writeFileSync } from "node:fs";
import { Vector3 } from "three";
import { it } from "vitest";
import { sampleRig, loadRig } from "@/lib/rigs/sample";
import { plannedOf } from "@/lib/scene/journey";
import { walkPage } from "@/lib/scene/testPage";
import { walkOf } from "./walk";
import { spansOf } from "./sample";
import { gloveDepth, forearmDepth } from "./surface";
it("z", async () => {
  const w = walkOf({ width: 1440, height: 900 }, sampleRig), out: string[] = [];
  const f = (v: Vector3) => v.toArray().map((x) => x.toFixed(2)).join(",");
  const pl = plannedOf(walkPage(900).layout).placements;
  for (const q of pl) { await loadRig(q.id); out.push(q.id + " " + JSON.stringify(spansOf(sampleRig, q.id))); }
  for (const [id, a, b, st] of [["simul-ridge", 0.1, 0.16, 0.005], ["last-belay", 0.4, 1, 0.04]] as const) {
    const q = pl.find((r) => r.id === id)!;
    for (let p = a; p < b; p += st) { const { journey: j, hands } = w.handsAt(q.from + (q.to - q.from) * p); const eye = new Vector3(...j.eye);
      const g = sampleRig(id, p).grips.left;
      const clear = (n: "palm" | "arm") => { for (let d = 0; d < 0.3; d += 0.01) for (let k = 0; k < 12; k++) { const at = eye.clone().add(new Vector3(Math.cos(k / 6 * Math.PI) * d, 0, Math.sin(k / 6 * Math.PI) * d)); const h = hands.left; const v = n === "palm" ? gloveDepth(h.placement.wrist.clone().add(at), h.placement.hand, h.pose, "left", false).palm : forearmDepth(h.placement, at.toArray()); if (v < 0.01) return d.toFixed(2); } return ">.3"; };
      out.push([id, p.toFixed(3), hands.left.on, "wrist", f(hands.left.placement.wrist), "grip", g ? f(new Vector3(...g.position).sub(eye)) + " " + g.phase + "/" + g.pose : "-", "palm out by", clear("palm"), "arm", clear("arm")].join(" ")); }
  }
  writeFileSync("z.out", out.join("\n"));
}, 90000);
