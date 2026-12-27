import { describe, expect } from "vitest";
import { cases } from "../test/cases.js";
import {
  fileLink,
  isVideoLink,
  isVideoName,
  pathFromFileLink,
  pathFromVideoUrl,
  sniffVideo,
  videoUrl,
} from "./videoLink.mjs";

const bytes = (text, at = 0) => [...new Array(at).fill(0), ...Buffer.from(text, "latin1")];

describe("video links", () => {
  cases([
    "/Users/me/demo.mov",
    "/Users/me/My Recordings/take 2 (final).mp4",
    "/Users/me/50% done #3?.webm",
    "/Users/me/录屏/démo.m4v",
  ])("a path survives the trip into a link, and into the URL it plays from: %s", (filePath) => {
    expect(pathFromFileLink(fileLink(filePath))).toBe(filePath);
    expect(pathFromVideoUrl(videoUrl(filePath))).toBe(filePath);
    expect(isVideoLink(fileLink(filePath))).toBe(true);
    // nothing in the name can end the path early or point at another host
    expect(new URL(videoUrl(filePath)).host).toBe("local");
  });

  cases([
    ["https://youtube.com/watch?v=1.mp4", "a web address"],
    ["file://server/share/a.mov", "another machine's file"],
    ["file:///Users/me/notes.txt", "not a video"],
    ["file:///Users/me/%E0%A4%A.mov", "a broken escape"],
    ["file:///Users/me/a%00.mov", "a hidden end of text"],
    [undefined, "nothing"],
  ])("a link that isn't to a video file on this Mac is not a video: %s", (link) => {
    expect(isVideoLink(link)).toBe(false);
  });

  cases([
    ["excalidraw-video://elsewhere/Users/me/a.mov", "another host"],
    ["excalidraw-app://bundle/index.html", "the app's page"],
    ["excalidraw-video://local", "no path"],
  ])("a URL that isn't the video scheme's names no file: %s", (url) => {
    expect(pathFromVideoUrl(url)).toBeNull();
  });

  cases([
    ["clip.MOV", true],
    ["clip.mp4", true],
    ["clip.webm", true],
    ["clip.avi", false],
    ["clip.mov.txt", false],
    ["mov", false],
  ])("goes by the file's ending, whatever its case: %s", (name, expected) => {
    expect(isVideoName(name)).toBe(expected);
  });

  cases([
    [bytes("ftypqt  ", 4), true],
    [bytes("moov", 4), true],
    [[0x1a, 0x45, 0xdf, 0xa3, 1, 2], true],
    [bytes("OggS"), true],
    [bytes("%PDF-1.7 and more"), false],
    [bytes("ftyp"), false],
    [[], false],
  ])("tells a video from its first bytes", (first, expected) => {
    expect(sniffVideo(first)).toBe(expected);
  });
});
