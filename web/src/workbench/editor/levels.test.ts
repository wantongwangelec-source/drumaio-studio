import { expect, it } from "vitest";
import type { LibrarySongItem } from "../api/client";
import { levelPrompt, retranscribePrompt } from "./levels";

const item = (extra: Partial<LibrarySongItem>) => ({ name: "Song", ...extra }) as LibrarySongItem;

it.each([true, false])("offers only the ways a song's sources allow (zh=%s)", (zh) => {
  const audio = retranscribePrompt(item({ hasAudio: true }), zh);
  expect(audio).toContain("route: adt");
  expect(audio).not.toMatch(/route: omr|get_bar_images|get_pdf_pages|get_song_media_excerpt/);
  expect(audio).toMatch(/applySections:\s*true/);
  expect(audio).toMatch(zh ? /不要自动添加.*段落标记/ : /Do not add.*section marks/i);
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

it.each([true, false])("forbids automatic section marks and line breaks in level 2 prompt (zh=%s)", (zh) => {
  const prompt = levelPrompt("arrange", "Song", zh);
  expect(prompt).toMatch(zh ? /不要自动添加段落标记/ : /Do not add section marks/i);
});
