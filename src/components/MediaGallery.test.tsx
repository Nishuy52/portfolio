import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MediaGallery } from "./MediaGallery";

describe("<MediaGallery>", () => {
  it("renders nothing without media", () => {
    expect(renderToString(<MediaGallery media={[]} />)).toBe("");
    expect(renderToString(<MediaGallery media={undefined} />)).toBe("");
  });

  it("renders a lazy figure with alt text and caption per item", () => {
    const html = renderToString(
      <MediaGallery
        media={[
          { src: "/media/demo/robot.jpg", alt: "The robot in the arena", caption: "Final run" },
          { src: "https://example.com/clip.gif", alt: "Remote clip" },
        ]}
      />,
    );
    expect(html.match(/<figure/g)).toHaveLength(2);
    expect(html).toContain('alt="The robot in the arena"');
    expect(html).toContain('alt="Remote clip"');
    expect(html).toContain("<figcaption");
    expect(html).toContain("Final run");
    expect(html.match(/loading="lazy"/g)).toHaveLength(2);
    expect(html).toContain("<h2");
  });
});
