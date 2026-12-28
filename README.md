# Portfolio

Personal site for Jason Chen, robotics engineer. The professional half is a
single climb up a generated mountain (`/`); the personal half is an isometric basecamp gear
wall (`/basecamp`).

Next.js (App Router, TypeScript) · React Three Fiber · GSAP + ScrollTrigger · Lenis · MDX
content · Vercel.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
npm run bake     # draws the opening of the climb into public/journey (both do this first)
npm run lint
```

## Structure

```
content/                 MDX content with frontmatter (validated strictly at build)
  approach.mdx           hero: name, headline, sub-line
  about.mdx              Base: about + skills summary
  projects/*.mdx         case studies, one per pitch (P1–P5)
  detours.mdx            heading of the glacier crossing ("Detours")
  also-built/*.mdx       its one-liners (their anchors stay /projects#also-built-<slug>)
  lead.mdx               On lead
  still-climbing.mdx     closing line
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
  timeOfDay.ts           light and scroll stores, card themes, CSS variable writer
  content.ts             typed MDX/frontmatter loader
  contentSchema.ts       strict frontmatter validation (unknown keys fail the build)
  topo.ts                deterministic contour generator
  basecamp.ts            gear wall item list
  scene/                 pure 3D-backdrop logic: mountain, close-up face, trail, camera
                         plan, scene palette, device mode, drawing worker
public/                  static assets: cv.pdf (no phone number); tracks/, photos/ later
```

### Time of day

On `/` two numbers follow the scroll, both in `lib/timeOfDay.ts`: `pageProgress` (0..1, how
far down the page) moves the camera, and `timeOfDay` (0 night, 0.4 alpenglow, 0.6 sunrise,
1 day) is the light. `lib/scene/light.ts` turns the first into the second from where the
cards are, so each section always has the same light, whatever the page's height.

The light changes continuously, in OKLab; nothing crossfades at a threshold. The text does
not follow it: each section has one of three fixed themes (`data-theme="night"`, `"dusk"`
or `"paper"`, blocks in `globals.css`), and only the nav and the view switch change, once,
in 500 ms, when `<html data-daylight>` is set at `DAYLIGHT`. `lib/todRestore.ts` puts
`--tod`, `--sky` and `data-daylight` back before first paint on reload or Back. Every other
route has the fixed day look.

### Knowledge page

`content/knowledge.mdx` lists semesters oldest first. Each module has `code`, `title`,
`takeaway` (one line; `TODO(jason): ...` until written) and optional `related` links,
which must be `/projects/<slug>` or `/projects#also-built-<slug>` (the glacier-crossing anchor)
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

`/` has a pinned R3F scene behind the cards (`components/scene/`), drawn like a guidebook
sketch: a pale wash under pen strokes. Everything is generated from fixed seeds; the peak
is not a real mountain. The logic is in `lib/scene/` and has no React in it.

**Views.** The switch in the header (`viewMode.ts`, `viewStore.ts`) turns *Quick view* off (first person)
or off (the wide mountain); it is kept in localStorage and restored before first paint as
`<html data-journey>`:

| `data-journey` | when | page and camera |
|---|---|---|
| `walk` | first person, capable desktop (the default there) | cards spaced out along the route; the camera follows scroll |
| `steps` | first person chosen on a phone, tablet or slow device | cards scroll normally; one still view per section |
| `wide` | Quick view on (the default everywhere else, and the only one on phones) | the whole mountain, the climber moving up it |

**Ground.** In "stage" metres: x right, y up, -z into the mountain.

- `terrain`, `survey`, `mountainInk`, `trail`, `figure`: the wide mountain and the small
  climber on it. `STAGE_SCALE` world units per metre, the same everywhere.
- `face`, `horn`, `ice`, `faceMesh`: the two climbed walls, `u` across, `v` up, height out of
  the wall. The upper wall stands back over the glacier: `onStage()` gives stage metres.
- `foot`, `massif`, `glacier`, `ridge`, `scenery`, `landmarks`: the ledge under the climb, the
  snow and scramble between the walls, the crevasses and the way round them, the ridge,
  the ranges around, and what stands beside the climbing cards.
- Pen strokes are draped on the mesh that is shown. `inView.ts` decides which parts are
  drawn, mesh and strokes together; `tiles.ts` splits them so that what is out of the frame
  is skipped, and the upper wall and the ridge have coarser versions for the view from
  across the glacier.

**Camera.** `journeyAt(progress, layout)` is a pure function of scroll, so it reverses
exactly: `scheduleOf(layout)` says when, from the measured edges of the cards (`route.ts`),
and monotone tracks (`track.ts`) say where. `cameraPoseAt()` adds the wide views and the move
between them, in and out through the back of the climber's helmet. Progress is damped,
not the pose. There is no second scroll listener.

**Cards.** They are ordinary HTML in document order. In the walk the "Detours" and
"On lead" cards are moved with CSS transforms from the scene's camera (`itemCards.ts`);
while one is read its scale is exactly 1.

**Gear, hands, rope and the second** read:

- `getScene()` / `getJourney()` / `getFace()` (`climbView.ts`) in `useFrame`;
  `useClimbSegment()`.
- `placements.ts`: every stop (`WALL_SITES`, `ridgePlan(n)`), what it suits and the rock there
  (`siteFeatures`); `isStop` is the one place that says which "On lead" cards are read while a
  piece goes in. `captureBoulder()` and `belayFlake()` give the slung rocks in the gear
  library's form with their place; `captureRope()`, `ropePast()`, `ropeToSecond()` the ropes;
  `SECOND_PATH` the way the second climbs, and their rope.
- `scheduleOf(layout).placements`: the scroll kept for each stop. `clearForWork()`: the part of
  the frame a card there leaves free.
- `stops.ts`: how far each stop is (0..1), which are near, and which the rope runs through.

`components/scene/mounts.tsx` is where the rigs (`lib/rigs/contract.ts`) and the hands come
into the scene. `GearPass` draws them after everything else in the same depth, so ordinary
opaque meshes work there: rigs in stage metres, hands in a group with its origin at the eye,
not turned. Each one stays hidden until its shaders are compiled, and a rig is built a piece a
frame, so nothing stops the scroll. Vertex attributes are floats: Windows compiles the shader
again at the first draw for integers. `leaderRope.ts` is the rope between the rigs, pulled tight over the rock
(`tautRope.ts`); it ends exactly at each rig's `ropeIn` and `ropeOut`.

**People.** `party.ts`: leader and belayer at the foot, the leader alone at the last belay.
`second.ts` poses the second on the ridge, seen while the view pulls back. `aiguillePair.ts`:
the two on the aiguille. `headlamp.ts`: the glow on the rock at night. Try them at
`/dev/people` (development only).

**Drawn when the site is built.** `scripts/bake.mjs` draws what is needed up to the foot of P2
(`openingJobs` in `jobs.ts`) into `public/journey/<version>/` (git-ignored; about 2 MB zipped
at full quality, 1 MB lite), before every dev server and build, unless its sources are
the same as last time. The worker downloads these and draws the rest while the reader is on their
way; if a file cannot be had it draws that too. `bake.test.ts` fails when files and
generator disagree. `NO_JOURNEY_DRAWINGS=1` builds a site that draws everything itself.
Until everything in view is there, the wide mountain stands in (`isCovered`).

**Colour.** All of it is in `scenePalette.ts` and `sun.ts`, by the light. `scenePalette.test.ts`
bounds every pixel the scene can have at each light and checks every text role of every
card over the darkest and brightest of them, and that no colour changes faster than a set
amount per 1 % of scroll. The hero has no card: its letters have a halo (`--halo`).

**Tests that walk the page.** `cameraPath.test.ts` takes the camera down the whole page
against the drawn triangles: never through anything, never too close, no jumps.
`penwork.test.ts` checks that every stroke within sight lies on a drawn surface.
`testPage.ts` has the page's measurements: change it together with the gaps in
`page.module.css`.

**Modes** (`sceneMode.ts`): full on desktop (DPR <= 1.5); lite on touch, < 768px or low-power
devices (coarser, DPR <= 1.25). Under reduced motion the wide mountain stands still and the steps
are cuts. Without WebGL, or after a renderer error, a CSS gradient. `drawing.worker.ts` does
the geometry (`draftsman.ts` falls back to idle time on the main thread). A lost context may
come back once within 3 s (`contextLoss.ts`), then the gradient. Rendering is on demand, stops
while the tab is hidden, and resolution steps down if frames run slow.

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
