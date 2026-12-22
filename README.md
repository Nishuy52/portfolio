# Portfolio

Personal site for Jason Chen, robotics and embedded engineer. The professional half is a
single climb up a generated mountain (`/`); the personal half is an isometric basecamp gear
wall (`/basecamp`).

Next.js (App Router, TypeScript) · React Three Fiber · GSAP + ScrollTrigger · Lenis · MDX
content · Vercel.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
npm run lint
```

## Structure

```
content/                 MDX content with frontmatter (validated strictly at build)
  approach.mdx           hero: name, headline, sub-line
  about.mdx              Base: about + skills summary
  projects/*.mdx         case studies, one per pitch (P1–P5)
  also-built/*.mdx       glacier crossing "Also built" one-liners
  lead.mdx               On lead
  summit.mdx             closing line
  contact.mdx            email, LinkedIn, GitHub (no phone number)
  knowledge.mdx          /knowledge: modules per semester (codes and titles only)
  trips/*.mdx            basecamp guidebooks
src/app/                 routes (App Router)
  page.tsx               the climb: every segment, with data-* hooks for gear/rope
  basecamp/              gear wall, /basecamp/contact, /basecamp/[item], trips
  projects/[slug]/       case studies (unknown slugs 404)
  knowledge/             modules by semester, from content/knowledge.mdx
  topo/[seed]/           build-time contour SVGs (/topo/<seed>.svg), used as masks
  globals.css            design tokens + time-of-day CSS variables
src/components/          Nav, SmoothScroll (Lenis + ScrollTrigger),
                         TimeOfDayController, scene/ (3D backdrop, client-only)
src/lib/
  timeOfDay.ts           0..1 time-of-day store, palette stops, CSS variable writer
  content.ts             typed MDX/frontmatter loader
  contentSchema.ts       strict frontmatter validation (unknown keys fail the build)
  topo.ts                deterministic contour generator
  basecamp.ts            gear wall item list
  scene/                 pure 3D-backdrop logic: terrain heightfield and zones, route
                         and camera path, scene palette, device mode, current segment
public/                  static assets: cv.pdf (no phone number); tracks/, photos/ later
```

### Time of day

On `/`, scroll progress (0..1) is written to `--tod` on `<html>` once per animation frame,
together with derived `--sky`, `--surface`, `--text`, `--text-muted` and `--accent`
(night, alpenglow, day, summit glare). React and the 3D scene read the same value via
`useTimeOfDay()` / `subscribeTimeOfDay()`. Every other route uses a fixed paper/day state.

### Knowledge page

`content/knowledge.mdx` lists semesters oldest first. Each module has `code`, `title`,
`takeaway` (one line; `TODO(jason): ...` until written) and optional `related` links,
which must be `/projects/<slug>` or `/#also-built-<slug>` (the glacier-crossing anchor)
and must resolve to a real entry. A module that runs over two semesters (UREx) is listed
once with `continues: true`; the next semester shows it as "Continuing". Never add
grades, units or the student number.

An exchange semester sets `host`. Its modules use the host course code, and may add the
mapped NUS module once confirmed:

```yaml
  - year: "AY26/27"
    term: 2
    host: University of Vermont
    modules:
      - code: CMPE 3220
        title: "Computer Architecture"
        nusEquivalent: CG3207
        takeaway: "TODO(jason): one-line takeaway."
```

The Vermont semester (AY26/27 Semester 2) is added only once it begins.

### 3D backdrop

`/` has a pinned R3F scene behind the panels (`components/scene/`): a generated peak
(`lib/scene/terrain.ts`, deterministic seed, not a real mountain) in a toon,
technical-illustration style: three hard light steps, topographic contours, inked snow
lines, glacier crevasses and silhouette outlines, hazed into the horizon. Terrain zones
by altitude echo the route: rock (P1–P2), mixed (P3), the glacier band, mixed (P4), the
ice headwall (P5), summit. The camera rises with scroll: `lib/scene/route.ts` measures
where each `data-segment` section is centred and eases the camera between segment
altitudes (damped). It reads the time-of-day store; there is no second scroll listener.
The current segment is published by `lib/scene/climbSegment.ts` for the gear layer, and
the scene graph root is the `climb-root` group.

All colours come from `lib/scene/scenePalette.ts`, split at the same crossover as the
CSS palette; the sky zenith follows the live computed `--sky`, so it stays in step with
the CSS crossfade. `scenePalette.test.ts` bounds every scene pixel by the per-channel
envelope of that palette and checks every text role on every panel over its darkest and
brightest end. The hero has no panel: behind its text is a `--surface` backplate whose
opacity `--hero-scrim` is `heroScrimAt(tod)` (`lib/timeOfDay.ts`), 0 through the night
hold (tod <= 0.2, by when the hero has scrolled away on ordinary screens) and rising
after it. The hero test checks every role over the envelope under that backplate at every
tod, so it holds at any viewport height.

The guarantee is for the steady state at each tod. At the 0.45 crossover the terrain
colours crossfade over 220ms and the sky follows the live CSS `--sky` for 300ms, so a few
frames sit between the dark and light palettes, outside the proven envelope. By design
this coincides with the 220ms CSS crossfade of the text colours themselves.

Modes (`lib/scene/sceneMode.ts`): full on desktop (DPR <= 1.5, plus a finer summit patch
mesh with extra rock detail and minor contours where the camera is close); lite on touch,
< 768px or low-power devices (coarser terrain, no patch, no outlines, DPR <= 1, camera
moves segment to segment); under reduced motion the camera never moves and a frame is
drawn only when the light uniforms would change; without WebGL or after a renderer error,
the CSS gradient in `SceneBackdrop.module.css` (same variables). A mode change (resize
across 768px, touch, reduced motion) remounts the Canvas; the context loss R3F forces on
that teardown is ignored. A genuine context loss waits up to 3s for the browser to restore
it once (`lib/scene/contextLoss.ts`); a second loss or no restore falls back to the CSS
gradient. Rendering is on demand, stops while the tab is hidden, and resolution steps down
if animated frames run slow.

### Email

The address is never in server HTML: pages pass `splitEmail(contact.email)` to
`<Email>`, which renders "email: user [at] gmail [dot] com" until hydration and then a
normal mailto link.

### Reduced motion

With `prefers-reduced-motion: reduce`, Lenis is not mounted (native scroll), the 3D
camera stays still and nothing animates continuously (see 3D backdrop). Lenis is also
off on touch-first devices, which use native momentum scrolling.

## Notes

- `SPEC.md` (design spec) is local-only and git-ignored. Never commit it.
- No phone number anywhere on the site or in the CV.
- `public/cv.pdf` is generated from the robotics CV with the phone number removed and
  the PDF metadata reset (Author "Jason Chen"). Regenerate it the same way when the CV
  changes; never commit a CV with a phone number.
- Missing facts are written as `TODO(jason): ...` in `content/` and render as a muted
  "To be written" note. `git grep "TODO(jason)" content` lists them.
- Gear hooks for phases 4–5: each pitch section carries `data-pitch`, `data-terrain`,
  and empty `data-anchor-slot` / `data-gear-slot` elements; the route wrapper is
  `data-rope-track`.
