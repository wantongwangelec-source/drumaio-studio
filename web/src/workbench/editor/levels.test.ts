import { expect, it } from "vitest";
import type { LibrarySongItem } from "../api/client";
import { retranscribePrompt } from "./levels";

const item = (extra: Partial<LibrarySongItem>) => ({ name: "Song", ...extra }) as LibrarySongItem;

it.each([true, false])("offers only the ways a song's sources allow (zh=%s)", (zh) => {
  const audio = retranscribePrompt(item({ hasAudio: true }), zh);
  expect(audio).toContain("route: adt");
  expect(audio).not.toMatch(/route: omr|get_bar_images|get_pdf_pages|get_song_media_excerpt/);
  const pdf = retranscribePrompt(item({ hasPdf: true }), zh);
  expect(pdf).toContain("route: omr");
  expect(pdf).toContain("get_pdf_pages");
  expect(pdf).toContain("get_bar_images");
  expect(pdf).not.toContain("route: adt");
  const video = retranscribePrompt(item({ hasVideo: true, hasAudio: true }), zh);
  expect(video).toMatch(/route: omr[\s\S]*route: adt/);
  // Recognition replaces a saved score, so the Agent has to weigh that.
  const note = zh ? "已保存的鼓谱" : "has a saved score";
  expect(video).not.toContain(note);
  expect(retranscribePrompt(item({ hasVideo: true, annotated: true }), zh)).toContain(note);
});
