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
content/                 MDX content with frontmatter
  projects/*.mdx         case studies, one per pitch (P1–P5)
  trips/*.mdx            basecamp guidebooks
src/app/                 routes (App Router)
  page.tsx               the climb: ordered segment shells + altimeter + 3D backdrop
  basecamp/              gear wall, /basecamp/[item], /basecamp/trips/[place]
  projects/[slug]/       case studies (unknown slugs 404)
  globals.css            design tokens + time-of-day CSS variables
src/components/          Nav, Altimeter, SmoothScroll (Lenis + ScrollTrigger),
                         TimeOfDayController, scene/ (R3F canvas, client-only)
src/lib/
  timeOfDay.ts           0..1 time-of-day store, palette stops, CSS variable writer
  content.ts             typed MDX/frontmatter loader
  basecamp.ts            gear wall item list
public/                  static assets (cv.pdf, tracks/, photos/ arrive later)
```

### Time of day

On `/`, scroll progress (0..1) is written to `--tod` on `<html>` once per animation frame,
together with derived `--sky`, `--surface`, `--text`, `--text-muted` and `--accent`
(night, alpenglow, day, summit glare). React and the 3D scene read the same value via
`useTimeOfDay()` / `subscribeTimeOfDay()`. Every other route uses a fixed paper/day state.

### Reduced motion

With `prefers-reduced-motion: reduce`, Lenis is not mounted (native scroll) and the WebGL
canvas is not mounted (static CSS sky instead).

## Notes

- `SPEC.md` (design spec) is local-only and git-ignored. Never commit it.
- No phone number anywhere on the site or in the CV.
- `public/cv.pdf` does not exist yet; the nav CV link 404s until it is added.
