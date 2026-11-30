import { describe, expect, it } from "vitest";
import {
  componentInsert,
  embedInsert,
  formInsert,
  imageInsert,
  mergeByGroup,
  studioAddRows,
  videoInsert,
  videoSource,
} from "./blocks";

describe("Studio blocks", () => {
  it("reads YouTube and Vimeo links the way the engine does", () => {
    expect(
      videoSource("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.src
    ).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(videoSource("https://youtu.be/dQw4w9WgXcQ?t=4")?.id).toBe(
      "dQw4w9WgXcQ"
    );
    expect(videoSource("https://www.youtube.com/shorts/dQw4w9WgXcQ")?.id).toBe(
      "dQw4w9WgXcQ"
    );
    expect(videoSource("https://vimeo.com/channels/staff/76979871")?.src).toBe(
      "https://player.vimeo.com/video/76979871"
    );
    expect(videoSource("https://example.com/v/dQw4w9WgXcQ")).toBeNull();
    expect(videoSource("javascript:alert(1)")).toBeNull();
    expect(videoInsert("not a link")).toBeNull();
  });

  it("records the block each preview stands for", () => {
    expect(formInsert().block).toEqual({ kind: "form" });
    expect(formInsert().html).toContain(
      '<label for="contact-email">Email</label>'
    );
    expect(embedInsert("<p>x</p>").block).toEqual({
      code: "<p>x</p>",
      kind: "embed",
    });
    expect(videoInsert(" https://vimeo.com/76979871 ")?.block).toEqual({
      kind: "video",
      url: "https://vimeo.com/76979871",
    });
    expect(imageInsert("/images/a.webp", 'A "b"').html).toContain(
      'alt="A &quot;b&quot;"'
    );
    expect(
      componentInsert({
        file: "components/Hero.tsx",
        instances: 1,
        name: "Hero",
        props: [],
        required: false,
      }).block
    ).toEqual({ file: "components/Hero.tsx", kind: "component", name: "Hero" });
  });

  it("lists placeable components and keeps palette groups together", () => {
    const rows = studioAddRows({
      askEmbed: () => undefined,
      askVideo: () => undefined,
      components: () => [
        {
          file: "components/A.tsx",
          instances: 0,
          name: "A",
          props: [],
          required: false,
        },
        {
          file: "components/B.tsx",
          instances: 0,
          name: "B",
          props: [],
          required: true,
        },
      ],
      insert: () => undefined,
    });
    expect(rows.map((r) => r.title)).toEqual([
      "YouTube",
      "Vimeo",
      "Form block",
      "Code embed",
      "A",
    ]);
    const merged = mergeByGroup(
      [
        { doc: "", group: "Media", run: () => undefined, title: "Image" },
        { doc: "", group: "Forms", run: () => undefined, title: "Form" },
      ],
      rows
    );
    expect(merged.map((r) => `${r.group}:${r.title}`)).toEqual([
      "Media:Image",
      "Media:YouTube",
      "Media:Vimeo",
      "Forms:Form",
      "Forms:Form block",
      "Advanced:Code embed",
      "Components:A",
    ]);
  });
});
