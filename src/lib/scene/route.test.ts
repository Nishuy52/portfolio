import { describe, expect, it } from "vitest";
import {
  DEFAULT_STOPS,
  SEGMENT_ALTITUDE,
  SEGMENT_IDS,
  SEGMENT_TERRAIN,
  cameraPoseAt,
  routeAltitudeAt,
  segmentAt,
  steppedAltitudeAt,
  stopsFromLayout,
} from "./route";
import { PEAK_HEIGHT, zoneAt } from "./terrain";

describe("route", () => {
  it("frames each pitch on the terrain SPEC §5 puts it on", () => {
    for (const [id, zone] of Object.entries(SEGMENT_TERRAIN)) {
      expect(zoneAt(SEGMENT_ALTITUDE[id as keyof typeof SEGMENT_ALTITUDE]), id).toBe(zone);
    }
  });

  it("matches the pitch terrain the page markup declares", () => {
    // page.tsx PITCH_GEAR terrain: rock, rock, mixed, mixed, ice.
    const declared = { p1: "rock", p2: "rock", p3: "mixed", p4: "mixed", p5: "ice" } as const;
    for (const [id, t] of Object.entries(declared)) expect(SEGMENT_TERRAIN[id as keyof typeof declared]).toBe(t);
  });

  it("only ever climbs, segment to segment", () => {
    for (let i = 1; i < SEGMENT_IDS.length; i++) {
      expect(SEGMENT_ALTITUDE[SEGMENT_IDS[i]]).toBeGreaterThan(SEGMENT_ALTITUDE[SEGMENT_IDS[i - 1]]);
    }
  });

  it("measures stops from the layout: centred sections, clamped, ordered", () => {
    const vh = 800;
    const boxes = [
      { id: "approach", top: 0, height: 800 },
      { id: "base", top: 900, height: 600 },
      { id: "p1", top: 1600, height: 800 },
      { id: "not-a-segment", top: 50, height: 10 },
      { id: "summit", top: 4000, height: 600 },
    ];
    const stops = stopsFromLayout(boxes, vh, 4600 - vh);
    expect(stops.map((s) => s.id)).toEqual(["approach", "base", "p1", "summit"]);
    expect(stops[0].at).toBe(0);
    expect(stops[1].at).toBeCloseTo((900 + 300 - 400) / 3800);
    expect(stops[stops.length - 1].at).toBe(1);
    for (let i = 1; i < stops.length; i++) expect(stops[i].at).toBeGreaterThanOrEqual(stops[i - 1].at);
  });

  it("falls back to even stops when the page cannot scroll", () => {
    expect(stopsFromLayout([{ id: "base", top: 0, height: 10 }], 800, 0)).toBe(DEFAULT_STOPS);
  });

  it("settles on each segment's altitude where its panel is centred", () => {
    for (const s of DEFAULT_STOPS) expect(routeAltitudeAt(s.at, DEFAULT_STOPS)).toBeCloseTo(SEGMENT_ALTITUDE[s.id]);
    expect(routeAltitudeAt(-1, DEFAULT_STOPS)).toBe(SEGMENT_ALTITUDE.approach);
    expect(routeAltitudeAt(2, DEFAULT_STOPS)).toBe(SEGMENT_ALTITUDE.summit);
  });

  it("rises monotonically and continuously with progress", () => {
    let prev = routeAltitudeAt(0, DEFAULT_STOPS);
    for (let i = 1; i <= 1000; i++) {
      const a = routeAltitudeAt(i / 1000, DEFAULT_STOPS);
      expect(a).toBeGreaterThanOrEqual(prev);
      expect(a - prev).toBeLessThan(0.01);
      prev = a;
    }
  });

  it("reports the nearest segment, and the stepped altitude is that segment's", () => {
    const glacier = DEFAULT_STOPS.find((s) => s.id === "glacier")!;
    expect(segmentAt(glacier.at + 0.01, DEFAULT_STOPS)).toBe("glacier");
    expect(steppedAltitudeAt(glacier.at + 0.01, DEFAULT_STOPS)).toBe(SEGMENT_ALTITUDE.glacier);
    expect(segmentAt(0, DEFAULT_STOPS)).toBe("approach");
    expect(segmentAt(1, DEFAULT_STOPS)).toBe("summit");
  });
});

describe("camera path", () => {
  it("rises with the route and closes in on the face", () => {
    let prev = cameraPoseAt(0, 16 / 9);
    for (let i = 1; i <= 100; i++) {
      const pose = cameraPoseAt(i / 100, 16 / 9);
      expect(pose.position[1]).toBeGreaterThan(prev.position[1]);
      expect(pose.target[1]).toBeGreaterThan(prev.target[1]);
      expect(pose.position[2]).toBeLessThan(prev.position[2]);
      prev = pose;
    }
  });

  it("looks at the current segment's altitude band", () => {
    for (const id of SEGMENT_IDS) {
      const a = SEGMENT_ALTITUDE[id];
      const { target } = cameraPoseAt(a, 1.6);
      // Target within a fifth of the peak of the segment's own altitude.
      expect(Math.abs(target[1] - a * PEAK_HEIGHT)).toBeLessThan(PEAK_HEIGHT * 0.21);
    }
  });

  it("keeps the camera in front of and above the face", () => {
    for (let i = 0; i <= 100; i++) {
      const { position, target } = cameraPoseAt(i / 100, 0.5);
      expect(position[2]).toBeGreaterThan(target[2] + 60);
      expect(position[1]).toBeGreaterThan(0);
    }
  });

  it("puts the peak right of centre on wide screens and near centre on narrow ones", () => {
    expect(cameraPoseAt(0, 16 / 9).position[0]).toBeLessThan(-40);
    expect(Math.abs(cameraPoseAt(0, 375 / 812).position[0])).toBeLessThan(10);
  });
});
