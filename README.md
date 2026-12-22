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
                         TimeOfDayController, scene/ (R3F canvas, client-only)
src/lib/
  timeOfDay.ts           0..1 time-of-day store, palette stops, CSS variable writer
  content.ts             typed MDX/frontmatter loader
  contentSchema.ts       strict frontmatter validation (unknown keys fail the build)
  topo.ts                deterministic contour generator
  basecamp.ts            gear wall item list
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

### Email

The address is never in server HTML: pages pass `splitEmail(contact.email)` to
`<Email>`, which renders "email: user [at] gmail [dot] com" until hydration and then a
normal mailto link.

### Reduced motion

With `prefers-reduced-motion: reduce`, Lenis is not mounted (native scroll) and the WebGL
canvas is not mounted (static CSS sky instead).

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
